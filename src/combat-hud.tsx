import { useEffect, useId, useState, type FormEvent } from 'react'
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

function CastChant({ skill, deadline, now, pending, onRelease }: {
  skill: CombatSkill; deadline: number; now: number; pending: boolean; onRelease: (chant: string) => void
}) {
  const [chant, setChant] = useState('')
  const inputId = useId()
  const art = skills[skill]
  const remaining = Math.max(0, deadline - now)
  const matches = chant.trim().toLowerCase() === art.chant
  const ready = remaining === 0 && matches && !pending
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
  const status = pending ? 'Sending command…' : recovering ? 'Recovering · ' + seconds(state.readyAt - now) + 's' : 'Ready'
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
                <small id={id + skill}>{!disabled && reason ? reason : art.cast ? art.cast + 's cast' : art.recovery + 's recovery'}</small>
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
              <small id={id + command}>{!disabled && reason ? reason : laneNames[state.lane + (back ? -1 : 1)]}</small>
            </button>
          })}
        </div>
      </>)}
    {onTechnique && actionError && <p className="combat-error" role="alert">{actionError}</p>}
    <p className="combat-reward" role="status" aria-atomic="true">{reward}</p>
  </section>
}
