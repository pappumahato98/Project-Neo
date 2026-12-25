'use client'

/*
 * Inventory module — shared table controls toolkit.
 *
 * Every inventory view (Stock, Vendors, Requisitions, Adjustments,
 * Purchase Orders, GRNs) uses the same primitives so sorting,
 * filtering, pagination and CSV export behave identically:
 *
 *   const sort = useTableSort('name')                 // header sort state
 *   const rows = sortRows(filtered, sort.sortKey, sort.sortDir, get)
 *   const pg = usePagination(rows.length, filterKey)   // auto-resets on filter change
 *
 *   <SortProvider value={sort}>
 *     <TableHeader>…<SortHeader k="name">Item</SortHeader>…</TableHeader>
 *   </SortProvider>
 *   {pg.slice(rows).map(…)}
 *   <PaginationBar total={rows.length} page={pg.page} … />
 *
 * Toolbar helpers: FilterChip (active-filter indicator), ClearFiltersButton
 * and exportToCsv / ExportButton (CSV download with BOM for Excel).
 */

import {
  createContext, useContext, useEffect, useMemo, useState,
} from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableHead } from '@/components/ui/table'
import { cn } from '@/lib/utils'

// ── Debounce ───────────────────────────────────────────────────
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

// ── Sorting ─────────────────────────────────────────────────────
export type SortDir = 'asc' | 'desc'

export interface SortState {
  sortKey: string
  sortDir: SortDir
  onSort: (key: string) => void
}

export function useTableSort(initialKey: string, initialDir: SortDir = 'asc'): SortState {
  const [sortKey, setSortKey] = useState(initialKey)
  const [sortDir, setSortDir] = useState<SortDir>(initialDir)
  const onSort = (key: string) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }
  return { sortKey, sortDir, onSort }
}

const SortCtx = createContext<SortState | null>(null)

export function SortProvider({ value, children }: { value: SortState; children: ReactNode }) {
  return <SortCtx.Provider value={value}>{children}</SortCtx.Provider>
}

/** Sortable table-header cell — reads sort state from context. */
export function SortHeader({
  k, children, className, align = 'left',
}: {
  k: string
  children: ReactNode
  className?: string
  align?: 'left' | 'right' | 'center'
}) {
  const ctx = useContext(SortCtx)
  if (!ctx) {
    return <TableHead className={className}>{children}</TableHead>
  }
  const active = ctx.sortKey === k
  const Icon = active ? (ctx.sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <TableHead
      className={cn('p-0', className)}
      aria-sort={active ? (ctx.sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => ctx.onSort(k)}
        className={cn(
          'inline-flex h-11 w-full items-center gap-1 px-4 text-left font-semibold uppercase tracking-wide transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60',
          align === 'right' && 'justify-end',
          align === 'center' && 'justify-center',
        )}
        title={`Sort by ${typeof children === 'string' ? children.toLowerCase() : k}`}
      >
        <span className="truncate">{children}</span>
        <Icon className={cn('size-3 shrink-0 transition-opacity', active ? 'opacity-100' : 'opacity-40')} />
      </button>
    </TableHead>
  )
}

/** Generic client-side comparator — numbers numeric, strings natural. */
export function sortRows<T>(
  rows: readonly T[],
  sortKey: string,
  sortDir: SortDir,
  get: (row: T, key: string) => unknown,
): T[] {
  const dir = sortDir === 'desc' ? -1 : 1
  return [...rows].sort((a, b) => {
    const av = get(a, sortKey)
    const bv = get(b, sortKey)
    if (av == null && bv == null) return 0
    if (av == null) return 1 // nulls always last
    if (bv == null) return -1
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    if (typeof av === 'boolean' && typeof bv === 'boolean') return (Number(av) - Number(bv)) * dir
    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir
  })
}

// ── Pagination ──────────────────────────────────────────────────
export function usePagination(total: number, resetKey: string) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [prevKey, setPrevKey] = useState(resetKey)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // Filter change → jump back to page 1 (React render-phase state
  // adjustment — avoids cascading effect re-renders)
  if (prevKey !== resetKey) {
    setPrevKey(resetKey)
    setPage(1)
  }
  // Clamp when the dataset shrinks (deletes, filters applied elsewhere)
  const safePage = Math.min(Math.max(1, page), totalPages)

  return useMemo(() => ({
    page: safePage,
    pageSize,
    totalPages,
    onPage: setPage,
    onPageSize: (s: number) => { setPageSize(s); setPage(1) },
    slice: <R,>(rows: readonly R[]): R[] =>
      rows.slice((safePage - 1) * pageSize, safePage * pageSize),
  }), [safePage, pageSize, totalPages])
}

