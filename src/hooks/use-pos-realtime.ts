'use client'

/**
 * usePosRealtime — live POS updates via the socket.io realtime service.
 *
 * Connects to the realtime mini-service (port 3004, routed by the gateway
 * at /socket.io), subscribes to the active property's room, and on every
 * `pos:changed` event (fired by /api/pos mutations through
 * `realtime-broadcast`) invalidates the relevant React Query caches.
 *
 * Result: items added to an order, tables opening/closing, payments, tax
 * edits, etc. appear INSTANTLY on every open view and every connected
 * user (waiter terminal ↔ kitchen display ↔ sales report) — no refresh,
 * no waiting for the polling fallback.
 *
 * AUTH: the service verifies the app's JWT access token during the
 * handshake (auth.token / Authorization / ?token=). The in-memory token
 * from getAccessToken() travels with every (re)connection attempt, and
 * connect_error refreshes it so a rotated/expired token never wedges the
 * reconnection loop.
 *
 * Degrades gracefully: when the realtime service is unreachable (e.g.
 * single-service deployments), the connection gives up after a few
 * attempts and the fast polling in `useTerminalData` keeps data fresh.
 */

import { useEffect } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { isLightPosAction } from '@/lib/pos-light-actions'
import { getAccessToken } from '@/lib/supabase/client'

// ─── Realtime availability store ────────────────────────────────
// Starts optimistic (true). Flips to false as soon as the socket fails
// (single-service deployments like Render never run the realtime
// mini-service). useTerminalData reads this to switch from the relaxed 45s
// polling fallback to a fast 8s poll so POS views stay near-live even
// without websocket pushes.
interface RealtimeState {
  available: boolean
  setAvailable: (v: boolean) => void
}

export const useRealtimeStore = create<RealtimeState>((set) => ({
  available: true,
  setAvailable: (available) => set({ available }),
}))

export function usePosRealtime(): { connected: boolean } {
  const queryClient = useQueryClient()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  const setRealtimeAvailable = useRealtimeStore((s) => s.setAvailable)

  useEffect(() => {
    if (!isAuthenticated) return

    // Gateway routes /socket.io to the realtime mini-service on port 3004.
    // Always use XTransformPort in the URL query — never a direct port host.
    // Single-host production deployments can point NEXT_PUBLIC_REALTIME_URL at
    // a dedicated public bus origin instead (falls back to the gateway path).
    const socket: Socket = io(process.env.NEXT_PUBLIC_REALTIME_URL || '/?XTransformPort=3004', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 20,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
      timeout: 8000,
      // JWT handshake — the realtime service rejects anonymous sockets.
      // Read lazily at connect time; connect_error refreshes it below so a
      // rotated access token is picked up by the next attempt.
      auth: { token: getAccessToken() ?? '' },
    })

    // (Re)subscribe to the property room — runs on every (re)connect so
    // room membership survives realtime-service restarts.
    const subscribe = () => {
      if (pid) socket.emit('subscribe-property', { propertyId: pid })
    }
    socket.on('connect', () => {
      setRealtimeAvailable(true)
      subscribe()
    })

    // Failed handshake / dropped link — fall back to fast polling until a
    // later attempt succeeds. Refresh the handshake token each time: the
    // access token rotates every ~15 min and the first attempt often races
    // the silent-refresh on a cold page load.
    const refreshAuth = () => {
      const token = getAccessToken()
      if (token) {
        socket.auth = { ...(socket.auth as Record<string, unknown>), token }
      }
      setRealtimeAvailable(false)
    }
    socket.on('connect_error', refreshAuth)
    socket.on('reconnect_failed', () => setRealtimeAvailable(false))

    socket.on('pos:changed', (data: { propertyId?: string; action?: string }) => {
      if (!pid) return
      // Never apply another property's events (multi-tenant safety)
      if (data?.propertyId && data.propertyId !== pid) return

      // Scoped invalidation (the "slow order punch" fix): LIGHT actions
      // (item edits, punches, guest edits…) only refresh the terminal,
      // kitchen and open-orders caches — the heavy ledger/report queries
      // (payments, bills, analyzer, daily-sales, reports…) used to refetch
      // on every qty click because they stay mounted (hidden) in PosModule.
      if (isLightPosAction(data?.action)) {
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'terminal'], refetchType: 'active' })
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'kitchen'], refetchType: 'active' })
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'orders'], refetchType: 'active' })
        return
      }
      // Money actions fan out across every POS section
      // (restaurant, bar, spa, business-center, kitchen-display,
      // order-history, ...) since all POS queries key off ['pos', pid, …].
      void queryClient.invalidateQueries({ queryKey: ['pos', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['pos-daily-sales', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['tax-config', pid], refetchType: 'active' })
      // Payments / voids / refunds adjust stock; room charges touch folios
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['folios', pid], refetchType: 'active' })
      void queryClient.invalidateQueries({ queryKey: ['pos-reservations', pid], refetchType: 'active' })
    })

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [isAuthenticated, pid, queryClient])

  return { connected: true }
}
