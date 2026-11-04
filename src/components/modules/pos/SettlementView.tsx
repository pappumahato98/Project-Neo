'use client'

/**
 * SettlementView — the merged Settlement & Payments tab.
 *
 * Three inner tabs:
 *   • Pending         — open unpaid tickets waiting to be settled
 *   • Settled Bills   — reprint, resettle (unsettle → re-capture) or refund
 *   • Payment Records — the full PosPayment ledger (ported from PaymentsView)
 *
 * A KPI header strip summarises the day: open bills, settled today,
 * collected today (by ledger) and refunds issued today.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Banknote, CreditCard, Wallet, NotebookPen, BedDouble, Search, Loader2,
  Download, X, Undo2, ReceiptText, CalendarClock, User, Phone, Hash,
  Clock, CheckCircle2, RotateCcw, XCircle, Hourglass, Printer,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import { apiFetch } from '@/lib/api'
import {
  usePaymentsData, useBillsData, useTerminalData, usePosAction, downloadCsv, fmt,
  fmtDateTime, elapsedMinutes, PAYMENT_METHODS, PAYMENT_METHOD_MAP, ORDER_TYPE_LABEL,
  PAYMENT_STATUS_LABEL, paymentMethodOf,
  type PosOrder, type PosPayment, type PaymentFilters, type PaymentMethod,
} from './pos-data'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { BillPrintDialog } from './BillPrint'
import { PaymentSheet } from './PaymentSheet'

const METHOD_ICONS: Record<PaymentMethod, React.ElementType> = {
  cash: Banknote,
  card: CreditCard,
  wallet_bank: Wallet,
  credit: NotebookPen,
  room_charge: BedDouble,
}

const RANGES: { id: PaymentFilters['range']; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'all', label: 'All' },
]

const OPENISH = ['open', 'in_progress', 'ready', 'served']

function isToday(iso: string | null | undefined): boolean {
  if (!iso) return false
  return new Date(iso).toDateString() === new Date().toDateString()
}

type InnerTab = 'pending' | 'bills' | 'records'

export function SettlementView({ serverName }: { serverName?: string }) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const action = usePosAction(pid)

  const terminal = useTerminalData(pid)
  const todayBillsQ = useBillsData(pid, 'today', '')
  const kpiPaymentsQ = usePaymentsData(pid, {
    range: 'today', method: 'all', outletId: 'all', status: 'all', q: '',
  })

  const [innerTab, setInnerTab] = React.useState<InnerTab>('pending')

  // ── settled bills filters ──
  const [billsRange, setBillsRange] = React.useState<'today' | '7d' | '30d' | 'all'>('today')
  const [qInput, setQInput] = React.useState('')
  const [billsQ, setBillsQ] = React.useState('')
  React.useEffect(() => {
    const t = window.setTimeout(() => setBillsQ(qInput), 350)
    return () => window.clearTimeout(t)
  }, [qInput])
  const billsQry = useBillsData(pid, billsRange, billsQ)

  // ── dialogs ──
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)
  const [billOrder, setBillOrder] = React.useState<PosOrder | null>(null)
  const [billOpen, setBillOpen] = React.useState(false)
  const [reasonState, setReasonState] = React.useState<{ kind: 'cancel' | 'resettle' | 'refund'; order: PosOrder } | null>(null)

  const outlets = terminal.data?.outlets ?? []
  const inHouseGuests = terminal.data?.inHouseGuests ?? []
  const settings = terminal.data?.settings

  const openBills = React.useMemo(
    () =>
      (terminal.data?.openOrders ?? []).filter(
        (o) => o.paymentStatus === 'unpaid' && OPENISH.includes(o.status),
      ),
    [terminal.data?.openOrders],
  )
  const openValue = openBills.reduce((s, o) => s + o.totalAmount, 0)

  const todayBills = todayBillsQ.data?.bills ?? []
  const settledToday = todayBills.filter((o) => o.status !== 'refunded' && isToday(o.settledAt))
  const settledTodayValue = settledToday.reduce((s, o) => s + o.totalAmount, 0)
  const refundedToday = todayBills.filter(
    (o) => o.status === 'refunded' && (isToday(o.refundedAt) || isToday(o.settledAt)),
  )
  const kpiTotals = kpiPaymentsQ.data?.totals

  function settleOrder(order: PosOrder) {
    setPayOrder(order)
    setPayOpen(true)
  }

  function openBill(order: PosOrder) {
    setBillOrder(order)
    setBillOpen(true)
  }

  function logPrint(orderId: string, kind: 'print_bill' | 'print_kot') {
    action.mutate(
      { action: kind, orderId },
      { onError: (e: Error) => toast.error(e.message || 'Could not log the print') },
    )
  }

  function confirmReason(reason: string) {
    if (!reasonState) return
    const { kind, order } = reasonState
    if (kind === 'cancel') {
      action.mutate(
        { action: 'cancel_order', orderId: order.id, reason },
        {
          onSuccess: () => { toast.success(`Order cancelled — ${order.billNo ?? '#' + order.id.slice(-6)}`); setReasonState(null) },
          onError: (e: Error) => toast.error(e.message || 'Cancel failed'),
        },
      )
    } else if (kind === 'resettle') {
      action.mutate(
        { action: 'unsettle_order', orderId: order.id, reason },
        {
          onSuccess: (res) => {
            toast.success('Bill reopened — capture the new payment')
            setReasonState(null)
            // PaymentSheet must settle the UPDATED order (unpaid) returned by the API
            if (res.order) {
              setPayOrder(res.order)
              setPayOpen(true)
            }
          },
          onError: (e: Error) => toast.error(e.message || 'Reopen failed'),
        },
      )
    } else {
      action.mutate(
        { action: 'refund_order', orderId: order.id, reason },
        {
          onSuccess: () => { toast.success('Refund recorded — payments, folio and journal reversed'); setReasonState(null) },
          onError: (e: Error) => toast.error(e.message || 'Refund failed'),
        },
      )
    }
  }

  const bills = billsQry.data?.bills ?? []
  const busy = action.isPending

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── KPI strip ── */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {terminal.isLoading ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[74px] rounded-2xl" />)
        ) : (
          <>
            <StatCard icon={Clock} label="Open bills" value={String(openBills.length)} sub={`${fmt(openValue)} outstanding`} tone="text-amber-600" />
            <StatCard icon={CheckCircle2} label="Settled today" value={String(settledToday.length)} sub={`${fmt(settledTodayValue)} collected`} tone="text-emerald-600" />
            <StatCard icon={Wallet} label="Payments today" value={fmt(kpiTotals?.amount ?? 0)} sub={`${kpiTotals?.count ?? 0} payment record(s)`} tone="text-teal-600" />
            <StatCard icon={Undo2} label="Refunded today" value={String(refundedToday.length)} sub={refundedToday.length > 0 ? `${fmt(refundedToday.reduce((s, o) => s + o.totalAmount, 0))} reversed` : 'no refunds yet'} tone={refundedToday.length > 0 ? 'text-rose-600' : 'text-muted-foreground'} />
          </>
        )}
      </div>

      {/* ── inner tabs ── */}
      <Tabs value={innerTab} onValueChange={(v) => setInnerTab(v as InnerTab)} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="grid w-full grid-cols-3 sm:w-auto sm:inline-grid">
          <TabsTrigger value="pending" className="gap-1.5 px-2 text-xs sm:px-3">
            <Hourglass className="h-3.5 w-3.5 shrink-0" />
            Pending
            {openBills.length > 0 && (
              <Badge variant="secondary" className="ml-0.5 h-4 px-1 text-[9px]">{openBills.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="bills" className="gap-1.5 px-2 text-xs sm:px-3">
            <ReceiptText className="h-3.5 w-3.5 shrink-0" />
            Settled Bills
          </TabsTrigger>
          <TabsTrigger value="records" className="gap-1.5 px-2 text-xs sm:px-3">
            <Wallet className="h-3.5 w-3.5 shrink-0" />
            Payment Records
          </TabsTrigger>
        </TabsList>

        {/* ── Pending ── */}
        <TabsContent value="pending" className="mt-3 min-h-0 flex-1">
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pl-3 pr-3 font-semibold">Ticket</th>
                    <th className="py-2 pr-3 font-semibold">Items</th>
                    <th className="py-2 pr-3 font-semibold">Age</th>
                    <th className="py-2 pr-3 text-right font-semibold">Total</th>
                    <th className="hidden py-2 pr-3 font-semibold md:table-cell">Server</th>
                    <th className="py-2 pr-3 pl-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {openBills
                    .slice()
                    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
                    .map((o) => {
                      const mins = elapsedMinutes(o.createdAt)
                      const ageTone = mins < 15 ? 'text-emerald-600 dark:text-emerald-400' : mins < 30 ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'
                      return (
                        <tr key={o.id} className="border-b border-border/60 transition-colors last:border-0 hover:bg-muted/50">
                          <td className="py-2.5 pl-3 pr-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-semibold text-orange-700 dark:bg-orange-950 dark:text-orange-300">
                                {o.outletName ?? 'Outlet'}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {o.tableNumber ? `T${o.tableNumber}` : ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
                              </span>
                            </div>
                            {o.guestName && <p className="mt-0.5 max-w-[160px] truncate text-[10px] text-muted-foreground">{o.guestName}</p>}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">{o.items.filter((i) => i.status !== 'voided').length}</td>
                          <td className="py-2.5 pr-3">
                            <span className={cn('font-semibold tabular-nums', ageTone)}>{mins}m</span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{fmt(o.totalAmount)}</td>
                          <td className="hidden py-2.5 pr-3 text-muted-foreground md:table-cell">{o.serverName ?? '—'}</td>
                          <td className="py-2.5 pl-3 pr-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                className="h-7 gap-1 bg-orange-500 px-2.5 text-[11px] text-white hover:bg-orange-600"
                                onClick={() => settleOrder(o)}
                                disabled={busy}
                              >
                                <Wallet className="size-3" /> Settle
                              </Button>
                              <button
                                onClick={() => openBill(o)}
                                className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                                aria-label="Print bill"
                                title="Print bill"
                                disabled={busy}
                              >
                                <ReceiptText className="size-3" />
                              </button>
                              <button
                                onClick={() => setReasonState({ kind: 'cancel', order: o })}
                                className="rounded-md border border-border p-1.5 text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                                aria-label="Cancel order"
                                title="Cancel order"
                                disabled={busy}
                              >
                                <XCircle className="size-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  {openBills.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-muted-foreground">
                        <CheckCircle2 className="mx-auto mb-2 size-6 text-emerald-500 opacity-60" />
                        <p className="text-xs">All bills settled — nothing pending</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* ── Settled Bills ── */}
        <TabsContent value="bills" className="mt-3 min-h-0 flex-1">
          <div className="flex h-full min-h-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={billsRange} onValueChange={(v) => setBillsRange(v as 'today' | '7d' | '30d' | 'all')}>
                <SelectTrigger className="h-8 w-[130px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="7d">7 days</SelectItem>
                  <SelectItem value="30d">30 days</SelectItem>
                  <SelectItem value="all">All time</SelectItem>
                </SelectContent>
              </Select>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder="Bill no, guest, server…"
                  className="h-8 w-[210px] pl-8 text-xs"
                />
              </div>
              <Badge variant="outline" className="ml-auto gap-1 text-[11px]">
                {bills.length} bill{bills.length === 1 ? '' : 's'}
              </Badge>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                      <th className="py-2 pl-3 pr-3 font-semibold">Bill No</th>
                      <th className="py-2 pr-3 font-semibold">Time</th>
                      <th className="py-2 pr-3 font-semibold">Outlet</th>
                      <th className="hidden py-2 pr-3 font-semibold sm:table-cell">Table / Guest</th>
                      <th className="py-2 pr-3 text-right font-semibold">Total</th>
                      <th className="py-2 pr-3 font-semibold">Payment</th>
                      <th className="hidden py-2 pr-3 font-semibold md:table-cell">Flags</th>
                      <th className="py-2 pr-3 pl-3 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billsQry.isLoading ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-muted-foreground">
                          <Loader2 className="mx-auto size-5 animate-spin" />
                        </td>
                      </tr>
                    ) : (
                      bills.map((o) => {
                        const methodKey = ['paid_cash', 'paid_card', 'paid_wallet', 'paid_credit', 'room_charge'].includes(o.paymentStatus)
                          ? paymentMethodOf(o.paymentStatus)
                          : null
                        const badgeCls = methodKey
                          ? PAYMENT_METHOD_MAP[methodKey].badge
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        const canRefund = o.status === 'closed'
                        return (
                          <tr key={o.id} className="border-b border-border/60 transition-colors last:border-0 hover:bg-muted/50">
                            <td className="py-2.5 pl-3 pr-3 font-mono text-[11px] font-semibold">{o.billNo ?? '—'}</td>
                            <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">{fmtDateTime(o.settledAt)}</td>
                            <td className="py-2.5 pr-3">
                              <span className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-semibold text-orange-700 dark:bg-orange-950 dark:text-orange-300">
                                {o.outletName ?? 'Outlet'}
                              </span>
                            </td>
                            <td className="hidden py-2.5 pr-3 md:table-cell">
                              <span className="text-[11px]">
                                {o.tableNumber ? `T${o.tableNumber}` : ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
                              </span>
                              {o.guestName && <p className="max-w-[140px] truncate text-[10px] text-muted-foreground">{o.guestName}</p>}
                            </td>
                            <td className={cn('py-2.5 pr-3 text-right font-semibold tabular-nums', o.status === 'refunded' && 'line-through opacity-50')}>
                              {fmt(o.totalAmount)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={cn('inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold', badgeCls)}>
                                {PAYMENT_STATUS_LABEL[o.paymentStatus] ?? o.paymentStatus}
                              </span>
                              {o.status === 'refunded' && (
                                <Badge variant="outline" className="ml-1 text-[9px] text-rose-600">refunded</Badge>
                              )}
                            </td>
                            <td className="hidden py-2.5 pr-3 md:table-cell">
                              <div className="flex flex-wrap items-center gap-1">
                                {o.isComplimentary && (
                                  <Badge variant="outline" className="text-[9px] text-violet-600" title={o.compReason ?? undefined}>COMP</Badge>
                                )}
                                {(o.resettleCount ?? 0) > 0 && (
                                  <Badge variant="outline" className="text-[9px] text-amber-600">resettle ×{o.resettleCount}</Badge>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 pl-3 pr-3">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  onClick={() => openBill(o)}
                                  className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                                  aria-label="View bill"
                                  title="View / print bill"
                                  disabled={busy}
                                >
                                  <ReceiptText className="size-3" />
                                </button>
                                <button
                                  onClick={() => setReasonState({ kind: 'resettle', order: o })}
                                  className="rounded-md border border-border p-1.5 text-amber-600 transition-colors hover:bg-amber-50 dark:hover:bg-amber-950"
                                  aria-label="Resettle bill"
                                  title="Resettle — reopen and capture a new payment"
                                  disabled={busy || o.status !== 'closed'}
                                >
                                  <RotateCcw className="size-3" />
                                </button>
                                <button
                                  onClick={() => setReasonState({ kind: 'refund', order: o })}
                                  className="rounded-md border border-border p-1.5 text-fuchsia-500 transition-colors hover:bg-fuchsia-50 dark:hover:bg-fuchsia-950"
                                  aria-label="Refund bill"
                                  title="Refund this bill"
                                  disabled={busy || !canRefund}
                                >
                                  <Undo2 className="size-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                    {!billsQry.isLoading && bills.length === 0 && (
                      <tr>
                        <td colSpan={8}>
                          {billsRange !== 'today' || billsQ ? (
                            // ⑥ No Search Results — range/search matched nothing
                            <NoResultsState
                              query={billsQ}
                              searchLabel="settled bills"
                              filterNote={`Range: ${billsRange}`}
                              onClear={() => { setBillsRange('today'); setBillsQ('') }}
                            />
                          ) : (
                            // ① Empty State — nothing settled today yet
                            <EmptyState
                              icon={ReceiptText}
                              title="No bills settled today"
                              description="Settled tickets appear here for reprint, unsettle and resettle."
                            />
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ── Payment Records (ported from PaymentsView) ── */}
        <TabsContent value="records" className="mt-3 min-h-0 flex-1">
          <PaymentRecordsTab pid={pid} action={action} />
        </TabsContent>
      </Tabs>

      {/* ── shared dialogs ── */}
      <PaymentSheet
        open={payOpen}
        onOpenChange={(v) => { setPayOpen(v); if (!v) setPayOrder(null) }}
        order={payOrder}
        inHouseGuests={inHouseGuests}
        presetGuest={null}
        busy={busy}
        cashierName={serverName}
        onViewPayments={() => { setPayOpen(false); setInnerTab('records') }}
        onNewSale={() => navigateTo('pos', 'terminal')}
        onSettle={(payload, onSuccess) =>
          action.mutate(payload, {
            onSuccess: (res) => { onSuccess(res); toast.success('Bill settled — payment recorded in the ledger') },
            onError: (e: Error) => toast.error(e.message || 'Settlement failed'),
          })
        }
      />

      <BillPrintDialog
        open={billOpen}
        onOpenChange={(v) => { setBillOpen(v); if (!v) setBillOrder(null) }}
        order={billOrder}
        settings={settings}
        outletType={billOrder ? outlets.find((o) => o.id === billOrder.outletId)?.type ?? null : null}
        mode="bill"
        onPrinted={() => { if (billOrder) logPrint(billOrder.id, 'print_bill') }}
      />

      <ReasonDialog
        state={reasonState}
        busy={busy}
        onClose={() => setReasonState(null)}
        onConfirm={confirmReason}
      />
    </div>
  )
}

// ─── Payment Records tab (ported from PaymentsView) ───────────────

type PosAction = ReturnType<typeof usePosAction>

function PaymentRecordsTab({ pid, action }: { pid: string | undefined; action: PosAction }) {
  const [filters, setFilters] = React.useState<PaymentFilters>({
    range: 'today', method: 'all', outletId: 'all', status: 'all', q: '',
  })
  const [qInput, setQInput] = React.useState('')
  const [selected, setSelected] = React.useState<PosPayment | null>(null)

  // debounce search
  React.useEffect(() => {
    const t = window.setTimeout(() => setFilters((f) => ({ ...f, q: qInput })), 350)
    return () => window.clearTimeout(t)
  }, [qInput])

  const { data, isLoading, isError, error, refetch } = usePaymentsData(pid, filters)
  const payments = data?.payments ?? []
  const outlets = data?.outlets ?? []
  const totals = data?.totals

  // ⑥ No-Results helper — any filter/search off its default?
  const filtersActive =
    filters.range !== 'today' || filters.method !== 'all' ||
    filters.outletId !== 'all' || filters.status !== 'all' || !!filters.q.trim()

  function exportCsv() {
    const rows: (string | number | null | undefined)[][] = [
      ['Time', 'Receipt', 'Outlet', 'Method', 'Amount', 'Tendered', 'Change', 'Reference', 'Customer / Card', 'Cashier', 'Status'],
      ...payments.map((p) => [
        new Date(p.createdAt).toLocaleString(),
        p.order ? p.order.id.slice(-8).toUpperCase() : p.orderId.slice(-8).toUpperCase(),
        p.order?.outletName ?? '',
        PAYMENT_METHOD_MAP[p.method]?.label ?? p.method,
        p.amount,
        p.tenderedAmount ?? '',
        p.changeAmount ?? '',
        [p.provider, p.referenceNo, p.authCode].filter(Boolean).join(' ') || null,
        p.customerName ?? (p.cardLast4 ? `${p.cardType ?? 'Card'} ****${p.cardLast4}` : null),
        p.receivedBy ?? '',
        p.status,
      ]),
    ]
    downloadCsv(`pos-payments-${filters.range}-${new Date().toISOString().slice(0, 10)}.csv`, rows)
    toast.success(`Exported ${payments.length} payment record(s)`)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── filter bar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-border">
          {RANGES.map((r) => (
            <button
              key={r.id}
              onClick={() => setFilters((f) => ({ ...f, range: r.id }))}
              className={cn(
                'px-3 py-1.5 text-xs font-medium transition-colors',
                filters.range === r.id ? 'bg-foreground text-background' : 'bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setFilters((f) => ({ ...f, method: 'all' }))}
            className={cn(
              'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
              filters.method === 'all'
                ? 'border-orange-400 bg-orange-500 text-white'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            All methods
          </button>
          {PAYMENT_METHODS.map((m) => {
            const Icon = METHOD_ICONS[m.id]
            const active = filters.method === m.id
            return (
              <button
                key={m.id}
                onClick={() => setFilters((f) => ({ ...f, method: active ? 'all' : m.id }))}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  active
                    ? 'border-orange-400 bg-orange-500 text-white'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3" /> {m.short}
              </button>
            )
          })}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select value={filters.status} onValueChange={(v) => setFilters((f) => ({ ...f, status: v }))}>
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
              <SelectItem value="unsettled">Unsettled</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filters.outletId} onValueChange={(v) => setFilters((f) => ({ ...f, outletId: v }))}>
            <SelectTrigger className="h-8 w-[150px] text-xs">
              <SelectValue placeholder="Outlet" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All outlets</SelectItem>
              {outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Search reference, guest, cashier…"
              className="h-8 w-[210px] pl-8 text-xs"
            />
          </div>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={exportCsv} disabled={payments.length === 0}>
            <Download className="size-3.5" /> CSV
          </Button>
        </div>
      </div>

      {/* ── method totals strip ── */}
      {totals && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-orange-200 bg-gradient-to-br from-orange-50 to-amber-50/50 p-3 dark:border-orange-900 dark:from-orange-950/40 dark:to-amber-950/20">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-orange-700/70 dark:text-orange-300/70">Collected</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-orange-700 dark:text-orange-300">{fmt(totals.amount)}</p>
            <p className="text-[10px] text-orange-700/60 dark:text-orange-300/60">{totals.count} payment record(s)</p>
          </div>
          {PAYMENT_METHODS.map((m) => {
            const stat = totals.byMethod.find((x) => x.method === m.id)
            const Icon = METHOD_ICONS[m.id]
            return (
              <div key={m.id} className="rounded-xl border border-border bg-card p-3 shadow-sm">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <Icon className={cn('size-3.5', m.id === 'cash' && 'text-emerald-500', m.id === 'card' && 'text-teal-500', m.id === 'wallet_bank' && 'text-cyan-500', m.id === 'credit' && 'text-amber-500', m.id === 'room_charge' && 'text-violet-500')} />
                  {m.label}
                </div>
                <p className="mt-0.5 text-lg font-bold tabular-nums">{fmt(stat?.amount ?? 0)}</p>
                <p className="text-[10px] text-muted-foreground">{stat?.count ?? 0} record(s)</p>
              </div>
            )
          })}
        </div>
      )}

      {/* ── ledger table ── */}
      {isError ? (
        // ③ Error State — payments ledger failed to load
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
          retryLabel="Reload ledger"
        />
      ) : isLoading ? (
        // ② Loading State — table skeletons matching the ledger layout
        <LoadingState variant="table" rows={6} columns={5} className="rounded-2xl border bg-card p-3" />
      ) : (
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <ScrollArea className="h-full">
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-semibold">Time</th>
                  <th className="py-2 pr-3 font-semibold">Receipt</th>
                  <th className="py-2 pr-3 font-semibold">Outlet</th>
                  <th className="py-2 pr-3 font-semibold">Method</th>
                  <th className="py-2 pr-3 text-right font-semibold">Amount</th>
                  <th className="hidden py-2 pr-3 text-right font-semibold sm:table-cell">Tendered / Change</th>
                  <th className="hidden py-2 pr-3 font-semibold md:table-cell">Cashier</th>
                  <th className="py-2 pl-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const Meta = PAYMENT_METHOD_MAP[p.method]
                  const Icon = METHOD_ICONS[p.method] ?? ReceiptText
                  const detail =
                    p.method === 'card' ? [p.cardType, p.cardLast4 ? `••••${p.cardLast4}` : null].filter(Boolean).join(' ')
                    : p.method === 'wallet_bank' ? [p.provider, p.referenceNo].filter(Boolean).join(' · ')
                    : p.method === 'credit' ? p.customerName
                    : p.method === 'room_charge' ? 'Guest folio'
                    : p.tenderedAmount ? `change ${fmt(p.changeAmount ?? 0)}` : 'exact'
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setSelected(p)}
                      className="cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-muted/50"
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">
                        {new Date(p.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        <span className="ml-1.5 hidden text-[10px] opacity-70 lg:inline">
                          {new Date(p.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold">
                        #{p.order ? p.order.id.slice(-8).toUpperCase() : p.orderId.slice(-8).toUpperCase()}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="font-medium">{p.order?.outletName ?? '—'}</span>
                        <span className="ml-1.5 text-[10px] text-muted-foreground">
                          {p.order ? (ORDER_TYPE_LABEL[p.order.orderType] ?? '') + (p.order.tableNumber ? ` T${p.order.tableNumber}` : '') : ''}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium', Meta?.badge)}>
                          <Icon className="size-3" /> {Meta?.label ?? p.method}
                        </span>
                        {detail && <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-muted-foreground">{detail}</p>}
                      </td>
                      <td className={cn('py-2.5 pr-3 text-right font-semibold tabular-nums', p.status === 'refunded' && 'line-through opacity-50')}>
                        {fmt(p.amount)}
                      </td>
                      <td className="hidden py-2.5 pr-3 text-right text-[11px] tabular-nums text-muted-foreground sm:table-cell">
                        {p.tenderedAmount != null ? (
                          <>
                            {fmt(p.tenderedAmount)} <span className="text-emerald-600">→ {fmt(p.changeAmount ?? 0)}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="hidden py-2.5 pr-3 text-muted-foreground md:table-cell">{p.receivedBy ?? '—'}</td>
                      <td className="py-2.5 pl-3">
                        {p.status === 'refunded' ? (
                          <Badge variant="outline" className="text-[10px] text-rose-600">refunded</Badge>
                        ) : p.status === 'unsettled' ? (
                          <Badge variant="outline" className="text-[10px] text-amber-600">unsettled</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-emerald-600">completed</Badge>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={8}>
                      {filtersActive ? (
                        // ⑥ No Search Results — filters/search matched nothing
                        <NoResultsState
                          query={filters.q}
                          searchLabel="payment records"
                          filterNote={`${filters.range !== 'all' ? `Range: ${filters.range}` : ''}${filters.method !== 'all' ? ` · Method: ${filters.method}` : ''}${filters.outletId !== 'all' ? ` · Outlet filter on` : ''}${filters.status !== 'all' ? ` · Status: ${filters.status}` : ''}`.replace(/^ · /, '')}
                          onClear={() => {
                            setFilters({ range: 'today', method: 'all', outletId: 'all', status: 'all', q: '' })
                            setQInput('')
                          }}
                        />
                      ) : (
                        // ① Empty State — no payments recorded today yet
                        <EmptyState
                          icon={ReceiptText}
                          title="No payments recorded yet"
                          description="Settle a ticket in the Pending tab — every settlement method lands here as a tracked record."
                        />
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </ScrollArea>
        </section>
      )}

      <PaymentDetailDialog
        payment={selected}
        onClose={() => setSelected(null)}
        onRefund={(orderId, reason) =>
          action.mutate(
            { action: 'refund_order', orderId, reason },
            {
              onSuccess: () => {
                toast.success('Order refunded — payments, folio and journal reversed')
                setSelected(null)
              },
              onError: (e: Error) => toast.error(e.message || 'Refund failed'),
            },
          )
        }
        refundBusy={action.isPending}
      />
    </div>
  )
}

// ─── payment detail dialog (ported from PaymentsView) ─────────────

function PaymentDetailDialog({
  payment, onClose, onRefund, refundBusy,
}: {
  payment: PosPayment | null
  onClose: () => void
  onRefund: (orderId: string, reason: string) => void
  refundBusy: boolean
}) {
  const [allOfOrder, setAllOfOrder] = React.useState<PosPayment[]>([])
  const [loading, setLoading] = React.useState(false)
  const [refundOpen, setRefundOpen] = React.useState(false)
  const [reason, setReason] = React.useState('')

  React.useEffect(() => {
    if (!payment) return
    let cancelled = false
    setLoading(true)
    setRefundOpen(false)
    setReason('')
    // fetch every payment line of this order (split settlements)
    apiFetch<{ payments: PosPayment[] }>(`/api/pos?view=payments&orderId=${payment.orderId}&range=all&method=all&status=all&outletId=all`)
      .then((res) => { if (!cancelled) setAllOfOrder(res.payments) })
      .catch(() => { if (!cancelled) setAllOfOrder([payment]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [payment])

  if (!payment) return null
  const order = payment.order
  const Meta = PAYMENT_METHOD_MAP[payment.method]
  const refunded = payment.status === 'refunded'
  const canRefund = order?.status === 'closed'

  return (
    <Dialog open={!!payment} onOpenChange={(v) => { if (!v && !refundBusy) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Payment record
            {refunded && <Badge variant="outline" className="text-[10px] text-rose-600">refunded</Badge>}
          </DialogTitle>
          <DialogDescription>
            Receipt #{(order?.id ?? payment.orderId).slice(-8).toUpperCase()}
            {order ? ` · ${order.outletName ?? ''} · ${ORDER_TYPE_LABEL[order.orderType] ?? ''}${order.tableNumber ? ` · Table ${order.tableNumber}` : ''}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-xl bg-gradient-to-br from-orange-50 to-amber-50/60 p-4 text-center dark:from-orange-950/40 dark:to-amber-950/20">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-orange-700/70 dark:text-orange-300/70">
              {refunded ? 'Refunded amount' : 'Paid'}
            </p>
            <p className="text-2xl font-bold tabular-nums text-orange-700 dark:text-orange-300">{fmt(payment.amount)}</p>
            <span className={cn('mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium', Meta?.badge)}>
              {Meta?.label ?? payment.method}
            </span>
          </div>

          {/* method-specific details */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-border p-3 text-[11px]">
            <Detail icon={CalendarClock} label="Time" value={new Date(payment.createdAt).toLocaleString()} wide />
            {payment.tenderedAmount != null && <Detail label="Cash received" value={fmt(payment.tenderedAmount)} />}
            {payment.changeAmount != null && <Detail label="Change given" value={fmt(payment.changeAmount)} accent />}
            {payment.cardType && <Detail label="Card" value={`${payment.cardType}${payment.cardLast4 ? ` ••••${payment.cardLast4}` : ''}`} />}
            {payment.authCode && <Detail icon={Hash} label="Auth code" value={payment.authCode} />}
            {payment.provider && <Detail label="Provider" value={payment.provider} />}
            {payment.referenceNo && <Detail label="Reference" value={payment.referenceNo} />}
            {payment.customerName && <Detail icon={User} label="Customer" value={payment.customerName} />}
            {payment.customerPhone && <Detail icon={Phone} label="Phone" value={payment.customerPhone} />}
            {payment.dueDate && <Detail label="Due date" value={new Date(payment.dueDate).toLocaleDateString()} />}
            {payment.method === 'room_charge' && <Detail icon={BedDouble} label="Charged to" value="Guest folio" />}
            {payment.receivedBy && <Detail label="Cashier" value={payment.receivedBy} />}
          </div>

          {/* order items */}
          {order && order.items.length > 0 && (
            <div className="rounded-lg border border-border p-3">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Order</p>
              {order.items.map((i, idx) => (
                <div key={idx} className="flex justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate"><span className="font-semibold">{i.quantity}×</span> {i.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{fmt(i.totalPrice)}</span>
                </div>
              ))}
              <Separator className="my-1.5" />
              <div className="flex justify-between text-[11px] font-semibold">
                <span>Ticket total {order.discountAmount > 0 && <span className="font-normal text-muted-foreground">(disc −{fmt(order.discountAmount)})</span>}</span>
                <span className="tabular-nums">{fmt(order.totalAmount)}</span>
              </div>
            </div>
          )}

          {/* split payments of the same order */}
          {loading ? (
            <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" /> loading split lines…
            </p>
          ) : allOfOrder.length > 1 ? (
            <div className="rounded-lg border border-border p-3">
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Split settlement — {allOfOrder.length} payments</p>
              {allOfOrder.map((p) => {
                const M = PAYMENT_METHOD_MAP[p.method]
                return (
                  <div key={p.id} className={cn('flex justify-between gap-2 text-[11px]', p.id === payment.id && 'font-semibold', p.status === 'refunded' && 'line-through opacity-50')}>
                    <span>{M?.label ?? p.method}{p.status === 'refunded' ? ' (refunded)' : ''}</span>
                    <span className="tabular-nums">{fmt(p.amount)}</span>
                  </div>
                )
              })}
            </div>
          ) : null}

          {!refunded && canRefund ? (
            refundOpen ? (
              <div className="space-y-1.5">
                <Label className="text-xs">Refund reason *</Label>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. duplicate charge, guest complaint…" className="min-h-16 text-xs" />
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setRefundOpen(false)} disabled={refundBusy}>Cancel</Button>
                  <Button
                    size="sm"
                    className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700"
                    disabled={refundBusy || !reason.trim()}
                    onClick={() => onRefund(payment.orderId, reason.trim())}
                  >
                    {refundBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}
                    Confirm refund — {fmt(payment.order?.totalAmount ?? payment.amount)}
                  </Button>
                </div>
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Reverses all payment records of this order, the folio transaction (room charges), the accounting journal
                  (DR Revenue + VAT / CR payment accounts) and restores recipe-linked inventory.
                </p>
              </div>
            ) : (
              <Button variant="outline" size="sm" className="w-full gap-1.5 text-rose-600 hover:text-rose-700" onClick={() => setRefundOpen(true)}>
                <Undo2 className="size-3.5" /> Refund this order
              </Button>
            )
          ) : null}
          {refunded && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              This payment was refunded — the reversal journal and (if charged to a room) the folio credit are posted.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={refundBusy}>
            <X className="size-3.5" /> Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── reason dialog (cancel / resettle / refund) ───────────────────

function ReasonDialog({
  state, busy, onClose, onConfirm,
}: {
  state: { kind: 'cancel' | 'resettle' | 'refund'; order: PosOrder } | null
  busy: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = React.useState('')
  React.useEffect(() => { if (state) setReason('') }, [state])
  if (!state) return null

  const meta = {
    cancel: {
      title: 'Cancel order',
      desc: 'Cancelling removes the open ticket from service. Reason is kept in the audit trail.',
      btn: 'Cancel order',
      cls: 'bg-rose-600 text-white hover:bg-rose-700',
    },
    resettle: {
      title: 'Resettle bill',
      desc: 'Reopens this settled bill as an unpaid ticket so you can capture a new payment. The previous payment records are reversed.',
      btn: 'Reopen bill',
      cls: 'bg-amber-600 text-white hover:bg-amber-700',
    },
    refund: {
      title: 'Refund bill',
      desc: 'Marks this settled bill as refunded — payment records, folio transaction and journal are reversed.',
      btn: 'Record refund',
      cls: 'bg-fuchsia-600 text-white hover:bg-fuchsia-700',
    },
  }[state.kind]

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{meta.title}</DialogTitle>
          <DialogDescription>
            {meta.desc} {state.order.billNo ?? '#' + state.order.id.slice(-6)} — {fmt(state.order.totalAmount)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label className="text-xs">Reason *</Label>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. wrong amount captured, guest dispute…"
            className="min-h-16 text-xs"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            className={meta.cls}
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} {meta.btn}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── small pieces ─────────────────────────────────────────────────

function StatCard({ icon: Icon, label, value, sub, tone }: {
  icon: React.ElementType
  label: string
  value: string
  sub: string
  tone: string
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', tone)} /> {label}
      </div>
      <p className="mt-1 text-lg font-bold tabular-nums">{value}</p>
      <p className="truncate text-[10px] text-muted-foreground">{sub}</p>
    </div>
  )
}

function Detail({ icon: Icon, label, value, accent, wide }: { icon?: React.ElementType; label: string; value: string; accent?: boolean; wide?: boolean }) {
  return (
    <div className={cn('flex items-center gap-1.5', wide && 'col-span-2')}>
      {Icon && <Icon className="size-3 shrink-0 text-muted-foreground" />}
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('ml-auto text-right font-medium', accent && 'text-emerald-600')}>{value}</span>
    </div>
  )
}
