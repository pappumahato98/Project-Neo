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
 *
 * Night-audit relocations (user request): the Daily Forecast (14 days
 * on-the-books after the "to" date) and the Daily Sales Recapitulation
 * (every revenue center with gross / discount / tax / net + share) now
 * live in the Front Desk report center. The Day End report moved to the
 * Operations / Night-Audit center and the Material report to Inventory.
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
  // ── Front Office reports extension ──
  | 'cashier'
  | 'flash'
  | 'manager'
  | 'room-guest-ledger'
  | 'reservations'
  | 'due-balance'
  | 'daily-movement'
  | 'concierge'
  // ── relocated from Night Audit (user request) ──
  | 'forecast'
  | 'sales-recap'

/** Catalog entry — `group` drives the grouped report-type dropdown
 *  (Analytics / Front Office / Ledgers & Dues / Lists / Audit). */
export interface FDReportCatalogEntry {
  id: FDReportType
  label: string
  hint: string
  group?: string
}

export const FD_REPORT_TYPES: FDReportCatalogEntry[] = [
  // ── Analytics ──
  { id: 'overview', label: 'Overview Dashboard', hint: 'Range analytics — occupancy trend, ADR / RevPAR, payment mix, sources, room types, status funnel', group: 'Analytics' },
  { id: 'flash', label: 'Flash Report', hint: 'Snapshot of the day — KPI cards (occupancy, ADR / RevPAR, revenue mix, arrivals, due-outs) plus per-room-type occupancy and rate', group: 'Analytics' },
  { id: 'manager', label: 'Manager Report', hint: 'Daily management summary — rooms sold, occupancy / ADR / RevPAR, revenue mix, arrivals, departures, no-shows, cancellations, comps & discounts', group: 'Analytics' },
  { id: 'occupancy', label: 'Occupancy Report', hint: 'Day-by-day occupancy % with arrivals / departures and room revenue (BS dates)', group: 'Analytics' },
  { id: 'revenue', label: 'Revenue Analysis', hint: 'Day-by-day revenue by posting type — room, F&B, laundry, spa, minibar…', group: 'Analytics' },
  { id: 'room-type', label: 'Room-Type Performance', hint: 'Reservations, room nights, revenue and ADR per room type', group: 'Analytics' },
  { id: 'source', label: 'Source / Channel Mix', hint: 'Bookings and revenue per source with cancellation conversion', group: 'Analytics' },
  { id: 'forecast', label: 'Daily Forecast (14d)', hint: 'On-the-books rooms, revenue, pax and expected arrivals / departures — the 14 days after the "to" date', group: 'Analytics' },
  { id: 'sales-recap', label: 'Daily Sales Recapitulation', hint: 'All revenue centers — rooms, POS outlets and minor operating — gross / discount / tax / net with share', group: 'Analytics' },
  // ── Front Office ──
  { id: 'daily-movement', label: 'Daily Arrival & Departure', hint: 'Per-day arrivals and departures with pax, occupied rooms, occupancy % and stayovers', group: 'Front Office' },
  { id: 'arrivals', label: 'Arrivals List', hint: 'Every reservation checking in over the range — guest, room, nights, rate, source', group: 'Front Office' },
  { id: 'departures', label: 'Departures List', hint: 'Check-outs over the range with folio balance and payment status', group: 'Front Office' },
  { id: 'in-house', label: 'In-House Guests', hint: 'Current occupants — nights stayed, remaining, folio balance', group: 'Front Office' },
  { id: 'reservations', label: 'Reservations (Booking Production)', hint: 'Bookings CREATED over the range — who booked, when, stay dates, value and status', group: 'Front Office' },
  { id: 'room-moves', label: 'Room Moves', hint: 'Room change / date change trail with who moved it and when', group: 'Front Office' },
  // ── Ledgers & Dues ──
  { id: 'cashier', label: 'Cashier Report', hint: 'Per-cashier collections by payment method with shift count and cash variance; filter by cashier', group: 'Ledgers & Dues' },
  { id: 'guest-ledger', label: 'Guest Ledger (Outstanding)', hint: 'Open folios with balances — the city ledger follow-up list', group: 'Ledgers & Dues' },
  { id: 'room-guest-ledger', label: 'Room Guest Ledger', hint: 'Open folios day-ended — brought forward, in-range charges and payments, carry forward balance', group: 'Ledgers & Dues' },
  { id: 'due-balance', label: 'Due Balance Report', hint: 'Folios with outstanding balance — previous due, in-range activity, current due and days outstanding', group: 'Ledgers & Dues' },
  { id: 'payments', label: 'Payment Settlements', hint: 'Every folio payment — method, reference, received by, date & time', group: 'Ledgers & Dues' },
  { id: 'folio-transactions', label: 'Folio Postings', hint: 'Every folio charge with who posted it and when (posted by + date & time)', group: 'Ledgers & Dues' },
  // ── Lists ──
  { id: 'concierge', label: 'Concierge Report', hint: 'Unified concierge-desk activity — wake-up calls, lost & found and room service with who handled it and when; filter by user and category', group: 'Lists' },
  // ── Audit ──
  { id: 'cancellations', label: 'Cancellations & No-Shows', hint: 'Lost business — cancelled and no-show reservations with value', group: 'Audit' },
  { id: 'activity-log', label: 'Activity Log', hint: 'Audit trail — every front-desk action with user, date & time; filter by user and action', group: 'Audit' },
]

