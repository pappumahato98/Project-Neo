'use client'

/**
 * TerminalView — the POS terminal, redesigned per the user's mock
 * ("Pos Design.jpg"): a light two-column workspace.
 *
 *   LEFT (≈65%)                        RIGHT (≈35%)
 *   ┌─ Order Line ────────────┐        ┌─ Order Details ─────────┐
 *   │ [All Orders (N)]        │        │ Customer Information    │
 *   │ [Dine In][Take Away]    │        │  [Customer Name]        │
 *   │ [Room Service]          │        │  [Table Number ▾]       │
 *   ├─ Menu List ─────────────┤        │ Order Items   [Reset]   │
 *   │ [🔍 Search anything…]   │        │  · line items w/ qty    │
 *   │ Categories (chips)      │        │ Sub Total               │
 *   │ Most Ordered (item grid)│        │ Discount · VAT · Total  │
 *   └─────────────────────────┘        │ [Send] [Confirm Payment]│
 *                                      └─────────────────────────┘
 *
 * Red-marked areas of the mock are REMOVED (user request):
 *   ✂ the order-queue cards row under the Order Line tabs
 *   ✂ the Dine In / Take Away / Delivery segmented tabs in Order Details
 *   ✂ the "Payment Details / Payment Method" block (method is chosen in
 *     the payment sheet opened by Confirm Payment)
 *
 * The "All Orders (N)" tab opens the live open-tickets popover (the mock's
 * removed card row, on demand) and the type tabs select the order type for
 * the new ticket. Everything else — KOT/BOT printing, split/merge/transfer,
 * comp/cancel, reservations, menu manager, the 5-method payment sheet —
 * keeps working exactly as before. Mobile stacks the columns and pins a
 * compact order bar (total + Confirm Payment) to the bottom of the module.
 */

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  UtensilsCrossed, Wine, Sparkles, Briefcase, Search, Plus, Minus, Trash2,
  Banknote, Send, Loader2, BookOpen, ConciergeBell, CalendarClock, UserRound,
  ChefHat, ReceiptText, Scissors, Merge, ArrowRightLeft, Gift, XCircle,
  EllipsisVertical, RotateCcw, Coffee, Croissant, Salad, Soup, Sandwich,
  CakeSlice, Beef, Fish, Pizza, Martini, BedDouble, ShoppingBag, Armchair,
  Users, RefreshCw, ListOrdered,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/popover'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  LoadingState, ErrorState, NoResultsState,
} from '@/components/shared/states'
import {
  useTerminalData, usePosAction, cartTotals, fmt, fmtTime, elapsedMinutes,
  ORDER_TYPE_LABEL,
  type CartLine, type PosOrder, type PosOrderItem, type InHouseGuest,
  type PosMenuItem, type PosOutlet, type PosReservation, type PosTable,
} from './pos-data'
import { PaymentSheet } from './PaymentSheet'
import { BillPrintDialog } from './BillPrint'
import {
  CancelItemDialog, CancelOrderDialog, CompDialog, GuestDetailsDialog,
  MergeBillsDialog, ReservationsDialog, SplitBillDialog, TransferTableDialog,
  type GuestDetailsValues, type ReservationCreatePayload, type ReservationStatus,
} from './TicketDialogs'
import { usePropertyStore, useNavigationStore } from '@/lib/store'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

const OUTLET_ICONS: Record<string, React.ElementType> = {
  restaurant: UtensilsCrossed,
  bar: Wine,
  spa: Sparkles,
  business_center: Briefcase,
}

/** Order type → pill icon + tile gradient (queue popover, ticket rows). */
const TYPE_META: Record<string, { icon: React.ElementType; tile: string }> = {
  dine_in: { icon: Armchair, tile: 'from-blue-500 to-indigo-500' },
  take_away: { icon: ShoppingBag, tile: 'from-amber-500 to-orange-500' },
  room_service: { icon: BedDouble, tile: 'from-violet-500 to-purple-500' },
  appointment: { icon: ConciergeBell, tile: 'from-teal-500 to-emerald-500' },
}

