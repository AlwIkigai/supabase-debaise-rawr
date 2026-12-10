import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchEvents, getClient, type EventRow } from './event-api'

let channelNumber = 0

export function useEvents(joinCode?: string) {
  const [events, setEvents] = useState<EventRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const requestNumber = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++requestNumber.current
    try {
      const rows = await fetchEvents(joinCode)
      if (request !== requestNumber.current) return
      setEvents(rows)
      setError('')
    } catch {
      if (request !== requestNumber.current) return
      setError('Could not load the event data. Check your connection and try again.')
    } finally {
      if (request === requestNumber.current) setLoading(false)
    }
  }, [joinCode])

  useEffect(() => {
    void refresh()
    return () => { requestNumber.current += 1 }
  }, [refresh])

  const eventId = joinCode ? events[0]?.id : undefined

  useEffect(() => {
    if (joinCode && !eventId) return

    const client = getClient()
    const channel = client.channel(`device-war-events-${++channelNumber}`)
    let watching = true
    const onChange = () => { if (watching) void refresh() }

    if (eventId) {
      channel.on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'events', filter: `id=eq.${eventId}`,
      }, onChange)
    } else {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, onChange)
    }

    channel.subscribe((status) => {
      if (!watching) return
      setLive(status === 'SUBSCRIBED')
      if (status === 'SUBSCRIBED') void refresh()
    })

    return () => {
      watching = false
      void client.removeChannel(channel)
    }
  }, [eventId, joinCode, refresh])

  useEffect(() => {
    if (live || (joinCode && !eventId)) return
    const timer = window.setInterval(() => { void refresh() }, 8_000)
    return () => window.clearInterval(timer)
  }, [eventId, joinCode, live, refresh])

  return { events, loading, error, live, refresh }
}
