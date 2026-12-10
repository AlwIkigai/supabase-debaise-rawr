import { createClient } from '@supabase/supabase-js'

export type EventStatus = 'lobby' | 'active' | 'completed'

export interface EventRow {
  id: string
  name: string
  join_code: string
  status: EventStatus
  participant_count: number
  created_at: string
}

type Database = {
  public: {
    Tables: {
      events: { Row: EventRow & Record<string, unknown>; Insert: never; Update: never; Relationships: [] }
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
    }
  }
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const supabase = url && publishableKey ? createClient<Database>(url, publishableKey) : null
let participantClient: typeof supabase = null

const eventFields = 'id,name,join_code,status,participant_count,created_at'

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
  const query = getClient().from('events').select(eventFields)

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

export async function joinEvent(code: string) {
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
    case 'invalid_credentials': return 'Check your email and password and try again.'
    case 'over_request_rate_limit': return 'Too many attempts. Wait a moment and try again.'
    default: return fallback
  }
}
