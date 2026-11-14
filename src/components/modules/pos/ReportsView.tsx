'use client'

/**
 * ReportsView — the POS report center.
 *
 * Every report the F&B / audit team needs:
 *   • Daily Summary + Ticket Analyzer (live dashboards)
 *   • Bill / Item / Category wise, Settlement, Complementary,
 *     Discounted, Cancel, Void, Staff Sales, Day Book and the
 *     Nepali-standard Sales Register (VAT book with BS dates)
 *
 * All tabular reports come from GET /api/pos/reports?type=… and are
 * CSV-exportable. Money via fmt(), dates pre-formatted (BS dates arrive
 * as strings in the rows).
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Wallet, TrendingUp, Receipt, Percent, BadgePercent, CalendarDays, Banknote,
  CreditCard, BedDouble, NotebookPen, Download, BarChart3, Timer, Clock, Users,
  Store, ChefHat, Search,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useTerminalData, useDailySales, useReportData, useAnalyzerData, downloadCsv, fmt,
  fmtDateTime, fmtTime, REPORT_TYPES, PAYMENT_METHOD_MAP, ORDER_TYPE_LABEL,
  type ReportType, type ReportResponse,
  type BillWiseRow, type ItemWiseRow, type CategoryWiseRow, type SettlementRow,
  type ComplementaryRow, type DiscountedRow, type CancelRow, type VoidRow,
  type StaffSalesRow, type DayBookRow, type SalesRegisterRow,
} from './pos-data'
import { usePropertyStore } from '@/lib/store'

const ANALYZER_ENTRY = { id: 'analyzer' as const, label: 'Ticket Analyzer', hint: 'Ticket timing & server performance' }

type ReportTypeId = ReportType | 'analyzer'

const ALL_REPORT_TYPES: { id: ReportTypeId; label: string; hint: string }[] = [
  ...REPORT_TYPES,
  ANALYZER_ENTRY,
]

const PAYMENT_META: Record<string, { label: string; icon: React.ElementType; color: string }> = {
  cash: { label: 'Cash', icon: Banknote, color: 'bg-emerald-500' },
  card: { label: 'Card', icon: CreditCard, color: 'bg-teal-500' },
  wallet_bank: { label: 'Wallet / Bank', icon: Wallet, color: 'bg-cyan-500' },
  credit: { label: 'Credit', icon: NotebookPen, color: 'bg-amber-500' },
  room_charge: { label: 'Room Charge', icon: BedDouble, color: 'bg-violet-500' },
  other: { label: 'Other', icon: Receipt, color: 'bg-slate-400' },
  // legacy paymentStatus keys (pre-payment-ledger orders)
  paid_cash: { label: 'Cash', icon: Banknote, color: 'bg-emerald-500' },
  paid_card: { label: 'Card', icon: CreditCard, color: 'bg-teal-500' },
  refunded: { label: 'Refunded', icon: Receipt, color: 'bg-fuchsia-500' },
  unpaid: { label: 'Unpaid', icon: Wallet, color: 'bg-slate-400' },
}

const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const THR = 'whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground'
const TD = 'whitespace-nowrap px-3 py-2'
const TDR = 'whitespace-nowrap px-3 py-2 text-right tabular-nums'
const TF = 'sticky bottom-0 z-10 whitespace-nowrap bg-card px-3 py-2 text-right text-[11px] font-bold tabular-nums border-t border-border'

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function ReportsView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const terminal = useTerminalData(pid)

  const [typeId, setTypeId] = React.useState<ReportTypeId>('daily')
  const [from, setFrom] = React.useState(todayStr())
  const [to, setTo] = React.useState(todayStr())
  const [outletId, setOutletId] = React.useState('all')

  const isDashboard = typeId === 'daily' || typeId === 'analyzer'
  // when a dashboard type is selected, park the report query on 'daily' so the
  // hook stays unconditional but disabled (useReportData skips type 'daily')
  const reportQ = useReportData(pid, { type: isDashboard ? 'daily' : typeId, from, to, outletId })

  const outlets = terminal.data?.outlets ?? []
  const activeType = ALL_REPORT_TYPES.find((t) => t.id === typeId)

  function exportCsv() {
    if (!reportQ.data) return
    const rows = reportCsv(typeId as ReportType, reportQ.data)
    downloadCsv(`pos-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
      {/* ── control bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[200px]">
          <Select value={typeId} onValueChange={(v) => setTypeId(v as ReportTypeId)}>
            <SelectTrigger className="h-8 text-xs">
              <BarChart3 className="size-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ALL_REPORT_TYPES.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="hidden max-w-[280px] truncate text-[11px] text-muted-foreground lg:block">
          {activeType?.hint}
        </p>

        {typeId !== 'daily' && (
          <>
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
                max={todayStr()}
                onChange={(e) => setTo(e.target.value || todayStr())}
                className="h-8 w-[150px] pl-8 text-xs"
                aria-label="To date"
              />
            </div>
          </>
        )}

        <Select value={outletId} onValueChange={setOutletId}>
          <SelectTrigger className="h-8 w-[150px] text-xs">
            <SelectValue placeholder="Outlet" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All outlets</SelectItem>
            {outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
          </SelectContent>
        </Select>

        <Button
          variant="outline"
          size="sm"
          className="ml-auto gap-1.5"
          onClick={exportCsv}
          disabled={isDashboard || !reportQ.data || reportQ.data.rows.length === 0}
        >
          <Download className="size-3.5" /> Export CSV
        </Button>
      </div>

      {/* ── content ── */}
      {typeId === 'daily' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <DailyPanel pid={pid} />
        </div>
      ) : typeId === 'analyzer' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <AnalyzerPanel pid={pid} range={from === to ? 'today' : '7d'} rangeLabel={from === to ? 'today' : `last 7 days (${from} → ${to})`} />
        </div>
      ) : (
        <ReportTablePanel
          type={typeId}
          data={reportQ.data}
          isLoading={reportQ.isLoading}
          isError={reportQ.isError}
          error={reportQ.error}
          onRetry={() => void reportQ.refetch()}
          outletName={outletId === 'all' ? 'All outlets' : outlets.find((o) => o.id === outletId)?.name ?? 'Outlet'}
        />
      )}
    </div>
  )
}

