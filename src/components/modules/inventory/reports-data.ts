'use client'

/**
 * Inventory reporting — shared types, catalogs and query hooks.
 *
 * The Inventory "Reports" tab. Mirrors the front-desk / POS / night-audit
 * report contract so every report center behaves the same:
 *   • one GET endpoint  → /api/inventory/reports?type=…&from=…&to=…
 *   • uniform envelope  → { type, meta, rows, totals }
 *   • BS (Bikram Sambat) dates pre-formatted server-side, shipped as strings
 *
 * Report types:
 *   material — Material Report (relocated here from the Front Desk report
 *              center — user request): every inventory item moved in range —
 *              opening / purchased / consumed / returned / adjusted / closing
 *              stock, unit cost, consumption value, low-stock flags and the
 *              last movement date & time (user-visible WHO/WHEN discipline).
 */

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Report catalog ────────────────────────────────────────────────

export type IVReportType = 'material' | 'valuation'

export const IV_REPORT_TYPES: { id: IVReportType; label: string; hint: string }[] = [
  {
    id: 'material',
    label: 'Material Report',
    hint: 'Inventory items with stock movement — opening / purchased / consumed / closing, consumption value and low-stock flags',
  },
  {
    id: 'valuation',
    label: 'Stock Valuation',
    hint: 'Point-in-time stock value — every item with current stock, unit cost, line value and stock status',
  },
]

// ─── Meta + rows ───────────────────────────────────────────────────

export interface IVReportMeta {
  from: string
  to: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
}

/** Material Report — one row per inventory item moved in range. */
export interface IVMaterialRow {
  id: string
  item: string
  category: string
  unit: string
  opening: number
  purchased: number
  consumed: number
  returned: number
  adjusted: number
  closing: number
  unitCost: number
  consumptionValue: number
  lastMovementAt: string | null
  bsDate: string | null
  lowStock: boolean
}

export interface IVReportResponse {
  type: IVReportType
  meta: IVReportMeta
  rows: IVMaterialRow[] | IVValuationRow[]
  totals: Record<string, unknown>
}

/** Material Report totals — item count, consumption value, low-stock count. */
export interface IVMaterialTotals {
  items: number
  consumptionValue: number
  lowStock: number
}

/** Stock Valuation row — one per inventory item (point-in-time snapshot). */
export interface IVValuationRow {
  id: string
  item: string
  category: string
  unit: string
  closing: number
  reorderPoint: number
  unitCost: number
  stockValue: number
  status: 'low' | 'warning' | 'good'
  supplier: string
  location: string
  lowStock: boolean
}

export interface IVValuationTotals {
  items: number
  totalValue: number
  lowStock: number
  lowStockValue: number
}

// ─── Formatting + CSV helper (module-local, mirrors fd/na helpers) ─

/** Rs formatting with en-IN grouping — whole rupees stay compact. */
export function ivFmt(n: number): string {
  const v = Number(n || 0)
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function ivFmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

/** CSV escape + BOM + blob download (same contract as fdDownloadCsv). */
export function ivDownloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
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

export interface IVReportFilters {
  type: IVReportType
  from: string
  to: string
}

export function useInventoryReportData(pid: string | undefined, filters: IVReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
  })
  return useQuery({
    queryKey: ['inventory', pid, 'reports', filters],
    queryFn: () => apiFetch<IVReportResponse>(`/api/inventory/reports?${params.toString()}`),
    enabled: !!pid,
    staleTime: 30000,
  })
}
