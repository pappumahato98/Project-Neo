'use client'

/**
 * SettlementView — the Settlement tab (cash-up).
 *
 * Two inner tabs:
 *   • Pending         — open unpaid tickets waiting to be settled
 *   • Settled Bills   — reprint, resettle (unsettle → re-capture) or refund
 *
 * The payment records ledger now lives in its own top-level Payments tab
 * (PaymentsView) — the PaymentSheet's “View payments” jumps there.
 *
 * A KPI header strip summarises the day: open bills, settled today,
 * collected today (by ledger) and refunds issued today.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Wallet, Search, Loader2,
  Undo2, ReceiptText,
  Clock, CheckCircle2, RotateCcw, XCircle, Hourglass,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { EmptyState, ErrorState, NoResultsState } from '@/components/shared/states'
import {
  usePaymentsData, useBillsData, useTerminalData, usePosAction, fmt,
  fmtDateTime, elapsedMinutes, PAYMENT_METHOD_MAP, ORDER_TYPE_LABEL,
  PAYMENT_STATUS_LABEL, paymentMethodOf,
  type PosOrder,
} from './pos-data'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { BillPrintDialog } from './BillPrint'
import { PaymentSheet } from './PaymentSheet'

const OPENISH = ['open', 'in_progress', 'ready', 'served']

function isToday(iso: string | null | undefined): boolean {
  if (!iso) return false
  return new Date(iso).toDateString() === new Date().toDateString()
}

type InnerTab = 'pending' | 'bills'

export function SettlementView({ serverName, active = true }: { serverName?: string; active?: boolean }) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const action = usePosAction(pid)

  // PERF: all three polls stop while the Settlement page is hidden
  // (PosModule keeps every page mounted); the active flip refetches
  const terminal = useTerminalData(pid, active)
  const todayBillsQ = useBillsData(pid, 'today', '', active)
  const kpiPaymentsQ = usePaymentsData(pid, {
    range: 'today', method: 'all', outletId: 'all', status: 'all', q: '',
  }, active)

  const [innerTab, setInnerTab] = React.useState<InnerTab>('pending')

  // ── settled bills filters ──
  const [billsRange, setBillsRange] = React.useState<'today' | '7d' | '30d' | 'all'>('today')
  const [qInput, setQInput] = React.useState('')
  const [billsQ, setBillsQ] = React.useState('')
  React.useEffect(() => {
    const t = window.setTimeout(() => setBillsQ(qInput), 350)
    return () => window.clearTimeout(t)
  }, [qInput])
  const billsQry = useBillsData(pid, billsRange, billsQ, active)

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
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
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
        <TabsList className="grid w-full grid-cols-2 sm:w-auto sm:inline-grid">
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
        </TabsList>

        {/* ── Pending ── */}
        <TabsContent value="pending" className="mt-3 min-h-0 flex-1">
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl bg-card shadow-sm">
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground">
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
                                {o.tableNumber != null
                                  ? `T${o.tableNumber}`
                                  : o.orderType === 'dine_in'
                                    ? 'no table'
                                    : ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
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

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-sm">
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground">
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
        onViewPayments={() => { setPayOpen(false); navigateTo('pos', 'payments') }}
        onNewSale={() => navigateTo('pos', 'terminal')}
        onGenerateBill={(o) => { setPayOpen(false); openBill(o) }}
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
    <div className="rounded-2xl bg-card p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', tone)} /> {label}
      </div>
      <p className="mt-1 text-lg font-bold tabular-nums">{value}</p>
      <p className="truncate text-[10px] text-muted-foreground">{sub}</p>
    </div>
  )
}
