'use client'

/**
 * Housekeeping reporting — shared types, catalogs and query hooks.
 *
 * Mirrors the POS / Front Desk report contract (reports-data.ts in those
 * modules) so the Housekeeping report center behaves exactly the same:
 *   • one GET endpoint  → /api/housekeeping/reports?type=…&from=…&to=…
 *   • uniform envelope  → { type, meta, rows, totals }
 *   • BS (Bikram Sambat) dates pre-formatted server-side, shipped as strings
 *
 * Report types cover the housekeeping universe:
 *   • Room Occupancy — the room census: status, guest in house, last cleaned
 *     (by whom + when) and pending workload per room
 *   • Minibar Sales — every minibar posting with who posted it and when
 *     (posted by + date & time), top rooms and per-poster roll-up
 *   • Attendant Productivity — per-attendant throughput: tasks, completion %,
 *     on-time vs late, rooms covered and inspections
 */

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Report catalog ────────────────────────────────────────────────

export type HKReportType = 'occupancy' | 'minibar' | 'attendant'

export const HK_REPORT_TYPES: { id: HKReportType; label: string; hint: string }[] = [
  { id: 'occupancy', label: 'Room Occupancy', hint: 'Housekeeping room census — status, guest in house, last cleaned (by whom + when) and pending workload per room' },
  { id: 'minibar', label: 'Minibar Sales', hint: 'Every minibar posting over the range — room, guest, quantities and who posted it (posted by + date & time)' },
  { id: 'attendant', label: 'Attendant Productivity', hint: 'Per-attendant throughput — tasks, completion %, on-time vs late, rooms covered and inspections' },
]

// ─── Meta + rows ───────────────────────────────────────────────────

export interface HKReportMeta {
  from: string
  to: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
  /** minibar / attendant — distinct user roster in the date scope (BEFORE
   *  the user filter so the dropdown options never collapse while filtering) */
  users?: string[]
  /** occupancy — distinct room statuses present in the inventory */
  statuses?: string[]
}

export interface HKOccupancyRow {
  id: string
  number: string
  floor: number
  wing: string | null
  typeName: string
  status: string
  statusLabel: string
  currentGuest: string
  nightsStayed: number | null
  departure: string | null
  lastCleanedAt: string | null
  lastCleanedBs: string | null
  lastCleanedBy: string | null
  pendingTasks: number
  vip: string | null
}

export interface HKMinibarRow {
  id: string
  createdAt: string
  bsDate: string
  roomNumber: string | null
  guestName: string
  description: string
  quantity: number
  amount: number
  taxAmount: number
  totalAmount: number
  outlet: string | null
  postedBy: string | null
  isVoided: boolean
}

export interface HKAttendantRow {
  attendant: string
  tasksTotal: number
  completed: number
  completionPct: number
  avgMinutes: number
  onTime: number
  late: number
  failed: number
  roomsCovered: number
  inspections: number
  avgPerDay: number
  lastActivityAt: string | null
  lastActivityBs: string | null
}

export interface HKReportResponse {
  type: HKReportType
  meta: HKReportMeta
  rows: HKOccupancyRow[] | HKMinibarRow[] | HKAttendantRow[]
  totals: Record<string, unknown>
}

/** Occupancy totals — drives the status census strip above the room table. */
export interface HKOccupancyTotals {
  totalRooms: number
  byStatus: Record<string, number>
  occupiedPct: number
  cleanedToday: number
  dirtyRooms: number
  outOfOrder: number
  guestsInHouse: number
  pendingTasks: number
}

/** Minibar totals — financial roll-ups skip voided postings. */
export interface HKMinibarTotals {
  entries: number
  unitsSold: number
  amount: number
  tax: number
  total: number
  topRooms: { room: string; total: number }[]
  byPostedBy: { postedBy: string; entries: number; total: number }[]
}

/** Attendant totals — roomsCovered is the distinct rooms across the scope. */
export interface HKAttendantTotals {
  attendants: number
  tasks: number
  completed: number
  completionPct: number
  avgMinutes: number
  roomsCovered: number
}

// ─── Label maps ────────────────────────────────────────────────────

export const HK_ROOM_STATUS_LABEL: Record<string, string> = {
  vacant_clean: 'Vacant Clean',
  vacant_dirty: 'Vacant Dirty',
  occupied: 'Occupied',
  cleaning: 'Cleaning',
  inspected: 'Inspected',
  out_of_order: 'Out of Order',
  out_of_inventory: 'Out of Inventory',
  on_change: 'On Change',
}

/** housekeeping palette only — emerald / teal / amber / rose / slate */
export const HK_ROOM_STATUS_TONE: Record<string, string> = {
  vacant_clean: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  inspected: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  occupied: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  cleaning: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  on_change: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  vacant_dirty: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  out_of_order: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  out_of_inventory: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
}

export const HK_TASK_TYPE_LABEL: Record<string, string> = {
  checkout: 'Checkout',
  stayover: 'Stay-Over',
  turndown: 'Turndown',
  deep_clean: 'Deep Clean',
  maintenance: 'Maintenance',
}

export const HK_TASK_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  cleaned: 'Cleaned',
  inspected: 'Inspected',
  failed: 'Failed',
}

// ─── Formatting + CSV helper (module-local, mirrors fd/pos report data) ──

/** Rs formatting with en-IN grouping — whole rupees stay compact. */
export function hkFmt(n: number): string {
  const v = Number(n || 0)
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function hkFmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function hkFmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

/** CSV escape + BOM + blob download (same contract as fdDownloadCsv). */
export function hkDownloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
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

export interface HKReportFilters {
  type: HKReportType
  from: string
  to: string
  /** occupancy — exact room.status ('all' = no filter) */
  status: string
  /** minibar (postedBy) / attendant (assignedTo) — 'all' = no filter */
  user: string
}

export function useHousekeepingReportData(pid: string | undefined, filters: HKReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
    status: filters.status,
    user: filters.user,
  })
  return useQuery({
    queryKey: ['housekeeping', pid, 'reports', filters],
    queryFn: () => apiFetch<HKReportResponse>(`/api/housekeeping/reports?${params.toString()}`),
    enabled: !!pid,
    staleTime: 30000,
  })
}
