'use client'

/**
 * TerminalView — the sales terminal, rebuilt as a 3-page flow:
 *
 *   Page 1 · Tables & Guest — pick the outlet + order type, choose a table
 *   (or an in-house guest for room service, or a walk-in name for take-away)
 *   and capture guest details in the side panel.
 *
 *   Page 2 · Items — the outlet menu (search + categories) on the left, the
 *   current order on the right: local cart lines plus the saved ticket items,
 *   discount and the Send order action.
 *
 *   Page 3 · Order Status — the big workspace: the open-tickets rail on top,
 *   the full ticket with per-item kitchen status, qty controls, comp/cancel,
 *   totals, the complete ticket-operation toolbar (Guest · KOT · Bill ·
 *   Split · Merge · Transfer · Comp · Cancel · Pay) and the discount box.
 *
 * Flows kept from the previous terminal: outlet + order-type selection,
 * table picking, room-service guest picker, walk-in name, guest count,
 * category/search menu grid, cart with qty ± and notes, discount,
 * send-order (create_order / add_items), PaymentSheet settlement and the
 * menu manager. Full ticket operations (guest, KOT, bill, split, merge,
 * transfer, comp, cancel), the reservations book and bill printing all
 * live on page 3.
 *
 * Every ticket operation runs through usePosAction with a sonner toast on
 * success/error; the dialogs in TicketDialogs stay presentational and just
 * report back through their callbacks. KOT / Bill open the shared
 * BillPrintDialog and the print_kot / print_bill action fires once from its
 * onPrinted callback.
 */

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  UtensilsCrossed, Wine, Sparkles, Briefcase, Search, Plus, Minus, Trash2,
  Banknote, Send, Loader2, BookOpen, Users, StickyNote, Clock, ConciergeBell,
  CalendarClock, UserRound, ChefHat, ReceiptText, Scissors, Merge, ArrowRightLeft,
  Gift, XCircle, NotebookPen, Armchair, ListOrdered, ArrowLeft, ArrowRight,
  CircleCheck, Phone, PenLine, Store,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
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
  groupByZone,
  type GuestDetailsValues, type ReservationCreatePayload, type ReservationStatus,
} from './TicketDialogs'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import {
  EmptyState, ErrorState, LoadingState, NoSearchResultsState, OfflineState,
  FieldMessage, RefreshingChip, OfflineChip, ValidationSummary,
} from '@/components/states/ui-states'
import { useOnlineStatus } from '@/hooks/use-network-status'
import { useDraft, useUnsavedDraftsCount } from '@/hooks/use-unsaved-drafts'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

const OUTLET_ICONS: Record<string, React.ElementType> = {
  restaurant: UtensilsCrossed,
  bar: Wine,
  spa: Sparkles,
  business_center: Briefcase,
}

