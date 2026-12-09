'use client'

/**
 * PreOrderSetupDialog — the FIRST step of every new ticket (user request):
 * BEFORE any items go in, the cashier assigns the ticket context in one
 * popup, then orders.
 *
 *   · dine-in      → waiter + pax (opens when an available table is picked)
 *   · room service → room/guest + assigned waiter (opens when the TYPE is
 *                    chosen / a new ticket starts — user request: the
 *                    same one-popup logic as take-away — and when a
 *                    room/guest is picked from the Customer Info tab)
 *   · take-away    → delivery person + customer name + phone + address
 *                    (opens when a take-away ticket starts)
 *
 * "Continue to Order" is enabled only when the type's mandatory fields are
 * filled (same rules as the terminal's punch guard). Cancel / X closes the
 * popup without applying — the terminal stays usable and the context strip
 * glow + punch guard still guide the cashier afterwards.
 */

import * as React from 'react'
import {
  Armchair, BedDouble, Bike, ConciergeBell, MapPin, Minus, Phone,
  Plus, UserRound,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import type { InHouseGuest, PosDeliveryPerson } from './pos-data'

export type PreSetupMode = 'dine_in' | 'room_service' | 'take_away'

export interface PreSetupValues {
  waiter: string
  pax: number
  deliveryPersonId: string
  /** room service: the picked in-house guest's reservationId (user request:
   *  the popup carries the Room/Guest pick too — the same one-popup ticket
   *  start as take-away). */
  reservationId: string
  customerName: string
  customerPhone: string
  customerAddress: string
}

/** Nepali phone: 9–10 digits, or leading "+" for international (same rule
 *  as the terminal's punch guard). */
const isValidPhone = (v: string): boolean =>
  /^(\d{9,10}|\+\d{8,15})$/.test(v.trim())

function sanitizePhone(raw: string): string {
  const v = raw.trim()
  if (v.startsWith('+')) return '+' + v.slice(1).replace(/\D/g, '').slice(0, 15)
  return v.replace(/\D/g, '').slice(0, 10)
}

interface PreOrderSetupDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: PreSetupMode
  /** dine-in: the table the ticket opens on (display only). */
  tableNumber?: number | null
  /** room service: "Room 101 · John Doe" label of the guest picked behind
   *  this popup (Customer Info tab) — the popup's own Room/Guest pick
   *  overrides the label once it moves. */
  roomLabel?: string | null
  /** room service: in-house guests — the Room/Guest picker's options. */
  guests?: InHouseGuest[]
  waiters: string[]
  deliveryPersons: PosDeliveryPerson[]
  initial?: Partial<PreSetupValues>
  onConfirm: (values: PreSetupValues) => void
  /** '+' quick-add buttons — reuse the terminal's existing dialogs. */
  onAddWaiter: () => void
  onAddDeliveryPerson: () => void
}

