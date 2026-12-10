import { createClient } from '@supabase/supabase-js'
import type { GamePhase, GamePlayerRow, GameSacrificeRow, GameStateRow } from './game-api'

export type EventStatus = 'lobby' | 'active' | 'completed'

export interface EventRow {
  id: string
  name: string
  join_code: string
  status: EventStatus
  participant_count: number
  created_at: string
  scheduled_start_at?: string | null
}

type Database = {
  public: {
    Tables: {
      events: { Row: EventRow & Record<string, unknown>; Insert: never; Update: never; Relationships: [] }
      game_state: ReadOnlyTable<GameStateRow>
      game_players: ReadOnlyTable<GamePlayerRow>
      game_sacrifices: ReadOnlyTable<GameSacrificeRow>
    }
    Views: Record<never, never>
    Functions: {
      is_event_admin: { Args: Record<never, never>; Returns: boolean }
      create_event: { Args: { p_name: string }; Returns: EventRow[] }
      transition_event: {
        Args: { p_event_id: string; p_expected_status: EventStatus; p_next_status: EventStatus }
        Returns: EventRow[]
      }
      join_event: { Args: { p_join_code: string }; Returns: EventRow[] }
      game_configure: { Args: { p_event_id: string; p_team_capacity: number }; Returns: GameStateRow[] }
      game_join: { Args: { p_join_code: string; p_device_os: string; p_consented: boolean }; Returns: GamePlayerRow[] }
      game_me: { Args: { p_event_id: string }; Returns: GamePlayerRow[] }
      game_my_vote: { Args: { p_event_id: string }; Returns: boolean | null }
      game_advance: { Args: { p_event_id: string; p_expected_phase: GamePhase; p_next_phase: GamePhase }; Returns: GameStateRow[] }
      game_technique: {
        Args: { p_event_id: string; p_attack_number: number; p_technique: string; p_chant: string | null }
        Returns: GamePlayerRow[]
      }
      raid_support: { Args: { p_event_id: string; p_action: string; p_target: string | null }; Returns: GamePlayerRow[] }
      game_attack: { Args: { p_event_id: string; p_attack_number: number }; Returns: GamePlayerRow[] }
      game_vote: { Args: { p_event_id: string; p_accept: boolean }; Returns: GameStateRow[] }
      game_sacrifice: { Args: { p_event_id: string; p_recipient_player_id: string; p_confirmed: boolean }; Returns: GamePlayerRow[] }
      game_cast_finale: { Args: { p_event_id: string }; Returns: GameStateRow[] }
    }
  }
}

type ReadOnlyTable<Row> = { Row: Row & Record<string, unknown>; Insert: never; Update: never; Relationships: [] }

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const supabase = url && publishableKey ? createClient<Database>(url, publishableKey) : null
let participantClient: typeof supabase = null

export function getClient() {
  if (!supabase) throw new Error('Supabase is not configured.')
  return supabase
}

export function getParticipantClient() {
  if (!url || !publishableKey) throw new Error('Supabase is not configured.')
  participantClient ??= createClient<Database>(url, publishableKey, {
    auth: { storageKey: 'device-war-participant', detectSessionInUrl: false },
  })
  return participantClient
}

export const joinCodePattern = /^[A-Z0-9]{6}$/

export function normalizeCode(code: string) {
  return code.trim().toUpperCase()
}

export function lobbyPath(code: string) {
  return `/?join=${encodeURIComponent(code)}`
}

export async function fetchEvents(joinCode?: string): Promise<EventRow[]> {
  const query = getClient().from('events').select('*')

  if (joinCode) {
    const { data, error } = await query.eq('join_code', joinCode).maybeSingle()
    if (error) throw error
    return data ? [data] : []
  }

  const { data, error } = await query.order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function checkAdmin() {
  const { data, error } = await getClient().rpc('is_event_admin')
  if (error) throw error
  return data === true
}

export async function createEvent(name: string) {
  const { data, error } = await getClient().rpc('create_event', { p_name: name }).single()
  if (error) throw error
  return data
}

export async function transitionEvent(event: EventRow, nextStatus: EventStatus) {
  const { error } = await getClient().rpc('transition_event', {
    p_event_id: event.id,
    p_expected_status: event.status,
    p_next_status: nextStatus,
  }).single()
  if (error) throw error
}

export async function ensureParticipantSession() {
  const client = getParticipantClient()
  const { data: sessionData, error: sessionError } = await client.auth.getSession()
  if (sessionError) throw sessionError

  let user = sessionData.session?.user
  if (!user) {
    const { data, error } = await client.auth.signInAnonymously()
    if (error) throw error
    user = data.user ?? undefined
  }
  if (!user) throw new Error('Unable to establish a participant session.')
  return { client, user }
}

export async function joinEvent(code: string) {
  const { client, user } = await ensureParticipantSession()
  const { data, error } = await client.rpc('join_event', { p_join_code: code }).single()
  if (error) throw error
  return { event: data, userId: user.id }
}

export function eventError(error: unknown, fallback: string) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined

  switch (code) {
    case '42501': return 'Your account does not have permission for this action.'
    case 'P0002': return 'This event could not be found.'
    case '22023': return 'Check the information you entered and try again.'
    case '23514': return 'The event status changed. Check the latest status and try again.'
    case '55000': return 'Wait a moment before attacking again.'
    case 'invalid_credentials': return 'Check your email and password and try again.'
    case 'over_request_rate_limit': return 'Too many attempts. Wait a moment and try again.'
    default: return fallback
  }
}
