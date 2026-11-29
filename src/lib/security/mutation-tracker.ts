/**
 * Central user-wise mutation tracker.
 *
 * Requirement: "Any time any user logged in [and] worked — user wise
 * record it", WITHOUT requiring a cashier shift to be started first.
 *
 * Every authenticated WRITE request (POST / PUT / PATCH / DELETE) to any
 * module API is recorded in ActivityLog with the acting user's identity,
 * the module derived from the URL, the property (from the validated
 * x-property-id header) and the client IP. This gives the Operations
 * module (User Activity tab) a complete per-user work history across
 * Front Desk, POS, Revenue, Housekeeping, Maintenance, Accounting,
 * Inventory, HR and every other module — no shift needed.
 *
 * Design constraints:
 *  - FIRE-AND-FORGET: never blocks or fails the API response.
 *  - DEDUP: identical user+method+path bursts (double clicks, rapid POS
 *    item punches) collapse into ONE entry within the dedup window.
 *  - SELF-LOGGED ROUTES SKIPPED: /api/auth/* already writes rich entries
 *    (login, logout, profile …) — logging them again here would duplicate
 *    every action in the audit trail.
 *  - INFRA ROUTES SKIPPED: ping / health / seed / debug endpoints are not
 *    user work.
 *  - THROTTLED REALTIME: after recording, a `activity:changed` event is
 *    pushed through the realtime mini-service (max once per property per
 *    few seconds) so open Operations → User Activity views refresh live.
 */

import type { NextRequest } from 'next/server'
import { logActivityAsync } from '@/lib/security/activity-log'
import { broadcast } from '@/lib/realtime-broadcast'
import type { AuthUser } from '@/lib/security/auth-helpers'

// ─── Module derivation from API path ──────────────────────────────────
// Ordered prefix map — first match wins. Labels intentionally match the
// module names used elsewhere in the audit trail ('Front Desk', 'POS', …).

const PATH_MODULE_MAP: ReadonlyArray<readonly [string, string]> = [
  // Front Desk (reservations, check-in/out, folios, guests, rooms)
  ['/api/reservations', 'Front Desk'],
  ['/api/check-in', 'Front Desk'],
  ['/api/departures', 'Front Desk'],
  ['/api/front-desk', 'Front Desk'],
  ['/api/folio', 'Front Desk'],
  ['/api/guests', 'Front Desk'],
  ['/api/guest-ledger', 'Front Desk'],
  ['/api/guest-documents', 'Front Desk'],
  ['/api/guest-categories', 'Front Desk'],
  ['/api/rooms', 'Front Desk'],
  ['/api/room-types', 'Front Desk'],
  ['/api/room-moves', 'Front Desk'],
  ['/api/rate-plans', 'Front Desk'],
  ['/api/room-rate-posting', 'Front Desk'],
  ['/api/room-rate-posts', 'Front Desk'],
  ['/api/waitlist', 'Front Desk'],
  ['/api/wake-up-calls', 'Front Desk'],
  ['/api/channel-bookings', 'Front Desk'],
  ['/api/channels', 'Front Desk'],
  ['/api/loyalty', 'Front Desk'],
  // POS
  ['/api/pos', 'POS'],
  ['/api/outlets', 'POS'],
  ['/api/banquet-orders', 'POS'],
  // Operations
  ['/api/operations', 'Operations'],
  ['/api/cashier-shift', 'Operations'],
  // Revenue
  ['/api/revenue', 'Revenue'],
  ['/api/competitors', 'Revenue'],
  ['/api/campaigns', 'Revenue'],
  // Housekeeping
  ['/api/housekeeping', 'Housekeeping'],
  ['/api/lost-found', 'Housekeeping'],
  // Maintenance
  ['/api/work-orders', 'Maintenance'],
  ['/api/maintenance', 'Maintenance'],
  ['/api/assets', 'Maintenance'],
  ['/api/fixed-assets', 'Maintenance'],
  // Accounting
  ['/api/accounting', 'Accounting'],
  ['/api/accounts', 'Accounting'],
  ['/api/journal', 'Accounting'],
  ['/api/invoices', 'Accounting'],
  ['/api/budget', 'Accounting'],
  ['/api/cash-flow', 'Accounting'],
  ['/api/trial-balance', 'Accounting'],
  ['/api/tax-returns', 'Accounting'],
  ['/api/tds-deductions', 'Accounting'],
  ['/api/reconciliation', 'Accounting'],
  ['/api/periods', 'Accounting'],
  ['/api/profit-centers', 'Accounting'],
  ['/api/cost-centers', 'Accounting'],
  ['/api/cost-allocations', 'Accounting'],
  ['/api/bank-accounts', 'Accounting'],
  ['/api/nepal-compliance', 'Accounting'],
  // Inventory
  ['/api/inventory', 'Inventory'],
  ['/api/requisitions', 'Inventory'],
  ['/api/vendors', 'Inventory'],
  ['/api/purchase-orders', 'Inventory'],
  // HR
  ['/api/employees', 'HR'],
  ['/api/attendance', 'HR'],
  ['/api/payroll', 'HR'],
  ['/api/leave', 'HR'],
  ['/api/overtime', 'HR'],
  ['/api/schedules', 'HR'],
  ['/api/shift-exchange', 'HR'],
  ['/api/training', 'HR'],
  ['/api/performance', 'HR'],
  ['/api/recruitment', 'HR'],
  ['/api/grievances', 'HR'],
  ['/api/disciplinary-actions', 'HR'],
  ['/api/employee-documents', 'HR'],
  ['/api/departments', 'HR'],
  ['/api/salary-structures', 'HR'],
  ['/api/staff', 'HR'],
  // Others
  ['/api/events', 'Events'],
  ['/api/calendar', 'Events'],
  ['/api/settings', 'Settings'],
  ['/api/config', 'Settings'],
  ['/api/support-tickets', 'Settings'],
  ['/api/admin', 'Admin'],
]

