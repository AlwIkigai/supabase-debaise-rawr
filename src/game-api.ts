import { ensureParticipantSession, getClient, getParticipantClient } from './event-api'
import type { CombatCommand, CombatSkill } from './combat'
import type { Act, DeviceOS, Faction, GameAction, GameState, Player } from './game-view'

export type GamePhase = Act | 'finished'

export interface GameStateRow {
  event_id: string
  phase: GamePhase
  team_capacity: number
  sun_active: number
  moon_active: number
  sun_waiting: number
  moon_waiting: number
  sun_health: number
  moon_health: number
  sun_score: number
  moon_score: number
  boss_health: number
  boss_max_health: number
  vote_eligible: number
  votes_accept: number
  votes_refuse: number
  cooperation_passed: boolean
  sun_champion_id: string | null
  moon_champion_id: string | null
  sun_finale_ready: boolean
  moon_finale_ready: boolean
  updated_at: string
  raid_attack_at?: string | null
  raid_attack_seq?: number
}

export interface GamePlayerRow {
  id: string
  event_id: string
  faction: Faction | null
  player_state: 'active' | 'waitlisted' | 'spectator' | 'ghost'
  queue_position: number | null
  xp: number
  level: number
  power: number
  attack_count: number
  mp: number
  mp_updated_at: string
  ready_at: string
  valor: number
  lane: number
  cast_skill: CombatSkill | null
  cast_ready_at: string | null
  cast_phase: Act | null
  last_skill: CombatCommand | null
  last_amount: number
  joined_at: string
  raid_hp?: number
  raid_guard_until?: string | null
  raid_down_until?: string | null
  raid_action_ready_at?: string | null
}

export interface GameSacrificeRow {
  event_id: string
  donor_player_id: string
  recipient_player_id: string
  power_transferred: number
  sacrificed_at: string
}

export interface GameSnapshot {
  available: boolean
  summary: GameStateRow | null
  me: GamePlayerRow | null
  players: GamePlayerRow[]
  sacrifices: GameSacrificeRow[]
  myVote: boolean | null
}

const empty = { summary: null, me: null, players: [], sacrifices: [], myVote: null }

export async function readGame(eventId: string, admin: boolean, signedIn: boolean): Promise<GameSnapshot> {
  const client = admin ? getClient() : getParticipantClient()
  const { data: summary, error } = await client.from('game_state').select('*').eq('event_id', eventId).maybeSingle()
  if (error?.code === '42P01' || error?.code === 'PGRST205') return { ...empty, available: false }
  if (error) throw error
  if (!summary) return { ...empty, available: true }

  let me: GamePlayerRow | null = null
  if (!admin && signedIn) {
    const result = await client.rpc('game_me', { p_event_id: eventId }).maybeSingle()
    if (result.error) throw result.error
    me = result.data
  }
  if (!admin && !me) return { ...empty, available: true, summary }

  const [players, sacrifices, vote] = await Promise.all([
    client.from('game_players').select('*').eq('event_id', eventId).order('joined_at'),
    client.from('game_sacrifices').select('*').eq('event_id', eventId).order('sacrificed_at'),
    !admin && summary.phase === 'cooperation' ? client.rpc('game_my_vote', { p_event_id: eventId }) : null,
  ])
  const detailError = players.error ?? sacrifices.error ?? vote?.error
  if (detailError) throw detailError
  return { available: true, summary, me, players: players.data ?? [], sacrifices: sacrifices.data ?? [], myVote: vote?.data ?? null }
}

export async function registerPlayer(code: string, device: DeviceOS, consented: boolean) {
  const { client } = await ensureParticipantSession()
  const { error } = await client.rpc('game_join', { p_join_code: code, p_device_os: device, p_consented: consented }).single()
  if (error) throw error
}

export async function configureGame(eventId: string, capacity: number) {
  const { error } = await getClient().rpc('game_configure', { p_event_id: eventId, p_team_capacity: capacity }).single()
  if (error) throw error
}

