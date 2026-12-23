'use client'

/**
 * ReportsView — the POS report center.
 *
 * Every report the F&B / audit team needs:
 *   • Overview Dashboard (range analytics with recharts: trend, order-type
 *     mix, hourly curve, payment mix, categories, outlets, top items)
 *   • Daily Summary + Ticket Analyzer (live dashboards)
 *   • Bill / Item / Category / Order-Type wise, Settlement, Complementary,
 *     Discounted, Cancel, Void, Reasons Analysis, Staff Sales, Day Book,
 *     Z-Reading (server × day) and the Nepali-standard Sales Register
 *   • Kitchen Report (KOT) — every ticket that hit the kitchen with items
 *     fired, value, cancelled KOTs and top production
 *   • Wastage Sheet — kitchen & bar write-offs by category / reason /
 *     outlet, with a "Log Wastage" dialog that writes back via
 *     POST /api/pos/wastage
 *   • Activity Log — the audit trail: every terminal action with WHO did it
 *     and WHEN (user + AD/BS date-time), filterable by user and action,
 *     with a per-action summary chip row
 *
 * Detail filters (user request — richer reports): every report slices by
 * SERVER, ORDER TYPE and PAYMENT METHOD on top of date range + outlet; the
 * Activity Log swaps those for USER and ACTION filters (its audit axes).
 * All tabular reports come from GET /api/pos/reports?type=… and export to
 * CSV and Excel (the overview exports its full analytics payload). Money
 * via fmt(), dates pre-formatted (BS dates arrive as strings in the rows).
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Wallet, TrendingUp, Receipt, Percent, BadgePercent, CalendarDays, Banknote,
  CreditCard, BedDouble, NotebookPen, Download, BarChart3, Timer, Clock, Users,
  Store, ChefHat, Search, FileSpreadsheet, Utensils, Activity, History,
  Trash2, Loader2,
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  useTerminalData, useDailySales, useReportData, useAnalyzerData, useWastageCreate,
  downloadCsv, fmt,
  fmtDateTime, fmtTime, REPORT_TYPES, PAYMENT_METHOD_MAP, ORDER_TYPE_LABEL,
  ORDER_STATUS_LABEL, WASTAGE_CATEGORY_META, WASTAGE_REASON_LABEL,
  WASTAGE_UNIT_LABEL, KOT_STATUS_TONE, posActionMeta,
  type ReportType, type ReportResponse,
  type BillWiseRow, type ItemWiseRow, type CategoryWiseRow, type SettlementRow,
  type ComplementaryRow, type DiscountedRow, type CancelRow, type VoidRow,
  type StaffSalesRow, type DayBookRow, type SalesRegisterRow,
  type OrderTypeRow, type ReasonRow, type ZReadingRow, type OverviewTotals,
  type ActivityLogRow, type KitchenRow, type KitchenTotals,
  type WastageRow, type WastageTotals, type WastageLogPayload,
  type PosOutlet,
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

/** hex twins of PAYMENT_META colors — recharts / inline bar fills can't
 *  consume Tailwind classes */
const PAYMENT_HEX: Record<string, string> = {
  cash: '#10b981', card: '#14b8a6', wallet_bank: '#06b6d4',
  credit: '#f59e0b', room_charge: '#8b5cf6',
}

const CHART_COLORS = ['#f97316', '#10b981', '#14b8a6', '#8b5cf6', '#f59e0b', '#06b6d4', '#f43f5e', '#94a3b8']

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