/** Catalog grouped for the report-type dropdown (order of first appearance). */
export const FD_REPORT_GROUPS: { group: string; types: FDReportCatalogEntry[] }[] = (() => {
  const groups: { group: string; types: FDReportCatalogEntry[] }[] = []
  for (const entry of FD_REPORT_TYPES) {
    const name = entry.group ?? 'Reports'
    let bucket = groups.find((g) => g.group === name)
    if (!bucket) {
      bucket = { group: name, types: [] }
      groups.push(bucket)
    }
    bucket.types.push(entry)
  }
  return groups
})()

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

// ─── Front Office extension rows ───────────────────────────────────

/** Cashier Report — one row per cashier: collections by method, shift
 *  count and cash variance over the range. */
export interface FDCashierRow {
  cashier: string
  payments: number
  cash: number
  card: number
  bankTransfer: number
  cheque: number
  cityLedger: number
  other: number
  total: number
  shifts: number
  variance: number
}

/** Flash Report — one row per room type (in-house occupancy + rate). */
export interface FDFlashRoomTypeRow {
  roomType: string
  rooms: number
  occupied: number
  occupancyPct: number
  adr: number
  roomRevenue: number
}

/** Manager Report — one row per day: the GM daily summary. */
export interface FDManagerRow {
  date: string
  bsDate: string
  roomsSold: number
  occupancyPct: number
  adr: number
  revpar: number
  roomRevenue: number
  fAndBRevenue: number
  otherRevenue: number
  totalRevenue: number
  arrivals: number
  departures: number
  noShows: number
  cancellations: number
  comps: number
  compValue: number
  discounts: number
  paymentsCollected: number
}

/** Room Guest Ledger — one row per open folio with the day-end ledger
 *  walk (brought forward → charges / payments → carry forward). */
export interface FDRoomGuestLedgerRow {
  id: string
  folioNo: string
  roomNumber: string | null
  guestName: string
  nights: number
  broughtForward: number
  charges: number
  payments: number
  carryForward: number
  lastTransactionAt: string | null
  bsDate: string | null
}

/** Reservations Report (booking production) — reservations CREATED in
 *  range, not stay-scoped. */
export interface FDReservationsRow {
  id: string
  confirmationNo: string
  reservationNumber: string | null
  guestName: string
  bookedAt: string
  bsDate: string
  bookedBy: string | null
  checkIn: string
  checkOut: string
  nights: number
  pax: number
  roomTypeName: string | null
  roomRate: number
  totalAmount: number
  paidAmount: number
  source: string | null
  status: string
}

/** Due Balance Report — folios with outstanding balance and ageing. */
export interface FDDueBalanceRow {
  id: string
  folioNo: string
  guestName: string
  roomNumber: string | null
  folioType: string
  status: string
  previousDue: number
  charges: number
  payments: number
  currentDue: number
  lastPaymentAt: string | null
  daysOutstanding: number
}

