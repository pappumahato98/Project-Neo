'use client'

/**
 * Night Audit reporting — shared types, catalogs and query hooks.
 *
 * The Operations "Reports" tab — the night-audit close paperwork suite.
 * Mirrors the front-desk / POS report contract exactly:
 *   • one GET endpoint  → /api/night-audit/reports?type=…&from=…&to=…
 *   • uniform envelope  → { type, meta, rows, totals }
 *   • BS (Bikram Sambat) dates pre-formatted server-side, shipped as strings
 *
 * Report types (the hotel's night-audit close paperwork):
 *   manager    — Night Audit Manager Report: per business date — occupancy,
 *                ADR / RevPAR, revenue split, arrivals / departures,
 *                no-shows / cancellations, payments collected and the
 *                audit-run status (who closed the day and when)
 *   forecast   — Daily Forecast: on-the-books rooms, revenue, pax and
 *                expected arrivals / departures for the 14 days AFTER the
 *                "to" date
 *   sales-recap— Daily Sales Recapitulation: every revenue center (rooms,
 *                POS outlets, minor operating) with gross / discount / tax /
 *                net and revenue share
 *   cashier    — Night Audit Cashier Report: per cashier — shifts, folio and
 *                POS collections by method, refunds and shift variance
 */

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Report catalog ────────────────────────────────────────────────

export type NAReportType = 'manager' | 'forecast' | 'sales-recap' | 'cashier'

export const NA_REPORT_TYPES: { id: NAReportType; label: string; hint: string }[] = [
  {
    id: 'manager',
    label: 'Night Audit Manager Report',
    hint: 'Per business date — occupancy, ADR / RevPAR, revenue, arrivals / departures, payments and who closed the audit',
  },
  {
    id: 'forecast',
    label: 'Daily Forecast (14d)',
    hint: 'On-the-books rooms, revenue, pax and expected arrivals / departures — the 14 days after the "to" date',
  },
  {
    id: 'sales-recap',
    label: 'Daily Sales Recapitulation',
    hint: 'All revenue centers — rooms, POS outlets and minor operating — gross / discount / tax / net with share',
  },
  {
    id: 'cashier',
    label: 'Cashier Report',
    hint: 'Per cashier — shifts, folio & POS collections by method, refunds and shift variance',
  },
]

// ─── Meta + rows ───────────────────────────────────────────────────

export interface NAMeta {
  from: string
  to: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
  /** cashier only — distinct cashier roster in the date scope (BEFORE the
   *  user filter so the dropdown options never collapse while filtering) */
  users?: string[]
}

/** One business-date row of the Night Audit Manager Report. */
export interface NAManagerRow {
  date: string
  bsDate: string
  totalRooms: number
  occupiedRooms: number
  occupancyPct: number
  adr: number
  revpar: number
  roomRevenue: number
  fAndBRevenue: number
  otherRevenue: number
  totalRevenue: number
  tax: number
  arrivals: number
  departures: number
  noShows: number
  cancellations: number
  stayovers: number
  paymentsCollected: number
  auditStatus: string
  auditBy: string | null
}

/** One future-date row of the Daily Forecast (on-the-books). */
export interface NAForecastRow {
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

/** One revenue-center row of the Daily Sales Recapitulation. */
export interface NASalesRecapRow {
  center: string
  category: string
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
  sharePct: number
}

/** One cashier row of the Night Audit Cashier Report (folio + POS mix). */
export interface NACashierRow {
  cashier: string
  shifts: number
  folioPayments: number
  folioCash: number
  folioCard: number
  folioBankTransfer: number
  folioCheque: number
  folioCityLedger: number
  folioOther: number
  posPayments: number
  posCash: number
  posCard: number
  posWalletBank: number
  posCredit: number
  posRoomCharge: number
  totalCollected: number
  totalRefunds: number
  variance: number
}

export interface NAReportResponse {
  type: NAReportType
  meta: NAMeta
  rows: NAManagerRow[] | NAForecastRow[] | NASalesRecapRow[] | NACashierRow[]
  totals: Record<string, unknown>
}

/** One NightAudit run — WHO closed the business date and WHEN. */
export interface NAAuditRun {
  businessDate: string
  bsDate: string
  status: string
  startedBy: string | null
  startedAt: string | null
  completedBy: string | null
  completedAt: string | null
}

/** Manager report totals — range sums/averages + the audit-run trail. */
export interface NAManagerTotals {
  days: number
  totalRooms: number
  occupiedRoomNights: number
  avgOccupancyPct: number
  avgAdr: number
  avgRevpar: number
  roomRevenue: number
  fAndBRevenue: number
  otherRevenue: number
  totalRevenue: number
  tax: number
  arrivals: number
  departures: number
  noShows: number
  cancellations: number
  stayovers: number
  paymentsCollected: number
  runs: NAAuditRun[]
}

export interface NAForecastTotals {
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

export interface NACategoryTotals {
  category: string
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
}

export interface NASalesRecapTotals {
  centers: number
  transactions: number
  gross: number
  discount: number
  tax: number
  net: number
  byCategory: NACategoryTotals[]
}

export interface NACashierTotals {
  cashiers: number
  shifts: number
  folioPayments: number
  folioCash: number
  folioCard: number
  folioBankTransfer: number
  folioCheque: number
  folioCityLedger: number
  folioOther: number
  posPayments: number
  posCash: number
  posCard: number
  posWalletBank: number
  posCredit: number
  posRoomCharge: number
  totalCollected: number
  totalRefunds: number
  variance: number
}

// ─── Label maps ────────────────────────────────────────────────────

/** FolioPayment.paymentMethod vocabulary. */
export const NA_PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  city_ledger: 'City Ledger',
  voucher: 'Voucher',
  gift_card: 'Gift Card',
  foreign_currency: 'Foreign Currency',
}

/** PosPayment.method vocabulary. */
export const NA_POS_METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  wallet_bank: 'Wallet / Bank',
  credit: 'Credit',
  room_charge: 'Room Charge',
}

/** CashierShift.shiftType vocabulary. */
export const NA_SHIFT_LABEL: Record<string, string> = {
  morning: 'Morning',
  evening: 'Evening',
  night: 'Night',
}

/** NightAudit audit status vocabulary (not_started = no NightAudit row). */
export const NA_AUDIT_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  not_started: 'Not Started',
}

export const NA_AUDIT_STATUS_TONE: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  pending: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  not_started: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

// ─── Formatting + CSV helper (module-local, mirrors fd helpers) ────

/** Rs formatting with en-IN grouping — whole rupees stay compact. */
export function naFmt(n: number): string {
  const v = Number(n || 0)
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Handles full ISO stamps AND bare YYYY-MM-DD strings (no TZ drift). */
export function naFmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Compact day+month for dense day-book tables. */
export function naFmtDay(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

export function naFmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

/** CSV escape + BOM + blob download (same contract as fdDownloadCsv). */
export function naDownloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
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

export interface NAReportFilters {
  type: NAReportType
  from: string
  to: string
  /** cashier only — exact cashier name ('all' = no filter) */
  user: string
}

export function useNightAuditReportData(pid: string | undefined, filters: NAReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
    user: filters.user,
  })
  return useQuery({
    queryKey: ['night-audit', pid, 'reports', filters],
    queryFn: () => apiFetch<NAReportResponse>(`/api/night-audit/reports?${params.toString()}`),
    enabled: !!pid,
    staleTime: 30000,
  })
}
