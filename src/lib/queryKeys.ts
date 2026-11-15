/**
 * Shared query-key constants and cross-module invalidation helpers.
 *
 * IMPORTANT: All query keys include propertyId as the first element
 * to ensure React Query cache is partitioned per property. When the user
 * switches properties, old cache entries are removed automatically
 * because the new queries use different keys.
 *
 * PERFORMANCE OPTIMIZED: Invalidations use `refetchType: 'none'` to mark
 * queries as stale WITHOUT triggering immediate refetches. Only queries
 * currently being observed (visible on screen) will refetch on next
 * observation cycle. This prevents 8-14 request storms per mutation.
 */
import type { QueryClient } from '@tanstack/react-query'

// ─── Query-key factories (single source of truth) ──────────────────────
// All keys include propertyId as the first element for cache partitioning.

export const qk = {
  // Rooms — normalized: all room queries share base key
  rooms:        (pid: string)           => ['rooms', pid] as const,
  roomsBoard:   (pid: string)           => ['rooms', pid, 'board'] as const,
  roomsTypes:   (pid: string)           => ['rooms', pid, 'types'] as const,
  roomsVacant:  (pid: string)           => ['rooms', pid, 'vacant'] as const,
  roomsAll:     (pid: string)           => ['rooms', pid, 'all'] as const,
  roomsCalendar:(pid: string)           => ['rooms-calendar', pid] as const,
  roomsForRes:  (pid: string)           => ['rooms-for-reservation', pid] as const,
  vacantRooms:  (pid: string)           => ['vacant-rooms', pid] as const,

  // Reservations
  reservations:         (pid: string)               => ['reservations', pid] as const,
  arrivals:             (pid: string)               => ['arrivals', pid] as const,
  departures:           (pid: string)               => ['departures', pid] as const,
  inHouse:              (pid: string)               => ['in-house', pid] as const,
  roomMoves:            (pid: string)               => ['room-moves', pid] as const,

  // Folios
  folios:          (pid: string)               => ['folios', pid] as const,
  guestFolios:     (pid: string, id: string)    => ['guest-folios', pid, id] as const,
  guestLedger:     (pid: string, id: string, ...a: unknown[]) => ['guest-ledger', pid, id, ...a] as const,

  // Guests
  guests:          (pid: string)               => ['guests', pid] as const,

  // Dashboards
  dashboard:           (pid: string) => ['dashboard', pid] as const,
  frontDeskDashboard:  (pid: string) => ['front-desk-dashboard', pid] as const,

  // Operations
  operations:      (pid: string)               => ['operations', pid] as const,

  // Waitlist
  waitlist:        (pid: string)               => ['waitlist', pid] as const,

  // Wake-up Calls
  wakeUpCalls:     (pid: string, d?: string)    => ['wake-up-calls', pid, d] as const,

  // Housekeeping
  housekeeping:    (pid: string)               => ['housekeeping', pid] as const,
} as const

// ─── Optimized invalidation: stale-only, no immediate refetch storm ────

/**
 * Mark queries as stale WITHOUT triggering immediate refetch.
 * Only actively-observed queries will refetch on their next cycle.
 * This prevents 8-14 simultaneous requests per mutation.
 */
function softInvalidate(qc: QueryClient, keys: readonly (readonly [string, ...unknown[]])[]) {
  for (const k of keys) {
    qc.invalidateQueries({ queryKey: k as any, refetchType: 'none' })
  }
}

/**
 * Actively refetch only the specified keys (for current view).
 * Use this for 1-2 keys the user is currently looking at.
 */
function activeRefetch(qc: QueryClient, keys: readonly (readonly [string, ...unknown[]])[]) {
  for (const k of keys) {
    qc.invalidateQueries({ queryKey: k as any, refetchType: 'active' })
  }
}

// ─── Cross-module invalidation helpers ─────────────────────────────────
// All helpers now require propertyId as the first argument.

/** Call after check-in. Soft-invalidates all, actively refetches rooms + dashboard. */
export function invalidateAfterCheckIn(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.reservations(pid), qk.arrivals(pid), qk.inHouse(pid), qk.departures(pid),
    qk.dashboard(pid), qk.frontDeskDashboard(pid), qk.folios(pid), qk.guests(pid),
    // Operations: arrivals/in-house/occupancy/handover all shift on check-in
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.roomsBoard(pid), qk.inHouse(pid), qk.frontDeskDashboard(pid)])
}

