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

// ── Generic entity → queryKey invalidation map ─────────────────────
//
// `lib/broadcast.ts` funnels every broadcastEvent() call from the API
// routes (150+ unique `entity:action` event names across accounting,
// HR, inventory, housekeeping, maintenance, CRM, channels…) through the
// realtime bus. The dedicated socket.on handlers below cover the
// cross-module workflows; this map makes the REST of the fleet live:
// any `entity:*` event invalidates the React Query caches of the views
// that display that entity, in every connected browser.
//
// Keys are the entity prefix of the event name (`journal_entry:posted`
// → 'journal_entry'). Values are query-key prefixes — prefix matching
// means ['employees'] also refreshes ['employees', pid, …].
const ENTITY_QUERY_KEYS: Record<string, readonly (readonly string[])[]> = {
  // ── Accounting ──
  journal_entry:   [['journal-entries'], ['trial-balance'], ['accounts'], ['cash-flow']],
  account:         [['accounts'], ['accounts-dropdown'], ['accounts-list'], ['account-statement'], ['accounts-dashboard']],
  'bank-account':    [['bank-accounts']],
  bankTransaction: [['bank-accounts'], ['bank-transactions']],
  bankTransfer:    [['bank-accounts'], ['bank-transfers']],
  budget:          [['budgets'], ['budget-dashboard']],
  'cost-center':     [['cost-centers']],
  'cost-allocation': [['cost-allocations']],
  'profit-center':   [['profit-centers']],
  reconciliation:  [['reconciliations'], ['reconciliation-summary']],
  period:          [['periods']],
  'tds-deduction':   [['tds-deductions']],
  'tax-return':      [['tax-returns']],
  invoice:         [['invoices'], ['invoices-dashboard'], ['nepal-compliance'], ['accounts-rec'], ['ar-aging']],
  'fixed-asset':     [['fixed-assets'], ['asset-condition-history']],
  depreciation:    [['depreciation-entries'], ['fixed-assets']],
  assetDisposal:   [['asset-disposals'], ['fixed-assets']],
  // ── Maintenance ──
  asset:           [['assets']],
  'work_order':      [['work-orders'], ['rooms-for-wo'], ['employees-for-wo']],
  // ── Housekeeping ──
  'hk-task':         [['housekeeping-tasks'], ['housekeeping-rooms'], ['housekeeping-workflow'], ['inspection-audit'], ['front-desk-dashboard']],
  lostFound:       [['lost-found']],
  // ── Inventory ──
  inventory:       [['inventory'], ['inventory-items'], ['stock-movements']],
  grn:             [['grns'], ['inventory']],
  'purchase-order':  [['purchase-orders'], ['inventory']],
  requisition:     [['requisitions']],
  vendor:          [['vendors']],
  // ── HR / Staff ──
  employee:        [['employees'], ['employees-list']],
  'employee-document': [['employee-documents']],
  attendance:      [['attendance'], ['attendance-today']],
  leave:           [['leave'], ['leaves'], ['employees-for-leave']],
  overtime:        [['overtime'], ['employees-for-overtime']],
  'shift-exchange':  [['shift-exchange']],
  performance:     [['performance'], ['performance-dashboard']],
  payroll:         [['payroll'], ['payroll-dashboard'], ['payslip']],
  salaryStructure: [['employees'], ['payslip']],
  schedules:       [['schedules']],
  recruitment:     [['recruitment'], ['recruitment-applications']],
  training:        [['training']],
  grievance:       [['grievances'], ['employees-for-grievances']],
  'disciplinary-action': [['disciplinary-actions']],
  department:      [['employees']],
  // ── Admin / Security ──
  securityEvent:   [['admin', 'security']],
  // ── CRM / Channels / Revenue ──
  campaign:        [['campaigns']],
  loyalty:         [['loyalty']],
  channel:         [['channels'], ['channel-bookings']],
  'competitor-rate': [['competitors']],
  ratePlan:        [['revenue-pricing'], ['revenue']],
  dailyRate:       [['revenue-pricing'], ['revenue']],
  // ── Front Desk / POS ──
  reservation:     [['reservation'], ['reservations'], ['arrivals'], ['in-house'], ['departures'], ['front-desk-dashboard'], ['rooms-available'], ['rooms']],
  event:           [['events'], ['calendar']],
  'banquet_order':    [['banquet-orders'], ['events']],
  menuItem:        [['pos']],
  outlet:          [['pos']],
}

