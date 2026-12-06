'use client'

/**
 * TicketDialogs — the terminal's ticket-operation dialogs:
 *
 *   • GuestDetailsDialog  — capture guest details; the parent runs update_guest
 *                           on a saved ticket or feeds them to create_order
 *   • TransferTableDialog — move a ticket to another table
 *   • SplitBillDialog     — move selected items onto a new bill
 *   • MergeBillsDialog    — fold other open tickets (same outlet) into this one
 *   • CompDialog          — comp the whole ticket or a single item (manager ok)
 *   • CancelOrderDialog   — cancel the whole open ticket with a reason
 *   • CancelItemDialog    — cancel a single item with a reason
 *   • ReservationsDialog  — today's bookings (seat / cancel / no-show) + new
 *                           booking form
 *   • AddWaiterDialog     — quick-add a staff waiter ('+' beside pickers)
 *   • AddDeliveryPersonDialog — quick-add a take-away rider (no login)
 *
 * Every dialog is controlled (open / onOpenChange), purely presentational and
 * reports back through a single callback — the mutations themselves run in
 * TerminalView through usePosAction, with the shared `busy` flag disabling the
 * submit buttons while a mutation is in flight.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle, Armchair, ArrowRightLeft, BedDouble, Bike, CalendarClock, CalendarDays, Check, Clock, Gift, Loader2,
  Mail, Merge, Pencil, PartyPopper, Phone, Scissors, ShoppingBag, Trash2, UserRound, Users, UserX, X, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  fmt, fmtTime, ORDER_TYPE_LABEL,
  type PosOrder, type PosOutlet, type PosReservation, type PosTable,
  type InHouseGuest, type PosDeliveryPerson,
} from './pos-data'

// ─── shared helpers ───────────────────────────────────────────────

/** Group tables by zone (null/empty zone → 'Main Hall'), zones sorted A→Z. */
export function groupByZone(tables: PosTable[]): { zone: string; tables: PosTable[] }[] {
  const groups = new Map<string, PosTable[]>()
  for (const t of [...tables].sort((a, b) => a.number - b.number)) {
    const z = t.zone?.trim() || 'Main Hall'
    const arr = groups.get(z)
    if (arr) arr.push(t)
    else groups.set(z, [t])
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([zone, ts]) => ({ zone, tables: ts }))
}

/** Labelled textarea used by every reason-required flow. */
function ReasonField({
  value, onChange, label = 'Reason', placeholder, required = true, rows = 2,
}: {
  value: string
  onChange: (v: string) => void
  label?: string
  placeholder?: string
  required?: boolean
  rows?: number
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">
        {label}
        {required && <span className="ml-0.5 text-rose-500">*</span>}
      </Label>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="text-xs"
      />
    </div>
  )
}

/** Quick-pick chips for the reason field — one tap fills the textarea, the
 *  cashier can still edit or type a custom reason below the chips. */
function ReasonChips({
  reasons, onPick, active,
}: {
  reasons: string[]
  onPick: (v: string) => void
  active: string
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {reasons.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={active === r}
          onClick={() => onPick(r)}
          className={cn(
            'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
            active === r
              ? 'border-rose-400 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-300'
              : 'border-border text-muted-foreground hover:border-rose-300 hover:text-foreground',
          )}
        >
          {r}
        </button>
      ))}
    </div>
  )
}

/** Common cancellation reasons (Nepal F&B) — order-level. */
const CANCEL_ORDER_REASONS = [
  'Guest cancelled',
  'Wrong order punched',
  'Duplicate ticket',
  'Guest walked out',
  'Kitchen cannot serve',
]

/** Common cancellation reasons — item-level. */
const CANCEL_ITEM_REASONS = [
  'Wrong item punched',
  'Kitchen out of stock',
  'Guest changed mind',
  'Duplicate item',
  'Returned — quality',
]

function ticketLabel(order: PosOrder): string {
  if (order.tableNumber != null) return `Table ${order.tableNumber}`
  const t = ORDER_TYPE_LABEL[order.orderType] ?? order.orderType
  return order.guestName ? `${t} · ${order.guestName}` : t
}

// ─── 1 · Guest details ────────────────────────────────────────────

export interface GuestDetailsValues {
  guestName: string
  guestPhone: string
  guestCount: number
  notes: string
}

