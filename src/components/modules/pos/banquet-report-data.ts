'use client'

/**
 * Banquet (Events & Banquet) reporting — shared types, catalogs and hooks.
 *
 * Mirrors the POS / Front Desk report contract (user request: "same
 * scenario, full type of reporting in banquet"):
 *   • one GET endpoint  → /api/banquet/reports?type=…&from=…&to=…
 *   • uniform envelope  → { type, meta, rows, totals }
 *   • BS (Bikram Sambat) dates pre-formatted server-side, shipped as strings
 *
 * Report types cover the full banquet universe:
 *   overview analytics dashboard, the events register (with deposits and
 *   handlers), BEO line items (parsed from the stored BEO sheets),
 *   venue / type / status break-downs, POS banquet ticket sales, the
 *   deposit ledger, handler performance and the Activity Log audit trail
 *   (user + date & time).
 */

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Report catalog ────────────────────────────────────────────────

export type BQReportType =
  | 'overview'
  | 'events'
  | 'beo-items'
  | 'venue-wise'
  | 'type-wise'
  | 'status-wise'
  | 'pos-sales'
  | 'deposits'
  | 'handler-wise'
  | 'activity-log'

export const BQ_REPORT_TYPES: { id: BQReportType; label: string; hint: string }[] = [
  { id: 'overview', label: 'Overview Dashboard', hint: 'Range analytics — events trend, type / status mix, venue performance, deposits, top organizers' },
  { id: 'events', label: 'Events Register', hint: 'Every event over the range — organizer, venue, pax, revenue, deposits, handler' },
  { id: 'beo-items', label: 'BEO Line Items', hint: 'Every banquet-event-order service line — catering, AV, decoration…' },
  { id: 'venue-wise', label: 'Venue Performance', hint: 'Events, pax and revenue per hall / venue' },
  { id: 'type-wise', label: 'Event-Type Mix', hint: 'Corporate / wedding / birthday / conference / meeting performance' },
  { id: 'status-wise', label: 'Status Funnel', hint: 'Tentative → confirmed → in-progress → completed conversion' },
  { id: 'pos-sales', label: 'POS Banquet Sales', hint: 'Kitchen / bar tickets raised from BEO sheets with settlement status' },
  { id: 'deposits', label: 'Deposit Ledger', hint: 'Deposit collected vs pending per event — collection rate' },
  { id: 'handler-wise', label: 'Handler Performance', hint: 'Bookings taken per sales handler — events, pax, revenue' },
  { id: 'activity-log', label: 'Activity Log', hint: 'Audit trail — every banquet action with user, date & time; filter by user and action' },
]

// ─── Meta + rows ───────────────────────────────────────────────────

export interface BQReportMeta {
  from: string
  to: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
  /** distinct handler roster in the date scope (before filters) */
  handlers?: string[]
  /** activity-log only */
  users?: string[]
  actions?: string[]
}

export interface BQEventRow {
  id: string
  name: string
  organizerName: string
  organizerPhone: string | null
  eventType: string
  venue: string | null
  startDate: string
  endDate: string
  bsStart: string
  expectedPax: number
  actualPax: number | null
  status: string
  totalRevenue: number
  depositAmount: number
  depositPaid: number
  depositDue: number
  takenByName: string | null
  beoStatus: string | null
  beoItems: number
  createdAt: string
}

export interface BQBeoItemRow {
  eventId: string
  eventName: string
  orderDate: string
  bsDate: string
  service: string
  description: string | null
  quantity: number
  unitPrice: number
  total: number
  beoStatus: string
  organizerName: string
}

export interface BQVenueRow {
  venue: string
  events: number
  pax: number
  revenue: number
  depositsPaid: number
  avgEventValue: number
}

export interface BQTypeRow {
  eventType: string
  events: number
  pax: number
  revenue: number
  sharePct: number
  avgPax: number
}

export interface BQStatusRow {
  status: string
  events: number
  pax: number
  revenue: number
  conversionPct: number
}

export interface BQPosSaleRow {
  id: string
  billNo: string | null
  createdAt: string
  bsDate: string
  eventName: string | null
  status: string
  paymentStatus: string
  totalAmount: number
  taxAmount: number
  settledBy: string | null
  serverName: string | null
}

