'use client'

/**
 * usePosRealtime — live POS updates via the socket.io realtime service.
 *
 * Connects to the realtime mini-service (port 3004, routed by the gateway
 * at /socket.io), subscribes to the active property's room, and on every
 * `pos:changed` event (fired by /api/pos mutations through
 * `notifyPosChanged`) invalidates the relevant React Query caches.
 *
 * Result: items added to an order, tables opening/closing, payments, tax
 * edits, etc. appear INSTANTLY on every open view and every connected
 * user (waiter terminal ↔ kitchen display ↔ sales report) — no refresh,
 * no waiting for the polling fallback.
 *
 * Degrades gracefully: when the realtime service is unreachable (e.g.
 * single-service deployments), the connection gives up after a few
 * attempts and the 30-second polling in `usePosData` keeps data fresh.
 */

import { useEffect } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { useAuthStore, usePropertyStore } from '@/lib/store'
import { isLightPosAction } from '@/lib/pos-light-actions'

// ─── Realtime availability store ────────────────────────────────
// Starts optimistic (true). Flips to false as soon as the socket fails
// (single-service deployments like Render never run the realtime
// mini-service). usePosData reads this to switch from the relaxed 30s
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
    const socket: Socket = io('/?XTransformPort=3004', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 2000,
      timeout: 8000,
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

    // Realtime unreachable (e.g. Render single-service deploy): fall back
    // to fast polling. First failure is enough to switch — reconnecting
    // later flips it back.
    socket.on('connect_error', () => setRealtimeAvailable(false))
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
