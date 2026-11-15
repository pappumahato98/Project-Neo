'use client'

/**
 * useModuleSyncRealtime — global cross-module realtime sync.
 *
 * Listens to the socket.io realtime mini-service (port 3004, routed by
 * the gateway) for cross-module sync events and invalidates the React
 * Query caches of every affected module view, so data changed in one
 * module appears instantly in the others (and in every other connected
 * user's browser):
 *
 *   - `revenue:changed`  fired by the Revenue module API after a rate
 *                        plan / daily rate change → refreshes Revenue,
 *                        Front Desk, Operations, POS and reservation
 *                        views (the modules that consume pricing data).
 *   - `activity:changed` fired by the central user-wise mutation
 *                        tracker (throttled) → refreshes the Operations
 *                        → User Activity work records.
 *
 * Mounted once in the AppShell for every authenticated session.
 * Degrades gracefully when the realtime service is unreachable.
 */

import { useEffect } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { getAccessToken } from '@/lib/supabase/client'

export function useModuleSyncRealtime(): void {
  const queryClient = useQueryClient()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  useEffect(() => {
    if (!isAuthenticated) return

    // Gateway routes /socket.io to the realtime mini-service on port 3004.
    // Always use XTransformPort in the URL query — never a direct port host.
    const socket: Socket = io('/?XTransformPort=3004', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 3000,
      reconnectionDelayMax: 15000,
      timeout: 8000,
      auth: { token: getAccessToken() ?? '' },
    })

    const subscribe = () => {
      if (pid) socket.emit('subscribe-property', { propertyId: pid })
    }
    socket.on('connect', subscribe)

    // Rotate the handshake token after connect errors so a rotated access
    // token never wedges the reconnection loop.
    socket.on('connect_error', () => {
      const token = getAccessToken()
      if (token) {
        socket.auth = { ...(socket.auth as Record<string, unknown>), token }
      }
    })

    // ── Revenue → Operations / POS / Front Desk sync ──
    socket.on('revenue:changed', (data: { propertyId?: string }) => {
      if (!pid) return
      // Multi-tenant safety: never apply another property's events
      if (data?.propertyId && data.propertyId !== pid) return

      void queryClient.invalidateQueries({ queryKey: ['revenue', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['revenue-pricing', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['operations', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['front-desk-dashboard', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['reservations', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['pos', pid], refetchType: 'active' })
      // User Activity feed gains a "synced to Operations, POS & Front Desk" entry
      void queryClient.invalidateQueries({ queryKey: ['operations', pid, 'activity'], refetchType: 'active' })
    })

    // ── User-wise work records updated (any module mutation) ──
    socket.on('activity:changed', (data: { propertyId?: string }) => {
      if (!pid) return
      if (data?.propertyId && data.propertyId !== pid) return

      void queryClient.invalidateQueries({ queryKey: ['operations', pid, 'activity'], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-log'], refetchType: 'active' })
    })

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [isAuthenticated, pid, queryClient])
}
