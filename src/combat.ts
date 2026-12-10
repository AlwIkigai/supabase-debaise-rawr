import type { Act, GameState } from './game-view'

export type CombatSkill = 'sonic_blade' | 'rising_phoenix' | 'indignation' | 'meteor_swarm' | 'heal'
export type CombatCommand = CombatSkill | 'advance' | 'retreat'

export interface CombatState {
  sequence: number
  mp: number
  mpUpdatedAt: number
  valor: number
  lane: number
  readyAt: number
  castSkill: CombatSkill | null
  castReadyAt: number | null
  castPhase: Act | null
  lastSkill: CombatCommand | null
  lastAmount: number
}

interface Skill {
  label: string
  school: 'Valor' | 'Magic' | 'Restoration'
  power: number
  mp: number
  valor: number
  recovery: number
  cast: number
  chant?: string
  description: string
}

export const skills: Record<CombatSkill, Skill> = {
  sonic_blade: {
    label: 'Sonic Blade', school: 'Valor', power: 19, mp: 0, valor: 0, recovery: 2, cast: 0,
    description: 'Send a blade of wind from any bank. A hit builds 1 Valor.',
  },
  rising_phoenix: {
    label: 'Rising Phoenix', school: 'Valor', power: 65, mp: 0, valor: 2, recovery: 4, cast: 0,
    description: 'Dive through the target in flame. Strike from the bridge or far bank.',
  },
  indignation: {
    label: 'Indignation', school: 'Magic', power: 85, mp: 26, valor: 0, recovery: 4, cast: 2.5, chant: 'sky awaken',
    description: 'Inscribe a seal, then speak its chant to call down lightning.',
  },
  meteor_swarm: {
    label: 'Meteor Swarm', school: 'Magic', power: 141, mp: 52, valor: 0, recovery: 7, cast: 5, chant: 'stars descend',
    description: 'Channel a constellation, then release a shower of falling stars.',
  },
  heal: {
    label: 'Heal', school: 'Restoration', power: 55, mp: 24, valor: 0, recovery: 5, cast: 0,
    description: 'Restore HP to your damaged keep during the rivalry.',
  },
}

export function manaAt(combat: CombatState, now: number) {
  return Math.min(60, combat.mp + Math.floor(Math.max(0, now - combat.mpUpdatedAt) / 500))
}

const combatErrors: Record<string, string> = {
  'You are downed. Wait for recovery or an ally.': 'You are downed. Wait for recovery or an ally.',
  'The command is out of sequence': 'Your fighter has updated. Choose the command again.',
  'Combat is closed for this player': 'Combat has ended for your fighter in this act.',
  'Finish your current cast first': 'Release your charged spell or let the chant expire.',
  'Technique is recovering': 'Your fighter is still recovering.',
  'Heal requires a damaged standing keep in Rivalry': 'Heal needs a damaged friendly keep in Act I.',
  'The alliance vote must finish the encounter': 'The boss is at its last HP. Vote to seal the alliance.',
  'Rising Phoenix requires two Valor and the bridge': 'Rising Phoenix needs 2 Valor and a position on the bridge or far bank.',
  'More MP is required': 'Your MP is still recharging.',
  'Start the cast first': 'That cast has expired. Begin casting again.',
  'Cast is still charging': 'Hold your chant until the seal is ready.',
  'The chant does not match': 'The words missed the seal. Check the chant and try again.',
}

export function techniqueError(error: unknown): string | undefined {
  if (typeof error === 'object' && error && 'message' in error && typeof error.message === 'string') {
    return Object.hasOwn(combatErrors, error.message) ? combatErrors[error.message] : undefined
  }
}

export function activeCast(game: GameState, now: number): CombatSkill | null {
  const combat = game.player?.combat
  if (!combat?.castSkill || combat.castReadyAt === null || combat.castPhase !== game.act) return null
  return now < combat.castReadyAt + 20_000 ? combat.castSkill : null
}

// Mirrors the server's admission rules to explain each unavailable command before tapping.
export function commandLock(game: GameState, command: CombatCommand, now: number): string | null {
  const player = game.player
  if (!player?.faction || player.status !== 'active') return 'Active fighters only'
  const { combat } = player
  const rivalry = game.act === 'rivalry'
  if (game.finished || (!rivalry && game.act !== 'cooperation')) return 'Combat is closed'
  if (rivalry && game.factions.some(f => f.health <= 0)) return 'The rivalry has ended'
  if (!rivalry && player.raid?.hp === 0) return 'Downed · wait for recovery or revival'
  if (!rivalry && game.voting.passed) return 'The alliance has prevailed'
  const casting = activeCast(game, now)
  if (casting) return 'Finish casting ' + skills[casting].label
  if (combat.readyAt > now) return 'Recovering · ' + Math.ceil((combat.readyAt - now) / 1000) + 's'
  const own = game.factions.find(f => f.faction === player.faction)
  const enemy = game.factions.find(f => f.faction !== player.faction)
  if (command === 'retreat') return combat.lane <= 0 ? 'Already at your keep' : null
  if (command === 'advance') {
    if (combat.lane >= 2) return 'Already on the far bank'
    if (combat.valor < combat.lane + 1) return 'Build ' + (combat.lane + 1) + ' Valor'
    const targetFraction = rivalry ? (enemy?.health ?? 1000) / 1000 : game.boss.health / Math.max(1, game.boss.maxHealth)
    if (combat.lane === 1 && targetFraction > .7) return 'Reduce the target to 70% HP'
    return null
  }
  if (command === 'heal') {
    if (!rivalry) return 'Keep healing opens in Act I'
    if ((own?.health ?? 1000) >= 1000) return 'Your keep has full HP'
  } else if (!rivalry && game.boss.health <= 1) return 'Accept the alliance to finish the boss'
  if (command === 'rising_phoenix' && combat.lane === 0) return 'Advance to the bridge'
  const skill = skills[command]
  if (combat.valor < skill.valor) return 'Requires ' + skill.valor + ' Valor'
  if (manaAt(combat, now) < skill.mp) return 'Requires ' + skill.mp + ' MP'
  return null
}
