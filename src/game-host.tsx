import { useState, type FormEvent } from 'react'
import { actNames, type Act } from './game-view'

interface HostGameProps {
  act: Act
  capacity: number
  waiting: number
  busy: boolean
  advanceTo: Act | null
  onConfigure: (capacity: number) => void
  onAdvance: () => void
}

export function GameHost({ act, capacity, waiting, busy, advanceTo, onConfigure, onAdvance }: HostGameProps) {
  const [limit, setLimit] = useState(String(capacity))

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = Number(limit)
    if (Number.isSafeInteger(next) && next >= 1 && next <= 100) onConfigure(next)
  }

  return (
    <section className="game-admin" aria-label="Game controls">
      <div className="section-heading"><h3>{actNames[act]}</h3><span className="muted">{waiting} waiting</span></div>
      {act === 'lobby' && <form className="form" onSubmit={save}>
        <label htmlFor="team-capacity">Capacity per faction</label>
        <input id="team-capacity" type="number" min={1} max={100} step={1} required value={limit} disabled={busy} onChange={(event) => setLimit(event.target.value)} />
        <p className="muted">Seats are balanced automatically before Act I.</p>
        <button type="submit" className="secondary" disabled={busy}>Save capacity</button>
      </form>}
      {advanceTo && <button className="primary" disabled={busy} onClick={onAdvance}>Start {actNames[advanceTo]}</button>}
    </section>
  )
}