/** Daily Arrival & Departure Report — one row per day. */
export interface FDDailyMovementRow {
  date: string
  bsDate: string
  arrivals: number
  arrivalPax: number
  departures: number
  departurePax: number
  occupied: number
  occupancyPct: number
  stayovers: number
}

/** Concierge Report — unified concierge-desk activity (wake-up calls,
 *  lost & found, room service) with WHO handled it and WHEN. */
export interface FDConciergeRow {
  id: string
  category: string
  detail: string
  room: string | null
  guest: string | null
  handledBy: string | null
  dateTime: string
  bsDate: string
  status: string
  value: number
}

/** Daily Forecast (relocated from Night Audit — user request) — one
 *  future-date row of the on-the-books forecast. */
export interface FDForecastRow {
  date: string
  bsDate: string
  roomsOnBooks: number
  roomNights: number
  expectedRoomRevenue: number
  expectedPax: number
  arrivalsExpected: number
  departuresExpected: number
  occupancyPct: number
}

/** Daily Sales Recapitulation (relocated from Night Audit — user
 *  request) — one revenue-center row. */
export interface FDSalesRecapRow {
  center: string
  category: string
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
  sharePct: number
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
    | FDCashierRow[]
    | FDFlashRoomTypeRow[]
    | FDManagerRow[]
    | FDRoomGuestLedgerRow[]
    | FDReservationsRow[]
    | FDDueBalanceRow[]
    | FDDailyMovementRow[]
    | FDConciergeRow[]
    | FDForecastRow[]
    | FDSalesRecapRow[]
  totals: Record<string, unknown>
}

/** Flash Report payload — carried on totals when type === 'flash'. */
export interface FDFlashTotals {
  kpis: {
    totalRooms: number
    occupied: number
    occupancyPct: number
    adr: number
    revpar: number
    roomRevenue: number
    fAndBRevenue: number
    otherRevenue: number
    arrivals: number
    departures: number
    inHouseNow: number
    dueOutTomorrow: number
    paymentsCollected: number
  }
  byMethod: Record<string, number>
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

/** Daily Forecast totals — carried on totals when type === 'forecast'. */
export interface FDForecastTotals {
  days: number
  totalRooms: number
  roomsOnBooks: number
  roomNights: number
  expectedRoomRevenue: number
  expectedPax: number
  avgOccupancyPct: number
  upcomingArrivals: number
  departuresExpected: number
}

/** Daily Sales Recapitulation — one category rollup line. */
export interface FDCategoryTotals {
  category: string
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
}

/** Daily Sales Recapitulation totals — carried on totals when
 *  type === 'sales-recap'. */
export interface FDSalesRecapTotals {
  centers: number
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
  byCategory: FDCategoryTotals[]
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

export const FD_SHIFT_TYPE_LABEL: Record<string, string> = {
  morning: 'Morning',
  evening: 'Evening',
  night: 'Night',
}

export const FD_STOCK_MOVEMENT_TYPE_LABEL: Record<string, string> = {
  sale: 'Sale',
  purchase: 'Purchase',
  adjustment: 'Adjustment',
  return: 'Return',
  void: 'Void',
}

/** Concierge Report — category vocabulary (unified activity sources). */
export const FD_CONCIERGE_CATEGORY_LABEL: Record<string, string> = {
  'Wake-up Call': 'Wake-up Call',
  'Lost & Found': 'Lost & Found',
  'Room Service': 'Room Service',
}

export const FD_CONCIERGE_CATEGORY_TONE: Record<string, string> = {
  'Wake-up Call': 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  'Lost & Found': 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  'Room Service': 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
}

/** Concierge Report — mixed status vocabulary across wake-up calls
 *  (Pending / Called / Snoozed / Missed / Completed), lost & found
 *  (found / claimed / donated / disposed) and POS orders. */
export const FD_CONCIERGE_STATUS_TONE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  Called: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  Snoozed: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  Missed: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  Completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  found: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  claimed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  donated: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  disposed: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  open: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  ready: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  served: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  closed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  voided: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  refunded: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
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
