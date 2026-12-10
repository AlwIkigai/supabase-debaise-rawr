import { useCallback, useEffect, useRef, useState } from 'react'
import { getClient, getParticipantClient } from './event-api'
import { readGame, type GameSnapshot } from './game-api'

let nextChannel = 0

export function useGame(eventId?: string, admin = false) {
  const [userId, setUserId] = useState<string | null>(null)
  const [result, setResult] = useState<{ eventId: string; snapshot: GameSnapshot | null; error: string }>()
  const [live, setLive] = useState(false)
  const request = useRef(0)
  const snapshot = result?.eventId === eventId ? result?.snapshot : undefined
  const error = result?.eventId === eventId ? result?.error ?? '' : ''
  const available = snapshot?.available
  const canReadRoster = admin || Boolean(snapshot?.me)

  useEffect(() => {
    if (admin) return
    const { data } = getParticipantClient().auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null))
    return () => data.subscription.unsubscribe()
  }, [admin])

  const refresh = useCallback(async (joined = false) => {
    if (!eventId) return
    const current = ++request.current
    try {
      const data = await readGame(eventId, admin, joined || Boolean(userId))
      if (current === request.current) setResult({ eventId, snapshot: data, error: '' })
    } catch {
      if (current !== request.current) return
      setResult((previous) => ({ eventId, snapshot: previous?.eventId === eventId ? previous.snapshot : null, error: 'Could not load game data. Try again.' }))
    }
  }, [admin, eventId, userId])

  useEffect(() => {
    void refresh()
    return () => { request.current += 1 }
  }, [refresh])

  useEffect(() => {
    if (!eventId || available !== true) return
    const client = admin ? getClient() : getParticipantClient()
    const channel = client.channel(`device-war-game-${++nextChannel}`)
    const match = { schema: 'public', filter: `event_id=eq.${eventId}` }
    let open = true
    let timer: number | undefined
    const onChange = () => {
      if (open && timer === undefined) timer = window.setTimeout(() => { timer = undefined; void refresh() }, 60)
    }
    channel.on('postgres_changes', { ...match, event: '*', table: 'game_state' }, onChange)
    if (canReadRoster) {
      channel.on('postgres_changes', { ...match, event: '*', table: 'game_players' }, onChange)
      channel.on('postgres_changes', { ...match, event: 'INSERT', table: 'game_sacrifices' }, onChange)
    }
    channel.subscribe((status) => {
      if (!open) return
      setLive(status === 'SUBSCRIBED')
      if (status === 'SUBSCRIBED') void refresh()
    })
    return () => {
      open = false
      window.clearTimeout(timer)
      setLive(false)
      void client.removeChannel(channel)
    }
  }, [admin, available, canReadRoster, eventId, refresh])

  useEffect(() => {
    if (live || !eventId || available === false) return
    const timer = window.setInterval(() => { void refresh() }, 8_000)
    return () => window.clearInterval(timer)
  }, [available, eventId, live, refresh])

  return { snapshot, error, live, refresh }
}