/** Call after check-out. Soft-invalidates all, actively refetches rooms + dashboard. */
export function invalidateAfterCheckout(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.reservations(pid), qk.inHouse(pid), qk.departures(pid), qk.arrivals(pid),
    qk.dashboard(pid), qk.frontDeskDashboard(pid), qk.folios(pid), qk.guests(pid),
    // Operations: departures/occupancy/day-close KPIs all shift on check-out
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.roomsBoard(pid), qk.departures(pid), qk.frontDeskDashboard(pid)])
}

/** Call after reservation create/update/cancel/delete. */
export function invalidateAfterReservationChange(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsForRes(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.reservations(pid), qk.arrivals(pid), qk.departures(pid), qk.inHouse(pid),
    qk.dashboard(pid), qk.frontDeskDashboard(pid), qk.guests(pid),
    // Operations: arrivals/walk-ins/cancellations feed day-close KPIs
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.reservations(pid), qk.arrivals(pid), qk.dashboard(pid)])
}

/** Call after folio charge/payment/void. */
export function invalidateAfterFolioChange(qc: QueryClient, pid: string, guestId?: string | null) {
  softInvalidate(qc, [
    qk.folios(pid), qk.inHouse(pid), qk.departures(pid),
    qk.dashboard(pid), qk.frontDeskDashboard(pid),
    // Operations: cashier summary / day-close revenue & payments
    qk.operations(pid),
  ])
  if (guestId) {
    qc.invalidateQueries({ queryKey: [...qk.guestLedger(pid, guestId)], refetchType: 'active' })
    qc.invalidateQueries({ queryKey: [...qk.guestFolios(pid, guestId)], refetchType: 'active' })
  }
  activeRefetch(qc, [qk.folios(pid), qk.frontDeskDashboard(pid)])
}

/** Call after room transfer. */
export function invalidateAfterRoomTransfer(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.reservations(pid), qk.inHouse(pid), qk.dashboard(pid), qk.frontDeskDashboard(pid),
    qk.roomMoves(pid),
    // Operations: in-house list / handover snapshot
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.roomsBoard(pid), qk.inHouse(pid), qk.frontDeskDashboard(pid)])
}

/** Call after night audit / day close. */
export function invalidateAfterAudit(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.reservations(pid), qk.folios(pid), qk.inHouse(pid), qk.arrivals(pid),
    qk.departures(pid), qk.dashboard(pid), qk.frontDeskDashboard(pid),
    qk.operations(pid), qk.guests(pid),
  ])
  // Night audit: actively refetch everything since it's a major event
  activeRefetch(qc, [qk.roomsBoard(pid), qk.dashboard(pid), qk.operations(pid), qk.frontDeskDashboard(pid)])
}

/** Call after room status change (HK cleaning → inspected → vacant). */
export function invalidateAfterRoomStatusChange(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.rooms(pid), qk.roomsBoard(pid), qk.roomsTypes(pid), qk.roomsAll(pid),
    qk.roomsCalendar(pid), qk.roomsVacant(pid), qk.vacantRooms(pid),
    qk.frontDeskDashboard(pid), qk.dashboard(pid), qk.housekeeping(pid),
    // Operations: occupancy + handover HK completion
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.roomsBoard(pid), qk.housekeeping(pid), qk.frontDeskDashboard(pid)])
}

/** Call after posting a folio charge from POS / external module. */
export function invalidateAfterFolioCharge(qc: QueryClient, pid: string) {
  softInvalidate(qc, [
    qk.folios(pid), qk.inHouse(pid), qk.departures(pid),
    qk.dashboard(pid), qk.frontDeskDashboard(pid),
    // Operations: night-audit F&B revenue + cashier summary sync from POS
    qk.operations(pid),
  ])
  activeRefetch(qc, [qk.folios(pid), qk.frontDeskDashboard(pid)])
}

// ─── Public API (backward-compatible) ──────────────────────────────────

export const invalidate = {
  afterCheckIn:           invalidateAfterCheckIn,
  afterCheckout:          invalidateAfterCheckout,
  afterReservationChange: invalidateAfterReservationChange,
  afterFolioChange:       invalidateAfterFolioChange,
  afterRoomTransfer:      invalidateAfterRoomTransfer,
  afterAudit:             invalidateAfterAudit,
  afterRoomStatusChange:  invalidateAfterRoomStatusChange,
  afterFolioCharge:       invalidateAfterFolioCharge,
}