// Events with dedicated socket.on handlers below (or none needed) —
// onAny must not double-process them. Their entities ('pos', 'revenue',
// 'nepal-compliance', 'activity', 'notification') are deliberately NOT
// in the map above for the same reason.
const DEDICATED_EVENTS = new Set([
  'pos:changed',
  'revenue:changed',
  'activity:changed',
  'notification:new',
  'nepal-compliance:changed',
])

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
      // the bell's Live/Offline dot reflects the ACTUAL notification bus
      // connection — notifications ride this socket, not the legacy path
      useNotificationStore.getState().setConnected(true)
    }
    socket.on('connect', subscribe)
    socket.on('disconnect', () => {
      useNotificationStore.getState().setConnected(false)
    })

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

    // ── Generic entity fan-out (revived broadcastEvent fleet) ──
    // Any `entity:action` event from the map above invalidates the
    // affected views' caches. Multi-tenant guard mirrors the dedicated
    // handlers: skip only when the event carries a DIFFERENT propertyId;
    // events without one apply (single-property fallback).
    socket.onAny((event: string, ...args: unknown[]) => {
      if (!pid) return
      if (typeof event !== 'string' || DEDICATED_EVENTS.has(event)) return
      const keys = ENTITY_QUERY_KEYS[event.split(':')[0]]
      if (!keys) return

      const first = args[0]
      const data =
        first && typeof first === 'object' && !Array.isArray(first)
          ? (first as { propertyId?: unknown })
          : {}
      const eventPropertyId = typeof data.propertyId === 'string' ? data.propertyId : undefined
      if (eventPropertyId && eventPropertyId !== pid) return

      for (const key of keys) {
        void queryClient.invalidateQueries({ queryKey: [...key], refetchType: 'active' })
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
        audience?: 'all' | 'role' | 'user'
        audienceValue?: string
      }
    }) => {
      if (!pid) return
      if (data?.propertyId && data.propertyId !== pid) return
      const n = data?.notification
      if (!n?.id || !n.title) return

      // AUDIENCE ACCURACY: the bus has no per-user rooms, so the hub's
      // live event carries the notification's audience. Filter it against
      // this session exactly like GET /notifications does server-side —
      // otherwise a role/user-targeted notification appeared live in
      // everyone's bell and vanished on the next hydration.
      const me = useAuthStore.getState().user
      if (n.audience === 'role' && (!me?.role || (n.audienceValue ?? '').toLowerCase() !== me.role.toLowerCase())) return
      if (n.audience === 'user' && (!me?.id || n.audienceValue !== me.id)) return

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

    // ── MICROSERVICES: lifecycle resolution fanout — the hub resolved the
    // notifications of a FINISHED work item (POS order delivered/settled:
    // its "fired to kitchen" KOT notifications are complete). Mark them
    // read in the local feed so the bell badge drops instantly in every
    // connected browser without waiting for a refetch. ──
    socket.on('notification:resolved', (data: { propertyId?: string; ids?: unknown }) => {
      if (!pid) return
      if (data?.propertyId && data.propertyId !== pid) return
      const ids = Array.isArray(data?.ids) ? data.ids.map((x) => String(x)) : []
      if (ids.length === 0) return
      const store = useNotificationStore.getState()
      for (const id of ids) store.markAsRead(id)
    })

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [isAuthenticated, pid, queryClient])
}
