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
 *   • Day End Report — nightly close-out (relocated here from Front Desk —
 *     user request): movement, revenue by type, payments and the ledger
 *     brought / carry forward chained day-to-day (BS dates)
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
  UserCog,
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
  type NAAuditRun, type NADayEndRow, type NADayEndTotals,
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
    // DAY END — nightly close-out with the running ledger balance
    // (relocated here from the Front Desk report center — user request)
    // ══════════════════════════════════════════════════════════════
    case 'day-end': {
      const rows = data.rows as NADayEndRow[]
      const totals = data.totals as unknown as NADayEndTotals
      const sum = (fn: (r: NADayEndRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Arrivals</th>
              <th className={THR}>Departures</th>
              <th className={THR}>Occupied</th>
              <th className={THR}>Occ %</th>
              <th className={THR + ' text-violet-600 dark:text-violet-400'}>Room Rev</th>
              <th className={THR + ' text-orange-600 dark:text-orange-400'}>F&amp;B Rev</th>
              <th className={THR}>Other Rev</th>
              <th className={THR}>Payments</th>
              <th className={THR}>Txns</th>
              <th className={THR}>Brought Fwd</th>
              <th className={THR}>Carry Fwd</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{naFmtDay(r.date)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.bsDate || '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.arrivals > 0 ? r.arrivals : '—'}</td>
                <td className={TDR + ' text-orange-600'}>{r.departures > 0 ? r.departures : '—'}</td>
                <td className={TDR}>{r.occupied}</td>
                <td className={TDR}>
                  <span className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.occupancyPct >= 80 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : r.occupancyPct >= 50 ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
                  )}>
                    {r.occupancyPct}%
                  </span>
                </td>
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{money(r.roomRevenue)}</td>
                <td className={TDR + ' text-orange-600 dark:text-orange-400'}>{money(r.fAndBRevenue)}</td>
                <td className={TDR}>{money(r.otherRevenue)}</td>
                <td className={TDR + ' text-emerald-600'}>{money(r.paymentsTotal)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.paymentsCount > 0 ? r.paymentsCount : '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{naFmt(r.broughtForward)}</td>
                <td className={TDR + (r.carryForward > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {naFmt(r.carryForward)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={13} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF + ' text-left'} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.arrivals)}</td>
                <td className={TF + ' text-orange-600'}>{sum((r) => r.departures)}</td>
                <td className={TF}>{sum((r) => r.occupied)}</td>
                <td className={TF}></td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{naFmt(sum((r) => r.roomRevenue))}</td>
                <td className={TF + ' text-orange-600 dark:text-orange-400'}>{naFmt(sum((r) => r.fAndBRevenue))}</td>
                <td className={TF}>{naFmt(sum((r) => r.otherRevenue))}</td>
                <td className={TF + ' text-emerald-600'}>{naFmt(totals.paymentsTotal)}</td>
                <td className={TF}>{totals.paymentsCount}</td>
                <td className={TF}>ledger carry fwd</td>
                <td className={TF + ' text-rose-600'}>{naFmt(totals.carryForward ?? 0)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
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

// ─── CSV export (all report types) ────────────────────────────────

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
    case 'day-end': {
      const rows = data.rows as NADayEndRow[]
      return [
        ['Date', 'BS Date', 'Arrivals', 'Departures', 'Occupied', 'Occupancy %', 'Room Revenue', 'F&B Revenue', 'Other Revenue', 'Payments', 'Payment Txns', 'Brought Forward', 'Carry Forward'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.arrivals, r.departures, r.occupied, r.occupancyPct,
          r.roomRevenue, r.fAndBRevenue, r.otherRevenue, r.paymentsTotal, r.paymentsCount,
          r.broughtForward, r.carryForward,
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
