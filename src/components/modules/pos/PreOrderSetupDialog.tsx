'use client'

/**
 * PreOrderSetupDialog — the FIRST step of every new ticket (user request):
 * BEFORE any items go in, the cashier assigns the ticket context in one
 * popup, then orders.
 *
 *   · dine-in      → TWO tabs (user request): "Dine-in Tables" (waiter +
 *                    pax for the picked table) and "Table Reservation"
 *                    (create / seat / cancel / no-show bookings — the
 *                    reserve function lives HERE now, dine-in ONLY: the
 *                    Table tab's old Reserve button is gone, and room
 *                    service / take-away get NO reservation tab). Opens
 *                    when an available table is picked — or STRAIGHT on
 *                    the bookings tab via the Table tab's ⋯ "Book
 *                    Reservation" entry (initialTab prop, user request).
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
 * glow + punch guard still guide the cashier afterwards. On the
 * reservation tab the footer collapses to a single Close — its actions
 * (Add booking · Seat · Cancel · No-Show) live inline.
 *
 * RESPONSIVE (user request): the popup is phone-first — the two tab
 * labels truncate instead of overflowing, the New-booking form stacks
 * to a single column under 420px, and the seat picker / booking action
 * rows wrap instead of clipping.
 */

import * as React from 'react'
import {
  Armchair, BedDouble, Bike, CalendarClock, Check, Clock, ConciergeBell,
  Loader2, MapPin, Minus, Phone, Plus, UserRound, Users, UserX, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import {
  fmtTime,
  type InHouseGuest, type PosDeliveryPerson, type PosReservation, type PosTable,
} from './pos-data'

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

/** New-booking payload — fired by the "Table Reservation" tab's Add-booking
 *  form (moved here from TicketDialogs: the reservation UI lives in this
 *  popup now — user request). */
export interface ReservationCreatePayload {
  outletId: string
  guestName: string
  guestPhone?: string
  partySize: number
  reservedAt: string // ISO
  tableNumber?: number
  notes?: string
}

/** Edit payload (user request: the double-click reservation popup edits a
 *  booked reservation — name / phone / pax / time / table / notes). Only
 *  'booked' reservations are editable; the server re-validates table
 *  conflicts (another booking / an open bill on the new table). */
export interface ReservationUpdatePayload {
  reservationId: string
  guestName: string
  guestPhone?: string
  partySize: number
  reservedAt: string // ISO
  tableNumber?: number
  notes?: string
}

export type ReservationStatus = 'booked' | 'seated' | 'completed' | 'cancelled' | 'no_show'

/** Nepali phone: 9–10 digits, or leading "+" for international (same rule
 * as the terminal's punch guard). */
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
  /** ── DINE-IN ONLY — tab 2 "Table Reservation" (user request: the
   *  reserve function moved from the Table tab's toolbar button INTO the
   *  Start Dine-In Order popup; room service / take-away never render the
   *  tab). All optional — the tab is only shown when the terminal wires
   *  them. */
  outletName?: string
  outletId?: string
  /** every reservation the property holds — filtered to the outlet inside. */
  reservations?: PosReservation[]
  /** live floor plan (occupancy-annotated) — drives the bookable /
   *  seatable table options. */
  tables?: PosTable[]
  resvBusy?: boolean
  onCreateReservation?: (payload: ReservationCreatePayload) => void
  onUpdateReservationStatus?: (reservationId: string, status: ReservationStatus) => void
  onSeatReservation?: (reservationId: string, tableNumber?: number) => void
  /** dine-in: which tab the popup OPENS on — 'tables' (the default: a
   *  picked table's waiter/pax setup) or 'resv' (the Table tab's ⋯
   *  "Book Reservation" entry jumps straight to the bookings tab, no
   *  table pick needed first — user request). Ignored by room service /
   *  take-away (they have no tabs). */
  initialTab?: 'tables' | 'resv'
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
  outletName = '',
  outletId = '',
  reservations,
  tables,
  resvBusy = false,
  onCreateReservation,
  onUpdateReservationStatus,
  onSeatReservation,
  initialTab = 'tables',
}: PreOrderSetupDialogProps) {
  const [waiter, setWaiter] = React.useState(initial?.waiter ?? '')
  const [pax, setPax] = React.useState(initial?.pax ?? 2)
  const [deliveryPersonId, setDeliveryPersonId] = React.useState(initial?.deliveryPersonId ?? '')
  const [reservationId, setReservationId] = React.useState(initial?.reservationId ?? '')
  const [customerName, setCustomerName] = React.useState(initial?.customerName ?? '')
  const [customerPhone, setCustomerPhone] = React.useState(initial?.customerPhone ?? '')
  const [customerAddress, setCustomerAddress] = React.useState(initial?.customerAddress ?? '')
  // ⑩ Form Validation — inline per-field errors (label above, error under,
  // jump + shake on a failed submit). Cleared per field as the user types.
  const [errors, setErrors] = React.useState<Partial<Record<'room' | 'waiter' | 'deliveryPerson' | 'customerName' | 'customerPhone' | 'customerAddress', string>>>({})
  // dine-in's active tab — "Dine-in Tables" (ticket setup) or "Table
  // Reservation" (bookings). A fresh open lands on `initialTab`: the
  // tables tab by default (the reservation tab is a detour, not the
  // default flow) or straight on bookings when the Table tab's ⋯
  // "Book Reservation" entry opened this popup (user request).
  const [tab, setTab] = React.useState<'tables' | 'resv'>('tables')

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
      setTab(initialTab)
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

  const isDineIn = mode === 'dine_in'
  const needsWaiter = mode !== 'take_away'
  const needsDelivery = mode === 'take_away'
  const needsRoom = mode === 'room_service'

  // the room/guest picked INSIDE this popup — the context strip follows it
  // live (it starts from the guest picked behind the popup, if any)
  const pickedGuest = guests?.find((g) => g.reservationId === reservationId)

  // reservation tab badge — the outlet's today-and-upcoming booked count
  // (same count the old toolbar Reserve button carried)
  const startOfTodayMs = React.useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }, [])
  const resvTodayCount = React.useMemo(
    () => (reservations ?? []).filter(
      (r) =>
        r.outletId === outletId &&
        r.status === 'booked' &&
        new Date(r.reservedAt).getTime() >= startOfTodayMs,
    ).length,
    [reservations, outletId, startOfTodayMs],
  )

  const title =
    mode === 'dine_in' ? 'Start Dine-In Order'
    : mode === 'room_service' ? 'Start Room Service Order'
    : 'Start Take-Away Order'

  function handleContinue() {
    // ⑩ Form Validation — the mode's mandatory fields land INLINE under the
    // fields (punch-guard rules mirrored per field); a failed submit shakes
    // + jumps to the first invalid field instead of a dead disabled button
    const next: typeof errors = {}
    if (needsRoom && !reservationId) next.room = 'Pick the room / in-house guest for this order'
    if (needsWaiter && !waiter) next.waiter = 'Assign a waiter before ordering'
    if (needsDelivery) {
      if (!deliveryPersonId) next.deliveryPerson = 'Assign a delivery person'
      if (!customerName.trim()) next.customerName = 'Customer name is required'
      if (!isValidPhone(customerPhone)) {
        next.customerPhone = 'Enter a 9–10 digit number — or start with + for international.'
      }
      if (!customerAddress.trim()) next.customerAddress = 'Delivery address is required'
    }
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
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

  // ── the popup's body, split into per-mode sections so the dine-in
  //    variant can wrap ITS sections in the two-tab switcher while the
  //    room-service / take-away variants keep the flat one-panel layout ──

  /** ticket context line — the table / room this order opens on */
  const ticketContext = (
    <>
      {mode === 'dine_in' && tableNumber != null && (
        <div className="flex items-center gap-2 rounded-xl bg-muted/30 px-3 py-2">
          <Armchair className="size-4 shrink-0 text-blue-600" />
          <p className="text-[13px] font-bold text-foreground">Table T{tableNumber}</p>
          <span className="ml-auto text-[11px] font-medium text-muted-foreground">dine-in</span>
        </div>
      )}
      {mode === 'room_service' && (pickedGuest || roomLabel) && (
        <div className="flex items-center gap-2 rounded-xl bg-muted/30 px-3 py-2">
          <BedDouble className="size-4 shrink-0 text-violet-600" />
          <p className="truncate text-[13px] font-bold text-foreground">
            {pickedGuest ? `Room ${pickedGuest.roomNumber} · ${pickedGuest.guestName}` : roomLabel}
          </p>
          <span className="ml-auto shrink-0 text-[11px] font-medium text-muted-foreground">room service</span>
        </div>
      )}
      {mode === 'take_away' && (
        <div className="flex items-center gap-2 rounded-xl bg-muted/30 px-3 py-2">
          <Bike className="size-4 shrink-0 text-amber-600" />
          <p className="text-[13px] font-bold text-foreground">Take-away / delivery</p>
          <span className="ml-auto text-[11px] font-medium text-muted-foreground">take-away</span>
        </div>
      )}
    </>
  )

  /** Room / Guest — room service (mandatory): the in-house guest this
   *  ticket charges to. The popup carries the room pick itself (user
   *  request: room service gets the SAME one-popup ticket start as
   *  take-away — room/guest + waiter before any items). */
  const roomSection = needsRoom ? (
    <div className="space-y-1.5">
      <Label className="text-[11px] font-medium text-muted-foreground">
        Room / Guest <span className="text-rose-500">*</span>
      </Label>
      <Select
        value={reservationId || undefined}
        onValueChange={(v) => {
          setReservationId(v)
          if (errors.room) setErrors((prev) => ({ ...prev, room: undefined }))
        }}
      >
        <SelectTrigger
          className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
          aria-label="Room or in-house guest for this room-service order"
          aria-invalid={errors.room ? true : undefined}
          aria-describedby={errors.room ? 'pre-setup-room-error' : undefined}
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
      {errors.room && <FieldError id="pre-setup-room-error">{errors.room}</FieldError>}
    </div>
  ) : null

  /** Waiter — dine-in & room service (mandatory before items) */
  const waiterSection = needsWaiter ? (
    <div className="space-y-1.5">
      <Label className="text-[11px] font-medium text-muted-foreground">
        {mode === 'room_service' ? 'Assigned Waiter' : 'Waiter'}
        <span className="text-rose-500"> *</span>
      </Label>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Select
            value={waiter || undefined}
            onValueChange={(v) => {
              setWaiter(v)
              if (errors.waiter) setErrors((prev) => ({ ...prev, waiter: undefined }))
            }}
          >
            <SelectTrigger
              className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
              aria-label="Waiter assigned to this order"
              aria-invalid={errors.waiter ? true : undefined}
              aria-describedby={errors.waiter ? 'pre-setup-waiter-error' : undefined}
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
          {errors.waiter && <FieldError id="pre-setup-waiter-error">{errors.waiter}</FieldError>}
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
  ) : null

  /** Pax — dine-in only */
  const paxSection = isDineIn ? (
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
  ) : null

  /** Delivery person — take-away only (mandatory) */
  const deliverySection = needsDelivery ? (
    <div className="space-y-1.5">
      <Label className="text-[11px] font-medium text-muted-foreground">
        Delivery Person <span className="text-rose-500">*</span>
      </Label>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Select
            value={deliveryPersonId || undefined}
            onValueChange={(v) => {
              setDeliveryPersonId(v)
              if (errors.deliveryPerson) setErrors((prev) => ({ ...prev, deliveryPerson: undefined }))
            }}
          >
            <SelectTrigger
              className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium"
              aria-label="Delivery person for this take-away"
              aria-invalid={errors.deliveryPerson ? true : undefined}
              aria-describedby={errors.deliveryPerson ? 'pre-setup-delivery-error' : undefined}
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
          {errors.deliveryPerson && (
            <FieldError id="pre-setup-delivery-error">{errors.deliveryPerson}</FieldError>
          )}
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
  ) : null

  /** Customer details — take-away (all mandatory before punch) */
  const customerSection = needsDelivery ? (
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
            onChange={(e) => {
              setCustomerName(e.target.value)
              if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: undefined }))
            }}
            aria-invalid={errors.customerName ? true : undefined}
            aria-describedby={errors.customerName ? 'pre-setup-customer-name-error' : undefined}
          />
        </div>
        {errors.customerName && (
          <FieldError id="pre-setup-customer-name-error">{errors.customerName}</FieldError>
        )}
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
            onChange={(e) => {
              setCustomerPhone(sanitizePhone(e.target.value))
              if (errors.customerPhone) setErrors((prev) => ({ ...prev, customerPhone: undefined }))
            }}
            aria-invalid={errors.customerPhone ? true : undefined}
            aria-describedby={errors.customerPhone ? 'pre-setup-customer-phone-error' : undefined}
          />
        </div>
        {errors.customerPhone ? (
          <FieldError id="pre-setup-customer-phone-error">{errors.customerPhone}</FieldError>
        ) : customerPhone && !isValidPhone(customerPhone) ? (
          <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
            Enter a 9–10 digit number — or start with + for international.
          </p>
        ) : null}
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
            onChange={(e) => {
              setCustomerAddress(e.target.value)
              if (errors.customerAddress) setErrors((prev) => ({ ...prev, customerAddress: undefined }))
            }}
            aria-invalid={errors.customerAddress ? true : undefined}
            aria-describedby={errors.customerAddress ? 'pre-setup-customer-address-error' : undefined}
          />
        </div>
        {errors.customerAddress && (
          <FieldError id="pre-setup-customer-address-error">{errors.customerAddress}</FieldError>
        )}
      </div>
    </>
  ) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(
        // responsive width (user request): phones keep the near-full-width
        // default, tablets get lg, PC gets 2xl for the two-tab workspace
        isDineIn ? 'sm:max-w-lg md:max-w-xl lg:max-w-2xl' : 'sm:max-w-md',
      )}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Set the ticket details first — then order the items.
          </DialogDescription>
        </DialogHeader>

        {isDineIn ? (
          /* ── DINE-IN — two tabs (user request): "Dine-in Tables" (waiter +
              pax for the picked table) and "Table Reservation" (create /
              seat / cancel / no-show bookings — the reserve function's
              ONLY home now; room service / take-away never render these
              tabs). The violet badge carries the outlet's today-count. ── */
          <Tabs value={tab} onValueChange={(v) => setTab(v as 'tables' | 'resv')}>
            <TabsList className="grid h-9 w-full grid-cols-2 rounded-lg">
              <TabsTrigger value="tables" className="min-w-0 gap-1 text-[11px] font-semibold sm:gap-1.5 sm:text-[12px] md:text-[13px]">
                <Armchair className="size-3.5 shrink-0 text-blue-600" />
                <span className="truncate">Dine-in Tables</span>
              </TabsTrigger>
              <TabsTrigger value="resv" className="min-w-0 gap-1 text-[11px] font-semibold sm:gap-1.5 sm:text-[12px] md:text-[13px]">
                <CalendarClock className="size-3.5 shrink-0 text-violet-600" />
                <span className="truncate">Table Reservation</span>
                {resvTodayCount > 0 && (
                  <span className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-full bg-violet-500 px-1 text-[9px] font-bold leading-none text-white">
                    {resvTodayCount}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            {/* tab 1 — the ticket setup: picked table + waiter + pax */}
            <TabsContent value="tables" className="mt-3 space-y-3">
              {ticketContext}
              {waiterSection}
              {paxSection}
            </TabsContent>

            {/* tab 2 — bookings: today & upcoming list + the new-booking
                form (seat opens the guest's ticket instantly — the parent
                closes this popup on success) */}
            <TabsContent value="resv" className="mt-3">
              <ReservationPanel
                outletName={outletName}
                outletId={outletId}
                reservations={reservations ?? []}
                tables={tables ?? []}
                busy={resvBusy}
                onCreate={onCreateReservation ?? (() => {})}
                onUpdateStatus={onUpdateReservationStatus ?? (() => {})}
                onSeat={onSeatReservation ?? (() => {})}
              />
            </TabsContent>
          </Tabs>
        ) : (
          /* room service / take-away — the flat one-panel layout (user
             request: NO reservation tab outside dine-in) */
          <div className="space-y-3">
            {ticketContext}
            {roomSection}
            {waiterSection}
            {deliverySection}
            {customerSection}
          </div>
        )}

        <DialogFooter>
          {isDineIn && tab === 'resv' ? (
            /* the reservation tab's actions live inline (Add booking · Seat
               · Cancel · No-Show) — the footer collapses to a single Close */
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={handleContinue}>
                Continue to Order
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Table Reservation panel (dine-in tab 2) ──────────────────────

/** Status chip language for the booking rows. */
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

/** The "Table Reservation" tab body — carried over from the old
 *  ReservationsDialog (TicketDialogs): (a) today & upcoming bookings with
 *  inline Seat / Cancel / No-Show and the seat-table picker, (b) the
 *  new-booking form. Purely presentational — the mutations run in
 *  TerminalView through usePosAction with the shared `busy` flag. Seating
 *  a guest opens their ticket instantly (the parent closes the popup). */
function ReservationPanel({
  outletName, outletId, tables, reservations, busy, onCreate, onUpdateStatus, onSeat,
}: {
  outletName: string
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
  // ⑩ Form Validation — inline per-field errors on the booking form (the
  // old toast-only checks now shake + jump to the first invalid field)
  const [errors, setErrors] = React.useState<{ name?: string; phone?: string; party?: string; when?: string; table?: string }>({})

  const outletTables = tables.filter((t) => t.outletId === outletId)
  // new bookings only offer tables that are free right now (available / dirty)
  const bookableTables = outletTables.filter((t) => t.status === 'available' || t.status === 'dirty')

  // TABLE PICK AT FIRST BOOKING (user request): the selector PRE-SELECTS
  // the first free table so every booking carries its committed table —
  // the countdown, the blink and the other-guest block all key off it.
  // "Not assigned" only remains as the no-free-tables fallback.
  function seedFormTable() {
    setFormTable(bookableTables.length > 0 ? String(bookableTables[0].number) : 'none')
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(seedFormTable, [])

  // keep the pre-select HONEST (double-booking guard): this panel stays
  // open for back-to-back bookings, and the table committed a moment ago
  // flips to 'reserved' in the live data — a stale pre-select must not
  // offer it again. The effective value is derived at render so the very
  // next booking re-seeds to the next free table without an effect race.
  const effectiveFormTable =
    formTable !== 'none' && !bookableTables.some((t) => String(t.number) === formTable)
      ? (bookableTables.length > 0 ? String(bookableTables[0].number) : 'none')
      : formTable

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
    // ⑩ Form Validation — every check lands INLINE under its field; a
    // failed submit shakes + jumps to the first invalid field
    const next: typeof errors = {}
    if (!formName.trim()) next.name = 'Guest name is required'
    if (formPhone.trim() && !isValidPhone(formPhone)) {
      next.phone = 'Enter a 9–10 digit number — or start with + for international.'
    }
    const party = Math.floor(Number(formParty) || 0)
    if (party < 1) next.party = 'Party size must be at least 1'
    const when = new Date(formWhen)
    if (Number.isNaN(when.getTime())) next.when = 'Pick a date and time'
    // the booking must COMMIT a table while free ones exist (user request —
    // "Not assigned" is only the fallback when the floor is full)
    if (effectiveFormTable === 'none' && bookableTables.length > 0) {
      next.table = 'Pick a table for the booking'
    }
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    onCreate({
      outletId,
      guestName: formName.trim(),
      guestPhone: formPhone.trim() || undefined,
      partySize: party,
      reservedAt: when.toISOString(),
      tableNumber: effectiveFormTable !== 'none' ? Number(effectiveFormTable) : undefined,
      notes: formNotes.trim() || undefined,
    })
    // reset for the next booking — the panel stays open for back-to-back entries
    setFormName(''); setFormPhone(''); setFormParty(2)
    setFormWhen(defaultReservationDateTime()); setFormNotes('')
    setErrors({})
    seedFormTable()
  }

  return (
    <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
      <p className="text-[11px] leading-snug text-muted-foreground">
        {outletName ? `${outletName} — ` : ''}bookings for today &amp; upcoming. Seat a guest to open their ticket instantly.
      </p>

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
                      <SelectTrigger className="h-8 w-full min-w-0 text-xs sm:w-44" aria-label="Table to seat at">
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
          {/* booking form columns (user request): 1 column on phones, 2
              columns on tablet AND PC — verified at 390px / 768px / 1280px */}
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="resv-name">
                Guest name <span className="text-rose-500">*</span>
              </Label>
              <Input
                id="resv-name"
                value={formName}
                onChange={(e) => {
                  setFormName(e.target.value)
                  if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }))
                }}
                placeholder="e.g. Sharma party"
                className="h-8 text-xs"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'resv-name-error' : undefined}
              />
              {errors.name && <FieldError id="resv-name-error">{errors.name}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="resv-phone">Phone</Label>
              <Input
                id="resv-phone"
                type="tel"
                inputMode="tel"
                value={formPhone}
                onChange={(e) => {
                  setFormPhone(e.target.value)
                  if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }))
                }}
                placeholder="98…"
                className="h-8 text-xs"
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? 'resv-phone-error' : undefined}
              />
              {errors.phone && <FieldError id="resv-phone-error">{errors.phone}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="resv-party">
                Party size <span className="text-rose-500">*</span>
              </Label>
              <Input
                id="resv-party"
                type="number"
                min={1}
                inputMode="numeric"
                value={formParty}
                onChange={(e) => {
                  setFormParty(Number(e.target.value) || 0)
                  if (errors.party) setErrors((prev) => ({ ...prev, party: undefined }))
                }}
                className="h-8 text-xs"
                aria-invalid={errors.party ? true : undefined}
                aria-describedby={errors.party ? 'resv-party-error' : undefined}
              />
              {errors.party && <FieldError id="resv-party-error">{errors.party}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="resv-when">
                Date &amp; time <span className="text-rose-500">*</span>
              </Label>
              <Input
                id="resv-when"
                type="datetime-local"
                value={formWhen}
                onChange={(e) => {
                  setFormWhen(e.target.value)
                  if (errors.when) setErrors((prev) => ({ ...prev, when: undefined }))
                }}
                className="h-8 text-xs"
                aria-invalid={errors.when ? true : undefined}
                aria-describedby={errors.when ? 'resv-when-error' : undefined}
              />
              {errors.when && <FieldError id="resv-when-error">{errors.when}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">
                Table {bookableTables.length > 0 && <span className="text-rose-500">*</span>}
              </Label>
              <Select
                value={effectiveFormTable}
                onValueChange={(v) => {
                  setFormTable(v)
                  if (errors.table) setErrors((prev) => ({ ...prev, table: undefined }))
                }}
                disabled={busy}
              >
                <SelectTrigger
                  className="h-8 text-xs"
                  aria-label="Table for booking"
                  aria-invalid={errors.table ? true : undefined}
                  aria-describedby={errors.table ? 'resv-table-error' : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {bookableTables.length === 0 && (
                    <SelectItem value="none">Not assigned — no free tables</SelectItem>
                  )}
                  {bookableTables.map((t) => (
                    <SelectItem key={t.id} value={String(t.number)}>
                      T{t.number} · {t.seats} seats{t.status === 'dirty' ? ' · dirty' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.table && <FieldError id="resv-table-error">{errors.table}</FieldError>}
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
          <Button type="submit" size="sm" className="w-full gap-1.5 bg-orange-500 text-xs text-white hover:bg-orange-600 min-[420px]:w-auto" disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarClock className="size-3.5" />}
            Add booking
          </Button>
        </form>
      </section>
    </div>
  )
}