/** Open-ticket status → the mock's badge language (Waiting / Ready / …). */
function queueBadge(status: string): { label: string; cls: string } {
  if (status === 'ready') return { label: 'Ready', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' }
  if (status === 'served') return { label: 'Served', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' }
  return { label: 'Waiting', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' }
}

/* ── Category visuals (mock uses food photography; we use soft gradient
 *    tiles + line icons so every item renders consistently w/o photos) ── */

const CATEGORY_KEYWORDS: Array<[string, { icon: React.ElementType; tile: string }]> = [
  ['breakfast', { icon: Croissant, tile: 'from-amber-400 to-orange-500' }],
  ['coffee', { icon: Coffee, tile: 'from-stone-400 to-amber-600' }],
  ['tea', { icon: Coffee, tile: 'from-lime-500 to-emerald-600' }],
  ['bever', { icon: Coffee, tile: 'from-sky-400 to-blue-500' }],
  ['juice', { icon: Coffee, tile: 'from-orange-400 to-rose-500' }],
  ['main', { icon: Beef, tile: 'from-rose-400 to-red-500' }],
  ['rice', { icon: UtensilsCrossed, tile: 'from-orange-400 to-amber-600' }],
  ['noodle', { icon: UtensilsCrossed, tile: 'from-yellow-400 to-orange-500' }],
  ['momo', { icon: UtensilsCrossed, tile: 'from-red-400 to-rose-600' }],
  ['side', { icon: Salad, tile: 'from-emerald-400 to-teal-500' }],
  ['salad', { icon: Salad, tile: 'from-green-400 to-emerald-500' }],
  ['soup', { icon: Soup, tile: 'from-amber-300 to-yellow-500' }],
  ['appet', { icon: Sandwich, tile: 'from-teal-400 to-cyan-600' }],
  ['starter', { icon: Sandwich, tile: 'from-cyan-400 to-sky-500' }],
  ['dessert', { icon: CakeSlice, tile: 'from-pink-400 to-rose-500' }],
  ['cake', { icon: CakeSlice, tile: 'from-fuchsia-400 to-pink-600' }],
  ['ice', { icon: CakeSlice, tile: 'from-sky-300 to-indigo-400' }],
  ['fish', { icon: Fish, tile: 'from-cyan-400 to-blue-500' }],
  ['sea', { icon: Fish, tile: 'from-blue-400 to-indigo-500' }],
  ['pizza', { icon: Pizza, tile: 'from-red-400 to-orange-500' }],
  ['cocktail', { icon: Martini, tile: 'from-violet-400 to-fuchsia-500' }],
  ['drink', { icon: Martini, tile: 'from-purple-400 to-violet-600' }],
  ['bar', { icon: Martini, tile: 'from-indigo-400 to-purple-600' }],
]

const CATEGORY_FALLBACKS: Array<{ icon: React.ElementType; tile: string }> = [
  { icon: UtensilsCrossed, tile: 'from-blue-400 to-indigo-500' },
  { icon: ChefHat, tile: 'from-emerald-400 to-teal-500' },
  { icon: Coffee, tile: 'from-amber-400 to-orange-500' },
  { icon: CakeSlice, tile: 'from-rose-400 to-pink-500' },
  { icon: Salad, tile: 'from-lime-400 to-green-500' },
  { icon: Soup, tile: 'from-orange-300 to-amber-500' },
]

function categoryMeta(name: string): { icon: React.ElementType; tile: string } {
  const lower = name.toLowerCase()
  for (const [kw, meta] of CATEGORY_KEYWORDS) {
    if (lower.includes(kw)) return meta
  }
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return CATEGORY_FALLBACKS[hash % CATEGORY_FALLBACKS.length]
}

/**
 * Annotate the outlet's PosTable rows with live occupancy (open orders) and
 * today's bookings; when the outlet has no PosTable rows, derive numbers
 * 1–12 plus any occupied table so the selector always has options.
 * Duplicate numbers per outlet are collapsed (legacy double-seeded floor
 * plans) — the Table Number Select feeds Radix Select, which breaks
 * selection outright when two options share the same value.
 */
function buildLiveTables(
  allTables: PosTable[],
  outletId: string | undefined,
  occupiedByTable: Map<number, PosOrder[]>,
  todayBookedByTable: Map<number, PosReservation>,
): PosTable[] {
  const rows: PosTable[] = []
  const seen = new Set<number>()
  for (const t of allTables) {
    if (t.outletId !== outletId || seen.has(t.number)) continue
    seen.add(t.number)
    let status = t.status
    if (occupiedByTable.has(t.number)) status = 'occupied'
    else if (todayBookedByTable.has(t.number)) status = 'reserved'
    else if (status === 'occupied' || status === 'reserved') status = 'available'
    rows.push({ ...t, status })
  }
  if (rows.length > 0) return rows.sort((a, b) => a.number - b.number)
  const nums = new Set<number>(Array.from({ length: 12 }, (_, i) => i + 1))
  for (const n of occupiedByTable.keys()) nums.add(n)
  return Array.from(nums)
    .sort((a, b) => a - b)
    .map((n) => ({
      id: `derived-${outletId ?? 'outlet'}-${n}`,
      outletId: outletId ?? '',
      number: n,
      seats: 4,
      zone: null,
      status: occupiedByTable.has(n) ? 'occupied' : todayBookedByTable.has(n) ? 'reserved' : 'available',
      notes: null,
    }))
}

export function TerminalView({
  serverName,
  onRegisterActions,
}: {
  serverName?: string
  /** renders the Reservations / Menu quick actions into the module tab row */
  onRegisterActions?: (node: React.ReactNode) => void
}) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const { data, isLoading, isError, error, refetch } = useTerminalData(pid)
  const action = usePosAction(pid)
  const queryClient = useQueryClient()

  const outlets = data?.outlets ?? []
  const menuItems = data?.menuItems ?? []
  const openOrders = React.useMemo(() => data?.openOrders ?? [], [data])
  const inHouseGuests = data?.inHouseGuests ?? []
  const allTables = data?.tables ?? []
  const allReservations = data?.reservations ?? []
  const settings = data?.settings

  // ── terminal state ──
  const [outletId, setOutletId] = React.useState<string>('')
  const [orderType, setOrderType] = React.useState<'dine_in' | 'room_service' | 'take_away'>('dine_in')
  const [tableNumber, setTableNumber] = React.useState<number | null>(null)
  const [guest, setGuest] = React.useState<InHouseGuest | null>(null)
  const [guestCount, setGuestCount] = React.useState(2)
  const [cart, setCart] = React.useState<CartLine[]>([])
  const [discountPct, setDiscountPct] = React.useState(0)
  const [activeOrderId, setActiveOrderId] = React.useState<string | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)
  // snapshot of the order being settled — survives resetTicket() so the
  // PaymentSheet can show its success receipt after the terminal resets
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  const [menuMgrOpen, setMenuMgrOpen] = React.useState(false)
  // open-tickets popover (the mock's queue, on demand)
  const [queueOpen, setQueueOpen] = React.useState(false)
  // pre-order guest details captured in Customer Information
  const [preGuestDetails, setPreGuestDetails] = React.useState<GuestDetailsValues | null>(null)
  // two-step "Reset Order" (mock link) — arm for 2.5s to avoid accidents
  const [resetArmed, setResetArmed] = React.useState(false)

  // ── dialog state ──
  const [guestDlg, setGuestDlg] = React.useState(false)
  const [transferDlg, setTransferDlg] = React.useState(false)
  const [splitDlg, setSplitDlg] = React.useState(false)
  const [mergeDlg, setMergeDlg] = React.useState(false)
  const [compDlg, setCompDlg] = React.useState(false)
  const [compMode, setCompMode] = React.useState<'order' | 'item'>('order')
  const [compItem, setCompItem] = React.useState<PosOrderItem | null>(null)
  const [cancelOrderDlg, setCancelOrderDlg] = React.useState(false)
  const [cancelItem, setCancelItem] = React.useState<PosOrderItem | null>(null)
  const [resvDlg, setResvDlg] = React.useState(false)
  const [billPrint, setBillPrint] = React.useState<{
    open: boolean
    mode: 'bill' | 'kot'
    orderId: string | null
    snapshot: PosOrder | null
  }>({ open: false, mode: 'bill', orderId: null, snapshot: null })

  const orderSectionRef = React.useRef<HTMLElement | null>(null)

  const outlet: PosOutlet | undefined = outlets.find((o) => o.id === outletId) ?? outlets[0]
  const outletMenu = menuItems.filter((m) => m.outletId === outlet?.id)
  const categories = React.useMemo(
    () => Array.from(new Set(outletMenu.map((m) => m.category))).sort(),
    [outletMenu],
  )
  const [category, setCategory] = React.useState<string>('')
  const [search, setSearch] = React.useState('')
  // '' = no category picked → the mock's default "Most Ordered" grid shows
  // every item; picking a chip narrows the grid to that category
  const activeCategory = category
  // "Search anything" searches the whole outlet menu; category filter only
  // applies while not searching (mock's search implies global)
  const visibleMenu = outletMenu.filter(
    (m) =>
      (!search ? m.category === activeCategory || !activeCategory : true) &&
      m.name.toLowerCase().includes(search.toLowerCase()),
  )

  const activeOrder = activeOrderId ? openOrders.find((o) => o.id === activeOrderId) ?? null : null
  // Guard the reset effect below: right after sendOrder() the React Query
  // cache is still stale (the created order isn't in `openOrders` yet), so
  // without this grace window the effect would immediately clear the ticket.
  const resetGuardRef = React.useRef(0)

  // ── live outlet context ──
  const outletOrders = openOrders.filter((o) => o.outletId === outlet?.id)
  // a table can hold SEVERAL open bills (split bills kept on the same table)
  // — one entry per table so the picker shows the count and opens the newest
  const occupiedByTable = new Map<number, PosOrder[]>()
  const roomServiceByReservation = new Map<string, PosOrder>()
  for (const o of outletOrders) {
    if (o.orderType === 'dine_in' && o.tableNumber != null) {
      const list = occupiedByTable.get(o.tableNumber) ?? []
      list.push(o)
      occupiedByTable.set(o.tableNumber, list)
    }
    if (o.reservationId) roomServiceByReservation.set(o.reservationId, o)
  }

  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const startOfTodayMs = startOfToday.getTime()
  const outletReservations = allReservations.filter((r) => r.outletId === outlet?.id)
  const todayBookedByTable = new Map<number, PosReservation>()
  for (const r of outletReservations) {
    if (
      r.status === 'booked' &&
      r.tableNumber != null &&
      new Date(r.reservedAt).getTime() >= startOfTodayMs
    ) {
      todayBookedByTable.set(r.tableNumber, r)
    }
  }
  const todayBookedCount = outletReservations.filter(
    (r) => r.status === 'booked' && new Date(r.reservedAt).getTime() >= startOfTodayMs,
  ).length
  // upcoming bookings for the outlet, soonest first — shown under the table
  // picker so the cashier sees the day's reservations at a glance
  const todayUpcoming = outletReservations
    .filter((r) => r.status === 'booked' && new Date(r.reservedAt).getTime() >= startOfTodayMs)
    .sort((a, b) => new Date(a.reservedAt).getTime() - new Date(b.reservedAt).getTime())

  /**
   * Live tables for the outlet — PosTable rows annotated with live
   * occupancy from open orders and today's bookings. Falls back to numbers
   * 1–12 plus any occupied table when the outlet has no PosTable rows.
   */
  const liveTables = buildLiveTables(allTables, outlet?.id, occupiedByTable, todayBookedByTable)
  const mergeCandidates = outletOrders.filter((o) => o.id !== activeOrder?.id)

  // reset when data reloads and the active order closed
  React.useEffect(() => {
    if (
      activeOrderId &&
      Date.now() > resetGuardRef.current &&
      !openOrders.some((o) => o.id === activeOrderId)
    ) {
      setActiveOrderId(null)
      setCart([])
      setDiscountPct(0)
      setTableNumber(null)
      setGuest(null)
      setPreGuestDetails(null)
    }
  }, [openOrders, activeOrderId])

  const serverItems = activeOrder?.items.filter((i) => i.status !== 'voided') ?? []
  const serverSubtotal = serverItems.reduce((s, i) => s + i.totalPrice, 0)
  const cartSubtotal = cart.reduce((s, l) => s + l.price * l.quantity, 0)
  const baseSubtotal = round2(serverSubtotal + cartSubtotal)
  const discountAmount = round2(baseSubtotal * discountPct / 100)
  // cart preview WITHOUT discount — the mock's totals rows compose the
  // whole ticket (server side + cart side) instead
  const totals = cartTotals(cart, 0, settings)
  const shownDiscount = activeOrder
    ? (discountPct > 0 ? discountAmount : round2(activeOrder.discountAmount ?? 0))
    : discountAmount
  // activeOrder.totalAmount already nets the server-side discount; add the
  // pending delta so the preview tracks the % input before "Apply"
  const grandTotal = round2(
    (activeOrder?.totalAmount ?? 0)
    + totals.net + totals.serviceCharge + totals.tax
    - (shownDiscount - (activeOrder?.discountAmount ?? 0)),
  )
  const itemCount = serverItems.reduce((s, i) => s + i.quantity, 0) + cart.reduce((s, l) => s + l.quantity, 0)
  const busy = action.isPending

  // bill print resolves live from openOrders while the order is still open,
  // falling back to the snapshot taken when the dialog was opened
  const billPrintOrder = billPrint.orderId
    ? openOrders.find((o) => o.id === billPrint.orderId) ?? billPrint.snapshot
    : billPrint.snapshot
  // BillPrint needs the outlet type of the ORDER being printed (bar → BOT),
  // which can differ from the currently selected outlet
  const billPrintOutletType =
    outlets.find((o) => o.id === billPrintOrder?.outletId)?.type ?? outlet?.type

  // ── handlers ──
  function addToCart(item: PosMenuItem) {
    if (!item.available) return
    setCart((c) => {
      const existing = c.find((l) => l.menuItemId === item.id)
      if (existing) return c.map((l) => (l.menuItemId === item.id ? { ...l, quantity: l.quantity + 1 } : l))
      return [...c, { menuItemId: item.id, name: item.name, price: item.price, taxRate: item.taxRate, quantity: 1 }]
    })
  }
  function bumpCart(menuItemId: string, delta: number) {
    setCart((c) =>
      c
        .map((l) => (l.menuItemId === menuItemId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    )
  }

  function loadTicket(order: PosOrder) {
    setActiveOrderId(order.id)
    setCart([])
    setDiscountPct(0)
    setPreGuestDetails(null)
    // always mirror the ticket's real table — a null table must clear any
    // stale selection, otherwise the panel shows a table the bill isn't at
    setTableNumber(order.tableNumber ?? null)
    if (order.orderType !== 'dine_in') setOrderType(order.orderType === 'room_service' ? 'room_service' : 'take_away')
    else setOrderType('dine_in')
    if (order.orderType === 'room_service' && order.reservationId) {
      const g = inHouseGuests.find((x) => x.reservationId === order.reservationId)
      if (g) setGuest(g)
    }
  }

  /** Table picked in the "Table Number" select — occupied tables open their
   *  ticket (the newest one when a table holds several split bills);
   *  available tables start a new ticket. The unsaved cart draft and
   *  discount SURVIVE the selection: the mock's flow picks items first and
   *  chooses the table after ("French Fries" already in cart while the table
   *  select still reads "Select Table"), so only the loaded-ticket pointer
   *  and any room-service guest are detached here. */
  function selectTable(n: number) {
    const existing = occupiedByTable.get(n)
    if (existing && existing.length > 0) {
      // newest bill at that table (openOrders arrive oldest-first)
      const newest = existing.reduce((a, b) =>
        new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b)
      loadTicket(newest)
      toast.info(
        existing.length > 1
          ? `Table ${n} — ${existing.length} open bills, opened the newest`
          : `Table ${n} — opened existing ticket`,
      )
      return
    }
    setTableNumber(n)
    setActiveOrderId(null)
    setGuest(null)
    // Booking suggest: picking a table with an active reservation pre-fills
    // the guest details from the booking (name, pax, notes) so the cashier
    // doesn't re-type what the reservation already knows.
    const resv = todayBookedByTable.get(n)
    if (resv) {
      setPreGuestDetails({
        guestName: resv.guestName || '',
        guestPhone: resv.guestPhone || '',
        guestCount: resv.partySize || 2,
        notes: resv.notes || '',
      })
      setGuestCount(resv.partySize || 2)
      toast.success(
        `Table ${n} — booking applied: ${resv.guestName || 'Guest'}, ${resv.partySize} pax` +
        (resv.notes ? ` (${resv.notes})` : ''),
      )
      return
    }
    setPreGuestDetails((d) => d ?? { guestName: '', guestPhone: '', guestCount, notes: '' })
    toast.info(`Table ${n} — enter guest details`)
  }

  function selectGuestForRoomService(g: InHouseGuest) {
    const existing = roomServiceByReservation.get(g.reservationId)
    setGuest(g)
    if (existing) {
      loadTicket(existing)
      toast.info(`Room ${g.roomNumber} — opened existing ticket`)
    } else {
      // New room-service ticket — keep the unsaved cart draft (same preserve
      // semantics as picking an available table).
      setActiveOrderId(null)
      setPreGuestDetails(null)
      toast.info(`Room ${g.roomNumber} — new ticket for ${g.guestName}`)
    }
  }

  /** Customer Information inputs — write into pre-order details. */
  function updatePreGuest(patch: Partial<GuestDetailsValues>) {
    setPreGuestDetails((d) => {
      const base: GuestDetailsValues = d ?? { guestName: '', guestPhone: '', guestCount, notes: '' }
      const next = { ...base, ...patch }
      if (patch.guestCount !== undefined) setGuestCount(patch.guestCount)
      return next
    })
  }

  /** Name/phone edited while a SAVED ticket is loaded → sync to the server. */
  function syncGuestField(field: 'guestName' | 'guestPhone', value: string) {
    if (!activeOrder) return
    action.mutate(
      {
        action: 'update_guest',
        orderId: activeOrder.id,
        guestCount: activeOrder.guestCount,
        ...(field === 'guestName' ? { guestName: value || undefined } : {}),
        ...(field === 'guestPhone' ? { guestPhone: value || undefined } : {}),
      },
      {
        onSuccess: () => toast.success('Guest details updated'),
        onError: (e: Error) => toast.error(e.message || 'Could not update guest details'),
      },
    )
  }

  /** GuestDetailsDialog submit — order mode runs update_guest, pre-order mode
   *  captures the values for the create_order payload. */
  function handleGuestSaved(values: GuestDetailsValues) {
    if (activeOrder) {
      action.mutate(
        {
          action: 'update_guest',
          orderId: activeOrder.id,
          guestName: values.guestName || undefined,
          guestPhone: values.guestPhone || undefined,
          guestCount: values.guestCount,
          notes: values.notes || undefined,
        },
        {
          onSuccess: () => { toast.success('Guest details updated'); setGuestDlg(false) },
          onError: (e: Error) => toast.error(e.message || 'Could not update guest details'),
        },
      )
    } else {
      setPreGuestDetails(values)
      setGuestCount(values.guestCount)
      toast.success(values.guestName ? `Guest details captured — ${values.guestName}` : 'Guest details captured')
    }
  }

  function resetTicket() {
    setCart([]); setDiscountPct(0); setActiveOrderId(null)
    setTableNumber(null); setGuest(null); setGuestCount(2)
    setPreGuestDetails(null)
  }

  /** Mock's red "Reset Order" link — two-step arm to avoid accidents. */
  function onResetOrder() {
    if (!resetArmed) {
      setResetArmed(true)
      window.setTimeout(() => setResetArmed(false), 2500)
      return
    }
    setResetArmed(false)
    resetTicket()
    toast.success('Order reset')
  }

  const ticketReady =
    cart.length > 0 &&
    outlet &&
    (orderType === 'dine_in'
      ? tableNumber != null || activeOrder
      : orderType === 'room_service'
        ? guest != null || activeOrder
        : true)

  function sendOrder(onSent?: (order: PosOrder | null) => void) {
    if (!ticketReady) return
    const payload: Record<string, unknown> = {
      action: activeOrder ? 'add_items' : 'create_order',
      items: cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, notes: l.notes || undefined })),
      orderId: activeOrder?.id,
    }
    if (!activeOrder) {
      Object.assign(payload, {
        outletId: outlet.id,
        orderType,
        tableNumber: orderType === 'dine_in' ? tableNumber : null,
        reservationId: orderType === 'room_service' ? guest?.reservationId : null,
        folioId: orderType === 'room_service' ? guest?.folioId : null,
        guestName: orderType === 'room_service'
          ? guest?.guestName
          : preGuestDetails?.guestName || null,
        guestPhone: orderType === 'room_service' ? undefined : preGuestDetails?.guestPhone || undefined,
        guestCount: orderType === 'dine_in' ? (preGuestDetails?.guestCount ?? guestCount) : 1,
        notes: preGuestDetails?.notes || undefined,
        serverName,
      })
    }
    action.mutate(payload, {
      onSuccess: (res) => {
        const created = res.order
        if (created) setActiveOrderId(created.id)
        resetGuardRef.current = Date.now() + 5000 // grace window for refetch
        setCart([])
        setPreGuestDetails(null)
        toast.success(activeOrder ? 'Items added to ticket' : 'Order sent — ticket opened')
        onSent?.(created ?? null)
      },
      onError: (e: Error) => toast.error(e.message || 'Could not send order'),
    })
  }

  /**
   * Mock's blue primary button. If there are unsent items they go to the
   * kitchen first (KOT), then the payment sheet opens for the ticket.
   */
  function confirmPayment() {
    if (busy) return
    if (cart.length > 0) {
      if (!ticketReady) {
        toast.error(
          orderType === 'dine_in' && tableNumber == null
            ? 'Select a table first'
            : orderType === 'room_service' && guest == null
              ? 'Select a room / guest first'
              : 'Add items first',
        )
        return
      }
      const target = activeOrder
      sendOrder((sent) => {
        const order = sent ?? target
        if (order) {
          setPayOrder(order)
          setPayOpen(true)
        } else {
          toast.error('Could not open payment — try again')
        }
      })
    } else if (activeOrder) {
      setPayOrder(activeOrder)
      setPayOpen(true)
    }
  }

  function changeItemQty(itemId: string, qty: number) {
    action.mutate(
      { action: 'update_item_qty', itemId, quantity: qty },
      { onError: (e: Error) => toast.error(e.message || 'Could not update item') },
    )
  }

  function applyDiscount() {
    if (!activeOrder || discountAmount <= 0) return
    action.mutate(
      { action: 'apply_discount', orderId: activeOrder.id, discountAmount },
      {
        onSuccess: () => { toast.success(`Discount applied — ${discountPct}%`); setDiscountPct(0) },
        onError: (e: Error) => toast.error(e.message || 'Could not apply discount'),
      },
    )
  }

  // ── ticket operations ──
  function handleTransfer(toTableNumber: number, reason?: string) {
    if (!activeOrder) return
    action.mutate(
      { action: 'transfer_table', orderId: activeOrder.id, toTableNumber, reason: reason || undefined },
      {
        onSuccess: () => {
          toast.success(`Ticket moved to Table ${toTableNumber}`)
          setTableNumber(toTableNumber)
          setTransferDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not transfer table'),
      },
    )
  }

  function handleSplit(itemIds: string[], guestName?: string, toTableNumber?: number) {
    if (!activeOrder) return
    action.mutate(
      {
        action: 'split_order',
        orderId: activeOrder.id,
        itemIds,
        guestName: guestName || undefined,
        ...(toTableNumber != null ? { toTableNumber } : {}),
      },
      {
        onSuccess: () => {
          toast.success(
            toTableNumber != null
              ? `Bill split — new ticket at Table ${toTableNumber}`
              : 'Bill split — new ticket created',
          )
          setSplitDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not split bill'),
      },
    )
  }

  function handleMerge(sourceOrderIds: string[]) {
    if (!activeOrder) return
    action.mutate(
      { action: 'merge_orders', targetOrderId: activeOrder.id, sourceOrderIds },
      {
        onSuccess: () => {
          toast.success(
            sourceOrderIds.length === 1
              ? '1 ticket merged into this bill'
              : `${sourceOrderIds.length} tickets merged into this bill`,
          )
          setMergeDlg(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not merge bills'),
      },
    )
  }

  function handleComp(payload: { reason: string; approvedBy: string }) {
    if (compMode === 'item') {
      if (!compItem) return
      action.mutate(
        { action: 'comp_item', itemId: compItem.id, reason: payload.reason },
        {
          onSuccess: () => { toast.success('Item comped'); setCompDlg(false); setCompItem(null) },
          onError: (e: Error) => toast.error(e.message || 'Could not comp item'),
        },
      )
    } else {
      if (!activeOrder) return
      action.mutate(
        { action: 'comp_order', orderId: activeOrder.id, reason: payload.reason, approvedBy: payload.approvedBy },
        {
          onSuccess: () => { toast.success('Bill marked complimentary'); setCompDlg(false) },
          onError: (e: Error) => toast.error(e.message || 'Could not comp ticket'),
        },
      )
    }
  }

  function handleCancelOrder(reason: string) {
    if (!activeOrder) return
    action.mutate(
      { action: 'cancel_order', orderId: activeOrder.id, reason },
      {
        onSuccess: () => { toast.success('Ticket cancelled'); setCancelOrderDlg(false); resetTicket() },
        onError: (e: Error) => toast.error(e.message || 'Could not cancel ticket'),
      },
    )
  }

  function handleCancelItem(reason: string) {
    if (!cancelItem) return
    action.mutate(
      { action: 'cancel_item', itemId: cancelItem.id, reason },
      {
        onSuccess: () => { toast.success('Item cancelled'); setCancelItem(null) },
        onError: (e: Error) => toast.error(e.message || 'Could not cancel item'),
      },
    )
  }

  // ── printing ──
  function openBillPrint(order: PosOrder, mode: 'bill' | 'kot') {
    setBillPrint({ open: true, mode, orderId: order.id, snapshot: order })
  }

  /** Print / reprint from inside the BillPrintDialog → logs print_bill / print_kot. */
  function handlePrinted() {
    if (!billPrint.orderId) return
    action.mutate(
      { action: billPrint.mode === 'kot' ? 'print_kot' : 'print_bill', orderId: billPrint.orderId },
      {
        onSuccess: () => toast.success(billPrint.mode === 'kot' ? 'Kitchen ticket printed' : 'Bill printed'),
        onError: (e: Error) => toast.error(e.message || 'Could not log print'),
      },
    )
  }

  // ── reservations ──
  function handleCreateReservation(payload: ReservationCreatePayload) {
    action.mutate(
      { action: 'create_reservation', ...payload },
      {
        onSuccess: () => toast.success(`Reservation created — ${payload.guestName}`),
        onError: (e: Error) => toast.error(e.message || 'Could not create reservation'),
      },
    )
  }

  function handleUpdateReservationStatus(reservationId: string, status: ReservationStatus) {
    action.mutate(
      { action: 'update_reservation_status', reservationId, status },
      {
        onSuccess: () => {
          if (status === 'cancelled') toast.success('Reservation cancelled')
          else if (status === 'no_show') toast.success('Marked as no-show')
          else toast.success(`Reservation ${status}`)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not update reservation'),
      },
    )
  }

  function handleSeatReservation(reservationId: string, tableNumber?: number) {
    action.mutate(
      {
        action: 'seat_reservation',
        reservationId,
        ...(tableNumber != null ? { tableNumber } : {}),
      },
      {
        onSuccess: (res) => {
          toast.success('Guest seated — ticket opened')
          setResvDlg(false)
          const seated = res.order
          if (seated) {
            resetGuardRef.current = Date.now() + 5000 // grace window for refetch
            setActiveOrderId(seated.id)
            setCart([])
            setDiscountPct(0)
            setPreGuestDetails(null)
            if (seated.tableNumber != null) setTableNumber(seated.tableNumber)
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not seat reservation'),
      },
    )
  }

  // ── header quick actions — rendered into the module tab row (PosModule)
  //     so Reservations / Menu sit next to the POS tabs, per the user's mock ──
  React.useEffect(() => {
    if (!onRegisterActions) return
    onRegisterActions(
      <>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setResvDlg(true)}>
          <CalendarClock className="size-3.5" />
          <span className="hidden sm:inline">Reservations</span>
          <span className="sm:hidden">Reserve</span>
          {todayBookedCount > 0 && (
            <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-violet-500 px-1 py-px text-[9px] font-bold leading-none text-white">
              {todayBookedCount}
            </span>
          )}
        </Button>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMenuMgrOpen(true)}>
          <BookOpen className="size-3.5" /> Menu
        </Button>
      </>,
    )
    return () => onRegisterActions(null)
  }, [onRegisterActions, todayBookedCount])

  // ── render ──
  // ③ Error State — terminal data failed to load (with retry)
  if (isError) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
          className="w-full max-w-md"
        />
      </div>
    )
  }

  // ② Loading State — terminal skeleton (only on cold start with no
  // snapshot; refreshes render instantly from localStorage initialData)
  if (isLoading) {
    return <LoadingState variant="terminal" className="h-full" />
  }

  const activeTable = activeOrder?.tableNumber ?? tableNumber
  const activeGuestName =
    activeOrder?.guestName
    ?? (orderType === 'room_service' ? guest?.guestName : preGuestDetails?.guestName)
    ?? ''

  /** Compact title for an open ticket (queue rows, ticket context line). */
  function ticketTitle(o: PosOrder): string {
    const who = o.guestName || (o.orderType === 'take_away' ? 'Take-away' : 'Walk-in')
    if (o.orderType === 'dine_in' && o.tableNumber != null) return `Table ${o.tableNumber} · ${who}`
    if (o.orderType === 'room_service') return `Room service · ${who}`
    if (o.orderType === 'take_away') return `Take away · ${who}`
    return who
  }

  function scrollToOrder() {
    orderSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const vatRate = outletMenu.length > 0 ? Math.round((outletMenu[0].taxRate ?? 0.13) * 100) : 13

  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      {/* ══ THE WORKSPACE — mock layout: left (Order Line + Menu List) 65% · right (Order Details) 35% ══ */}
      <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[1.85fr_1fr] xl:gap-4">

        {/* ── LEFT COLUMN ── */}
        <div className="flex min-h-0 flex-col gap-3 lg:gap-4">

          {/* ── PANEL · ORDER LINE (queue counter + order-type tabs) ── */}
          <section
            aria-label="Order line"
            className="rounded-2xl border border-border bg-card shadow-sm"
          >
            <div className="flex items-center justify-between gap-2 px-4 pb-2.5 pt-3.5">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">Order Line</h3>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="Order line menu">
                    <EllipsisVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => { resetTicket(); setQueueOpen(false); toast.success('New ticket started') }}>
                    <Plus className="size-4" /> New ticket
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void refetch()}>
                    <RefreshCw className="size-4" /> Refresh
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* mock's tab row — All Orders opens the live queue popover;
                the type tabs pick the new ticket's order type */}
            <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3.5">
              <Popover open={queueOpen} onOpenChange={setQueueOpen}>
                <PopoverTrigger asChild>
                  <button
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-semibold transition-all',
                      queueOpen
                        ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                        : 'bg-muted/70 text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <ListOrdered className="size-4" />
                    All Orders
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-[10px] font-bold leading-4 text-white">
                      {openOrders.length}
                    </span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[330px] p-0 sm:w-96">
                  <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">Open tickets</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {openOrders.length} open · {fmt(round2(openOrders.reduce((s, o) => s + o.totalAmount, 0)))}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 rounded-lg px-2.5 text-[11px]"
                      onClick={() => { resetTicket(); setQueueOpen(false); toast.success('New ticket started') }}
                    >
                      <Plus className="size-3" /> New
                    </Button>
                  </div>
                  <div className="max-h-80 overflow-y-auto overscroll-y-auto">
                    {openOrders.length === 0 ? (
                      <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
                        No open tickets — every bill is settled.
                      </p>
                    ) : (
                      openOrders.map((o) => {
                        const meta = TYPE_META[o.orderType] ?? TYPE_META.dine_in
                        const TypeIcon = meta.icon
                        const badge = queueBadge(o.status)
                        return (
                          <div
                            key={o.id}
                            className="group flex w-full items-center gap-2.5 border-b border-border/60 px-3.5 py-2.5 last:border-b-0"
                          >
                            <button
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              onClick={() => { loadTicket(o); setQueueOpen(false) }}
                              title="Open this ticket"
                            >
                              <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
                                <TypeIcon className="size-4" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] font-semibold text-foreground">{ticketTitle(o)}</span>
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {o.outletName ? `${o.outletName} · ` : ''}{o.billNo ?? '—'} · {fmt(o.totalAmount)} · {elapsedMinutes(o.createdAt)}m
                                </span>
                              </span>
                              <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', badge.cls)}>
                                {badge.label}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                title="Print bill"
                                aria-label={`Print bill for ${ticketTitle(o)}`}
                                onClick={() => openBillPrint(o, 'bill')}
                              >
                                <ReceiptText className="size-3.5" />
                              </button>
                              <button
                                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                title="Take payment"
                                aria-label={`Take payment for ${ticketTitle(o)}`}
                                onClick={() => { setPayOrder(o); setPayOpen(true) }}
                              >
                                <Banknote className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              {(['dine_in', 'take_away', 'room_service'] as const).map((t) => {
                const meta = TYPE_META[t]
                const TypeIcon = meta.icon
                const active = orderType === t
                return (
                  <button
                    key={t}
                    onClick={() => { setOrderType(t); resetTicket() }}
                    aria-pressed={active}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-semibold transition-all',
                      active
                        ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                        : 'bg-muted/70 text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <TypeIcon className={cn('size-4', active && 'text-blue-600')} />
                    {ORDER_TYPE_LABEL[t]}
                  </button>
                )
              })}
            </div>
          </section>

          {/* ── PANEL · MENU LIST ── */}
          <section
            aria-label="Menu list"
            className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:flex-1"
          >
            <div className="flex items-center gap-2 px-4 pb-2.5 pt-3.5">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">Menu List</h3>
              <div className="ml-auto flex items-center gap-1.5">
                {/* outlet picker — the mock's filter position; filters which menu shows */}
                <Select
                  value={outlet?.id}
                  onValueChange={(v) => { setOutletId(v); setCategory(''); resetTicket() }}
                >
                  <SelectTrigger
                    aria-label="Outlet"
                    className="h-8 w-auto max-w-[170px] gap-1.5 rounded-lg bg-muted/50 px-2.5 text-xs font-semibold"
                  >
                    <SelectValue placeholder="Outlet" />
                  </SelectTrigger>
                  <SelectContent>
                    {outlets.map((o) => {
                      const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
                      return (
                        <SelectItem key={o.id} value={o.id} className="text-xs">
                          <span className="inline-flex items-center gap-1.5">
                            <Icon className="size-3.5 text-blue-600" /> {o.name}
                          </span>
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 text-muted-foreground"
                  aria-label="Menu manager"
                  onClick={() => setMenuMgrOpen(true)}
                >
                  <EllipsisVertical className="size-4" />
                </Button>
              </div>
            </div>

            {/* mock's pill search */}
            <div className="px-4 pb-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search anything"
                  aria-label="Search menu items"
                  className="h-10 rounded-full border-transparent bg-muted/70 pl-10 text-[13px] focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
                />
              </div>
            </div>

            {/* scrollable menu body — categories + items */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-auto px-4 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">Categories</p>
                <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {categories.map((c) => {
                    const meta = categoryMeta(c)
                    const CatIcon = meta.icon
                    const count = outletMenu.filter((m) => m.category === c).length
                    const active = !search && activeCategory === c
                    return (
                      <button
                        key={c}
                        onClick={() => { setCategory(active ? '' : c); setSearch('') }}
                        aria-pressed={active}
                        className={cn(
                          'flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all',
                          active
                            ? 'border-blue-500 bg-blue-50/60 ring-1 ring-blue-500/40 dark:bg-blue-950/30'
                            : 'border-border bg-card hover:border-blue-300 hover:bg-muted/40',
                        )}
                      >
                        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
                          <CatIcon className="size-4.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-foreground">{c}</span>
                          <span className="block text-[11px] text-muted-foreground">{count} Items</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">
                  {search ? `Results — “${search}”` : activeCategory || 'Most Ordered'}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                  {visibleMenu.map((item) => {
                    const meta = categoryMeta(item.category)
                    const ItemIcon = meta.icon
                    const line = cart.find((l) => l.menuItemId === item.id)
                    const qty = line?.quantity ?? 0
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'overflow-hidden rounded-xl border bg-card text-left transition-all',
                          qty > 0
                            ? 'border-blue-500 ring-2 ring-blue-500/60'
                            : 'border-border hover:border-blue-300',
                          !item.available && 'opacity-55',
                        )}
                      >
                        <div className={cn('relative flex aspect-[5/3] items-center justify-center bg-gradient-to-br', meta.tile)}>
                          <ItemIcon className="size-9 text-white/90" aria-hidden />
                          {qty > 0 && (
                            <span className="absolute right-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white shadow">
                              {qty}
                            </span>
                          )}
                          {!item.available && (
                            <span className="absolute inset-0 flex items-center justify-center bg-card/55 text-[10px] font-bold uppercase tracking-wide text-muted-foreground backdrop-blur-[1px]">
                              Unavailable
                            </span>
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="truncate text-[13px] font-semibold text-foreground" title={item.name}>{item.name}</p>
                          <div className="mt-1 flex items-center justify-between gap-1">
                            <span className="text-[13px] font-bold text-foreground">{fmt(item.price)}</span>
                            <span className="flex items-center gap-1">
                              {qty > 0 && (
                                <>
                                  <button
                                    className="flex size-6 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70 disabled:opacity-40"
                                    aria-label={`Reduce ${item.name}`}
                                    disabled={!item.available}
                                    onClick={() => bumpCart(item.id, -1)}
                                  >
                                    <Minus className="size-3" />
                                  </button>
                                  <span className="w-4 text-center text-xs font-bold text-foreground">{qty}</span>
                                </>
                              )}
                              <button
                                className="flex size-6 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70 disabled:opacity-40"
                                aria-label={`Add ${item.name}`}
                                disabled={!item.available}
                                onClick={() => addToCart(item)}
                              >
                                <Plus className="size-3.5" />
                              </button>
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {visibleMenu.length === 0 && (
                  <NoResultsState
                    query={search}
                    searchLabel="menu items"
                    onClear={search ? () => setSearch('') : undefined}
                    filterNote={search ? undefined : `Category: ${activeCategory || 'all'}`}
                    size="sm"
                    className="py-8"
                  />
                )}
              </div>
            </div>
          </section>
        </div>

        {/* ── RIGHT COLUMN · ORDER DETAILS ── */}
        <section
          ref={orderSectionRef}
          aria-label="Order details"
          className="flex scroll-mt-2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:h-full"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold tracking-tight text-foreground">Order Details</h3>
              <p className="truncate text-[11px] text-muted-foreground">
                {activeOrder
                  ? `${ticketTitle(activeOrder)} · ${fmtTime(activeOrder.createdAt)} · ${elapsedMinutes(activeOrder.createdAt)}m`
                  : `New ticket · ${ORDER_TYPE_LABEL[orderType]} · ${outlet?.name ?? ''}`}
              </p>
            </div>
            {/* ticket operations — the mock's ⋯ keeps every legacy action one click away */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="Ticket actions" disabled={!activeOrder}>
                  <EllipsisVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => setGuestDlg(true)}>
                  <UserRound className="size-4" /> Guest details &amp; notes
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setSplitDlg(true)}>
                  <Scissors className="size-4" /> Split bill
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setMergeDlg(true)}>
                  <Merge className="size-4" /> Merge bills
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTransferDlg(true)}>
                  <ArrowRightLeft className="size-4" /> Transfer table
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => { setCompMode('order'); setCompDlg(true) }}>
                  <Gift className="size-4" /> Comp ticket
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => { setCompMode('item'); setCompItem(serverItems[0] ?? null) }}>
                  <Gift className="size-4" /> Comp item…
                </DropdownMenuItem>
                <DropdownMenuItem className="text-rose-600 focus:text-rose-600" onClick={() => setCancelOrderDlg(true)}>
                  <XCircle className="size-4" /> Cancel ticket
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => activeOrder && openBillPrint(activeOrder, 'kot')}>
                  <ChefHat className="size-4" /> Print KOT
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => activeOrder && openBillPrint(activeOrder, 'bill')}>
                  <ReceiptText className="size-4" /> Print bill
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* scrollable body — customer info + order items */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-auto px-4 py-3.5">
            {/* ── Customer Information (mock section) ── */}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">Customer Information</p>
              <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pos-customer-name" className="text-[11px] font-medium text-muted-foreground">Customer Name</Label>
                  <Input
                    id="pos-customer-name"
                    value={activeOrder ? activeOrder.guestName ?? '' : preGuestDetails?.guestName ?? ''}
                    placeholder="Anna Jones"
                    className="h-9 rounded-lg bg-muted/40 text-[13px]"
                    onChange={(e) => { if (!activeOrder) updatePreGuest({ guestName: e.target.value }) }}
                    onBlur={(e) => { if (activeOrder && e.target.value !== (activeOrder.guestName ?? '')) syncGuestField('guestName', e.target.value) }}
                  />
                </div>

                {orderType === 'dine_in' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-medium text-muted-foreground">Table Number</Label>
                    <Select
                      value={activeTable != null ? String(activeTable) : ''}
                      onValueChange={(v) => {
                        const n = Number(v)
                        // a saved dine-in ticket WITHOUT a table can be seated
                        // right here — the pick assigns the table directly
                        if (activeOrder && activeOrder.tableNumber == null && !occupiedByTable.has(n)) {
                          action.mutate(
                            { action: 'transfer_table', orderId: activeOrder.id, toTableNumber: n },
                            {
                              onSuccess: () => {
                                toast.success(`Ticket seated at Table ${n}`)
                                setTableNumber(n)
                              },
                              onError: (e: Error) => toast.error(e.message || 'Could not assign the table'),
                            },
                          )
                          return
                        }
                        if (activeOrder && !occupiedByTable.has(n)) {
                          toast.info('Saved tickets move via ⋯ → Transfer table')
                          return
                        }
                        selectTable(n)
                      }}
                    >
                      <SelectTrigger className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium" aria-label="Table number">
                        <SelectValue placeholder="Select Table" />
                      </SelectTrigger>
                      <SelectContent>
                        {liveTables.map((t) => {
                          const occ = occupiedByTable.get(t.number)
                          const resv = todayBookedByTable.get(t.number)
                          const reserved = !occ && (resv || t.status === 'reserved')
                          const state = occ
                            ? occ.length > 1 ? `Occupied · ${occ.length} bills` : 'Occupied'
                            : reserved ? 'Reserved' : t.status === 'dirty' ? 'Dirty' : 'Available'
                          const occTitle = occ
                            ? occ.map((o) => `${o.billNo ?? o.id.slice(-6)} · ${fmt(o.totalAmount)} · ${ticketTitle(o)}`).join('\n')
                            : undefined
                          return (
                            <SelectItem key={t.id} value={String(t.number)} className="text-[13px]" title={occTitle}>
                              <span className="inline-flex items-center gap-2">
                                <span className="font-semibold">T{t.number}</span>
                                <span className={cn(
                                  'rounded-full px-1.5 py-px text-[10px] font-semibold',
                                  occ
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                    : reserved
                                      ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                                      : t.status === 'dirty'
                                        ? 'bg-muted text-muted-foreground'
                                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
                                )}>
                                  {state}
                                </span>
                                <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
                                  <Users className="size-3" />{t.seats}
                                </span>
                                {/* booking details shadow the reserved block */}
                                {resv && !occ && (
                                  <span
                                    className="max-w-[170px] truncate text-[10px] text-violet-600 dark:text-violet-400"
                                    title={`${resv.guestName} · ${resv.partySize} pax · ${new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${resv.guestPhone ? ` · ${resv.guestPhone}` : ''}`}
                                  >
                                    {resv.guestName} · {new Date(resv.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {resv.partySize}p
                                  </span>
                                )}
                              </span>
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                    {/* today's upcoming bookings for this outlet */}
                    {todayUpcoming.length > 0 && (
                      <div className="rounded-lg border border-violet-200 bg-violet-50/60 px-2.5 py-2 text-[11px] dark:border-violet-900 dark:bg-violet-950/40">
                        <p className="mb-1 font-semibold text-violet-700 dark:text-violet-300">
                          Today’s bookings ({todayUpcoming.length})
                        </p>
                        <ul className="space-y-0.5">
                          {todayUpcoming.slice(0, 4).map((r) => (
                            <li key={r.id} className="flex items-center gap-1.5 text-violet-600 dark:text-violet-400">
                              <CalendarClock className="size-3 shrink-0" />
                              <span className="font-semibold">T{r.tableNumber ?? '—'}</span>
                              <span className="truncate">
                                {new Date(r.reservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {r.guestName} · {r.partySize} pax
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {orderType === 'room_service' && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] font-medium text-muted-foreground">Room / Guest</Label>
                    <Select
                      value={guest?.reservationId ?? (activeOrder?.reservationId ?? '')}
                      onValueChange={(v) => {
                        const g = inHouseGuests.find((x) => x.reservationId === v)
                        if (g) selectGuestForRoomService(g)
                      }}
                    >
                      <SelectTrigger className="h-9 w-full rounded-lg bg-muted/40 text-[13px] font-medium" aria-label="Room or in-house guest">
                        <SelectValue placeholder="Select Room" />
                      </SelectTrigger>
                      <SelectContent>
                        {inHouseGuests.map((g) => (
                          <SelectItem key={g.reservationId} value={g.reservationId} className="text-[13px]">
                            <span className="inline-flex items-center gap-2">
                              <BedDouble className="size-3.5 text-violet-600" />
                              <span className="font-semibold">Room {g.roomNumber}</span>
                              <span className="text-[11px] text-muted-foreground">{g.guestName}</span>
                            </span>
                          </SelectItem>
                        ))}
                        {inHouseGuests.length === 0 && (
                          <p className="px-2 py-3 text-center text-xs text-muted-foreground">No in-house guests</p>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {orderType === 'take_away' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pos-customer-phone" className="text-[11px] font-medium text-muted-foreground">Phone</Label>
                    <Input
                      id="pos-customer-phone"
                      type="tel"
                      value={activeOrder ? activeOrder.guestPhone ?? '' : preGuestDetails?.guestPhone ?? ''}
                      placeholder="98X-XXX-XXXX"
                      className="h-9 rounded-lg bg-muted/40 text-[13px]"
                      onChange={(e) => { if (!activeOrder) updatePreGuest({ guestPhone: e.target.value }) }}
                      onBlur={(e) => { if (activeOrder && e.target.value !== (activeOrder.guestPhone ?? '')) syncGuestField('guestPhone', e.target.value) }}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* ── Order Items (mock section) ── */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70">Order Items</p>
                {itemCount > 0 && (
                  <button
                    onClick={onResetOrder}
                    className={cn(
                      'inline-flex items-center gap-1 text-[11px] font-semibold transition-colors',
                      resetArmed ? 'rounded-md bg-rose-600 px-2 py-1 text-white' : 'text-rose-600 hover:text-rose-700',
                    )}
                  >
                    <RotateCcw className="size-3" />
                    {resetArmed ? 'Confirm reset?' : 'Reset Order'}
                  </button>
                )}
              </div>

              <div className="mt-2 space-y-2">
                {/* saved (sent) items — server-authoritative qty/cancel */}
                {serverItems.map((i) => {
                  const meta = categoryMeta(menuItems.find((m) => m.id === i.menuItemId)?.category ?? '')
                  const ItemIcon = meta.icon
                  return (
                    <div key={i.id} className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-2">
                      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
                        <ItemIcon className="size-4.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-foreground" title={i.name}>{i.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {fmt(i.unitPrice)}{i.notes ? ` · ${i.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70 disabled:opacity-40"
                          aria-label={`Reduce ${i.name}`}
                          disabled={busy || i.quantity <= 1}
                          onClick={() => changeItemQty(i.id, i.quantity - 1)}
                        >
                          <Minus className="size-3" />
                        </button>
                        <span className="w-4 text-center text-xs font-bold text-foreground">{i.quantity}</span>
                        <button
                          className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70 disabled:opacity-40"
                          aria-label={`Add ${i.name}`}
                          disabled={busy}
                          onClick={() => changeItemQty(i.id, i.quantity + 1)}
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <button
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                        aria-label={`Cancel ${i.name}`}
                        disabled={busy}
                        onClick={() => setCancelItem(i)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )
                })}

                {/* unsent cart lines — local steppers, red trash removes */}
                {cart.map((l) => {
                  const item = outletMenu.find((m) => m.id === l.menuItemId)
                  const meta = categoryMeta(item?.category ?? '')
                  const ItemIcon = meta.icon
                  return (
                    <div key={l.menuItemId} className="flex items-center gap-2.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/40 p-2 dark:border-blue-800 dark:bg-blue-950/20">
                      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white', meta.tile)}>
                        <ItemIcon className="size-4.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-foreground" title={l.name}>
                          <span className="truncate">{l.name}</span>
                          <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[9px] font-bold uppercase text-amber-700 dark:bg-amber-950 dark:text-amber-300">new</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">{fmt(l.price)}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70"
                          aria-label={`Reduce ${l.name}`}
                          onClick={() => bumpCart(l.menuItemId, -1)}
                        >
                          <Minus className="size-3" />
                        </button>
                        <span className="w-4 text-center text-xs font-bold text-foreground">{l.quantity}</span>
                        <button
                          className="flex size-6.5 items-center justify-center rounded-full bg-muted transition-colors hover:bg-muted/70"
                          aria-label={`Add ${l.name}`}
                          onClick={() => bumpCart(l.menuItemId, 1)}
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <button
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-rose-500 transition-colors hover:bg-rose-50 dark:hover:bg-rose-950"
                        aria-label={`Remove ${l.name}`}
                        onClick={() => bumpCart(l.menuItemId, -l.quantity)}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )
                })}

                {itemCount === 0 && (
                  <div className="rounded-xl border border-dashed border-border p-5 text-center">
                    <UtensilsCrossed className="mx-auto size-6 text-muted-foreground/50" aria-hidden />
                    <p className="mt-2 text-[13px] font-medium text-foreground">No items yet</p>
                    <p className="text-[11px] text-muted-foreground">
                      {orderType === 'dine_in'
                        ? 'Pick a table, then tap menu items to build the order.'
                        : orderType === 'room_service'
                          ? 'Pick a room / guest, then tap menu items.'
                          : 'Tap menu items to start the take-away order.'}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ── totals + primary actions (mock footer) ── */}
          <div className="space-y-2.5 border-t border-border bg-card px-4 py-3.5">
            <div className="space-y-1.5 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Sub Total</span>
                <span className="font-semibold text-foreground">{fmt(baseSubtotal)}</span>
              </div>
              {(activeOrder?.serviceCharge ?? 0) + totals.serviceCharge > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Service Charge ({settings?.serviceChargeRate ?? 10}%)</span>
                  <span className="font-semibold text-foreground">
                    {fmt(round2((activeOrder?.serviceCharge ?? 0) + totals.serviceCharge))}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  Discount
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={discountPct || ''}
                    onChange={(e) => setDiscountPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
                    placeholder="0"
                    aria-label="Discount percent"
                    className="w-11 rounded-md border border-border bg-muted/40 px-1 py-0.5 text-center text-[11px] font-semibold text-foreground focus-visible:border-blue-500/40 focus-visible:ring-blue-500/20"
                  />
                  %
                  {activeOrder && discountPct > 0 && (
                    <button
                      onClick={applyDiscount}
                      disabled={busy || discountAmount <= 0}
                      className="rounded-md bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white transition-colors hover:bg-blue-700 disabled:opacity-40"
                    >
                      Apply
                    </button>
                  )}
                </span>
                <span className={cn('font-semibold', shownDiscount > 0 ? 'text-rose-600' : 'text-foreground')}>
                  {shownDiscount > 0 ? `−${fmt(shownDiscount)}` : fmt(0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">VAT ({vatRate}%)</span>
                <span className="font-semibold text-foreground">{fmt(round2((activeOrder?.taxAmount ?? 0) + totals.tax))}</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between border-t border-border pt-2">
                <span className="text-sm font-bold text-foreground">Total Amount</span>
                <span className="text-lg font-extrabold tracking-tight text-foreground">{fmt(grandTotal)}</span>
              </div>
            </div>

            <div className="flex gap-2">
              {cart.length > 0 && (
                <Button
                  variant="outline"
                  className="h-10 flex-1 gap-1.5 rounded-lg font-semibold"
                  onClick={() => sendOrder()}
                  disabled={!ticketReady || busy}
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  Send to Kitchen
                </Button>
              )}
              <Button
                className="h-10 gap-1.5 rounded-lg bg-blue-600 text-[13px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                style={{ flex: cart.length > 0 ? 1.6 : 1 }}
                onClick={confirmPayment}
                disabled={itemCount === 0 || busy}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Banknote className="size-4" />}
                Confirm Payment
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* ── mobile order bar — total + Confirm Payment always reachable ── */}
      <div className="sticky bottom-0 z-20 -mx-3 pb-2 pt-2 lg:hidden" style={{ background: 'linear-gradient(to top, var(--background) 60%, transparent)' }}>
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/95 px-3.5 py-2.5 shadow-lg backdrop-blur">
          <button className="min-w-0 flex-1 text-left" onClick={scrollToOrder} aria-label="View order details">
            <p className="truncate text-[11px] text-muted-foreground">
              {itemCount} item{itemCount === 1 ? '' : 's'}
              {activeOrder ? ` · ${ticketTitle(activeOrder)}` : ` · ${ORDER_TYPE_LABEL[orderType]}`}
            </p>
            <p className="text-[15px] font-extrabold tracking-tight text-foreground">{fmt(grandTotal)}</p>
          </button>
          <Button
            className="h-9 shrink-0 gap-1.5 rounded-lg bg-blue-600 px-4 text-[12px] font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
            onClick={confirmPayment}
            disabled={itemCount === 0 || busy}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Banknote className="size-3.5" />}
            Confirm Payment
          </Button>
        </div>
      </div>

      {/* ── dialogs ── */}
      <PaymentSheet
        open={payOpen}
        onOpenChange={(v) => { setPayOpen(v); if (!v) setPayOrder(null) }}
        order={payOrder}
        inHouseGuests={inHouseGuests}
        presetGuest={guest}
        busy={busy}
        cashierName={serverName}
        onViewPayments={() => { setPayOpen(false); navigateTo('pos', 'payments') }}
        onSettle={(payload, onSuccess) =>
          action.mutate(payload, {
            onSuccess: (res) => { onSuccess(res); resetTicket() },
            onError: (e: Error) => toast.error(e.message || 'Settlement failed'),
          })
        }
      />

      {/* guest details — order mode edits the saved ticket via update_guest;
          pre-order mode captures details for the create_order payload */}
      <GuestDetailsDialog
        open={guestDlg}
        onOpenChange={setGuestDlg}
        order={activeOrder}
        initial={activeOrder ? undefined : { guestName: preGuestDetails?.guestName ?? '', guestCount }}
        busy={busy}
        onSaved={handleGuestSaved}
      />

      <TransferTableDialog
        open={transferDlg}
        onOpenChange={setTransferDlg}
        order={activeOrder}
        tables={liveTables}
        busy={busy}
        onTransfer={handleTransfer}
      />

      <SplitBillDialog
        open={splitDlg}
        onOpenChange={setSplitDlg}
        order={activeOrder}
        tables={liveTables}
        busy={busy}
        onSplit={handleSplit}
      />

      <MergeBillsDialog
        open={mergeDlg}
        onOpenChange={setMergeDlg}
        order={activeOrder}
        openOrders={outletOrders}
        busy={busy}
        onMerge={handleMerge}
      />

      <CompDialog
        open={compDlg}
        onOpenChange={(v) => { setCompDlg(v); if (!v) setCompItem(null) }}
        mode={compMode}
        itemName={compItem?.name}
        busy={busy}
        onComp={handleComp}
      />

      <CancelOrderDialog
        open={cancelOrderDlg}
        onOpenChange={setCancelOrderDlg}
        order={activeOrder}
        busy={busy}
        onCancel={handleCancelOrder}
      />

      <CancelItemDialog
        open={cancelItem != null}
        onOpenChange={(v) => { if (!v) setCancelItem(null) }}
        itemName={cancelItem?.name ?? 'item'}
        busy={busy}
        onCancel={handleCancelItem}
      />

      <ReservationsDialog
        open={resvDlg}
        onOpenChange={setResvDlg}
        outlets={outlets}
        outletId={outlet?.id ?? ''}
        tables={liveTables}
        reservations={allReservations}
        busy={busy}
        onCreate={handleCreateReservation}
        onUpdateStatus={handleUpdateReservationStatus}
        onSeat={handleSeatReservation}
      />

      <BillPrintDialog
        open={billPrint.open}
        onOpenChange={(v) => setBillPrint((s) => ({ ...s, open: v }))}
        order={billPrintOrder}
        settings={settings}
        outletType={billPrintOutletType}
        mode={billPrint.mode}
        onPrinted={handlePrinted}
      />

      <MenuManagerDialog
        open={menuMgrOpen}
        onOpenChange={setMenuMgrOpen}
        outlets={outlets}
        menuItems={menuItems}
        defaultOutletId={outlet?.id}
        onChanged={() => queryClient.invalidateQueries({ queryKey: ['pos', pid] })}
      />
    </div>
  )
}

// ─── Menu manager dialog ──────────────────────────────────────────

function MenuManagerDialog({
  open,
  onOpenChange,
  outlets,
  menuItems,
  defaultOutletId,
  onChanged,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  outlets: PosOutlet[]
  menuItems: PosMenuItem[]
  defaultOutletId?: string
  onChanged: () => void
}) {
  const [outletId, setOutletId] = React.useState(defaultOutletId ?? outlets[0]?.id ?? '')
  const [name, setName] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [price, setPrice] = React.useState('')
  const [taxRate, setTaxRate] = React.useState('13')
  const [saving, setSaving] = React.useState(false)
  const items = menuItems.filter((m) => m.outletId === outletId)

  async function addItem() {
    if (!name || !price || !outletId) { toast.error('Name and price are required'); return }
    setSaving(true)
    try {
      await apiFetchMutate('/api/pos/menu', {
        outletId, name, category: category || 'General',
        price: Number(price), taxRate: (Number(taxRate) || 0) / 100,
      })
      toast.success(`${name} added to menu`)
      setName(''); setPrice(''); setCategory('')
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not add item')
    } finally {
      setSaving(false)
    }
  }

  async function toggleItem(item: PosMenuItem) {
    try {
      await apiFetchMutate(`/api/pos/menu?id=${item.id}`, { available: !item.available })
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update item')
    }
  }

  async function deleteItem(item: PosMenuItem) {
    try {
      await apiFetch(`/api/pos/menu?id=${item.id}`, { method: 'DELETE' })
      toast.success(`${item.name} removed`)
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete item')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Menu manager</DialogTitle>
          <DialogDescription>Add items, toggle availability, or remove items from an outlet menu</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5">
          {outlets.map((o) => (
            <button
              key={o.id}
              onClick={() => setOutletId(o.id)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                outletId === o.id ? 'border-blue-500 bg-blue-600 text-white' : 'border-border text-muted-foreground',
              )}
            >
              {o.name}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-[1fr_90px_70px_auto] gap-1.5">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Item name" className="h-8 text-xs" />
          <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" className="h-8 text-xs" />
          <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Price" type="number" className="h-8 text-xs" />
          <Button size="sm" className="h-8 gap-1 text-xs" onClick={addItem} disabled={saving}>
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />} Add
          </Button>
        </div>
        <p className="text-[10px] text-muted-foreground">VAT rate: {taxRate}% · <input
          type="number" value={taxRate} onChange={(e) => setTaxRate(e.target.value)}
          className="w-12 rounded border border-border bg-transparent px-1 text-[10px]"
        /></p>

        <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
          {items.map((m) => (
            <div key={m.id} className="flex items-center gap-2 rounded-lg border border-border p-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{m.name}</p>
                <p className="text-[10px] text-muted-foreground">{m.category} · {fmt(m.price)}</p>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={m.available} onCheckedChange={() => toggleItem(m)} aria-label={`Toggle ${m.name}`} />
                <button
                  onClick={() => deleteItem(m)}
                  className="rounded-md border border-border p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950"
                  aria-label={`Delete ${m.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            </div>
          ))}
          {items.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              No menu items for this outlet yet
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

async function apiFetchMutate(url: string, body: Record<string, unknown>) {
  return apiFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
