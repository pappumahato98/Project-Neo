'use client'

/**
 * Front Desk reporting — shared types, catalogs and query hooks.
 *
 * Mirrors the POS report contract (pos-data.ts "Reports" section) so the
 * Front Desk report center behaves exactly like the POS one:
 *   • one GET endpoint  → /api/front-desk/reports?type=…&from=…&to=…
 *   • uniform envelope  → { type, meta, rows, totals }
 *   • BS (Bikram Sambat) dates pre-formatted server-side, shipped as strings
 *
 * Report types cover the full front-desk universe:
 *   occupancy analytics (overview dashboard), arrivals / departures /
 *   in-house lists, per-day occupancy & revenue books, room-type and
 *   source performance, guest ledger outstanding, payment settlements,
 *   folio postings (who posted what and when), cancellations & no-shows,
 *   room moves and the Activity Log audit trail (user + date & time).
 */

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Report catalog ────────────────────────────────────────────────

export type FDReportType =
  | 'overview'
  | 'arrivals'
  | 'departures'
  | 'in-house'
  | 'occupancy'
  | 'revenue'
  | 'room-type'
  | 'source'
  | 'guest-ledger'
  | 'payments'
  | 'folio-transactions'
  | 'cancellations'
  | 'room-moves'
  | 'activity-log'

export const FD_REPORT_TYPES: { id: FDReportType; label: string; hint: string }[] = [
  { id: 'overview', label: 'Overview Dashboard', hint: 'Range analytics — occupancy trend, ADR / RevPAR, payment mix, sources, room types, status funnel' },
  { id: 'arrivals', label: 'Arrivals List', hint: 'Every reservation checking in over the range — guest, room, nights, rate, source' },
  { id: 'departures', label: 'Departures List', hint: 'Check-outs over the range with folio balance and payment status' },
  { id: 'in-house', label: 'In-House Guests', hint: 'Current occupants — nights stayed, remaining, folio balance' },
  { id: 'occupancy', label: 'Occupancy Report', hint: 'Day-by-day occupancy % with arrivals / departures and room revenue (BS dates)' },
  { id: 'revenue', label: 'Revenue Analysis', hint: 'Day-by-day revenue by posting type — room, F&B, laundry, spa, minibar…' },
  { id: 'room-type', label: 'Room-Type Performance', hint: 'Reservations, room nights, revenue and ADR per room type' },
  { id: 'source', label: 'Source / Channel Mix', hint: 'Bookings and revenue per source with cancellation conversion' },
  { id: 'guest-ledger', label: 'Guest Ledger (Outstanding)', hint: 'Open folios with balances — the city ledger follow-up list' },
  { id: 'payments', label: 'Payment Settlements', hint: 'Every folio payment — method, reference, received by, date & time' },
  { id: 'folio-transactions', label: 'Folio Postings', hint: 'Every folio charge with who posted it and when (posted by + date & time)' },
  { id: 'cancellations', label: 'Cancellations & No-Shows', hint: 'Lost business — cancelled and no-show reservations with value' },
  { id: 'room-moves', label: 'Room Moves', hint: 'Room change / date change trail with who moved it and when' },
  { id: 'activity-log', label: 'Activity Log', hint: 'Audit trail — every front-desk action with user, date & time; filter by user and action' },
]

// ─── Meta + rows ───────────────────────────────────────────────────

export interface FDReportMeta {
  from: string
  to: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
  /** distinct booking-source roster in the date scope (BEFORE the source
   *  filter so the dropdown options never collapse while filtering) */
  sources?: string[]
  /** activity-log only — distinct userName + action vocabulary */
  users?: string[]
  actions?: string[]
}

export interface FDArrivalRow {
  id: string
  confirmationNo: string
  guestName: string
  vipLevel: string | null
  roomNumber: string | null
  roomTypeName: string | null
  checkIn: string
  checkOut: string
  nights: number
  pax: number
  roomRate: number
  totalAmount: number
  paidAmount: number
  source: string | null
  status: string
  bookedBy: string | null
  createdAt: string
}

export interface FDDepartureRow {
  id: string
  confirmationNo: string
  guestName: string
  roomNumber: string | null
  checkOut: string
  nights: number
  totalAmount: number
  paidAmount: number
  folioBalance: number
  paymentStatus: string
  status: string
  source: string | null
}

export interface FDInHouseRow {
  id: string
  confirmationNo: string
  guestName: string
  vipLevel: string | null
  roomNumber: string | null
  roomTypeName: string | null
  checkIn: string
  checkOut: string
  nightsStayed: number
  nightsRemaining: number
  pax: number
  folioBalance: number
  totalAmount: number
  paidAmount: number
  bookedBy: string | null
}

export interface FDOccupancyRow {
  date: string
  bsDate: string
  totalRooms: number
  occupied: number
  occupancyPct: number
  arrivals: number
  departures: number
  roomRevenue: number
}

export interface FDRevenueRow {
  date: string
  bsDate: string
  room: number
  f_and_b: number
  laundry: number
  spa: number
  phone: number
  minibar: number
  business_center: number
  miscellaneous: number
  total: number
}

export interface FDRoomTypeRow {
  roomType: string
  rooms: number
  reservations: number
  roomNights: number
  revenue: number
  adr: number
  sharePct: number
}

export interface FDSourceRow {
  source: string
  reservations: number
  roomNights: number
  revenue: number
  avgRate: number
  cancelled: number
  noShow: number
  cancelRate: number
}

export interface FDGuestLedgerRow {
  id: string
  folioNo: string
  guestName: string
  folioType: string
  status: string
  confirmationNo: string | null
  roomNumber: string | null
  balance: number
  lastTransactionAt: string | null
  openedAt: string
}

