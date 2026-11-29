'use client'

/**
 * ReportsView — the Front Desk report center.
 *
 * Full reporting suite mirroring the POS report center (user request: "same
 * scenario, full type of reporting in FrontDesk"):
 *   • Overview Dashboard — occupancy trend, ADR / RevPAR, payment mix,
 *     source mix, room-type performance and the status funnel (recharts)
 *   • Arrivals / Departures / In-House lists with folio context
 *   • Occupancy + Revenue day books (BS dates, payment-type break-up)
 *   • Room-Type & Source performance with conversion
 *   • Guest Ledger outstanding, Payment Settlements (received by),
 *     Folio Postings (posted by — who charged what and when)
 *   • Cancellations & No-Shows, Room Moves (who moved it and when)
 *   • Activity Log — the audit trail: every front-desk action with WHO did
 *     it and WHEN (user + AD/BS date-time), filterable by user and action
 *
 * Reservation-scoped reports slice by SOURCE and STATUS on top of the date
 * range; the Activity Log swaps those for USER and ACTION filters. All
 * tabular reports come from GET /api/front-desk/reports?type=… and export
 * to CSV and Excel (the overview exports its full analytics payload).
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Wallet, TrendingUp, Receipt, BedDouble, CalendarDays, Download, BarChart3,
  Users, Store, Search, FileSpreadsheet, Activity, History, PlaneLanding,
  PlaneTakeoff, Percent, LogIn, LogOut, ArrowRightLeft, BookOpen, BadgePercent,
  DoorOpen, Building2, UserCog, Clock,
} from 'lucide-react'
import {
  Area, Bar as RBar, BarChart, CartesianGrid, Cell, ComposedChart, Legend,
  Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useFrontDeskReportData, fdFmt, fdFmtDate, fdFmtDateTime, fdDownloadCsv,
  FD_REPORT_TYPES, FD_REPORT_GROUPS, FD_SOURCE_LABEL, FD_STATUS_LABEL, FD_STATUS_TONE,
  FD_PAYMENT_METHOD_LABEL, FD_TXN_TYPE_LABEL, FD_MOVE_TYPE_LABEL,
  FD_CONCIERGE_CATEGORY_TONE, FD_CONCIERGE_STATUS_TONE,
  type FDReportType, type FDReportResponse, type FDOverviewTotals,
  type FDArrivalRow, type FDDepartureRow, type FDInHouseRow,
  type FDOccupancyRow, type FDRevenueRow, type FDRoomTypeRow,
  type FDSourceRow, type FDGuestLedgerRow, type FDPaymentRow,
  type FDFolioTxnRow, type FDCancellationRow, type FDRoomMoveRow,
  type FDActivityLogRow, type FDCashierRow, type FDDayEndRow,
  type FDFlashRoomTypeRow, type FDFlashTotals, type FDManagerRow,
  type FDMaterialRow, type FDRoomGuestLedgerRow, type FDReservationsRow,
  type FDDueBalanceRow, type FDDailyMovementRow, type FDConciergeRow,
} from './reports-data'
import { usePropertyStore } from '@/lib/store'

/** reservation-scoped report types — they carry the source/status filters */
const RESERVATION_SCOPED: Set<string> = new Set([
  'arrivals', 'departures', 'in-house', 'cancellations', 'room-type', 'source', 'reservations',
])

/** report types that carry the USER audit filter (exact name) */
const USER_SCOPED: Set<string> = new Set(['activity-log', 'cashier', 'concierge'])
/** report types that carry the ACTION / category filter */
const ACTION_SCOPED: Set<string> = new Set(['activity-log', 'concierge'])

const FD_HEX = '#14b8a6' // front-desk accent (teal)
const CHART_COLORS = ['#14b8a6', '#f97316', '#8b5cf6', '#f59e0b', '#06b6d4', '#f43f5e', '#10b981', '#94a3b8']

const PAYMENT_HEX: Record<string, string> = {
  cash: '#10b981', card: '#14b8a6', bank_transfer: '#06b6d4', cheque: '#8b5cf6',
  city_ledger: '#f59e0b', voucher: '#f97316', gift_card: '#f43f5e', foreign_currency: '#94a3b8',
}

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

