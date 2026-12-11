import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { activeCast, commandLock, manaAt, skills, type CombatCommand, type CombatSkill, type CombatState } from './combat'
import type { GameState, Player } from './game-view'
import './skill-art.css'
import './combat-hud.css'

const arts: CombatSkill[] = ['sonic_blade', 'rising_phoenix', 'indignation', 'meteor_swarm', 'heal']
const laneNames = ['Home keep', 'Bridge', 'Far bank']
const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 100) / 10).toFixed(1)

export function FieldHealth({ game }: { game: GameState }) {
  const keeps = game.act === 'lobby' || game.act === 'rivalry'
  const bars = keeps
    ? game.factions.map(({ faction, health }) => ({
        key: faction, label: faction === 'sun' ? 'Sun Keep' : 'Moon Keep', health, max: 1000,
      }))
    : game.boss.maxHealth > 0 ? [{
      key: 'boss', label: game.act === 'cooperation' ? 'Common enemy' : 'Final boss',
      health: game.boss.health, max: game.boss.maxHealth,
    }] : []
  if (!bars.length) return null
  return <div className="field-health" role="group" aria-label="Battlefield health">
    {bars.map(bar => <div key={bar.key} className="field-health-bar" data-side={bar.key}>
      <span>{bar.label}</span><b>{bar.health.toLocaleString()} <small>HP</small></b>
      <progress aria-label={bar.label + ' health'} value={bar.health} max={bar.max} />
    </div>)}
  </div>
}

function useCombatClock(combat: CombatState) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: number
    function tick() {
      window.clearTimeout(timer)
      if (document.hidden) return
      const time = Date.now()
      setNow(time)
      if (manaAt(combat, time) < 60 || combat.readyAt > time || (combat.castReadyAt !== null && combat.castReadyAt + 20_000 > time)) {
        timer = window.setTimeout(tick, 250)
      }
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', tick) }
  }, [combat])
  return now
}