function deriveModule(pathname: string): string {
  for (const [prefix, label] of PATH_MODULE_MAP) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) return label
  }
  // Fallback: use the first non-'api' segment, capitalized
  const seg = pathname.split('/').filter(Boolean)[1] ?? 'api'
  return seg.charAt(0).toUpperCase() + seg.slice(1)
}

// ─── Friendly action labels for common mutation paths ────────────────

const PATH_ACTION_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['/api/check-in', 'Check-in'],
  ['/api/departures', 'Check-out'],
  ['/api/reservations', 'Reservation update'],
  ['/api/folio', 'Folio / payment update'],
  ['/api/guests', 'Guest update'],
  ['/api/rooms', 'Room update'],
  ['/api/pos', 'POS order action'],
  ['/api/operations', 'Operations action'],
  ['/api/revenue', 'Revenue / pricing update'],
  ['/api/housekeeping', 'Housekeeping update'],
  ['/api/work-orders', 'Maintenance update'],
  ['/api/inventory', 'Inventory update'],
]

function deriveAction(method: string, pathname: string): string {
  for (const [prefix, label] of PATH_ACTION_LABELS) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      return `${label} (${method.toUpperCase()})`
    }
  }
  return `${method.toUpperCase()} ${pathname}`
}

// ─── Skip list — routes that self-log or are infrastructure ───────────

const SKIP_PREFIXES = [
  '/api/auth/', // auth routes write their own rich activity entries
  '/api/revenue', // the Revenue route self-logs a richer sync entry
                  // (user attribution + "synced to Operations, POS & Front
                  // Desk") — a generic tracker entry would duplicate it
  '/api/events', // events + banquet-orders self-log rich entries
                  // (event_created, event_status_changed, deposit_paid,
                  // beo_saved…) with event context — the generic tracker
                  // entry would duplicate every banquet write
  '/api/banquet-orders',
]

const SKIP_EXACT = new Set([
  '/api/ping',
  '/api/health',
  '/api/seed',
  '/api/db-setup',
  '/api/debug',
  '/api/dashboard-debug',
  '/api/neon',
])

// ─── Dedup window (identical user+method+path) ────────────────────────

const DEDUP_WINDOW_MS = 5_000
const _dedup = new Map<string, number>()

function isDuplicate(key: string): boolean {
  const now = Date.now()
  // Opportunistic cleanup so the map never grows unbounded
  if (_dedup.size > 500) {
    for (const [k, ts] of _dedup) {
      if (now - ts > DEDUP_WINDOW_MS) _dedup.delete(k)
    }
  }
  const last = _dedup.get(key)
  if (last && now - last < DEDUP_WINDOW_MS) return true
  _dedup.set(key, now)
  return false
}

// ─── Throttled realtime broadcast per property ────────────────────────

const BROADCAST_THROTTLE_MS = 4_000
const _lastBroadcast = new Map<string, number>()

function broadcastActivityChanged(propertyId: string | null): void {
  const key = propertyId ?? '_global'
  const now = Date.now()
  const last = _lastBroadcast.get(key)
  if (last && now - last < BROADCAST_THROTTLE_MS) return
  _lastBroadcast.set(key, now)
  void broadcast('activity:changed', { propertyId: propertyId ?? undefined })
}

// ─── Main entry — called by requireAuth on every authenticated write ──

export function trackUserMutation(req: NextRequest, user: AuthUser): void {
  try {
    const method = req.method.toUpperCase()
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return

    const pathname = req.nextUrl.pathname
    if (SKIP_EXACT.has(pathname)) return
    if (SKIP_PREFIXES.some((p) => pathname.startsWith(p))) return

    // x-property-id was already validated by requireAuth (tenant isolation)
    const propertyId = req.headers.get('x-property-id') || null

    const dedupKey = `${user.userId}:${method}:${pathname}`
    if (isDuplicate(dedupKey)) return

    const userName = `${user.firstName} ${user.lastName}`.trim() || user.email

    logActivityAsync({
      userId: user.userId,
      userName,
      action: deriveAction(method, pathname),
      module: deriveModule(pathname),
      // Explicit marker so the Operations "User Activity" view can show
      // these as automatic, shift-independent work records.
      details: `Auto-tracked (no shift required) — ${user.role}`,
      ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
        ?? req.headers.get('x-real-ip')
        ?? null,
      propertyId,
    })

    broadcastActivityChanged(propertyId)
  } catch {
    // Tracking must NEVER break the request
  }
}
