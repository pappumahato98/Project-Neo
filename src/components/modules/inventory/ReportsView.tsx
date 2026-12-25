'use client'

/**
 * InventoryReportsView — the Inventory "Reports" tab.
 *
 * The inventory report center, mirroring the Front Desk / POS / night-audit
 * report centers (same control bar + envelope contract). Currently serves:
 *   • Material Report — every inventory item moved in range: opening /
 *     purchased / consumed / returned / adjusted / closing stock, unit cost,
 *     consumption value, low-stock flags and the last movement date & time
 *     (AD + BS) — relocated here from the Front Desk center (user request).
 *   • Stock Valuation — point-in-time snapshot: current stock, unit cost,
 *     line value and stock status per item, with totals for total stock
 *     value and low-stock exposure.
 *
 * Every report table supports: live search, category filter and
 * column sorting (click a header — connected: filtering re-sorts and
 * the row count chips update together).
 *
 * Reports come from GET /api/inventory/reports?type=… and export to CSV and
 * Excel. Accent color: cyan — the inventory theme.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, Download, FileBarChart,
  FileSpreadsheet, Package, Search, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState, NoResultsState } from '@/components/shared/states'
import {
  useInventoryReportData, ivFmt, ivFmtDateTime, ivDownloadCsv,
  IV_REPORT_TYPES,
  type IVReportType, type IVReportResponse, type IVMaterialRow, type IVMaterialTotals,
  type IVValuationRow, type IVValuationTotals,
} from './reports-data'
import { useDebounced } from './inventory-table'
import { usePropertyStore } from '@/lib/store'

const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const THR = 'whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const TD = 'whitespace-nowrap px-3 py-2'
const TDR = 'whitespace-nowrap px-3 py-2 text-right tabular-nums'
const TF = 'sticky bottom-0 z-10 whitespace-nowrap bg-card px-3 py-2 text-right text-[11px] font-bold tabular-nums border-t border-border'

function isoStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function daysAgo(n: number): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d
}

function todayStr(): string {
  return isoStr(new Date())
}

/** Sortable header cell for the report tables (matches the muted report style). */
function SortTh({ k, label, align, sortKey, sortDir, onSort, className }: {
  k: string
  label: string
  align?: 'left' | 'right'
  sortKey: string
  sortDir: 'asc' | 'desc'
  onSort: (k: string) => void
  className?: string
}) {
  const active = sortKey === k
  const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th
      className={cn('p-0', className ?? (align === 'right' ? THR : TH))}
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cn(
          'group inline-flex h-full w-full items-center gap-1 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground',
          align === 'right' ? 'justify-end' : 'justify-start',
          active && 'text-foreground',
        )}
      >
        <span className="truncate">{label}</span>
        <Icon className={cn('size-3 shrink-0 transition-opacity', active ? 'opacity-100' : 'opacity-40')} />
      </button>
    </th>
  )
}