// Minimal browser speech recognition shape; not all browsers expose this API.
interface ChantRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}
const recognitionConstructor = () => {
  const browser = window as Window & {
    SpeechRecognition?: new () => ChantRecognition
    webkitSpeechRecognition?: new () => ChantRecognition
  }
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

function CastChant({ skill, deadline, now, pending, onRelease }: {
  skill: CombatSkill; deadline: number; now: number; pending: boolean; onRelease: (chant: string) => void
}) {
  const [chant, setChant] = useState('')
  const inputId = useId()
  const [listening, setListening] = useState(false)
  const [voiceMessage, setVoiceMessage] = useState('')
  const recognition = useRef<ChantRecognition | null>(null)
  const Recognition = recognitionConstructor()
  function stopListening() {
    const session = recognition.current
    recognition.current = null
    if (session) {
      session.onresult = null
      session.onerror = null
      session.onend = null
      session.abort()
    }
    setListening(false)
  }
  useEffect(() => () => {
    const session = recognition.current
    recognition.current = null
    if (session) {
      session.onresult = null
      session.onerror = null
      session.onend = null
      session.abort()
    }
  }, [])
  function speakChant() {
    if (listening) { stopListening(); setVoiceMessage('Listening stopped. You can still type.'); return }
    if (!Recognition || pending) return
    try {
      const session = new Recognition()
      recognition.current = session
      session.lang = 'en-SG'
      session.continuous = false
      session.interimResults = false
      session.maxAlternatives = 1
      session.onresult = event => {
        if (recognition.current !== session) return
        const heard = event.results[0]?.[0]?.transcript ?? ''
        const normalized = heard.toLowerCase().replace(/[.,!?;:]/g, '').trim().replace(/\s+/g, ' ')
        setChant(normalized.slice(0, 80))
        setVoiceMessage('Chant heard. Check the words, then release when ready.')
      }
      session.onerror = () => {
        if (recognition.current !== session) return
        setVoiceMessage('Voice unavailable or not recognized. Retry or type the chant.')
        setListening(false)
      }
      session.onend = () => {
        if (recognition.current !== session) return
        recognition.current = null
        setListening(false)
      }
      setListening(true)
      setVoiceMessage('Listening… speak the displayed chant.')
      session.start()
    } catch {
      stopListening()
      setVoiceMessage('Could not start microphone. Please type or try again.')
    }
  }
  const art = skills[skill]
  const remaining = Math.max(0, deadline - now)
  const matches = chant.trim().toLowerCase() === art.chant
  const ready = remaining === 0 && matches && !pending && !listening
  function release(event: FormEvent) {
    event.preventDefault()
    if (ready) onRelease(chant.trim())
  }
  return <form className="cast-chant" onSubmit={release}>
    <div className="cast-heading">
      <span className="skill-art" data-skill={skill} aria-hidden="true" />
      <div><small>{remaining ? 'Casting' : 'Ready to release'}</small><strong>{art.label}</strong></div>
      <span className="cast-time">{remaining > 0 ? seconds(remaining) + 's' : 'Ready'}</span>
    </div>
    <progress aria-label={art.label + ' cast progress'} max={art.cast * 1000} value={Math.max(0, art.cast * 1000 - remaining)} />
    <label htmlFor={inputId}>Chant <strong>“{art.chant}”</strong></label>
    <div className="cast-input-row">
      <input id={inputId} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
        maxLength={80} value={chant} onChange={event => setChant(event.target.value)} disabled={pending} />
      <button className="cast-release" type="submit" disabled={!ready}>{pending ? 'Releasing…' : 'Release'}</button>
    </div>
    {Recognition && <button className="secondary" type="button" aria-pressed={listening} disabled={pending} onClick={speakChant}>{listening ? 'Stop listening' : '🎙 Speak chant'}</button>}
    <p className="muted" role="status">{voiceMessage || (Recognition ? 'Optional microphone: your browser may send audio to its speech service. Or type the chant.' : 'Voice recognition is unavailable in this browser. Type the chant instead.')}</p>
    {chant && !matches && <p className="muted">Chant does not match yet. Check the displayed words.</p>}
  </form>
}

export type UseTechnique = (command: CombatCommand, chant?: string) => void

export function CombatDeck({ game, player, onTechnique, pending, reward, actionError }: {
  game: GameState; player: Player; onTechnique?: UseTechnique; pending: boolean; reward?: string; actionError?: string
}) {
  const state = player.combat
  const now = useCombatClock(state)
  const mana = Math.floor(manaAt(state, now))
  const cast = activeCast(game, now)
  const recovering = now < state.readyAt && !cast
  const blocked = game.finished ? 'Round complete' : game.act === 'rivalry' && game.factions.some(f => f.health <= 0) ? 'Rivalry ended · wait for Act II' : game.act === 'cooperation' && game.voting.passed ? 'Alliance prevailed · wait for next act' : null
  const status = pending ? 'Sending command…' : blocked ?? (recovering ? 'Recovering · ' + seconds(state.readyAt - now) + 's' : 'Ready')
  const disabled = pending || recovering
  const factionSize = Math.max(1, game.factions.find(faction => faction.faction === player.faction)?.players ?? 1)
  const id = useId()
  function issueCommand(command: CombatCommand) {
    if (!pending && !commandLock(game, command, Date.now())) onTechnique?.(command)
  }
  return <section className="combat-console" data-armed={Boolean(onTechnique) || undefined} aria-label={onTechnique ? 'Combat commands' : 'Combat resources'}>
    <div className="combat-readout">
      <div className="combat-pool combat-pool--mp"><span>MP</span><strong>{mana}<small>/60</small></strong>
        <progress aria-label="Mana" value={mana} max={60} /></div>
      <div className="combat-pool combat-pool--valor"><span>Valor</span><strong>{state.valor}<small>/3</small></strong>
        <span className="valor-pips" aria-hidden="true">{[1, 2, 3].map(level => <i data-charged={level <= state.valor || undefined} key={level} />)}</span></div>
      <div className="combat-location"><small>Position</small><strong>{laneNames[state.lane]}</strong></div>
    </div>
    {onTechnique && (cast ? <CastChant key={String(state.castReadyAt) + cast} skill={cast} deadline={state.castReadyAt ?? now}
      now={now} pending={pending} onRelease={chant => onTechnique(cast, chant)} />
      : <>
        <div className="combat-command-heading"><strong>Battle arts</strong><span aria-live="off" data-recovering={recovering || undefined}>{status}</span></div>
        <div className="combat-grid">
          {arts.map((skill, index) => {
            const art = skills[skill]
            const reason = commandLock(game, skill, now)
            const cost = art.mp ? art.mp + ' MP' : art.valor ? art.valor + ' Valor' : '+1 Valor'
            const amount = Math.ceil((art.power + player.level - 1) / factionSize)
            const power = skill === 'heal' ? '+' + amount + ' HP' : amount + ' DMG'
            return <button key={skill} type="button" className="combat-art" data-skill={skill} data-key={String(index + 1)}
              aria-label={art.label} aria-keyshortcuts={String(index + 1)} aria-describedby={id + skill + '-power ' + id + skill}
              title={art.description} disabled={disabled || Boolean(reason)} onClick={() => issueCommand(skill)}>
              <span className="skill-art" data-skill={skill} aria-hidden="true" />
              <span className="combat-art-copy"><strong>{art.label}</strong>
                <span className="combat-art-metrics" id={id + skill + '-power'}>{power} · {cost}</span>
                <small id={id + skill}>{reason ? reason : art.cast ? art.cast + 's cast' : art.recovery + 's recovery'}</small>
              </span>
              <kbd aria-hidden="true">{index + 1}</kbd>
            </button>
          })}
        </div>
        <div className="combat-movement" role="group" aria-label="Change position">
          {(['retreat', 'advance'] as const).map(command => {
            const back = command === 'retreat'
            const reason = commandLock(game, command, now)
            const direction = back ? 'Retreat' : 'Advance'
            const arrow = back ? 'ArrowLeft' : 'ArrowRight'
            return <button type="button" key={command} data-key={arrow} aria-keyshortcuts={arrow}
              aria-label={direction} aria-describedby={id + command} disabled={disabled || Boolean(reason)} onClick={() => issueCommand(command)}>
              <strong>{back ? '← ' : ''}{direction}{back ? '' : ' →'}</strong>
              <small id={id + command}>{reason ? reason : laneNames[state.lane + (back ? -1 : 1)]}</small>
            </button>
          })}
        </div>
      </>)}
    {onTechnique && actionError && <p className="combat-error" role="alert">{actionError}</p>}
    <p className="combat-reward" role="status" aria-atomic="true">{reward}</p>
  </section>
}
