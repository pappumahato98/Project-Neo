'use client'

/**
 * NightAuditReportsView — the Operations "Reports" tab.
 *
 * The night-audit close paperwork suite, mirroring the Front Desk / POS
 * report centers (same control bar + envelope contract):
 *   • Night Audit Manager Report — per business date: occupancy, ADR /
 *     RevPAR, revenue split, arrivals / departures, no-shows /
 *     cancellations, payments collected and the audit-run status, plus the
 *     audit-run trail (WHO closed each business date and WHEN)
 *   • Daily Forecast — on-the-books rooms, revenue, pax and expected
 *     arrivals / departures for the 14 days after the "to" date
 *   • Daily Sales Recapitulation — every revenue center (rooms, POS
 *     outlets, minor operating) with gross / discount / tax / net + share
 *   • Cashier Report — per cashier: shifts, folio & POS collections by
 *     method, refunds and shift variance (filterable by cashier)
 *
 * All reports come from GET /api/night-audit/reports?type=… and export to
 * CSV and Excel. Accent color: amber — the night-audit theme.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  CalendarDays, Download, FileBarChart, FileSpreadsheet, History, Receipt,
  TrendingUp, UserCog,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useNightAuditReportData, naFmt, naFmtDate, naFmtDateTime, naFmtDay, naDownloadCsv,
  NA_REPORT_TYPES, NA_AUDIT_STATUS_LABEL, NA_AUDIT_STATUS_TONE,
  type NAReportType, type NAReportResponse, type NAManagerRow, type NAManagerTotals,
  type NAAuditRun, type NAForecastRow, type NASalesRecapRow, type NASalesRecapTotals,
  type NACashierRow,
} from './night-audit-reports-data'
import { usePropertyStore } from '@/lib/store'

const NA_HEX = '#f59e0b' // night-audit accent (amber)

const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const THR = 'whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const TD = 'whitespace-nowrap px-3 py-2'
const TDR = 'whitespace-nowrap px-3 py-2 text-right tabular-nums'
const TF = 'sticky bottom-0 z-10 whitespace-nowrap bg-card px-3 py-2 text-right text-[11px] font-bold tabular-nums border-t border-border'
/** subtle group separator for the cashier method columns */
const GL = ' border-l border-border/70'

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

/** Rs when there is money, an em dash when there is none. */
function money(n: number): string {
  return n > 0 ? naFmt(n) : '—'
}