export function GuestDetailsDialog({
  open, onOpenChange, order, initial, busy, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** saved order → edit mode (parent runs update_guest); null → pre-order capture */
  order: PosOrder | null
  initial?: Partial<GuestDetailsValues>
  busy: boolean
  onSaved: (values: GuestDetailsValues) => void
}) {
  const [guestName, setGuestName] = React.useState('')
  const [guestPhone, setGuestPhone] = React.useState('')
  const [guestCount, setGuestCount] = React.useState(2)
  const [notes, setNotes] = React.useState('')

  // `order` / `initial` are kept in refs so the reset only fires on open —
  // otherwise a background refetch (new object identities) would wipe what
  // the cashier is typing.
  const orderRef = React.useRef(order)
  React.useEffect(() => { orderRef.current = order }, [order])
  const initialRef = React.useRef(initial)
  React.useEffect(() => { initialRef.current = initial }, [initial])

  React.useEffect(() => {
    if (open) {
      const o = orderRef.current
      const init = initialRef.current
      setGuestName(o?.guestName ?? init?.guestName ?? '')
      setGuestPhone(o?.guestPhone ?? init?.guestPhone ?? '')
      setGuestCount(Math.max(1, o?.guestCount ?? init?.guestCount ?? 2))
      setNotes(o?.notes ?? init?.notes ?? '')
    }
  }, [open])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const values: GuestDetailsValues = {
      guestName: guestName.trim(),
      guestPhone: guestPhone.trim(),
      guestCount: Math.max(1, Math.floor(Number(guestCount) || 1)),
      notes: notes.trim(),
    }
    onSaved(values)
    // pre-order capture is synchronous — close immediately; in order mode the
    // parent closes the dialog once its update_guest mutation succeeds
    if (!order) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <UserRound className="size-4 text-orange-500" /> Guest details
          </DialogTitle>
          <DialogDescription className="text-xs">
            {order
              ? `Update the guest on ${ticketLabel(order)}.`
              : 'Capture the guest for the new ticket — name, pax and any notes.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="gd-name">Guest name</Label>
            <Input
              id="gd-name"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="e.g. Ramesh Sharma"
              className="h-8 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="gd-phone">Phone</Label>
              <Input
                id="gd-phone"
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value)}
                placeholder="98…"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="gd-pax">Guests (pax)</Label>
              <Input
                id="gd-pax"
                type="number"
                min={1}
                value={guestCount}
                onChange={(e) => setGuestCount(Number(e.target.value) || 1)}
                className="h-8 text-xs"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="gd-notes">Ticket notes</Label>
            <Textarea
              id="gd-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Allergies, occasion, seating preference…"
              rows={2}
              className="text-xs"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="gap-1.5" disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {order ? 'Save details' : 'Capture details'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 2 · Table transfer (another table, or Room Service) ──────────

export function TransferTableDialog({
  open, onOpenChange, order, tables, inHouseGuests, deliveryPersons, busy,
  onTransfer, onTransferToRoom, onTransferToTakeAway, onTransferToBanquet,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  /** the order's outlet tables WITH live status (occupied/reserved/…) — the
   *  dialog itself disables the current, occupied and reserved tables */
  tables: PosTable[]
  /** in-house guests — the Room Service destination (folio charge) */
  inHouseGuests: InHouseGuest[]
  /** take-away riders — optional assignment when converting the ticket */
  deliveryPersons: PosDeliveryPerson[]
  busy: boolean
  onTransfer: (toTableNumber: number, reason?: string) => void
  /** room-service transfer — the table is cleared and the ticket charges to
   *  the picked guest's folio */
  onTransferToRoom: (reservationId: string, reason?: string) => void
  /** take-away transfer — the table is cleared and the ticket becomes a
   *  take-away order (user request: more transfer destinations) */
  onTransferToTakeAway: (reason?: string, deliveryPersonId?: string) => void
  /** banquet transfer — the ticket becomes a banquet (event) order and the
   *  table is freed (user request) */
  onTransferToBanquet: (reason?: string) => void
}) {
  type Mode = 'table' | 'room' | 'takeaway' | 'banquet'
  const [mode, setMode] = React.useState<Mode>('table')
  const [selected, setSelected] = React.useState<number | null>(null)
  const [roomGuest, setRoomGuest] = React.useState<InHouseGuest | null>(null)
  const [riderId, setRiderId] = React.useState('')
  const [reason, setReason] = React.useState('')

  React.useEffect(() => {
    if (open) { setMode('table'); setSelected(null); setRoomGuest(null); setRiderId(''); setReason('') }
  }, [open])

  if (!order) return null

  const zones = groupByZone(tables)

  function canTransfer(t: PosTable): boolean {
    if (t.number === order?.tableNumber) return false
    return t.status === 'available' || t.status === 'dirty'
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (mode === 'room') {
      if (!roomGuest) { toast.error('Pick the in-house guest to move the ticket to'); return }
      onTransferToRoom(roomGuest.reservationId, reason.trim() || undefined)
      return
    }
    if (mode === 'takeaway') {
      onTransferToTakeAway(reason.trim() || undefined, riderId || undefined)
      return
    }
    if (mode === 'banquet') {
      onTransferToBanquet(reason.trim() || undefined)
      return
    }
    if (selected == null) { toast.error('Pick a table to transfer to'); return }
    onTransfer(selected, reason.trim() || undefined)
  }

  const DESTINATIONS: { id: Mode; label: string; icon: React.ElementType }[] = [
    { id: 'table', label: 'Another table', icon: Armchair },
    { id: 'room', label: 'Room Service', icon: BedDouble },
    { id: 'takeaway', label: 'Take-away', icon: ShoppingBag },
    { id: 'banquet', label: 'Banquet', icon: PartyPopper },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ArrowRightLeft className="size-4 text-orange-500" /> Table transfer
          </DialogTitle>
          <DialogDescription className="text-xs">
            Move {ticketLabel(order)} — {fmt(order.totalAmount)} — to another table, send the
            guests up as Room Service, or convert the ticket to Take-away / Banquet (their
            table is cleared for the next party).
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          {/* destination switch — Another table · Room Service · Take-away · Banquet */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1" role="tablist" aria-label="Transfer destination">
            {DESTINATIONS.map((d) => {
              const Icon = d.icon
              return (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === d.id}
                  onClick={() => setMode(d.id)}
                  className={cn(
                    'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-all',
                    mode === d.id
                      ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-3.5" />
                  {d.label}
                </button>
              )
            })}
          </div>

          {mode === 'table' ? (
            <div className="max-h-56 space-y-2.5 overflow-y-auto pr-1">
              {zones.length === 0 && (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                  No tables configured for this outlet
                </p>
              )}
              {zones.map(({ zone, tables: zoneTables }) => (
                <div key={zone}>
                  <p className="mb-1 text-[9px] font-semibold uppercase tracking-widest text-muted-foreground/70">{zone}</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {zoneTables.map((t) => {
                      const ok = canTransfer(t)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          disabled={!ok || busy}
                          onClick={() => setSelected(t.number)}
                          aria-label={`Table ${t.number}, ${t.seats} seats, ${t.status}`}
                          className={cn(
                            'flex h-16 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold transition-all',
                            ok
                              ? selected === t.number
                                ? 'border-orange-400 bg-orange-50 text-orange-700 ring-2 ring-orange-300 dark:bg-orange-950 dark:text-orange-300'
                                : 'border-border bg-card hover:border-orange-400'
                              : 'cursor-not-allowed border-border bg-muted/50 opacity-50',
                          )}
                        >
                          <span>T{t.number}</span>
                          <span className="flex items-center gap-0.5 text-[9px] font-normal opacity-70">
                            <Users className="size-2.5" />{t.seats}
                          </span>
                          {t.status === 'dirty' && <Badge variant="outline" className="px-1 text-[8px]">dirty</Badge>}
                          {t.status === 'occupied' && <span className="text-[8px] font-normal">occupied</span>}
                          {t.status === 'reserved' && <span className="text-[8px] font-normal">reserved</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : mode === 'room' ? (
            <div className="space-y-2">
              {inHouseGuests.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                  No in-house guests — check the guest in at Front Desk first
                </p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {inHouseGuests.map((g) => (
                    <button
                      key={g.reservationId}
                      type="button"
                      disabled={busy}
                      onClick={() => setRoomGuest(g)}
                      className={cn(
                        'flex w-full items-center justify-between rounded-lg border p-2.5 text-left text-xs transition-colors',
                        roomGuest?.reservationId === g.reservationId
                          ? 'border-orange-400 bg-orange-50 ring-1 ring-orange-300 dark:bg-orange-950'
                          : 'border-border hover:border-orange-300',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                          <BedDouble className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold">Room {g.roomNumber}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">{g.guestName}</span>
                        </span>
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">Folio {fmt(g.folioBalance)}</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="flex items-start gap-1.5 rounded-lg bg-violet-50 p-2 text-[11px] leading-relaxed text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
                <BedDouble className="mt-0.5 size-3.5 shrink-0" />
                The ticket converts to Room Service charged to the guest&apos;s folio, and{' '}
                {order.tableNumber != null ? `T${order.tableNumber}` : 'the table'} is cleared immediately.
              </p>
            </div>
          ) : mode === 'takeaway' ? (
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Delivery person (optional)</Label>
                <Select value={riderId || undefined} onValueChange={setRiderId}>
                  <SelectTrigger className="h-9 text-xs" aria-label="Delivery person for the take-away">
                    <SelectValue placeholder="Assign later in Customer Info" />
                  </SelectTrigger>
                  <SelectContent>
                    {deliveryPersons.map((d) => (
                      <SelectItem key={d.id} value={d.id} className="text-xs">
                        <span className="inline-flex items-center gap-2">
                          <Bike className="size-3.5 shrink-0 text-amber-600" />
                          <span className="font-semibold">{d.name}</span>
                          {d.phone ? <span className="text-[11px] text-muted-foreground">{d.phone}</span> : null}
                        </span>
                      </SelectItem>
                    ))}
                    {deliveryPersons.length === 0 && (
                      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                        No delivery persons yet — add one from the terminal
                      </p>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-[11px] leading-relaxed text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                <ShoppingBag className="mt-0.5 size-3.5 shrink-0" />
                The ticket converts to Take-away and{' '}
                {order.tableNumber != null ? `T${order.tableNumber}` : 'the table'} is cleared immediately.
                Rider, customer name, phone and address are completed in the Customer Info tab
                before the next punch.
              </p>
            </div>
          ) : (
            <p className="flex items-start gap-1.5 rounded-lg bg-rose-50 p-2.5 text-[11px] leading-relaxed text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              <PartyPopper className="mt-0.5 size-3.5 shrink-0" />
              The ticket becomes a <strong>Banquet (event) order</strong> and{' '}
              {order.tableNumber != null ? `T${order.tableNumber}` : 'the table'} is freed for the
              floor immediately. The waiter assignment carries over; settle it like any other ticket.
            </p>
          )}

          <ReasonField
            value={reason}
            onChange={setReason}
            label="Reason (optional)"
            required={false}
            placeholder="e.g. Guest moved to the terrace"
          />

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="gap-1.5"
              disabled={busy || (mode === 'table' ? selected == null : mode === 'room' ? !roomGuest : false)}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRightLeft className="size-3.5" />}
              {mode === 'room'
                ? (roomGuest ? `Move to Room ${roomGuest.roomNumber}` : 'Move to room')
                : mode === 'takeaway'
                  ? 'Move to Take-away'
                  : mode === 'banquet'
                    ? 'Move to Banquet'
                    : (selected != null ? `Transfer to T${selected}` : 'Transfer')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 3 · Split bill ───────────────────────────────────────────────

export function SplitBillDialog({
  open, onOpenChange, order, tables, busy, onSplit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  /** the order's outlet tables WITH live status — used to pick the table the
   *  split ticket moves to (split table); occupied tables are not offered */
  tables: PosTable[]
  busy: boolean
  onSplit: (itemIds: string[], guestName?: string, toTableNumber?: number) => void
}) {
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [guestName, setGuestName] = React.useState('')
  // null = keep the ticket at the source table (or no table when the source
  // has none); a number = move the split ticket to that table
  const [toTable, setToTable] = React.useState<number | null>(null)

  React.useEffect(() => {
    if (open) { setSelected(new Set()); setGuestName(''); setToTable(null) }
  }, [open])

  if (!order) return null

  const items = order.items.filter((i) => i.status !== 'voided')
  const selectedSubtotal = items
    .filter((i) => selected.has(i.id))
    .reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  // split-table targets: free (or dirty) tables of this outlet, minus the
  // source table itself — an occupied table belongs to another party
  const tableTargets = order.orderType === 'dine_in'
    ? tables.filter((t) => t.number !== order.tableNumber && (t.status === 'available' || t.status === 'dirty'))
    : []

  function toggle(id: string, disabled: boolean) {
    if (disabled) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (selected.size === 0) { toast.error('Select at least one item to split off'); return }
    onSplit(Array.from(selected), guestName.trim() || undefined, toTable ?? undefined)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Scissors className="size-4 text-orange-500" /> Table splitting
          </DialogTitle>
          <DialogDescription className="text-xs">
            Split the party — move the ticked items onto a brand-new ticket, optionally at another table.
            Tax and service settle per bill; subtotal shown is pre-tax.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {items.length === 0 && (
              <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                No items on this ticket yet
              </p>
            )}
            {items.map((i) => {
              const comped = !!i.isComplimentary
              return (
                <label
                  key={i.id}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg border border-border p-2',
                    comped ? 'opacity-60' : 'cursor-pointer hover:border-orange-300',
                    selected.has(i.id) && 'border-orange-400 bg-orange-50/60 dark:bg-orange-950/30',
                  )}
                >
                  <Checkbox
                    checked={selected.has(i.id)}
                    disabled={comped || busy}
                    onCheckedChange={() => toggle(i.id, comped)}
                    aria-label={`Select ${i.name ?? 'item'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{i.name ?? 'Item'}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {fmt(i.unitPrice)} × {i.quantity}{i.notes ? ` · “${i.notes}”` : ''}
                    </p>
                  </div>
                  {comped && (
                    <Badge className="gap-0.5 bg-violet-100 px-1 text-[9px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                      <Gift className="size-2.5" />COMP
                    </Badge>
                  )}
                  <span className="text-xs font-semibold">{fmt(i.unitPrice * i.quantity)}</span>
                </label>
              )
            })}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="split-guest">New bill guest (optional)</Label>
            <Input
              id="split-guest"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="e.g. Sharma (half)"
              className="h-8 text-xs"
            />
          </div>

          {/* split table — where does the new ticket sit? */}
          {order.orderType === 'dine_in' && (
            <div className="space-y-1.5">
              <Label className="text-xs">New bill’s table</Label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setToTable(null)}
                  aria-pressed={toTable == null}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-all',
                    toTable == null
                      ? 'border-orange-400 bg-orange-50 text-orange-700 ring-1 ring-orange-300 dark:bg-orange-950 dark:text-orange-300'
                      : 'border-border bg-card hover:border-orange-300',
                  )}
                >
                  {order.tableNumber != null ? `T${order.tableNumber} · same table` : 'No table'}
                </button>
                {tableTargets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    disabled={busy}
                    onClick={() => setToTable(t.number)}
                    aria-pressed={toTable === t.number}
                    title={`Table ${t.number} · ${t.seats} seats${t.status === 'dirty' ? ' · dirty' : ''}`}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-all',
                      toTable === t.number
                        ? 'border-orange-400 bg-orange-50 text-orange-700 ring-1 ring-orange-300 dark:bg-orange-950 dark:text-orange-300'
                        : 'border-border bg-card hover:border-orange-300',
                    )}
                  >
                    T{t.number}
                    <span className="flex items-center gap-0.5 text-[9px] font-normal opacity-70">
                      <Users className="size-2.5" />{t.seats}
                    </span>
                    {t.status === 'dirty' && <span className="text-[9px] font-normal opacity-70">dirty</span>}
                  </button>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Pick another table to move the split bill there (split table), or keep it at
                {order.tableNumber != null ? ` T${order.tableNumber} — both bills stay on the same table.` : ' no table.'}
              </p>
            </div>
          )}

          <Separator />
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              New bill subtotal · {selected.size} item{selected.size === 1 ? '' : 's'} selected
            </span>
            <span className="font-bold">{fmt(selectedSubtotal)}</span>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="gap-1.5" disabled={busy || selected.size === 0}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Split off {fmt(selectedSubtotal)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 4 · Merge bills ──────────────────────────────────────────────

export function MergeBillsDialog({
  open, onOpenChange, order, openOrders, busy, onMerge,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  openOrders: PosOrder[]
  busy: boolean
  onMerge: (sourceOrderIds: string[]) => void
}) {
  const [selected, setSelected] = React.useState<Set<string>>(new Set())

  React.useEffect(() => {
    if (open) setSelected(new Set())
  }, [open])

  if (!order) return null

  const others = openOrders.filter((o) => o.id !== order.id && o.outletId === order.outletId)

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (selected.size === 0) { toast.error('Select at least one ticket to merge in'); return }
    onMerge(Array.from(selected))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Merge className="size-4 text-orange-500" /> Merge bills
          </DialogTitle>
          <DialogDescription className="text-xs">
            Fold other open tickets from this outlet into {ticketLabel(order)}. Their items and totals move onto this bill.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {others.length === 0 && (
              <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                No other open tickets in this outlet
              </p>
            )}
            {others.map((o) => {
              const itemCount = o.items.filter((i) => i.status !== 'voided').length
              return (
                <label
                  key={o.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg border border-border p-2 hover:border-orange-300',
                    selected.has(o.id) && 'border-orange-400 bg-orange-50/60 dark:bg-orange-950/30',
                  )}
                >
                  <Checkbox
                    checked={selected.has(o.id)}
                    disabled={busy}
                    onCheckedChange={() => toggle(o.id)}
                    aria-label={`Merge ticket ${o.tableNumber != null ? `table ${o.tableNumber}` : o.id}`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">
                      {o.tableNumber != null ? `Table ${o.tableNumber}` : (ORDER_TYPE_LABEL[o.orderType] ?? o.orderType)}
                      {o.guestName && <span className="ml-1.5 font-normal text-muted-foreground">· {o.guestName}</span>}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {itemCount} item{itemCount === 1 ? '' : 's'} · {ORDER_TYPE_LABEL[o.orderType] ?? o.orderType}
                      {o.splitFromId ? ' · split' : ''}{o.mergedFrom ? ' · merged' : ''}
                    </p>
                  </div>
                  <span className="text-xs font-semibold">{fmt(o.totalAmount)}</span>
                </label>
              )
            })}
          </div>

          <p className="flex items-start gap-1.5 rounded-lg bg-muted/60 p-2 text-[11px] leading-relaxed text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
            Selected tickets are retired — their items, guests and totals land on this bill. Only unpaid tickets can merge.
          </p>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="gap-1.5" disabled={busy || selected.size === 0}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Merge {selected.size > 0 ? `${selected.size} ticket${selected.size === 1 ? '' : 's'}` : ''}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 5 · Comp (order / item) ──────────────────────────────────────

export function CompDialog({
  open, onOpenChange, order, busy, onComp,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  busy: boolean
  onComp: (payload: { reason: string; approvedBy: string }) => void
}) {
  const [reason, setReason] = React.useState('')
  const [approvedBy, setApprovedBy] = React.useState('')

  React.useEffect(() => {
    if (open) { setReason(''); setApprovedBy('') }
  }, [open])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!reason.trim()) { toast.error('A reason is required for a complimentary order'); return }
    if (!approvedBy.trim()) { toast.error('Manager approval name is required'); return }
    onComp({ reason: reason.trim(), approvedBy: approvedBy.trim() })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Gift className="size-4 text-violet-500" /> Complimentary Order
          </DialogTitle>
          <DialogDescription className="text-xs">
            {order ? `Mark ${ticketLabel(order)} (${fmt(order.totalAmount)}) as complimentary.` : 'Mark the order as complimentary.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <ReasonField
            value={reason}
            onChange={setReason}
            label="Reason (required)"
            placeholder="e.g. Guest complaint — delayed order"
          />

          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="comp-by">
              Approved by (Manager / Admin) <span className="text-rose-500">*</span>
            </Label>
            <Input
              id="comp-by"
              value={approvedBy}
              onChange={(e) => setApprovedBy(e.target.value)}
              placeholder="e.g. S. Karki (F&B Manager)"
              className="h-8 text-xs"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="gap-1.5 bg-violet-600 text-white hover:bg-violet-700" disabled={busy || !reason.trim() || !approvedBy.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Gift className="size-3.5" />}
              Approve &amp; Comp Order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 5b · Rename items (bill presentation) ─────────────────────

/**
 * Rename Item — set the label that prints on the INVOICE BILL. The original
 * menu name stays everywhere else: KOT/BOT keep printing it (the kitchen
 * preps the real item) and the database keeps both names, so any future bill
 * (re)print shows the renamed label (user request).
 */
export function RenameItemsDialog({
  open, onOpenChange, order, busy, onRename,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  busy: boolean
  onRename: (itemId: string, displayName: string) => void
}) {
  const [edits, setEdits] = React.useState<Record<string, string>>({})

  React.useEffect(() => {
    if (open) setEdits({})
  }, [open])

  if (!order) return null
  const active = order.items.filter((i) => i.status !== 'voided')

  function submitOne(e: React.FormEvent<HTMLFormElement>, itemId: string) {
    e.preventDefault()
    const value = (edits[itemId] ?? '').trim()
    if (!value) { toast.error('Enter a bill name first'); return }
    onRename(itemId, value)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Pencil className="size-4 text-blue-600" /> Rename Item
          </DialogTitle>
          <DialogDescription className="text-xs">
            {ticketLabel(order)} — the new name prints on the invoice bill only. KOT/BOT and records keep the original menu name.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {active.map((i) => {
            const value = edits[i.id] ?? i.displayName ?? ''
            const dirty = value.trim() !== '' && value.trim() !== (i.displayName ?? '')
            const renamed = !!i.displayName && i.displayName !== i.name
            return (
              <form
                key={i.id}
                onSubmit={(e) => submitOne(e, i.id)}
                className="rounded-xl border border-border bg-card p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[12px] font-semibold text-foreground" title={i.name}>
                    {i.name} <span className="font-normal text-muted-foreground">× {i.quantity}</span>
                  </span>
                  {renamed && (
                    <Badge variant="outline" className="shrink-0 gap-1 text-[9px] font-normal text-blue-600">
                      <Check className="size-3" /> bill name set
                    </Badge>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <Input
                    value={value}
                    onChange={(e) => setEdits((s) => ({ ...s, [i.id]: e.target.value }))}
                    placeholder={`Bill name (default: ${i.name ?? 'item'})`}
                    aria-label={`Bill name for ${i.name}`}
                    className="h-8 text-xs"
                    maxLength={80}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="h-8 shrink-0 gap-1 px-2.5 text-[11px]"
                    disabled={busy || !dirty}
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Pencil className="size-3.5" />}
                    Save
                  </Button>
                </div>
                {renamed && (
                  <p className="mt-1 truncate text-[10px] text-muted-foreground">
                    Bill prints “{i.displayName}” · KOT/BOT prints “{i.name}”
                  </p>
                )}
              </form>
            )
          })}
          {active.length === 0 && (
            <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              No punched items on this ticket yet
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── 6 · Cancel order ─────────────────────────────────────────────

export function CancelOrderDialog({
  open, onOpenChange, order, busy, onCancel,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  busy: boolean
  onCancel: (reason: string) => void
}) {
  const [reason, setReason] = React.useState('')

  React.useEffect(() => {
    if (open) setReason('')
  }, [open])

  if (!order) return null

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!reason.trim()) { toast.error('A cancel reason is required'); return }
    onCancel(reason.trim())
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <XCircle className="size-4 text-rose-500" /> Cancel order
          </DialogTitle>
          <DialogDescription className="text-xs">
            Cancels the whole punched ticket for {ticketLabel(order)} — {fmt(order.totalAmount)} · {order.items.filter((i) => i.status !== 'voided').length} item(s) already sent.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <p className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] leading-relaxed text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            Only punched orders can be cancelled — every sent item is voided with the reason below. Settled bills must be refunded instead.
          </p>

          <div className="space-y-1.5">
            <Label className="text-xs">
              Reason <span className="text-rose-500">*</span>
            </Label>
            <ReasonChips reasons={CANCEL_ORDER_REASONS} onPick={setReason} active={reason} />
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Guest walked out before ordering"
              rows={2}
              className="text-xs"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Keep ticket
            </Button>
            <Button type="submit" size="sm" variant="destructive" className="gap-1.5" disabled={busy || !reason.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <XCircle className="size-3.5" />}
              Cancel order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 7 · Cancel item ──────────────────────────────────────────────

export function CancelItemDialog({
  open, onOpenChange, itemName, busy, onCancel,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  itemName: string
  busy: boolean
  onCancel: (reason: string) => void
}) {
  const [reason, setReason] = React.useState('')

  React.useEffect(() => {
    if (open) setReason('')
  }, [open])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!reason.trim()) { toast.error('A cancel reason is required'); return }
    onCancel(reason.trim())
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Trash2 className="size-4 text-rose-500" /> Cancel item
          </DialogTitle>
          <DialogDescription className="text-xs">
            Remove {itemName} from the ticket — the value is voided and the reason logged.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <p className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] leading-relaxed text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            Only punched items can be cancelled — the item is voided from the bill and the reason is logged for the cancel report.
          </p>

          <div className="space-y-1.5">
            <Label className="text-xs">
              Reason <span className="text-rose-500">*</span>
            </Label>
            <ReasonChips reasons={CANCEL_ITEM_REASONS} onPick={setReason} active={reason} />
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Wrong order fired to kitchen"
              rows={2}
              className="text-xs"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Keep item
            </Button>
            <Button type="submit" size="sm" variant="destructive" className="gap-1.5" disabled={busy || !reason.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              Cancel item
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── 8 · Reservations ─────────────────────────────────────────────

export interface ReservationCreatePayload {
  outletId: string
  guestName: string
  guestPhone?: string
  partySize: number
  reservedAt: string // ISO
  tableNumber?: number
  notes?: string
}

export type ReservationStatus = 'booked' | 'seated' | 'completed' | 'cancelled' | 'no_show'

const RESV_STATUS_STYLE: Record<string, string> = {
  booked: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  seated: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  no_show: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

/** datetime-local value for today 19:00 (default booking slot). */
function defaultReservationDateTime(): string {
  const d = new Date()
  d.setHours(19, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function ReservationsDialog({
  open, onOpenChange, outlets, outletId, tables, reservations, busy, onCreate, onUpdateStatus, onSeat,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  outlets: PosOutlet[]
  outletId: string
  tables: PosTable[]
  reservations: PosReservation[]
  busy: boolean
  onCreate: (payload: ReservationCreatePayload) => void
  onUpdateStatus: (reservationId: string, status: ReservationStatus) => void
  onSeat: (reservationId: string, tableNumber?: number) => void
}) {
  const [formName, setFormName] = React.useState('')
  const [formPhone, setFormPhone] = React.useState('')
  const [formParty, setFormParty] = React.useState(2)
  const [formWhen, setFormWhen] = React.useState(defaultReservationDateTime())
  const [formTable, setFormTable] = React.useState('none')
  const [formNotes, setFormNotes] = React.useState('')
  const [seatingId, setSeatingId] = React.useState<string | null>(null)
  const [seatTable, setSeatTable] = React.useState('none')

  React.useEffect(() => {
    if (open) {
      setFormName(''); setFormPhone(''); setFormParty(2)
      setFormWhen(defaultReservationDateTime()); setFormTable('none'); setFormNotes('')
      setSeatingId(null)
    }
  }, [open])

  const outletName = outlets.find((o) => o.id === outletId)?.name ?? 'outlet'
  const outletTables = tables.filter((t) => t.outletId === outletId)
  // new bookings only offer tables that are free right now (available / dirty)
  const bookableTables = outletTables.filter((t) => t.status === 'available' || t.status === 'dirty')

  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const upcoming = reservations
    .filter((r) => r.outletId === outletId && new Date(r.reservedAt).getTime() >= startOfToday.getTime())
    .sort((a, b) => new Date(a.reservedAt).getTime() - new Date(b.reservedAt).getTime())

  function seatableTables(forReservation: PosReservation): PosTable[] {
    return outletTables
      .filter((t) => t.status === 'available' || t.status === 'dirty' || t.number === forReservation.tableNumber)
      .sort((a, b) => a.number - b.number)
  }

  function startSeat(r: PosReservation) {
    setSeatingId(r.id)
    const free = seatableTables(r)
    setSeatTable(r.tableNumber != null ? String(r.tableNumber) : free.length > 0 ? String(free[0].number) : 'none')
  }

  function submitBooking(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!formName.trim()) { toast.error('Guest name is required'); return }
    const party = Math.floor(Number(formParty) || 0)
    if (party < 1) { toast.error('Party size must be at least 1'); return }
    const when = new Date(formWhen)
    if (Number.isNaN(when.getTime())) { toast.error('Pick a date and time'); return }
    onCreate({
      outletId,
      guestName: formName.trim(),
      guestPhone: formPhone.trim() || undefined,
      partySize: party,
      reservedAt: when.toISOString(),
      tableNumber: formTable !== 'none' ? Number(formTable) : undefined,
      notes: formNotes.trim() || undefined,
    })
    // reset for the next booking — the dialog stays open for back-to-back entries
    setFormName(''); setFormPhone(''); setFormParty(2)
    setFormWhen(defaultReservationDateTime()); setFormTable('none'); setFormNotes('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="size-4 text-violet-500" /> Reservations — {outletName}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Bookings for today and upcoming. Seat a guest to open their ticket instantly.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
          {/* ── (a) today & upcoming ── */}
          <section aria-label="Today and upcoming reservations">
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Today &amp; Upcoming · {upcoming.length}
            </h4>
            {upcoming.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                No reservations booked for this outlet
              </p>
            ) : (
              <ul className="space-y-1.5">
                {upcoming.map((r) => (
                  <li key={r.id} className="rounded-xl border border-border p-2.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="flex items-center gap-1 text-xs font-semibold">
                        <Clock className="size-3.5 text-muted-foreground" />
                        {fmtTime(r.reservedAt)}
                      </span>
                      <span className="text-xs font-semibold">{r.guestName}</span>
                      <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                        <Users className="size-3" />{r.partySize}
                      </span>
                      {r.tableNumber != null && (
                        <Badge variant="outline" className="text-[10px]">T{r.tableNumber}</Badge>
                      )}
                      <Badge className={cn('text-[10px] capitalize', RESV_STATUS_STYLE[r.status] ?? '')}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                      {r.guestPhone && (
                        <span className="text-[11px] text-muted-foreground">{r.guestPhone}</span>
                      )}
                      {r.status === 'booked' && (
                        <span className="ml-auto flex items-center gap-1">
                          <Button
                            size="sm" variant="outline"
                            className="h-7 gap-1 px-2 text-[11px]"
                            disabled={busy}
                            onClick={() => startSeat(r)}
                          >
                            <Users className="size-3" /> Seat
                          </Button>
                          <Button
                            size="sm" variant="ghost"
                            className="h-7 gap-1 px-2 text-[11px] text-rose-600 hover:text-rose-700 dark:text-rose-400"
                            disabled={busy}
                            onClick={() => onUpdateStatus(r.id, 'cancelled')}
                          >
                            <X className="size-3" /> Cancel
                          </Button>
                          <Button
                            size="sm" variant="ghost"
                            className="h-7 gap-1 px-2 text-[11px] text-rose-600 hover:text-rose-700 dark:text-rose-400"
                            disabled={busy}
                            onClick={() => onUpdateStatus(r.id, 'no_show')}
                          >
                            <UserX className="size-3" /> No-Show
                          </Button>
                        </span>
                      )}
                    </div>
                    {r.notes && <p className="mt-1 text-[11px] italic text-muted-foreground">{r.notes}</p>}

                    {seatingId === r.id && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg bg-muted/60 p-1.5">
                        <Select value={seatTable} onValueChange={setSeatTable} disabled={busy}>
                          <SelectTrigger className="h-8 w-44 text-xs" aria-label="Table to seat at">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No table (counter)</SelectItem>
                            {seatableTables(r).map((t) => (
                              <SelectItem key={t.id} value={String(t.number)}>
                                T{t.number} · {t.seats} seats{t.status === 'dirty' ? ' · dirty' : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          className="h-8 gap-1 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                          disabled={busy}
                          onClick={() => onSeat(r.id, seatTable === 'none' ? undefined : Number(seatTable))}
                        >
                          {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                          Confirm seat
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setSeatingId(null)}>
                          Cancel
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── (b) new booking ── */}
          <section aria-label="New booking">
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">New Booking</h4>
            <form onSubmit={submitBooking} className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="resv-name">
                    Guest name <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="resv-name"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Sharma party"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="resv-phone">Phone</Label>
                  <Input
                    id="resv-phone"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="98…"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="resv-party">
                    Party size <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="resv-party"
                    type="number"
                    min={1}
                    value={formParty}
                    onChange={(e) => setFormParty(Number(e.target.value) || 0)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="resv-when">
                    Date &amp; time <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="resv-when"
                    type="datetime-local"
                    value={formWhen}
                    onChange={(e) => setFormWhen(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Table (optional)</Label>
                  <Select value={formTable} onValueChange={setFormTable} disabled={busy}>
                    <SelectTrigger className="h-8 text-xs" aria-label="Table for booking">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not assigned</SelectItem>
                      {bookableTables.map((t) => (
                        <SelectItem key={t.id} value={String(t.number)}>
                          T{t.number} · {t.seats} seats{t.status === 'dirty' ? ' · dirty' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="resv-notes">Notes</Label>
                  <Input
                    id="resv-notes"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Birthday, high chair…"
                    className="h-8 text-xs"
                  />
                </div>
              </div>
              <Button type="submit" size="sm" className="gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600" disabled={busy}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarClock className="size-3.5" />}
                Add booking
              </Button>
            </form>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── 8 · Add waiter ('+' beside the Waiter picker) ────────────────

/** CRM Staff profile raised for a new waiter (user request) — returned by
 *  the add_waiter action; the Add-waiter dialog flips to this profile view. */
export interface WaiterCrmProfile {
  id: string
  name: string
  phone?: string | null
  email?: string | null
  category?: string | null
  createdAt?: string
}

export function AddWaiterDialog({
  open, onOpenChange, busy, onAdd, profile, onViewProfile,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  busy: boolean
  onAdd: (payload: { name: string; phone?: string }) => void
  /** CRM Staff profile created/linked for the waiter — when set the dialog
   *  flips from the form to the profile view (user request) */
  profile: WaiterCrmProfile | null
  /** "View in CRM" — jumps to CRM ▸ Guest/Company Profiles */
  onViewProfile: () => void
}) {
  const [name, setName] = React.useState('')
  const [phone, setPhone] = React.useState('')

  React.useEffect(() => {
    if (open) { setName(''); setPhone('') }
  }, [open])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!name.trim()) { toast.error('Waiter name is required'); return }
    onAdd({ name: name.trim(), phone: phone.trim() || undefined })
  }

  // ── profile view (user request) — the waiter was added and their CRM
  // Staff profile raised; show it HERE in POS before the dialog closes so
  // the cashier sees exactly what landed in CRM ▸ Guest/Company Profiles.
  if (profile) {
    const initials = profile.name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()
    const memberSince = profile.createdAt
      ? new Date(profile.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
      : ''
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <UserRound className="size-4 text-blue-600" /> Waiter added — CRM profile ready
            </DialogTitle>
            <DialogDescription className="text-xs">
              <span className="font-semibold text-foreground">{profile.name}</span> is on the terminal roster and
              now carries a Staff profile in CRM — raised automatically from this Add-waiter flow and searchable
              by name / phone / email.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-xl border border-border bg-muted/30 p-3.5">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-blue-600/10 text-sm font-bold text-blue-700 dark:text-blue-300">
                {initials || 'W'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-foreground">{profile.name}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">{profile.category ?? 'Staff'}</Badge>
                  <Badge variant="outline" className="gap-1 border-emerald-300 px-1.5 py-0 text-[10px] text-emerald-700 dark:text-emerald-300">
                    <Check className="size-3" /> On terminal roster
                  </Badge>
                </div>
              </div>
            </div>
            <div className="mt-3 space-y-1.5 border-t border-border pt-2.5 text-xs">
              <p className="flex items-center gap-2">
                <Phone className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="w-20 shrink-0 text-muted-foreground">Phone</span>
                <span className="min-w-0 truncate font-medium text-foreground">{profile.phone || '—'}</span>
              </p>
              <p className="flex items-center gap-2">
                <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="w-20 shrink-0 text-muted-foreground">Email</span>
                <span className="min-w-0 truncate font-medium text-foreground" title={profile.email ?? undefined}>{profile.email || '—'}</span>
              </p>
              <p className="flex items-center gap-2">
                <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="w-20 shrink-0 text-muted-foreground">Member since</span>
                <span className="min-w-0 truncate font-medium text-foreground">{memberSince || '—'}</span>
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => { onOpenChange(false); onViewProfile() }}>
              <Users className="size-3.5" /> View in CRM
            </Button>
            <Button type="button" size="sm" className="bg-blue-600 text-white hover:bg-blue-700" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <UserRound className="size-4 text-blue-600" /> Add waiter
          </DialogTitle>
          <DialogDescription className="text-xs">
            Creates a staff account for the new waiter, adds them to the terminal roster, and raises their CRM Staff
            profile — the profile is shown here once created. They are assigned to this ticket straight away.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="add-waiter-name">
              Full name <span className="text-rose-500">*</span>
            </Label>
            <Input
              id="add-waiter-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Bikash Tamang"
              className="h-8 text-xs"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="add-waiter-phone">Phone (optional)</Label>
            <Input
              id="add-waiter-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="98XXXXXXXX"
              className="h-8 text-xs"
            />
            <p className="text-[10px] leading-snug text-muted-foreground">
              A staff login is generated automatically — an admin can set the password later from Staff Management.
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="gap-1.5 bg-blue-600 text-white hover:bg-blue-700" disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <UserRound className="size-3.5" />}
              Add waiter
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── quick-add delivery person (Take-away '+' button) ───────────

export function AddDeliveryPersonDialog({
  open, onOpenChange, busy, onAdd,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  busy: boolean
  onAdd: (payload: { name: string; phone?: string }) => void
}) {
  const [name, setName] = React.useState('')
  const [phone, setPhone] = React.useState('')

  React.useEffect(() => {
    if (open) { setName(''); setPhone('') }
  }, [open])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!name.trim()) { toast.error('Delivery person name is required'); return }
    onAdd({ name: name.trim(), phone: phone.trim() || undefined })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Bike className="size-4 text-amber-600" /> Add delivery person
          </DialogTitle>
          <DialogDescription className="text-xs">
            Adds a rider to the property&apos;s delivery roster and assigns them to this take-away ticket
            straight away. No staff login is created.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="add-delivery-name">
              Full name <span className="text-rose-500">*</span>
            </Label>
            <Input
              id="add-delivery-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Suman Shrestha"
              className="h-8 text-xs"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="add-delivery-phone">Phone (optional)</Label>
            <Input
              id="add-delivery-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="98XXXXXXXX"
              className="h-8 text-xs"
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="gap-1.5 bg-amber-600 text-white hover:bg-amber-700"
              disabled={busy || !name.trim()}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Bike className="size-3.5" />}
              Add delivery person
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
