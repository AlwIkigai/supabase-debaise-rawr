import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { skills, type CombatCommand, type CombatSkill } from './combat'
import { illustratedUnitPosition } from './battlefield-units'
import type { Act, Player } from './game-view'
import './battlefield-fallback-fx.css'

type Cue = { key: string; skill: CombatCommand; name: string; amount: number; from: string; fromTop: string; to: string; until: number }

const marks: Record<CombatCommand, string> = {
  sonic_blade: '☄', rising_phoenix: '✶', indignation: 'ϟ', meteor_swarm: '☄', heal: '✚', advance: '➤', retreat: '↩',
}

function CastingMark({ skill, expires, position }: { skill: CombatSkill; expires: number; position: CSSProperties }) {
  const [expired, setExpired] = useState(() => expires <= Date.now())
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, expires - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expires])
  if (expired) return null
  return <span className="field-fallback-charge" style={position}>{marks[skill]} {skills[skill].label}</span>
}

export function IllustratedCombatFx({ players, act }: { players: readonly Player[]; act: Act }) {
  const prior = useRef<{ act: Act; sequences: Map<string, number> } | null>(null)
  const [cues, setCues] = useState<Cue[]>([])
  useEffect(() => {
    const sequences = new Map<string, number>()
    const next: Cue[] = []
    const now = Date.now()
    for (const [index, player] of players.entries()) {
      const c = player.combat
      if (!c) continue
      sequences.set(player.id, c.sequence)
      const previous = prior.current?.sequences.get(player.id)
      if (prior.current?.act !== act || previous === undefined || c.sequence <= previous || !c.lastSkill) continue
      const skill = c.lastSkill
      const origin = illustratedUnitPosition(players, index)
      const fromTop = (100 - parseInt(origin.bottom) - 12) + '%'
      const home = player.faction === 'sun' ? 19 : 81
      const step = skill === 'advance' || skill === 'retreat'
      const to = step ? origin.left : (skill === 'heal' ? home : act === 'rivalry' ? 100 - home : 50) + '%'
      next.push({ key: player.id + ':' + c.sequence, skill, name: player.name, amount: c.lastAmount,
        from: origin.left, fromTop, to, until: now + (skill === 'meteor_swarm' ? 1800 : 1150) })
    }
    const changedAct = prior.current?.act !== act
    prior.current = { act, sequences }
    if (changedAct) setCues([])
    else if (next.length) setCues(old => [...old.filter(cue => cue.until > now), ...next].slice(-4))
  }, [players, act])

  useEffect(() => {
    if (!cues.length) return
    const next = Math.min(...cues.map(cue => cue.until))
    const timer = window.setTimeout(() => setCues(old => old.filter(cue => cue.until > Date.now())), Math.max(0, next - Date.now() + 5))
    return () => window.clearTimeout(timer)
  }, [cues])

  return <div className="field-fallback-fx" aria-hidden="true">
    {players.map((player, index) => {
      const c = player.combat
      return c?.castSkill && c.castReadyAt !== null && c.castPhase === act && <CastingMark
        key={player.id + ':' + c.castReadyAt} skill={c.castSkill} expires={c.castReadyAt + 20_000} position={illustratedUnitPosition(players, index)} />
    })}
    {cues.map(cue => {
      const label = cue.skill === 'advance' ? 'Advance' : cue.skill === 'retreat' ? 'Retreat' : skills[cue.skill].label
      return <span key={cue.key} data-skill={cue.skill} className="field-fallback-cue"
        style={{ '--fx-from': cue.from, '--fx-origin-top': cue.fromTop, '--fx-to': cue.to } as CSSProperties}>
        <i>{marks[cue.skill]}</i><b>{cue.name} · {label}{cue.amount > 0 ? ' · ' + cue.amount : ''}</b>
      </span>
    })}
  </div>
}
