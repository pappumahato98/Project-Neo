'use client'

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, ChevronDown, ChevronRight, CircleOff, Undo2, ReceiptText, Filter,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  useOrdersData, usePosAction, fmt, ORDER_TYPE_LABEL, type PosOrder,
} from './pos-data'
import { usePropertyStore } from '@/lib/store'
import { useTerminalData } from './pos-data'

const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: 'all', label: 'All time' },
]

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

export function OrdersView() {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const [range, setRange] = React.useState('today')
  const [outletId, setOutletId] = React.useState('all')
  const [status, setStatus] = React.useState('all')
  const [payment, setPayment] = React.useState('all')
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [actionOrder, setActionOrder] = React.useState<{ order: PosOrder; kind: 'void' | 'refund' } | null>(null)

  const { data, isLoading } = useOrdersData(pid, { range, outletId, status, payment })
  const terminal = useTerminalData(pid)
  const action = usePosAction(pid)
  const orders = data?.orders ?? []
  const outlets = terminal.data?.outlets ?? []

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
        <Badge variant="outline" className="mb-1.5 ml-auto gap-1 text-[11px]">
          <Filter className="size-3" /> {orders.length} order{orders.length === 1 ? '' : 's'}
        </Badge>
      </div>

      {/* list */}
      {isLoading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> Loading orders…
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1 rounded-2xl border border-border bg-card">
          <div className="divide-y divide-border">
            {orders.map((o) => {
              const isOpen = expanded === o.id
              const canVoid = o.paymentStatus === 'unpaid' && !['closed', 'voided', 'refunded'].includes(o.status)
              const canRefund = o.status === 'closed' && o.paymentStatus !== 'unpaid'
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
                    <div className="flex w-16 shrink-0 justify-end gap-1">
                      {canVoid && (
                        <button
                          onClick={() => setActionOrder({ order: o, kind: 'void' })}
                          className="rounded-md border border-border p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950"
                          aria-label="Void order"
                          title="Void order"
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
                        <span>Net: <b className="text-foreground">{fmt(o.totalAmount - o.taxAmount)}</b></span>
                        <span>VAT: <b className="text-foreground">{fmt(o.taxAmount)}</b></span>
                        {o.discountAmount > 0 && <span>Discount: <b className="text-foreground">− {fmt(o.discountAmount)}</b></span>}
                        <span>Served by: <b className="text-foreground">{o.serverName ?? '—'}</b></span>
                        {o.reservationId && <span>Linked to reservation</span>}
                      </div>
                      {o.voidReason && <p className="mt-1 text-[11px] text-rose-500">Void reason: {o.voidReason}</p>}
                      {o.refundReason && <p className="mt-1 text-[11px] text-fuchsia-500">Refund reason: {o.refundReason}</p>}
                    </div>
                  )}
                </div>
              )
            })}
            {orders.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-14 text-muted-foreground">
                <ReceiptText className="size-7 opacity-40" />
                <p className="text-xs">No orders match these filters</p>
              </div>
            )}
          </div>
        </ScrollArea>
      )}

      {/* void / refund dialog */}
      <ReasonDialog
        state={actionOrder}
        busy={action.isPending}
        onClose={() => setActionOrder(null)}
        onConfirm={(reason) => {
          if (!actionOrder) return
          action.mutate(
            {
              action: actionOrder.kind === 'void' ? 'void_order' : 'refund_order',
              orderId: actionOrder.order.id,
              reason,
            },
            {
              onSuccess: () => {
                toast.success(actionOrder.kind === 'void' ? 'Order voided' : 'Refund recorded')
                setActionOrder(null)
              },
              onError: (e: Error) => toast.error(e.message || 'Action failed'),
            },
          )
        }}
      />
    </div>
  )
}

function ReasonDialog({
  state, busy, onClose, onConfirm,
}: {
  state: { order: PosOrder; kind: 'void' | 'refund' } | null
  busy: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = React.useState('')
  React.useEffect(() => { if (state) setReason('') }, [state])
  if (!state) return null
  const isVoid = state.kind === 'void'
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{isVoid ? 'Void order' : 'Record refund'}</DialogTitle>
          <DialogDescription>
            {isVoid
              ? 'Voiding removes the ticket from service. Only unpaid orders can be voided.'
              : 'Marks this settled order as refunded. Journal reversal should be handled in Accounting.'}
            {' '}#{state.order.id.slice(-6)} — {fmt(state.order.totalAmount)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label className="text-xs">Reason</Label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong item, guest complaint…" className="text-xs" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            className={isVoid ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-fuchsia-600 text-white hover:bg-fuchsia-700'}
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {isVoid ? 'Void order' : 'Record refund'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
