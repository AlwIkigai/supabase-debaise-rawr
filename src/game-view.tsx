import { useState } from 'react'
import { BattlefieldMap } from './battlefield-map'
import './battle.css'

export type Faction = 'sun' | 'moon'
export type DeviceOS = 'android' | 'apple' | 'unsupported'
export type Act = 'lobby' | 'rivalry' | 'cooperation' | 'sacrifice' | 'eclipse'
export type PlayerStatus = 'active' | 'waitlisted' | 'spectator' | 'ghost'

export interface Player {
  id: string
  name: string
  faction: Faction | null
  status: PlayerStatus
  level: number
  xp: number
  power: number
  queuePosition: number | null
}

export interface GameState {
  act: Act
  player: Player | null
  players: Player[]
  factions: { faction: Faction; health: number; score: number; players: number }[]
  voting: { accepted: number; eligible: number; vote: boolean | null; passed: boolean }
  boss: { health: number; maxHealth: number }
  champions: Player[]
  ready: Record<Faction, boolean>
  legends: Player[]
  finished: boolean
}

export type GameAction = { type: 'attack' | 'finale' } | { type: 'vote'; accept: boolean } | { type: 'sacrifice'; target: string }

const factionNames = { sun: 'Order of the Sun', moon: 'Order of the Moon' }
const factionSigils = { sun: '☀︎', moon: '☾' }
const sceneTitles = { lobby: 'Gather your forces', rivalry: 'The Device War', cooperation: 'The Common Enemy', sacrifice: 'The Ultimate Sacrifice', eclipse: 'Eclipse' }
const initialFactionHealth = 1000
export const actNames = { lobby: 'Lobby', rivalry: 'Act I · Rivalry', cooperation: 'Act II · Cooperation', sacrifice: 'Act III · Sacrifice', eclipse: 'Eclipse' }

export function detectDeviceOS(): DeviceOS {
  const ua = navigator.userAgent
  if (/Windows|CrOS|iPad|iPod|Tablet|Android TV|Smart-TV|Silk\/|Kindle|Wear OS/i.test(ua)) return 'unsupported'
  if (/\biPhone\b/i.test(ua)) return 'apple'
  if (/\bAndroid\b/i.test(ua) && /\bMobile\b/i.test(ua)) return 'android'
  return 'unsupported'
}

export function DeviceConsent({ busy, onJoin }: { busy: boolean; onJoin: (device: DeviceOS, consented: boolean) => void }) {
  return (
    <section className="game-consent" aria-labelledby="device-consent-title">
      <h2 id="device-consent-title">Choose how to join</h2>
      <p className="muted">Play on an iPhone or Android phone. Laptops and tablets can watch. Allow a device check to join, or choose Watch only.</p>
      <div className="game-buttons">
        <button className="primary" disabled={busy} onClick={() => onJoin(detectDeviceOS(), true)}>{busy ? 'Joining…' : 'Allow and join'}</button>
        <button className="secondary" disabled={busy} onClick={() => onJoin('unsupported', false)}>Watch only</button>
      </div>
    </section>
  )
}

function BossHealth({ label, health, maxHealth }: { label: string; health: number; maxHealth: number }) {
  return (
    <div className="game-meter game-boss-health">
      <span className="game-meter-label"><strong>{label}</strong>{' '}<span className="game-value" key={health}>{health} / {maxHealth} HP</span></span>
      <progress aria-label={label} max={maxHealth} value={health} />
    </div>
  )
}

function ExperienceGain({ xp }: { xp: number }) {
  // A refreshed player snapshot confirms the award, including after a delayed response.
  const [last, setLast] = useState({ total: xp, gain: 0 })
  if (xp !== last.total) setLast({ total: xp, gain: Math.max(0, xp - last.total) })
  return <p className="battle-reward" role="status" aria-atomic="true">
    {last.gain > 0 && <span key={last.total}>+{last.gain} XP earned</span>}
  </p>
}