/** minutes → "42m" / "1h 05m" — the bill-wise Duration column */
function fmtDuration(min: number): string {
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`
}

export function ReportsView({ active = true }: { active?: boolean }) {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  // PERF: the terminal observer stops polling while the Reports page is
  // hidden (PosModule keeps every page mounted) and refetches on activation
  const terminal = useTerminalData(pid, active)

  // Overview Dashboard is the landing report (user request — richer POS
  // reports); its natural window is the last 7 days, so that's the default
  // range too (a single-day trend chart is pointless).
  const [typeId, setTypeId] = React.useState<ReportTypeId>('overview')
  const [from, setFrom] = React.useState(isoStr(daysAgo(6)))
  const [to, setTo] = React.useState(todayStr())
  const [outletId, setOutletId] = React.useState('all')
  // detail filters (user request): server / order type / payment method —
  // applied to every report type on top of date range + outlet; the
  // activity-log swaps them for its own audit axes (user / action)
  const [server, setServer] = React.useState('all')
  const [orderType, setOrderType] = React.useState('all')
  const [paymentMethod, setPaymentMethod] = React.useState('all')
  const [activityUser, setActivityUser] = React.useState('all')
  const [activityAction, setActivityAction] = React.useState('all')

  // Log Wastage dialog (wastage sheet only) — POST /api/pos/wastage;
  // success invalidates the reports cache so the new row lands immediately
  const [wastageOpen, setWastageOpen] = React.useState(false)
  const wastageCreate = useWastageCreate(pid)

  const isDashboard = typeId === 'daily' || typeId === 'analyzer'
  // when a dashboard type is selected, park the report query on 'daily' so the
  // hook stays unconditional but disabled (useReportData skips type 'daily')
  const reportQ = useReportData(pid, {
    type: isDashboard ? 'daily' : typeId,
    from, to, outletId,
    server, orderType, paymentMethod,
    user: activityUser, action: activityAction,
  })

  const outlets = terminal.data?.outlets ?? []
  const activeType = ALL_REPORT_TYPES.find((t) => t.id === typeId)

  // server roster from the last response — scoped to outlet+date BEFORE the
  // server filter, so the dropdown options never collapse while filtering;
  // the active selection is kept visible even if it fell out of scope
  const serverOptions = React.useMemo(() => {
    const list = reportQ.data?.meta.servers ?? []
    return server !== 'all' && !list.includes(server) ? [...list, server] : list
  }, [reportQ.data?.meta.servers, server])

  // activity-log rosters — same non-collapsing treatment for users/actions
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
    const rows = reportCsv(typeId as ReportType, reportQ.data)
    downloadCsv(`pos-report-${typeId}-${from}-to-${to}.csv`, rows)
    toast.success(`${activeType?.label ?? 'Report'} exported — ${rows.length - 1} row(s)`)
  }

  /** Excel export (user request) — table types reuse the CSV builder;
   *  the overview dumps its full analytics payload as sectioned sheets. */
  async function exportExcel() {
    if (!reportQ.data) return
    const filename = `pos-report-${typeId}-${from}-to-${to}`
    try {
      if (typeId === 'overview') {
        const t = reportQ.data.totals as unknown as OverviewTotals
        const rows: (string | number | null)[][] = []
        const section = (title: string, header: string[], data: (string | number | null)[][]) => {
          rows.push([title], header, ...data, [])
        }
        section('KPIs', ['Metric', 'Value'], [
          ['Gross sales', t.kpis.grossSales], ['Discounts', t.kpis.discounts],
          ['Service charge', t.kpis.serviceCharge], ['VAT collected', t.kpis.vat],
          ['Net revenue', t.kpis.netRevenue], ['Total collected', t.kpis.totalCollected],
          ['Orders', t.kpis.orders], ['Average ticket', t.kpis.avgTicket],
          ['Covers', t.kpis.covers], ['Items sold', t.kpis.itemsSold],
        ])
        section('Daily trend', ['Date', 'BS date', 'Revenue', 'Orders', 'Net'],
          t.trend.map((r) => [r.date, r.bsDate, r.revenue, r.orders, r.net]))
        section('Order types', ['Type', 'Orders', 'Revenue', 'Covers', 'Avg ticket'],
          t.byOrderType.map((r) => [ORDER_TYPE_LABEL[r.orderType] ?? r.orderType, r.orders, r.revenue, r.covers, r.avgTicket]))
        section('Payment mix', ['Method', 'Transactions', 'Amount'],
          t.byPayment.map((r) => [PAYMENT_METHOD_MAP[r.method]?.label ?? r.method, r.count, r.amount]))
        section('Categories', ['Category', 'Quantity', 'Revenue'],
          t.byCategory.map((r) => [r.category, r.quantity, r.revenue]))
        section('Outlets', ['Outlet', 'Orders', 'Revenue'],
          t.byOutlet.map((r) => [r.outletName, r.orders, r.revenue]))
        section('Top items', ['Item', 'Quantity', 'Revenue'],
          t.topItems.map((r) => [r.name, r.quantity, r.revenue]))
        await exportToExcel(['Section', 'Detail'], rows, filename, {
          sheetName: 'Overview',
          title: `POS Overview — ${from} → ${to}`,
        })
      } else {
        const [headers, ...dataRows] = reportCsv(typeId as ReportType, reportQ.data)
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

        {/* detail filters (user request — richer reports): server / order
            type / payment method + quick range chips; hidden on the two
            dashboards that carry their own range semantics. The activity-log
            swaps the order-scoped trio for its audit axes: user + action. The
            wastage sheet is not order-scoped (no server/type filters), and
            the kitchen report is production-side (no payment filter — its
            tickets are pre-settlement). */}
        {!isDashboard && typeId !== 'activity-log' && typeId !== 'wastage' && (
          <>
            <Select value={server} onValueChange={setServer}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <Users className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Server" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All servers</SelectItem>
                {serverOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>

            <Select value={orderType} onValueChange={setOrderType}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <Utensils className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Order type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All order types</SelectItem>
                {Object.entries(ORDER_TYPE_LABEL).map(([v, label]) => (
                  <SelectItem key={v} value={v}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {typeId !== 'kitchen' && (
              <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                <SelectTrigger className="h-8 w-[150px] text-xs">
                  <Wallet className="size-3.5 shrink-0 text-muted-foreground" />
                  <SelectValue placeholder="Payment" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All payments</SelectItem>
                  {(['cash', 'card', 'wallet_bank', 'credit', 'room_charge'] as const).map((m) => (
                    <SelectItem key={m} value={m}>{PAYMENT_METHOD_MAP[m]?.label ?? m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        )}

        {typeId === 'activity-log' && (
          <>
            <Select value={activityUser} onValueChange={setActivityUser}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <History className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="User" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All users</SelectItem>
                {userOptions.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}
              </SelectContent>
            </Select>

            <Select value={activityAction} onValueChange={setActivityAction}>
              <SelectTrigger className="h-8 w-[170px] text-xs">
                <Activity className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {actionOptions.map((a) => (
                  <SelectItem key={a} value={a}>{posActionMeta(a).label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {/* quick range chips — on the overview view the panel carries its
            own chips next to the meta line, so these render only for the
            table reports (no duplication) */}
        {!isDashboard && typeId !== 'overview' && (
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
                    from === f && to === t ? 'border-orange-400 bg-orange-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}

        <div className="flex gap-1.5 lg:ml-auto">
          {typeId === 'wastage' && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setWastageOpen(true)}
            >
              <Trash2 className="size-3.5" /> Log Wastage
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={exportCsv}
            disabled={isDashboard || typeId === 'overview' || !reportQ.data || reportQ.data.rows.length === 0}
          >
            <Download className="size-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void exportExcel()}
            disabled={isDashboard || !reportQ.data || (typeId !== 'overview' && reportQ.data.rows.length === 0)}
          >
            <FileSpreadsheet className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      {/* ── content ── */}
      {typeId === 'daily' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <DailyPanel pid={pid} active={active} />
        </div>
      ) : typeId === 'analyzer' ? (
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <AnalyzerPanel pid={pid} range={from === to ? 'today' : '7d'} rangeLabel={from === to ? 'today' : `last 7 days (${from} → ${to})`} active={active} />
        </div>
      ) : typeId === 'overview' ? (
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
          outletName={outletId === 'all' ? 'All outlets' : outlets.find((o) => o.id === outletId)?.name ?? 'Outlet'}
        />
      )}

      {/* Log Wastage — writes a WastageLog row via POST /api/pos/wastage */}
      <LogWastageDialog
        open={wastageOpen}
        onOpenChange={setWastageOpen}
        outlets={outlets}
        busy={wastageCreate.isPending}
        onSubmit={(payload) => {
          wastageCreate.mutate(payload, {
            onSuccess: (data) => {
              toast.success(`Wastage logged — ${data.wastage.itemName} · ${fmt(data.wastage.value)}`)
              setWastageOpen(false)
            },
            onError: (err) => {
              toast.error(err instanceof Error ? err.message : 'Could not log wastage')
            },
          })
        }}
      />
    </div>
  )
}

// ─── Log Wastage dialog (wastage sheet's write-back) ──────────────

function LogWastageDialog({
  open, onOpenChange, outlets, busy, onSubmit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  outlets: PosOutlet[]
  busy: boolean
  onSubmit: (payload: WastageLogPayload) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Trash2 className="size-4 text-rose-600" /> Log wastage
          </DialogTitle>
          <DialogDescription className="text-xs">
            Records a kitchen / bar write-off on the wastage sheet. The loss value is
            quantity × unit cost and you are recorded as the reporter.
          </DialogDescription>
        </DialogHeader>
        {/* The form lives inside DialogContent — Radix unmounts the content on
            close, so every open starts from fresh initial state (no reset
            effect needed) while a failed submit keeps the typed values. */}
        <LogWastageForm
          outlets={outlets}
          busy={busy}
          onCancel={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  )
}

function LogWastageForm({
  outlets, busy, onCancel, onSubmit,
}: {
  outlets: PosOutlet[]
  busy: boolean
  onCancel: () => void
  onSubmit: (payload: WastageLogPayload) => void
}) {
  const [outletId, setOutletId] = React.useState('none')
  const [itemName, setItemName] = React.useState('')
  const [category, setCategory] = React.useState('food')
  const [quantity, setQuantity] = React.useState('')
  const [unit, setUnit] = React.useState('kg')
  const [unitCost, setUnitCost] = React.useState('')
  const [reason, setReason] = React.useState('spoilage')
  const [approvedBy, setApprovedBy] = React.useState('')
  const [notes, setNotes] = React.useState('')

  const qty = Number(quantity)
  const cost = Number(unitCost)
  const loss = Number.isFinite(qty) && Number.isFinite(cost) && qty > 0 && cost >= 0 ? qty * cost : 0
  const valid = itemName.trim().length > 0 && Number.isFinite(qty) && qty > 0 && Number.isFinite(cost) && cost >= 0

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!itemName.trim()) { toast.error('Item name is required'); return }
    if (!Number.isFinite(qty) || qty <= 0) { toast.error('Quantity must be greater than zero'); return }
    if (!Number.isFinite(cost) || cost < 0) { toast.error('A valid unit cost is required'); return }
    onSubmit({
      outletId: outletId !== 'none' ? outletId : undefined,
      itemName: itemName.trim(),
      category,
      quantity: qty,
      unit,
      unitCost: cost,
      reason,
      approvedBy: approvedBy.trim() || undefined,
      notes: notes.trim() || undefined,
    })
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-outlet">Outlet / store</Label>
          <Select value={outletId} onValueChange={setOutletId}>
            <SelectTrigger id="wastage-outlet" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Main Store (no outlet)</SelectItem>
              {outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-category">Category</Label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="wastage-category" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(WASTAGE_CATEGORY_META).map(([v, meta]) => (
                <SelectItem key={v} value={v}>{meta.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs" htmlFor="wastage-item">
          Item name <span className="text-rose-500">*</span>
        </Label>
        <Input
          id="wastage-item"
          value={itemName}
          onChange={(e) => setItemName(e.target.value)}
          placeholder="e.g. Chicken Breast"
          className="h-8 text-xs"
          autoFocus
        />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-quantity">
            Quantity <span className="text-rose-500">*</span>
          </Label>
          <Input
            id="wastage-quantity"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder="2.5"
            className="h-8 text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-unit">Unit</Label>
          <Select value={unit} onValueChange={setUnit}>
            <SelectTrigger id="wastage-unit" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(WASTAGE_UNIT_LABEL).map(([v, label]) => (
                <SelectItem key={v} value={v}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-unit-cost">
            Unit cost <span className="text-rose-500">*</span>
          </Label>
          <Input
            id="wastage-unit-cost"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={unitCost}
            onChange={(e) => setUnitCost(e.target.value)}
            placeholder="420"
            className="h-8 text-xs"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-reason">Reason</Label>
          <Select value={reason} onValueChange={setReason}>
            <SelectTrigger id="wastage-reason" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(WASTAGE_REASON_LABEL).map(([v, label]) => (
                <SelectItem key={v} value={v}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="wastage-approved">Approved by (optional)</Label>
          <Input
            id="wastage-approved"
            value={approvedBy}
            onChange={(e) => setApprovedBy(e.target.value)}
            placeholder="e.g. Chef Rajesh"
            className="h-8 text-xs"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs" htmlFor="wastage-notes">Notes (optional)</Label>
        <Textarea
          id="wastage-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Circumstances — walk-in cooler failure, over-prepped for the banquet…"
          rows={2}
          className="text-xs"
        />
      </div>

      <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 dark:border-rose-900 dark:bg-rose-950/40">
        <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">Loss value</span>
        <span className="text-xs font-bold tabular-nums text-rose-700 dark:text-rose-300">{fmt(loss)}</span>
      </div>

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
          disabled={busy || !valid}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
          Log wastage
        </Button>
      </DialogFooter>
    </form>
  )
}

// ─── Daily Summary (ported from SalesReportView) ──────────────────

function DailyPanel({ pid, active = true }: { pid: string | undefined; active?: boolean }) {
  const [date, setDate] = React.useState(todayStr())
  const { data, isLoading, isError, error, refetch } = useDailySales(pid, date, active)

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
                  <div key={t.name} className="flex items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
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

function AnalyzerPanel({ pid, range, rangeLabel, active = true }: { pid: string | undefined; range: 'today' | '7d'; rangeLabel: string; active?: boolean }) {
  const { data, isLoading, isError, error, refetch } = useAnalyzerData(pid, range, active)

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
                  <tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className={TH}>Server</th>
                    <th className={THR}>Orders</th>
                    <th className={THR}>Revenue</th>
                    <th className={THR}>Avg dine</th>
                  </tr>
                </thead>
                <tbody>
                  {k.byServer.map((s) => (
                    <tr key={s.serverName} className="border-b border-border last:border-0">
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
                  <tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className={TH}>Outlet</th>
                    <th className={THR}>Orders</th>
                    <th className={THR}>Revenue</th>
                    <th className={THR}>Avg dine</th>
                  </tr>
                </thead>
                <tbody>
                  {k.byOutlet.map((o) => (
                    <tr key={o.outletName} className="border-b border-border last:border-0">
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
                <tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground">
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
                  <tr key={o.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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

// ─── Overview Dashboard (range analytics with charts) ────────────

/** labeled horizontal bar list — payment mix / categories / outlets */
function StatBars({ rows, color = '#f97316' }: {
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
              {fmt(r.amount)} <span className="font-normal text-muted-foreground">({Math.round((r.amount / total) * 100)}%)</span>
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

const TIP_STYLE = {
  fontSize: 11,
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--card)',
  color: 'var(--card-foreground)',
} as const

function OverviewPanel({ data, isLoading, isError, error, onRetry, from, to, onRange }: {
  data: ReportResponse | undefined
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

  // keepPreviousData guard (user-visible crash fix): the app-wide QueryClient
  // keeps the previous query's data as placeholderData, so right after a
  // report-type switch this panel briefly receives the OLD report's response
  // (bill rows, order-type totals…). Validate the overview payload's shape
  // and keep the skeleton until the real fetch lands — casting a foreign
  // totals object crashed on `.trend.map`.
  const t = data?.type === 'overview' ? data.totals as unknown as OverviewTotals : undefined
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
  const pieData = t.byOrderType.map((r) => ({
    name: ORDER_TYPE_LABEL[r.orderType] ?? r.orderType,
    value: r.revenue,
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
                  from === f && to === tt ? 'border-orange-400 bg-orange-500 text-white' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
        <p className="ml-auto text-[11px] text-muted-foreground">
          {from} → {to} · closed &amp; refunded orders · refunds negate the payment mix · generated {fmtDateTime(data.meta.generatedAt)}
        </p>
      </div>

      {k.orders === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No sales in this range"
          description="Try a wider date range, another outlet, or clear the server / type / payment filters."
        />
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi icon={Wallet} label="Gross sales" value={fmt(k.grossSales)} accent="text-orange-600" />
            <Kpi icon={BadgePercent} label="Discounts" value={fmt(k.discounts)} accent="text-rose-600" />
            <Kpi icon={Percent} label="VAT collected" value={fmt(k.vat)} accent="text-teal-600" />
            <Kpi icon={TrendingUp} label="Net revenue" value={fmt(k.netRevenue)} accent="text-emerald-600" />
            <Kpi icon={Banknote} label="Total collected" value={fmt(k.totalCollected)} accent="text-amber-600" />
            <Kpi icon={Receipt} label="Orders" value={String(k.orders)} accent="text-violet-600" />
            <Kpi icon={BarChart3} label="Avg ticket" value={fmt(k.avgTicket)} accent="text-cyan-600" />
            <Kpi icon={Users} label="Covers" value={String(k.covers)} accent="text-fuchsia-600" sub={`${k.itemsSold} items sold`} />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* revenue trend */}
            <Card className="lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <TrendingUp className="size-4 text-muted-foreground" /> Revenue trend
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">daily revenue (area) with order count (line)</span>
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
                        formatter={(value, name) => [name === 'Revenue' && typeof value === 'number' ? fmt(value) : String(value), name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Area yAxisId="rev" type="monotone" dataKey="revenue" name="Revenue" stroke="#f97316" fill="#f97316" fillOpacity={0.12} strokeWidth={2} />
                      <Line yAxisId="cnt" type="monotone" dataKey="orders" name="Orders" stroke="#14b8a6" strokeWidth={2} dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* order-type donut */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Utensils className="size-4 text-muted-foreground" /> Order-type mix
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">share of revenue</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={pieData} dataKey="value" nameKey="name" innerRadius="52%" outerRadius="78%" paddingAngle={2} strokeWidth={0}>
                        {pieData.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                      </Pie>
                      <Tooltip
                        contentStyle={TIP_STYLE}
                        formatter={(value, name) => [typeof value === 'number' ? fmt(value) : String(value), name]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* hourly curve */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Clock className="size-4 text-muted-foreground" /> Sales by hour
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">aggregated over the range</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={t.hourly} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="hour" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval={1} tickFormatter={(h) => `${h}`} />
                      <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={52} tickFormatter={kFmt} />
                      <Tooltip
                        contentStyle={TIP_STYLE}
                        labelFormatter={(h) => `${h}:00 – ${h}:59`}
                        formatter={(value, name) => [typeof value === 'number' ? fmt(value) : String(value), name]}
                      />
                      <RBar dataKey="revenue" name="Revenue" fill="#f97316" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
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
                  label: PAYMENT_META[p.method]?.label ?? p.method,
                  sub: `${p.count} txn`,
                  amount: p.amount,
                  color: PAYMENT_HEX[p.method] ?? '#94a3b8',
                }))}
              />
            </Card>

            {/* categories */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Store className="size-4 text-muted-foreground" /> Sales by category
                </CardTitle>
              </CardHeader>
              <StatBars rows={t.byCategory.map((c, i) => ({
                label: c.category,
                sub: `×${c.quantity}`,
                amount: c.revenue,
                color: CHART_COLORS[i % CHART_COLORS.length],
              }))} />
            </Card>

            {/* top items */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <ChefHat className="size-4 text-muted-foreground" /> Top sellers
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">top 10</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {t.topItems.map((it, i) => (
                  <div key={it.name} className="flex items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
                    <span className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                      i === 0 ? 'bg-orange-500 text-white' : 'bg-muted text-muted-foreground',
                    )}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{it.name}</span>
                    <span className="text-muted-foreground">×{it.quantity}</span>
                    <span className="font-semibold">{fmt(it.revenue)}</span>
                  </div>
                ))}
                {t.topItems.length === 0 && <Empty label="No items sold" />}
              </CardContent>
            </Card>

            {/* outlets */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  <Store className="size-4 text-muted-foreground" /> Revenue by outlet
                </CardTitle>
              </CardHeader>
              <StatBars rows={t.byOutlet.map((o) => ({
                label: o.outletName,
                sub: `${o.orders} orders`,
                amount: o.revenue,
              }))} />
            </Card>
          </div>
        </>
      )}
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

  // keepPreviousData guard: on a type switch the query briefly carries the
  // previous report's response (same reason as OverviewPanel's guard) — wait
  // for the payload that matches this table instead of casting foreign rows.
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
      {data.meta.from} → {data.meta.to} · {outletName} · generated {fmtDateTime(data.meta.generatedAt)}
    </p>
  )

  switch (type) {
    case 'bill-wise': {
      const rows = data.rows as BillWiseRow[]
      const sum = (fn: (r: BillWiseRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const avgDuration = (data.totals.avgDuration as number) ?? 0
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
              <th className={THR}>Items</th>
              <th className={TH}>Payment</th>
              <th className={TH}>Settled By</th>
              <th className={THR}>Duration</th>
              <th className={THR}>Subtotal</th>
              <th className={THR}>Disc</th>
              <th className={THR}>Svc</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.billNo ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{fmtDateTime(r.settledAt ?? r.createdAt)}</td>
                <td className={TD}>{r.outletName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>
                  {ORDER_TYPE_LABEL[r.orderType] ?? r.orderType}{r.tableNumber ? ` · T${r.tableNumber}` : ''}
                </td>
                <td className={TD}>{r.guestName ?? '—'}</td>
                <td className={TD + ' text-muted-foreground'}>{r.serverName ?? '—'}</td>
                <td className={TD}><StatusBadge status={r.status} /></td>
                <td className={TDR}>{r.itemCount || '—'}</td>
                <td className={TD + ' text-muted-foreground'}>
                  {r.paymentMethods.length > 0
                    ? r.paymentMethods.map((m) => PAYMENT_METHOD_MAP[m]?.label ?? m).join(' + ')
                    : '—'}
                </td>
                <td className={TD + ' text-muted-foreground'}>{r.settledBy ?? '—'}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.durationMin != null ? fmtDuration(r.durationMin) : '—'}</td>
                <td className={TDR}>{fmt(r.subtotal)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR}>{r.serviceCharge > 0 ? fmt(r.serviceCharge) : '—'}</td>
                <td className={TDR}>{fmt(r.tax)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.total)}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={16} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={7}>{rows.length} bill(s)</td>
                <td className={TF}>{sum((r) => r.itemCount)}</td>
                <td className={TF} colSpan={2}></td>
                <td className={TF}>{avgDuration > 0 ? `avg ${fmtDuration(avgDuration)}` : ''}</td>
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
              <tr key={`${r.name}-${i}`} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={`${r.outletName}-${r.category}-${i}`} className="border-b border-border last:border-0 hover:bg-muted/40">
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

    case 'order-type': {
      const rows = data.rows as OrderTypeRow[]
      const sum = (fn: (r: OrderTypeRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Order Type</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Covers</th>
              <th className={THR}>Items</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Disc</th>
              <th className={THR}>Svc</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Net</th>
              <th className={THR}>Total</th>
              <th className={THR}>Avg Ticket</th>
              <th className={THR}>Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.orderType} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD + ' font-medium'}>
                  <span className="inline-flex items-center gap-1.5">
                    <Utensils className="size-3.5 text-muted-foreground" />
                    {ORDER_TYPE_LABEL[r.orderType] ?? r.orderType}
                  </span>
                </td>
                <td className={TDR}>{r.orders}</td>
                <td className={TDR}>{r.covers}</td>
                <td className={TDR}>{r.items}</td>
                <td className={TDR}>{fmt(r.gross)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR}>{r.serviceCharge > 0 ? fmt(r.serviceCharge) : '—'}</td>
                <td className={TDR}>{fmt(r.tax)}</td>
                <td className={TDR}>{fmt(r.net)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.total)}</td>
                <td className={TDR}>{fmt(r.avgTicket)}</td>
                <td className={TDR + ' text-muted-foreground'}>{r.pctOfRevenue}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={12} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF}>{rows.length} type(s)</td>
                <td className={TF}>{sum((r) => r.orders)}</td>
                <td className={TF}>{sum((r) => r.covers)}</td>
                <td className={TF}>{sum((r) => r.items)}</td>
                <td className={TF}>{fmt(sum((r) => r.gross))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.serviceCharge))}</td>
                <td className={TF}>{fmt(sum((r) => r.tax))}</td>
                <td className={TF}>{fmt(sum((r) => r.net))}</td>
                <td className={TF}>{fmt(sum((r) => r.total))}</td>
                <td className={TF}>{fmt(sum((r) => r.total) / Math.max(1, sum((r) => r.orders)))}</td>
                <td className={TF}>100%</td>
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
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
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

    case 'kitchen': {
      const rows = data.rows as KitchenRow[]
      const totals = data.totals as unknown as KitchenTotals
      const sum = (fn: (r: KitchenRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-orange-300 bg-orange-500/10 px-2.5 py-1 text-[11px] font-bold text-orange-600">
              {totals.orders} kitchen ticket{totals.orders === 1 ? '' : 's'}
            </span>
            <span className={chip}>{totals.kots} KOT round{totals.kots === 1 ? '' : 's'}</span>
            <span className={chip}>{totals.totalItems} items · avg {totals.avgItemsPerOrder}/ticket</span>
            {totals.cancelledKots > 0 && (
              <span className={chip}><span className="font-bold text-rose-600">{totals.cancelledKots}</span>{' '}cancelled KOT{totals.cancelledKots === 1 ? '' : 's'}</span>
            )}
            {totals.voidedOrders > 0 && (
              <span className={chip}><span className="font-bold text-rose-600">{totals.voidedOrders}</span>{' '}voided</span>
            )}
            <span className="ml-auto hidden text-[11px] font-semibold tabular-nums text-foreground sm:block">
              {fmt(totals.totalValue)} produced
            </span>
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <>
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b">
                <th className={TH}>KOT Ref</th>
                <th className={TH}>Bill</th>
                <th className={TH}>Outlet</th>
                <th className={TH}>Type / Table</th>
                <th className={TH}>Server</th>
                <th className={THR}>Items</th>
                <th className={TH}>Items Fired</th>
                <th className={THR}>Value</th>
                <th className={TH}>Fired At</th>
                <th className={TH}>Settled</th>
                <th className={TH}>Status</th>
                <th className={TH}>Cancel KOT</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className={TD + ' font-mono text-[11px] font-semibold'}>{r.kotRef ?? '—'}</td>
                  <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>{r.billNo ?? '—'}</td>
                  <td className={TD}>{r.outletName ?? '—'}</td>
                  <td className={TD + ' text-muted-foreground'}>
                    {ORDER_TYPE_LABEL[r.orderType] ?? r.orderType}{r.tableNumber ? ` · T${r.tableNumber}` : ''}
                  </td>
                  <td className={TD + ' text-muted-foreground'}>{r.serverName ?? '—'}</td>
                  <td className={TDR}>{r.itemCount || '—'}</td>
                  <td className={TD + ' max-w-[260px] truncate text-muted-foreground'} title={r.itemsPreview}>
                    {r.itemsPreview || '—'}
                  </td>
                  <td className={TDR + ' font-semibold'}>{fmt(r.value)}</td>
                  <td className={TD}>
                    <div className="tabular-nums">{fmtDateTime(r.firedAt)}</div>
                    {r.firedBs && <div className="text-[10px] text-muted-foreground">{r.firedBs} BS</div>}
                  </td>
                  <td className={TD + ' text-muted-foreground tabular-nums'}>{r.settledAt ? fmtDateTime(r.settledAt) : '—'}</td>
                  <td className={TD}><KotStatusBadge status={r.status} /></td>
                  <td className={TD}>
                    {r.cancelKotNo != null
                      ? <Badge variant="outline" className="text-[10px] text-rose-600">#{r.cancelKotNo}</Badge>
                      : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && <EmptyRow colSpan={12} />}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td className={TF} colSpan={5}>{rows.length} ticket(s) · {totals.kots} KOT round(s)</td>
                  <td className={TF}>{sum((r) => r.itemCount)}</td>
                  <td className={TF}>avg {totals.avgItemsPerOrder}</td>
                  <td className={TF}>{fmt(sum((r) => r.value))}</td>
                  <td className={TF} colSpan={2}></td>
                  <td className={TF + ' text-rose-600'}>{totals.voidedOrders > 0 ? `${totals.voidedOrders} voided` : ''}</td>
                  <td className={TF + ' text-rose-600'}>{totals.cancelledKots > 0 ? `${totals.cancelledKots} cancel KOT` : ''}</td>
                </tr>
              </tfoot>
            )}
          </table>
          {/* Top Kitchen Production — the byItem aggregate under the table */}
          {totals.byItem?.length > 0 && (
            <div className="border-t border-border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <ChefHat className="size-3.5" /> Top kitchen production
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                {totals.byItem.map((it, i) => (
                  <div key={it.item} className="flex items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
                    <span className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                      i === 0 ? 'bg-orange-500 text-white' : 'bg-muted text-muted-foreground',
                    )}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium" title={it.item}>{it.item}</span>
                    <span className="text-muted-foreground">×{it.quantity}</span>
                    <span className="font-semibold">{fmt(it.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>,
        header,
      )
    }

    case 'wastage': {
      const rows = data.rows as WastageRow[]
      const totals = data.totals as unknown as WastageTotals
      const sum = (fn: (r: WastageRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      const mini = 'min-w-0 rounded-xl border border-border bg-card p-2.5'
      // summary mini-tables above the sheet — by category / reason / outlet
      const header = (
        <div className="flex flex-col gap-2">
          <div className="grid gap-2 lg:grid-cols-3">
            <div className={mini}>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Loss by category</p>
              <div className="space-y-1">
                {totals.byCategory.map((c) => (
                  <div key={c.category} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate">{WASTAGE_CATEGORY_META[c.category]?.label ?? c.category}</span>
                    <span className="text-muted-foreground">×{c.count}</span>
                    <span className="font-semibold tabular-nums text-rose-600">{fmt(c.value)}</span>
                  </div>
                ))}
                {totals.byCategory.length === 0 && <p className="text-xs text-muted-foreground">No wastage recorded</p>}
              </div>
            </div>
            <div className={mini}>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Loss by reason</p>
              <div className="space-y-1">
                {totals.byReason.map((r) => (
                  <div key={r.reason} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate">{WASTAGE_REASON_LABEL[r.reason] ?? r.reason}</span>
                    <span className="text-muted-foreground">×{r.count}</span>
                    <span className="font-semibold tabular-nums text-rose-600">{fmt(r.value)}</span>
                  </div>
                ))}
                {totals.byReason.length === 0 && <p className="text-xs text-muted-foreground">No wastage recorded</p>}
              </div>
            </div>
            <div className={mini}>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Loss by outlet</p>
              <div className="space-y-1">
                {totals.byOutlet.map((o) => (
                  <div key={o.outlet} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate">{o.outlet}</span>
                    <span className="text-muted-foreground">×{o.count}</span>
                    <span className="font-semibold tabular-nums text-rose-600">{fmt(o.value)}</span>
                  </div>
                ))}
                {totals.byOutlet.length === 0 && <p className="text-xs text-muted-foreground">No wastage recorded</p>}
              </div>
            </div>
          </div>
          {metaBar}
        </div>
      )
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Logged At</th>
              <th className={TH}>Outlet</th>
              <th className={TH}>Item</th>
              <th className={TH}>Category</th>
              <th className={THR}>Qty</th>
              <th className={THR}>Unit Cost</th>
              <th className={THR}>Value</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Recorded By</th>
              <th className={TH}>Approved By</th>
              <th className={TH}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const cat = WASTAGE_CATEGORY_META[r.category]
              return (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className={TD}>
                    <div className="tabular-nums">{fmtDateTime(r.createdAt)}</div>
                    {r.bsDate && <div className="text-[10px] text-muted-foreground">{r.bsDate} BS</div>}
                  </td>
                  <td className={TD}>{r.outletName}</td>
                  <td className={TD + ' font-medium'}>{r.itemName}</td>
                  <td className={TD}>
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', cat?.tone ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                      {cat?.label ?? r.category}
                    </span>
                  </td>
                  <td className={TDR}>{r.quantity} {WASTAGE_UNIT_LABEL[r.unit] ?? r.unit}</td>
                  <td className={TDR + ' text-muted-foreground'}>{fmt(r.unitCost)}</td>
                  <td className={TDR + ' font-semibold text-rose-600'}>{fmt(r.value)}</td>
                  <td className={TD + ' text-muted-foreground'}>{WASTAGE_REASON_LABEL[r.reason] ?? r.reason}</td>
                  <td className={TD + ' text-muted-foreground'}>{r.recordedBy ?? '—'}</td>
                  <td className={TD + ' text-muted-foreground'}>{r.approvedBy ?? '—'}</td>
                  <td className={TD + ' max-w-[220px] truncate text-muted-foreground'} title={r.notes ?? undefined}>
                    {r.notes ?? '—'}
                  </td>
                </tr>
              )
            })}
            {rows.length === 0 && <EmptyRow colSpan={11} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={6}>{rows.length} entr{rows.length === 1 ? 'y' : 'ies'}</td>
                <td className={TF + ' text-rose-600'}>{fmt(sum((r) => r.value))}</td>
                <td className={TF} colSpan={4}></td>
              </tr>
            </tfoot>
          )}
        </table>,
        header,
      )
    }

    case 'reasons': {
      const rows = data.rows as ReasonRow[]
      const totalCount = rows.reduce((s, r) => s + r.count, 0)
      const totalAmount = rows.reduce((s, r) => s + r.amount, 0)
      const KIND_STYLE: Record<string, string> = {
        Discount: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
        Complimentary: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
        'Item Cancel': 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
        'Order Cancel': 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
        Void: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
        Refund: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
      }
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Kind</th>
              <th className={TH}>Reason</th>
              <th className={THR}>Count</th>
              <th className={THR}>Amount</th>
              <th className={THR}>Avg</th>
              <th className={THR}>% of Impact</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.kind}-${r.reason}-${i}`} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD}>
                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', KIND_STYLE[r.kind] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
                    {r.kind}
                  </span>
                </td>
                <td className={TD + ' max-w-[280px] truncate font-medium'}>{r.reason}</td>
                <td className={TDR}>{r.count}</td>
                <td className={TDR + ' font-semibold text-rose-600'}>{fmt(r.amount)}</td>
                <td className={TDR + ' text-muted-foreground'}>{fmt(r.amount / Math.max(1, r.count))}</td>
                <td className={TDR + ' text-muted-foreground'}>{totalAmount > 0 ? Math.round((r.amount / totalAmount) * 100) : 0}%</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={6} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={2}>{rows.length} reason(s)</td>
                <td className={TF}>{totalCount}</td>
                <td className={TF + ' text-rose-600'}>{fmt(totalAmount)}</td>
                <td className={TF}>{fmt(totalAmount / Math.max(1, totalCount))}</td>
                <td className={TF}>100%</td>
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
              <tr key={r.serverName} className="border-b border-border last:border-0 hover:bg-muted/40">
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
              <tr key={r.date} className="border-b border-border last:border-0 hover:bg-muted/40">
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

    case 'z-reading': {
      const rows = data.rows as ZReadingRow[]
      const sum = (fn: (r: ZReadingRow) => number) => rows.reduce((s, r) => s + fn(r), 0)
      return shell(
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b">
              <th className={TH}>Date (AD)</th>
              <th className={TH}>Date (BS)</th>
              <th className={TH}>Server</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Covers</th>
              <th className={THR}>Gross</th>
              <th className={THR}>Disc</th>
              <th className={THR}>VAT</th>
              <th className={THR}>Total</th>
              <th className={THR + ' text-emerald-600 dark:text-emerald-400'}>Cash</th>
              <th className={THR + ' text-teal-600 dark:text-teal-400'}>Card</th>
              <th className={THR + ' text-cyan-600 dark:text-cyan-400'}>Wallet</th>
              <th className={THR + ' text-amber-600 dark:text-amber-400'}>Credit</th>
              <th className={THR + ' text-violet-600 dark:text-violet-400'}>Room</th>
              <th className={THR + ' text-rose-600 dark:text-rose-400'}>Refunds</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.date}-${r.server}`} className="border-b border-border last:border-0 hover:bg-muted/40">
                <td className={TD + ' text-muted-foreground'}>{r.date}</td>
                <td className={TD}>{r.bsDate}</td>
                <td className={TD + ' font-medium'}>{r.server}</td>
                <td className={TDR}>{r.orders}</td>
                <td className={TDR}>{r.covers}</td>
                <td className={TDR}>{fmt(r.gross)}</td>
                <td className={TDR + ' text-rose-600'}>{r.discount > 0 ? `−${fmt(r.discount)}` : '—'}</td>
                <td className={TDR}>{fmt(r.tax)}</td>
                <td className={TDR + ' font-semibold'}>{fmt(r.total)}</td>
                <td className={TDR + ' text-emerald-600 dark:text-emerald-400'}>{r.cash > 0 ? fmt(r.cash) : '—'}</td>
                <td className={TDR + ' text-teal-600 dark:text-teal-400'}>{r.card > 0 ? fmt(r.card) : '—'}</td>
                <td className={TDR + ' text-cyan-600 dark:text-cyan-400'}>{r.wallet_bank > 0 ? fmt(r.wallet_bank) : '—'}</td>
                <td className={TDR + ' text-amber-600 dark:text-amber-400'}>{r.credit > 0 ? fmt(r.credit) : '—'}</td>
                <td className={TDR + ' text-violet-600 dark:text-violet-400'}>{r.room_charge > 0 ? fmt(r.room_charge) : '—'}</td>
                <td className={TDR + ' text-rose-600 dark:text-rose-400'}>{r.refunds > 0 ? `−${fmt(r.refunds)}` : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={15} />}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td className={TF} colSpan={3}>{rows.length} shift(s)</td>
                <td className={TF}>{sum((r) => r.orders)}</td>
                <td className={TF}>{sum((r) => r.covers)}</td>
                <td className={TF}>{fmt(sum((r) => r.gross))}</td>
                <td className={TF + ' text-rose-600'}>−{fmt(sum((r) => r.discount))}</td>
                <td className={TF}>{fmt(sum((r) => r.tax))}</td>
                <td className={TF}>{fmt(sum((r) => r.total))}</td>
                <td className={TF + ' text-emerald-600 dark:text-emerald-400'}>{fmt(sum((r) => r.cash))}</td>
                <td className={TF + ' text-teal-600 dark:text-teal-400'}>{fmt(sum((r) => r.card))}</td>
                <td className={TF + ' text-cyan-600 dark:text-cyan-400'}>{fmt(sum((r) => r.wallet_bank))}</td>
                <td className={TF + ' text-amber-600 dark:text-amber-400'}>{fmt(sum((r) => r.credit))}</td>
                <td className={TF + ' text-violet-600 dark:text-violet-400'}>{fmt(sum((r) => r.room_charge))}</td>
                <td className={TF + ' text-rose-600 dark:text-rose-400'}>−{fmt(sum((r) => r.refunds))}</td>
              </tr>
            </tfoot>
          )}
        </table>,
        metaBar,
      )
    }

    case 'activity-log': {
      const rows = data.rows as ActivityLogRow[]
      const totals = data.totals as {
        total: number; users: number; firstAt: string | null; lastAt: string | null
        byAction: Record<string, number>
      }
      // summary chips — total + users + the audit-relevant action counts
      // (only actions that actually occurred in range)
      const chipActions = [
        'order_opened', 'kot_issued', 'settled', 'item_cancelled', 'order_cancelled',
        'order_voided', 'order_refunded', 'comp_applied', 'discount_applied',
        'bill_reprinted', 'table_transferred', 'guest_updated',
      ].filter((a) => (totals.byAction?.[a] ?? 0) > 0)
      const chip = 'rounded-full border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground'
      const header = (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-orange-300 bg-orange-500/10 px-2.5 py-1 text-[11px] font-bold text-orange-600">
              {totals.total} action{totals.total === 1 ? '' : 's'}
            </span>
            <span className={chip}>{totals.users} user{totals.users === 1 ? '' : 's'}</span>
            {chipActions.map((a) => (
              <span key={a} className={chip}>
                <span className="font-bold text-foreground">{totals.byAction[a]}</span>{' '}{posActionMeta(a).label}
              </span>
            ))}
            {totals.firstAt && (
              <span className="ml-auto hidden text-[11px] text-muted-foreground sm:block">
                {fmtDateTime(totals.firstAt)} → {fmtDateTime(totals.lastAt)}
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
              <th className={TH}>Date & Time</th>
              <th className={TH}>User</th>
              <th className={TH}>Action</th>
              <th className={TH}>Details</th>
              <th className={TH}>Ref</th>
              <th className={TH}>Outlet</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const meta = posActionMeta(r.action)
              return (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className={TD}>
                    <div className="font-medium tabular-nums">{fmtDateTime(r.createdAt)}</div>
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
                  <td className={TD + ' font-mono text-[11px] text-muted-foreground'}>
                    {r.billNo ?? (r.tableNumber != null ? `T${r.tableNumber}` : '—')}
                  </td>
                  <td className={TD + ' text-muted-foreground'}>{r.outletName ?? '—'}</td>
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
                <tr key={`${r.sn}-${r.billNo ?? r.sn}`} className="border-b border-border last:border-0 hover:bg-muted/40">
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
        ['Bill No', 'Date', 'Outlet', 'Type', 'Table', 'Guest', 'Server', 'Status', 'Items', 'Payment', 'Settled By', 'Duration (min)', 'Subtotal', 'Discount', 'Service Charge', 'VAT', 'Total'],
        ...rows.map((r) => [
          r.billNo, fmtDateTime(r.settledAt ?? r.createdAt), r.outletName, r.orderType, r.tableNumber,
          r.guestName, r.serverName, r.status, r.itemCount,
          r.paymentMethods.map((m) => PAYMENT_METHOD_MAP[m]?.label ?? m).join(' + '),
          r.settledBy, r.durationMin, r.subtotal, r.discount, r.serviceCharge, r.tax, r.total,
        ]),
      ]
    }
    case 'activity-log': {
      const rows = data.rows as ActivityLogRow[]
      return [
        ['Date & Time (AD)', 'Date (BS)', 'User', 'Action', 'Details', 'Bill No', 'Table', 'Outlet'],
        ...rows.map((r) => [
          fmtDateTime(r.createdAt), r.bsDate, r.userName, posActionMeta(r.action).label,
          r.details, r.billNo, r.tableNumber != null ? `T${r.tableNumber}` : '', r.outletName,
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
    case 'order-type': {
      const rows = data.rows as OrderTypeRow[]
      return [
        ['Order Type', 'Orders', 'Covers', 'Items', 'Gross', 'Discount', 'Service Charge', 'VAT', 'Net', 'Total', 'Avg Ticket', '% Share'],
        ...rows.map((r) => [
          ORDER_TYPE_LABEL[r.orderType] ?? r.orderType, r.orders, r.covers, r.items,
          r.gross, r.discount, r.serviceCharge, r.tax, r.net, r.total, r.avgTicket, `${r.pctOfRevenue}%`,
        ]),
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
    case 'kitchen': {
      const rows = data.rows as KitchenRow[]
      return [
        ['KOT Ref', 'Bill No', 'Outlet', 'Type', 'Table', 'Server', 'Items', 'Items Fired', 'Value', 'Fired At', 'Date (BS)', 'Settled At', 'Status', 'Cancelled KOT'],
        ...rows.map((r) => [
          r.kotRef, r.billNo, r.outletName, ORDER_TYPE_LABEL[r.orderType] ?? r.orderType, r.tableNumber,
          r.serverName, r.itemCount, r.itemsPreview, r.value, fmtDateTime(r.firedAt), r.firedBs,
          r.settledAt ? fmtDateTime(r.settledAt) : null, ORDER_STATUS_LABEL[r.status] ?? r.status,
          r.cancelKotNo != null ? `#${r.cancelKotNo}` : null,
        ]),
      ]
    }
    case 'wastage': {
      const rows = data.rows as WastageRow[]
      return [
        ['Logged At', 'Date (BS)', 'Outlet', 'Item', 'Category', 'Quantity', 'Unit', 'Unit Cost', 'Value', 'Reason', 'Recorded By', 'Approved By', 'Notes'],
        ...rows.map((r) => [
          fmtDateTime(r.createdAt), r.bsDate, r.outletName, r.itemName,
          WASTAGE_CATEGORY_META[r.category]?.label ?? r.category, r.quantity, WASTAGE_UNIT_LABEL[r.unit] ?? r.unit,
          r.unitCost, r.value, WASTAGE_REASON_LABEL[r.reason] ?? r.reason, r.recordedBy, r.approvedBy, r.notes,
        ]),
      ]
    }
    case 'reasons': {
      const rows = data.rows as ReasonRow[]
      return [
        ['Kind', 'Reason', 'Count', 'Amount'],
        ...rows.map((r) => [r.kind, r.reason, r.count, r.amount]),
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
    case 'z-reading': {
      const rows = data.rows as ZReadingRow[]
      return [
        ['Date (AD)', 'Date (BS)', 'Server', 'Orders', 'Covers', 'Gross', 'Discount', 'VAT', 'Net', 'Total', 'Cash', 'Card', 'Wallet', 'Credit', 'Room', 'Refunds'],
        ...rows.map((r) => [
          r.date, r.bsDate, r.server, r.orders, r.covers, r.gross, r.discount, r.tax, r.net,
          r.total, r.cash, r.card, r.wallet_bank, r.credit, r.room_charge, r.refunds,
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

/** Kitchen Report status badge — unlike StatusBadge it also tones the
 *  pre-settlement kitchen statuses (open / in progress / ready / served). */
function KotStatusBadge({ status }: { status: string }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', KOT_STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>
      {ORDER_STATUS_LABEL[status] ?? status}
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