/** compact "1h 05m" / "12m" duration between two ISO stamps. */
function fmtDuration(fromIso: string | null, toIso: string | null): string {
  if (!fromIso || !toIso) return '—'
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const mins = Math.floor(ms / 60000)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function NightAuditReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<NAReportType>('manager')
  const [from, setFrom] = React.useState(isoStr(daysAgo(7)))
  const [to, setTo] = React.useState(todayStr())
  // cashier-report detail filter
  const [cashier, setCashier] = React.useState('all')

  const reportQ = useNightAuditReportData(pid, { type: typeId, from, to, user: cashier })

  const activeType = NA_REPORT_TYPES.find((t) => t.id === typeId)

  // cashier roster — non-collapsing (the active selection stays visible even
  // when it falls out of the response scope)
  const cashierOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.users ?? []
    return cashier !== 'all' && !list.includes(cashier) ? [...list, cashier] : list
  }, [reportQ.data?.meta.users, cashier])

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data)
    naDownloadCsv(`nightaudit-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `nightaudit-report-${typeId}-${from}-to-${to}`
    try {
      if (typeId === 'manager') {
        // the manager report exports two sections: the day book + the run trail
        const t = reportQ.data.totals as unknown as NAManagerTotals
        const rows: (string | number | null)[][] = []
        const [header, ...dayRows] = reportCsv('manager', reportQ.data)
        rows.push(['Daily manager report'], header, ...dayRows, [])
        rows.push(
          ['Audit run trail'],
          ['Business Date', 'BS Date', 'Status', 'Started By', 'Started At', 'Completed By', 'Completed At'],
          ...(t.runs ?? []).map((r) => [
            r.businessDate, r.bsDate, NA_AUDIT_STATUS_LABEL[r.status] ?? r.status,
            r.startedBy, r.startedAt ? naFmtDateTime(r.startedAt) : '',
            r.completedBy, r.completedAt ? naFmtDateTime(r.completedAt) : '',
          ]),
        )
        await exportToExcel(['Section', 'Detail'], rows, filename, {
          sheetName: 'Manager Report',
          title: `Night Audit Manager Report — ${from} → ${to}`,
        })
      } else {
        const [headers, ...dataRows] = reportCsv(typeId, reportQ.data)
        await exportToExcel(
          headers as string[],
          dataRows as (string | number | null | undefined)[][],
          filename,
          { sheetName: (activeType?.label ?? 'Report').slice(0, 28) },
        )
      }
      toast.success(`${activeType?.label ?? 'Report'} exported to Excel`)
    } catch {
      toast.error('Excel export failed — try again')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* ── control bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[230px]">
          <Select value={typeId} onValueChange={(v) => setTypeId(v as NAReportType)}>
            <SelectTrigger className="h-8 text-xs">
              <FileBarChart className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NA_REPORT_TYPES.map((t) => (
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

        {/* cashier-report filter: exact cashier roster from the range */}
        {typeId === 'cashier' && (
          <Select value={cashier} onValueChange={setCashier}>
            <SelectTrigger className="h-8 w-[170px] text-xs">
              <UserCog className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="Cashier" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All cashiers</SelectItem>
              {cashierOptions.map((u) => (
                <SelectItem key={u} value={u}>{u}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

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
                  from === f && to === t ? 'border-amber-400 bg-amber-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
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
  type: NAReportType
  data: NAReportResponse | undefined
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

  const shell = (table: React.ReactNode, header?: React.ReactNode, footer?: React.ReactNode) => (
    <div className="flex flex-col gap-2">
      {header}
      <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="max-h-[calc(100vh-360px)] min-h-[240px] overflow-auto">{table}</div>
      </div>
      {footer}
    </div>
  )

  const metaBar = (
    <p className="text-[11px] text-muted-foreground">
      {data.meta.from} → {data.meta.to}
      {data.meta.bsFrom || data.meta.bsTo ? ` · ${data.meta.bsFrom ?? ''} → ${data.meta.bsTo ?? ''} BS` : ''}
      {' '}· generated {naFmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    // ══════════════════════════════════════════════════════════════
    // MANAGER — per business date + the audit-run trail
    // ══════════════════════════════════════════════════════════════
    case 'manager': {
      const rows = data.rows as NAManagerRow[]
      const totals = data.totals as unknown as NAManagerTotals
      const sum = (fn: (r: NAManagerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full min-w-[1720px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Rooms</th>
              <th className={THR}>Occ.</th>
              <th className={THR}>Occ %</th>
              <th className={THR}>ADR</th>
              <th className={THR}>RevPAR</th>
              <th className={THR}>Room Rev</th>
              <th className={THR}>F&amp;B Rev</th>
              <th className={THR}>Other Rev</th>
              <th className={THR}>Total Rev</th>
              <th className={THR}>Tax</th>
              <th className={THR}>Arr</th>
              <th className={THR}>Dep</th>
              <th className={THR}>No-Show</th>
              <th className={THR}>Cxl</th>
              <th className={THR}>Stayover</th>
              <th className={THR}>Payments</th>
              <th className={TH}>Audit</th>
              <th className={TH}>Audit By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{naFmtDay(r.date)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.bsDate || '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.totalRooms}</td>
                <td className={TDR}>{r.occupiedRooms}</td>
                <td className={TDR + (r.occupancyPct >= 80 ? ' font-semibold text-emerald-600' : '')}>{r.occupancyPct}%</td>
                <td className={TDR}>{r.adr > 0 ? naFmt(r.adr) : '—'}</td>
                <td className={TDR}>{r.revpar > 0 ? naFmt(r.revpar) : '—'}</td>
                <td className={TDR}>{money(r.roomRevenue)}</td>
                <td className={TDR}>{money(r.fAndBRevenue)}</td>
                <td className={TDR}>{money(r.otherRevenue)}</td>
                <td className={TDR + ' font-semibold'}>{money(r.totalRevenue)}</td>
                <td className={TDR + ' text-muted-foreground'}>{money(r.tax)}</td>
                <td className={TDR}>{r.arrivals}</td>
                <td className={TDR}>{r.departures}</td>
                <td className={TDR + (r.noShows > 0 ? ' text-amber-600' : ' text-muted-foreground')}>{r.noShows}</td>
                <td className={TDR + (r.cancellations > 0 ? ' text-rose-600' : ' text-muted-foreground')}>{r.cancellations}</td>
                <td className={TDR}>{r.stayovers}</td>
                <td className={TDR + ' text-emerald-600'}>{money(r.paymentsCollected)}</td>
                <td className={TD}><AuditStatusBadge status={r.auditStatus} /></td>
                <td className={TD + ' font-medium'}>{r.auditBy ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={20} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={2}>
                  {rows.length} day(s) · avg {totals.avgOccupancyPct}%
                </td>
                <td className={TF}>{totals.totalRooms}</td>
                <td className={TF}>{totals.occupiedRoomNights}</td>
                <td className={TF}>{totals.avgOccupancyPct}%</td>
                <td className={TF}>{naFmt(totals.avgAdr)}</td>
                <td className={TF}>{naFmt(totals.avgRevpar)}</td>
                <td className={TF}>{naFmt(totals.roomRevenue)}</td>
                <td className={TF}>{naFmt(totals.fAndBRevenue)}</td>
                <td className={TF}>{naFmt(totals.otherRevenue)}</td>
                <td className={TF}>{naFmt(totals.totalRevenue)}</td>
                <td className={TF}>{naFmt(totals.tax)}</td>
                <td className={TF}>{sum((r) => r.arrivals)}</td>
                <td className={TF}>{sum((r) => r.departures)}</td>
                <td className={TF}>{sum((r) => r.noShows)}</td>
                <td className={TF}>{sum((r) => r.cancellations)}</td>
                <td className={TF}>{sum((r) => r.stayovers)}</td>
                <td className={TF + ' text-emerald-600'}>{naFmt(totals.paymentsCollected)}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
        <AuditRunsCard runs={totals.runs ?? []} />,
      )
    }

    // ══════════════════════════════════════════════════════════════
    // FORECAST — on-the-books for the 14 days after "to"
    // ══════════════════════════════════════════════════════════════
    case 'forecast': {
      const rows = data.rows as NAForecastRow[]
      const totals = data.totals as { avgOccupancyPct: number; roomsOnBooks: number; expectedRoomRevenue: number; expectedPax: number; upcomingArrivals: number; departuresExpected: number }
      const sum = (fn: (r: NAForecastRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const noteBar = (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            <TrendingUp className="size-3.5" />
            On-the-books forecast — starts the day after “{data.meta.to}” and covers the next 14 days
          </p>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full min-w-[880px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Rooms OTB</th>
              <th className={THR}>Room Nights</th>
              <th className={THR}>Exp. Room Rev</th>
              <th className={THR}>Exp. Pax</th>
              <th className={THR}>Arrivals Exp.</th>
              <th className={THR}>Departures Exp.</th>
              <th className={THR}>Occ %</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{naFmtDay(r.date)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.bsDate || '—'}</td>
                <td className={TDR + ' font-semibold'}>{r.roomsOnBooks}</td>
                <td className={TDR}>{r.roomNights}</td>
                <td className={TDR}>{money(r.expectedRoomRevenue)}</td>
                <td className={TDR}>{r.expectedPax}</td>
                <td className={TDR + (r.arrivalsExpected > 0 ? ' font-semibold' : ' text-muted-foreground')}>{r.arrivalsExpected}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.departuresExpected}</td>
                <td className={TDR + (r.occupancyPct >= 80 ? ' font-semibold text-emerald-600' : '')}>{r.occupancyPct}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF}>{totals.roomsOnBooks}</td>
                <td className={TF}>{sum((r) => r.roomNights)}</td>
                <td className={TF}>{naFmt(totals.expectedRoomRevenue)}</td>
                <td className={TF}>{totals.expectedPax}</td>
                <td className={TF}>{totals.upcomingArrivals}</td>
                <td className={TF}>{totals.departuresExpected}</td>
                <td className={TF}>{totals.avgOccupancyPct}%</td>
              </tr>
            </tfoot>
          )}
        </table>,
        noteBar,
      )
    }

    // ══════════════════════════════════════════════════════════════
    // SALES RECAP — every revenue center
    // ══════════════════════════════════════════════════════════════
    case 'sales-recap': {
      const rows = data.rows as NASalesRecapRow[]
      const totals = data.totals as unknown as NASalesRecapTotals
      return shell(
        <table className="w-full min-w-[860px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Revenue Center</th>
              <th className={TH}>Category</th>
              <th className={THR}>Txns</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Discount</th>
              <th className={THR}>Tax</th>
              <th className={THR}>Net</th>
              <th className={THR}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.center} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.center}</td>
                <td className={TD + ' text-muted-foreground'}>{r.category}</td>
                <td className={TDR}>{r.transactions}</td>
                <td className={TDR}>{money(r.gross)}</td>
                <td className={TDR + (r.discount > 0 ? ' text-rose-600' : ' text-muted-foreground')}>{money(r.discount)}</td>
                <td className={TDR + ' text-muted-foreground'}>{money(r.tax)}</td>
                <td className={TDR + ' font-semibold'}>{naFmt(r.net)}</td>
                <td className={TDR}>
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <span className="h-1.5 w-10 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${Math.min(100, Math.max(0, r.sharePct))}%`, background: NA_HEX }}
                      />
                    </span>
                    {r.sharePct}%
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={8} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={2}>{rows.length} center(s)</td>
                <td className={TF}>{totals.transactions}</td>
                <td className={TF}>{naFmt(totals.gross)}</td>
                <td className={TF + ' text-rose-600'}>{naFmt(totals.discount)}</td>
                <td className={TF}>{naFmt(totals.tax)}</td>
                <td className={TF}>{naFmt(totals.net)}</td>
                <td className={TF}>100%</td>
              </tr>
            </tfoot>
          )}
        </table>,
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(totals.byCategory ?? []).map((c) => (
              <span
                key={c.category}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/60 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-400"
              >
                {c.category}
                <span className="font-bold tabular-nums">{naFmt(c.net)}</span>
                <span className="text-amber-600/70 dark:text-amber-400/70">· {c.transactions} txn</span>
              </span>
            ))}
          </div>
          {metaBar}
        </div>,
      )
    }

    // ══════════════════════════════════════════════════════════════
    // CASHIER — per-cashier collections, refunds & variance
    // ══════════════════════════════════════════════════════════════
    case 'cashier': {
      const rows = data.rows as NACashierRow[]
      const totals = data.totals as Record<string, number>
      const sum = (fn: (r: NACashierRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full min-w-[1500px] text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Cashier</th>
              <th className={THR}>Shifts</th>
              <th className={THR + GL} title="Folio payments">Folio Txns</th>
              <th className={THR} title="Folio cash">Cash</th>
              <th className={THR} title="Folio card">Card</th>
              <th className={THR} title="Folio bank transfer">Bank</th>
              <th className={THR} title="Folio cheque">Cheque</th>
              <th className={THR} title="Folio city ledger">City Lgr</th>
              <th className={THR} title="Folio other methods">Other</th>
              <th className={THR + GL} title="POS payments">POS Txns</th>
              <th className={THR} title="POS cash">Cash</th>
              <th className={THR} title="POS card">Card</th>
              <th className={THR} title="POS wallet / bank">Wallet/Bank</th>
              <th className={THR} title="POS credit">Credit</th>
              <th className={THR} title="POS room charge">Room Chg</th>
              <th className={THR + GL}>Total Collected</th>
              <th className={THR}>Refunds</th>
              <th className={THR}>Variance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.cashier} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.cashier}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.shifts}</td>
                <td className={TDR + GL}>{r.folioPayments}</td>
                <td className={TDR}>{money(r.folioCash)}</td>
                <td className={TDR}>{money(r.folioCard)}</td>
                <td className={TDR}>{money(r.folioBankTransfer)}</td>
                <td className={TDR}>{money(r.folioCheque)}</td>
                <td className={TDR}>{money(r.folioCityLedger)}</td>
                <td className={TDR + ' text-muted-foreground'}>{money(r.folioOther)}</td>
                <td className={TDR + GL}>{r.posPayments}</td>
                <td className={TDR}>{money(r.posCash)}</td>
                <td className={TDR}>{money(r.posCard)}</td>
                <td className={TDR}>{money(r.posWalletBank)}</td>
                <td className={TDR}>{money(r.posCredit)}</td>
                <td className={TDR}>{money(r.posRoomCharge)}</td>
                <td className={TDR + GL + ' font-semibold text-emerald-600'}>{naFmt(r.totalCollected)}</td>
                <td className={TDR + (r.totalRefunds > 0 ? ' text-rose-600' : ' text-muted-foreground')}>
                  {r.totalRefunds > 0 ? naFmt(r.totalRefunds) : '—'}
                </td>
                <td className={TDR + (r.variance < 0 ? ' font-semibold text-rose-600' : r.variance > 0 ? ' text-amber-600' : ' text-muted-foreground')}>
                  {r.variance === 0 ? '—' : naFmt(r.variance)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={18} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'}>{rows.length} cashier(s)</td>
                <td className={TF}>{sum((r) => r.shifts)}</td>
                <td className={TF + GL}>{totals.folioPayments}</td>
                <td className={TF}>{naFmt(totals.folioCash)}</td>
                <td className={TF}>{naFmt(totals.folioCard)}</td>
                <td className={TF}>{naFmt(totals.folioBankTransfer)}</td>
                <td className={TF}>{naFmt(totals.folioCheque)}</td>
                <td className={TF}>{naFmt(totals.folioCityLedger)}</td>
                <td className={TF}>{naFmt(totals.folioOther)}</td>
                <td className={TF + GL}>{totals.posPayments}</td>
                <td className={TF}>{naFmt(totals.posCash)}</td>
                <td className={TF}>{naFmt(totals.posCard)}</td>
                <td className={TF}>{naFmt(totals.posWalletBank)}</td>
                <td className={TF}>{naFmt(totals.posCredit)}</td>
                <td className={TF}>{naFmt(totals.posRoomCharge)}</td>
                <td className={TF + GL + ' text-emerald-600'}>{naFmt(totals.totalCollected)}</td>
                <td className={TF + ' text-rose-600'}>{naFmt(totals.totalRefunds)}</td>
                <td className={TF}>{naFmt(totals.variance)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }
  }
}

