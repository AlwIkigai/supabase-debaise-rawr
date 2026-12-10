import { useEffect, useState, type FormEvent } from 'react'
import { checkAdmin, createEvent, eventError, getClient, lobbyPath, transitionEvent, type EventRow } from './event-api'
import { advanceGame, configureGame, toGameView } from './game-api'
import { GameHost } from './game-host'
import { GameView, type Act } from './game-view'
import { Feedback, Status } from './lobby'
import { useEvents } from './use-events'
import { useGame } from './use-game'

export function Admin() {
  const [accessToken, setAccessToken] = useState<string | null | undefined>(undefined)
  const [authorization, setAuthorization] = useState<{ token: string; allowed: boolean; error: string }>()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [authError, setAuthError] = useState('')

  useEffect(() => {
    const { data } = getClient().auth.onAuthStateChange((_event, session) => setAccessToken(session?.access_token ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!accessToken) return
    let current = true
    void checkAdmin().then(
      (allowed) => {
        if (current) setAuthorization({ token: accessToken, allowed, error: allowed ? '' : 'This account does not have admin access.' })
      },
      () => {
        if (current) setAuthorization({ token: accessToken, allowed: false, error: 'Could not verify admin access. Sign in again to retry.' })
      },
    )
    return () => { current = false }
  }, [accessToken])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (signingIn) return
    setSigningIn(true)
    setAuthError('')
    try {
      const { error } = await getClient().auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw error
    } catch (failure) {
      setAuthError(eventError(failure, 'Sign-in failed. Please try again.'))
    } finally {
      setPassword('')
      setSigningIn(false)
    }
  }

  async function signOut() {
    setAuthError('')
    try {
      const { error } = await getClient().auth.signOut({ scope: 'local' })
      if (error) throw error
      setAuthorization(undefined)
    } catch {
      setAuthError('Could not sign out. Please try again.')
    }
  }

  if (accessToken === undefined || (accessToken && authorization?.token !== accessToken)) {
    return <section className="card entry" role="status">Checking admin access…</section>
  }
  if (accessToken && authorization?.allowed) {
    return <Dashboard onSignOut={() => void signOut()} signOutError={authError} />
  }

  return (
    <section className="card entry" aria-labelledby="admin-title">
      <h1 id="admin-title">Admin sign-in</h1>
      <form className="form" onSubmit={signIn}>
        <label htmlFor="admin-email">Email</label>
        <input id="admin-email" type="email" autoComplete="username" required value={email}
          onChange={(event) => setEmail(event.target.value)} />
        <label htmlFor="admin-password">Password</label>
        <input id="admin-password" type="password" autoComplete="current-password" required value={password}
          onChange={(event) => setPassword(event.target.value)} />
        <Feedback>{authError || (accessToken ? authorization?.error ?? '' : '')}</Feedback>
        <button className="primary" type="submit" disabled={signingIn}>{signingIn ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </section>
  )
}

function Dashboard({ onSignOut, signOutError }: { onSignOut: () => void; signOutError: string }) {
  const { events, loading, error, live, refresh } = useEvents()
  const [selectedId, setSelectedId] = useState<string>()
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState('')
  const [confirmFinish, setConfirmFinish] = useState(false)
  const selected = events.find((event) => event.id === selectedId) ?? events[0]
  const game = useGame(selected?.id, true)
  const summary = game.snapshot?.summary
  const nextAct: Act | null = summary?.phase === 'lobby' && summary.sun_active > 0 && summary.moon_active > 0 ? 'rivalry'
    : summary?.phase === 'rivalry' ? 'cooperation'
    : summary?.phase === 'cooperation' && summary.cooperation_passed ? 'sacrifice' : null

  async function create(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault()
    if (saving) return
    const trimmed = name.trim()
    if (!trimmed) { setActionError('Enter an event name.'); return }

    setSaving(true)
    setActionError('')
    setConfirmFinish(false)
    try {
      const event = await createEvent(trimmed)
      setSelectedId(event.id)
      setName('')
      await refresh()
    } catch (failure) {
      setActionError(eventError(failure, 'Could not create the event. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  async function advance() {
    if (!selected || selected.status === 'completed' || saving) return
    if (selected.status === 'active' && !confirmFinish) { setConfirmFinish(true); return }

    setSaving(true)
    setActionError('')
    try {
      await transitionEvent(selected, selected.status === 'lobby' ? 'active' : 'completed')
    } catch (failure) {
      setActionError(eventError(failure, 'Could not change the event status. Please try again.'))
    } finally {
      setConfirmFinish(false)
      await refresh()
      setSaving(false)
    }
  }

  async function manageGame(action: () => Promise<void>) {
    if (saving) return
    setSaving(true)
    setActionError('')
    try {
      await action()
    } catch (failure) {
      setActionError(eventError(failure, 'Could not update the game. Try again.'))
    } finally {
      await Promise.all([game.refresh(), refresh()])
      setSaving(false)
    }
  }

  return (
    <section className="dashboard" aria-labelledby="dashboard-title">
      <div className="section-heading"><h1 id="dashboard-title">Events</h1><button className="secondary" onClick={onSignOut}>Sign out</button></div>
      <Feedback>{signOutError || actionError || error}</Feedback>
      {error && <button className="secondary" onClick={() => void refresh()}>Retry event list</button>}
      <div className="dashboard-grid">
        <aside className="card sidebar">
          <form className="form create-form" onSubmit={create}>
            <label htmlFor="event-name">Event name</label>
            <input id="event-name" placeholder="Friday Device War" required maxLength={80} value={name}
              onChange={(event) => setName(event.target.value)} />
            <button className="primary" type="submit" disabled={saving}>Create event <span aria-hidden="true">+</span></button>
          </form>
          {loading ? <p className="muted" role="status">Loading events…</p> : events.length > 0 && (
            <ul className="event-list" aria-label="Select an event">
              {events.map((event) => <li key={event.id}>
                <button type="button" className="event-option" aria-pressed={selected?.id === event.id} disabled={saving}
                  onClick={() => { setSelectedId(event.id); setActionError(''); setConfirmFinish(false) }}>
                  <span>{event.name}</span><Status status={event.status} />
                </button>
              </li>)}
            </ul>
          )}
        </aside>
        {selected ? (
          <article className="card event-detail">
            <div className="detail-heading"><h2>{selected.name}</h2><Status status={selected.status} /></div>
            <div className="event-metrics">
              <div><span>Join code</span><strong className="mono">{selected.join_code}</strong></div>
              <div role="status"><span>Participants{live ? ' · Live' : ''}</span><strong>{selected.participant_count.toLocaleString()}</strong></div>
            </div>
            {game.snapshot && !summary && selected.status !== 'completed' && (
              <div className="event-actions">
                {confirmFinish && <p>Complete this event? New participants will no longer be able to join.</p>}
                <button className="primary" disabled={saving} onClick={() => void advance()}>
                  {selected.status === 'lobby' ? 'Start event' : confirmFinish ? 'Confirm completion' : 'Complete event'}
                </button>
                {confirmFinish && <button className="secondary" disabled={saving} onClick={() => setConfirmFinish(false)}>Cancel</button>}
              </div>
            )}
            {game.error && <><Feedback>{game.error}</Feedback><button className="secondary" onClick={() => void game.refresh()}>Retry game connection</button></>}
            {!summary && game.snapshot?.available && selected.status === 'lobby' && <div className="game-admin">
              <button className="primary" disabled={saving} onClick={() => void manageGame(() => configureGame(selected.id, 8))}>Enable Device War</button>
              <p className="muted">Enables faction assignment, matchmaking, and all three acts for this lobby.</p>
            </div>}
            {summary && game.snapshot && <>
              <GameHost key={`${selected.id}:${summary.team_capacity}`} act={summary.phase === 'finished' ? 'eclipse' : summary.phase}
                capacity={summary.team_capacity} waiting={summary.sun_waiting + summary.moon_waiting} busy={saving} advanceTo={nextAct}
                onConfigure={(capacity) => void manageGame(() => configureGame(selected.id, capacity))}
                onAdvance={() => { if (nextAct) void manageGame(() => advanceGame(selected.id, summary.phase, nextAct)) }} />
              {summary.phase === 'lobby' && !nextAct && <p className="muted">Act I opens when both factions have an active player.</p>}
              <GameView game={toGameView(game.snapshot, summary)} pending onAction={() => undefined} />
            </>}
            <ShareLobby key={selected.id} event={selected} />
          </article>
        ) : (
          <div className="card empty"><p className="muted">{loading ? 'Loading event details…' : 'Create an event to get a join code and QR.'}</p></div>
        )}
      </div>
    </section>
  )
}

function ShareLobby({ event }: { event: EventRow }) {
  const link = new URL(lobbyPath(event.join_code), window.location.origin).href
  const [qr, setQr] = useState('')
  const [qrError, setQrError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    let current = true
    void import('qrcode').then(({ default: qrCode }) => qrCode.toDataURL(link, {
      width: 192, margin: 4, errorCorrectionLevel: 'M',
    })).then(
      (image) => { if (current) setQr(image) },
      () => { if (current) setQrError('Could not display the QR code. Share the link below.') },
    )
    return () => { current = false }
  }, [link])

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopyStatus('Link copied.')
    } catch {
      setCopyStatus('Copy the link from the address field.')
    }
  }

  return (
    <section className="share" aria-label="Share lobby">
      {qr && <img src={qr} width={120} height={120} alt={`QR code for the ${event.name} lobby`} />}
      <div className="share-info">
        <h3>Share lobby</h3>
        <Feedback>{qrError}</Feedback>
        <input aria-label="Public lobby link" readOnly value={link} onFocus={(focus) => focus.currentTarget.select()} />
        <div className="share-actions">
          <button className="secondary" onClick={() => void copyLink()}>Copy link</button>
          <a href={lobbyPath(event.join_code)}>Open lobby ↗</a>
        </div>
        {copyStatus && <small role="status">{copyStatus}</small>}
      </div>
    </section>
  )
}