export function ReportsView() {
  const pid = usePropertyStore((s) => s.activeProperty?.id)

  const [typeId, setTypeId] = React.useState<FDReportType>('overview')
  const [from, setFrom] = React.useState(isoStr(daysAgo(6)))
  const [to, setTo] = React.useState(todayStr())
  // reservation-scope detail filters (source / status)
  const [source, setSource] = React.useState('all')
  const [status, setStatus] = React.useState('all')
  // activity-log audit filters
  const [activityUser, setActivityUser] = React.useState('all')
  const [activityAction, setActivityAction] = React.useState('all')

  const reportQ = useFrontDeskReportData(pid, {
    type: typeId, from, to, source, status, user: activityUser, action: activityAction,
  })

  const activeType = FD_REPORT_TYPES.find((t) => t.id === typeId)
  const showReservationFilters = RESERVATION_SCOPED.has(typeId)

  // rosters — non-collapsing (the active selection stays visible even when
  // it falls out of the response scope)
  const sourceOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.sources ?? []
    return source !== 'all' && !list.includes(source) ? [...list, source] : list
  }, [reportQ.data?.meta.sources, source])
  const userOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.users ?? []
    return activityUser !== 'all' && !list.includes(activityUser) ? [...list, activityUser] : list
  }, [reportQ.data?.meta.users, activityUser])
  const actionOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.actions ?? []
    return activityAction !== 'all' && !list.includes(activityAction) ? [...list, actionOptionLabel(activityAction)] : list.map(actionOptionLabel)
  }, [reportQ.data?.meta.actions, activityAction])

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId, reportQ.data)
    fdDownloadCsv(`frontdesk-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `frontdesk-report-${typeId}-${from}-to-${to}`
    try {
      if (typeId === 'overview') {
        const t = reportQ.data.totals as unknown as FDOverviewTotals
        const rows: (string | number | null)[][] = []
        const section = (title: string, header: string[], data: (string | number | null)[][]) => {
          rows.push([title], header, ...data, [])
        }
        section('KPIs', ['Metric', 'Value'], [
          ['Total rooms', t.kpis.totalRooms], ['Days in range', t.kpis.days],
          ['Occupied room nights', t.kpis.occupiedRoomNights], ['Occupancy %', t.kpis.occupancyPct],
          ['ADR', t.kpis.adr], ['RevPAR', t.kpis.revpar],
          ['Room revenue', t.kpis.roomRevenue], ['Total revenue', t.kpis.totalRevenue],
          ['Payments collected', t.kpis.paymentsCollected], ['Outstanding', t.kpis.outstanding],
          ['Arrivals', t.kpis.arrivals], ['Departures', t.kpis.departures],
          ['In-house now', t.kpis.inHouseNow], ['New bookings', t.kpis.newBookings],
          ['Cancellations', t.kpis.cancellations], ['No-shows', t.kpis.noShows],
        ])
        section('Daily trend', ['Date', 'BS date', 'Occupancy %', 'Revenue', 'Arrivals', 'Departures'],
          t.trend.map((r) => [r.date, r.bsDate, r.occupancyPct, r.revenue, r.arrivals, r.departures]))
        section('Payment mix', ['Method', 'Transactions', 'Amount'],
          t.byPayment.map((r) => [FD_PAYMENT_METHOD_LABEL[r.method] ?? r.method, r.count, r.amount]))
        section('Source mix', ['Source', 'Reservations', 'Revenue'],
          t.bySource.map((r) => [FD_SOURCE_LABEL[r.source] ?? r.source, r.reservations, r.revenue]))
        section('Room types', ['Room type', 'Room nights', 'Revenue'],
          t.byRoomType.map((r) => [r.roomType, r.roomNights, r.revenue]))
        section('Status funnel', ['Status', 'Reservations'],
          t.byStatus.map((r) => [FD_STATUS_LABEL[r.status] ?? r.status, r.count]))
        await exportToExcel(['Section', 'Detail'], rows, filename, {
          sheetName: 'Overview',
          title: `Front Desk Overview — ${from} → ${to}`,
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
          <Select value={typeId} onValueChange={(v) => setTypeId(v as FDReportType)}>
            <SelectTrigger className="h-8 text-xs">
              <BarChart3 className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FD_REPORT_GROUPS.map((g) => (
                <SelectGroup key={g.group}>
                  <SelectLabel className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{g.group}</SelectLabel>
                  {g.types.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
                  ))}
                </SelectGroup>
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
            max={todayStr()}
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

        {/* reservation-scope detail filters: source + status */}
        {showReservationFilters && (
          <>
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <Store className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Source" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sources</SelectItem>
                {sourceOptions.map((s) => (
                  <SelectItem key={s} value={s}>{FD_SOURCE_LABEL[s] ?? s}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <BadgePercent className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {Object.entries(FD_STATUS_LABEL).map(([v, label]) => (
                  <SelectItem key={v} value={v}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {/* audit axes: user (+ action) — activity-log, cashier, concierge */}
        {USER_SCOPED.has(typeId) && (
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
        )}

        {ACTION_SCOPED.has(typeId) && (
          <Select value={activityAction} onValueChange={setActivityAction}>
            <SelectTrigger className="h-8 w-[170px] text-xs">
              <Activity className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue placeholder="Action" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All {typeId === 'concierge' ? 'categories' : 'actions'}</SelectItem>
              {actionOptions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
            </SelectContent>
          </Select>
        )}

        {/* quick range chips — the overview panel carries its own */}
        {typeId !== 'overview' && (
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
                    from === f && to === t ? 'border-teal-400 bg-teal-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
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

/** friendly label for auto-tracked action strings ("Check-in (POST)",
 *  "POST /api/rooms/…") — shown in dropdowns as-is (they're already
 *  human-readable), just guard nulls. */
function actionOptionLabel(a: string): string {
  return a || '—'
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
  data: FDReportResponse | undefined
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

  // keepPreviousData guard — wait for the payload that matches this panel
  const t = data?.type === 'overview' ? data.totals as unknown as FDOverviewTotals : undefined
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
          {([['Today', 0], ['7d', 6], ['14d', 13], ['30d', 29]] as const).map(([label, back]) => {
            const f = isoStr(daysAgo(back))
            const tt = todayStr()
            return (
              <button
                key={label}
                onClick={() => onRange(f, tt)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  from === f && to === tt ? 'border-teal-400 bg-teal-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
        <p className="ml-auto text-[11px] text-muted-foreground">
          {from} → {to} · {data.meta.bsFrom ?? ''} → {data.meta.bsTo ?? ''} BS · generated {fdFmtDateTime(data.meta.generatedAt)}
        </p>
      </div>

      {k.days === 0 || k.totalRooms === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No rooms or data in this range"
          description="Try a wider date range or clear the source / status filters."
        />
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi icon={Percent} label="Occupancy" value={`${k.occupancyPct}%`} accent="text-teal-600" sub={`${k.occupiedRoomNights} of ${k.totalRooms * k.days} RN`} />
            <Kpi icon={BedDouble} label="ADR" value={fdFmt(k.adr)} accent="text-orange-600" sub="avg daily rate" />
            <Kpi icon={TrendingUp} label="RevPAR" value={fdFmt(k.revpar)} accent="text-emerald-600" sub="per available room" />
            <Kpi icon={Wallet} label="Room revenue" value={fdFmt(k.roomRevenue)} accent="text-violet-600" sub={`total ${fdFmt(k.totalRevenue)}`} />
            <Kpi icon={Receipt} label="Collected" value={fdFmt(k.paymentsCollected)} accent="text-amber-600" />
            <Kpi icon={BookOpen} label="Outstanding" value={fdFmt(k.outstanding)} accent="text-rose-600" sub="open folios" />
            <Kpi icon={PlaneLanding} label="Arrivals" value={String(k.arrivals)} accent="text-cyan-600" sub={`${k.newBookings} new bookings`} />
            <Kpi icon={PlaneTakeoff} label="Departures" value={String(k.departures)} accent="text-fuchsia-600" sub={`${k.cancellations} cxl · ${k.noShows} no-show`} />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* occupancy + revenue trend */}
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <TrendingUp className="size-4 text-muted-foreground" /> Occupancy &amp; revenue trend
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">occupancy % (line) with total revenue (area)</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={trendChart} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                      <YAxis yAxisId="pct" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={40} tickFormatter={(v) => `${v}%`} domain={[0, 100]} />
                      <YAxis yAxisId="rev" orientation="right" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={52} tickFormatter={kFmt} />
                      <Tooltip
                        contentStyle={TIP_STYLE}
                        formatter={(value, name) => [name === 'Revenue' && typeof value === 'number' ? fdFmt(value) : `${value}${name === 'Occupancy' ? '%' : ''}`, name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="rev" type="monotone" dataKey="revenue" name="Revenue" stroke={FD_HEX} fill={FD_HEX} fillOpacity={0.12} strokeWidth={2} />
                      <Line yAxisId="pct" type="monotone" dataKey="occupancyPct" name="Occupancy" stroke="#f97316" strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* arrivals vs departures */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <ArrowRightLeft className="size-4 text-muted-foreground" /> Arrivals vs departures
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">per day</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trendChart} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                      <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                      <Tooltip contentStyle={TIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <RBar dataKey="arrivals" name="Arrivals" fill={FD_HEX} radius={[3, 3, 0, 0]} />
                      <RBar dataKey="departures" name="Departures" fill="#f97316" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* status funnel */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <DoorOpen className="size-4 text-muted-foreground" /> Reservation status funnel
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">stays starting in range</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {t.byStatus.map((s) => (
                  <div key={s.status} className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5 text-xs">
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', FD_STATUS_TONE[s.status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                      {FD_STATUS_LABEL[s.status] ?? s.status}
                    </span>
                    <span className="font-semibold tabular-nums">{s.count}</span>
                  </div>
                ))}
                {t.byStatus.length === 0 && <Empty label="No reservations in this range" />}
              </CardContent>
            </Card>

            {/* payment mix */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Wallet className="size-4 text-muted-foreground" /> Payment mix
                </CardTitle>
              </CardHeader>
              <StatBars
                rows={t.byPayment.map((p) => ({
                  label: FD_PAYMENT_METHOD_LABEL[p.method] ?? p.method,
                  sub: `${p.count} txn`,
                  amount: p.amount,
                  color: PAYMENT_HEX[p.method] ?? '#94a3b8',
                }))}
              />
            </Card>

            {/* source mix */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Store className="size-4 text-muted-foreground" /> Revenue by source
                </CardTitle>
              </CardHeader>
              <StatBars rows={t.bySource.map((s, i) => ({
                label: FD_SOURCE_LABEL[s.source] ?? s.source,
                sub: `${s.reservations} res`,
                amount: s.revenue,
                color: CHART_COLORS[i % CHART_COLORS.length],
              }))} />
            </Card>

            {/* room-type performance */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <BedDouble className="size-4 text-muted-foreground" /> Revenue by room type
                </CardTitle>
              </CardHeader>
              <StatBars rows={t.byRoomType.map((r) => ({
                label: r.roomType,
                sub: `${r.roomNights} RN`,
                amount: r.revenue,
              }))} />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

/** labeled horizontal bar list — payment mix / sources / room types */
function StatBars({ rows, color = FD_HEX }: {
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
              {fdFmt(r.amount)} <span className="font-normal text-muted-foreground">({Math.round((r.amount / total) * 100)}%)</span>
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
  type: FDReportType
  data: FDReportResponse | undefined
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
      {data.meta.from} → {data.meta.to} · generated {fdFmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    case 'arrivals': {
      const rows = data.rows as FDArrivalRow[]
      const sum = (fn: (r: FDArrivalRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Conf No</th>
              <th className={TH}>Guest</th>
              <th className={TH}>VIP</th>
              <th className={TH}>Room</th>
              <th className={TH}>Type</th>
              <th className={TH}>Arrival</th>
              <th className={TH}>Departure</th>
              <th className={THR}>Nights</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Rate</th>
              <th className={THR}>Total</th>
              <th className={THR}>Paid</th>
              <th className={TH}>Source</th>
              <th className={TH}>Status</th>
              <th className={TH}>Booked By</th>
              <th className={TH}>Booked At</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' text-muted-foreground'}>{r.vipLevel && r.vipLevel !== 'none' ? r.vipLevel.toUpperCase() : '—'}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.roomTypeName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkIn)}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkOut)}</td>
                <td className={TDR}>{r.nights}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR}>{fdFmt(r.roomRate)}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.totalAmount)}</td>
                <td className={TDR + (r.paidAmount > 0 ? ' text-emerald-600' : ' text-muted-foreground')}>{r.paidAmount > 0 ? fdFmt(r.paidAmount) : '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '—'}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TD + ' text-muted-foreground'}>{r.bookedBy ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDateTime(r.createdAt)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={16} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} arrival(s)</td>
                <td className={TF}>{sum((r) => r.nights)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.roomRate) / rows.length)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paidAmount))}</td>
                <td className={TF} colSpan={4}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'departures': {
      const rows = data.rows as FDDepartureRow[]
      const sum = (fn: (r: FDDepartureRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Conf No</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Room</th>
              <th className={TH}>Departure</th>
              <th className={THR}>Nights</th>
              <th className={THR}>Total</th>
              <th className={THR}>Paid</th>
              <th className={THR}>Folio Balance</th>
              <th className={TH}>Payment</th>
              <th className={TH}>Status</th>
              <th className={TH}>Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkOut)}</td>
                <td className={TDR}>{r.nights}</td>
                <td className={TDR}>{fdFmt(r.totalAmount)}</td>
                <td className={TDR + ' text-emerald-600'}>{fdFmt(r.paidAmount)}</td>
                <td className={TDR + (r.folioBalance > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {r.folioBalance > 0 ? fdFmt(r.folioBalance) : 'Settled'}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.paymentStatus}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TD + ' text-muted-foreground'}>{r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={4}>{rows.length} departure(s)</td>
                <td className={TF}>{sum((r) => r.nights)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paidAmount))}</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(sum((r) => r.folioBalance))}</td>
                <td className={TF} colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'in-house': {
      const rows = data.rows as FDInHouseRow[]
      const sum = (fn: (r: FDInHouseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Conf No</th>
              <th className={TH}>Guest</th>
              <th className={TH}>VIP</th>
              <th className={TH}>Room</th>
              <th className={TH}>Type</th>
              <th className={TH}>Check-In</th>
              <th className={TH}>Planned Out</th>
              <th className={THR}>Stayed</th>
              <th className={THR}>Remaining</th>
              <th className={THR}>Pax</th>
              <th className={THR}>Charges</th>
              <th className={THR}>Paid</th>
              <th className={THR}>Balance</th>
              <th className={TH}>Booked By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' text-muted-foreground'}>{r.vipLevel && r.vipLevel !== 'none' ? r.vipLevel.toUpperCase() : '—'}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.roomTypeName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkIn)}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkOut)}</td>
                <td className={TDR}>{r.nightsStayed}</td>
                <td className={TDR + (r.nightsRemaining === 0 ? ' text-amber-600' : '')}>{r.nightsRemaining === 0 ? 'out today' : r.nightsRemaining}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TDR}>{fdFmt(r.totalAmount)}</td>
                <td className={TDR + ' text-emerald-600'}>{fdFmt(r.paidAmount)}</td>
                <td className={TDR + (r.folioBalance > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {r.folioBalance > 0 ? fdFmt(r.folioBalance) : 'Settled'}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.bookedBy ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={14} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={9}>{rows.length} in-house guest(s)</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paidAmount))}</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(sum((r) => r.folioBalance))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'occupancy': {
      const rows = data.rows as FDOccupancyRow[]
      const sum = (fn: (r: FDOccupancyRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { avgOccupancyPct: number; totalRoomRevenue: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Rooms</th>
              <th className={THR}>Occupied</th>
              <th className={THR}>Occupancy %</th>
              <th className={THR}>Arrivals</th>
              <th className={THR}>Departures</th>
              <th className={THR}>Room Revenue</th>
              <th className={THR}>ADR</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TDR}>{r.totalRooms}</td>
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
                <td className={TDR + ' text-emerald-600'}>{r.arrivals > 0 ? `+${r.arrivals}` : '—'}</td>
                <td className={TDR + ' text-orange-600'}>{r.departures > 0 ? `−${r.departures}` : '—'}</td>
                <td className={TDR}>{fdFmt(r.roomRevenue)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.occupied > 0 ? fdFmt(r.roomRevenue / r.occupied) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF}>{rows[0]?.totalRooms ?? 0}</td>
                <td className={TF}>{sum((r) => r.occupied)}</td>
                <td className={TF}>{totals.avgOccupancyPct}% avg</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.arrivals)}</td>
                <td className={TF + ' text-orange-600'}>{sum((r) => r.departures)}</td>
                <td className={TF}>{fdFmt(totals.totalRoomRevenue)}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'revenue': {
      const rows = data.rows as FDRevenueRow[]
      const sum = (fn: (r: FDRevenueRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR + ' text-violet-600 dark:text-violet-400'}>Room</th>
              <th className={THR + ' text-orange-600 dark:text-orange-400'}>F&amp;B</th>
              <th className={THR}>Laundry</th>
              <th className={THR}>Spa</th>
              <th className={THR}>Phone</th>
              <th className={THR}>Minibar</th>
              <th className={THR}>Bus. Ctr</th>
              <th className={THR}>Misc</th>
              <th className={THR}>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{r.room > 0 ? fdFmt(r.room) : '—'}</td>
                <td className={TDR + ' text-orange-600 dark:text-orange-400'}>{r.f_and_b > 0 ? fdFmt(r.f_and_b) : '—'}</td>
                <td className={TDR}>{r.laundry > 0 ? fdFmt(r.laundry) : '—'}</td>
                <td className={TDR}>{r.spa > 0 ? fdFmt(r.spa) : '—'}</td>
                <td className={TDR}>{r.phone > 0 ? fdFmt(r.phone) : '—'}</td>
                <td className={TDR}>{r.minibar > 0 ? fdFmt(r.minibar) : '—'}</td>
                <td className={TDR}>{r.business_center > 0 ? fdFmt(r.business_center) : '—'}</td>
                <td className={TDR}>{r.miscellaneous > 0 ? fdFmt(r.miscellaneous) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.total)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{fdFmt(sum((r) => r.room))}</td>
                <td className={TF + ' text-orange-600 dark:text-orange-400'}>{fdFmt(sum((r) => r.f_and_b))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.laundry))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.spa))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.phone))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.minibar))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.business_center))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.miscellaneous))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.total))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'room-type': {
      const rows = data.rows as FDRoomTypeRow[]
      const sum = (fn: (r: FDRoomTypeRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Room Type</th>
              <th className={THR}>Rooms</th>
              <th className={THR}>Reservations</th>
              <th className={THR}>Room Nights</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>ADR</th>
              <th className={THR}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.roomType} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.roomType}</td>
                <td className={TDR}>{r.rooms}</td>
                <td className={TDR}>{r.reservations}</td>
                <td className={TDR}>{r.roomNights}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.revenue)}</td>
                <td className={TDR}>{fdFmt(r.adr)}</td>
                <td className={TDR}>
                  <div className="flex items-center justify-end gap-1.5">
                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-teal-500" style={{ width: `${r.sharePct}%` }} />
                    </div>
                    {r.sharePct}%
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} type(s)</td>
                <td className={TF}>{sum((r) => r.rooms)}</td>
                <td className={TF}>{sum((r) => r.reservations)}</td>
                <td className={TF}>{sum((r) => r.roomNights)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.revenue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.revenue) / Math.max(1, sum((r) => r.roomNights)))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'source': {
      const rows = data.rows as FDSourceRow[]
      const sum = (fn: (r: FDSourceRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Source</th>
              <th className={THR}>Reservations</th>
              <th className={THR}>Room Nights</th>
              <th className={THR}>Revenue</th>
              <th className={THR}>Avg Rate</th>
              <th className={THR}>Cancelled</th>
              <th className={THR}>No-Show</th>
              <th className={THR}>Cancel Rate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.source} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{FD_SOURCE_LABEL[r.source] ?? r.source}</td>
                <td className={TDR}>{r.reservations}</td>
                <td className={TDR}>{r.roomNights}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.revenue)}</td>
                <td className={TDR}>{fdFmt(r.avgRate)}</td>
                <td className={TDR + ' text-rose-600'}>{r.cancelled > 0 ? r.cancelled : '—'}</td>
                <td className={TDR + ' text-amber-600'}>{r.noShow > 0 ? r.noShow : '—'}</td>
                <td className={TDR + (r.cancelRate > 20 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>{r.cancelRate}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={8} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} source(s)</td>
                <td className={TF}>{sum((r) => r.reservations)}</td>
                <td className={TF}>{sum((r) => r.roomNights)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.revenue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.revenue) / Math.max(1, sum((r) => r.roomNights)))}</td>
                <td className={TF + ' text-rose-600'}>{sum((r) => r.cancelled)}</td>
                <td className={TF + ' text-amber-600'}>{sum((r) => r.noShow)}</td>
                <td className={TF}>
                  {Math.round((sum((r) => r.cancelled) / Math.max(1, sum((r) => r.reservations))) * 100)}%
                </td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'guest-ledger': {
      const rows = data.rows as FDGuestLedgerRow[]
      const sum = (fn: (r: FDGuestLedgerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { folios: number; outstanding: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Folio</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Type</th>
              <th className={TH}>Conf No</th>
              <th className={TH}>Room</th>
              <th className={TH}>Opened</th>
              <th className={TH}>Last Activity</th>
              <th className={TH}>Status</th>
              <th className={THR}>Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.folioNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' text-muted-foreground'}>{r.folioType}</td>
                <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.confirmationNo ?? '—'}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.openedAt)}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDateTime(r.lastTransactionAt)}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR + (r.balance > 0 ? ' font-semibold text-rose-600' : ' text-emerald-600')}>
                  {fdFmt(r.balance)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={8}>{totals.folios} open folio(s) · {rows.length} shown</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(totals.outstanding)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'payments': {
      const rows = data.rows as FDPaymentRow[]
      const sum = (fn: (r: FDPaymentRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { byMethod: Record<string, number> }
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-teal-300 bg-teal-500/10 px-2.5 py-1 text-[11px] font-bold text-teal-600">
              {fdFmt(totals.total ?? sum((r) => r.amount))} collected
            </span>
            {Object.entries(totals.byMethod ?? {}).map(([m, amt]) => (
              <span key={m} className={chip}>
                <span className="font-bold text-foreground">{fdFmt(amt)}</span>{' '}{FD_PAYMENT_METHOD_LABEL[m] ?? m}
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
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Conf No</th>
              <th className={TH}>Room</th>
              <th className={TH}>Method</th>
              <th className={TH}>Reference</th>
              <th className={TH}>Received By</th>
              <th className={TH}>Status</th>
              <th className={THR}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="font-medium tabular-nums">{fdFmtDateTime(r.createdAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.confirmationNo ?? '—'}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.method === 'cash' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : r.method === 'card' ? 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {FD_PAYMENT_METHOD_LABEL[r.method] ?? r.method}
                  </span>
                </td>
                <td className={TD + ' max-w-[200px] truncate text-muted-foreground'} title={r.reference ?? undefined}>
                  {r.reference ?? (r.cardType ? r.cardType : '—')}
                </td>
                <td className={TD}>
                  {r.receivedBy ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                        {r.receivedBy.slice(0, 1)}
                      </span>
                      {r.receivedBy}
                    </span>
                  ) : '—'}
                </td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.status === 'completed' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300')}>
                    {r.status}
                  </span>
                </td>
                <td className={TDR + ' font-semibold text-emerald-600'}>{fdFmt(r.amount)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={8}>{rows.length} payment(s)</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.amount))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    case 'folio-transactions': {
      const rows = data.rows as FDFolioTxnRow[]
      const sum = (fn: (r: FDFolioTxnRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Room</th>
              <th className={TH}>Type</th>
              <th className={TH}>Description</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Amount</th>
              <th className={THR}>Tax</th>
              <th className={THR}>Total</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Posted By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn('border-b border-border/60 last:border-0 hover:bg-muted/40', r.isVoided && 'opacity-50 line-through')}>
                <td className={TD}>
                  <div className="font-medium tabular-nums">{fdFmtDateTime(r.createdAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD}>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {FD_TXN_TYPE_LABEL[r.transactionType] ?? r.transactionType}
                  </span>
                </td>
                <td className={TD + ' max-w-[240px] truncate'} title={r.description}>{r.description}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR}>{fdFmt(r.amount)}</td>
                <td className={TDR}>{r.taxAmount > 0 ? fdFmt(r.taxAmount) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.totalAmount)}</td>
                <td className={TD + ' text-muted-foreground'}>{r.outlet ?? '—'}</td>
                <td className={TD}>
                  {r.postedBy ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                        {r.postedBy.slice(0, 1)}
                      </span>
                      {r.postedBy}
                    </span>
                  ) : '—'}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={5}>{rows.length} posting(s) · {rows.filter((r) => r.isVoided).length} voided</td>
                <td className={TF}>{sum((r) => r.quantity)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.amount))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.taxAmount))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'cancellations': {
      const rows = data.rows as FDCancellationRow[]
      const sum = (fn: (r: FDCancellationRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { cancelled: number; noShows: number; lostValue: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Conf No</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Room</th>
              <th className={TH}>Original Dates</th>
              <th className={THR}>Nights</th>
              <th className={TH}>Status</th>
              <th className={TH}>Source</th>
              <th className={TH}>Booked By</th>
              <th className={TH}>Updated At</th>
              <th className={THR}>Lost Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkIn)} → {fdFmtDate(r.checkOut)}</td>
                <td className={TDR}>{r.nights}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TD + ' text-muted-foreground'}>{r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.bookedBy ?? '—'}</td>
                <td className={TD}>
                  <div className="tabular-nums text-muted-foreground">{fdFmtDateTime(r.updatedAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TDR + ' font-semibold text-rose-600'}>{fdFmt(r.totalAmount)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={10} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={8}>
                  {totals.cancelled} cancelled · {totals.noShows} no-show · {rows.length} total
                </td>
                <td className={TF}></td>
                <td className={TF + ' text-rose-600'}>{fdFmt(sum((r) => r.totalAmount))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'room-moves': {
      const rows = data.rows as FDRoomMoveRow[]
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date &amp; Time</th>
              <th className={TH}>Conf No</th>
              <th className={TH}>Move Type</th>
              <th className={TH}>From Room</th>
              <th className={TH}>To Room</th>
              <th className={TH}>From Date</th>
              <th className={TH}>To Date</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Moved By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="font-medium tabular-nums">{fdFmtDateTime(r.createdAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo ?? '—'}</td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.moveType === 'room_change' ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                      : r.moveType === 'date_change' ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300')}>
                    {FD_MOVE_TYPE_LABEL[r.moveType] ?? r.moveType}
                  </span>
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.fromRoom ?? '—'}</td>
                <td className={TD + ' font-semibold'}>{r.toRoom ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.fromDate ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.toDate ?? '—'}</td>
                <td className={TD + ' max-w-[260px] truncate text-muted-foreground'} title={r.reason}>{r.reason}</td>
                <td className={TD}>
                  {r.changedByName ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                        {r.changedByName.slice(0, 1)}
                      </span>
                      {r.changedByName}
                    </span>
                  ) : '—'}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={9}>{rows.length} move(s)</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'activity-log': {
      const rows = data.rows as FDActivityLogRow[]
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
            <span className="rounded-full border border-teal-300 bg-teal-500/10 px-2.5 py-1 text-[11px] font-bold text-teal-600">
              {totals.total} action{totals.total === 1 ? '' : 's'}
            </span>
            <span className={chip}>{totals.users} user{totals.users === 1 ? '' : 's'}</span>
            {topActions.map(([a, n]) => (
              <span key={a} className={chip}>
                <span className="font-bold text-foreground">{n}</span>{' '}{a}
              </span>
            ))}
            {totals.firstAt && (
              <span className="ml-auto hidden text-[11px] text-muted-foreground sm:block">
                {fdFmtDateTime(totals.firstAt)} → {fdFmtDateTime(totals.lastAt)}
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
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="font-medium tabular-nums">{fdFmtDateTime(r.createdAt)}</div>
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
                  <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-700 dark:bg-teal-950 dark:text-teal-300">
                    {r.action}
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
            ))}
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

    case 'cashier': {
      const rows = data.rows as FDCashierRow[]
      const sum = (fn: (r: FDCashierRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { shifts: number; variance: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Cashier</th>
              <th className={THR}>Shifts</th>
              <th className={THR}>Payments</th>
              <th className={THR}>Cash</th>
              <th className={THR}>Card</th>
              <th className={THR}>Bank Transfer</th>
              <th className={THR}>Cheque</th>
              <th className={THR}>City Ledger</th>
              <th className={THR}>Other</th>
              <th className={THR}>Total Collected</th>
              <th className={THR}>Variance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.cashier} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                      {r.cashier.slice(0, 1)}
                    </span>
                    <span className="font-medium">{r.cashier}</span>
                  </span>
                </td>
                <td className={TDR}>{r.shifts > 0 ? r.shifts : '—'}</td>
                <td className={TDR}>{r.payments}</td>
                <td className={TDR + ' text-emerald-600'}>{r.cash > 0 ? fdFmt(r.cash) : '—'}</td>
                <td className={TDR + ' text-teal-600'}>{r.card > 0 ? fdFmt(r.card) : '—'}</td>
                <td className={TDR + ' text-cyan-600'}>{r.bankTransfer > 0 ? fdFmt(r.bankTransfer) : '—'}</td>
                <td className={TDR}>{r.cheque > 0 ? fdFmt(r.cheque) : '—'}</td>
                <td className={TDR + ' text-amber-600'}>{r.cityLedger > 0 ? fdFmt(r.cityLedger) : '—'}</td>
                <td className={TDR}>{r.other > 0 ? fdFmt(r.other) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.total)}</td>
                <td className={TDR + (r.variance !== 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {r.variance === 0 ? '—' : fdFmt(r.variance)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} cashier(s) · {totals.shifts ?? sum((r) => r.shifts)} shift(s)</td>
                <td className={TF}></td>
                <td className={TF}>{sum((r) => r.payments)}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.cash))}</td>
                <td className={TF + ' text-teal-600'}>{fdFmt(sum((r) => r.card))}</td>
                <td className={TF + ' text-cyan-600'}>{fdFmt(sum((r) => r.bankTransfer))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.cheque))}</td>
                <td className={TF + ' text-amber-600'}>{fdFmt(sum((r) => r.cityLedger))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.other))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.total))}</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(totals.variance ?? sum((r) => r.variance))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'day-end': {
      const rows = data.rows as FDDayEndRow[]
      const sum = (fn: (r: FDDayEndRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { carryForward: number }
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
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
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
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{r.roomRevenue > 0 ? fdFmt(r.roomRevenue) : '—'}</td>
                <td className={TDR + ' text-orange-600 dark:text-orange-400'}>{r.fAndBRevenue > 0 ? fdFmt(r.fAndBRevenue) : '—'}</td>
                <td className={TDR}>{r.otherRevenue > 0 ? fdFmt(r.otherRevenue) : '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.paymentsTotal > 0 ? fdFmt(r.paymentsTotal) : '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.paymentsCount > 0 ? r.paymentsCount : '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{fdFmt(r.broughtForward)}</td>
                <td className={TDR + (r.carryForward > 0 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {fdFmt(r.carryForward)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={13} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.arrivals)}</td>
                <td className={TF + ' text-orange-600'}>{sum((r) => r.departures)}</td>
                <td className={TF}>{sum((r) => r.occupied)}</td>
                <td className={TF}></td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{fdFmt(sum((r) => r.roomRevenue))}</td>
                <td className={TF + ' text-orange-600 dark:text-orange-400'}>{fdFmt(sum((r) => r.fAndBRevenue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.otherRevenue))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paymentsTotal))}</td>
                <td className={TF}>{sum((r) => r.paymentsCount)}</td>
                <td className={TF}>ledger carry fwd</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(totals.carryForward ?? 0)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'flash': {
      const rows = data.rows as FDFlashRoomTypeRow[]
      const sum = (fn: (r: FDFlashRoomTypeRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const t = data.totals as unknown as FDFlashTotals
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          {t?.kpis && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi icon={Percent} label="Occupancy" value={`${t.kpis.occupancyPct}%`} accent="text-teal-600" sub={`${t.kpis.occupied} of ${t.kpis.totalRooms} rooms`} />
              <Kpi icon={BedDouble} label="ADR" value={fdFmt(t.kpis.adr)} accent="text-orange-600" sub="avg daily rate" />
              <Kpi icon={TrendingUp} label="RevPAR" value={fdFmt(t.kpis.revpar)} accent="text-emerald-600" sub="per available room" />
              <Kpi icon={Wallet} label="Room revenue" value={fdFmt(t.kpis.roomRevenue)} accent="text-violet-600" sub={`F&B ${fdFmt(t.kpis.fAndBRevenue)}`} />
              <Kpi icon={Clock} label="In-house now" value={String(t.kpis.inHouseNow)} accent="text-cyan-600" sub={`${t.kpis.dueOutTomorrow} due out tomorrow`} />
              <Kpi icon={PlaneLanding} label="Arrivals" value={String(t.kpis.arrivals)} accent="text-fuchsia-600" sub={`other rev ${fdFmt(t.kpis.otherRevenue)}`} />
              <Kpi icon={PlaneTakeoff} label="Departures" value={String(t.kpis.departures)} accent="text-amber-600" />
              <Kpi icon={Receipt} label="Collected" value={fdFmt(t.kpis.paymentsCollected)} accent="text-emerald-600" />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {Object.entries(t?.byMethod ?? {}).map(([m, amt]) => (
              <span key={m} className={chip}>
                <span className="font-bold text-foreground">{fdFmt(amt)}</span>{' '}{FD_PAYMENT_METHOD_LABEL[m] ?? m}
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
              <th className={TH}>Room Type</th>
              <th className={THR}>Rooms</th>
              <th className={THR}>Occupied</th>
              <th className={THR}>Occupancy %</th>
              <th className={THR}>ADR</th>
              <th className={THR}>Room Revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.roomType} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.roomType}</td>
                <td className={TDR}>{r.rooms}</td>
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
                <td className={TDR}>{r.occupied > 0 ? fdFmt(r.adr) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.roomRevenue)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={6} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} room type(s)</td>
                <td className={TF}>{sum((r) => r.rooms)}</td>
                <td className={TF}>{sum((r) => r.occupied)}</td>
                <td className={TF}>{t?.kpis?.occupancyPct ?? 0}%</td>
                <td className={TF}>{t?.kpis ? fdFmt(t.kpis.adr) : '—'}</td>
                <td className={TF}>{fdFmt(sum((r) => r.roomRevenue))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    case 'manager': {
      const rows = data.rows as FDManagerRow[]
      const sum = (fn: (r: FDManagerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as {
        avgOccupancyPct: number; avgAdr: number; avgRevpar: number
      }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Rooms Sold</th>
              <th className={THR}>Occ %</th>
              <th className={THR}>ADR</th>
              <th className={THR}>RevPAR</th>
              <th className={THR + ' text-violet-600 dark:text-violet-400'}>Room Rev</th>
              <th className={THR + ' text-orange-600 dark:text-orange-400'}>F&amp;B Rev</th>
              <th className={THR}>Other Rev</th>
              <th className={THR}>Total Rev</th>
              <th className={THR}>Arr</th>
              <th className={THR}>Dep</th>
              <th className={THR}>No-Show</th>
              <th className={THR}>Cxl</th>
              <th className={THR}>Comps</th>
              <th className={THR}>Comp Value</th>
              <th className={THR}>Discounts</th>
              <th className={THR}>Collected</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TDR}>{r.roomsSold}</td>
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
                <td className={TDR}>{r.roomsSold > 0 ? fdFmt(r.adr) : '—'}</td>
                <td className={TDR}>{fdFmt(r.revpar)}</td>
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{r.roomRevenue > 0 ? fdFmt(r.roomRevenue) : '—'}</td>
                <td className={TDR + ' text-orange-600 dark:text-orange-400'}>{r.fAndBRevenue > 0 ? fdFmt(r.fAndBRevenue) : '—'}</td>
                <td className={TDR}>{r.otherRevenue > 0 ? fdFmt(r.otherRevenue) : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.totalRevenue)}</td>
                <td className={TDR + ' text-emerald-600'}>{r.arrivals > 0 ? r.arrivals : '—'}</td>
                <td className={TDR + ' text-orange-600'}>{r.departures > 0 ? r.departures : '—'}</td>
                <td className={TDR + ' text-amber-600'}>{r.noShows > 0 ? r.noShows : '—'}</td>
                <td className={TDR + ' text-rose-600'}>{r.cancellations > 0 ? r.cancellations : '—'}</td>
                <td className={TDR}>{r.comps > 0 ? r.comps : '—'}</td>
                <td className={TDR}>{r.compValue > 0 ? fdFmt(r.compValue) : '—'}</td>
                <td className={TDR}>{r.discounts > 0 ? fdFmt(r.discounts) : '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.paymentsCollected > 0 ? fdFmt(r.paymentsCollected) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={18} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF}>{sum((r) => r.roomsSold)}</td>
                <td className={TF}>{totals.avgOccupancyPct ?? 0}% avg</td>
                <td className={TF}>{fdFmt(totals.avgAdr ?? 0)}</td>
                <td className={TF}>{fdFmt(totals.avgRevpar ?? 0)}</td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{fdFmt(sum((r) => r.roomRevenue))}</td>
                <td className={TF + ' text-orange-600 dark:text-orange-400'}>{fdFmt(sum((r) => r.fAndBRevenue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.otherRevenue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.totalRevenue))}</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.arrivals)}</td>
                <td className={TF + ' text-orange-600'}>{sum((r) => r.departures)}</td>
                <td className={TF + ' text-amber-600'}>{sum((r) => r.noShows)}</td>
                <td className={TF + ' text-rose-600'}>{sum((r) => r.cancellations)}</td>
                <td className={TF}>{sum((r) => r.comps)}</td>
                <td className={TF}>{fdFmt(sum((r) => r.compValue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.discounts))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paymentsCollected))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'material': {
      const rows = data.rows as FDMaterialRow[]
      const sum = (fn: (r: FDMaterialRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { lowStock: number }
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
                <td className={TDR}>{fdFmt(r.unitCost)}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.consumptionValue)}</td>
                <td className={TD}>
                  <div className="tabular-nums text-muted-foreground">{fdFmtDateTime(r.lastMovementAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={10}>{rows.length} item(s) · {totals.lowStock ?? rows.filter((r) => r.lowStock).length} low-stock</td>
                <td className={TF}>{fdFmt(sum((r) => r.consumptionValue))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'room-guest-ledger': {
      const rows = data.rows as FDRoomGuestLedgerRow[]
      const sum = (fn: (r: FDRoomGuestLedgerRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Room</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Folio</th>
              <th className={THR}>Nights</th>
              <th className={THR}>Brought Fwd</th>
              <th className={THR}>Charges</th>
              <th className={THR}>Payments</th>
              <th className={THR}>Carry Fwd</th>
              <th className={TH}>Last Activity</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-semibold'}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.folioNo}</td>
                <td className={TDR}>{r.nights}</td>
                <td className={TDR + ' text-muted-foreground'}>{fdFmt(r.broughtForward)}</td>
                <td className={TDR}>{r.charges > 0 ? fdFmt(r.charges) : '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.payments > 0 ? fdFmt(r.payments) : '—'}</td>
                <td className={TDR + (r.carryForward > 0 ? ' font-semibold text-rose-600' : ' text-emerald-600')}>
                  {r.carryForward > 0 ? fdFmt(r.carryForward) : 'Settled'}
                </td>
                <td className={TD}>
                  <div className="tabular-nums text-muted-foreground">{fdFmtDateTime(r.lastTransactionAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={3}>{rows.length} open folio(s)</td>
                <td className={TF}></td>
                <td className={TF + ' text-muted-foreground'}>{fdFmt(sum((r) => r.broughtForward))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.charges))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.payments))}</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(sum((r) => r.carryForward))}</td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'reservations': {
      const rows = data.rows as FDReservationsRow[]
      const sum = (fn: (r: FDReservationsRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Conf No</th>
              <th className={TH}>Res No</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Booked At</th>
              <th className={TH}>Booked By</th>
              <th className={TH}>Check-In</th>
              <th className={TH}>Check-Out</th>
              <th className={THR}>Nights</th>
              <th className={THR}>Pax</th>
              <th className={TH}>Room Type</th>
              <th className={THR}>Rate</th>
              <th className={THR}>Total</th>
              <th className={THR}>Paid</th>
              <th className={TH}>Source</th>
              <th className={TH}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.confirmationNo}</td>
                <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.reservationNumber ?? '—'}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD}>
                  <div className="tabular-nums text-muted-foreground">{fdFmtDateTime(r.bookedAt)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.bookedBy ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkIn)}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.checkOut)}</td>
                <td className={TDR}>{r.nights}</td>
                <td className={TDR}>{r.pax}</td>
                <td className={TD + ' text-muted-foreground'}>{r.roomTypeName ?? '—'}</td>
                <td className={TDR}>{fdFmt(r.roomRate)}</td>
                <td className={TDR + ' font-semibold'}>{fdFmt(r.totalAmount)}</td>
                <td className={TDR + (r.paidAmount > 0 ? ' text-emerald-600' : ' text-muted-foreground')}>{r.paidAmount > 0 ? fdFmt(r.paidAmount) : '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '—'}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={15} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} booking(s) created</td>
                <td className={TF}>{sum((r) => r.nights)}</td>
                <td className={TF}>{sum((r) => r.pax)}</td>
                <td className={TF} colSpan={2}></td>
                <td className={TF}>{fdFmt(sum((r) => r.totalAmount))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.paidAmount))}</td>
                <td className={TF} colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'due-balance': {
      const rows = data.rows as FDDueBalanceRow[]
      const sum = (fn: (r: FDDueBalanceRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const totals = data.totals as { overdue: number }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Folio</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Room</th>
              <th className={TH}>Type</th>
              <th className={TH}>Status</th>
              <th className={THR}>Previous Due</th>
              <th className={THR}>Charges</th>
              <th className={THR}>Payments</th>
              <th className={THR}>Current Due</th>
              <th className={TH}>Last Payment</th>
              <th className={THR}>Days Out</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.folioNo}</td>
                <td className={TD + ' font-medium'}>{r.guestName}</td>
                <td className={TD}>{r.roomNumber ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.folioType}</td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    r.status === 'open' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {r.status}
                  </span>
                </td>
                <td className={TDR + ' text-muted-foreground'}>{fdFmt(r.previousDue)}</td>
                <td className={TDR}>{r.charges > 0 ? fdFmt(r.charges) : '—'}</td>
                <td className={TDR + ' text-emerald-600'}>{r.payments > 0 ? fdFmt(r.payments) : '—'}</td>
                <td className={TDR + (r.currentDue > 0 ? ' font-semibold text-rose-600' : ' text-emerald-600')}>{fdFmt(r.currentDue)}</td>
                <td className={TD + ' text-muted-foreground'}>{fdFmtDate(r.lastPaymentAt)}</td>
                <td className={TDR + (r.daysOutstanding > 30 ? ' font-semibold text-rose-600' : ' text-muted-foreground')}>
                  {r.daysOutstanding > 30 ? `${r.daysOutstanding}d ⚠` : `${r.daysOutstanding}d`}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={5}>
                  {rows.length} folio(s) · {totals.overdue ?? rows.filter((r) => r.daysOutstanding > 30).length} overdue &gt; 30d
                </td>
                <td className={TF + ' text-muted-foreground'}>{fdFmt(sum((r) => r.previousDue))}</td>
                <td className={TF}>{fdFmt(sum((r) => r.charges))}</td>
                <td className={TF + ' text-emerald-600'}>{fdFmt(sum((r) => r.payments))}</td>
                <td className={TF + ' text-rose-600'}>{fdFmt(sum((r) => r.currentDue))}</td>
                <td className={TF}></td>
                <td className={TF}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'daily-movement': {
      const rows = data.rows as FDDailyMovementRow[]
      const sum = (fn: (r: FDDailyMovementRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Arrivals</th>
              <th className={THR}>Arr Pax</th>
              <th className={THR}>Departures</th>
              <th className={THR}>Dep Pax</th>
              <th className={THR}>Occupied</th>
              <th className={THR}>Occ %</th>
              <th className={THR}>Stayovers</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TDR + ' text-emerald-600'}>{r.arrivals > 0 ? `+${r.arrivals}` : '—'}</td>
                <td className={TDR}>{r.arrivalPax > 0 ? r.arrivalPax : '—'}</td>
                <td className={TDR + ' text-orange-600'}>{r.departures > 0 ? `−${r.departures}` : '—'}</td>
                <td className={TDR}>{r.departurePax > 0 ? r.departurePax : '—'}</td>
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
                <td className={TDR}>{r.stayovers > 0 ? r.stayovers : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF + ' text-emerald-600'}>{sum((r) => r.arrivals)}</td>
                <td className={TF}>{sum((r) => r.arrivalPax)}</td>
                <td className={TF + ' text-orange-600'}>{sum((r) => r.departures)}</td>
                <td className={TF}>{sum((r) => r.departurePax)}</td>
                <td className={TF}>{sum((r) => r.occupied)}</td>
                <td className={TF}></td>
                <td className={TF}>{sum((r) => r.stayovers)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'concierge': {
      const rows = data.rows as FDConciergeRow[]
      const totals = data.totals as { total: number; byCategory: Record<string, number>; value: number }
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-teal-300 bg-teal-500/10 px-2.5 py-1 text-[11px] font-bold text-teal-600">
              {totals.total ?? rows.length} entr{(totals.total ?? 0) === 1 ? 'y' : 'ies'}
            </span>
            {Object.entries(totals.byCategory ?? {}).map(([c, n]) => (
              <span key={c} className={chip}>
                <span className="font-bold text-foreground">{n}</span>{' '}{c}
              </span>
            ))}
            {(totals.value ?? 0) > 0 && (
              <span className={chip}>
                <span className="font-bold text-foreground">{fdFmt(totals.value ?? 0)}</span>{' '}room service value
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
              <th className={TH}>Category</th>
              <th className={TH}>Detail</th>
              <th className={TH}>Room</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Handled By</th>
              <th className={TH}>Status</th>
              <th className={THR}>Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <div className="font-medium tabular-nums">{fdFmtDateTime(r.dateTime)}</div>
                  {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                </td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    FD_CONCIERGE_CATEGORY_TONE[r.category] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {r.category}
                  </span>
                </td>
                <td className={TD + ' max-w-[240px] truncate'} title={r.detail}>{r.detail}</td>
                <td className={TD + ' font-semibold'}>{r.room ?? '—'}</td>
                <td className={TD + ' font-medium'}>{r.guest ?? '—'}</td>
                <td className={TD}>
                  {r.handledBy ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-bold text-[9px] uppercase">
                        {r.handledBy.slice(0, 1)}
                      </span>
                      {r.handledBy}
                    </span>
                  ) : '—'}
                </td>
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    FD_CONCIERGE_STATUS_TONE[r.status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {r.status}
                  </span>
                </td>
                <td className={TDR + (r.value > 0 ? ' font-semibold' : ' text-muted-foreground')}>{r.value > 0 ? fdFmt(r.value) : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={8} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} concierge entr{rows.length === 1 ? 'y' : 'ies'}</td>
                <td className={TF}>{fdFmt(rows.reduce((s, r) => s + r.value, 0))}</td>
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

function reportCsv(type: FDReportType, data: FDReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'arrivals': {
      const rows = data.rows as FDArrivalRow[]
      return [
        ['Conf No', 'Guest', 'VIP', 'Room', 'Type', 'Arrival', 'Departure', 'Nights', 'Pax', 'Rate', 'Total', 'Paid', 'Source', 'Status', 'Booked By', 'Booked At'],
        ...rows.map((r) => [
          r.confirmationNo, r.guestName, r.vipLevel, r.roomNumber, r.roomTypeName,
          fdFmtDate(r.checkIn), fdFmtDate(r.checkOut), r.nights, r.pax, r.roomRate,
          r.totalAmount, r.paidAmount, r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '',
          r.status, r.bookedBy, fdFmtDateTime(r.createdAt),
        ]),
      ]
    }
    case 'departures': {
      const rows = data.rows as FDDepartureRow[]
      return [
        ['Conf No', 'Guest', 'Room', 'Departure', 'Nights', 'Total', 'Paid', 'Folio Balance', 'Payment Status', 'Status', 'Source'],
        ...rows.map((r) => [
          r.confirmationNo, r.guestName, r.roomNumber, fdFmtDate(r.checkOut), r.nights,
          r.totalAmount, r.paidAmount, r.folioBalance, r.paymentStatus, r.status,
          r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '',
        ]),
      ]
    }
    case 'in-house': {
      const rows = data.rows as FDInHouseRow[]
      return [
        ['Conf No', 'Guest', 'VIP', 'Room', 'Type', 'Check-In', 'Planned Out', 'Stayed', 'Remaining', 'Pax', 'Charges', 'Paid', 'Balance', 'Booked By'],
        ...rows.map((r) => [
          r.confirmationNo, r.guestName, r.vipLevel, r.roomNumber, r.roomTypeName,
          fdFmtDate(r.checkIn), fdFmtDate(r.checkOut), r.nightsStayed, r.nightsRemaining,
          r.pax, r.totalAmount, r.paidAmount, r.folioBalance, r.bookedBy,
        ]),
      ]
    }
    case 'occupancy': {
      const rows = data.rows as FDOccupancyRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Rooms', 'Occupied', 'Occupancy %', 'Arrivals', 'Departures', 'Room Revenue', 'ADR'],
        ...rows.map((r) => [r.date, r.bsDate, r.totalRooms, r.occupied, r.occupancyPct, r.arrivals, r.departures, r.roomRevenue, r.occupied > 0 ? Math.round((r.roomRevenue / r.occupied) * 100) / 100 : 0]),
      ]
    }
    case 'revenue': {
      const rows = data.rows as FDRevenueRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Room', 'F&B', 'Laundry', 'Spa', 'Phone', 'Minibar', 'Business Center', 'Misc', 'Total'],
        ...rows.map((r) => [r.date, r.bsDate, r.room, r.f_and_b, r.laundry, r.spa, r.phone, r.minibar, r.business_center, r.miscellaneous, r.total]),
      ]
    }
    case 'room-type': {
      const rows = data.rows as FDRoomTypeRow[]
      return [
        ['Room Type', 'Rooms', 'Reservations', 'Room Nights', 'Revenue', 'ADR', 'Share %'],
        ...rows.map((r) => [r.roomType, r.rooms, r.reservations, r.roomNights, r.revenue, r.adr, r.sharePct]),
      ]
    }
    case 'source': {
      const rows = data.rows as FDSourceRow[]
      return [
        ['Source', 'Reservations', 'Room Nights', 'Revenue', 'Avg Rate', 'Cancelled', 'No-Show', 'Cancel Rate %'],
        ...rows.map((r) => [FD_SOURCE_LABEL[r.source] ?? r.source, r.reservations, r.roomNights, r.revenue, r.avgRate, r.cancelled, r.noShow, r.cancelRate]),
      ]
    }
    case 'guest-ledger': {
      const rows = data.rows as FDGuestLedgerRow[]
      return [
        ['Folio', 'Guest', 'Type', 'Conf No', 'Room', 'Opened', 'Last Activity', 'Status', 'Balance'],
        ...rows.map((r) => [r.folioNo, r.guestName, r.folioType, r.confirmationNo, r.roomNumber, fdFmtDate(r.openedAt), fdFmtDateTime(r.lastTransactionAt), r.status, r.balance]),
      ]
    }
    case 'payments': {
      const rows = data.rows as FDPaymentRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Guest', 'Conf No', 'Room', 'Method', 'Reference', 'Received By', 'Status', 'Amount'],
        ...rows.map((r) => [
          fdFmtDateTime(r.createdAt), r.bsDate, r.guestName, r.confirmationNo, r.roomNumber,
          FD_PAYMENT_METHOD_LABEL[r.method] ?? r.method, r.reference, r.receivedBy, r.status, r.amount,
        ]),
      ]
    }
    case 'folio-transactions': {
      const rows = data.rows as FDFolioTxnRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Guest', 'Room', 'Type', 'Description', 'Qty', 'Amount', 'Tax', 'Total', 'Outlet', 'Posted By', 'Voided'],
        ...rows.map((r) => [
          fdFmtDateTime(r.createdAt), r.bsDate, r.guestName, r.roomNumber,
          FD_TXN_TYPE_LABEL[r.transactionType] ?? r.transactionType, r.description, r.quantity,
          r.amount, r.taxAmount, r.totalAmount, r.outlet, r.postedBy, r.isVoided ? 'Yes' : 'No',
        ]),
      ]
    }
    case 'cancellations': {
      const rows = data.rows as FDCancellationRow[]
      return [
        ['Conf No', 'Guest', 'Room', 'Check-In', 'Check-Out', 'Nights', 'Status', 'Source', 'Booked By', 'Updated At', 'Lost Value'],
        ...rows.map((r) => [
          r.confirmationNo, r.guestName, r.roomNumber, fdFmtDate(r.checkIn), fdFmtDate(r.checkOut),
          r.nights, r.status, r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '', r.bookedBy,
          fdFmtDateTime(r.updatedAt), r.totalAmount,
        ]),
      ]
    }
    case 'room-moves': {
      const rows = data.rows as FDRoomMoveRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Conf No', 'Move Type', 'From Room', 'To Room', 'From Date', 'To Date', 'Reason', 'Moved By'],
        ...rows.map((r) => [
          fdFmtDateTime(r.createdAt), r.bsDate, r.confirmationNo,
          FD_MOVE_TYPE_LABEL[r.moveType] ?? r.moveType, r.fromRoom, r.toRoom, r.fromDate, r.toDate,
          r.reason, r.changedByName,
        ]),
      ]
    }
    case 'activity-log': {
      const rows = data.rows as FDActivityLogRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'User', 'Action', 'Details', 'Module', 'IP'],
        ...rows.map((r) => [fdFmtDateTime(r.createdAt), r.bsDate, r.userName, r.action, r.details, r.module, r.ipAddress]),
      ]
    }
    case 'cashier': {
      const rows = data.rows as FDCashierRow[]
      return [
        ['Cashier', 'Shifts', 'Payments', 'Cash', 'Card', 'Bank Transfer', 'Cheque', 'City Ledger', 'Other', 'Total Collected', 'Variance'],
        ...rows.map((r) => [
          r.cashier, r.shifts, r.payments, r.cash, r.card, r.bankTransfer,
          r.cheque, r.cityLedger, r.other, r.total, r.variance,
        ]),
      ]
    }
    case 'day-end': {
      const rows = data.rows as FDDayEndRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Arrivals', 'Departures', 'Occupied', 'Occupancy %', 'Room Revenue', 'F&B Revenue', 'Other Revenue', 'Payments', 'Payment Txns', 'Brought Forward', 'Carry Forward'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.arrivals, r.departures, r.occupied, r.occupancyPct,
          r.roomRevenue, r.fAndBRevenue, r.otherRevenue, r.paymentsTotal, r.paymentsCount,
          r.broughtForward, r.carryForward,
        ]),
      ]
    }
    case 'flash': {
      const rows = data.rows as FDFlashRoomTypeRow[]
      const t = data.totals as unknown as FDFlashTotals
      return [
        ['Room Type', 'Rooms', 'Occupied', 'Occupancy %', 'ADR', 'Room Revenue'],
        ...rows.map((r) => [r.roomType, r.rooms, r.occupied, r.occupancyPct, r.adr, r.roomRevenue]),
        [],
        ['Flash KPIs', 'Value'],
        ...(t?.kpis ? [
          ['Total rooms', t.kpis.totalRooms] as (string | number)[],
          ['Occupied', t.kpis.occupied],
          ['Occupancy %', t.kpis.occupancyPct],
          ['ADR', t.kpis.adr],
          ['RevPAR', t.kpis.revpar],
          ['Room revenue', t.kpis.roomRevenue],
          ['F&B revenue', t.kpis.fAndBRevenue],
          ['Other revenue', t.kpis.otherRevenue],
          ['Arrivals', t.kpis.arrivals],
          ['Departures', t.kpis.departures],
          ['In-house now', t.kpis.inHouseNow],
          ['Due out tomorrow', t.kpis.dueOutTomorrow],
          ['Payments collected', t.kpis.paymentsCollected],
          ...Object.entries(t.byMethod ?? {}).map(([m, amt]) => [`Collected — ${FD_PAYMENT_METHOD_LABEL[m] ?? m}`, amt] as (string | number)[]),
        ] : []),
      ]
    }
    case 'manager': {
      const rows = data.rows as FDManagerRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Rooms Sold', 'Occupancy %', 'ADR', 'RevPAR', 'Room Revenue', 'F&B Revenue', 'Other Revenue', 'Total Revenue', 'Arrivals', 'Departures', 'No-Shows', 'Cancellations', 'Comps', 'Comp Value', 'Discounts', 'Collected'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.roomsSold, r.occupancyPct, r.adr, r.revpar,
          r.roomRevenue, r.fAndBRevenue, r.otherRevenue, r.totalRevenue,
          r.arrivals, r.departures, r.noShows, r.cancellations,
          r.comps, r.compValue, r.discounts, r.paymentsCollected,
        ]),
      ]
    }
    case 'material': {
      const rows = data.rows as FDMaterialRow[]
      return [
        ['Item', 'Category', 'Unit', 'Opening', 'Purchased', 'Consumed', 'Returned', 'Adjusted', 'Closing', 'Unit Cost', 'Consumption Value', 'Last Movement (AD)', 'Last Movement (BS)', 'Low Stock'],
        ...rows.map((r) => [
          r.item, r.category, r.unit, r.opening, r.purchased, r.consumed,
          r.returned, r.adjusted, r.closing, r.unitCost, r.consumptionValue,
          fdFmtDateTime(r.lastMovementAt), r.bsDate, r.lowStock ? 'Yes' : 'No',
        ]),
      ]
    }
    case 'room-guest-ledger': {
      const rows = data.rows as FDRoomGuestLedgerRow[]
      return [
        ['Room', 'Guest', 'Folio', 'Nights', 'Brought Forward', 'Charges', 'Payments', 'Carry Forward', 'Last Activity (AD)', 'Last Activity (BS)'],
        ...rows.map((r) => [
          r.roomNumber, r.guestName, r.folioNo, r.nights, r.broughtForward,
          r.charges, r.payments, r.carryForward, fdFmtDateTime(r.lastTransactionAt), r.bsDate,
        ]),
      ]
    }
    case 'reservations': {
      const rows = data.rows as FDReservationsRow[]
      return [
        ['Conf No', 'Res No', 'Guest', 'Booked At', 'Booked By', 'Check-In', 'Check-Out', 'Nights', 'Pax', 'Room Type', 'Rate', 'Total', 'Paid', 'Source', 'Status'],
        ...rows.map((r) => [
          r.confirmationNo, r.reservationNumber, r.guestName, fdFmtDateTime(r.bookedAt), r.bookedBy,
          fdFmtDate(r.checkIn), fdFmtDate(r.checkOut), r.nights, r.pax, r.roomTypeName,
          r.roomRate, r.totalAmount, r.paidAmount,
          r.source ? (FD_SOURCE_LABEL[r.source] ?? r.source) : '', r.status,
        ]),
      ]
    }
    case 'due-balance': {
      const rows = data.rows as FDDueBalanceRow[]
      return [
        ['Folio', 'Guest', 'Room', 'Type', 'Status', 'Previous Due', 'Charges', 'Payments', 'Current Due', 'Last Payment', 'Days Outstanding'],
        ...rows.map((r) => [
          r.folioNo, r.guestName, r.roomNumber, r.folioType, r.status,
          r.previousDue, r.charges, r.payments, r.currentDue,
          fdFmtDate(r.lastPaymentAt), r.daysOutstanding,
        ]),
      ]
    }
    case 'daily-movement': {
      const rows = data.rows as FDDailyMovementRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Arrivals', 'Arrival Pax', 'Departures', 'Departure Pax', 'Occupied', 'Occupancy %', 'Stayovers'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.arrivals, r.arrivalPax, r.departures,
          r.departurePax, r.occupied, r.occupancyPct, r.stayovers,
        ]),
      ]
    }
    case 'concierge': {
      const rows = data.rows as FDConciergeRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'Category', 'Detail', 'Room', 'Guest', 'Handled By', 'Status', 'Value'],
        ...rows.map((r) => [
          fdFmtDateTime(r.dateTime), r.bsDate, r.category, r.detail, r.room,
          r.guest, r.handledBy, r.status, r.value,
        ]),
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
      FD_STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {FD_STATUS_LABEL[status] ?? status}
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
          description="Try a wider date range or different source / status filters."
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