export function PaginationBar({
  page, pageSize, total, onPage, onPageSize, label = 'items',
  pageSizeOptions = [10, 25, 50, 100],
}: {
  page: number
  pageSize: number
  total: number
  onPage: (p: number) => void
  onPageSize: (s: number) => void
  label?: string
  pageSizeOptions?: number[]
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)

  // Compact page window: 1 … p-1 p p+1 … last (max 5 buttons)
  const pages: (number | '…')[] = useMemo(() => {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1)
    const set = new Set<number>([1, totalPages, page - 1, page, page + 1])
    const nums = [...set].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b)
    const out: (number | '…')[] = []
    let prev = 0
    for (const p of nums) {
      if (prev && p - prev > 1) out.push('…')
      out.push(p)
      prev = p
    }
    return out
  }, [totalPages, page])

  if (total === 0) return null

  return (
    <div className="flex flex-col-reverse gap-2 border-t border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Showing <span className="font-semibold text-foreground">{from}–{to}</span> of{' '}
        <span className="font-semibold text-foreground">{total}</span> {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground hidden sm:inline">Rows</span>
          <Select value={String(pageSize)} onValueChange={(v) => onPageSize(Number(v))}>
            <SelectTrigger size="sm" className="h-7 w-[64px] text-xs" aria-label="Rows per page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((s) => (
                <SelectItem key={s} value={String(s)} className="text-xs">{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline" size="icon" className="size-7" aria-label="Previous page"
            disabled={page <= 1} onClick={() => onPage(page - 1)}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          {pages.map((p, i) =>
            p === '…' ? (
              <span key={`e${i}`} className="px-1 text-xs text-muted-foreground">…</span>
            ) : (
              <Button
                key={p} variant={p === page ? 'default' : 'outline'} size="icon"
                className="size-7 text-xs" aria-label={`Page ${p}`}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => onPage(p)}
              >
                {p}
              </Button>
            ),
          )}
          <Button
            variant="outline" size="icon" className="size-7" aria-label="Next page"
            disabled={page >= totalPages} onClick={() => onPage(page + 1)}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  )
}

// ── CSV export ──────────────────────────────────────────────────
export function exportToCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n')
  const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${filename}-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** Toolbar export button — downloads the CURRENT filtered/sorted rows. */
export function ExportButton({
  filename, headers, rows, label = 'Export', disabled,
}: {
  filename: string
  headers: string[]
  rows: (string | number | null | undefined)[][]
  label?: string
  disabled?: boolean
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 gap-1 text-xs"
      disabled={disabled || rows.length === 0}
      onClick={() => {
        exportToCsv(filename, headers, rows)
        toast.success(`Exported ${rows.length} rows to CSV`)
      }}
    >
      <Download className="size-3.5" />
      {label}
    </Button>
  )
}

// ── Active filter chips ─────────────────────────────────────────
export function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex max-w-[220px] items-center gap-1 rounded-full border border-cyan-300 bg-cyan-50 pl-2.5 pr-1 text-[11px] font-medium text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Clear filter ${label}`}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-cyan-200/70 text-cyan-700 transition-colors hover:bg-cyan-300 dark:bg-cyan-900 dark:text-cyan-300 dark:hover:bg-cyan-800"
      >
        <X className="size-2.5" strokeWidth={3} />
      </button>
    </span>
  )
}

/** "N filters active" reset chip shown when >1 filter is set. */
export function ClearFiltersButton({ count, onClear }: { count: number; onClear: () => void }) {
  if (count <= 0) return null
  return (
    <button
      type="button"
      onClick={onClear}
      className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-600 transition-colors hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400 dark:hover:bg-red-900/50"
    >
      <X className="size-3" strokeWidth={2.5} />
      Reset {count} filter{count > 1 ? 's' : ''}
    </button>
  )
}
