import { useEffect, useState, type FormEvent } from 'react'
import { eventError, getParticipantClient, joinCodePattern, joinEvent, lobbyPath, normalizeCode, type EventRow, type EventStatus } from './event-api'
import { techniqueError } from './combat'
import { playGame, registerPlayer, toGameView } from './game-api'
import { detectDeviceOS, DeviceConsent, GameView, type DeviceOS, type GameAction } from './game-view'
import { IntroScroll, isNightly, RoundClock, RoundTime } from './daily-round'
import { LobbyQr } from './lobby-qr'
import { useEvents } from './use-events'
import { useGame } from './use-game'
import './entry.css'

const statusText = { lobby: 'Lobby', active: 'Active', completed: 'Completed' }

export function Status({ status }: { status: EventStatus }) {
  return <span className={`status status--${status}`}><span className="status-dot" />{statusText[status]}</span>
}

export function Feedback({ children }: { children: string }) {
  return children ? <p className="feedback" role="alert">{children}</p> : null
}

export function JoinForm() {
  const { events, loading, error: listError } = useEvents()
  const openEvents = events.filter((event) => event.status !== 'completed')
  const scheduled = openEvents.filter((event): event is EventRow & { scheduled_start_at: string } =>
    typeof event.scheduled_start_at === 'string' && Number.isFinite(Date.parse(event.scheduled_start_at)))
    .sort((first, second) => Date.parse(first.scheduled_start_at) - Date.parse(second.scheduled_start_at))
  const upcoming = scheduled.filter(event => event.status === 'lobby')
  const nextNightly = upcoming.find(event => isNightly(event.scheduled_start_at))
  const nextHourly = upcoming.find(event => !isNightly(event.scheduled_start_at))
  const featured = scheduled.filter(event => event.status === 'active' || event === nextNightly || event === nextHourly)
  const featuredIds = new Set(featured.map(event => event.id))
  const otherEvents = openEvents.filter(event => !featuredIds.has(event.id))
  const [code, setCode] = useState('')
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeCode(code)
    if (!joinCodePattern.test(normalized)) {
      setError('Enter the six-character code from the host.')
      return
    }
    window.location.assign(lobbyPath(normalized))
  }

  return (
    <section className="entry card quest-menu" id="join" aria-labelledby="join-title">
      <header className="quest-menu-heading">
        <h1 id="join-title">Join an event</h1>
        <p>Select your event or enter the code from your host.</p>
      </header>
      <div className="quest-menu-options">
        {loading ? <p role="status">Loading events…</p> : listError ? <Feedback>{listError}</Feedback>
          : openEvents.length ? <>
            {featured.map((event) => <a className="daily-feature" key={event.id} href={lobbyPath(event.join_code)}>
              <small>{isNightly(event.scheduled_start_at)
                ? event.status === 'active' ? 'Daily round in progress' : 'Next daily round'
                : event.status === 'active' ? 'Hourly playtest in progress' : 'Next hourly playtest'}</small>
              <strong>{event.name}</strong>
              <div className="round-listing-time"><RoundTime value={event.scheduled_start_at} /><span>8 min</span></div>
            </a>)}
            {otherEvents.length > 0 && <ul className="event-list" aria-label="Open events">
              {otherEvents.map((event) => <li key={event.id}>
                <a className="event-option" href={lobbyPath(event.join_code)}>
                  <span className="quest-pennant" aria-hidden="true">✦</span>
                  <span className="quest-event-name">{event.name}<small>{event.participant_count.toLocaleString()} registered</small></span>
                  <Status status={event.status} />
                </a>
              </li>)}
            </ul>}
          </> : <p className="muted">No open events right now.</p>}
        <form onSubmit={submit} className="form">
          <label htmlFor="join-code">Join code</label>
          <input id="join-code" className="code-input" placeholder="ABC123" autoCapitalize="characters"
            autoComplete="off" spellCheck={false} maxLength={6} required aria-invalid={Boolean(error)} aria-describedby={error ? 'join-error' : undefined}
            value={code} onChange={(event) => { setCode(event.target.value.toUpperCase()); setError('') }} />
          {error && <p id="join-error" className="feedback" role="alert">{error}</p>}
          <button className="primary" type="submit">Open lobby <span aria-hidden="true">↗</span></button>
        </form>
      </div>
    </section>
  )
}

function registrationKey(eventId: string, userId: string) {
  return `device-war:joined:${eventId}:${userId}`
}