export function GameView({ game, pending, onAction }: { game: GameState; pending: boolean; onAction: (action: GameAction) => void }) {
  const [strike, setStrike] = useState(0)
  const [targetId, setTargetId] = useState('')
  const [confirmingId, setConfirmingId] = useState('')
  const { act, player, players, factions, voting, boss, champions, ready, legends, finished } = game
  const canPlay = player?.status === 'active'
  const targets = players.filter((other) => other.status === 'active' && other.faction && other.faction !== player?.faction)
  const selectedTarget = targets.find((target) => target.id === targetId)
  const factionRemaining = players.filter((other) => other.status === 'active' && other.faction === player?.faction).length
  const confirming = selectedTarget && confirmingId === selectedTarget.id
  const acceptance = voting.eligible ? Math.floor(100 * voting.accepted / voting.eligible) : 0
  const rivalryEnded = factions.some((faction) => faction.health === 0)

  return (
    <section className="game" data-act={act} data-faction={player?.faction} data-player-status={player?.status} data-finished={finished || undefined} aria-labelledby="game-title">
      <header className="battle-heading">
        <span key={act} className="battle-illustration" aria-hidden="true" />
        <p className="game-act" role="status"><span key={act}>{actNames[act]}</span></p>
        <h2 id="game-title">{finished && act === 'eclipse' ? 'The world is saved' : sceneTitles[act]}</h2>
        {act !== 'lobby' && <BattlefieldMap game={game} strike={strike} />}
      </header>

      {act === 'lobby' && <p className="muted">{player?.status === 'waitlisted' ? 'You’ll join your faction if a spot opens before Act I.' : 'The host will start Act I.'}</p>}

      {act === 'rivalry' && <>
        <p className="muted">{rivalryEnded ? 'The battle is over. Wait for your host to open Act II.' : canPlay ? 'Attack to earn XP and damage the opposing faction.' : 'Watch the factions battle for control.'}</p>
        {canPlay && !rivalryEnded && <button className="primary game-action strike-command" disabled={pending} aria-label={pending ? 'Attacking…' : 'Attack'} onClick={() => {
          setStrike(count => count + 1)
          onAction({ type: 'attack' })
        }}>{pending ? 'Attacking…' : player?.faction === 'moon' ? 'Attack · Crescent slash' : 'Attack · Solar cleave'}</button>}
        {canPlay && player && <ExperienceGain key={player.id} xp={player.xp} />}
      </>}

      {act === 'cooperation' && <>
        <p className="muted">The Sun can strike and the Moon can shield. At least 80% of active players must accept, with both factions represented.</p>
        {canPlay && !voting.passed && <div className="game-buttons">
          <button className="primary" disabled={pending || voting.vote === true} onClick={() => onAction({ type: 'vote', accept: true })}>{voting.vote === true ? 'Accepted' : 'Accept'}</button>
          <button className="secondary" disabled={pending || voting.vote === false} onClick={() => onAction({ type: 'vote', accept: false })}>{voting.vote === false ? 'Refused' : 'Refuse'}</button>
        </div>}
        <div className="game-meter" role="status"><strong className="game-value" key={acceptance}>{acceptance}% accepted</strong><progress aria-label="Cooperation acceptance" max={100} value={acceptance} /><span>{voting.accepted} of {voting.eligible} active players{voting.passed ? ' · Common enemy defeated' : ''}</span></div>
        {boss.maxHealth > 0 && <BossHealth label="Common enemy health" {...boss} />}
      </>}

      {act === 'sacrifice' && <>
        <p className="muted">{canPlay ? 'Transfer your power to an active player of the other faction. You’ll watch the rest as a ghost.' : player?.status === 'ghost' ? 'Your power has passed to the other faction. Watch the rest as a ghost.' : 'Watch the remaining players pass their power across factions.'}</p>
        {canPlay && (factionRemaining <= 1 ? <p className="joined">You are your faction’s last survivor.</p> : <div className="form">
          <label htmlFor="sacrifice-target">Pass your power to</label>
          <select id="sacrifice-target" value={selectedTarget?.id ?? ''} disabled={pending} onChange={(event) => { setTargetId(event.target.value); setConfirmingId('') }}>
            <option value="">Select an opposing player</option>
            {targets.map((target) => <option value={target.id} key={target.id}>{target.name} · Level {target.level}</option>)}
          </select>
          {confirming && <p className="muted game-confirmation" role="status">Give all your power to {selectedTarget.name} and become a ghost?</p>}
          <div className="game-buttons">
            <button className="primary" disabled={!selectedTarget || pending} onClick={() => {
              if (!selectedTarget) return
              if (confirming) onAction({ type: 'sacrifice', target: selectedTarget.id })
              else setConfirmingId(selectedTarget.id)
            }}>{confirming ? 'Confirm sacrifice' : 'Sacrifice'}</button>
            {confirming && <button className="secondary" disabled={pending} onClick={() => setConfirmingId('')}>Cancel</button>}
          </div>
        </div>)}
        {boss.maxHealth > 0 && <BossHealth label="Final boss health" {...boss} />}
      </>}

      {act === 'eclipse' && <>
        <ul className="game-roster game-champions" aria-label="Champions">{champions.map((champion) => <li key={champion.id} data-faction={champion.faction}>
          <span>{champion.faction === 'sun' ? 'The Last Sun' : 'The Last Moon'} · {champion.name}</span><strong>{champion.power} power{champion.faction && ready[champion.faction] ? ' · Ready' : ''}</strong>
        </li>)}</ul>
        {!finished && canPlay && player?.faction && champions.some((champion) => champion.id === player.id) && <button className="primary game-action" disabled={pending || ready[player.faction]} onClick={() => onAction({ type: 'finale' })}>{ready[player.faction] ? 'Waiting for the other champion' : 'Unleash final attack'}</button>}
      </>}

      {canPlay && pending && <p className="game-pending" role="status">Sending action…</p>}

      {player && <div className="game-identity" role="status">
        <strong>{player.faction ? factionNames[player.faction] : 'Spectator'}</strong>{' '}
        {canPlay && <span className="battle-stats">Level {player.level} · <span className="game-value" key={player.xp}>{player.xp} XP</span> · {player.power} Power</span>}
        {player.status === 'ghost' && <span>Ghost spectator</span>}
        {player.status === 'waitlisted' && <span>Waitlisted{player.queuePosition ? ` · Position ${player.queuePosition}` : ''}</span>}
      </div>}
      <div className="faction-grid" aria-label="Faction standings">
        {factions.map((faction) => <div className={`faction-card faction-card--${faction.faction}`} key={faction.faction}>
          <strong><span className="faction-sigil" aria-hidden="true">{factionSigils[faction.faction]}</span>{' '}{factionNames[faction.faction]}</strong>
          {act === 'rivalry' && <><progress aria-label={`${factionNames[faction.faction]} health`} max={initialFactionHealth} value={faction.health} /><span className="game-value" key={faction.health}>{faction.health} HP</span></>}
          <span>{faction.players} playing · {faction.score} points</span>
        </div>)}
      </div>
      {act === 'rivalry' && players.some((other) => other.xp > 0) && <ol className="game-roster" aria-label="XP leaderboard">
        {players.filter((other) => other.xp > 0).sort((a, b) => b.xp - a.xp).slice(0, 5).map((other) =>
          <li key={other.id}><span>{other.name}</span><strong>{other.xp} XP</strong></li>)}
      </ol>}

      {legends.length > 0 && <section className="game-legends" aria-labelledby="legends-title">
        <h3 id="legends-title">Hall of Legends</h3>
        <ul className="game-roster">{legends.map((legend) => <li key={legend.id}><span>{legend.name}</span><span>{legend.faction ? factionNames[legend.faction] : 'Spectator'}</span></li>)}</ul>
      </section>}
    </section>
  )
}