export interface BQDepositRow {
  id: string
  name: string
  organizerName: string
  startDate: string
  bsDate: string
  status: string
  totalRevenue: number
  depositAmount: number
  depositPaid: number
  depositDue: number
  collectionPct: number
  balanceAfterDeposit: number
}

export interface BQHandlerRow {
  handler: string
  events: number
  pax: number
  revenue: number
  depositsPaid: number
  avgEventValue: number
}

/** One ActivityLog audit row — WHO did WHAT and WHEN. */
export interface BQActivityLogRow {
  id: string
  createdAt: string
  bsDate: string
  userName: string | null
  action: string
  details: string | null
  module: string | null
  ipAddress: string | null
}

export interface BQReportResponse {
  type: BQReportType
  meta: BQReportMeta
  rows:
    | BQEventRow[]
    | BQBeoItemRow[]
    | BQVenueRow[]
    | BQTypeRow[]
    | BQStatusRow[]
    | BQPosSaleRow[]
    | BQDepositRow[]
    | BQHandlerRow[]
    | BQActivityLogRow[]
  totals: Record<string, unknown>
}

/** Overview dashboard payload — carried on totals when type === 'overview'. */
export interface BQOverviewTotals {
  kpis: {
    events: number
    pax: number
    actualPax: number
    contractedRevenue: number
    depositsPaid: number
    depositsPending: number
    posSales: number
    cancelled: number
    conversionPct: number
  }
  trend: { date: string; bsDate: string; events: number; revenue: number; pax: number }[]
  byType: { eventType: string; events: number; revenue: number }[]
  byStatus: { status: string; count: number }[]
  byVenue: { venue: string; events: number; revenue: number }[]
  topOrganizers: { name: string; events: number; revenue: number }[]
}

// ─── Label maps ────────────────────────────────────────────────────

export const BQ_EVENT_TYPE_LABEL: Record<string, string> = {
  corporate: 'Corporate',
  wedding: 'Wedding',
  birthday: 'Birthday',
  conference: 'Conference',
  meeting: 'Meeting',
}

export const BQ_STATUS_LABEL: Record<string, string> = {
  tentative: 'Tentative',
  confirmed: 'Confirmed',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const BQ_STATUS_TONE: Record<string, string> = {
  tentative: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  confirmed: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

export const BQ_POS_STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  ready: 'Ready',
  served: 'Served',
  closed: 'Settled',
  cancelled: 'Cancelled',
  voided: 'Voided',
  refunded: 'Refunded',
}

/** Activity Log badge vocabulary for the explicit banquet actions written
 *  by /api/events + /api/banquet-orders (falls back gracefully for the
 *  auto-tracked generic entries). */
export const BQ_ACTION_META: Record<string, { label: string; tone: string }> = {
  event_created: { label: 'Event Created', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  event_updated: { label: 'Event Updated', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  event_deleted: { label: 'Event Deleted', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  event_status_changed: { label: 'Status Changed', tone: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300' },
  event_moved: { label: 'Event Moved', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  deposit_paid: { label: 'Deposit Received', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  beo_saved: { label: 'BEO Saved', tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
  beo_status_changed: { label: 'BEO Status Changed', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
}

export function bqActionMeta(action: string): { label: string; tone: string } {
  if (BQ_ACTION_META[action]) return BQ_ACTION_META[action]
  return {
    label: action,
    tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  }
}

// ─── Formatting + CSV helper (module-local) ────────────────────────

export function bqFmt(n: number): string {
  const v = Number(n || 0)
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function bqFmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export function bqFmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function bqDownloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
  const escapeCell = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = rows.map((r) => r.map(escapeCell).join(',')).join('\r\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// ─── Query hooks ───────────────────────────────────────────────────

export interface BQReportFilters {
  type: BQReportType
  from: string
  to: string
  /** event-scope detail filters ('all' = no filter) */
  status: string
  eventType: string
  /** activity-log audit filters */
  user: string
  action: string
}

export function useBanquetReportData(pid: string | undefined, filters: BQReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
    status: filters.status,
    eventType: filters.eventType,
    user: filters.user,
    action: filters.action,
  })
  return useQuery({
    queryKey: ['banquet', pid, 'reports', filters],
    queryFn: () => apiFetch<BQReportResponse>(`/api/banquet/reports?${params.toString()}`),
    enabled: !!pid,
    staleTime: 30000,
  })
}
