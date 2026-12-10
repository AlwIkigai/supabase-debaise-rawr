import { useEffect, useState } from 'react'
import type { EventStatus } from './event-api'
import type { GamePhase } from './game-api'
import './daily-round.css'

const singapore = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const local = new Intl.DateTimeFormat(undefined, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
})

export function isNightly(startAt: string) {
  return singapore.formatToParts(new Date(startAt)).some(part => part.type === 'hour' && part.value === '20')
}

export function RoundTime({ value }: { value: string | number }) {
  const date = new Date(value)
  return <time dateTime={date.toISOString()}>
    {singapore.format(date)} Singapore
    {local.resolvedOptions().timeZone !== 'Asia/Singapore' && <span className="round-local-time">Your time · {local.format(date)}</span>}
  </time>
}

const deadlines = {
  lobby: { label: 'Round begins', minutes: 0 },
  rivalry: { label: 'Act I ends', minutes: 3 },
  cooperation: { label: 'Act II ends', minutes: 5 },
  sacrifice: { label: 'Act III ends', minutes: 7 },
  eclipse: { label: 'Finale ends', minutes: 8 },
  finished: { label: 'Round ended', minutes: 8 },
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: number
    const tick = () => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const current = Date.now()
      setNow(current)
      if (current < deadline) timer = window.setTimeout(tick, Math.min(1000, deadline - current))
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', tick) }
  }, [deadline])
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  if (!remaining) return <span className="round-sync">Awaiting round update</span>
  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const seconds = String(remaining % 60).padStart(2, '0')
  return <span className="round-countdown" role="timer" aria-live="off">{hours ? hours + ':' : ''}{String(minutes).padStart(2, '0')}:{seconds}</span>
}

export function RoundClock({ startAt, status, phase }: { startAt: string; status: EventStatus; phase?: GamePhase }) {
  const finished = status === 'completed' || phase === 'finished'
  const timing = finished ? deadlines.finished : phase ? deadlines[phase] : status === 'lobby' ? deadlines.lobby : { label: 'Round ends', minutes: 8 }
  const deadline = Date.parse(startAt) + timing.minutes * 60_000
  if (!Number.isFinite(deadline)) return null
  return <section className="round-clock" aria-label={isNightly(startAt) ? 'Daily round schedule' : 'Hourly playtest schedule'}>
    <div><strong>{timing.label}</strong><RoundTime value={deadline} /></div>
    {!finished && <Countdown deadline={deadline} />}
  </section>
}

export function IntroScroll() {
  return <aside className="round-scroll" aria-labelledby="round-scroll-title">
    <h2 id="round-scroll-title">Summons to the battlefield</h2>
    <p>The Sun holds the western keep. The Moon holds the eastern gate. At the bell, both orders march for the bridge.</p>
    <p>Enlist before the bell or join during play. The eight-minute round advances automatically, even for a lone champion.</p>
  </aside>
}