export function PreOrderSetupDialog({
  open,
  onOpenChange,
  mode,
  tableNumber,
  roomLabel,
  guests,
  waiters,
  deliveryPersons,
  initial,
  onConfirm,
  onAddWaiter,
  onAddDeliveryPerson,
}: PreOrderSetupDialogProps) {
  const [waiter, setWaiter] = React.useState(initial?.waiter ?? '')
  const [pax, setPax] = React.useState(initial?.pax ?? 2)
  const [deliveryPersonId, setDeliveryPersonId] = React.useState(initial?.deliveryPersonId ?? '')
  const [reservationId, setReservationId] = React.useState(initial?.reservationId ?? '')
  const [customerName, setCustomerName] = React.useState(initial?.customerName ?? '')
  const [customerPhone, setCustomerPhone] = React.useState(initial?.customerPhone ?? '')
  const [customerAddress, setCustomerAddress] = React.useState(initial?.customerAddress ?? '')

  // Re-seed the local fields on every fresh open AND live-sync quick-adds
  // made BEHIND this popup — a new waiter / rider raised through the "+"
  // buttons (AddWaiterDialog / DeliveryPersonLinkDialog stacked on top)
  // updates the terminal state this dialog was seeded from, and the pickers
  // must reflect it without clobbering anything the cashier already typed:
  // only genuinely changed fields are synced.
  const prevInitial = React.useRef<Partial<PreSetupValues> | undefined>(undefined)
  const wasOpen = React.useRef(false)
  // no dep list on purpose: `initial` is an object literal from the
  // terminal render, so the effect must re-run every render to catch
  // quick-adds made behind this popup — the value guards make the
  // setStates no-ops when nothing changed, so it cannot loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (open && !wasOpen.current) {
      // fresh open — seed every local field from the ticket context
      setWaiter(initial?.waiter ?? '')
      setPax(initial?.pax ?? 2)
      setDeliveryPersonId(initial?.deliveryPersonId ?? '')
      setReservationId(initial?.reservationId ?? '')
      setCustomerName(initial?.customerName ?? '')
      setCustomerPhone(initial?.customerPhone ?? '')
      setCustomerAddress(initial?.customerAddress ?? '')
    } else if (open) {
      const prev = prevInitial.current
      if (initial?.waiter !== prev?.waiter && initial?.waiter) setWaiter(initial.waiter)
      if (initial?.pax !== prev?.pax && initial?.pax != null) setPax(initial.pax)
      if (initial?.deliveryPersonId !== prev?.deliveryPersonId && initial?.deliveryPersonId) {
        setDeliveryPersonId(initial.deliveryPersonId)
      }
      if (initial?.reservationId !== prev?.reservationId && initial?.reservationId) {
        setReservationId(initial.reservationId)
      }
      if (initial?.customerName !== prev?.customerName && initial?.customerName) setCustomerName(initial.customerName)
      if (initial?.customerPhone !== prev?.customerPhone && initial?.customerPhone) setCustomerPhone(initial.customerPhone)
      if (initial?.customerAddress !== prev?.customerAddress && initial?.customerAddress) setCustomerAddress(initial.customerAddress)
    }
    wasOpen.current = open
    prevInitial.current = initial
  })

  const needsWaiter = mode !== 'take_away'
  const needsDelivery = mode === 'take_away'
  const needsRoom = mode === 'room_service'
  const validWaiter = !needsWaiter || !!waiter
  const validRoom = !needsRoom || !!reservationId
  const validDelivery = !needsDelivery
    || (!!deliveryPersonId && !!customerName.trim() && isValidPhone(customerPhone) && !!customerAddress.trim())
  const canContinue = validWaiter && validRoom && validDelivery

  // the room/guest picked INSIDE this popup — the context strip follows it
  // live (it starts from the guest picked behind the popup, if any)
  const pickedGuest = guests?.find((g) => g.reservationId === reservationId)

  const title =
    mode === 'dine_in' ? 'Start Dine-In Order'
    : mode === 'room_service' ? 'Start Room Service Order'
    : 'Start Take-Away Order'

  function handleContinue() {
    if (!canContinue) return
    onConfirm({
      waiter: needsWaiter ? waiter : '',
      pax: mode === 'dine_in' ? Math.max(1, Math.min(30, pax)) : 1,
      deliveryPersonId: needsDelivery ? deliveryPersonId : '',
      reservationId: needsRoom ? reservationId : '',
      customerName: needsDelivery ? customerName.trim() : '',
      customerPhone: needsDelivery ? customerPhone.trim() : '',
      customerAddress: needsDelivery ? customerAddress.trim() : '',
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Set the ticket details first — then order the items.
          </DialogDescription>
        </DialogHeader>

        {/* ticket context line — the table / room this order opens on */}
        {mode === 'dine_in' && tableNumber != null && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            <Armchair className="size-4 shrink-0 text-blue-600" />
            <p className="text-[13px] font-bold text-foreground">Table T{tableNumber}</p>
            <span className="ml-auto text-[11px] font-medium text-muted-foreground">dine-in</span>
          </div>
        )}
        {mode === 'room_service' && (pickedGuest || roomLabel) && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            <BedDouble className="size-4 shrink-0 text-violet-600" />
            <p className="truncate text-[13px] font-bold text-foreground">
              {pickedGuest ? `Room ${pickedGuest.roomNumber} · ${pickedGuest.guestName}` : roomLabel}
            </p>
            <span className="ml-auto shrink-0 text-[11px] font-medium text-muted-foreground">room service</span>
          </div>
        )}
        {mode === 'take_away' && (
          <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            <Bike className="size-4 shrink-0 text-amber-600" />
            <p className="text-[13px] font-bold text-foreground">Take-away / delivery</p>
            <span className="ml-auto text-[11px] font-medium text-muted-foreground">take-away</span>
          </div>
        )}

        {/* Room / Guest — room service (mandatory): the in-house guest this
            ticket charges to. The popup carries the room pick itself (user
            request: room service gets the SAME one-popup ticket start as
            take-away — room/guest + waiter before any items). */}
        {needsRoom && (
          <div className="space-y-1.5">
            <Label className="text-[11px] font-medium text-muted-foreground">
              Room / Guest <span className="text-rose-500">*</span>
            </Label>
            <Select value={reservationId || undefined} onValueChange={setReservationId}>
              <SelectTrigger
                className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                aria-label="Room or in-house guest for this room-service order"
              >
                <SelectValue placeholder="Select Room" />
              </SelectTrigger>
              <SelectContent>
                {(guests ?? []).map((g) => (
                  <SelectItem key={g.reservationId} value={g.reservationId} className="text-[13px]">
                    <span className="inline-flex items-center gap-2">
                      <BedDouble className="size-3.5 shrink-0 text-violet-600" />
                      <span className="font-semibold">Room {g.roomNumber}</span>
                      <span className="text-[11px] text-muted-foreground">{g.guestName}</span>
                    </span>
                  </SelectItem>
                ))}
                {(guests ?? []).length === 0 && (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    No in-house guests — check one in first
                  </p>
                )}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Waiter — dine-in & room service (mandatory before items) */}
        {needsWaiter && (
          <div className="space-y-1.5">
            <Label className="text-[11px] font-medium text-muted-foreground">
              {mode === 'room_service' ? 'Assigned Waiter' : 'Waiter'}
              <span className="text-rose-500"> *</span>
            </Label>
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <Select value={waiter || undefined} onValueChange={setWaiter}>
                  <SelectTrigger
                    className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                    aria-label="Waiter assigned to this order"
                  >
                    <SelectValue placeholder="Assign waiter" />
                  </SelectTrigger>
                  <SelectContent>
                    {waiters.map((w) => (
                      <SelectItem key={w} value={w} className="text-[13px]">
                        <span className="inline-flex items-center gap-2">
                          <ConciergeBell className="size-3.5 shrink-0 text-emerald-600" />
                          {w}
                        </span>
                      </SelectItem>
                    ))}
                    {waiters.length === 0 && (
                      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                        No waiters yet — use + to add one
                      </p>
                    )}
                  </SelectContent>
                </Select>
              </div>
              {/* quick-add a new waiter to the roster (staff account) */}
              <button
                type="button"
                onClick={onAddWaiter}
                aria-label="Add a new waiter"
                title="Add a new waiter"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        )}

        {/* Pax — dine-in only */}
        {mode === 'dine_in' && (
          <div className="space-y-1.5">
            <Label className="text-[11px] font-medium text-muted-foreground">Pax (guests)</Label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="flex size-8 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                aria-label="Fewer guests"
                onClick={() => setPax((n) => Math.max(1, n - 1))}
              >
                <Minus className="size-3.5" />
              </button>
              <span className="w-8 text-center text-sm font-bold text-foreground">{pax}</span>
              <button
                type="button"
                className="flex size-8 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
                aria-label="More guests"
                onClick={() => setPax((n) => Math.min(30, n + 1))}
              >
                <Plus className="size-4" />
              </button>
              <span className="ml-1 text-[11px] text-muted-foreground">number of guests at the table</span>
            </div>
          </div>
        )}

        {/* Delivery person — take-away only (mandatory) */}
        {needsDelivery && (
          <div className="space-y-1.5">
            <Label className="text-[11px] font-medium text-muted-foreground">
              Delivery Person <span className="text-rose-500">*</span>
            </Label>
            <div className="flex items-center gap-1.5">
              <div className="min-w-0 flex-1">
                <Select value={deliveryPersonId || undefined} onValueChange={setDeliveryPersonId}>
                  <SelectTrigger
                    className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
                    aria-label="Delivery person for this take-away"
                  >
                    <SelectValue placeholder="Assign delivery person" />
                  </SelectTrigger>
                  <SelectContent>
                    {deliveryPersons.map((d) => (
                      <SelectItem key={d.id} value={d.id} className="text-[13px]">
                        <span className="inline-flex items-center gap-2">
                          <Bike className="size-3.5 shrink-0 text-amber-600" />
                          <span className="font-semibold">{d.name}</span>
                          {d.phone ? <span className="text-[11px] text-muted-foreground">{d.phone}</span> : null}
                        </span>
                      </SelectItem>
                    ))}
                    {deliveryPersons.length === 0 && (
                      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                        No delivery persons yet — use + to add one
                      </p>
                    )}
                  </SelectContent>
                </Select>
              </div>
              {/* CRM-linked rider picker — search profiles / create */}
              <button
                type="button"
                onClick={onAddDeliveryPerson}
                aria-label="Add a new delivery person"
                title="Add a delivery person — linked to the CRM Profile database"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
        )}

        {/* Customer details — take-away (all mandatory before punch) */}
        {needsDelivery && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="pre-setup-customer-name" className="text-[11px] font-medium text-muted-foreground">
                Customer Name <span className="text-rose-500">*</span>
              </Label>
              <div className="relative">
                <UserRound className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  id="pre-setup-customer-name"
                  placeholder="Customer name"
                  autoComplete="off"
                  className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pre-setup-customer-phone" className="text-[11px] font-medium text-muted-foreground">
                Phone no. <span className="text-rose-500">*</span>
              </Label>
              <div className="relative">
                <Phone className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  id="pre-setup-customer-phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="98XXXXXXXX"
                  autoComplete="off"
                  className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(sanitizePhone(e.target.value))}
                />
              </div>
              {customerPhone && !isValidPhone(customerPhone) && (
                <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                  Enter a 9–10 digit number — or start with + for international.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pre-setup-customer-address" className="text-[11px] font-medium text-muted-foreground">
                Address <span className="text-rose-500">*</span>
              </Label>
              <div className="relative">
                <MapPin className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  id="pre-setup-customer-address"
                  placeholder="Durbar Marg, Kathmandu"
                  autoComplete="off"
                  className="h-9 rounded-lg bg-muted/40 pl-8 text-[13px]"
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                />
              </div>
            </div>
          </>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleContinue}
            disabled={!canContinue}
            className={cn(!canContinue && 'cursor-not-allowed')}
          >
            Continue to Order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
