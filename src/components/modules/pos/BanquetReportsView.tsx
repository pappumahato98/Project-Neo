'use client'

/**
 * BanquetReportsView — the Events & Banquet report center.
 *
 * Full reporting suite mirroring the POS / Front Desk report centers
 * (user request: "same scenario, full type of reporting in banquet"):
 *   • Overview Dashboard — events trend, type / status mix, venue
 *     performance, deposits and top organizers (recharts)
 *   • Events Register — every event with organizer, venue, pax, revenue,
 *     deposits, handler (who took the booking) and BEO status
 *   • BEO Line Items — every service line on the stored BEO sheets
 *   • Venue / Type / Status break-downs
 *   • POS Banquet Sales — kitchen tickets raised from BEO sheets
 *   • Deposit Ledger — collected vs pending per event
 *   • Handler Performance — bookings per sales handler
 *   • Activity Log — the audit trail: every banquet action with WHO did
 *     it and WHEN (user + AD/BS date-time), filterable by user and action
 *
 * Event-scoped reports slice by STATUS and EVENT TYPE on top of the date
 * range; the Activity Log swaps those for USER and ACTION filters. All
 * tabular reports come from GET /api/banquet/reports?type=… and export
 * to CSV and Excel (the overview exports its full analytics payload).
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Wallet, TrendingUp, CalendarDays, Download, BarChart3, Users, Store, Search,
  FileSpreadsheet, Activity, History, Percent, Receipt, CalendarClock,
  ClipboardList, UserCog, Banknote, Building2, PartyPopper,
} from 'lucide-react'
import {
  Area, Bar as RBar, BarChart, CartesianGrid, Cell, ComposedChart, Legend,
  Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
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
  useBanquetReportData, bqFmt, bqFmtDate, bqFmtDateTime, bqDownloadCsv,
  bqActionMeta, BQ_REPORT_TYPES, BQ_EVENT_TYPE_LABEL, BQ_STATUS_LABEL,
  BQ_STATUS_TONE, BQ_POS_STATUS_LABEL,
  type BQReportType, type BQReportResponse, type BQOverviewTotals,
  type BQEventRow, type BQBeoItemRow, type BQVenueRow, type BQTypeRow,
  type BQStatusRow, type BQPosSaleRow, type BQDepositRow, type BQHandlerRow,
  type BQActivityLogRow,
} from './banquet-report-data'
import { usePropertyStore } from '@/lib/store'

/** event-scoped report types — they carry the status / event-type filters */
const EVENT_SCOPED: Set<string> = new Set([
  'events', 'beo-items', 'venue-wise', 'type-wise', 'status-wise', 'deposits', 'handler-wise', 'pos-sales',
])

const BQ_HEX = '#8b5cf6' // banquet accent (violet)
const CHART_COLORS = ['#8b5cf6', '#f97316', '#14b8a6', '#f59e0b', '#06b6d4', '#f43f5e', '#10b981', '#94a3b8']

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