export function Lobby({ code }: { code: string }) {
  const { events, loading, error, live, refresh } = useEvents(code)
  const event = events[0]
  const eventId = event?.id
  const game = useGame(eventId)
  const gameSummary = game.snapshot?.summary
  const [joined, setJoined] = useState(false)
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState('')
  const [acting, setActing] = useState(false)
  // An existing faction seat records prior consent. Recheck it on this browser.
  const watchOnly = Boolean(game.snapshot?.me?.faction) && detectDeviceOS() === 'unsupported'
  const gameView = gameSummary && game.snapshot && toGameView(game.snapshot, gameSummary)
  if (watchOnly && gameView?.player) {
    gameView.player = { ...gameView.player, faction: null, status: 'spectator' }
  }

  useEffect(() => {
    if (!eventId) return
    const { data } = getParticipantClient().auth.onAuthStateChange((_authEvent, session) => {
      if (!session) { setJoined(false); return }
      try {
        setJoined(window.localStorage.getItem(registrationKey(eventId, session.user.id)) === 'yes')
      } catch {
        // The join still works when browser storage is unavailable.
      }
    })
    return () => data.subscription.unsubscribe()
  }, [eventId])

  async function join() {
    if (joining || joined) return
    setJoining(true)
    setJoinError('')
    try {
      const result = await joinEvent(code)
      setJoined(true)
      try {
        window.localStorage.setItem(registrationKey(result.event.id, result.userId), 'yes')
      } catch {
        // Supabase enforces one registration per user independently of this marker.
      }
    } catch (failure) {
      setJoinError(eventError(failure, 'Could not join the event. Please try again.'))
    } finally {
      setJoining(false)
      void refresh()
    }
  }

  async function joinWar(device: DeviceOS, consented: boolean) {
    if (joining) return
    setJoining(true)
    setJoinError('')
    try {
      await registerPlayer(code, device, consented)
      await game.refresh(true)
      void refresh()
    } catch (failure) {
      setJoinError(eventError(failure, 'Could not join the war. Please try again.'))
    } finally {
      setJoining(false)
    }
  }

  async function play(action: GameAction) {
    if (!eventId || !game.snapshot?.me || watchOnly || acting) return
    setActing(true)
    setJoinError('')
    try {
      await playGame(eventId, game.snapshot.me, action)
    } catch (failure) {
      setJoinError((action.type === 'technique' && techniqueError(failure)) || eventError(failure, 'Could not send that action. Try again.'))
    } finally {
      await game.refresh()
      setActing(false)
    }
  }

  if (loading) return <section className="card entry" role="status">Loading lobby…</section>
  if (!event) return (
    <section className="card entry">
      <h1>{error ? 'Lobby unavailable' : 'Event not found'}</h1>
      {error ? <><Feedback>{error}</Feedback><button className="secondary" onClick={() => void refresh()}>Try again</button></>
        : <p className="muted">Check the code with your host.</p>}
      <a className="back-link" href="/?join">← Choose another event</a>
    </section>
  )

  const statusMessage = {
    lobby: 'Waiting for the host to start the event.',
    active: 'The event is underway.',
    completed: 'This event has ended.',
  }[event.status]
  const inBattle = Boolean(gameView?.player && gameView.act !== 'lobby')
  const showIntro = Boolean(event.scheduled_start_at && gameSummary?.phase === 'lobby')
  const consent = gameView && gameSummary && game.snapshot && !game.snapshot.me && gameSummary.phase !== 'finished'
    ? <DeviceConsent dailyAct={event.scheduled_start_at ? gameView.act : undefined} busy={joining} onJoin={(device, consented) => void joinWar(device, consented)} />
    : null
  const feedback = joinError || error || game.error
  const showEnlist = Boolean(showIntro || consent || feedback)

  return (
    <section className="card entry lobby quest-lobby" data-in-battle={inBattle || undefined} data-enlisting={showEnlist || undefined} aria-labelledby="lobby-title">
      <header className="lobby-heading">
        <div className="lobby-labels"><Status status={event.status} /><span className="join-tag"><small>Code</small> {event.join_code}</span></div>
        <h1 id="lobby-title">{event.name}</h1>
        {event.scheduled_start_at && <RoundClock startAt={event.scheduled_start_at} status={event.status} phase={gameSummary?.phase} />}
        {!event.scheduled_start_at && !inBattle && <p className="muted">{statusMessage}</p>}
        <div className="lobby-roll" role="status">
          <span>{event.participant_count.toLocaleString()} registered</span>
          <span className="lobby-connection" data-live={live || undefined}>{live ? 'Live' : 'Connecting to live updates…'}</span>
        </div>
      </header>
      {showEnlist && <div className="lobby-enlist">
        {showIntro && <IntroScroll />}
        <Feedback>{feedback}</Feedback>
        {game.error && <button className="secondary" onClick={() => void game.refresh()}>Retry game connection</button>}
        {consent}
      </div>}
      <div className="lobby-play">
        {gameView && gameSummary && game.snapshot ? (
          <GameView scheduled={Boolean(event.scheduled_start_at)} game={gameView} pending={acting} actionError={joinError} onAction={(action) => void play(action)} />
        ) : event.scheduled_start_at ? (!game.error && <p className="muted" role="status">Loading the battlefield…</p>) : game.snapshot && (joined ? <p className="joined" role="status">✓ You’re registered</p> : event.status !== 'completed' && (
          <button className="primary full-width" type="button" disabled={joining} onClick={() => void join()}>
            {joining ? 'Joining…' : 'Join event'} <span aria-hidden="true">↗</span>
          </button>
        ))}
      </div>
      <figure className="lobby-qr">
        <LobbyQr event={event} size={384} />
        <figcaption>Scan with your phone camera to join this lobby.</figcaption>
      </figure>
      <a className="back-link" href="/?join">← Choose another event</a>
    </section>
  )
}