// ─── Audit-run trail (manager report) ─────────────────────────────

/** WHO closed each business date and WHEN — the night-audit run trail. */
function AuditRunsCard({ runs }: { runs: NAAuditRun[] }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-1.5 text-sm">
          <History className="size-4 text-muted-foreground" /> Night-audit run trail
          <span className="ml-1 text-[11px] font-normal text-muted-foreground">
            who closed each business date and when
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {runs.length === 0 ? (
          <EmptyState
            size="sm"
            icon={History}
            title="No night-audit runs recorded"
            description="No audit close was logged for this range — run the Night Audit to build the trail."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-xs">
              <thead>
                <tr className="border-b">
                  <th className={TH}>Business Date</th>
                  <th className={TH}>BS Date</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Started By</th>
                  <th className={TH}>Started At</th>
                  <th className={TH}>Completed By</th>
                  <th className={TH}>Completed At</th>
                  <th className={THR}>Duration</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.businessDate} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                    <td className={TD + ' font-medium'}>{naFmtDate(r.businessDate)}</td>
                    <td className={TD + ' text-muted-foreground'}>{r.bsDate || '—'}</td>
                    <td className={TD}><AuditStatusBadge status={r.status} /></td>
                    <td className={TD + ' font-semibold'}>{r.startedBy ?? '—'}</td>
                    <td className={TD + ' text-muted-foreground tabular-nums'}>{r.startedAt ? naFmtDateTime(r.startedAt) : '—'}</td>
                    <td className={TD + ' font-semibold'}>{r.completedBy ?? '—'}</td>
                    <td className={TD + ' text-muted-foreground tabular-nums'}>{r.completedAt ? naFmtDateTime(r.completedAt) : '—'}</td>
                    <td className={TDR + ' text-muted-foreground'}>{fmtDuration(r.startedAt, r.completedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Shared bits ──────────────────────────────────────────────────

function AuditStatusBadge({ status }: { status: string }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
      NA_AUDIT_STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {NA_AUDIT_STATUS_LABEL[status] ?? status}
    </span>
  )
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <EmptyState
          size="sm"
          icon={Receipt}
          title="No records for this range"
          description="Try a wider date range or a different report type."
        />
      </td>
    </tr>
  )
}

// ─── CSV export (all four types) ──────────────────────────────────

function reportCsv(type: NAReportType, data: NAReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'manager': {
      const rows = data.rows as NAManagerRow[]
      return [
        ['Date', 'BS Date', 'Rooms', 'Occupied', 'Occupancy %', 'ADR', 'RevPAR', 'Room Revenue', 'F&B Revenue', 'Other Revenue', 'Total Revenue', 'Tax', 'Arrivals', 'Departures', 'No-Shows', 'Cancellations', 'Stayovers', 'Payments Collected', 'Audit Status', 'Audit By'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.totalRooms, r.occupiedRooms, r.occupancyPct, r.adr, r.revpar,
          r.roomRevenue, r.fAndBRevenue, r.otherRevenue, r.totalRevenue, r.tax,
          r.arrivals, r.departures, r.noShows, r.cancellations, r.stayovers, r.paymentsCollected,
          NA_AUDIT_STATUS_LABEL[r.auditStatus] ?? r.auditStatus, r.auditBy,
        ]),
      ]
    }
    case 'forecast': {
      const rows = data.rows as NAForecastRow[]
      return [
        ['Date', 'BS Date', 'Rooms On Books', 'Room Nights', 'Expected Room Revenue', 'Expected Pax', 'Arrivals Expected', 'Departures Expected', 'Occupancy %'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.roomsOnBooks, r.roomNights, r.expectedRoomRevenue,
          r.expectedPax, r.arrivalsExpected, r.departuresExpected, r.occupancyPct,
        ]),
      ]
    }
    case 'sales-recap': {
      const rows = data.rows as NASalesRecapRow[]
      return [
        ['Revenue Center', 'Category', 'Transactions', 'Gross', 'Discount', 'Tax', 'Net', 'Share %'],
        ...rows.map((r) => [
          r.center, r.category, r.transactions, r.gross, r.discount, r.tax, r.net, r.sharePct,
        ]),
      ]
    }
    case 'cashier': {
      const rows = data.rows as NACashierRow[]
      return [
        ['Cashier', 'Shifts', 'Folio Txns', 'Folio Cash', 'Folio Card', 'Folio Bank Transfer', 'Folio Cheque', 'Folio City Ledger', 'Folio Other', 'POS Txns', 'POS Cash', 'POS Card', 'POS Wallet/Bank', 'POS Credit', 'POS Room Charge', 'Total Collected', 'Refunds', 'Variance'],
        ...rows.map((r) => [
          r.cashier, r.shifts, r.folioPayments, r.folioCash, r.folioCard, r.folioBankTransfer,
          r.folioCheque, r.folioCityLedger, r.folioOther, r.posPayments, r.posCash, r.posCard,
          r.posWalletBank, r.posCredit, r.posRoomCharge, r.totalCollected, r.totalRefunds, r.variance,
        ]),
      ]
    }
  }
}