export function InventoryReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<IVReportType>('material')
  const [from, setFrom] = React.useState(isoStr(daysAgo(29)))
  const [to, setTo] = React.useState(todayStr())

  // Report-table toolbar state (search is debounced; category + sort reset
  // together with it — all three controls are connected)
  const [searchInput, setSearchInput] = React.useState('')
  const search = useDebounced(searchInput, 200)
  const [categoryFilter, setCategoryFilter] = React.useState('')

  const reportQ = useInventoryReportData(pid, { type: typeId, from, to })
  const activeType = IV_REPORT_TYPES.find((t) => t.id === typeId)

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data, search, categoryFilter)
    ivDownloadCsv(`inventory-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `inventory-report-${typeId}-${from}-to-${to}`
    try {
      const [headers, ...dataRows] = reportCsv(typeId, reportQ.data, search, categoryFilter)
      await exportToExcel(
        headers as string[],
        dataRows as (string | number | null | undefined)[][],
        filename,
        { sheetName: (activeType?.label ?? 'Report').slice(0, 28) },
      )
      toast.success(`${activeType?.label ?? 'Report'} exported to Excel`)
    } catch {
      toast.error('Excel export failed — try again')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* ── control bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[210px]">
          <Select value={typeId} onValueChange={(v) => setTypeId(v as IVReportType)}>
            <SelectTrigger className="h-8 text-xs">
              <FileBarChart className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IV_REPORT_TYPES.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="hidden max-w-[290px] truncate text-[11px] text-muted-foreground lg:block">
          {activeType?.hint}
        </p>

        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value || todayStr())}
            className="h-8 w-[150px] pl-8 text-xs"
            aria-label="From date"
          />
        </div>
        <span className="text-xs text-muted-foreground">→</span>
        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value || todayStr())}
            className="h-8 w-[150px] pl-8 text-xs"
            aria-label="To date"
          />
        </div>

        {/* quick range chips */}
        <div className="flex gap-1.5">
          {([['Today', 0], ['7d', 6], ['14d', 13], ['30d', 29]] as const).map(([label, back]) => {
            const f = isoStr(daysAgo(back))
            const t = todayStr()
            return (
              <button
                key={label}
                onClick={() => { setFrom(f); setTo(t) }}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  from === f && to === t ? 'border-cyan-400 bg-cyan-600 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>

        <div className="flex gap-1.5 lg:ml-auto">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={exportCsv}
            disabled={!reportQ.data || reportQ.data.rows.length === 0}
          >
            <Download className="size-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void exportExcel()}
            disabled={!reportQ.data || reportQ.data.rows.length === 0}
          >
            <FileSpreadsheet className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      {/* ── content ── */}
      <ReportPanel
        type={typeId}
        data={reportQ.data}
        isLoading={reportQ.isLoading}
        isError={reportQ.isError}
        error={reportQ.error}
        onRetry={() => void reportQ.refetch()}
        search={search}
        searchInput={searchInput}
        onSearchInput={setSearchInput}
        categoryFilter={categoryFilter}
        onCategoryFilter={setCategoryFilter}
      />
    </div>
  )
}

// ─── Report panel (loading / error / per-type tables) ─────────────

function ReportPanel({ type, data, isLoading, isError, error, onRetry, search, searchInput, onSearchInput, categoryFilter, onCategoryFilter }: {
  type: IVReportType
  data: IVReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
  search: string
  searchInput: string
  onSearchInput: (v: string) => void
  categoryFilter: string
  onCategoryFilter: (v: string) => void
}) {
  const [sortKey, setSortKey] = React.useState<string>('item')
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('asc')
  const onSort = (k: string) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(k); setSortDir('asc') }
  }

  if (isError) {
    return <ErrorState message={error instanceof Error ? error.message : undefined} onRetry={onRetry} retryLabel="Reload report" />
  }

  // keepPreviousData guard — wait for the payload matching this table
  if (isLoading || !data || data.type !== type) {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-10 w-2/3 rounded-xl" />
        <Skeleton className="h-[420px] rounded-2xl" />
      </div>
    )
  }

  const shell = (table: React.ReactNode, header?: React.ReactNode) => (
    <div className="flex flex-col gap-2">
      {header}
      <div className="flex flex-col overflow-hidden rounded-2xl bg-card shadow-sm">
        <div className="max-h-[calc(100vh-360px)] min-h-[240px] overflow-auto">{table}</div>
      </div>
    </div>
  )

  const metaBar = (
    <p className="text-[11px] text-muted-foreground">
      {data.meta.from} → {data.meta.to}
      {data.meta.bsFrom || data.meta.bsTo ? ` · ${data.meta.bsFrom ?? ''} → ${data.meta.bsTo ?? ''} BS` : ''}
    </p>
  )

  /** Toolbar: live search + category filter + active-filter chips (shared by
   *  every report table — resets together, re-sorts together). */
  const toolbar = (categories: string[]) => (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[180px] max-w-xs flex-1">
        <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Search items, supplier, location..."
          value={searchInput}
          onChange={(e) => onSearchInput(e.target.value)}
          className={cn('h-8 pl-8 text-xs', searchInput && 'pr-7')}
        />
        {searchInput && (
          <button
            type="button" aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
            onClick={() => onSearchInput('')}
          >
            <X className="size-3" strokeWidth={2.5} />
          </button>
        )}
      </div>
      <Select value={categoryFilter || 'all-cats'} onValueChange={(v) => onCategoryFilter(v === 'all-cats' ? '' : v)}>
        <SelectTrigger className="h-8 w-[160px] text-xs" aria-label="Filter by category">
          <SelectValue placeholder="All Categories" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all-cats" className="text-xs">All Categories</SelectItem>
          {categories.map((c) => (
            <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )

  const noResults = (
    <tr>
      <td colSpan={14}>
        <NoResultsState
          query={search || undefined}
          searchLabel="items"
          filterNote={categoryFilter ? `Category: ${categoryFilter}` : undefined}
          onClear={() => { onSearchInput(''); onCategoryFilter('') }}
        />
      </td>
    </tr>
  )

  const dir = sortDir === 'desc' ? -1 : 1
  const cmp = (av: unknown, bv: unknown) => {
    if (av == null && bv == null) return 0
    if (av == null) return 1
    if (bv == null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir
  }

  switch (type) {
    // ══════════════════════════════════════════════════════════════
    // MATERIAL — inventory items with in-range stock movement
    // (relocated here from the Front Desk report center)
    // ══════════════════════════════════════════════════════════════
    case 'material': {
      const allRows = data.rows as IVMaterialRow[]
      const categories = [...new Set(allRows.map((r) => r.category))].sort()
      const q = search.toLowerCase()
      const rows = allRows
        .filter((r) => (!categoryFilter || r.category === categoryFilter) &&
          (!q || r.item.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)))
        .sort((a, b) => {
          switch (sortKey) {
            case 'item': return cmp(a.item, b.item)
            case 'category': return cmp(a.category, b.category)
            case 'opening': return cmp(a.opening, b.opening)
            case 'purchased': return cmp(a.purchased, b.purchased)
            case 'consumed': return cmp(a.consumed, b.consumed)
            case 'returned': return cmp(a.returned, b.returned)
            case 'adjusted': return cmp(a.adjusted, b.adjusted)
            case 'closing': return cmp(a.closing, b.closing)
            case 'unitCost': return cmp(a.unitCost, b.unitCost)
            case 'consumptionValue': return cmp(a.consumptionValue, b.consumptionValue)
            case 'lastMovementAt': return cmp(a.lastMovementAt, b.lastMovementAt)
            default: return 0
          }
        })
      const sum = (fn: (r: IVMaterialRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as unknown as IVMaterialTotals
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border">
              <SortTh k="item" label="Item" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
              <SortTh k="category" label="Category" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
              <th className={TH}>Unit</th>
              <SortTh k="opening" label="Opening" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="purchased" label="Purchased" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="consumed" label="Consumed" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="returned" label="Returned" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="adjusted" label="Adjusted" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="closing" label="Closing" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="unitCost" label="Unit Cost" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="consumptionValue" label="Consumption Value" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="lastMovementAt" label="Last Movement" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>
                  {r.item}
                  {r.lowStock && (
                    <span className="ml-1.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                      Low
                    </span>
                  )}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.category}</td>
                <td className={TD + ' text-muted-foreground'}>{r.unit}</td>
                <td className={TDR}>{r.opening}</td>
                <td className={TDR + ' text-emerald-600'}>{r.purchased > 0 ? r.purchased : '—'}</td>
                <td className={TDR}>{r.consumed > 0 ? r.consumed : '—'}</td>
                <td className={TDR}>{r.returned > 0 ? r.returned : '—'}</td>
                <td className={TDR}>{r.adjusted !== 0 ? r.adjusted : '—'}</td>
                <td className={TDR + (r.lowStock ? ' font-semibold text-rose-600' : '')}>{r.closing}</td>
                <td className={TDR}>{ivFmt(r.unitCost)}</td>
                <td className={TDR + ' font-semibold'}>{ivFmt(r.consumptionValue)}</td>
                <td className={TD}>
                  <div className="tabular-nums text-muted-foreground">{ivFmtDateTime(r.lastMovementAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (search || categoryFilter ? noResults : <EmptyRow colSpan={12} />)}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={10}>
                  {rows.length} item(s) · {rows.filter((r) => r.lowStock).length} low-stock
                </td>
                <td className={TF}>{ivFmt(sum((r) => r.consumptionValue))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        <div className="flex flex-col gap-2">
          {toolbar(categories)}
          {metaBar}
        </div>,
      )
    }

    // ══════════════════════════════════════════════════════════════
    // VALUATION — point-in-time stock value snapshot
    // ══════════════════════════════════════════════════════════════
    case 'valuation': {
      const allRows = data.rows as IVValuationRow[]
      const categories = [...new Set(allRows.map((r) => r.category))].sort()
      const q = search.toLowerCase()
      const rows = allRows
        .filter((r) => (!categoryFilter || r.category === categoryFilter) &&
          (!q ||
            r.item.toLowerCase().includes(q) ||
            r.supplier.toLowerCase().includes(q) ||
            r.location.toLowerCase().includes(q) ||
            r.category.toLowerCase().includes(q)))
        .sort((a, b) => {
          switch (sortKey) {
            case 'item': return cmp(a.item, b.item)
            case 'category': return cmp(a.category, b.category)
            case 'closing': return cmp(a.closing, b.closing)
            case 'reorderPoint': return cmp(a.reorderPoint, b.reorderPoint)
            case 'unitCost': return cmp(a.unitCost, b.unitCost)
            case 'stockValue': return cmp(a.stockValue, b.stockValue)
            case 'status': return cmp(a.status, b.status)
            default: return 0
          }
        })
      const totals = data.totals as unknown as IVValuationTotals
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border">
              <SortTh k="item" label="Item" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
              <SortTh k="category" label="Category" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
              <th className={TH}>Unit</th>
              <SortTh k="closing" label="Stock" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="reorderPoint" label="Reorder At" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="unitCost" label="Unit Cost" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="stockValue" label="Stock Value" align="right" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={THR} />
              <SortTh k="status" label="Status" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={TH} />
              <th className={TH}>Supplier</th>
              <th className={TH}>Location</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>
                  {r.item}
                  {r.lowStock && (
                    <span className="ml-1.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                      Low
                    </span>
                  )}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.category}</td>
                <td className={TD + ' text-muted-foreground'}>{r.unit}</td>
                <td className={TDR + (r.lowStock ? ' font-semibold text-rose-600' : '')}>{r.closing}</td>
                <td className={TDR}>{r.reorderPoint}</td>
                <td className={TDR}>{ivFmt(r.unitCost)}</td>
                <td className={TDR + ' font-semibold'}>{ivFmt(r.stockValue)}</td>
                <td className={TD}>
                  <span className={cn(
                    'rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase',
                    r.status === 'low' && 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300',
                    r.status === 'warning' && 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
                    r.status === 'good' && 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
                  )}>
                    {r.status}
                  </span>
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.supplier || '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.location || '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && (search || categoryFilter ? noResults : <EmptyRow colSpan={10} />)}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={6}>
                  {rows.length} item(s) · {rows.filter((r) => r.lowStock).length} low-stock
                </td>
                <td className={TF}>{ivFmt(rows.reduce((s, r) => s + r.stockValue, 0))}</td>
                <td className={TF} colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        <div className="flex flex-col gap-2">
          {toolbar(categories)}
          <p className="text-[11px] text-muted-foreground">
            Snapshot as of {new Date(data.meta.generatedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>,
      )
    }
  }
}

// ─── Shared bits ──────────────────────────────────────────────────

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <EmptyState
          size="sm"
          icon={Package}
          title="No stock movement for this range"
          description="Try a wider date range — purchases, sales, returns and adjustments all appear here."
        />
      </td>
    </tr>
  )
}

// ─── CSV export ────────────────────────────────────────────────────

function reportCsv(
  type: IVReportType,
  data: IVReportResponse,
  search: string,
  categoryFilter: string,
): (string | number | null | undefined)[][] {
  const q = search.toLowerCase()
  switch (type) {
    case 'material': {
      const rows = (data.rows as IVMaterialRow[])
        .filter((r) => (!categoryFilter || r.category === categoryFilter) &&
          (!q || r.item.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)))
      return [
        ['Item', 'Category', 'Unit', 'Opening', 'Purchased', 'Consumed', 'Returned', 'Adjusted', 'Closing', 'Unit Cost', 'Consumption Value', 'Last Movement (AD)', 'Last Movement (BS)', 'Low Stock'],
        ...rows.map((r) => [
          r.item, r.category, r.unit, r.opening, r.purchased, r.consumed,
          r.returned, r.adjusted, r.closing, r.unitCost, r.consumptionValue,
          ivFmtDateTime(r.lastMovementAt), r.bsDate, r.lowStock ? 'Yes' : 'No',
        ]),
      ]
    }
    case 'valuation': {
      const rows = (data.rows as IVValuationRow[])
        .filter((r) => (!categoryFilter || r.category === categoryFilter) &&
          (!q || r.item.toLowerCase().includes(q) || r.supplier.toLowerCase().includes(q) || r.location.toLowerCase().includes(q)))
      return [
        ['Item', 'Category', 'Unit', 'Stock', 'Reorder At', 'Unit Cost', 'Stock Value', 'Status', 'Supplier', 'Location'],
        ...rows.map((r) => [
          r.item, r.category, r.unit, r.closing, r.reorderPoint, r.unitCost,
          r.stockValue, r.status, r.supplier, r.location,
        ]),
      ]
    }
  }
}
