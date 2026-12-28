'use client'

/**
 * PaymentSheet — the full POS payment page.
 *
 * Opens from the terminal's “Settle” button and walks the cashier through
 * every settlement method:
 *   • Cash          — tendered / change with quick-amount chips
 *   • Card          — card type, last-4, auth code
 *   • Wallet / Bank — provider (eSewa, Khalti, …) + transaction reference
 *   • Credit        — city-ledger customer, phone, due date (DR AR)
 *   • Charge to Room— in-house guest picker → posts to the guest folio
 *
 * Split settlements: record several payments until the balance is covered
 * (room charge must stand alone). Every line is stored as a PosPayment
 * record and shows up in the Payments tab.
 *
 * After settlement the sheet flips to a printable receipt.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Banknote, CreditCard, Wallet, NotebookPen, BedDouble, X, Plus, Loader2,
  Printer, ArrowRight, ReceiptText, Search,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { AnimatedCheck, FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import { AdDateField } from '@/components/shared/miti-date-picker'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  fmt, ORDER_TYPE_LABEL, PAYMENT_METHODS,
  type PosOrder, type InHouseGuest, type PaymentMethod,
} from './pos-data'

const METHOD_ICONS: Record<PaymentMethod, React.ElementType> = {
  cash: Banknote,
  card: CreditCard,
  wallet_bank: Wallet,
  credit: NotebookPen,
  room_charge: BedDouble,
}

const CARD_TYPES = ['Visa', 'Mastercard', 'UnionPay', 'AMEX', 'Other']
const WALLET_PROVIDERS = ['eSewa', 'Khalti', 'IME Pay', 'ConnectIPS', 'Bank Transfer', 'Other']

interface DraftPayment {
  method: PaymentMethod
  amount: number
  tenderedAmount?: number
  changeAmount?: number
  cardType?: string
  cardLast4?: string
  authCode?: string
  provider?: string
  referenceNo?: string
  customerName?: string
  customerPhone?: string
  dueDate?: string
  reservationId?: string
  folioId?: string
}

export type SettleFn = (payload: Record<string, unknown>, onSuccess: (result?: { billNo?: string | null }) => void) => void

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function PaymentSheet({
  open, onOpenChange, order, inHouseGuests, presetGuest, busy, onSettle, onViewPayments, cashierName, onNewSale, onGenerateBill, generateBill,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  inHouseGuests: InHouseGuest[]
  presetGuest: InHouseGuest | null
  busy: boolean
  onSettle: SettleFn
  onViewPayments: () => void
  cashierName?: string
  /** Extra behaviour after “New sale” — e.g. navigate back to the POS terminal */
  onNewSale?: () => void
  /** Billing — open the printable customer bill for this ticket (pre-settlement review) */
  onGenerateBill?: (order: PosOrder) => void
  /** “Generate Bill” flow (user request): the popup opens as the FINAL bill
   *  settlement — there is no going backward (no X / outside-click / Cancel);
   *  the only way out is settling the bill (or finishing after settle). */
  generateBill?: boolean
}) {
  const [step, setStep] = React.useState<'pay' | 'done'>('pay')
  const [method, setMethod] = React.useState<PaymentMethod>('cash')
  const [drafts, setDrafts] = React.useState<DraftPayment[]>([])

  // per-method form state
  const [amountStr, setAmountStr] = React.useState('')
  const [tenderedStr, setTenderedStr] = React.useState('')
  const [cardType, setCardType] = React.useState('Visa')
  const [cardLast4, setCardLast4] = React.useState('')
  const [authCode, setAuthCode] = React.useState('')
  const [provider, setProvider] = React.useState('eSewa')
  const [referenceNo, setReferenceNo] = React.useState('')
  const [customerName, setCustomerName] = React.useState('')
  const [customerPhone, setCustomerPhone] = React.useState('')
  const [dueDate, setDueDate] = React.useState('')
  const [roomGuest, setRoomGuest] = React.useState<InHouseGuest | null>(null)
  const [guestQuery, setGuestQuery] = React.useState('')
  const [settledDrafts, setSettledDrafts] = React.useState<DraftPayment[]>([])
  const [settledBillNo, setSettledBillNo] = React.useState<string | null>(null)
  // ⑩ Form Validation — submit-time field errors that the live computed
  // checks cannot cover (empty amount on a zero balance, credit payee)
  const [amountRequiredError, setAmountRequiredError] = React.useState<string | undefined>(undefined)
  const [creditNameError, setCreditNameError] = React.useState<string | undefined>(undefined)

  // preset guest via ref — the reset effect must only fire on open/close,
  // otherwise resetTicket() (which nulls the terminal guest) would wipe the
  // success receipt of a room-charge settlement
  const presetGuestRef = React.useRef(presetGuest)
  React.useEffect(() => { presetGuestRef.current = presetGuest }, [presetGuest])

  React.useEffect(() => {
    if (open) {
      setStep('pay'); setMethod('cash'); setDrafts([])
      setAmountStr(''); setTenderedStr(''); setCardLast4(''); setAuthCode('')
      setReferenceNo(''); setCustomerName(''); setCustomerPhone(''); setDueDate('')
      setRoomGuest(presetGuestRef.current); setGuestQuery(''); setSettledDrafts([])
      setAmountRequiredError(undefined); setCreditNameError(undefined)
    }
  }, [open])

  if (!order) return null
  const total = order.totalAmount
  const paid = round2(drafts.reduce((s, d) => s + d.amount, 0))
  const remaining = round2(Math.max(0, total - paid))
  const items = order.items.filter((i) => i.status !== 'voided')
  const subtotal = round2(items.reduce((s, i) => s + i.totalPrice, 0))
  const net = round2(total - order.taxAmount)
  // empty amount field defaults to the remaining balance (mirrors the
  // placeholder + the primary button's “Settle Rs …” label)
  const rawAmount = Number(amountStr) || 0
  const amount = rawAmount > 0 ? rawAmount : remaining
  const change = round2(Math.max(0, (Number(tenderedStr) || 0) - amount))

  const filteredGuests = guestQuery
    ? inHouseGuests.filter(
        (g) =>
          g.guestName.toLowerCase().includes(guestQuery.toLowerCase()) ||
          g.roomNumber.toLowerCase().includes(guestQuery),
      )
    : inHouseGuests

  // ⑨ Form Validation — live inline feedback (errors clear as you type)
  const amountError = (() => {
    if (amountStr.trim() === '' || rawAmount <= 0) return undefined // placeholder = remaining
    if (method !== 'room_charge' && rawAmount - remaining > 0.011)
      return `Exceeds the remaining balance (${fmt(remaining)})`
    if (method === 'room_charge' && Math.abs(rawAmount - remaining) > 0.011)
      return 'Charge-to-room must cover the full ticket — it cannot be split'
    return undefined
  })()
  const tenderedError = (() => {
    if (method !== 'cash' || !tenderedStr.trim()) return undefined
    const t = Number(tenderedStr) || 0
    if (t > 0 && t < amount - 0.011) return 'Cash received is less than the payment amount'
    return undefined
  })()

  function switchMethod(m: PaymentMethod) {
    setMethod(m)
    setAmountStr(remaining > 0 ? String(remaining) : '')
    setTenderedStr('')
    setAmountRequiredError(undefined)
    setCreditNameError(undefined)
    if (m === 'room_charge') setRoomGuest(roomGuest ?? presetGuestRef.current)
  }

  function removeDraft(i: number) {
    setDrafts((d) => d.filter((_, idx) => idx !== i))
  }

  /** Validate the current form → draft line. Returns null when invalid. */
  function buildDraft(): DraftPayment | null {
    // ⑩ Form Validation — client-side misses land INLINE under the field and
    // jump + shake it (server/business rules below keep their toasts)
    if (amount <= 0) {
      setAmountRequiredError('Enter a payment amount')
      jumpToInvalidFields()
      return null
    }
    if (method !== 'room_charge' && amount - remaining > 0.011) {
      toast.error(`Amount exceeds the remaining balance (${fmt(remaining)})`)
      return null
    }
    if (method === 'room_charge' && Math.abs(amount - remaining) > 0.011) {
      toast.error('Charge-to-room must cover the full ticket — it cannot be split')
      return null
    }
    if (method === 'room_charge' && drafts.length > 0) {
      toast.error('Charge-to-room must be the only payment on a ticket')
      return null
    }
    if (drafts.some((d) => d.method === 'room_charge')) {
      toast.error('A room charge is already on this ticket — it cannot be split')
      return null
    }
    if (method === 'credit' && drafts.some((d) => d.method === 'credit')) {
      toast.error('Only one credit payment per ticket')
      return null
    }

    const draft: DraftPayment = { method, amount: round2(amount) }
    if (method === 'cash') {
      const tendered = Number(tenderedStr) || 0
      if (tendered > 0 && tendered < amount - 0.011) {
        toast.error('Cash received is less than the payment amount')
        return null
      }
      if (tendered > 0) {
        draft.tenderedAmount = round2(tendered)
        draft.changeAmount = round2(tendered - amount)
      }
    } else if (method === 'card') {
      draft.cardType = cardType
      if (cardLast4) draft.cardLast4 = cardLast4
      if (authCode) draft.authCode = authCode
    } else if (method === 'wallet_bank') {
      draft.provider = provider
      if (referenceNo) draft.referenceNo = referenceNo
    } else if (method === 'credit') {
      if (!customerName.trim()) {
        setCreditNameError('Credit needs a customer / company name')
        jumpToInvalidFields()
        return null
      }
      draft.customerName = customerName.trim()
      if (customerPhone) draft.customerPhone = customerPhone
      if (dueDate) draft.dueDate = dueDate
    } else if (method === 'room_charge') {
      if (!roomGuest) { toast.error('Select the in-house guest to charge'); return null }
      draft.reservationId = roomGuest.reservationId
      draft.folioId = roomGuest.folioId
    }
    return draft
  }

  function settle(list: DraftPayment[]) {
    onSettle(
      {
        action: 'close_order',
        orderId: order!.id,
        payments: list,
      },
      (result) => {
        setSettledDrafts(list)
        setSettledBillNo(result?.billNo ?? null)
        setStep('done')
      },
    )
  }

  /** Add the current form as a split line — auto-settles when balance hits 0. */
  function addPayment() {
    const draft = buildDraft()
    if (!draft) return
    const next = [...drafts, draft]
    const nextRemaining = round2(Math.max(0, total - next.reduce((s, d) => s + d.amount, 0)))
    setDrafts(next)
    setAmountStr(''); setTenderedStr(''); setCardLast4(''); setAuthCode('')
    setReferenceNo(''); setCustomerName(''); setCustomerPhone(''); setDueDate('')
    if (nextRemaining === 0) {
      settle(next)
    } else {
      toast.success(`Payment recorded — ${fmt(nextRemaining)} remaining`)
    }
  }

  const methodMeta = PAYMENT_METHODS.find((m) => m.id === method)

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && generateBill && step === 'pay') {
          // Generate Bill locks the settlement (user request): the final-bill
          // popup cannot be dismissed backward — settle the bill to proceed
          toast.info('Generate Bill — settle the bill here to finish the ticket', { duration: 3500 })
          return
        }
        if (!busy) onOpenChange(v)
      }}
    >
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-3xl"
        showCloseButton={!generateBill}
        onPointerDownOutside={(e) => { if (generateBill) e.preventDefault() }}
        onInteractOutside={(e) => { if (generateBill) e.preventDefault() }}
      >
        {step === 'pay' ? (
          <>
            <DialogHeader className="border-b border-border px-5 py-4">
              <DialogTitle className="flex items-center gap-2 text-base">
                {generateBill ? 'Generate Bill — Settlement' : 'Take payment'}
                <Badge variant="secondary" className="font-normal">
                  {ORDER_TYPE_LABEL[order.orderType] ?? order.orderType}
                  {order.tableNumber ? ` · T${order.tableNumber}` : ''}
                  {order.guestName ? ` · ${order.guestName}` : ''}
                </Badge>
              </DialogTitle>
              <DialogDescription>
                {generateBill
                  ? 'Final customer bill — settle the bill on this page to close the ticket.'
                  : <>{items.length} item(s) · {order.outletName ?? 'Outlet'}
                    {paid > 0 ? ` — ${fmt(paid)} already recorded` : ''}</>
                }
              </DialogDescription>
            </DialogHeader>

            {/* settlement body (user request: mobile/tablet fix) — the
                grid caps itself by the REAL viewport (dvh — vh overshoots on
                mobile browsers with collapsing URL bars) minus the header /
                footer / dialog-margin allowance, so the amount banner and the
                Settle footer can never be pushed off-screen; the explicit
                minmax(0,1fr) row bounds the columns so their inner panes
                scroll instead of the popup clipping. The 240px order-summary
                aside switches on at md — on small landscape phones the
                single-column layout keeps the payment pane full-width. */}
            <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] max-h-[min(75dvh,calc(100dvh-11rem))] md:grid-cols-[240px_minmax(0,1fr)]">
              {/* ── order summary ── */}
              <aside className="hidden min-h-0 flex-col bg-muted/30 md:flex">
                <ScrollArea className="min-h-0 flex-1 p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Ticket</p>
                  <div className="mt-2 space-y-1.5">
                    {items.map((i) => (
                      <div key={i.id} className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate">
                          <span className="font-semibold">{i.quantity}×</span> {i.name}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{fmt(i.totalPrice)}</span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
                <div className="space-y-1 border-t border-border p-4 text-xs">
                  <div className="flex justify-between text-muted-foreground"><span>Subtotal</span><span>{fmt(subtotal)}</span></div>
                  {order.discountAmount > 0 && (
                    <div className="flex justify-between text-muted-foreground"><span>Discount</span><span>− {fmt(order.discountAmount)}</span></div>
                  )}
                  <div className="flex justify-between text-muted-foreground"><span>VAT</span><span>{fmt(order.taxAmount)}</span></div>
                  <Separator className="my-1.5" />
                  <div className="flex justify-between text-sm font-bold"><span>Total</span><span className="text-orange-600 dark:text-orange-400">{fmt(total)}</span></div>
                </div>
              </aside>

              {/* ── payment flow ── */}
              <div className="flex min-h-0 flex-col">
                {/* amount due */}
                <div className="shrink-0 border-b border-border bg-gradient-to-br from-orange-50 to-amber-50/60 px-5 py-4 text-center dark:from-orange-950/40 dark:to-amber-950/20">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-orange-700/70 dark:text-orange-300/70">
                    {paid > 0 ? 'Remaining balance' : 'Amount due'}
                  </p>
                  <p className="text-3xl font-bold tabular-nums text-orange-700 dark:text-orange-300">{fmt(remaining)}</p>
                  {paid > 0 && (
                    <p className="text-[11px] text-orange-700/70 dark:text-orange-300/70">
                      of {fmt(total)} — {drafts.length} payment{drafts.length > 1 ? 's' : ''} recorded
                    </p>
                  )}
                </div>

                <ScrollArea className="min-h-0 flex-1">
                  <div className="space-y-4 p-5">
                    {/* method tiles */}
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {PAYMENT_METHODS.map((m) => {
                        const Icon = METHOD_ICONS[m.id]
                        const active = method === m.id
                        const disabled =
                          (m.id === 'room_charge' && (inHouseGuests.length === 0 || drafts.length > 0)) ||
                          (m.id !== 'room_charge' && drafts.some((d) => d.method === 'room_charge'))
                        return (
                          <button
                            key={m.id}
                            disabled={disabled}
                            onClick={() => switchMethod(m.id)}
                            className={cn(
                              'flex flex-col items-center gap-1.5 rounded-xl border p-3 text-[11px] font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40',
                              active
                                ? 'border-orange-400 bg-orange-50 text-orange-700 ring-1 ring-orange-300 dark:bg-orange-950 dark:text-orange-300'
                                : 'border-border hover:border-orange-300 hover:bg-muted/40',
                            )}
                          >
                            <Icon className="size-5" />
                            {m.label}
                          </button>
                        )
                      })}
                    </div>

                    {/* split lines recorded so far */}
                    {drafts.length > 0 && (
                      <div className="space-y-1.5">
                        {drafts.map((d, i) => {
                          const Meta = PAYMENT_METHODS.find((m) => m.id === d.method)
                          const detail =
                            d.method === 'cash' ? (d.tenderedAmount ? `tendered ${fmt(d.tenderedAmount)} · change ${fmt(d.changeAmount ?? 0)}` : 'exact amount')
                            : d.method === 'card' ? [d.cardType, d.cardLast4 ? `•••• ${d.cardLast4}` : null].filter(Boolean).join(' ')
                            : d.method === 'wallet_bank' ? [d.provider, d.referenceNo].filter(Boolean).join(' · ')
                            : d.method === 'credit' ? d.customerName
                            : `Room ${roomGuest?.roomNumber ?? ''}`
                          return (
                            <div key={i} className={cn('flex items-center gap-2 rounded-lg border p-2 text-xs', Meta?.badge ?? 'border-border')}>
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {Meta?.label ?? d.method} — {fmt(d.amount)}
                                {detail && <span className="ml-1.5 font-normal opacity-75">{detail}</span>}
                              </span>
                              <button
                                onClick={() => removeDraft(i)}
                                disabled={busy}
                                className="rounded p-0.5 opacity-60 hover:opacity-100"
                                aria-label="Remove payment line"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* amount input (all methods) */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="pay-amount" className="text-xs">
                          {method === 'room_charge' ? 'Charge amount (full ticket)' : 'Payment amount'}
                        </Label>
                        <Input
                          id="pay-amount"
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={amountStr}
                          onChange={(e) => {
                            setAmountStr(e.target.value)
                            if (amountRequiredError) setAmountRequiredError(undefined)
                          }}
                          placeholder={String(remaining)}
                          className="h-10 text-base font-semibold tabular-nums"
                          aria-invalid={!!amountError || !!amountRequiredError || undefined}
                          aria-describedby={amountError || amountRequiredError ? 'pay-amount-error' : undefined}
                        />
                        {/* ⑨ Form Validation — inline field error */}
                        {(amountError || amountRequiredError) && (
                          <FieldError id="pay-amount-error">{amountError || amountRequiredError}</FieldError>
                        )}
                        {/* quick amount chips — "Half" splits the balance for
                            split settlements on every method (except charge-to-room,
                            which must cover the full ticket) */}
                        {method !== 'room_charge' && remaining > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setAmountStr(String(round2(remaining / 2)))}
                              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:border-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950"
                            >
                              ½ {fmt(round2(remaining / 2))}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAmountStr(String(round2(remaining)))}
                              className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:border-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950"
                            >
                              Full {fmt(remaining)}
                            </button>
                          </div>
                        )}
                        {method === 'cash' && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {[remaining, Math.ceil(remaining / 100) * 100, Math.ceil(remaining / 500) * 500, Math.ceil(remaining / 1000) * 1000]
                              .filter((v, i, arr) => v > 0 && arr.indexOf(v) === i)
                              .map((v) => (
                                <button
                                  key={v}
                                  type="button"
                                  onClick={() => {
                                    // chips are quick CASH-RECEIVED values: the applied
                                    // amount stays at the remaining balance so change
                                    // computes correctly (tendered − amount)
                                    setTenderedStr(String(round2(v)))
                                    setAmountStr(String(round2(Math.min(v, remaining))))
                                  }}
                                  className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:border-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950"
                                >
                                  {Math.round(v) === Math.round(remaining) ? 'Exact' : fmt(v)}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      {/* method-specific detail */}
                      <div className="space-y-1.5">
                        {method === 'cash' && (
                          <>
                            <Label htmlFor="pay-cash-tendered" className="text-xs">Cash received (optional)</Label>
                            <Input
                              id="pay-cash-tendered"
                              type="number"
                              min={0}
                              inputMode="decimal"
                              value={tenderedStr}
                              onChange={(e) => setTenderedStr(e.target.value)}
                              placeholder="Exact amount…"
                              className="h-10 tabular-nums"
                              aria-invalid={!!tenderedError || undefined}
                              aria-describedby={tenderedError ? 'pay-cash-tendered-error' : undefined}
                            />
                            {/* ⑨ Form Validation — inline field error */}
                            {tenderedError && <FieldError id="pay-cash-tendered-error">{tenderedError}</FieldError>}
                            {Number(tenderedStr) > 0 && (
                              <div className="flex items-center justify-between rounded-lg bg-muted px-3 py-2 text-sm">
                                <span className="text-xs text-muted-foreground">Change due</span>
                                <span className="font-bold text-emerald-600 tabular-nums">{fmt(change)}</span>
                              </div>
                            )}
                          </>
                        )}
                        {method === 'card' && (
                          <>
                            <Label className="text-xs">Card type</Label>
                            <Select value={cardType} onValueChange={setCardType}>
                              <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {CARD_TYPES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label className="text-[11px] text-muted-foreground">Last 4 digits</Label>
                                <Input value={cardLast4} onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="4242" className="h-9 tabular-nums" inputMode="numeric" />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[11px] text-muted-foreground">Auth code</Label>
                                <Input value={authCode} onChange={(e) => setAuthCode(e.target.value.toUpperCase().slice(0, 8))} placeholder="A123" className="h-9" />
                              </div>
                            </div>
                          </>
                        )}
                        {method === 'wallet_bank' && (
                          <>
                            <Label className="text-xs">Provider</Label>
                            <Select value={provider} onValueChange={setProvider}>
                              <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {WALLET_PROVIDERS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">Transaction reference</Label>
                              <Input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} placeholder="e.g. ESW-9F2K8A" className="h-9" />
                            </div>
                          </>
                        )}
                        {method === 'credit' && (
                          <>
                            <div className="space-y-1">
                              <Label htmlFor="pay-credit-name" className="text-[11px] text-muted-foreground">Customer / company *</Label>
                              <Input
                                id="pay-credit-name"
                                value={customerName}
                                onChange={(e) => {
                                  setCustomerName(e.target.value)
                                  if (creditNameError) setCreditNameError(undefined)
                                }}
                                placeholder="e.g. ABC Tours & Travels"
                                className="h-9"
                                aria-invalid={!!creditNameError || undefined}
                                aria-describedby={creditNameError ? 'pay-credit-name-error' : undefined}
                              />
                              {creditNameError && <FieldError id="pay-credit-name-error">{creditNameError}</FieldError>}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label htmlFor="pay-credit-phone" className="text-[11px] text-muted-foreground">Phone</Label>
                                <Input
                                  id="pay-credit-phone"
                                  type="tel"
                                  inputMode="tel"
                                  value={customerPhone}
                                  onChange={(e) => setCustomerPhone(e.target.value)}
                                  placeholder="98…"
                                  className="h-9"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label htmlFor="pay-credit-due" className="text-[11px] text-muted-foreground">Due date</Label>
                                <AdDateField
  id="pay-credit-due"
  value={dueDate}
  className="h-9"
  onChange={(v) => setDueDate(v)}
/>
                              </div>
                            </div>
                          </>
                        )}
                        {method === 'room_charge' && (
                          <div className="space-y-1">
                            <Label className="text-xs">In-house guest *</Label>
                            {inHouseGuests.length === 0 ? (
                              <p className="rounded-lg border border-dashed p-3 text-[11px] text-muted-foreground">
                                No in-house guests — the guest must be checked in at Front Desk first
                              </p>
                            ) : (
                              <>
                                <div className="relative">
                                  <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                                  <Input value={guestQuery} onChange={(e) => setGuestQuery(e.target.value)} placeholder="Search room or guest…" className="h-9 pl-8 text-xs" />
                                </div>
                                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                                  {filteredGuests.map((g) => (
                                    <button
                                      key={g.reservationId}
                                      onClick={() => setRoomGuest(g)}
                                      className={cn(
                                        'flex w-full items-center justify-between rounded-lg border p-2 text-left text-xs transition-colors',
                                        roomGuest?.reservationId === g.reservationId
                                          ? 'border-orange-400 bg-orange-50 dark:bg-orange-950'
                                          : 'border-border hover:border-orange-300',
                                      )}
                                    >
                                      <div>
                                        <span className="font-semibold">Room {g.roomNumber}</span>
                                        <span className="ml-2 text-muted-foreground">{g.guestName}</span>
                                      </div>
                                      <span className="text-[10px] text-muted-foreground">Folio {fmt(g.folioBalance)}</span>
                                    </button>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <p className="rounded-lg bg-muted/60 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground">{methodMeta?.label}:</span> {methodMeta?.hint}
                      {method === 'room_charge' && ' — creates a folio transaction for the guest and links this order to the reservation.'}
                      {method === 'credit' && ' — posts to Accounts Receivable; collect from the city-ledger customer before the due date.'}
                    </p>
                  </div>
                </ScrollArea>

                {/* footer actions — on phones the secondary actions go
                    icon-only so the primary “Settle Rs …” button keeps its
                    full amount label readable (it was truncating to
                    “Settle Rs 6,0…” on 390px). shrink-0 keeps it pinned
                    above the fold — the ScrollArea above does the scrolling. */}
                <div className="flex shrink-0 items-center gap-2 border-t border-border bg-card p-4">
                  {/* Generate Bill mode has NO backward Cancel (user request) —
                      the bill settles on this page */}
                  {!generateBill && (
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy} aria-label="Cancel">
                      <X className="size-4 sm:hidden" />
                      <span className="hidden sm:inline">Cancel</span>
                    </Button>
                  )}
                  {onGenerateBill && (
                    <Button
                      variant="outline"
                      className="gap-1.5"
                      disabled={busy}
                      onClick={() => onGenerateBill(order)}
                      title="Preview the customer bill — printable final invoice"
                    >
                      <ReceiptText className="size-4" />
                      <span className="hidden sm:inline">Preview Bill</span>
                    </Button>
                  )}
                  <div className="hidden flex-1 sm:block" />
                  <Button
                    className="min-w-0 flex-1 justify-center gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 sm:flex-none"
                    disabled={busy || !!amountError || !!tenderedError || (method === 'room_charge' && !roomGuest)}
                    onClick={addPayment}
                  >
                    {busy ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Plus className="size-4 shrink-0" />}
                    <span className="min-w-0 truncate">{amount >= remaining - 0.011 ? `Settle ${fmt(remaining)}` : 'Add payment'}</span>
                    <ArrowRight className="hidden size-4 shrink-0 sm:block" />
                  </Button>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* ── success + receipt ── dvh-capped + bounded rows (same
             mobile/tablet fix as the pay step): the receipt pane scrolls
             internally, the Next actions stay reachable */
          <div className="grid min-h-0 max-h-[min(80dvh,calc(100dvh-11rem))] grid-rows-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_260px] md:grid-rows-1">
            <ScrollArea className="min-h-0">
              <div className="p-5">
                <div className="mb-4 flex items-center gap-2.5">
                  {/* ⑩ Success State — animated check for the settled ticket */}
                  <AnimatedCheck className="size-10 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold">Ticket settled</p>
                    <p className="text-xs text-muted-foreground">
                      {settledDrafts.length} payment{settledDrafts.length > 1 ? 's' : ''} recorded · journal posted · bill {settledBillNo ?? `#${order.id.slice(-8).toUpperCase()}`}
                    </p>
                  </div>
                </div>

                {/* receipt preview */}
                <div className="mx-auto max-w-xs rounded-lg border border-dashed border-border bg-white p-4 font-mono text-[11px] leading-relaxed text-gray-900 shadow-sm dark:bg-gray-50">
                  <ReceiptBody
                    order={order}
                    payments={settledDrafts}
                    cashier={cashierName}
                    billNo={settledBillNo ?? order.billNo}
                  />
                </div>
              </div>
            </ScrollArea>

            <div className="flex flex-col gap-2 bg-muted/30 p-4">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Next</p>
              <Button className="gap-1.5 bg-orange-500 text-white hover:bg-orange-600" onClick={() => { onOpenChange(false); onNewSale?.() }}>
                New sale
              </Button>
              <Button variant="outline" className="gap-1.5" onClick={() => printReceipt(order, settledDrafts, cashierName, settledBillNo ?? order.billNo)}>
                <Printer className="size-4" /> Print receipt
              </Button>
              <Button variant="outline" className="gap-1.5" onClick={onViewPayments}>
                <Wallet className="size-4" /> View payments
              </Button>
              <Separator className="my-1" />
              <div className="space-y-1 text-[11px] text-muted-foreground">
                {settledDrafts.map((d, i) => {
                  const Meta = PAYMENT_METHODS.find((m) => m.id === d.method)
                  return (
                    <div key={i} className="flex justify-between gap-2">
                      <span>{Meta?.label ?? d.method}</span>
                      <span className="font-medium tabular-nums">{fmt(d.amount)}</span>
                    </div>
                  )
                })}
                {settledDrafts.some((d) => (d.changeAmount ?? 0) > 0) && (
                  <div className="flex justify-between gap-2 text-emerald-600">
                    <span>Change given</span>
                    <span className="font-medium tabular-nums">
                      {fmt(settledDrafts.reduce((s, d) => s + (d.changeAmount ?? 0), 0))}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ─── receipt ─────────────────────────────────────────────────────

function ReceiptBody({
  order, payments, cashier, billNo,
}: {
  order: PosOrder
  payments: DraftPayment[]
  cashier?: string
  /** the printed bill number (INV-0001 style) — set on settlement */
  billNo?: string | null
}) {
  const items = order.items.filter((i) => i.status !== 'voided')
  const net = round2(order.totalAmount - order.taxAmount)
  const now = new Date()
  return (
    <>
      <div className="text-center">
        <p className="text-sm font-bold tracking-wide">{order.outletName ?? 'Outlet'}</p>
        <p className="text-[10px] text-gray-500">Meridian Grand Hotel &amp; Spa</p>
        {/* Bill number FIRST — what the guest and the books reference */}
        <p className="mt-1 text-[12px] font-bold">Bill {billNo ?? `#${order.id.slice(-8).toUpperCase()}`}</p>
        <p className="text-[10px] text-gray-500">
          {now.toLocaleDateString()} {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </p>
        <p className="text-[10px] text-gray-500">
          {ORDER_TYPE_LABEL[order.orderType] ?? order.orderType}
          {order.tableNumber ? ` · Table ${order.tableNumber}` : ''}
          {order.guestName ? ` · ${order.guestName}` : ''}
        </p>
        {/* customer VAT/PAN — was missing from the settlement receipt
            (user report: fix the missing Vat/Pan no. in bills) */}
        {order.customerPanVat ? (
          <p className="text-[10px] text-gray-500">PAN/VAT: {order.customerPanVat}</p>
        ) : null}
      </div>
      <div className="my-2 border-t border-dashed border-border" />
      {items.map((i) => (
        <div key={i.id} className="flex justify-between gap-2">
          <span className="truncate">{i.quantity}× {i.name}</span>
          <span className="tabular-nums">{i.totalPrice.toFixed(2)}</span>
        </div>
      ))}
      <div className="my-2 border-t border-dashed border-border" />
      {order.discountAmount > 0 && (
        <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">-{order.discountAmount.toFixed(2)}</span></div>
      )}
      <div className="flex justify-between"><span>VAT (13%)</span><span className="tabular-nums">{order.taxAmount.toFixed(2)}</span></div>
      <div className="flex justify-between text-sm font-bold">
        <span>TOTAL</span><span className="tabular-nums">Rs {order.totalAmount.toFixed(2)}</span>
      </div>
      <div className="my-2 border-t border-dashed border-border" />
      <p className="font-semibold">Paid by</p>
      {payments.map((p, i) => {
        const Meta = PAYMENT_METHODS.find((m) => m.id === p.method)
        const detail =
          p.method === 'card' ? [p.cardType, p.cardLast4 ? `**** ${p.cardLast4}` : null].filter(Boolean).join(' ')
          : p.method === 'wallet_bank' ? [p.provider, p.referenceNo].filter(Boolean).join(' ')
          : p.method === 'credit' ? p.customerName
          : p.method === 'room_charge' ? `Room folio` : null
        return (
          <div key={i} className="flex justify-between">
            <span>{Meta?.label ?? p.method}{detail ? ` (${detail})` : ''}</span>
            <span className="tabular-nums">{p.amount.toFixed(2)}</span>
          </div>
        )
      })}
      {payments.some((p) => (p.changeAmount ?? 0) > 0) && (
        <div className="flex justify-between font-semibold">
          <span>Change</span>
          <span className="tabular-nums">{payments.reduce((s, p) => s + (p.changeAmount ?? 0), 0).toFixed(2)}</span>
        </div>
      )}
      <div className="my-2 border-t border-dashed border-border" />
      <div className="text-center text-[10px] text-gray-500">
        <p>Cashier: {cashier ?? order.serverName ?? '—'}</p>
        <p className="mt-1">VAT incl. · Net Rs {net.toFixed(2)}</p>
        <p className="mt-1.5 font-semibold">धन्यवाद — Thank you!</p>
      </div>
    </>
  )
}

/** Print the receipt through a hidden iframe (keeps the app DOM untouched). */
function printReceipt(order: PosOrder, payments: DraftPayment[], cashier?: string, billNo?: string | null): void {
  const items = order.items.filter((i) => i.status !== 'voided')
  const lines: string[] = []
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const row = (l: string, r: string) => `<div class="r"><span>${esc(l)}</span><span>${esc(r)}</span></div>`
  const rule = '<div class="rule"></div>'

  lines.push('<div class="c title">MERIDIAN GRAND HOTEL &amp; SPA</div>')
  lines.push(`<div class="c">${esc(order.outletName ?? 'Outlet')}</div>`)
  lines.push(`<div class="c sm b">Bill ${esc(billNo ?? '#' + order.id.slice(-8).toUpperCase())}</div>`)
  lines.push(`<div class="c sm">${new Date().toLocaleString()}</div>`)
  lines.push(`<div class="c sm">${esc(ORDER_TYPE_LABEL[order.orderType] ?? order.orderType)}${order.tableNumber ? ` · Table ${order.tableNumber}` : ''}${order.guestName ? ` · ${esc(order.guestName)}` : ''}</div>`)
  // customer VAT/PAN on the printed settlement receipt (user report)
  if (order.customerPanVat) lines.push(`<div class="c sm">PAN/VAT: ${esc(order.customerPanVat)}</div>`)
  lines.push(rule)
  for (const i of items) lines.push(row(`${i.quantity}x ${i.name}`, i.totalPrice.toFixed(2)))
  lines.push(rule)
  if (order.discountAmount > 0) lines.push(row('Discount', `-${order.discountAmount.toFixed(2)}`))
  lines.push(row('VAT (13%)', order.taxAmount.toFixed(2)))
  lines.push(row('TOTAL', `Rs ${order.totalAmount.toFixed(2)}`).replace('class="r"', 'class="r b"'))
  lines.push(rule)
  lines.push('<div class="c sm b">PAID BY</div>')
  for (const p of payments) {
    const Meta = PAYMENT_METHODS.find((m) => m.id === p.method)
    const detail =
      p.method === 'card' ? [p.cardType, p.cardLast4 ? `**** ${p.cardLast4}` : null].filter(Boolean).join(' ')
      : p.method === 'wallet_bank' ? [p.provider, p.referenceNo].filter(Boolean).join(' ')
      : p.method === 'credit' ? p.customerName
      : p.method === 'room_charge' ? 'Room folio' : ''
    lines.push(row(`${Meta?.label ?? p.method}${detail ? ` (${detail})` : ''}`, p.amount.toFixed(2)))
  }
  const changeTotal = payments.reduce((s, p) => s + (p.changeAmount ?? 0), 0)
  if (changeTotal > 0) lines.push(row('CHANGE', changeTotal.toFixed(2)))
  lines.push(rule)
  lines.push(`<div class="c sm">Cashier: ${esc(cashier ?? order.serverName ?? '—')}</div>`)
  lines.push('<div class="c b">धन्यवाद — Thank you!</div>')

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { font-family: 'Courier New', monospace; font-size: 12px; color: #000; margin: 0; padding: 8px; width: 72mm; }
    .r { display: flex; justify-content: space-between; gap: 8px; }
    .r span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .c { text-align: center; } .title { font-weight: bold; font-size: 14px; }
    .sm { font-size: 10px; color: #333; } .b { font-weight: bold; }
    .rule { border-top: 1px dashed #000; margin: 6px 0; }
  </style></head><body>${lines.join('\n')}</body></html>`

  const iframe = document.createElement('iframe')
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(iframe)
  const doc = iframe.contentDocument
  if (!doc) { iframe.remove(); return }
  doc.open()
  doc.write(html)
  doc.close()
  window.setTimeout(() => {
    iframe.contentWindow?.focus()
    iframe.contentWindow?.print()
    window.setTimeout(() => iframe.remove(), 1000)
  }, 80)
}

// re-export so TerminalView can share the icon map if needed
export { METHOD_ICONS }
