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
import { toast } from 'sonner'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { getAccessToken } from '@/lib/supabase/client'
import { useNotificationStore, type RealtimeNotification } from '@/lib/realtime-notifications'

export function useModuleSyncRealtime(): void {
  const queryClient = useQueryClient()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const pid = usePropertyStore((s) => s.activeProperty?.id)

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

    // ── Nepal ERP compliance data changed (invoice cancelled / CBMS sync) ──
    // Fired by /api/nepal-compliance mutations (invoice-cancel, cbms-status
    // POST). All six Nepal ERP views key their queries off the shared
    // ['nepal-compliance', …] prefix, so one scoped invalidation refreshes
    // the VAT registers, VAT return, CBMS status, audit log, tax slabs and
    // leave entitlements in every connected browser at once.
    socket.on('nepal-compliance:changed', (data: { propertyId?: string; reason?: string }) => {
      if (!pid) return
      // Multi-tenant safety: never apply another property's events
      if (data?.propertyId && data.propertyId !== pid) return

      void queryClient.invalidateQueries({ queryKey: ['nepal-compliance'], refetchType: 'active' })
      // Cancellations also land in the central audit trail / activity feed
      if (data?.reason === 'invoice-cancelled') {
        void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-log'], refetchType: 'active' })
        void queryClient.invalidateQueries({ queryKey: ['operations', pid, 'activity'], refetchType: 'active' })
      }
    })

    // ── User-wise work records updated (any module mutation) ──
    socket.on('activity:changed', (data: { propertyId?: string }) => {
      if (!pid) return
      if (data?.propertyId && data.propertyId !== pid) return

      void queryClient.invalidateQueries({ queryKey: ['operations', pid, 'activity'], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-log'], refetchType: 'active' })
    })

    // ── MICROSERVICES: notification hub fanout (port 3005 → bus) ──
    // Domain events (POS settlements, KOT rounds, check-ins, housekeeping
    // progress, work orders) routed by the notification-service arrive
    // here live and land in every browser's bell. Multi-tenant guard:
    // never apply another property's notifications.
    socket.on('notification:new', (data: {
      propertyId?: string
      notification?: {
        id?: string
        category?: RealtimeNotification['category']
        severity?: RealtimeNotification['severity']
        title?: string
        description?: string
        action?: RealtimeNotification['action']
        showToast?: boolean
        timestamp?: string
      }
    }) => {
      if (!pid) return
      if (data?.propertyId && data.propertyId !== pid) return
      const n = data?.notification
      if (!n?.id || !n.title) return

      // skip if this notification was already hydrated from the hub
      // history (page load) — dedupe by the hub's own id
      const exists = useNotificationStore.getState().notifications.some((x) => x.id === n.id)
      if (exists) return

      // hydrateFromHub (not addNotification) so the hub's OWN id is kept —
      // the bell's read-state sync and the socket dedupe both key on it
      useNotificationStore.getState().hydrateFromHub([
        {
          id: n.id,
          category: n.category ?? 'system',
          severity: n.severity ?? 'info',
          title: n.title,
          description: n.description ?? '',
          action: n.action,
          read: false,
          timestamp: n.timestamp ?? new Date().toISOString(),
        },
      ])

      if (n.showToast !== false) {
        const toastOptions = { description: n.description ?? '', duration: 5000 }
        switch (n.severity) {
          case 'error': toast.error(n.title, toastOptions); break
          case 'warning': toast.warning(n.title, toastOptions); break
          case 'success': toast.success(n.title, toastOptions); break
          default: toast.info(n.title, toastOptions)
        }
      }
    })

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [isAuthenticated, pid, queryClient])
}
