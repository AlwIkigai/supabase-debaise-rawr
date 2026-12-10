import { useEffect, useRef, useState } from 'react'
import { skills } from './combat'
import type { GameAction, GameState } from './game-view'
import './raid.css'

const attacks = [
  { name: 'Divine Judgment', line: 'Be judged by the heavens!', detail: 'All fighters take damage.', damage: 18 },
  { name: 'Infernal Curse', line: 'Darkness shall consume you!', detail: 'One living fighter is targeted.', damage: 30 },
  { name: 'Twilight Cataclysm', line: 'Light and darkness, become one!', detail: 'Heavy damage to all fighters.', damage: 40 },
]
function speak(line: string, boss = false) {
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return
  const utterance = new SpeechSynthesisUtterance(line)
  utterance.lang = 'en'
  utterance.pitch = boss ? 0.65 : 1.05
  utterance.rate = boss ? 0.9 : 1
  window.speechSynthesis.speak(utterance)
}

export function RaidPanel({ game, pending, onAction }: { game: GameState; pending: boolean; onAction: (action: GameAction) => void }) {
  const [voice, setVoice] = useState(false)
  const [now, setNow] = useState(Date.now())
  const previous = useRef<{ id?: string; sequence?: number; cast?: string | null }>({})
  const announced = useRef('')
  const { player, raid, boss } = game
  const live = game.act === 'cooperation' && !game.voting.passed && Boolean(raid)
  const remaining = raid ? Math.max(0, Math.ceil((raid.nextAt - now) / 1000)) : 0
  const attack = attacks[(raid?.sequence ?? 0) % attacks.length]
  const enrage = boss.health > 0 && boss.health * 4 <= boss.maxHealth
  const warning = live && remaining <= 4
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window

  useEffect(() => {
    if (!live) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [live])

  useEffect(() => {
    const last = previous.current
    previous.current = { id: player?.id, sequence: player?.combat.sequence, cast: player?.combat.castSkill }
    if (!voice || !player || last.id !== player.id) return
    const combat = player.combat
    if (combat.castSkill && combat.castSkill !== last.cast) {
      speak('Casting ' + skills[combat.castSkill].label)
    } else if (combat.sequence > (last.sequence ?? combat.sequence) && combat.lastSkill &&
      combat.lastSkill !== 'advance' && combat.lastSkill !== 'retreat') {
      speak(skills[combat.lastSkill].label + '!')
    }
  }, [voice, player?.id, player?.combat.sequence, player?.combat.castSkill, player?.combat.lastSkill])

  useEffect(() => {
    if (!voice || !warning || !raid) return
    const key = String(raid.nextAt) + ':' + raid.sequence
    if (announced.current === key) return
    announced.current = key
    // Prefer the urgent boss warning over queued player spell lines.
    window.speechSynthesis.cancel()
    speak(attack.name + '! ' + attack.line, true)
  }, [voice, warning, raid?.nextAt, raid?.sequence, attack])

  useEffect(() => () => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }, [])

  const health = player?.raid
  const down = health?.hp === 0
  const active = live && player?.status === 'active' && Boolean(health)
  const cooldown = Math.max(0, Math.ceil(((health?.readyAt ?? 0) - now) / 1000))
  const disabled = pending || down || cooldown > 0
  const ally = game.players.find(p => p.status === 'active' && p.raid?.hp === 0 && p.id !== player?.id)

  function toggleVoice() {
    if (voice) window.speechSynthesis.cancel()
    else { window.speechSynthesis.cancel(); speak('Battle voice enabled.') }
    setVoice(!voice)
  }
  function support(action: 'guard' | 'heal' | 'revive', target?: string) {
    if (disabled) return
    if (voice) speak(action === 'guard' ? 'Absolute defence!' : action === 'heal' ? 'Healing light!' : 'Rise once more!')
    onAction({ type: 'raid_support', action, ...(target ? { target } : {}) })
  }

  return <div className="raid-panel">
    {supported && <button className="secondary raid-voice" type="button" aria-pressed={voice} onClick={toggleVoice}>
      {voice ? 'Voice: on' : 'Enable battle voice'}
    </button>}
    {live && <>
      <section className="raid-warning" data-warning={warning || undefined} role="status">
        <small>{enrage ? 'ENRAGED · ' : ''}{warning ? 'INCOMING ATTACK' : 'NEXT ENEMY ATTACK'}</small>
        <strong>{attack.name} · {remaining > 0 ? remaining + 's' : 'Resolving…'}</strong>
        <span>{attack.detail} {attack.damage + (enrage ? 8 : 0)} HP before defence.</span>
        {warning && <span className="raid-quote">{attack.line} Guard now!</span>}
      </section>
      {active && health && <>
        <div className="raid-health">
          <strong>Your HP · {health.hp}/100</strong>
          <progress aria-label="Your raid health" max={100} value={health.hp} />
          <span>{down ? 'Downed · recovery in ' + Math.max(0, Math.ceil((health.downUntil - now) / 1000)) + 's' : health.guardUntil > now ? 'Guard active' : 'Ready'}</span>
        </div>
        <div className="raid-controls">
          <button className="secondary" disabled={disabled} onClick={() => support('guard')}>Guard</button>
          <button className="secondary" disabled={disabled || health.hp >= 100} onClick={() => support('heal')}>Heal +35</button>
          <button className="secondary" disabled={disabled || !ally} onClick={() => support('revive', ally?.id)}>Revive ally</button>
        </div>
        {cooldown > 0 && <small>Support recovers in {cooldown}s</small>}
      </>}
    </>}
  </div>
}