export function BanquetReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<BQReportType>('overview')
  // banquets book ahead — default window is the coming + current month
  const [from, setFrom] = React.useState(isoStr(daysAgo(29)))
  const [to, setTo] = React.useState(isoStr(new Date(Date.now() + 30 * 86400000)))
  // event-scope detail filters
  const [status, setStatus] = React.useState('all')
  const [eventType, setEventType] = React.useState('all')
  // activity-log audit filters
  const [activityUser, setActivityUser] = React.useState('all')
  const [activityAction, setActivityAction] = React.useState('all')

  const reportQ = useBanquetReportData(pid, {
    type: typeId, from, to, status, eventType, user: activityUser, action: activityAction,
  })

  const activeType = BQ_REPORT_TYPES.find((t) => t.id === typeId)
  const showEventFilters = EVENT_SCOPED.has(typeId) && typeId !== 'status-wise' && typeId !== 'type-wise'

  const userOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.users ?? []
    return activityUser !== 'all' && !list.includes(activityUser) ? [...list, activityUser] : list
  }, [reportQ.data?.meta.users, activityUser])
  const actionOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.actions ?? []
    return activityAction !== 'all' && !list.includes(activityAction) ? [...list, activityAction] : list
  }, [reportQ.data?.meta.actions, activityAction])

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data)
    bqDownloadCsv(`banquet-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `banquet-report-${typeId}-${from}-to-${to}`
    try {
      if (typeId === 'overview') {
        const t = reportQ.data.totals as unknown as BQOverviewTotals
        const rows: (string | number | null)[][] = []
        const section = (title: string, header: string[], data: (string | number | null)[][]) => {
          rows.push([title], header, ...data, [])
        }
        section('KPIs', ['Metric', 'Value'], [
          ['Events', t.kpis.events], ['Expected pax', t.kpis.pax], ['Actual pax', t.kpis.actualPax],
          ['Contracted revenue', t.kpis.contractedRevenue], ['Deposits paid', t.kpis.depositsPaid],
          ['Deposits pending', t.kpis.depositsPending], ['POS banquet sales', t.kpis.posSales],
          ['Cancelled', t.kpis.cancelled], ['Conversion %', t.kpis.conversionPct],
        ])
        section('Trend', ['Date', 'BS date', 'Events', 'Revenue', 'Pax'],
          t.trend.map((r) => [r.date, r.bsDate, r.events, r.revenue, r.pax]))
        section('Event types', ['Type', 'Events', 'Revenue'],
          t.byType.map((r) => [BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType, r.events, r.revenue]))
        section('Status funnel', ['Status', 'Events'],
          t.byStatus.map((r) => [BQ_STATUS_LABEL[r.status] ?? r.status, r.count]))
        section('Venues', ['Venue', 'Events', 'Revenue'],
          t.byVenue.map((r) => [r.venue, r.events, r.revenue]))
        section('Top organizers', ['Organizer', 'Events', 'Revenue'],
          t.topOrganizers.map((r) => [r.name, r.events, r.revenue]))
        await exportToExcel(['Section', 'Detail'], rows, filename, {
          sheetName: 'Overview',
          title: `Banquet Overview — ${from} → ${to}`,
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
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
      {/* ── control bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[210px]">
          <Select value={typeId} onValueChange={(v) => setTypeId(v as BQReportType)}>
            <SelectTrigger className="h-8 text-xs">
              <BarChart3 className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BQ_REPORT_TYPES.map((t) => (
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

        {/* event-scope detail filters: status + event type */}
        {showEventFilters && (
          <>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {Object.entries(BQ_STATUS_LABEL).map(([v, label]) => (
                  <SelectItem key={v} value={v}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={eventType} onValueChange={setEventType}>
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <PartyPopper className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Event type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {Object.entries(BQ_EVENT_TYPE_LABEL).map(([v, label]) => (
                  <SelectItem key={v} value={v}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {/* activity-log audit axes: user + action */}
        {typeId === 'activity-log' && (
          <>
            <Select value={activityUser} onValueChange={setActivityUser}>
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <History className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="User" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All users</SelectItem>
                {userOptions.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
              </SelectContent>
            </Select>

            <Select value={activityAction} onValueChange={setActivityAction}>
              <SelectTrigger className="h-8 w-[180px] text-xs">
                <Activity className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {actionOptions.map((a) => (
                  <SelectItem key={a} value={a}>{bqActionMeta(a).label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {/* quick range chips — the overview panel carries its own */}
        {typeId !== 'overview' && (
          <div className="flex gap-1.5">
            {([['30d ±', -29, 30], ['This month', 0, 0], ['90d ±', -60, 30]] as const).map(([label, back, fwd]) => {
              const f = isoStr(daysAgo(Math.abs(back)))
              const t = isoStr(new Date(Date.now() + fwd * 86400000))
              return (
                <button
                  key={label}
                  onClick={() => { setFrom(f); setTo(t) }}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    from === f && to === t ? 'border-violet-400 bg-violet-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}

        <div className="flex gap-1.5 lg:ml-auto">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={exportCsv}
            disabled={typeId === 'overview' || !reportQ.data || reportQ.data.rows.length === 0}
          >
            <Download className="size-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void exportExcel()}
            disabled={!reportQ.data || (typeId !== 'overview' && reportQ.data.rows.length === 0)}
          >
            <FileSpreadsheet className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      {/* ── content ── */}
      {typeId === 'overview' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <OverviewPanel
            data={reportQ.data}
            isLoading={reportQ.isLoading}
            isError={reportQ.isError}
            error={reportQ.error}
            onRetry={() => void reportQ.refetch()}
            from={from}
            to={to}
            onRange={(f, t) => { setFrom(f); setTo(t) }}
          />
        </div>
      ) : (
        <ReportTablePanel
          type={typeId}
          data={reportQ.data}
          isLoading={reportQ.isLoading}
          isError={reportQ.isError}
          error={reportQ.error}
          onRetry={() => void reportQ.refetch()}
        />
      )}
    </div>
  )
}

// ─── Overview dashboard (recharts) ────────────────────────────────

const TIP_STYLE = {
  fontSize: 11,
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const

function OverviewPanel({ data, isLoading, isError, error, onRetry, from, to, onRange }: {
  data: BQReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
  from: string
  to: string
  onRange: (from: string, to: string) => void
}) {
  if (isError) {
    return <ErrorState message={error instanceof Error ? error.message : undefined} onRetry={onRetry} retryLabel="Reload overview" />
  }

  const t = data?.type === 'overview' ? data.totals as unknown as BQOverviewTotals : undefined
  if (isLoading || !data || !t || !t.kpis || !Array.isArray(t.trend)) {
    return (
      <div className="space-y-3 pb-2">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[76px] rounded-2xl" />)}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
        <div className="grid gap-3 lg:grid-cols-2">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-56 rounded-2xl" />
        </div>
        <p className="text-center text-xs text-muted-foreground" role="status" aria-busy="true">
          Crunching the range…
        </p>
      </div>
    )
  }

  const k = t.kpis
  const trendChart = t.trend.map((r) => ({
    ...r,
    label: new Date(`${r.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
  }))
  const kFmt = (v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))

  return (
    <div className="space-y-3 pb-2">
      {/* range chips + meta */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5">
          {([['30d ±', -29, 30], ['This month', 0, 0], ['90d ±', -60, 30]] as const).map(([label, back, fwd]) => {
            const f = isoStr(daysAgo(Math.abs(back)))
            const tt = isoStr(new Date(Date.now() + fwd * 86400000))
            return (
              <button
                key={label}
                onClick={() => onRange(f, tt)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  from === f && to === tt ? 'border-violet-400 bg-violet-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
        <p className="ml-auto text-[11px] text-muted-foreground">
          {from} → {to} · {data.meta.bsFrom ?? ''} → {data.meta.bsTo ?? ''} BS · generated {bqFmtDateTime(data.meta.generatedAt)}
        </p>
      </div>

      {k.events === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No events in this range"
          description="Try a wider date range — banquets book ahead — or clear the status / type filters."
        />
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi icon={PartyPopper} label="Events" value={String(k.events)} accent="text-violet-600" sub={`${k.cancelled} cancelled`} />
            <Kpi icon={Users} label="Expected pax" value={String(k.pax)} accent="text-cyan-600" sub={`${k.actualPax} actual`} />
            <Kpi icon={Wallet} label="Contracted" value={bqFmt(k.contractedRevenue)} accent="text-orange-600" />
            <Kpi icon={Banknote} label="Deposits paid" value={bqFmt(k.depositsPaid)} accent="text-emerald-600" sub={`${bqFmt(k.depositsPending)} pending`} />
            <Kpi icon={Receipt} label="POS banquet sales" value={bqFmt(k.posSales)} accent="text-teal-600" />
            <Kpi icon={Percent} label="Conversion" value={`${k.conversionPct}%`} accent="text-amber-600" sub="tentative → confirmed+" />
            <Kpi icon={TrendingUp} label="Avg event value" value={bqFmt(k.events > 0 ? k.contractedRevenue / k.events : 0)} accent="text-fuchsia-600" />
            <Kpi icon={ClipboardList} label="Pax per event" value={String(k.events > 0 ? Math.round(k.pax / k.events) : 0)} accent="text-rose-600" />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* events + revenue trend */}
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <TrendingUp className="size-4 text-muted-foreground" /> Events &amp; revenue trend
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">events (bars) with contracted revenue (area)</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={trendChart} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                      <YAxis yAxisId="rev" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={52} tickFormatter={kFmt} />
                      <YAxis yAxisId="cnt" orientation="right" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                      <Tooltip
                        contentStyle={TIP_STYLE}
                        formatter={(value, name) => [name === 'Revenue' && typeof value === 'number' ? bqFmt(value) : String(value), name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="rev" type="monotone" dataKey="revenue" name="Revenue" stroke={BQ_HEX} fill={BQ_HEX} fillOpacity={0.12} strokeWidth={2} />
                      <RBar yAxisId="cnt" dataKey="events" name="Events" fill="#f97316" radius={[3, 3, 0, 0]} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* event-type donut */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <PartyPopper className="size-4 text-muted-foreground" /> Event-type mix
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">share of revenue</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={t.byType.map((r) => ({ name: BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType, value: r.revenue }))}
                        dataKey="value" nameKey="name" innerRadius="52%" outerRadius="78%" paddingAngle={2} strokeWidth={0}
                      >
                        {t.byType.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                      </Pie>
                      <Tooltip
                        contentStyle={TIP_STYLE}
                        formatter={(value, name) => [typeof value === 'number' ? bqFmt(value) : String(value), name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* status funnel */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <CalendarClock className="size-4 text-muted-foreground" /> Status funnel
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {t.byStatus.map((s) => (
                  <div key={s.status} className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5 text-xs">
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', BQ_STATUS_TONE[s.status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                      {BQ_STATUS_LABEL[s.status] ?? s.status}
                    </span>
                    <span className="font-semibold tabular-nums">{s.count}</span>
                  </div>
                ))}
                {t.byStatus.length === 0 && <Empty label="No events in this range" />}
              </CardContent>
            </Card>

            {/* venue performance */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Building2 className="size-4 text-muted-foreground" /> Revenue by venue
                </CardTitle>
              </CardHeader>
              <StatBars rows={t.byVenue.map((v) => ({
                label: v.venue,
                sub: `${v.events} event${v.events === 1 ? '' : 's'}`,
                amount: v.revenue,
              }))} />
            </Card>

            {/* top organizers */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Users className="size-4 text-muted-foreground" /> Top organizers
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">by revenue</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {t.topOrganizers.map((o, i) => (
                  <div key={o.name} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                    <span className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                      i === 0 ? 'bg-violet-500 text-white' : 'bg-muted text-muted-foreground',
                    )}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{o.name}</span>
                    <span className="text-muted-foreground">{o.events}×</span>
                    <span className="font-semibold">{bqFmt(o.revenue)}</span>
                  </div>
                ))}
                {t.topOrganizers.length === 0 && <Empty label="No organizers in this range" />}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

/** labeled horizontal bar list */
function StatBars({ rows, color = BQ_HEX }: {
  rows: { label: string; sub?: string; amount: number; color?: string }[]
  color?: string
}) {
  const max = Math.max(...rows.map((r) => r.amount), 1)
  const total = rows.reduce((s, r) => s + r.amount, 0) || 1
  return (
    <CardContent className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate font-medium">
              {r.label} {r.sub && <span className="text-muted-foreground">· {r.sub}</span>}
            </span>
            <span className="shrink-0 font-semibold">
              {bqFmt(r.amount)} <span className="font-normal text-muted-foreground">({Math.round((r.amount / total) * 100)}%)</span>
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full" style={{ width: `${(r.amount / max) * 100}%`, background: r.color ?? color }} />
          </div>
        </div>
      ))}
      {rows.length === 0 && <Empty label="No data in this range" />}
    </CardContent>
  )
}

// ─── Tabular reports ──────────────────────────────────────────────

function ReportTablePanel({ type, data, isLoading, isError, error, onRetry }: {
  type: BQReportType
  data: BQReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
}) {
  if (isError) {
    return <ErrorState message={error instanceof Error ? error.message : undefined} onRetry={onRetry} retryLabel="Reload report" />
  }

  if (isLoading || !data || data.type !== type) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <Skeleton className="h-10 w-2/3 rounded-xl" />
        <Skeleton className="min-h-0 flex-1 rounded-2xl" />
      </div>
    )
  }

  const shell = (table: React.ReactNode, header?: React.ReactNode) => (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {header}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="min-h-0 flex-1 overflow-auto">{table}</div>
      </div>
    </div>
  )

  const metaBar = (
    <p className="text-[11px] text-muted-foreground">
      {data.meta.from} → {data.meta.to} · generated {bqFmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    case 'events': {
      const rows = data.rows as BQEventRow[]
      const sum = (fn: (r: BQEventRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Event</th>
              <th className={TH}>Organizer</th>
              <th className={TH}>Phone</th>
              <th className={TH}>Type</th>
              <th className={TH}>Venue</th>
              <th className={TH}>Start</th>
              <th className={TH}>End</th>
              <th className={THR}>Pax (exp / act)</th>
              <th className={TH}>Status</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>Deposit Paid</th>
              <th className={THR}>Deposit Due</th>
              <th className={TH}>BEO</th>
              <th className={TH}>Handler</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' max-w-[180px] truncate font-medium'} title={r.name}>{r.name}</td>
                <td className={TD}>{r.organizerName}</td>
                <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.organizerPhone ?? '—'}</td>
                <td className={TD}>{BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType}</td>
                <td className={TD + ' text-muted-foreground'}>{r.venue ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>
                  <div>{bqFmtDate(r.startDate)}</div>
                  <div className="text-[10px] text-muted-foreground">{r.bsStart} BS</div>
                </td>
                <td className={TD + ' text-muted-foreground'}>{bqFmtDate(r.endDate)}</td>
                <td className={TDR}>{r.expectedPax}{r.actualPax != null ? ` / ${r.actualPax}` : ' / —'}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.totalRevenue)}</td>
                <td className={TDR + ' text-emerald-600'}>{r.depositPaid > 0 ? bqFmt(r.depositPaid) : '—'}</td>
                <td className={TDR + (r.depositDue > 0 ? ' text-rose-600' : ' text-muted-foreground')}>{r.depositDue > 0 ? bqFmt(r.depositDue) : '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.beoItems > 0 ? `${r.beoItems} items · ${r.beoStatus ?? 'draft'}` : '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.takenByName ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={14} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} event(s)</td>
                <td className={TF}>{sum((r) => r.expectedPax)}</td>
                <td className={TF}></td>
                <td className={TF}>{bqFmt(sum((r) => r.totalRevenue))}</td>
                <td className={TF + ' text-emerald-600'}>{bqFmt(sum((r) => r.depositPaid))}</td>
                <td className={TF + ' text-rose-600'}>{bqFmt(sum((r) => r.depositDue))}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'beo-items': {
      const rows = data.rows as BQBeoItemRow[]
      const sum = (fn: (r: BQBeoItemRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { byService: Record<string, { count: number; amount: number }> }
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {Object.entries(totals.byService ?? {}).sort((a, b) => b[1].amount - a[1].amount).map(([svc, v]) => (
              <span key={svc} className={chip}>
                <span className="font-bold text-foreground">{v.count}×</span>{' '}{svc} · {bqFmt(v.amount)}
              </span>
            ))}
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Order Date</th>
              <th className={TH}>Event</th>
              <th className={TH}>Organizer</th>
              <th className={TH}>Service</th>
              <th className={TH}>Description</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Unit Price</th>
              <th className={THR}>Total</th>
              <th className={TH}>BEO Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.eventId}-${i}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="text-muted-foreground">{r.orderDate}</div>
                  <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>
                </td>
                <td className={TD + ' max-w-[180px] truncate font-medium'} title={r.eventName}>{r.eventName}</td>
                <td className={TD + ' text-muted-foreground'}>{r.organizerName}</td>
                <td className={TD}>
                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                    {r.service}
                  </span>
                </td>
                <td className={TD + ' max-w-[240px] truncate text-muted-foreground'} title={r.description ?? undefined}>{r.description ?? '—'}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR}>{bqFmt(r.unitPrice)}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.total)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.beoStatus}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={5}>{rows.length} line item(s)</td>
                <td className={TF}>{sum((r) => r.quantity)}</td>
                <td className={TF}></td>
                <td className={TF}>{bqFmt(sum((r) => r.total))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    case 'venue-wise': {
      const rows = data.rows as BQVenueRow[]
      const sum = (fn: (r: BQVenueRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Venue</th>
              <th className={THR}>Events</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>Deposits Paid</th>
              <th className={THR}>Avg Event Value</th>
              <th className={THR}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.venue} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.venue}</td>
                <td className={TDR}>{r.events}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.revenue)}</td>
                <td className={TDR + ' text-emerald-600'}>{r.depositsPaid > 0 ? bqFmt(r.depositsPaid) : '—'}</td>
                <td className={TDR}>{bqFmt(r.avgEventValue)}</td>
                <td className={TDR}>
                  <div className="flex items-center justify-end gap-1.5">
                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.min(100, (r.revenue / Math.max(...rows.map((x) => x.revenue), 1)) * 100)}%` }} />
                    </div>
                    {rows.length > 0 && sum((x) => x.revenue) > 0 ? Math.round((r.revenue / sum((x) => x.revenue)) * 100) : 0}%
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} venue(s)</td>
                <td className={TF}>{sum((r) => r.events)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue))}</td>
                <td className={TF + ' text-emerald-600'}>{bqFmt(sum((r) => r.depositsPaid))}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue) / Math.max(1, sum((r) => r.events)))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'type-wise': {
      const rows = data.rows as BQTypeRow[]
      const sum = (fn: (r: BQTypeRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Event Type</th>
              <th className={THR}>Events</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Avg Pax</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.eventType} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType}</td>
                <td className={TDR}>{r.events}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR}>{r.avgPax}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.revenue)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.sharePct}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={6} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} type(s)</td>
                <td className={TF}>{sum((r) => r.events)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{Math.round(sum((r) => r.pax) / Math.max(1, sum((r) => r.events)))}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'status-wise': {
      const rows = data.rows as BQStatusRow[]
      const sum = (fn: (r: BQStatusRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Status</th>
              <th className={THR}>Events</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>% of Events</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.status} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR}>{r.events}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.revenue)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.conversionPct}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={5} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} status bucket(s)</td>
                <td className={TF}>{sum((r) => r.events)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'pos-sales': {
      const rows = data.rows as BQPosSaleRow[]
      const sum = (fn: (r: BQPosSaleRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>Bill No</th>
              <th className={TH}>Event</th>
              <th className={TH}>Status</th>
              <th className={TH}>Payment</th>
              <th className={THR}>Total</th>
              <th className={THR}>VAT</th>
              <th className={TH}>Settled By</th>
              <th className={TH}>Server</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="font-medium tabular-nums">{bqFmtDateTime(r.createdAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TD + ' max-w-[200px] truncate'} title={r.eventName ?? undefined}>{r.eventName ?? '—'}</td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.status === 'closed' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : r.status === 'voided' || r.status === 'cancelled' ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300')}>
                    {BQ_POS_STATUS_LABEL[r.status] ?? r.status}
                  </span>
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.paymentStatus}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.totalAmount)}</td>
                <td className={TDR}>{bqFmt(r.taxAmount)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.settledBy ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.serverName ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={5}>{rows.length} ticket(s)</td>
                <td className={TF}>{bqFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF}>{bqFmt(sum((r) => r.taxAmount))}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'deposits': {
      const rows = data.rows as BQDepositRow[]
      const sum = (fn: (r: BQDepositRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { depositAmount: number; depositPaid: number; depositDue: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Event</th>
              <th className={TH}>Organizer</th>
              <th className={TH}>Event Date</th>
              <th className={TH}>Status</th>
              <th className={THR}>Contract Value</th>
              <th className={THR}>Deposit Req.</th>
              <th className={THR}>Collected</th>
              <th className={THR}>Pending</th>
              <th className={THR}>Collection %</th>
              <th className={THR}>Balance After Deposit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' max-w-[180px] truncate font-medium'} title={r.name}>{r.name}</td>
                <td className={TD + ' text-muted-foreground'}>{r.organizerName}</td>
                <td className={TD}>
                  <div className="text-muted-foreground">{bqFmtDate(r.startDate)}</div>
                  <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>
                </td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR}>{bqFmt(r.totalRevenue)}</td>
                <td className={TDR}>{bqFmt(r.depositAmount)}</td>
                <td className={TDR + ' text-emerald-600'}>{bqFmt(r.depositPaid)}</td>
                <td className={TDR + (r.depositDue > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>{bqFmt(r.depositDue)}</td>
                <td className={TDR}>
                  <span className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.collectionPct >= 100 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : r.collectionPct >= 50 ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
                  )}>
                    {r.collectionPct}%
                  </span>
                </td>
                <td className={TDR + (r.balanceAfterDeposit > 0 ? ' text-rose-600' : ' text-muted-foreground')}>{bqFmt(r.balanceAfterDeposit)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={10} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={4}>{rows.length} event(s)</td>
                <td className={TF}>{bqFmt(sum((r) => r.totalRevenue))}</td>
                <td className={TF}>{bqFmt(totals.depositAmount)}</td>
                <td className={TF + ' text-emerald-600'}>{bqFmt(totals.depositPaid)}</td>
                <td className={TF + ' text-rose-600'}>{bqFmt(totals.depositDue)}</td>
                <td className={TF}>{totals.depositAmount > 0 ? Math.round((totals.depositPaid / totals.depositAmount) * 100) : 0}%</td>
                <td className={TF + ' text-rose-600'}>{bqFmt(sum((r) => r.balanceAfterDeposit))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'handler-wise': {
      const rows = data.rows as BQHandlerRow[]
      const sum = (fn: (r: BQHandlerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Handler</th>
              <th className={THR}>Events</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>Deposits Collected</th>
              <th className={THR}>Avg Event Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.handler} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                      {r.handler.slice(0, 1)}
                    </span>
                    {r.handler}
                  </span>
                </td>
                <td className={TDR}>{r.events}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR + ' font-semibold'}>{bqFmt(r.revenue)}</td>
                <td className={TDR + ' text-emerald-600'}>{bqFmt(r.depositsPaid)}</td>
                <td className={TDR}>{bqFmt(r.avgEventValue)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={6} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} handler(s)</td>
                <td className={TF}>{sum((r) => r.events)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue))}</td>
                <td className={TF + ' text-emerald-600'}>{bqFmt(sum((r) => r.depositsPaid))}</td>
                <td className={TF}>{bqFmt(sum((r) => r.revenue) / Math.max(1, sum((r) => r.events)))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'activity-log': {
      const rows = data.rows as BQActivityLogRow[]
      const totals = data.totals as {
        total: number; users: number; firstAt: string | null; lastAt: string | null
        byAction: Record<string, number>
      }
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const topActions = Object.entries(totals.byAction ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-violet-300 bg-violet-500/10 px-2.5 py-1 text-[11px] font-bold text-violet-600">
              {totals.total} action{totals.total === 1 ? '' : 's'}
            </span>
            <span className={chip}>{totals.users} user{totals.users === 1 ? '' : 's'}</span>
            {topActions.map(([a, n]) => (
              <span key={a} className={chip}>
                <span className="font-bold text-foreground">{n}</span>{' '}{bqActionMeta(a).label}
              </span>
            ))}
            {totals.firstAt && (
              <span className="ml-auto hidden text-[11px] text-muted-foreground sm:block">
                {bqFmtDateTime(totals.firstAt)} → {bqFmtDateTime(totals.lastAt)}
              </span>
            )}
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>User</th>
              <th className={TH}>Action</th>
              <th className={TH}>Details</th>
              <th className={TH}>Module</th>
              <th className={TH}>IP</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const meta = bqActionMeta(r.action)
              return (
                <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                  <td className={TD}>
                    <div className="font-medium tabular-nums">{bqFmtDateTime(r.createdAt)}</div>
                    {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                  </td>
                  <td className={TD}>
                    {r.userName ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                          {r.userName.slice(0, 1)}
                        </span>
                        {r.userName}
                      </span>
                    ) : '—'}
                  </td>
                  <td className={TD}>
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', meta.tone)}>
                      {meta.label}
                    </span>
                  </td>
                  <td className={TD + ' max-w-[340px]'}>
                    <span className="block truncate text-muted-foreground" title={r.details ?? undefined}>
                      {r.details ?? '—'}
                    </span>
                  </td>
                  <td className={TD + ' text-muted-foreground'}>{r.module ?? '—'}</td>
                  <td className={TD + ' font-mono text-[10px] text-muted-foreground'}>{r.ipAddress ?? '—'}</td>
                </tr>
              )
            })}
            {rows.length === 0 && <EmptyRow colSpan={6} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={6}>{rows.length} logged action{rows.length === 1 ? '' : 's'}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    default:
      return shell(
        <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
          <Search className="size-7 opacity-40" />
          <p className="text-xs">No records for this range</p>
        </div>,
      )
  }
}

// ─── CSV builders ─────────────────────────────────────────────────

function reportCsv(type: BQReportType, data: BQReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'events': {
      const rows = data.rows as BQEventRow[]
      return [
        ['Event', 'Organizer', 'Phone', 'Type', 'Venue', 'Start', 'Start (BS)', 'End', 'Expected Pax', 'Actual Pax', 'Status', 'Revenue', 'Deposit Paid', 'Deposit Due', 'BEO Items', 'BEO Status', 'Handler'],
        ...rows.map((r) => [
          r.name, r.organizerName, r.organizerPhone, BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType,
          r.venue, bqFmtDate(r.startDate), r.bsStart, bqFmtDate(r.endDate), r.expectedPax, r.actualPax,
          BQ_STATUS_LABEL[r.status] ?? r.status, r.totalRevenue, r.depositPaid, r.depositDue,
          r.beoItems, r.beoStatus, r.takenByName,
        ]),
      ]
    }
    case 'beo-items': {
      const rows = data.rows as BQBeoItemRow[]
      return [
        ['Order Date', 'Date (BS)', 'Event', 'Organizer', 'Service', 'Description', 'Qty', 'Unit Price', 'Total', 'BEO Status'],
        ...rows.map((r) => [
          r.orderDate, r.bsDate, r.eventName, r.organizerName, r.service, r.description,
          r.quantity, r.unitPrice, r.total, r.beoStatus,
        ]),
      ]
    }
    case 'venue-wise': {
      const rows = data.rows as BQVenueRow[]
      return [
        ['Venue', 'Events', 'Pax', 'Revenue', 'Deposits Paid', 'Avg Event Value'],
        ...rows.map((r) => [r.venue, r.events, r.pax, r.revenue, r.depositsPaid, r.avgEventValue]),
      ]
    }
    case 'type-wise': {
      const rows = data.rows as BQTypeRow[]
      return [
        ['Event Type', 'Events', 'Pax', 'Avg Pax', 'Revenue', 'Share %'],
        ...rows.map((r) => [BQ_EVENT_TYPE_LABEL[r.eventType] ?? r.eventType, r.events, r.pax, r.avgPax, r.revenue, r.sharePct]),
      ]
    }
    case 'status-wise': {
      const rows = data.rows as BQStatusRow[]
      return [
        ['Status', 'Events', 'Pax', 'Revenue', '% of Events'],
        ...rows.map((r) => [BQ_STATUS_LABEL[r.status] ?? r.status, r.events, r.pax, r.revenue, r.conversionPct]),
      ]
    }
    case 'pos-sales': {
      const rows = data.rows as BQPosSaleRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Bill No', 'Event', 'Status', 'Payment', 'Total', 'VAT', 'Settled By', 'Server'],
        ...rows.map((r) => [
          bqFmtDateTime(r.createdAt), r.bsDate, r.billNo, r.eventName,
          BQ_POS_STATUS_LABEL[r.status] ?? r.status, r.paymentStatus, r.totalAmount, r.taxAmount,
          r.settledBy, r.serverName,
        ]),
      ]
    }
    case 'deposits': {
      const rows = data.rows as BQDepositRow[]
      return [
        ['Event', 'Organizer', 'Event Date', 'Date (BS)', 'Status', 'Contract Value', 'Deposit Req.', 'Collected', 'Pending', 'Collection %', 'Balance After Deposit'],
        ...rows.map((r) => [
          r.name, r.organizerName, bqFmtDate(r.startDate), r.bsDate,
          BQ_STATUS_LABEL[r.status] ?? r.status, r.totalRevenue, r.depositAmount, r.depositPaid,
          r.depositDue, r.collectionPct, r.balanceAfterDeposit,
        ]),
      ]
    }
    case 'handler-wise': {
      const rows = data.rows as BQHandlerRow[]
      return [
        ['Handler', 'Events', 'Pax', 'Revenue', 'Deposits Collected', 'Avg Event Value'],
        ...rows.map((r) => [r.handler, r.events, r.pax, r.revenue, r.depositsPaid, r.avgEventValue]),
      ]
    }
    case 'activity-log': {
      const rows = data.rows as BQActivityLogRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'User', 'Action', 'Details', 'Module', 'IP'],
        ...rows.map((r) => [bqFmtDateTime(r.createdAt), r.bsDate, r.userName, r.action, r.details, r.module, r.ipAddress]),
      ]
    }
    default:
      return [['No export for this report type']]
  }
}

// ─── small pieces ─────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
      BQ_STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {BQ_STATUS_LABEL[status] ?? status}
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
          description="Try a wider date range or different status / type filters."
        />
      </td>
    </tr>
  )
}

function Kpi({ icon: Icon, label, value, accent, sub }: { icon: React.ElementType; label: string; value: string; accent: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', accent)} /> {label}
      </div>
      <p className="mt-1 text-lg font-bold">{value}</p>
      {sub && <p className="truncate text-[10px] text-muted-foreground">{sub}</p>}
    </div>
  )
}

function Empty({ label }: { label: string }) {
  return <EmptyState size="sm" title={label} />
}
