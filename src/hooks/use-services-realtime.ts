'use client'

/**
 * useServicesRealtime — live microservices event stream for the Admin
 * "Microservices" dashboard.
 *
 * Connects to the realtime bus (port 3004 via the gateway) and joins the
 * `services` room — the room every mini-service publishes its heartbeats,
 * report progress and routed notifications to. The dashboard renders a
 * live activity feed from these events and refreshes its status cards
 * when a service goes offline/comes back.
 *
 * Degrades gracefully: when the bus is unreachable the hook simply yields
 * no events (the dashboard's polling keeps the cards accurate).
 */

import { useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { getAccessToken } from '@/lib/supabase/client'
import { useAuthStore } from '@/lib/store'

export interface ServiceEvent {
  id: string
  /** event name: service:heartbeat | service:offline | report:progress | notification:new */
  event: string
  /** emitting service id ('realtime-service' for bus-originated) */
  serviceId?: string
  serviceName?: string
  severity: 'info' | 'success' | 'warning' | 'error'
  title: string
  detail?: string
  at: string
}

const MAX_EVENTS = 60

export function useServicesRealtime(onEvent?: (event: ServiceEvent) => void) {
  const [events, setEvents] = useState<ServiceEvent[]>([])
  const [connected, setConnected] = useState(false)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const onEventRef = useRef(onEvent)

  // keep the latest callback available to the socket handlers without
  // re-subscribing on every render (ref writes belong in an effect)
  useEffect(() => {
    onEventRef.current = onEvent
  }, [onEvent])

  useEffect(() => {
    if (!isAuthenticated) return

    // Gateway routes /socket.io to the realtime mini-service on port 3004.
    // Always use XTransformPort in the URL query — never a direct port host.
    // Single-host production deployments can point NEXT_PUBLIC_REALTIME_URL at
    // a dedicated public bus origin instead (falls back to the gateway path).
    const socket: Socket = io(process.env.NEXT_PUBLIC_REALTIME_URL || '/?XTransformPort=3004', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 3000,
      reconnectionDelayMax: 15000,
      timeout: 8000,
      auth: { token: getAccessToken() ?? '' },
    })

    const push = (e: Omit<ServiceEvent, 'id'>) => {
      const entry: ServiceEvent = { ...e, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }
      setEvents((prev) => [entry, ...prev].slice(0, MAX_EVENTS))
      onEventRef.current?.(entry)
    }

    socket.on('connect', () => {
      setConnected(true)
      // join the all-services room (heartbeats + progress + routed events)
      socket.emit('subscribe-service', {})
    })
    socket.on('disconnect', () => setConnected(false))
    socket.on('connect_error', () => {
      const token = getAccessToken()
      if (token) socket.auth = { ...(socket.auth as Record<string, unknown>), token }
    })

    // ── service heartbeats (every 20s per service) ──
    socket.on('service:heartbeat', (data: {
      service?: string
      name?: string
      version?: string
      uptimeText?: string
      requests?: number
      errors?: number
      at?: string
    }) => {
      if (!data?.service) return
      push({
        event: 'service:heartbeat',
        serviceId: data.service,
        serviceName: data.name ?? data.service,
        severity: data.errors && data.errors > 0 ? 'warning' : 'info',
        title: `${data.name ?? data.service} heartbeat · up ${data.uptimeText ?? '—'}`,
        detail: `${data.requests ?? 0} requests · ${data.errors ?? 0} errors`,
        at: data.at ?? new Date().toISOString(),
      })
    })

    // ── service graceful shutdown ──
    socket.on('service:offline', (data: { service?: string; name?: string; at?: string }) => {
      if (!data?.service) return
      push({
        event: 'service:offline',
        serviceId: data.service,
        serviceName: data.name ?? data.service,
        severity: 'warning',
        title: `${data.name ?? data.service} went offline`,
        at: data.at ?? new Date().toISOString(),
      })
    })

    // ── report job progress (report-service) ──
    socket.on('report:progress', (data: {
      propertyId?: string
      jobId?: string
      label?: string
      status?: string
      progress?: number
      stage?: string
      requestedBy?: string
      at?: string
    }) => {
      if (!data?.jobId) return
      push({
        event: 'report:progress',
        serviceId: 'report-service',
        serviceName: 'Report Engine',
        severity:
          data.status === 'done' ? 'success'
          : data.status === 'failed' ? 'error'
          : data.status === 'cancelled' ? 'warning'
          : 'info',
        title: `${data.label ?? 'Report'} — ${data.status ?? ''}${data.progress != null ? ` (${data.progress}%)` : ''}`,
        detail: `${data.stage ?? ''}${data.requestedBy ? ` · by ${data.requestedBy}` : ''} · job ${data.jobId.slice(0, 8)}`,
        at: data.at ?? new Date().toISOString(),
      })
    })

    // ── routed domain notifications (notification-service) ──
    socket.on('notification:new', (data: {
      propertyId?: string
      notification?: { title?: string; description?: string; severity?: string; category?: string }
    }) => {
      const n = data?.notification
      if (!n?.title) return
      push({
        event: 'notification:new',
        serviceId: 'notification-service',
        serviceName: 'Notification Hub',
        severity: (n.severity as ServiceEvent['severity']) ?? 'info',
        title: `Routed · ${n.title}`,
        detail: `${n.category ?? ''} — ${n.description ?? ''}`.slice(0, 200),
        at: new Date().toISOString(),
      })
    })

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [isAuthenticated])

  return { events, connected, clear: () => setEvents([]) }
}