// ─── Daily Summary (ported from SalesReportView) ──────────────────

function DailyPanel({ pid }: { pid: string | undefined }) {
  const [date, setDate] = React.useState(todayStr())
  const { data, isLoading, isError, error, refetch } = useDailySales(pid, date)

  function exportReport() {
    if (!data) return
    const rows: (string | number | null | undefined)[][] = [
      ['Daily Sales Report', data.date],
      [],
      ['Gross sales', data.kpis.grossSales],
      ['Net revenue', data.kpis.netRevenue],
      ['VAT collected', data.kpis.vatCollected],
      ['Discounts', data.kpis.discounts],
      ['Orders', data.kpis.orderCount],
      ['Average ticket', data.kpis.averageTicket],
      [],
      ['Outlet', 'Orders', 'Revenue'],
      ...data.byOutlet.map((o) => [o.outletName, o.orders, o.revenue]),
      [],
      ['Payment method', 'Count', 'Amount'],
      ...data.byPayment.map((p) => [PAYMENT_META[p.method]?.label ?? p.method, p.count, p.amount]),
      [],
      ['Top item', 'Quantity', 'Revenue'],
      ...data.topItems.map((t) => [t.name, t.quantity, t.revenue]),
    ]
    downloadCsv(`pos-daily-sales-${data.date}.csv`, rows)
    toast.success(`Report for ${data.date} exported`)
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      {/* date picker + quick chips */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <CalendarDays className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="date"
            value={date}
            max={todayStr()}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 w-[170px] pl-8 text-xs"
            aria-label="Report date"
          />
        </div>
        <div className="flex gap-1.5">
          {[1, 2, 3].map((d) => {
            const dt = new Date()
            dt.setDate(dt.getDate() - d)
            const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
            return (
              <button
                key={iso}
                onClick={() => setDate(iso)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  date === iso ? 'border-orange-400 bg-orange-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </button>
            )
          })}
        </div>
        <Button variant="outline" size="sm" className="ml-auto gap-1.5" onClick={exportReport} disabled={!data}>
          <Download className="size-3.5" /> Export CSV
        </Button>
      </div>

      {isError ? (
        // ③ Error State — daily report failed to load
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
          retryLabel="Reload report"
        />
      ) : isLoading || !data ? (
        // ② Loading State — KPI + panels skeleton
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-[76px] rounded-2xl" />
            ))}
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-44 rounded-2xl" />
          </div>
          <p className="text-center text-xs text-muted-foreground" role="status" aria-busy="true">
            Crunching numbers for {date}…
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* KPI cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Kpi icon={Wallet} label="Gross sales" value={fmt(data.kpis.grossSales)} accent="text-orange-600" />
            <Kpi icon={TrendingUp} label="Net revenue" value={fmt(data.kpis.netRevenue)} accent="text-emerald-600" />
            <Kpi icon={Percent} label="VAT collected" value={fmt(data.kpis.vatCollected)} accent="text-teal-600" />
            <Kpi icon={BadgePercent} label="Discounts" value={fmt(data.kpis.discounts)} accent="text-rose-600" />
            <Kpi icon={Receipt} label="Orders" value={String(data.kpis.orderCount)} accent="text-violet-600" />
            <Kpi icon={TrendingUp} label="Avg ticket" value={fmt(data.kpis.averageTicket)} accent="text-amber-600" />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* by outlet */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Revenue by outlet</CardTitle></CardHeader>
              <CardContent className="space-y-2.5">
                {data.byOutlet.map((o) => {
                  const max = Math.max(...data.byOutlet.map((x) => x.revenue), 1)
                  return (
                    <div key={o.outletName}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="font-medium">{o.outletName} <span className="text-muted-foreground">· {o.orders} orders</span></span>
                        <span className="font-semibold">{fmt(o.revenue)}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-orange-500" style={{ width: `${(o.revenue / max) * 100}%` }} />
                      </div>
                    </div>
                  )
                })}
                {data.byOutlet.length === 0 && <Empty label="No sales recorded for this date" />}
              </CardContent>
            </Card>

            {/* payment mix */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Payment mix</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {data.byPayment.map((p) => {
                  const meta = PAYMENT_META[p.method] ?? { label: p.method, icon: Wallet, color: 'bg-slate-400' }
                  const total = data.byPayment.reduce((s, x) => s + x.amount, 0) || 1
                  return (
                    <div key={p.method}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-medium">
                          <meta.icon className="size-3.5 text-muted-foreground" /> {meta.label}
                          <span className="text-muted-foreground">· {p.count}</span>
                        </span>
                        <span className="font-semibold">{fmt(p.amount)}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className={cn('h-full rounded-full', meta.color)} style={{ width: `${(p.amount / total) * 100}%` }} />
                      </div>
                    </div>
                  )
                })}
                {data.byPayment.length === 0 && <Empty label="No settled payments" />}
              </CardContent>
            </Card>

            {/* top items */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Top sellers</CardTitle></CardHeader>
              <CardContent className="space-y-1.5">
                {data.topItems.map((t, i) => (
                  <div key={t.name} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs">
                    <span className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                      i === 0 ? 'bg-orange-500 text-white' : 'bg-muted text-muted-foreground',
                    )}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                    <span className="text-muted-foreground">×{t.quantity}</span>
                    <span className="font-semibold">{fmt(t.revenue)}</span>
                  </div>
                ))}
                {data.topItems.length === 0 && <Empty label="No items sold" />}
              </CardContent>
            </Card>

            {/* hourly */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Sales by hour</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex h-36 items-end gap-1">
                  {Array.from({ length: 24 }, (_, h) => {
                    const bucket = data.hourly.find((x) => x.hour === h)
                    const revenue = bucket?.revenue ?? 0
                    const max = Math.max(...data.hourly.map((x) => x.revenue), 1)
                    return (
                      <div key={h} className="group flex flex-1 flex-col items-center gap-1">
                        <div
                          className={cn(
                            'w-full rounded-t-sm transition-colors',
                            revenue > 0 ? 'bg-orange-400 group-hover:bg-orange-600' : 'bg-muted',
                          )}
                          style={{ height: `${Math.max(4, (revenue / max) * 100)}%` }}
                          title={`${h}:00 — ${fmt(revenue)}`}
                        />
                        {h % 4 === 0 && <span className="text-[9px] text-muted-foreground">{h}</span>}
                      </div>
                    )
                  })}
                </div>
                {data.hourly.every((x) => x.revenue === 0) && (
                  <p className="mt-2 text-center text-xs text-muted-foreground">No sales recorded for this date</p>
                )}
              </CardContent>
            </Card>
          </div>

          <p className="text-center text-[10px] text-muted-foreground">
            Report date {data.date} · closed &amp; refunded orders only · payment mix from the PosPayment ledger · feeds Dashboard revenue and Night Audit
          </p>
        </div>
      )}
    </div>
  )
}

