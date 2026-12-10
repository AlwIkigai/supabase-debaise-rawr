import { useEffect, useState, type FormEvent } from 'react'
import { eventError, getParticipantClient, joinCodePattern, joinEvent, lobbyPath, normalizeCode, type EventStatus } from './event-api'
import { playGame, registerPlayer, toGameView } from './game-api'
import { detectDeviceOS, DeviceConsent, GameView, type DeviceOS, type GameAction } from './game-view'
import { LobbyQr } from './lobby-qr'
import { useEvents } from './use-events'
import { useGame } from './use-game'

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
    <section className="entry card" id="join" aria-labelledby="join-title">
      <div className="war-crest war-crest--small" aria-hidden="true"><span>✦</span></div>
      <h1 id="join-title">Join an event</h1>
      <p className="muted">Select your event or enter the code from your host.</p>
      {loading ? <p role="status">Loading events…</p> : listError ? <Feedback>{listError}</Feedback>
        : openEvents.length ? <ul className="event-list" aria-label="Open events">
          {openEvents.map((event) => <li key={event.id}>
            <a className="event-option" href={lobbyPath(event.join_code)}>
              <span>{event.name}</span><Status status={event.status} />
            </a>
          </li>)}
        </ul> : <p className="muted">No open events right now.</p>}
      <form onSubmit={submit} className="form">
        <label htmlFor="join-code">Join code</label>
        <input id="join-code" className="code-input" placeholder="ABC123" autoCapitalize="characters"
          autoComplete="off" spellCheck={false} maxLength={6} required aria-describedby={error ? 'join-error' : undefined}
          value={code} onChange={(event) => { setCode(event.target.value.toUpperCase()); setError('') }} />
        {error && <p id="join-error" className="feedback" role="alert">{error}</p>}
        <button className="primary" type="submit">Open lobby <span aria-hidden="true">↗</span></button>
      </form>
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
      setJoinError(eventError(failure, 'Could not send that action. Try again.'))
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

  return (
    <section className="card entry lobby" data-game-active={gameView && gameView.act !== 'lobby' ? true : undefined} aria-labelledby="lobby-title">
      <div className="lobby-top"><Status status={event.status} /><span className="join-tag">{event.join_code}</span></div>
      <div className="lobby-intro">
        <div><h1 id="lobby-title">{event.name}</h1><p className="muted">{statusMessage}</p></div>
        <figure className="lobby-qr">
          <LobbyQr event={event} size={384} />
          <figcaption>Scan to open this lobby</figcaption>
        </figure>
      </div>
      <div className="count-block" role="status">
        <strong>{event.participant_count.toLocaleString()}</strong>
        <div><span>{event.participant_count === 1 ? 'Registered participant' : 'Registered participants'}</span>
          <small>{live ? 'Live' : 'Connecting to live updates…'}</small></div>
      </div>
      <Feedback>{joinError || error || game.error}</Feedback>
      {game.error && <button className="secondary" onClick={() => void game.refresh()}>Retry game connection</button>}
      {gameView && gameSummary && game.snapshot ? <>
        {!game.snapshot.me && gameSummary.phase !== 'finished' && <DeviceConsent busy={joining} onJoin={(device, consented) => void joinWar(device, consented)} />}
        <GameView game={gameView} pending={acting} onAction={(action) => void play(action)} />
      </> : game.snapshot && (joined ? <p className="joined" role="status">✓ You’re registered</p> : event.status !== 'completed' && (
        <button className="primary full-width" type="button" disabled={joining} onClick={() => void join()}>
          {joining ? 'Joining…' : 'Join event'} <span aria-hidden="true">↗</span>
        </button>
      ))}
      <a className="back-link" href="/?join">← Choose another event</a>
    </section>
  )
}
