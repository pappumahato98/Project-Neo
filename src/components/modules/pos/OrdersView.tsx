'use client'

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, ChevronDown, ChevronRight, CircleOff, Undo2, ReceiptText, Filter, ChefHat,
  RotateCcw, XCircle, BarChart3, Hourglass, CheckCircle2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  useOrdersData, useTerminalData, usePosAction, fmt, ORDER_TYPE_LABEL,
  type PosOrder,
} from './pos-data'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { BillPrintDialog } from './BillPrint'
import { PaymentSheet } from './PaymentSheet'
import { EmptyState, ErrorState, NoSearchResultsState } from '@/components/states/ui-states'

const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: 'all', label: 'All time' },
]

const OPENISH = ['open', 'in_progress', 'ready', 'served']

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  in_progress: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  ready: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  served: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  closed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  voided: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  refunded: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
}

const PAYMENT_BADGE: Record<string, string> = {
  unpaid: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  paid_cash: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  paid_card: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  paid_wallet: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  paid_credit: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  paid_split: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  room_charge: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  refunded: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
}

type ReasonKind = 'void' | 'refund' | 'cancel' | 'resettle'

export function OrdersView({ serverName }: { serverName?: string }) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const [range, setRange] = React.useState('today')
  const [outletId, setOutletId] = React.useState('all')
  const [status, setStatus] = React.useState('all')
  const [payment, setPayment] = React.useState('all')
  const [expanded, setExpanded] = React.useState<string | null>(null)

  const [actionOrder, setActionOrder] = React.useState<{ order: PosOrder; kind: ReasonKind } | null>(null)
  const [billOrder, setBillOrder] = React.useState<PosOrder | null>(null)
  const [billMode, setBillMode] = React.useState<'bill' | 'kot'>('bill')
  const [billOpen, setBillOpen] = React.useState(false)
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)

  const { data, isLoading, isError, error, refetch } = useOrdersData(pid, { range, outletId, status, payment })
  const terminal = useTerminalData(pid)
  const action = usePosAction(pid)
  const orders = data?.orders ?? []
  const outlets = terminal.data?.outlets ?? []
  const busy = action.isPending

  // Error state — orders can't be fetched and nothing is cached
  if (isError && !data) {
    return (
      <div className="flex h-full flex-col">
        <ErrorState
          size="page"
          title="Couldn't load orders"
          message={error instanceof Error ? error.message : 'The order history could not be fetched.'}
          onRetry={() => refetch()}
          code="POS · ORDERS"
        />
      </div>
    )
  }

  const openValue = orders
    .filter((o) => OPENISH.includes(o.status) && o.paymentStatus === 'unpaid')
    .reduce((s, o) => s + o.totalAmount, 0)
  const settledValue = orders
    .filter((o) => o.status === 'closed')
    .reduce((s, o) => s + o.totalAmount, 0)
  const refundedCount = orders.filter((o) => o.status === 'refunded').length

  function openBillPrint(order: PosOrder, mode: 'bill' | 'kot') {
    setBillOrder(order)
    setBillMode(mode)
    setBillOpen(true)
  }

  function logPrint(orderId: string, kind: 'print_bill' | 'print_kot') {
    action.mutate(
      { action: kind, orderId },
      { onError: (e: Error) => toast.error(e.message || 'Could not log the print') },
    )
  }

  function confirmReason(reason: string) {
    if (!actionOrder) return
    const { kind, order } = actionOrder
    if (kind === 'resettle') {
      action.mutate(
        { action: 'unsettle_order', orderId: order.id, reason },
        {
          onSuccess: (res) => {
            toast.success('Bill reopened — capture the new payment')
            setActionOrder(null)
            if (res.order) {
              setPayOrder(res.order)
              setPayOpen(true)
            }
          },
          onError: (e: Error) => toast.error(e.message || 'Reopen failed'),
        },
      )
      return
    }
    if (kind === 'cancel') {
      action.mutate(
        { action: 'cancel_order', orderId: order.id, reason },
        {
          onSuccess: () => { toast.success('Order cancelled'); setActionOrder(null) },
          onError: (e: Error) => toast.error(e.message || 'Cancel failed'),
        },
      )
      return
    }
    action.mutate(
      { action: kind === 'void' ? 'void_order' : 'refund_order', orderId: order.id, reason },
      {
        onSuccess: () => {
          toast.success(kind === 'void' ? 'Order voided' : 'Refund recorded')
          setActionOrder(null)
        },
        onError: (e: Error) => toast.error(e.message || 'Action failed'),
      },
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* filters */}
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label className="text-[10px] text-muted-foreground">Period</Label>
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger className="mt-0.5 h-8 w-[130px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {RANGES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-[10px] text-muted-foreground">Outlet</Label>
          <Select value={outletId} onValueChange={setOutletId}>
            <SelectTrigger className="mt-0.5 h-8 w-[150px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All outlets</SelectItem>
              {outlets.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-[10px] text-muted-foreground">Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="mt-0.5 h-8 w-[130px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              {['open', 'in_progress', 'ready', 'served', 'closed', 'voided', 'refunded'].map((s) => (
                <SelectItem key={s} value={s} className="capitalize">{s.replace('_', ' ')}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-[10px] text-muted-foreground">Payment</Label>
          <Select value={payment} onValueChange={setPayment}>
            <SelectTrigger className="mt-0.5 h-8 w-[130px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any payment</SelectItem>
              {['unpaid', 'paid_cash', 'paid_card', 'paid_wallet', 'paid_credit', 'paid_split', 'room_charge', 'refunded'].map((p) => (
                <SelectItem key={p} value={p} className="capitalize">{p.replace('_', ' ')}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Badge variant="outline" className="mb-1.5 gap-1 text-[11px]">
          <Filter className="size-3" /> {orders.length} order{orders.length === 1 ? '' : 's'}
        </Badge>
        <Button
          variant="outline"
          size="sm"
          className="mb-1 ml-auto gap-1.5"
          onClick={() => navigateTo('pos', 'reports')}
          title="Ticket Analyzer — timing & server performance"
        >
          <BarChart3 className="size-3.5" /> <span className="hidden sm:inline">Ticket Analyzer</span>
        </Button>
      </div>

      {/* stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat icon={ReceiptText} label="Orders" value={String(orders.length)} tone="text-orange-600" />
        <Stat icon={Hourglass} label="Open value" value={fmt(openValue)} tone="text-amber-600" />
        <Stat icon={CheckCircle2} label="Settled revenue" value={fmt(settledValue)} tone="text-emerald-600" />
        <Stat icon={Undo2} label="Refunded" value={String(refundedCount)} tone={refundedCount > 0 ? 'text-rose-600' : 'text-muted-foreground'} />
      </div>

      {/* list */}
      {isLoading && !data ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2 px-1 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span className="text-sm">Loading orders…</span>
          </div>
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12 rounded-xl" />)}
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 rounded-2xl border border-border bg-card">
          <div className="divide-y divide-border">
            {orders.map((o) => {
              const isOpen = expanded === o.id
              const canVoid = o.paymentStatus === 'unpaid' && !['closed', 'voided', 'refunded'].includes(o.status)
              const canRefund = o.status === 'closed' && o.paymentStatus !== 'unpaid'
              const canCancel = o.paymentStatus === 'unpaid' && OPENISH.includes(o.status)
              const canResettle = o.status === 'closed'
              return (
                <div key={o.id}>
                  <div className="flex items-center gap-2 px-3 py-2.5 hover:bg-muted/40">
                    <button
                      onClick={() => setExpanded(isOpen ? null : o.id)}
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={isOpen ? 'Collapse' : 'Expand'}
                    >
                      {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                    <div className="w-[68px] shrink-0 text-[11px] text-muted-foreground">
                      {new Date(o.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                      <div className="text-[9px] opacity-70">
                        {new Date(o.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                      </div>
                    </div>
                    <div className="hidden w-[104px] shrink-0 flex-col gap-0.5 md:flex">
                      <span className="truncate font-mono text-[11px] font-semibold">{o.billNo ?? '—'}</span>
                      <div className="flex flex-wrap gap-0.5">
                        {o.isComplimentary && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-violet-600" title={o.compReason ?? 'Complimentary'}>COMP</Badge>
                        )}
                        {o.splitFromId && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-cyan-600" title="Split from another ticket">Split</Badge>
                        )}
                        {o.mergedFrom && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-teal-600" title={`Merged from ${o.mergedFrom}`}>Merged</Badge>
                        )}
                        {(o.resettleCount ?? 0) > 0 && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-amber-600" title={`Resettled ${o.resettleCount} time(s)`}>resettle ×{o.resettleCount}</Badge>
                        )}
                        {o.status === 'cancelled' && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-rose-600" title={o.cancelReason ?? 'Cancelled'}>CXL</Badge>
                        )}
                        {o.status === 'voided' && (
                          <Badge variant="outline" className="h-4 px-1 text-[8px] text-rose-600" title={o.voidReason ?? 'Voided'}>Void</Badge>
                        )}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">
                        {o.outletName ?? 'Outlet'}
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          {o.tableNumber ? `T${o.tableNumber}` : ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
                          {o.guestName ? ` · ${o.guestName}` : ''}
                        </span>
                      </p>
                      <p className="text-[10px] text-muted-foreground">{o.items.length} items · #{o.id.slice(-6)}</p>
                    </div>
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize', STATUS_BADGE[o.status] ?? '')}>
                      {o.status.replace('_', ' ')}
                    </span>
                    <span className={cn('hidden rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize sm:inline', PAYMENT_BADGE[o.paymentStatus] ?? '')}>
                      {o.paymentStatus.replace('_', ' ')}
                    </span>
                    <span className="w-20 text-right text-xs font-bold">{fmt(o.totalAmount)}</span>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      <button
                        onClick={() => openBillPrint(o, 'bill')}
                        className="rounded-md border border-border p-1 text-muted-foreground hover:text-foreground"
                        aria-label="Print bill"
                        title="Print bill"
                        disabled={busy}
                      >
                        <ReceiptText className="size-3" />
                      </button>
                      <button
                        onClick={() => openBillPrint(o, 'kot')}
                        className="rounded-md border border-border p-1 text-muted-foreground hover:text-foreground"
                        aria-label="Print KOT"
                        title="Print KOT / BOT"
                        disabled={busy}
                      >
                        <ChefHat className="size-3" />
                      </button>
                      {canResettle && (
                        <button
                          onClick={() => setActionOrder({ order: o, kind: 'resettle' })}
                          className="rounded-md border border-border p-1 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950"
                          aria-label="Resettle order"
                          title="Resettle — reopen and capture a new payment"
                          disabled={busy}
                        >
                          <RotateCcw className="size-3" />
                        </button>
                      )}
                      {canCancel && (
                        <button
                          onClick={() => setActionOrder({ order: o, kind: 'cancel' })}
                          className="rounded-md border border-border p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950"
                          aria-label="Cancel order"
                          title="Cancel order"
                          disabled={busy}
                        >
                          <XCircle className="size-3" />
                        </button>
                      )}
                      {canVoid && (
                        <button
                          onClick={() => setActionOrder({ order: o, kind: 'void' })}
                          className="rounded-md border border-border p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950"
                          aria-label="Void order"
                          title="Void order"
                          disabled={busy}
                        >
                          <CircleOff className="size-3" />
                        </button>
                      )}
                      {canRefund && (
                        <button
                          onClick={() => setActionOrder({ order: o, kind: 'refund' })}
                          className="rounded-md border border-border p-1 text-fuchsia-500 hover:bg-fuchsia-50 dark:hover:bg-fuchsia-950"
                          aria-label="Refund order"
                          title="Refund order"
                          disabled={busy}
                        >
                          <Undo2 className="size-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="bg-muted/30 px-4 py-2.5">
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {o.items.map((i) => (
                          <div key={i.id} className="flex items-center justify-between rounded-lg bg-card px-2.5 py-1.5 text-xs">
                            <span className={cn('truncate', i.status === 'voided' && 'line-through opacity-50')}>
                              <span className="font-semibold">{i.quantity}×</span> {i.name}
                              {i.notes ? <span className="ml-1 text-[10px] italic text-muted-foreground">“{i.notes}”</span> : null}
                            </span>
                            <span className="ml-2 shrink-0 font-medium">{fmt(i.totalPrice)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap justify-end gap-4 text-[11px] text-muted-foreground">
                        <span>Bill No: <b className="text-foreground">{o.billNo ?? '—'}</b></span>
                        <span>Net: <b className="text-foreground">{fmt(o.totalAmount - o.taxAmount)}</b></span>
                        <span>VAT: <b className="text-foreground">{fmt(o.taxAmount)}</b></span>
                        {o.discountAmount > 0 && <span>Discount: <b className="text-foreground">− {fmt(o.discountAmount)}</b></span>}
                        <span>Served by: <b className="text-foreground">{o.serverName ?? '—'}</b></span>
                        {o.reservationId && <span>Linked to reservation</span>}
                      </div>
                      {o.cancelReason && <p className="mt-1 text-[11px] text-rose-500">Cancel reason: {o.cancelReason}</p>}
                      {o.voidReason && <p className="mt-1 text-[11px] text-rose-500">Void reason: {o.voidReason}</p>}
                      {o.refundReason && <p className="mt-1 text-[11px] text-fuchsia-500">Refund reason: {o.refundReason}</p>}
                      {o.compReason && <p className="mt-1 text-[11px] text-violet-500">Complimentary — {o.compReason}{o.compBy ? ` (by ${o.compBy})` : ''}</p>}
                    </div>
                  )}
                </div>
              )
            })}
            {orders.length === 0 && (
              <div className="py-6">
                {range !== 'today' || outletId !== 'all' || status !== 'all' || payment !== 'all' ? (
                  <NoSearchResultsState
                    size="panel"
                    icon={Filter}
                    query={[range !== 'today' ? range : null, outletId !== 'all' ? outlets.find((o) => o.id === outletId)?.name ?? outletId : null, status !== 'all' ? status.replace('_', ' ') : null, payment !== 'all' ? payment.replace('_', ' ') : null].filter(Boolean).join(' · ')}
                    clearLabel="Clear filters"
                    onClear={() => { setRange('today'); setOutletId('all'); setStatus('all'); setPayment('all') }}
                    suggestions={['Widen the date range', 'Clear the status or payment filter', 'Switch outlet to All outlets']}
                  />
                ) : (
                  <EmptyState
                    size="panel"
                    icon={ReceiptText}
                    title="No orders yet today"
                    description="Orders sent from the sales terminal land here with live status, bills and settlement actions."
                    primary={{ label: 'Open Sales Terminal', onClick: () => navigateTo('pos', 'terminal') }}
                  />
                )}
              </div>
            )}
          </div>
        </ScrollArea>
      )}

      {/* reason dialog (void / refund / cancel / resettle) */}
      <ReasonDialog
        state={actionOrder}
        busy={busy}
        onClose={() => setActionOrder(null)}
        onConfirm={confirmReason}
      />

      {/* bill / KOT print */}
      <BillPrintDialog
        open={billOpen}
        onOpenChange={(v) => { setBillOpen(v); if (!v) setBillOrder(null) }}
        order={billOrder}
        settings={terminal.data?.settings}
        outletType={billOrder ? outlets.find((o) => o.id === billOrder.outletId)?.type ?? null : null}
        mode={billMode}
        onPrinted={() => { if (billOrder) logPrint(billOrder.id, billMode === 'bill' ? 'print_bill' : 'print_kot') }}
      />

      {/* resettle payment sheet */}
      <PaymentSheet
        open={payOpen}
        onOpenChange={(v) => { setPayOpen(v); if (!v) setPayOrder(null) }}
        order={payOrder}
        inHouseGuests={terminal.data?.inHouseGuests ?? []}
        presetGuest={null}
        busy={busy}
        cashierName={serverName}
        onViewPayments={() => { setPayOpen(false); navigateTo('pos', 'settlement') }}
        onSettle={(payload, onSuccess) =>
          action.mutate(payload, {
            onSuccess: (res) => { onSuccess(res); toast.success('Bill settled — payment recorded in the ledger') },
            onError: (e: Error) => toast.error(e.message || 'Settlement failed'),
          })
        }
      />
    </div>
  )
}

function Stat({ icon: Icon, label, value, tone }: { icon: React.ElementType; label: string; value: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', tone)} /> {label}
      </div>
      <p className="mt-1 text-base font-bold tabular-nums">{value}</p>
    </div>
  )
}

function ReasonDialog({
  state, busy, onClose, onConfirm,
}: {
  state: { order: PosOrder; kind: ReasonKind } | null
  busy: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = React.useState('')
  React.useEffect(() => { if (state) setReason('') }, [state])
  if (!state) return null

  const meta: Record<ReasonKind, { title: string; desc: string; btn: string; cls: string }> = {
    void: {
      title: 'Void order',
      desc: 'Voiding removes the ticket from service. Only unpaid orders can be voided.',
      btn: 'Void order',
      cls: 'bg-rose-600 text-white hover:bg-rose-700',
    },
    refund: {
      title: 'Record refund',
      desc: 'Marks this settled order as refunded. Journal reversal should be handled in Accounting.',
      btn: 'Record refund',
      cls: 'bg-fuchsia-600 text-white hover:bg-fuchsia-700',
    },
    cancel: {
      title: 'Cancel order',
      desc: 'Cancelling closes the open ticket without settlement. The reason is kept in the audit trail.',
      btn: 'Cancel order',
      cls: 'bg-rose-600 text-white hover:bg-rose-700',
    },
    resettle: {
      title: 'Resettle bill',
      desc: 'Reopens this settled bill as an unpaid ticket so you can capture a new payment. Previous payment records are reversed.',
      btn: 'Reopen bill',
      cls: 'bg-amber-600 text-white hover:bg-amber-700',
    },
  }
  const m = meta[state.kind]

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>
            {m.desc} #{state.order.id.slice(-6)} — {fmt(state.order.totalAmount)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label className="text-xs">Reason</Label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong item, guest complaint…" className="text-xs" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            className={m.cls}
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {m.btn}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