export interface FDPaymentRow {
  id: string
  createdAt: string
  bsDate: string
  guestName: string
  confirmationNo: string | null
  roomNumber: string | null
  method: string
  amount: number
  reference: string | null
  cardType: string | null
  receivedBy: string | null
  status: string
}

export interface FDFolioTxnRow {
  id: string
  createdAt: string
  bsDate: string
  guestName: string
  confirmationNo: string | null
  roomNumber: string | null
  transactionType: string
  description: string
  quantity: number
  amount: number
  taxAmount: number
  totalAmount: number
  outlet: string | null
  postedBy: string | null
  isVoided: boolean
}

export interface FDCancellationRow {
  id: string
  confirmationNo: string
  guestName: string
  roomNumber: string | null
  checkIn: string
  checkOut: string
  nights: number
  totalAmount: number
  status: string
  source: string | null
  bookedBy: string | null
  updatedAt: string
  bsDate: string
}

export interface FDRoomMoveRow {
  id: string
  createdAt: string
  bsDate: string
  confirmationNo: string | null
  moveType: string
  fromRoom: string | null
  toRoom: string | null
  fromDate: string | null
  toDate: string | null
  reason: string
  changedByName: string | null
}

/** One ActivityLog audit row — WHO did WHAT and WHEN. The front-desk
 *  mutation tracker records every authenticated write (check-in, check-out,
 *  reservation, folio, guest, room actions) with the acting user. */
export interface FDActivityLogRow {
  id: string
  createdAt: string
  bsDate: string
  userName: string | null
  action: string
  details: string | null
  module: string | null
  ipAddress: string | null
}

export interface FDReportResponse {
  type: FDReportType
  meta: FDReportMeta
  rows:
    | FDArrivalRow[]
    | FDDepartureRow[]
    | FDInHouseRow[]
    | FDOccupancyRow[]
    | FDRevenueRow[]
    | FDRoomTypeRow[]
    | FDSourceRow[]
    | FDGuestLedgerRow[]
    | FDPaymentRow[]
    | FDFolioTxnRow[]
    | FDCancellationRow[]
    | FDRoomMoveRow[]
    | FDActivityLogRow[]
  totals: Record<string, unknown>
}

/** Overview dashboard payload — carried on totals when type === 'overview'. */
export interface FDOverviewTotals {
  kpis: {
    totalRooms: number
    days: number
    occupiedRoomNights: number
    occupancyPct: number
    adr: number
    revpar: number
    roomRevenue: number
    totalRevenue: number
    paymentsCollected: number
    outstanding: number
    arrivals: number
    departures: number
    inHouseNow: number
    newBookings: number
    cancellations: number
    noShows: number
  }
  trend: { date: string; bsDate: string; occupancyPct: number; revenue: number; arrivals: number; departures: number }[]
  byPayment: { method: string; count: number; amount: number }[]
  bySource: { source: string; reservations: number; revenue: number }[]
  byRoomType: { roomType: string; roomNights: number; revenue: number }[]
  byStatus: { status: string; count: number }[]
}

// ─── Label maps ────────────────────────────────────────────────────

export const FD_SOURCE_LABEL: Record<string, string> = {
  direct: 'Direct',
  booking_com: 'Booking.com',
  expedia: 'Expedia',
  walk_in: 'Walk-In',
  phone: 'Phone',
  email: 'Email',
  corporate: 'Corporate',
}

export const FD_STATUS_LABEL: Record<string, string> = {
  tentative: 'Tentative',
  confirmed: 'Confirmed',
  checked_in: 'Checked-In',
  checked_out: 'Checked-Out',
  cancelled: 'Cancelled',
  no_show: 'No-Show',
  waitlist: 'Waitlist',
}

export const FD_STATUS_TONE: Record<string, string> = {
  tentative: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  confirmed: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  checked_in: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  checked_out: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  no_show: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  waitlist: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
}

export const FD_RESERVATION_TYPE_LABEL: Record<string, string> = {
  individual: 'Individual',
  group: 'Group',
  corporate: 'Corporate',
  day_use: 'Day Use',
  walk_in: 'Walk-In',
}

export const FD_PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  city_ledger: 'City Ledger',
  voucher: 'Voucher',
  gift_card: 'Gift Card',
  foreign_currency: 'Foreign Currency',
}

export const FD_TXN_TYPE_LABEL: Record<string, string> = {
  room: 'Room',
  f_and_b: 'F&B',
  laundry: 'Laundry',
  spa: 'Spa',
  phone: 'Phone',
  minibar: 'Minibar',
  business_center: 'Business Center',
  miscellaneous: 'Miscellaneous',
}

export const FD_MOVE_TYPE_LABEL: Record<string, string> = {
  room_change: 'Room Change',
  date_change: 'Date Change',
  both: 'Room + Date Change',
}

// ─── Formatting + CSV helper (module-local, mirrors pos-data) ──────

/** Rs formatting with en-IN grouping — whole rupees stay compact. */
export function fdFmt(n: number): string {
  const v = Number(n || 0)
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fdFmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function fdFmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export function fdFmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** CSV escape + BOM + blob download (same contract as pos-data.downloadCsv). */
export function fdDownloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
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

export interface FDReportFilters {
  type: FDReportType
  from: string
  to: string
  /** reservation-scope detail filters ('all' = no filter) */
  source: string
  status: string
  /** activity-log audit filters */
  user: string
  action: string
}

export function useFrontDeskReportData(pid: string | undefined, filters: FDReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
    source: filters.source,
    status: filters.status,
    user: filters.user,
    action: filters.action,
  })
  return useQuery({
    queryKey: ['front-desk', pid, 'reports', filters],
    queryFn: () => apiFetch<FDReportResponse>(`/api/front-desk/reports?${params.toString()}`),
    enabled: !!pid,
    staleTime: 30000,
  })
}