export async function advanceGame(eventId: string, phase: GamePhase, next: GamePhase) {
  const { error } = await getClient().rpc('game_advance', { p_event_id: eventId, p_expected_phase: phase, p_next_phase: next }).single()
  if (error) throw error
}

export async function playGame(eventId: string, player: GamePlayerRow, action: GameAction) {
  const client = getParticipantClient()
  const p_event_id = eventId
  switch (action.type) {
    case 'technique': {
      const { error } = await client.rpc('game_technique', {
        p_event_id, p_attack_number: player.attack_count + 1, p_technique: action.technique, p_chant: action.chant ?? null,
      }).single()
      if (error) throw error
      break
    }
    case 'raid_support': {
      const { error } = await client.rpc('raid_support', { p_event_id, p_action: action.action, p_target: action.target ?? null }).single()
      if (error) throw error
      break
    }
    case 'vote': {
      const { error } = await client.rpc('game_vote', { p_event_id, p_accept: action.accept }).single()
      if (error) throw error
      break
    }
    case 'sacrifice': {
      const { error } = await client.rpc('game_sacrifice', { p_event_id, p_recipient_player_id: action.target, p_confirmed: true }).single()
      if (error) throw error
      break
    }
    case 'finale': {
      const { error } = await client.rpc('game_cast_finale', { p_event_id }).single()
      if (error) throw error
      break
    }
  }
}

function displayPlayer(row: GamePlayerRow): Player {
  const group = row.faction === 'sun' ? 'Sun' : row.faction === 'moon' ? 'Moon' : 'Spectator'
  return {
    id: row.id, name: `${group} ${row.id.slice(0, 4).toUpperCase()}`, faction: row.faction, status: row.player_state,
    level: row.level, xp: row.xp, power: row.power, queuePosition: row.queue_position,
    raid: typeof row.raid_hp === 'number' ? { hp: row.raid_hp, guardUntil: Date.parse(row.raid_guard_until ?? '') || 0, downUntil: Date.parse(row.raid_down_until ?? '') || 0, readyAt: Date.parse(row.raid_action_ready_at ?? '') || 0 } : undefined,
    combat: {
      sequence: row.attack_count, mp: row.mp ?? 40, mpUpdatedAt: Date.parse(row.mp_updated_at) || Date.now(),
      valor: row.valor ?? 0, lane: row.lane ?? 0, readyAt: Date.parse(row.ready_at) || 0,
      castSkill: row.cast_skill ?? null, castReadyAt: row.cast_ready_at ? Date.parse(row.cast_ready_at) : null,
      castPhase: row.cast_phase ?? null, lastSkill: row.last_skill ?? null, lastAmount: row.last_amount ?? 0,
    },
  }
}

export function toGameView(snapshot: GameSnapshot, summary: GameStateRow): GameState {
  const players = snapshot.players.map(displayPlayer)
  return {
    act: summary.phase === 'finished' ? 'eclipse' : summary.phase,
    player: snapshot.me ? displayPlayer(snapshot.me) : null,
    players,
    factions: [
      { faction: 'sun', health: summary.sun_health, score: summary.sun_score, players: summary.sun_active },
      { faction: 'moon', health: summary.moon_health, score: summary.moon_score, players: summary.moon_active },
    ],
    voting: { accepted: summary.votes_accept, eligible: summary.vote_eligible, vote: snapshot.myVote, passed: summary.cooperation_passed },
    boss: { health: summary.boss_health, maxHealth: summary.boss_max_health },
    raid: summary.raid_attack_at && typeof summary.raid_attack_seq === 'number' ? { nextAt: Date.parse(summary.raid_attack_at), sequence: summary.raid_attack_seq } : undefined,
    champions: players.filter((player) => player.id === summary.sun_champion_id || player.id === summary.moon_champion_id),
    ready: { sun: summary.sun_finale_ready, moon: summary.moon_finale_ready },
    legends: snapshot.sacrifices.flatMap((entry) => {
      const donor = players.find((player) => player.id === entry.donor_player_id)
      return donor ? [donor] : []
    }),
    finished: summary.phase === 'finished',
  }
}
