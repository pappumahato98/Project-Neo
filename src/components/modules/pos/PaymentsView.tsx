'use client'

/**
 * PaymentsView — the POS payment records tracker.
 *
 * Every settlement method (cash / card / wallet-bank / credit / room
 * charge) writes a PosPayment record at close; this tab lists them all
 * with method details (tendered & change, card last-4 + auth, wallet
 * provider + reference, credit customer + due date, charged room),
 * per-method totals, a receipt-style detail dialog with refund, and CSV
 * export for the cash-up / reconciliation.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Banknote, CreditCard, Wallet, NotebookPen, BedDouble, Search, Loader2,
  Download, X, Undo2, ReceiptText, CalendarClock, User, Phone, Hash,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  apiFetch,
} from '@/lib/api'
import {
  usePaymentsData, usePosAction, downloadCsv, fmt,
  PAYMENT_METHODS, PAYMENT_METHOD_MAP, ORDER_TYPE_LABEL,
  type PosPayment, type PaymentFilters, type PaymentMethod,
} from './pos-data'
import { usePropertyStore } from '@/lib/store'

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

export function PaymentsView({ active = true }: { active?: boolean }) {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const action = usePosAction(pid)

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

  // PERF: the poll stops while the Payments page is hidden; the active
  // flip refetches so the first look after a tab hop is fresh
  const { data, isLoading } = usePaymentsData(pid, filters, active)
  const payments = data?.payments ?? []
  const outlets = data?.outlets ?? []
  const totals = data?.totals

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
    <div className="flex min-h-0 flex-col gap-3 lg:h-full">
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

        <div className="ml-auto flex items-center gap-2">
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
              <div key={m.id} className="rounded-xl bg-card p-3 shadow-sm">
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
      {isLoading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> Loading payment records…
        </div>
      ) : (
        <Card>
          <ScrollArea className="h-full">
            {/* mobile: horizontal ScrollBar makes the Radix viewport scroll left/right (stock viewport is overflow-x hidden); overflow-x-auto wrapper matches the codebase wide-table pattern */}
            <div className="overflow-x-auto">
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
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-emerald-600">completed</Badge>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-muted-foreground">
                      <ReceiptText className="mx-auto mb-2 size-6 opacity-40" />
                      <p className="text-xs">No payment records for this filter — settle a ticket in the Sales Terminal first</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </Card>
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

// ─── detail dialog ────────────────────────────────────────────────

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-card shadow-sm">
      {children}
    </section>
  )
}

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
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg bg-muted/50 p-3 text-[11px]">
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
            <div className="rounded-lg bg-muted/50 p-3">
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
            <div className="rounded-lg bg-muted/50 p-3">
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

function Detail({ icon: Icon, label, value, accent, wide }: { icon?: React.ElementType; label: string; value: string; accent?: boolean; wide?: boolean }) {
  return (
    <div className={cn('flex items-center gap-1.5', wide && 'col-span-2')}>
      {Icon && <Icon className="size-3 shrink-0 text-muted-foreground" />}
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('ml-auto text-right font-medium', accent && 'text-emerald-600')}>{value}</span>
    </div>
  )
}

export { METHOD_ICONS }