// ─── Ticket Analyzer ──────────────────────────────────────────────

function AnalyzerPanel({ pid, range, rangeLabel }: { pid: string | undefined; range: 'today' | '7d'; rangeLabel: string }) {
  const { data, isLoading, isError, error, refetch } = useAnalyzerData(pid, range)

  // ③ Error State — analyzer failed to load
  if (isError) {
    return <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload analyzer" />
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-3 pb-2">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[74px] rounded-2xl" />)}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    )
  }

  const k = data.kpis
  return (
    <div className="space-y-3 pb-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Receipt} label="Tickets" value={String(k.orderCount)} accent="text-orange-600" sub={rangeLabel} />
        <Kpi icon={ChefHat} label="Avg KOT time" value={`${Math.round(k.avgKotMinutes)}m`} accent="text-teal-600" sub="open → first KOT" />
        <Kpi icon={Clock} label="Avg dine time" value={`${Math.round(k.avgDineMinutes)}m`} accent="text-emerald-600" sub="open → settled" />
        <Kpi icon={Timer} label="Avg billing time" value={`${Math.round(k.avgSettleMinutes)}m`} accent="text-violet-600" sub="served → settled" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {/* server performance */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm"><Users className="size-4 text-muted-foreground" /> Server performance</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className={TH}>Server</th>
                    <th className={THR}>Orders</th>
                    <th className={THR}>Revenue</th>
                    <th className={THR}>Avg dine</th>
                  </tr>
                </thead>
                <tbody>
                  {k.byServer.map((s) => (
                    <tr key={s.serverName} className="border-b border-border/60 last:border-0">
                      <td className={TD + ' font-medium'}>{s.serverName}</td>
                      <td className={TDR}>{s.orders}</td>
                      <td className={TDR + ' font-semibold'}>{fmt(s.revenue)}</td>
                      <td className={TDR + ' text-muted-foreground'}>{Math.round(s.avgDineMinutes)}m</td>
                    </tr>
                  ))}
                  {k.byServer.length === 0 && <EmptyRow colSpan={4} />}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* outlet performance */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm"><Store className="size-4 text-muted-foreground" /> Outlet performance</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className={TH}>Outlet</th>
                    <th className={THR}>Orders</th>
                    <th className={THR}>Revenue</th>
                    <th className={THR}>Avg dine</th>
                  </tr>
                </thead>
                <tbody>
                  {k.byOutlet.map((o) => (
                    <tr key={o.outletName} className="border-b border-border/60 last:border-0">
                      <td className={TD + ' font-medium'}>{o.outletName}</td>
                      <td className={TDR}>{o.orders}</td>
                      <td className={TDR + ' font-semibold'}>{fmt(o.revenue)}</td>
                      <td className={TDR + ' text-muted-foreground'}>{Math.round(o.avgDineMinutes)}m</td>
                    </tr>
                  ))}
                  {k.byOutlet.length === 0 && <EmptyRow colSpan={4} />}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ticket list */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <Receipt className="size-4 text-muted-foreground" /> Tickets
            <Badge variant="secondary" className="ml-1 text-[10px] font-normal">{data.orders.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className={TH}>Time</th>
                  <th className={TH}>Outlet</th>
                  <th className={TH}>Table</th>
                  <th className={TH}>Server</th>
                  <th className={THR}>Items</th>
                  <th className={THR}>KOT min</th>
                  <th className={THR}>Dine min</th>
                  <th className={THR}>Settle min</th>
                  <th className={THR}>Total</th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr key={o.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                    <td className={TD + ' text-muted-foreground'}>
                      {fmtTime(o.createdAt)}
                      <span className="ml-1.5 text-[10px] opacity-70">{new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                    </td>
                    <td className={TD}>{o.outletName ?? '—'}</td>
                    <td className={TD + ' text-muted-foreground'}>{o.tableNumber ? `T${o.tableNumber}` : ORDER_TYPE_LABEL[o.orderType] ?? '—'}</td>
                    <td className={TD}>{o.serverName ?? '—'}</td>
                    <td className={TDR}>{o.itemCount}</td>
                    <td className={TDR + ' text-muted-foreground'}>{o.kotMinutes ?? '—'}</td>
                    <td className={TDR + ' text-muted-foreground'}>{o.dineMinutes ?? '—'}</td>
                    <td className={TDR + ' text-muted-foreground'}>{o.settleMinutes ?? '—'}</td>
                    <td className={TDR + ' font-semibold'}>{fmt(o.totalAmount)}</td>
                  </tr>
                ))}
                {data.orders.length === 0 && <EmptyRow colSpan={9} />}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tabular reports ──────────────────────────────────────────────

function ReportTablePanel({ type, data, isLoading, isError, error, onRetry, outletName }: {
  type: ReportType
  data: ReportResponse | undefined
  isLoading: boolean
  isError?: boolean
  error?: unknown
  onRetry?: () => void
  outletName: string
}) {
  // ③ Error State — report query failed
  if (isError) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : undefined}
        onRetry={onRetry}
        retryLabel="Reload report"
      />
    )
  }

  if (isLoading || !data) {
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
      {data.meta.from} → {data.meta.to} · {outletName} · generated {fmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    case 'bill-wise': {
      const rows = data.rows as BillWiseRow[]
      const sum = (fn: (r: BillWiseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Bill No</th>
              <th className={TH}>Date</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Type / Table</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Server</th>
              <th className={TH}>Status</th>
              <th className={THR}>Subtotal</th>
              <th className={THR}>Disc</th>
              <th className={THR}>Svc</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.settledAt ?? r.createdAt)}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>
                  {ORDER_TYPE_LABEL[r.orderType] ?? r.orderType}{r.tableNumber ? ` · T${r.tableNumber}` : ''}
                </td>
                <td className={TD}>{r.guestName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.serverName ?? '—'}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR}>{fmt(r.subtotal)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR}>{r.serviceCharge > 0 ? fmt(r.serviceCharge) : '—'}</td>
                <td className={TDR}>{fmt(r.tax)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.total)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} bill(s)</td>
                <td className={TF}>{fmt(sum((r) => r.subtotal))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.serviceCharge))}</td>
                <td className={TF}>{fmt(sum((r) => r.tax))}</td>
                <td className={TF}>{fmt(sum((r) => r.total))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'item-wise': {
      const rows = data.rows as ItemWiseRow[]
      const sum = (fn: (r: ItemWiseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Item</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Category</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Comp Qty</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Net Revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.name}-${i}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.name}</td>
                <td className={TD + ' text-muted-foreground'}>{r.outletName ?? '—'}</td>
                <td className={TD}>{r.category}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR + ' text-violet-600'}>{r.compQuantity > 0 ? r.compQuantity : '—'}</td>
                <td className={TDR}>{fmt(r.gross)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.netRevenue)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={3}>{rows.length} item(s)</td>
                <td className={TF}>{sum((r) => r.quantity)}</td>
                <td className={TF + ' text-violet-600'}>{sum((r) => r.compQuantity)}</td>
                <td className={TF}>{fmt(sum((r) => r.gross))}</td>
                <td className={TF}>{fmt(sum((r) => r.netRevenue))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'category-wise': {
      const rows = data.rows as CategoryWiseRow[]
      const sum = (fn: (r: CategoryWiseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Outlet</th>
              <th className={TH}>Category</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.outletName}-${r.category}-${i}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.outletName ?? '—'}</td>
                <td className={TD}>{r.category}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.revenue)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={4} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} category(ies)</td>
                <td className={TF}>{sum((r) => r.quantity)}</td>
                <td className={TF}>{fmt(sum((r) => r.revenue))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'settlement': {
      const rows = data.rows as SettlementRow[]
      const total = rows.reduce((s, r) => s + r.amount, 0)
      const byMethod = new Map<string, number>()
      rows.forEach((r) => byMethod.set(r.method, (byMethod.get(r.method) ?? 0) + r.amount))
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Time</th>
              <th className={TH}>Bill No</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Method</th>
              <th className={TH}>Reference</th>
              <th className={TH}>Customer</th>
              <th className={TH}>Received By</th>
              <th className={TH}>Status</th>
              <th className={THR}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const M = PAYMENT_METHOD_MAP[r.method]
              return (
                <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                  <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.createdAt)}</td>
                  <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                  <td className={TD}>{r.outletName ?? '—'}</td>
                  <td className={TD}>
                    {M && <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', M.badge)}>{M.label}</span>}
                  </td>
                  <td className={TD + ' max-w-[160px] truncate text-muted-foreground'}>{r.reference ?? '—'}</td>
                  <td className={TD}>{r.customerName ?? '—'}</td>
                  <td className={TD + ' text-muted-foreground'}>{r.receivedBy ?? '—'}</td>
                  <td className={TD}>
                    {r.status === 'refunded' ? (
                      <Badge variant="outline" className="text-[10px] text-rose-600">refunded</Badge>
                    ) : r.status === 'unsettled' ? (
                      <Badge variant="outline" className="text-[10px] text-amber-600">unsettled</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-emerald-600">completed</Badge>
                    )}
                  </td>
                  <td className={TDR + ' font-semibold'}>{fmt(r.amount)}</td>
                </tr>
              )
            })}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={8}>{rows.length} payment(s)</td>
                <td className={TF}>{fmt(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        (
          <div className="flex flex-wrap items-center gap-2">
            {metaBar}
            <div className="ml-auto flex flex-wrap gap-1.5">
              {[...byMethod.entries()].map(([method, amount]) => {
                const M = PAYMENT_METHOD_MAP[method]
                return (
                  <span key={method} className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', M?.badge ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {M?.short ?? method}: {fmt(amount)}
                  </span>
                )
              })}
            </div>
          </div>
        ),
      )
    }

    case 'complementary': {
      const rows = data.rows as ComplementaryRow[]
      const total = rows.reduce((s, r) => s + r.value, 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date</th>
              <th className={TH}>Bill No</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Guest</th>
              <th className={TH}>Approved By</th>
              <th className={TH}>Reason</th>
              <th className={THR}>Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.createdAt)}</td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD}>{r.guestName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.compBy ?? '—'}</td>
                <td className={TD + ' max-w-[220px] truncate text-muted-foreground'}>{r.reason ?? '—'}</td>
                <td className={TDR + ' font-semibold text-violet-600'}>{fmt(r.value)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={6}>{rows.length} comp entry(ies)</td>
                <td className={TF + ' text-violet-600'}>{fmt(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'discounted': {
      const rows = data.rows as DiscountedRow[]
      const sum = (fn: (r: DiscountedRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date</th>
              <th className={TH}>Bill No</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Guest</th>
              <th className={THR}>Subtotal</th>
              <th className={THR}>Discount</th>
              <th className={THR}>After Discount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.createdAt)}</td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD}>{r.guestName ?? '—'}</td>
                <td className={TDR}>{fmt(r.subtotal)}</td>
                <td className={TDR + ' font-semibold text-rose-600'}>−{fmt(r.discount)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.afterDiscount)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={4}>{rows.length} discounted bill(s)</td>
                <td className={TF}>{fmt(sum((r) => r.subtotal))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.afterDiscount))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'cancel': {
      const rows = data.rows as CancelRow[]
      const totalValue = rows.reduce((s, r) => s + r.value, 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Type</th>
              <th className={TH}>Date</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Table</th>
              <th className={TH}>Item / Order</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Value</th>
              <th className={TH}>KOT/BOT</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Server</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <Badge variant="outline" className={r.type === 'item' ? 'text-[10px] text-amber-600' : 'text-[10px] text-rose-600'}>
                    {r.type === 'item' ? 'Item' : 'Order'}
                  </Badge>
                </td>
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.createdAt)}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.tableNumber ? `T${r.tableNumber}` : '—'}</td>
                <td className={TD + ' max-w-[200px] truncate font-medium'}>{r.name}</td>
                <td className={TDR}>{r.quantity}</td>
                <td className={TDR + ' font-semibold text-rose-600'}>{fmt(r.value)}</td>
                <td className={TD + ' whitespace-nowrap font-mono text-[10px] text-muted-foreground'} title={r.kotNo ?? undefined}>{r.kotNo ?? '—'}</td>
                <td className={TD + ' max-w-[200px] truncate text-muted-foreground'}>{r.reason ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.userName ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={10} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={6}>{rows.length} cancellation(s)</td>
                <td className={TF + ' text-rose-600'}>{fmt(totalValue)}</td>
                <td className={TF} colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'void': {
      const rows = data.rows as VoidRow[]
      const totalValue = rows.reduce((s, r) => s + r.value, 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Voided At</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Table</th>
              <th className={TH}>Bill No</th>
              <th className={THR}>Value</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Server</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.voidedAt ?? r.createdAt)}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.tableNumber ? `T${r.tableNumber}` : '—'}</td>
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TDR + ' font-semibold text-rose-600'}>{fmt(r.value)}</td>
                <td className={TD + ' max-w-[220px] truncate text-muted-foreground'}>{r.reason ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.serverName ?? '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={4}>{rows.length} voided ticket(s)</td>
                <td className={TF + ' text-rose-600'}>{fmt(totalValue)}</td>
                <td className={TF} colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'staff-sales': {
      const rows = data.rows as StaffSalesRow[]
      const sum = (fn: (r: StaffSalesRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Server</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Guests</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Discount</th>
              <th className={THR}>Net</th>
              <th className={THR}>Avg Ticket</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.serverName} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>{r.serverName}</td>
                <td className={TDR}>{r.orders}</td>
                <td className={TDR}>{r.guests}</td>
                <td className={TDR}>{fmt(r.gross)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.net)}</td>
                <td className={TDR}>{fmt(r.avgTicket)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={7} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} server(s)</td>
                <td className={TF}>{sum((r) => r.orders)}</td>
                <td className={TF}>{sum((r) => r.guests)}</td>
                <td className={TF}>{fmt(sum((r) => r.gross))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.net))}</td>
                <td className={TF}>{fmt(sum((r) => r.net) / Math.max(1, sum((r) => r.orders)))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'day-book': {
      const rows = data.rows as DayBookRow[]
      const sum = (fn: (r: DayBookRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Disc</th>
              <th className={THR}>Svc</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Net</th>
              <th className={THR + ' text-emerald-600 dark:text-emerald-400'}>Cash</th>
              <th className={THR + ' text-teal-600 dark:text-teal-400'}>Card</th>
              <th className={THR + ' text-cyan-600 dark:text-cyan-400'}>Wallet</th>
              <th className={THR + ' text-amber-600 dark:text-amber-400'}>Credit</th>
              <th className={THR + ' text-violet-600 dark:text-violet-400'}>Room</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TDR}>{r.orders}</td>
                <td className={TDR}>{fmt(r.gross)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR}>{fmt(r.serviceCharge)}</td>
                <td className={TDR}>{fmt(r.tax)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.net)}</td>
                <td className={TDR + ' text-emerald-600 dark:text-emerald-400'}>{fmt(r.cash)}</td>
                <td className={TDR + ' text-teal-600 dark:text-teal-400'}>{fmt(r.card)}</td>
                <td className={TDR + ' text-cyan-600 dark:text-cyan-400'}>{fmt(r.wallet_bank)}</td>
                <td className={TDR + ' text-amber-600 dark:text-amber-400'}>{fmt(r.credit)}</td>
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{fmt(r.room_charge)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={13} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} day(s)</td>
                <td className={TF}>{sum((r) => r.orders)}</td>
                <td className={TF}>{fmt(sum((r) => r.gross))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.serviceCharge))}</td>
                <td className={TF}>{fmt(sum((r) => r.tax))}</td>
                <td className={TF}>{fmt(sum((r) => r.net))}</td>
                <td className={TF + ' text-emerald-600 dark:text-emerald-400'}>{fmt(sum((r) => r.cash))}</td>
                <td className={TF + ' text-teal-600 dark:text-teal-400'}>{fmt(sum((r) => r.card))}</td>
                <td className={TF + ' text-cyan-600 dark:text-cyan-400'}>{fmt(sum((r) => r.wallet_bank))}</td>
                <td className={TF + ' text-amber-600 dark:text-amber-400'}>{fmt(sum((r) => r.credit))}</td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{fmt(sum((r) => r.room_charge))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'sales-register': {
      const rows = data.rows as SalesRegisterRow[]
      const sum = (fn: (r: SalesRegisterRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={THR}>SN</th>
              <th className={TH}>Date (BS)</th>
              <th className={TH}>Bill No</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Party</th>
              <th className={THR}>Taxable</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Total</th>
              <th className={TH}>Method</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const M = PAYMENT_METHOD_MAP[r.method]
              return (
                <tr key={`${r.sn}-${r.billNo ?? r.sn}`} className="border-b border-border/60 last:border-0 hover:bg-muted/40">
                  <td className={TDR + ' text-muted-foreground'}>{r.sn}</td>
                  <td className={TD}>{r.bsDate}</td>
                  <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                  <td className={TD}>{r.outletName ?? '—'}</td>
                  <td className={TD + ' max-w-[180px] truncate'}>{r.party}</td>
                  <td className={TDR}>{fmt(r.taxableAmount)}</td>
                  <td className={TDR}>{fmt(r.tax)}</td>
                  <td className={TDR + ' font-semibold'}>{fmt(r.total)}</td>
                  <td className={TD}>
                    {M && <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', M.badge)}>{M.short}</span>}
                  </td>
                </tr>
              )
            })}
            {rows.length === 0 && <EmptyRow colSpan={9} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={5}>{rows.length} bill(s)</td>
                <td className={TF}>{fmt(sum((r) => r.taxableAmount))}</td>
                <td className={TF}>{fmt(sum((r) => r.tax))}</td>
                <td className={TF}>{fmt(sum((r) => r.total))}</td>
                <td className={TF} />
              </tr>
            </tfoot>
          )}
        </table>,
        (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 dark:border-teal-900 dark:bg-teal-950/40">
            <p className="text-xs font-semibold text-teal-800 dark:text-teal-300">Sales Register Book — Bikram Sambat</p>
            <p className="text-[11px] text-teal-700/80 dark:text-teal-400/80">
              {data.meta.bsFrom ?? data.meta.from} → {data.meta.bsTo ?? data.meta.to} · {outletName} · VAT register per Nepali standard
            </p>
          </div>
        ),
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

function reportCsv(type: ReportType, data: ReportResponse): (string | number | null | undefined)[][] {
  switch (type) {
    case 'bill-wise': {
      const rows = data.rows as BillWiseRow[]
      return [
        ['Bill No', 'Date', 'Outlet', 'Type', 'Table', 'Guest', 'Server', 'Status', 'Subtotal', 'Discount', 'Service Charge', 'VAT', 'Total'],
        ...rows.map((r) => [
          r.billNo, fmtDateTime(r.settledAt ?? r.createdAt), r.outletName, r.orderType, r.tableNumber,
          r.guestName, r.serverName, r.status, r.subtotal, r.discount, r.serviceCharge, r.tax, r.total,
        ]),
      ]
    }
    case 'item-wise': {
      const rows = data.rows as ItemWiseRow[]
      return [
        ['Item', 'Outlet', 'Category', 'Qty', 'Comp Qty', 'Cancelled Qty', 'Gross', 'Net Revenue'],
        ...rows.map((r) => [r.name, r.outletName, r.category, r.quantity, r.compQuantity, r.cancelledQuantity, r.gross, r.netRevenue]),
      ]
    }
    case 'category-wise': {
      const rows = data.rows as CategoryWiseRow[]
      return [
        ['Outlet', 'Category', 'Qty', 'Revenue'],
        ...rows.map((r) => [r.outletName, r.category, r.quantity, r.revenue]),
      ]
    }
    case 'settlement': {
      const rows = data.rows as SettlementRow[]
      return [
        ['Time', 'Bill No', 'Outlet', 'Method', 'Reference', 'Customer', 'Received By', 'Status', 'Amount'],
        ...rows.map((r) => [
          fmtDateTime(r.createdAt), r.billNo, r.outletName,
          PAYMENT_METHOD_MAP[r.method]?.label ?? r.method, r.reference, r.customerName, r.receivedBy, r.status, r.amount,
        ]),
      ]
    }
    case 'complementary': {
      const rows = data.rows as ComplementaryRow[]
      return [
        ['Date', 'Bill No', 'Outlet', 'Guest', 'Approved By', 'Reason', 'Value'],
        ...rows.map((r) => [fmtDateTime(r.createdAt), r.billNo, r.outletName, r.guestName, r.compBy, r.reason, r.value]),
      ]
    }
    case 'discounted': {
      const rows = data.rows as DiscountedRow[]
      return [
        ['Date', 'Bill No', 'Outlet', 'Guest', 'Subtotal', 'Discount', 'After Discount'],
        ...rows.map((r) => [fmtDateTime(r.createdAt), r.billNo, r.outletName, r.guestName, r.subtotal, r.discount, r.afterDiscount]),
      ]
    }
    case 'cancel': {
      const rows = data.rows as CancelRow[]
      return [
        ['Type', 'Date', 'Outlet', 'Table', 'Item / Order', 'Qty', 'Value', 'KOT/BOT', 'Reason', 'Server'],
        ...rows.map((r) => [r.type, fmtDateTime(r.createdAt), r.outletName, r.tableNumber, r.name, r.quantity, r.value, r.kotNo, r.reason, r.userName]),
      ]
    }
    case 'void': {
      const rows = data.rows as VoidRow[]
      return [
        ['Voided At', 'Outlet', 'Table', 'Bill No', 'Value', 'Reason', 'Server'],
        ...rows.map((r) => [fmtDateTime(r.voidedAt ?? r.createdAt), r.outletName, r.tableNumber, r.billNo, r.value, r.reason, r.serverName]),
      ]
    }
    case 'staff-sales': {
      const rows = data.rows as StaffSalesRow[]
      return [
        ['Server', 'Orders', 'Guests', 'Gross', 'Discount', 'Net', 'Avg Ticket'],
        ...rows.map((r) => [r.serverName, r.orders, r.guests, r.gross, r.discount, r.net, r.avgTicket]),
      ]
    }
    case 'day-book': {
      const rows = data.rows as DayBookRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Orders', 'Gross', 'Discount', 'Service Charge', 'VAT', 'Net', 'Cash', 'Card', 'Wallet', 'Credit', 'Room'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.orders, r.gross, r.discount, r.serviceCharge, r.tax, r.net,
          r.cash, r.card, r.wallet_bank, r.credit, r.room_charge,
        ]),
      ]
    }
    case 'sales-register': {
      const rows = data.rows as SalesRegisterRow[]
      return [
        ['SN', 'Date (BS)', 'Bill No', 'Outlet', 'Party', 'Taxable', 'VAT', 'Total', 'Method'],
        ...rows.map((r) => [r.sn, r.bsDate, r.billNo, r.outletName, r.party, r.taxableAmount, r.tax, r.total, r.method]),
      ]
    }
    default:
      return [['No export for this report type']]
  }
}

// ─── small pieces ─────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    closed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
    refunded: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
    voided: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
    cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
    complimentary: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  }
  const labels: Record<string, string> = { closed: 'Settled', refunded: 'Refunded', voided: 'Voided', cancelled: 'Cancelled', complimentary: 'Comp' }
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', map[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {labels[status] ?? status}
    </span>
  )
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  // ① Empty State — standardized via the shared 10-state system
  return (
    <tr>
      <td colSpan={colSpan}>
        <EmptyState
          size="sm"
          icon={Receipt}
          title="No records for this range"
          description="Try a wider date range or a different outlet."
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
  // ① Empty State — compact card variant
  return <EmptyState size="sm" title={label} />
}
