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
 *
 * Reports come from GET /api/inventory/reports?type=… and export to CSV and
 * Excel. Accent color: cyan — the inventory theme.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  CalendarDays, Download, FileBarChart, FileSpreadsheet, Package,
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
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useInventoryReportData, ivFmt, ivFmtDateTime, ivDownloadCsv,
  IV_REPORT_TYPES,
  type IVReportType, type IVReportResponse, type IVMaterialRow, type IVMaterialTotals,
} from './reports-data'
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

export function InventoryReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<IVReportType>('material')
  const [from, setFrom] = React.useState(isoStr(daysAgo(29)))
  const [to, setTo] = React.useState(todayStr())

  const reportQ = useInventoryReportData(pid, { type: typeId, from, to })
  const activeType = IV_REPORT_TYPES.find((t) => t.id === typeId)

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data)
    ivDownloadCsv(`inventory-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `inventory-report-${typeId}-${from}-to-${to}`
    try {
      const [headers, ...dataRows] = reportCsv(typeId, reportQ.data)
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
      />
    </div>
  )
}

// ─── Report panel (loading / error / per-type tables) ─────────────

function ReportPanel({ type, data, isLoading, isError, error, onRetry }: {
  type: IVReportType
  data: IVReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
}) {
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
      <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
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

  switch (type) {
    // ══════════════════════════════════════════════════════════════
    // MATERIAL — inventory items with in-range stock movement
    // (relocated here from the Front Desk report center)
    // ══════════════════════════════════════════════════════════════
    case 'material': {
      const rows = data.rows as IVMaterialRow[]
      const sum = (fn: (r: IVMaterialRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as unknown as IVMaterialTotals
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Item</th>
              <th className={TH}>Category</th>
              <th className={TH}>Unit</th>
              <th className={THR}>Opening</th>
              <th className={THR}>Purchased</th>
              <th className={THR}>Consumed</th>
              <th className={THR}>Returned</th>
              <th className={THR}>Adjusted</th>
              <th className={THR}>Closing</th>
              <th className={THR}>Unit Cost</th>
              <th className={THR}>Consumption Value</th>
              <th className={TH}>Last Movement</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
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
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={10}>
                  {rows.length} item(s) · {totals.lowStock ?? rows.filter((r) => r.lowStock).length} low-stock
                </td>
                <td className={TF}>{ivFmt(sum((r) => r.consumptionValue))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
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

function reportCsv(type: IVReportType, data: IVReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'material': {
      const rows = data.rows as IVMaterialRow[]
      return [
        ['Item', 'Category', 'Unit', 'Opening', 'Purchased', 'Consumed', 'Returned', 'Adjusted', 'Closing', 'Unit Cost', 'Consumption Value', 'Last Movement (AD)', 'Last Movement (BS)', 'Low Stock'],
        ...rows.map((r) => [
          r.item, r.category, r.unit, r.opening, r.purchased, r.consumed,
          r.returned, r.adjusted, r.closing, r.unitCost, r.consumptionValue,
          ivFmtDateTime(r.lastMovementAt), r.bsDate, r.lowStock ? 'Yes' : 'No',
        ]),
      ]
    }
  }
}