/** Item kitchen status → label + chip classes. */
const ITEM_STATUS: Record<string, { label: string; chip: string }> = {
  pending: { label: 'Pending', chip: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  preparing: { label: 'Preparing', chip: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  ready: { label: 'Ready', chip: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  served: { label: 'Served', chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  voided: { label: 'Voided', chip: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
}

/** Table chip colour by live state. */
function tableStyle(occ: PosOrder | undefined, reserved: boolean, status: string): string {
  if (occ) {
    if (occ.status === 'ready') {
      return 'border-rose-300 bg-rose-50 text-rose-700 hover:border-rose-400 dark:border-rose-700 dark:bg-rose-950 dark:text-rose-300'
    }
    return 'border-amber-300 bg-amber-50 text-amber-700 hover:border-amber-400 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300'
  }
  if (reserved) {
    return 'border-violet-300 bg-violet-50 text-violet-700 hover:border-violet-400 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-300'
  }
  if (status === 'dirty') return 'border-border bg-muted/60 text-muted-foreground hover:bg-muted'
  return 'border-border bg-card text-foreground hover:border-orange-400'
}

/** Left accent for an open-ticket chip. */
function statusEdge(status: string): string {
  if (status === 'ready') return 'border-l-2 border-l-rose-400'
  if (status === 'served') return 'border-l-2 border-l-emerald-400'
  if (status === 'in_progress') return 'border-l-2 border-l-sky-400'
  return 'border-l-2 border-l-amber-300'
}

/**
 * Annotate the outlet's PosTable rows with live occupancy (open orders) and
 * today's bookings; when the outlet has no PosTable rows, derive numbers
 * 1–12 plus any occupied table so the map always renders.
 */
function buildLiveTables(
  allTables: PosTable[],
  outletId: string | undefined,
  occupiedByTable: Map<number, PosOrder>,
  todayBookedByTable: Map<number, PosReservation>,
): PosTable[] {
  const rows = allTables.filter((t) => t.outletId === outletId)
  if (rows.length > 0) {
    return rows
      .map((t) => {
        let status = t.status
        if (occupiedByTable.has(t.number)) status = 'occupied'
        else if (todayBookedByTable.has(t.number)) status = 'reserved'
        else if (status === 'occupied' || status === 'reserved') status = 'available'
        return { ...t, status }
      })
      .sort((a, b) => a.number - b.number)
  }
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

type TerminalStep = 'tables' | 'items' | 'status'

const STEPS: { id: TerminalStep; n: number; label: string; short: string; icon: React.ElementType }[] = [
  { id: 'tables', n: 1, label: 'Tables & Guest', short: 'Tables', icon: Armchair },
  { id: 'items', n: 2, label: 'Menu & Items', short: 'Items', icon: ListOrdered },
  { id: 'status', n: 3, label: 'Order Status', short: 'Status', icon: ReceiptText },
]

export function TerminalView({ serverName }: { serverName?: string }) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const { data, isLoading, isError, error, isFetching, refetch } = useTerminalData(pid)
  const action = usePosAction(pid)
  const queryClient = useQueryClient()
  const online = useOnlineStatus()
  const unsavedDrafts = useUnsavedDraftsCount()

  const outlets = data?.outlets ?? []
  const menuItems = data?.menuItems ?? []
  const openOrders = React.useMemo(() => data?.openOrders ?? [], [data])
  const inHouseGuests = data?.inHouseGuests ?? []
  const allTables = data?.tables ?? []
  const allReservations = data?.reservations ?? []
  const settings = data?.settings

  // ── terminal state ──
  /** 3-page flow: tables+guest → items → order status. */
  const [step, setStep] = React.useState<TerminalStep>('tables')
  const [outletId, setOutletId] = React.useState<string>('')
  const [orderType, setOrderType] = React.useState<'dine_in' | 'room_service' | 'take_away'>('dine_in')
  const [tableNumber, setTableNumber] = React.useState<number | null>(null)
  const [guest, setGuest] = React.useState<InHouseGuest | null>(null)
  const [guestCount, setGuestCount] = React.useState(2)
  const [cart, setCart] = React.useState<CartLine[]>([])
  const [discount, setDiscount] = React.useState(0)
  const [activeOrderId, setActiveOrderId] = React.useState<string | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)
  // snapshot of the order being settled — survives resetTicket() so the
  // PaymentSheet can show its success receipt after the terminal resets
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  const [menuMgrOpen, setMenuMgrOpen] = React.useState(false)
  // pre-order guest details captured on page 1 (dine-in / take-away)
  const [preGuestDetails, setPreGuestDetails] = React.useState<GuestDetailsValues | null>(null)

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

  const outlet: PosOutlet | undefined = outlets.find((o) => o.id === outletId) ?? outlets[0]
  const outletMenu = menuItems.filter((m) => m.outletId === outlet?.id)
  const categories = React.useMemo(
    () => Array.from(new Set(outletMenu.map((m) => m.category))).sort(),
    [outletMenu],
  )
  const [category, setCategory] = React.useState<string>('')
  const [search, setSearch] = React.useState('')
  const activeCategory = category || categories[0] || ''
  const visibleMenu = outletMenu.filter(
    (m) =>
      (m.category === activeCategory || !activeCategory) &&
      m.name.toLowerCase().includes(search.toLowerCase()),
  )

  // ── unsaved-work protection (refresh / crash / offline safety) ──
  // The in-progress ticket (cart + context) is mirrored to localStorage and
  // restored on the next mount — the backbone of the No-Internet state.
  // Guest is reduced to its reservation id so the memo stays stable across
  // the 15s background polls (which recreate object identities).
  const draftValue = React.useMemo(
    () => ({
      outletId, orderType, tableNumber,
      guestReservationId: guest?.reservationId ?? null,
      cart, discount, preGuestDetails, activeOrderId, step,
    }),
    [outletId, orderType, tableNumber, guest, cart, discount, preGuestDetails, activeOrderId, step],
  )
  const ticketDraft = useDraft(
    `pos:terminal:${pid ?? 'default'}`,
    draftValue,
    { enabled: cart.length > 0 || activeOrderId != null },
  )
  const restoredRef = React.useRef(false)
  React.useEffect(() => {
    if (restoredRef.current || !pid) return
    restoredRef.current = true
    const snap = ticketDraft.restore()
    if (!snap) return
    const d = snap.data as {
      outletId?: string
      orderType?: 'dine_in' | 'room_service' | 'take_away'
      tableNumber?: number | null
      cart?: CartLine[]
      discount?: number
      preGuestDetails?: GuestDetailsValues | null
      activeOrderId?: string | null
    }
    if (!d || (d.cart?.length ?? 0) === 0) return
    if (d.outletId) setOutletId(d.outletId)
    if (d.orderType) setOrderType(d.orderType)
    if (d.cart) setCart(d.cart)
    if (typeof d.discount === 'number') setDiscount(d.discount)
    if (d.tableNumber != null) setTableNumber(d.tableNumber)
    if (d.preGuestDetails) setPreGuestDetails(d.preGuestDetails)
    if (d.activeOrderId) {
      // grace window so the reset effect below doesn't clear the ticket
      // before the terminal data (re)loads with the open order
      resetGuardRef.current = Date.now() + 8000
      setActiveOrderId(d.activeOrderId)
      setStep('status')
    } else {
      setStep('items')
    }
    toast.info('Draft restored — your unsaved order was protected locally', {
      description: `Saved at ${new Date(snap.at).toLocaleTimeString()}`,
    })
  }, [pid, ticketDraft])

  // ── form validation (guest panel, page 1) ──
  const [touched, setTouched] = React.useState<Record<string, boolean>>({})
  const phoneValue = preGuestDetails?.guestPhone ?? ''
  const phoneInvalid =
    !!touched.phone && phoneValue.length > 0 && !/^[\d+][\d\s-]{6,17}$/.test(phoneValue)
  const nameValue = preGuestDetails?.guestName ?? ''
  const nameInvalid = !!touched.name && nameValue.trim().length > 60
  const guestIssues = [
    ...(phoneInvalid ? [{ fieldId: 'pg-phone', message: 'Phone must be 7–15 digits (spaces and dashes allowed)' }] : []),
    ...(nameInvalid ? [{ fieldId: 'pg-name', message: 'Guest name must be 60 characters or fewer' }] : []),
  ]

  const activeOrder = activeOrderId ? openOrders.find((o) => o.id === activeOrderId) ?? null : null
  // Guard the reset effect below: right after sendOrder() the React Query
  // cache is still stale (the created order isn't in `openOrders` yet), so
  // without this grace window the effect would immediately clear the ticket.
  const resetGuardRef = React.useRef(0)

  // ── live outlet context ──
  const outletOrders = openOrders.filter((o) => o.outletId === outlet?.id)
  const occupiedByTable = new Map<number, PosOrder>()
  const roomServiceByReservation = new Map<string, PosOrder>()
  for (const o of outletOrders) {
    if (o.orderType === 'dine_in' && o.tableNumber != null) occupiedByTable.set(o.tableNumber, o)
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

  /**
   * Live table map for the outlet — PosTable rows annotated with live
   * occupancy from open orders and today's bookings. Falls back to numbers
   * 1–12 plus any occupied table when the outlet has no PosTable rows.
   * (Plain render computation — cheap, and stable for the React Compiler.)
   */
  const liveTables = buildLiveTables(allTables, outlet?.id, occupiedByTable, todayBookedByTable)

  const tableZones = groupByZone(liveTables)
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
      setDiscount(0)
      setTableNumber(null)
      setGuest(null)
      setPreGuestDetails(null)
      ticketDraft.markSaved()
    }
  }, [openOrders, activeOrderId])

  const serverItems = activeOrder?.items.filter((i) => i.status !== 'voided') ?? []
  const serverSubtotal = serverItems.reduce((s, i) => s + i.totalPrice, 0)
  const totals = cartTotals(cart, discount, settings)
  // activeOrder.totalAmount is the authoritative grand total (net + VAT after discount)
  const grandTotal = (activeOrder?.totalAmount ?? 0) + totals.total
  const busy = action.isPending
  // discount validation — can't exceed the (subtotal) it applies to
  const orderSubtotal = round2(serverSubtotal + totals.subtotal)
  const discountInvalid = discount < 0 || discount > orderSubtotal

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
    setDiscount(0)
    setPreGuestDetails(null)
    if (order.tableNumber != null) setTableNumber(order.tableNumber)
    if (order.orderType === 'room_service' && order.reservationId) {
      const g = inHouseGuests.find((x) => x.reservationId === order.reservationId)
      if (g) setGuest(g)
    }
    setStep('status')
  }

  /** Page 1 table click — occupied tables open their ticket (→ page 3);
   *  available tables start a new ticket and focus the guest panel. */
  function selectTable(n: number) {
    const existing = occupiedByTable.get(n)
    if (existing) {
      loadTicket(existing)
      toast.info(`Table ${n} — opened existing ticket`)
      return
    }
    setTableNumber(n)
    setActiveOrderId(null)
    setCart([])
    setDiscount(0)
    setGuest(null)
    setPreGuestDetails({ guestName: '', guestPhone: '', guestCount, notes: '' })
    toast.info(`Table ${n} — enter guest details`)
  }

  function selectGuestForRoomService(g: InHouseGuest) {
    const existing = roomServiceByReservation.get(g.reservationId)
    setGuest(g)
    if (existing) {
      loadTicket(existing)
      toast.info(`Room ${g.roomNumber} — opened existing ticket`)
    } else {
      setActiveOrderId(null)
      setCart([])
      setPreGuestDetails(null)
      toast.info(`Room ${g.roomNumber} — new ticket for ${g.guestName}`)
    }
  }

  /** Page 1 guest-panel editor — writes straight into pre-order details. */
  function updatePreGuest(patch: Partial<GuestDetailsValues>) {
    setPreGuestDetails((d) => {
      const base: GuestDetailsValues = d ?? { guestName: '', guestPhone: '', guestCount, notes: '' }
      const next = { ...base, ...patch }
      if (patch.guestCount !== undefined) setGuestCount(patch.guestCount)
      return next
    })
  }

  /** Can we leave page 1 for the menu? (blocked by invalid guest input) */
  const canProceedToItems =
    guestIssues.length === 0 &&
    (orderType === 'dine_in'
      ? tableNumber != null || activeOrder != null
      : orderType === 'room_service'
        ? guest != null || activeOrder != null
        : true)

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
    setCart([]); setDiscount(0); setActiveOrderId(null)
    setTableNumber(null); setGuest(null); setGuestCount(2)
    setPreGuestDetails(null)
    ticketDraft.markSaved()
  }

  const ticketReady =
    cart.length > 0 &&
    outlet &&
    (orderType === 'dine_in'
      ? tableNumber != null || activeOrder
      : orderType === 'room_service'
        ? guest != null || activeOrder
        : true)

  function sendOrder() {
    if (!ticketReady) return
    if (discountInvalid) {
      toast.error(`Discount can't exceed the subtotal (${fmt(orderSubtotal)})`)
      return
    }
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
        setDiscount(0)
        setPreGuestDetails(null)
        ticketDraft.markSaved() // order committed — clear the protected draft
        toast.success(activeOrder ? 'Items added to ticket' : 'Order sent — ticket opened')
        setStep('status')
      },
      onError: (e: Error) => toast.error(e.message || 'Could not send order'),
    })
  }

  function changeItemQty(itemId: string, qty: number) {
    action.mutate(
      { action: 'update_item_qty', itemId, quantity: qty },
      { onError: (e: Error) => toast.error(e.message || 'Could not update item') },
    )
  }

  /** Advance one item's kitchen status (pending → preparing → ready → served). */
  function advanceItemStatus(item: PosOrderItem) {
    const flow: Record<string, string> = { pending: 'preparing', preparing: 'ready', ready: 'served' }
    const next = flow[item.status]
    if (!next) return
    action.mutate(
      { action: 'set_item_status', itemId: item.id, status: next },
      { onError: (e: Error) => toast.error(e.message || 'Could not update item status') },
    )
  }

  function applyDiscount() {
    if (!activeOrder) return
    action.mutate(
      { action: 'apply_discount', orderId: activeOrder.id, discountAmount: discount },
      {
        onSuccess: () => { toast.success('Discount applied'); setDiscount(0) },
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

  function handleSplit(itemIds: string[], guestName?: string) {
    if (!activeOrder) return
    action.mutate(
      { action: 'split_order', orderId: activeOrder.id, itemIds, guestName: guestName || undefined },
      {
        onSuccess: () => {
          toast.success('Bill split — new ticket created')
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
        onSuccess: () => { toast.success('Ticket cancelled'); setCancelOrderDlg(false); resetTicket(); setStep('tables') },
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
            setDiscount(0)
            setPreGuestDetails(null)
            if (seated.tableNumber != null) setTableNumber(seated.tableNumber)
            setStep('status')
          }
        },
        onError: (e: Error) => toast.error(e.message || 'Could not seat reservation'),
      },
    )
  }

  // ── render ──
  // Loading state — only when there is truly nothing to paint (first ever
  // visit). With a local snapshot the terminal renders instantly while the
  // fresh data arrives in the background (stale-while-revalidate), so the
  // “Loading terminal…” flash after a refresh is gone.
  if (!data && isLoading) {
    return (
      <LoadingState
        size="page"
        variant="skeleton"
        skeleton="terminal"
        label="Loading terminal…"
        hint="outlets · menu · tables · open tickets"
        className="p-2"
      />
    )
  }
  // Error / offline states — when nothing could be loaded at all
  if (!data && isError) {
    if (!online) {
      return <OfflineState size="page" unsavedCount={unsavedDrafts} onRetry={() => refetch()} />
    }
    return (
      <ErrorState
        size="page"
        title="Couldn't load the terminal"
        message={(error instanceof Error ? error.message : undefined) ??
          'The outlets, menu and open tickets could not be fetched. Retrying is safe — nothing is lost.'}
        onRetry={() => refetch()}
        code="POS · TERMINAL"
        secondary={{ label: 'Reload page', onClick: () => window.location.reload() }}
      />
    )
  }
  // Empty state — no outlets configured yet: guide straight to Settings
  if (data && outlets.length === 0) {
    return (
      <EmptyState
        size="page"
        icon={Store}
        title="No outlets yet"
        description="Create your first revenue center — restaurant, bar, café, spa or gift shop — to start taking orders. Outlets power the terminal, kitchen and reports."
        primary={{ label: 'Open POS Settings', onClick: () => navigateTo('pos', 'settings') }}
        secondary={{ label: 'Go to Dashboard', onClick: () => navigateTo('dashboard') }}
      />
    )
  }

  const kitchenLoad = openOrders.filter((o) => o.status === 'in_progress' || o.status === 'ready').length
  const openTotal = round2(openOrders.reduce((s, o) => s + o.totalAmount, 0))
  const outletOpenTotal = round2(outletOrders.reduce((s, o) => s + o.totalAmount, 0))
  const activeTable = activeOrder?.tableNumber ?? tableNumber
  const activeGuestName = activeOrder?.guestName ?? (orderType === 'room_service' ? guest?.guestName : preGuestDetails?.guestName ?? '') ?? ''

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── top bar: outlets + stats + order type + reservations + menu mgr ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {outlets.map((o) => {
            const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
            const active = outlet?.id === o.id
            return (
              <button
                key={o.id}
                onClick={() => { setOutletId(o.id); setCategory(''); resetTicket(); setStep('tables') }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all',
                  active
                    ? 'border-orange-400 bg-orange-500 text-white shadow-sm'
                    : 'border-border bg-card text-muted-foreground hover:border-orange-300 hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" />
                {o.name}
              </button>
            )
          })}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {/* live connection + background-sync states */}
          {!online && <OfflineChip unsavedCount={unsavedDrafts} />}
          {online && isFetching && <RefreshingChip label="Syncing…" />}
          {/* live stats strip */}
          <div className="hidden items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground md:flex">
            <NotebookPen className="size-3.5 text-orange-500" />
            <span className="font-semibold text-foreground">{openOrders.length}</span> open
            <span className="text-border">·</span>
            <span className="font-semibold text-foreground">{fmt(openTotal)}</span>
            <span className="text-border">·</span>
            <Clock className="size-3.5 text-sky-500" />
            <span className="font-semibold text-foreground">{kitchenLoad}</span> in kitchen
            <span className="text-border">·</span>
            <ConciergeBell className="size-3.5 text-violet-500" />
            <span className="font-semibold text-foreground">{inHouseGuests.length}</span> in-house
          </div>
          <div className="inline-flex overflow-hidden rounded-lg border border-border">
            {(['dine_in', 'room_service', 'take_away'] as const).map((t) => (
              <button
                key={t}
                onClick={() => { setOrderType(t); resetTicket(); setStep('tables') }}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium transition-colors',
                  orderType === t ? 'bg-foreground text-background' : 'bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {ORDER_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setResvDlg(true)}>
            <CalendarClock className="size-3.5" />
            Reservations
            {todayBookedCount > 0 && (
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-violet-500 px-1 py-px text-[9px] font-bold leading-none text-white">
                {todayBookedCount}
              </span>
            )}
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMenuMgrOpen(true)}>
            <BookOpen className="size-3.5" /> Menu
          </Button>
        </div>
      </div>

      {/* ── 3-page stepper ── */}
      <nav aria-label="Terminal pages" className="grid shrink-0 grid-cols-3 gap-1.5 rounded-2xl border border-border bg-card p-1.5 shadow-sm">
        {STEPS.map((s) => {
          const active = step === s.id
          const done =
            (s.id === 'tables' && (canProceedToItems || activeOrder)) ||
            (s.id === 'items' && (activeOrder != null || serverItems.length > 0))
          return (
            <button
              key={s.id}
              onClick={() => setStep(s.id)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center justify-center gap-2 rounded-xl px-2 py-2 text-xs font-semibold transition-all',
                active
                  ? 'bg-orange-500 text-white shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <span className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold',
                active ? 'bg-white/25 text-white' : done ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-muted text-muted-foreground',
              )}>
                {done && !active ? <CircleCheck className="size-3.5" /> : s.n}
              </span>
              <s.icon className="size-4 shrink-0" />
              <span className="hidden truncate sm:inline">{s.label}</span>
              <span className="sm:hidden">{s.short}</span>
            </button>
          )
        })}
      </nav>

      {/* ════════════════════════════════════════════════════════════════
          PAGE 1 · TABLES & GUEST — pick the target (table / guest / walk-in)
          and capture guest details.
         ════════════════════════════════════════════════════════════════ */}
      {step === 'tables' && (
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_340px]">
          {/* table map / guest picker */}
          {orderType === 'dine_in' && (
            <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Table map">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Armchair className="size-3.5 text-orange-500" /> Tables · {outlet?.name ?? 'Outlet'}
                </h3>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <span className="size-2 rounded-sm border border-amber-300 bg-amber-100 dark:border-amber-700 dark:bg-amber-900" /> occupied
                  </span>
                  <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <CalendarClock className="size-3 text-violet-500" /> reserved
                  </span>
                  <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <span className="size-2 rounded-sm border border-border bg-muted" /> dirty
                  </span>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <div className="flex flex-wrap gap-x-6 gap-y-3">
                  {tableZones.map(({ zone, tables: zoneTables }) => (
                    <div key={zone} className="min-w-40">
                      <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-widest text-muted-foreground/70">{zone}</p>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5">
                        {zoneTables.map((t) => {
                          const occ = occupiedByTable.get(t.number)
                          const reserved = !occ && (todayBookedByTable.has(t.number) || t.status === 'reserved')
                          const selected = activeTable === t.number && (activeOrder != null || tableNumber != null)
                          return (
                            <button
                              key={t.id}
                              onClick={() => selectTable(t.number)}
                              aria-label={`Table ${t.number}, ${t.seats} seats, ${occ ? 'occupied' : reserved ? 'reserved' : t.status}`}
                              className={cn(
                                'flex h-[4.75rem] flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold transition-all',
                                tableStyle(occ, reserved, t.status),
                                selected && 'ring-2 ring-orange-400 ring-offset-1 dark:ring-offset-card',
                              )}
                            >
                              <span className="flex items-center gap-1 text-sm leading-none">
                                T{t.number}
                                {todayBookedByTable.has(t.number) && (
                                  <CalendarClock className="size-3" aria-label="Reserved today" />
                                )}
                              </span>
                              <span className="flex items-center gap-0.5 text-[9px] font-normal leading-none opacity-60">
                                <Users className="size-2.5" />{t.seats}
                              </span>
                              {occ ? (
                                <span className="text-[8px] font-medium leading-none opacity-80">
                                  {fmt(occ.totalAmount).replace('Rs ', '')} · {elapsedMinutes(occ.createdAt)}m
                                </span>
                              ) : reserved ? (
                                <span className="text-[8px] font-normal leading-none opacity-70">
                                  {fmtTime(todayBookedByTable.get(t.number)?.reservedAt)}
                                </span>
                              ) : t.status === 'dirty' ? (
                                <span className="text-[8px] font-normal leading-none opacity-60">dirty</span>
                              ) : (
                                <span className="text-[8px] font-normal leading-none opacity-40">free</span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {orderType === 'room_service' && (
            <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="In-house guests">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <ConciergeBell className="size-3.5 text-violet-500" /> In-house guests · charge posts to folio
                </h3>
                <span className="text-[10px] text-muted-foreground">{inHouseGuests.length} rooms</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {inHouseGuests.length === 0 && (
                  <EmptyState
                    size="inline"
                    icon={ConciergeBell}
                    title="No in-house guests"
                    description="Check a guest in at Front Desk to open room-service tickets that charge straight to their folio."
                  />
                )}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2">
                  {inHouseGuests.map((g) => (
                    <button
                      key={g.reservationId}
                      onClick={() => selectGuestForRoomService(g)}
                      className={cn(
                        'rounded-xl border p-2.5 text-left transition-colors hover:border-orange-300',
                        guest?.reservationId === g.reservationId
                          ? 'border-orange-400 bg-card ring-1 ring-orange-300'
                          : 'border-border bg-card',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">Room {g.roomNumber}</span>
                        {roomServiceByReservation.has(g.reservationId) && (
                          <Badge className="bg-amber-100 text-[9px] text-amber-700 dark:bg-amber-950 dark:text-amber-300">open</Badge>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">{g.guestName}</p>
                      <p className="text-[10px] text-muted-foreground">Folio: {fmt(g.folioBalance)}</p>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {orderType === 'take_away' && (
            <section className="flex min-h-0 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card p-8 text-center" aria-label="Take-away">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-orange-100 dark:bg-orange-950">
                <UtensilsCrossed className="size-7 text-orange-600 dark:text-orange-400" />
              </div>
              <div>
                <h3 className="text-sm font-semibold">Take-away &amp; counter sales</h3>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                  Capture the caller or walk-in name on the right, then continue to the menu.
                  Payment is taken at pickup — cash, card, wallet or credit.
                </p>
              </div>
            </section>
          )}

          {/* guest input panel */}
          <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Guest details">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <UserRound className="size-3.5 text-orange-500" />
                {orderType === 'room_service' ? 'Room service' : 'Guest details'}
              </h3>
              {activeOrder && <Badge variant="outline" className="text-[9px]">ticket open</Badge>}
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {/* target summary */}
              <div className={cn(
                'flex items-center gap-2.5 rounded-xl border px-3 py-2.5',
                activeTable != null || guest || orderType === 'take_away'
                  ? 'border-orange-200 bg-orange-50/70 dark:border-orange-900 dark:bg-orange-950/40'
                  : 'border-dashed border-border',
              )}>
                {orderType === 'dine_in' ? (
                  activeTable != null ? (
                    <>
                      <Armchair className="size-8 shrink-0 rounded-lg bg-orange-500 p-1.5 text-white" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold">Table {activeTable}</p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {activeOrder ? `Open ticket · ${ORDER_TYPE_LABEL[activeOrder.orderType]}` : 'New ticket'}
                        </p>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">← Tap a free table to start, or an occupied table to reopen its ticket</p>
                  )
                ) : orderType === 'room_service' ? (
                  guest ? (
                    <>
                      <ConciergeBell className="size-8 shrink-0 rounded-lg bg-violet-500 p-1.5 text-white" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold">Room {guest.roomNumber}</p>
                        <p className="truncate text-[10px] text-muted-foreground">{guest.guestName} · folio posts on settle</p>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">← Pick an in-house guest to open a room-service ticket</p>
                  )
                ) : (
                  <>
                    <UtensilsCrossed className="size-8 shrink-0 rounded-lg bg-foreground p-1.5 text-background" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold">Take-away</p>
                      <p className="text-[10px] text-muted-foreground">Counter sale — name optional</p>
                    </div>
                  </>
                )}
              </div>

              {/* guest fields — dine_in & take_away */}
              {orderType !== 'room_service' && (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground" htmlFor="pg-name">Guest / caller name</Label>
                    <Input
                      id="pg-name"
                      value={preGuestDetails?.guestName ?? ''}
                      onChange={(e) => updatePreGuest({ guestName: e.target.value })}
                      onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                      placeholder={orderType === 'dine_in' ? 'e.g. Sharma party, walk-in…' : 'e.g. Ramesh (pickup)…'}
                      className={cn('h-9 text-xs', nameInvalid && 'border-red-400 focus-visible:ring-red-300')}
                      aria-invalid={nameInvalid || undefined}
                      disabled={!!activeOrder}
                    />
                    <FieldMessage
                      error={nameInvalid ? 'Guest name must be 60 characters or fewer' : undefined}
                      hint="Optional — helps the kitchen and cashier identify the ticket"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground" htmlFor="pg-phone">Phone (optional)</Label>
                    <div className="relative">
                      <Phone className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="pg-phone"
                        value={preGuestDetails?.guestPhone ?? ''}
                        onChange={(e) => updatePreGuest({ guestPhone: e.target.value })}
                        onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
                        placeholder="98XXXXXXXX"
                        className={cn('h-9 pl-8 text-xs', phoneInvalid && 'border-red-400 focus-visible:ring-red-300')}
                        aria-invalid={phoneInvalid || undefined}
                        inputMode="tel"
                        disabled={!!activeOrder}
                      />
                    </div>
                    <FieldMessage
                      error={phoneInvalid ? 'Enter a valid phone number — 7–15 digits' : undefined}
                      valid={!phoneInvalid && phoneValue.length > 6 ? 'Phone looks good' : undefined}
                    />
                  </div>
                  {orderType === 'dine_in' && (
                    <div className="space-y-1.5">
                      <Label className="text-[11px] text-muted-foreground">Guests at table</Label>
                      <div className="flex items-center gap-1.5">
                        <Button variant="outline" size="icon" className="size-8" onClick={() => updatePreGuest({ guestCount: Math.max(1, (preGuestDetails?.guestCount ?? guestCount) - 1) })} aria-label="Fewer guests" disabled={!!activeOrder}>
                          <Minus className="size-3.5" />
                        </Button>
                        <span className="flex h-8 w-14 items-center justify-center gap-1 rounded-lg border border-border text-xs font-semibold">
                          <Users className="size-3.5 text-muted-foreground" />{preGuestDetails?.guestCount ?? guestCount}
                        </span>
                        <Button variant="outline" size="icon" className="size-8" onClick={() => updatePreGuest({ guestCount: Math.min(20, (preGuestDetails?.guestCount ?? guestCount) + 1) })} aria-label="More guests" disabled={!!activeOrder}>
                          <Plus className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-muted-foreground" htmlFor="pg-notes">Ticket note (optional)</Label>
                    <div className="relative">
                      <StickyNote className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                      <Input
                        id="pg-notes"
                        value={preGuestDetails?.notes ?? ''}
                        onChange={(e) => updatePreGuest({ notes: e.target.value })}
                        placeholder="e.g. birthday, window seat…"
                        className="h-9 pl-8 text-xs"
                        disabled={!!activeOrder}
                      />
                    </div>
                  </div>
                </>
              )}

              {/* today's reservations quick list (dine-in) */}
              {orderType === 'dine_in' && outletReservations.some((r) => new Date(r.reservedAt).getTime() >= startOfTodayMs && r.status === 'booked') && (
                <div className="rounded-xl border border-border p-2.5">
                  <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <CalendarClock className="size-3 text-violet-500" /> Today&apos;s reservations
                  </p>
                  <div className="space-y-1">
                    {outletReservations
                      .filter((r) => new Date(r.reservedAt).getTime() >= startOfTodayMs && r.status === 'booked')
                      .slice(0, 5)
                      .map((r) => (
                        <div key={r.id} className="flex items-center gap-2 rounded-lg bg-muted/50 px-2 py-1.5">
                          <Clock className="size-3 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{r.guestName}</span>
                          <span className="text-[10px] text-muted-foreground">{r.guestCount} pax{r.tableNumber != null ? ` · T${r.tableNumber}` : ''}</span>
                          <Button
                            size="sm" variant="outline"
                            className="h-6 px-2 text-[10px]"
                            disabled={busy}
                            onClick={() => handleSeatReservation(r.id, r.tableNumber ?? undefined)}
                          >
                            Seat
                          </Button>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* room-service hint */}
              {orderType === 'room_service' && (
                <p className="rounded-xl border border-dashed border-border p-3 text-[11px] leading-relaxed text-muted-foreground">
                  Room-service tickets charge to the guest folio on settlement —
                  the charge appears on their folio and in the Accounting module instantly.
                </p>
              )}
            </div>

            {/* continue CTA */}
            <div className="space-y-1.5 border-t border-border p-3">
              {guestIssues.length > 0 && (
                <ValidationSummary issues={guestIssues} title="Fix the highlighted fields to continue" />
              )}
              <Button
                className="w-full gap-1.5 bg-orange-500 text-white hover:bg-orange-600"
                disabled={!canProceedToItems}
                onClick={() => setStep('items')}
              >
                Continue to items <ArrowRight className="size-4" />
              </Button>
              {!canProceedToItems && guestIssues.length === 0 && (
                <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
                  {orderType === 'dine_in' ? 'Select a table first' : orderType === 'room_service' ? 'Select a guest first' : 'Ready'}
                </p>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════
          PAGE 2 · MENU & ITEMS — build the order.
         ════════════════════════════════════════════════════════════════ */}
      {step === 'items' && (
        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_340px]">
          {/* menu panel */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Menu">
            <div className="border-b border-border p-3 pb-2">
              {/* ticket target strip */}
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-orange-200 bg-orange-50/70 px-2.5 py-1.5 dark:border-orange-900 dark:bg-orange-950/40">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold">
                  {orderType === 'dine_in' ? (
                    <><Armchair className="size-3.5 shrink-0 text-orange-600 dark:text-orange-400" />{activeTable != null ? `Table ${activeTable}` : 'No table'}</>
                  ) : orderType === 'room_service' ? (
                    <><ConciergeBell className="size-3.5 shrink-0 text-violet-500" />{guest ? `Room ${guest.roomNumber} · ${guest.guestName}` : 'No guest'}</>
                  ) : (
                    <><UtensilsCrossed className="size-3.5 shrink-0" />Take-away{activeGuestName ? ` · ${activeGuestName}` : ''}</>
                  )}
                </span>
                {(activeGuestName && orderType !== 'room_service') && (
                  <span className="truncate text-[11px] text-muted-foreground">· {activeGuestName}</span>
                )}
                <button
                  onClick={() => setStep('tables')}
                  className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-orange-700 hover:underline dark:text-orange-400"
                >
                  <PenLine className="size-3" /> Change
                </button>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search items…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {categories.map((c) => (
                  <button
                    key={c}
                    onClick={() => setCategory(c)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      activeCategory === c
                        ? 'border-orange-400 bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                {visibleMenu.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => addToCart(m)}
                    disabled={!m.available}
                    className={cn(
                      'group flex h-20 flex-col justify-between rounded-xl border border-border bg-card p-2.5 text-left transition-all',
                      m.available
                        ? 'hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-sm active:translate-y-0'
                        : 'cursor-not-allowed opacity-40',
                    )}
                  >
                    <span className="line-clamp-2 text-xs font-medium leading-tight">{m.name}</span>
                    <span className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-orange-600 dark:text-orange-400">{fmt(m.price)}</span>
                      <Plus className="size-3.5 rounded-full bg-orange-100 p-0.5 text-orange-700 opacity-0 transition-opacity group-hover:opacity-100 dark:bg-orange-900 dark:text-orange-300" />
                    </span>
                  </button>
                ))}
                {visibleMenu.length === 0 && (
                  <div className="col-span-full">
                    {search.trim() ? (
                      <NoSearchResultsState
                        size="inline"
                        query={search}
                        onClear={() => setSearch('')}
                        suggestions={[
                          'Check the spelling',
                          'Clear the search to browse the full category',
                          ...(categories.length > 1 ? ['Switch category — the search only covers the selected one'] : []),
                        ]}
                      />
                    ) : outletMenu.length === 0 ? (
                      <EmptyState
                        size="inline"
                        icon={BookOpen}
                        title="No menu items yet"
                        description="Add the first item to this outlet's menu to start taking orders."
                        primary={{ label: 'Open Menu manager', onClick: () => setMenuMgrOpen(true) }}
                      />
                    ) : (
                      <EmptyState
                        size="inline"
                        title={`Nothing in “${activeCategory}”`}
                        description="This category is empty — add items via the Menu manager."
                        primary={{ label: 'Open Menu manager', onClick: () => setMenuMgrOpen(true) }}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* order panel */}
          <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Current order">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <ListOrdered className="size-3.5 text-orange-500" /> Current order
              </h3>
              {activeOrder && <Badge variant="outline" className="text-[9px] capitalize">{activeOrder.status.replace('_', ' ')}</Badge>}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {/* existing server-side items (compact) */}
              {serverItems.map((i) => (
                <div key={i.id} className="flex items-center gap-2 border-b border-dashed py-1.5">
                  <span className={cn('shrink-0 rounded px-1 py-px text-[8px] font-semibold', (ITEM_STATUS[i.status] ?? ITEM_STATUS.pending).chip)}>
                    {(ITEM_STATUS[i.status] ?? ITEM_STATUS.pending).label}
                  </span>
                  <p className="min-w-0 flex-1 truncate text-xs font-medium">
                    {i.name ?? 'Item'} <span className="text-muted-foreground">×{i.quantity}</span>
                  </p>
                  <span className="text-[11px] font-semibold">{fmt(i.totalPrice)}</span>
                </div>
              ))}

              {/* local cart lines */}
              {cart.map((l) => (
                <div key={l.menuItemId} className="flex items-center gap-2 border-b border-dashed py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{l.name}</p>
                    <p className="text-[10px] text-muted-foreground">{fmt(l.price)} each</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => bumpCart(l.menuItemId, -1)} className="rounded-md border border-border p-0.5 hover:bg-muted" aria-label={`Reduce ${l.name}`}>
                      <Minus className="size-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-semibold">{l.quantity}</span>
                    <button onClick={() => bumpCart(l.menuItemId, 1)} className="rounded-md border border-border p-0.5 hover:bg-muted" aria-label={`Add ${l.name}`}>
                      <Plus className="size-3" />
                    </button>
                  </div>
                  <span className="w-16 text-right text-xs font-semibold">{fmt(l.price * l.quantity)}</span>
                </div>
              ))}

              {serverItems.length === 0 && cart.length === 0 && (
                <EmptyState
                  size="inline"
                  icon={NotebookPen}
                  title="Order is empty"
                  description="Tap menu items to build the order — your cart is protected locally, even offline."
                />
              )}

              {/* add a note to next cart line */}
              {cart.length > 0 && (
                <div className="pt-2">
                  <div className="flex items-center gap-1.5">
                    <StickyNote className="size-3 shrink-0 text-muted-foreground" />
                    <Input
                      placeholder="Note for last item (e.g. less spicy)…"
                      className="h-7 text-[11px]"
                      onChange={(e) =>
                        setCart((c) => {
                          const copy = [...c]
                          const last = copy[copy.length - 1]
                          if (last) copy[copy.length - 1] = { ...last, notes: e.target.value }
                          return copy
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            {/* totals + send */}
            <div className="space-y-2 border-t border-border p-3">
              {(serverItems.length > 0 || cart.length > 0) && (
                <div className="space-y-1 text-xs">
                  <Row label="Subtotal" value={fmt(serverSubtotal + totals.subtotal)} />
                  {activeOrder && activeOrder.discountAmount > 0 && (
                    <Row label="Ticket discount" value={`− ${fmt(activeOrder.discountAmount)}`} muted />
                  )}
                  {totals.discount > 0 && <Row label="New discount" value={`− ${fmt(totals.discount)}`} muted />}
                  {settings?.enableServiceCharge && (
                    <Row
                      label={`Service charge (${settings.serviceChargeRate}%)`}
                      value={fmt((activeOrder?.serviceCharge ?? 0) + totals.serviceCharge)}
                      muted
                    />
                  )}
                  <Row label="VAT (13%)" value={fmt((activeOrder?.taxAmount ?? 0) + totals.tax)} muted />
                  <Separator />
                  <div className="flex items-center justify-between text-sm font-bold">
                    <span>Total</span>
                    <span className="text-orange-600 dark:text-orange-400">{fmt(grandTotal)}</span>
                  </div>
                </div>
              )}

              {!activeOrder && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      value={discount || ''}
                      placeholder="Discount"
                      onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                      aria-invalid={discountInvalid || undefined}
                      className={cn('h-8 text-xs', discountInvalid && 'border-red-400 focus-visible:ring-red-300')}
                    />
                  </div>
                  <FieldMessage
                    error={discountInvalid ? `Can't exceed the subtotal (${fmt(orderSubtotal)})` : undefined}
                    hint={discount > 0 && !discountInvalid ? `New discount ${fmt(discount)} applies before VAT` : 'Optional — amount off before VAT'}
                  />
                </div>
              )}

              <div className="flex gap-1.5">
                <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1 text-xs" onClick={() => setStep('tables')}>
                  <ArrowLeft className="size-3.5" /> Tables
                </Button>
                <Button
                  className="h-9 flex-1 gap-1.5 bg-orange-500 text-white hover:bg-orange-600"
                  disabled={busy || !ticketReady}
                  onClick={sendOrder}
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  {activeOrder ? 'Add items' : 'Send order'}
                </Button>
              </div>
              {activeOrder && serverItems.length > 0 && (
                <Button
                  variant="outline" size="sm"
                  className="h-8 w-full gap-1 text-[11px]"
                  onClick={() => setStep('status')}
                >
                  View order status <ArrowRight className="size-3" />
                </Button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════
          PAGE 3 · ORDER STATUS — the big ticket workspace.
         ════════════════════════════════════════════════════════════════ */}
      {step === 'status' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* open tickets rail */}
          <section className="shrink-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Open tickets">
            <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Open tickets · {outlet?.name ?? 'Outlet'}
              </h3>
              <span className="text-[11px] text-muted-foreground">
                {outletOrders.length} ticket{outletOrders.length === 1 ? '' : 's'} · {fmt(outletOpenTotal)}
              </span>
            </div>
            {outletOrders.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <EmptyState
                  size="inline"
                  icon={NotebookPen}
                  title="No open tickets"
                  description="Everything is settled — start the next one below."
                  className="flex-1"
                />
                <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => { resetTicket(); setStep('tables') }}>
                  <Plus className="size-3" /> New ticket
                </Button>
              </div>
            ) : (
              <div className="flex gap-2 overflow-x-auto p-2">
                {outletOrders.map((o) => {
                  const active = o.id === activeOrderId
                  return (
                    <div
                      key={o.id}
                      className={cn(
                        'flex w-52 shrink-0 overflow-hidden rounded-xl border transition-colors',
                        active ? 'border-orange-400 ring-1 ring-orange-300' : 'border-border hover:border-orange-300',
                        statusEdge(o.status),
                      )}
                    >
                      <button
                        className="min-w-0 flex-1 p-2 text-left"
                        onClick={() => {
                          loadTicket(o)
                          toast.info(o.tableNumber != null ? `Table ${o.tableNumber} — ticket loaded` : `${ORDER_TYPE_LABEL[o.orderType] ?? 'Ticket'} loaded`)
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-xs font-semibold">
                            {o.tableNumber != null ? `Table ${o.tableNumber}` : (ORDER_TYPE_LABEL[o.orderType] ?? o.orderType)}
                          </span>
                          <span className="flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground">
                            <Clock className="size-2.5" />{elapsedMinutes(o.createdAt)}m
                          </span>
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">{o.guestName ?? 'Walk-in'}</p>
                        {o.guestPhone && <p className="truncate text-[10px] text-muted-foreground">{o.guestPhone}</p>}
                        <div className="mt-1 flex items-center justify-between gap-1">
                          <span className="text-xs font-bold">{fmt(o.totalAmount)}</span>
                          <span className="flex items-center gap-0.5">
                            {o.billNo && (
                              <Badge variant="outline" className="px-1 text-[8px]">
                                {o.billNo}{o.resettleCount ? ` ×${o.resettleCount}` : ''}
                              </Badge>
                            )}
                            {o.isComplimentary && (
                              <Badge className="gap-0.5 bg-violet-100 px-1 text-[8px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                                <Gift className="size-2" />COMP
                              </Badge>
                            )}
                            {o.splitFromId && <Badge variant="outline" className="px-1 text-[8px]">Split</Badge>}
                            {o.mergedFrom && <Badge variant="outline" className="px-1 text-[8px]">Merged</Badge>}
                          </span>
                        </div>
                      </button>
                      <button
                        className="w-8 shrink-0 border-l border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                        onClick={() => openBillPrint(o, 'bill')}
                        disabled={busy}
                        aria-label={`Print bill for ${o.guestName ?? (o.tableNumber != null ? `table ${o.tableNumber}` : 'ticket')}`}
                      >
                        <ReceiptText className="mx-auto size-3.5" />
                      </button>
                    </div>
                  )
                })}
                <button
                  onClick={() => { resetTicket(); setStep('tables') }}
                  className="flex w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-muted-foreground transition-colors hover:border-orange-400 hover:text-orange-600"
                >
                  <Plus className="size-4" />
                  <span className="text-[10px] font-medium">New ticket</span>
                </button>
              </div>
            )}
          </section>

          {/* active ticket workspace */}
          {activeOrder ? (
            <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_340px]">
              {/* ticket items — the big list */}
              <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Ticket items">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold">
                      {activeOrder.tableNumber != null ? (
                        <><Armchair className="size-4 text-orange-500" />Table {activeOrder.tableNumber}</>
                      ) : activeOrder.orderType === 'room_service' ? (
                        <><ConciergeBell className="size-4 text-violet-500" />Room service</>
                      ) : (
                        <><UtensilsCrossed className="size-4 text-orange-500" />{ORDER_TYPE_LABEL[activeOrder.orderType] ?? 'Ticket'}</>
                      )}
                      {activeOrder.billNo && (
                        <Badge variant="outline" className="font-mono text-[10px]">{activeOrder.billNo}</Badge>
                      )}
                    </h3>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {activeOrder.guestName ?? 'Walk-in'}
                      {activeOrder.guestCount > 1 ? ` · ${activeOrder.guestCount} pax` : ''}
                      {activeOrder.guestPhone ? ` · ${activeOrder.guestPhone}` : ''}
                      {activeOrder.serverName ? ` · served by ${activeOrder.serverName}` : ''}
                      {' · '}opened {fmtTime(activeOrder.createdAt)} ({elapsedMinutes(activeOrder.createdAt)}m ago)
                    </p>
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[10px] capitalize">{activeOrder.status.replace('_', ' ')}</Badge>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
                  {serverItems.map((i) => {
                    const st = ITEM_STATUS[i.status] ?? ITEM_STATUS.pending
                    return (
                      <div key={i.id} className="border-b border-dashed py-2.5">
                        <div className="flex items-center gap-2">
                          <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide', st.chip)}>
                            {st.label}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-1 text-xs font-medium">
                              <span className={cn('truncate', i.isComplimentary && 'text-violet-600 dark:text-violet-400')}>
                                {i.name ?? 'Item'}
                              </span>
                              {i.isComplimentary && (
                                <Badge className="gap-0.5 bg-violet-100 px-1 text-[8px] text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                                  <Gift className="size-2" />COMP
                                </Badge>
                              )}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {fmt(i.unitPrice)} × {i.quantity} {i.notes ? `· “${i.notes}”` : ''}
                            </p>
                          </div>
                          {/* advance kitchen status */}
                          {['pending', 'preparing', 'ready'].includes(i.status) && (
                            <button
                              onClick={() => advanceItemStatus(i)}
                              disabled={busy || i.isComplimentary}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground transition-colors hover:border-emerald-300 hover:text-emerald-600 disabled:opacity-40 dark:hover:border-emerald-800 dark:hover:text-emerald-400"
                              title={`Mark ${i.status === 'pending' ? 'preparing' : i.status === 'preparing' ? 'ready' : 'served'}`}
                            >
                              <ChefHat className="size-2.5" />
                              {i.status === 'pending' ? 'Start' : i.status === 'preparing' ? 'Ready' : 'Served'}
                            </button>
                          )}
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              onClick={() => changeItemQty(i.id, i.quantity - 1)}
                              className="rounded-md border border-border p-0.5 hover:bg-muted disabled:opacity-40"
                              disabled={busy || i.quantity <= 1}
                              aria-label={`Reduce ${i.name ?? 'item'}`}
                            >
                              <Minus className="size-3" />
                            </button>
                            <span className="w-5 text-center text-xs font-semibold">{i.quantity}</span>
                            <button
                              onClick={() => changeItemQty(i.id, i.quantity + 1)}
                              className="rounded-md border border-border p-0.5 hover:bg-muted disabled:opacity-40"
                              disabled={busy}
                              aria-label={`Add ${i.name ?? 'item'}`}
                            >
                              <Plus className="size-3" />
                            </button>
                          </div>
                          <span
                            className={cn('w-16 shrink-0 text-right text-xs font-semibold', i.isComplimentary && 'text-muted-foreground line-through')}
                          >
                            {fmt(i.totalPrice)}
                          </span>
                        </div>
                        {/* per-item ops: comp + cancel with reason */}
                        <div className="mt-1 flex items-center gap-1.5 pl-1">
                          <button
                            onClick={() => { setCompMode('item'); setCompItem(i); setCompDlg(true) }}
                            disabled={busy || !!i.isComplimentary}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground transition-colors hover:border-violet-300 hover:text-violet-600 disabled:opacity-40 dark:hover:border-violet-700 dark:hover:text-violet-400"
                          >
                            <Gift className="size-2.5" /> Comp
                          </button>
                          <button
                            onClick={() => setCancelItem(i)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground transition-colors hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:hover:border-rose-800 dark:hover:text-rose-400"
                          >
                            <Trash2 className="size-2.5" /> Cancel
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {serverItems.length === 0 && (
                    <EmptyState
                      size="inline"
                      icon={ReceiptText}
                      title="No items on this ticket yet"
                      description="Add the first round of items — the KOT fires as soon as they're sent."
                      primary={{ label: 'Add items', onClick: () => setStep('items'), icon: ListOrdered }}
                    />
                  )}
                </div>
              </section>

              {/* totals + ticket operations */}
              <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-label="Ticket totals and actions">
                <div className="flex items-center justify-between border-b border-border px-3 py-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Bill</h3>
                  <span className="text-lg font-bold text-orange-600 dark:text-orange-400">{fmt(activeOrder.totalAmount)}</span>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <div className="space-y-1 text-xs">
                    <Row label="Subtotal" value={fmt(activeOrder.subtotal)} />
                    {activeOrder.discountAmount > 0 && <Row label="Discount" value={`− ${fmt(activeOrder.discountAmount)}`} muted />}
                    {activeOrder.serviceCharge > 0 && (
                      <Row label="Service charge" value={fmt(activeOrder.serviceCharge)} muted />
                    )}
                    <Row label="VAT" value={fmt(activeOrder.taxAmount)} muted />
                    <Separator />
                    <div className="flex items-center justify-between text-sm font-bold">
                      <span>Total</span>
                      <span className="text-orange-600 dark:text-orange-400">{fmt(activeOrder.totalAmount)}</span>
                    </div>
                  </div>

                  {/* ticket action toolbar */}
                  <div className="mt-3 grid grid-cols-3 gap-1.5">
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => setGuestDlg(true)} disabled={busy}>
                      <UserRound className="size-3.5 shrink-0" /> Guest
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => openBillPrint(activeOrder, 'kot')} disabled={busy || serverItems.length === 0}>
                      <ChefHat className="size-3.5 shrink-0" /> KOT
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => openBillPrint(activeOrder, 'bill')} disabled={serverItems.length === 0}>
                      <ReceiptText className="size-3.5 shrink-0" /> Bill
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => setSplitDlg(true)} disabled={busy || serverItems.length === 0}>
                      <Scissors className="size-3.5 shrink-0" /> Split
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => setMergeDlg(true)} disabled={busy || mergeCandidates.length === 0}>
                      <Merge className="size-3.5 shrink-0" /> Merge
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => setTransferDlg(true)} disabled={busy}>
                      <ArrowRightLeft className="size-3.5 shrink-0" /> Transfer
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px]" onClick={() => { setCompMode('order'); setCompDlg(true) }} disabled={busy || serverItems.length === 0}>
                      <Gift className="size-3.5 shrink-0" /> Comp
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-1 text-[10px] text-rose-600 hover:text-rose-700 dark:text-rose-400" onClick={() => setCancelOrderDlg(true)} disabled={busy}>
                      <XCircle className="size-3.5 shrink-0" /> Cancel
                    </Button>
                    <Button size="sm" className="h-8 gap-1 bg-emerald-600 px-1 text-[10px] text-white hover:bg-emerald-700" onClick={() => { setPayOrder(activeOrder); setPayOpen(true) }} disabled={busy || serverItems.length === 0}>
                      <Banknote className="size-3.5 shrink-0" /> Pay
                    </Button>
                  </div>

                  {/* extra discount */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={0}
                        value={discount || ''}
                        placeholder="Extra discount"
                        onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                        aria-invalid={discountInvalid || undefined}
                        className={cn('h-8 text-xs', discountInvalid && 'border-red-400 focus-visible:ring-red-300')}
                        disabled={busy}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 shrink-0 text-xs"
                        onClick={applyDiscount}
                        disabled={busy || !discount || discountInvalid}
                      >
                        Apply
                      </Button>
                    </div>
                    <FieldMessage
                      error={discountInvalid ? `Can't exceed the subtotal (${fmt(activeOrder.subtotal)})` : undefined}
                      hint={discount > 0 && !discountInvalid ? 'Applies to the ticket before VAT — reason is logged' : 'Optional extra discount on this ticket'}
                    />
                  </div>

                  <Button variant="outline" size="sm" className="mt-2 w-full gap-1 text-[11px]" onClick={() => setStep('items')}>
                    <Plus className="size-3" /> Add more items
                  </Button>
                </div>
              </aside>
            </div>
          ) : (
            <section className="flex min-h-0 flex-1 flex-col rounded-2xl border border-dashed border-border bg-card">
              <EmptyState
                size="page"
                icon={ReceiptText}
                title="No active ticket"
                description="Pick a ticket from the rail above, or start a new one — choose a table, add items, and the live order status lands here."
                primary={{ label: 'New ticket', onClick: () => setStep('tables'), icon: Armchair }}
                secondary={{ label: 'Browse menu', onClick: () => setStep('items'), icon: ListOrdered, variant: 'outline' }}
              />
            </section>
          )}
        </div>
      )}

      {/* ── dialogs ── */}
      <PaymentSheet
        open={payOpen}
        onOpenChange={(v) => { setPayOpen(v); if (!v) setPayOrder(null) }}
        order={payOrder}
        inHouseGuests={inHouseGuests}
        presetGuest={guest}
        busy={busy}
        cashierName={serverName}
        onViewPayments={() => { setPayOpen(false); navigateTo('pos', 'settlement') }}
        onSettle={(payload, onSuccess) =>
          action.mutate(payload, {
            onSuccess: (res) => { onSuccess(res); resetTicket(); setStep('tables') },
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

// ─── small pieces ─────────────────────────────────────────────────

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={cn('text-muted-foreground', muted && 'text-[11px]')}>{label}</span>
      <span className={cn('font-medium', muted && 'text-[11px] text-muted-foreground')}>{value}</span>
    </div>
  )
}

function Separator() {
  return <div className="my-1 h-px bg-border" aria-hidden />
}

// ─── Menu manager dialog ──────────────────────────────────────────

function MenuManagerDialog({
  open, onOpenChange, outlets, menuItems, defaultOutletId, onChanged,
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
                outletId === o.id ? 'border-orange-400 bg-orange-500 text-white' : 'border-border text-muted-foreground',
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
