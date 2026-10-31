'use client'

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  UtensilsCrossed, Wine, Sparkles, Briefcase, Search, Plus, Minus, Trash2,
  Banknote, NotebookPen, Send, X, Loader2, BookOpen,
  Users, StickyNote, Clock, ConciergeBell,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  useTerminalData, usePosAction, cartTotals, fmt, elapsedMinutes,
  ORDER_TYPE_LABEL, type CartLine, type PosOrder, type InHouseGuest, type PosMenuItem, type PosOutlet,
} from './pos-data'
import { PaymentSheet } from './PaymentSheet'
import { usePropertyStore, useNavigationStore } from '@/lib/store'

const TABLES = Array.from({ length: 12 }, (_, i) => i + 1)

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

const OUTLET_ICONS: Record<string, React.ElementType> = {
  restaurant: UtensilsCrossed,
  bar: Wine,
  spa: Sparkles,
  business_center: Briefcase,
}

function tableColor(order: PosOrder | undefined): string {
  if (!order) return 'border-border bg-card hover:border-primary/60'
  if (order.status === 'ready') return 'border-sky-300 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
  return 'border-amber-300 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
}

export function TerminalView({ serverName }: { serverName?: string }) {
  const { activeProperty } = usePropertyStore()
  const { navigateTo } = useNavigationStore()
  const pid = activeProperty?.id
  const { data, isLoading } = useTerminalData(pid)
  const action = usePosAction(pid)
  const queryClient = useQueryClient()

  const outlets = data?.outlets ?? []
  const menuItems = data?.menuItems ?? []
  const openOrders = React.useMemo(() => data?.openOrders ?? [], [data])
  const inHouseGuests = data?.inHouseGuests ?? []

  // ── terminal state ──
  const [outletId, setOutletId] = React.useState<string>('')
  const [orderType, setOrderType] = React.useState<'dine_in' | 'room_service' | 'take_away'>('dine_in')
  const [tableNumber, setTableNumber] = React.useState<number | null>(null)
  const [guest, setGuest] = React.useState<InHouseGuest | null>(null)
  const [walkInName, setWalkInName] = React.useState('')
  const [guestCount, setGuestCount] = React.useState(2)
  const [cart, setCart] = React.useState<CartLine[]>([])
  const [discount, setDiscount] = React.useState(0)
  const [activeOrderId, setActiveOrderId] = React.useState<string | null>(null)
  const [payOpen, setPayOpen] = React.useState(false)
  // snapshot of the order being settled — survives resetTicket() so the
  // PaymentSheet can show its success receipt after the terminal resets
  const [payOrder, setPayOrder] = React.useState<PosOrder | null>(null)
  const [menuMgrOpen, setMenuMgrOpen] = React.useState(false)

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

  const activeOrder = activeOrderId ? openOrders.find((o) => o.id === activeOrderId) ?? null : null
  // Guard the reset effect below: right after sendOrder() the React Query
  // cache is still stale (the created order isn't in `openOrders` yet), so
  // without this grace window the effect would immediately clear the ticket.
  const resetGuardRef = React.useRef(0)
  const occupiedByTable = new Map<number, PosOrder>()
  const roomServiceByReservation = new Map<string, PosOrder>()
  for (const o of openOrders) {
    if (o.orderType === 'dine_in' && o.tableNumber != null) occupiedByTable.set(o.tableNumber, o)
    if (o.reservationId) roomServiceByReservation.set(o.reservationId, o)
  }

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
      setWalkInName('')
    }
  }, [openOrders, activeOrderId])

  const serverItems = activeOrder?.items.filter((i) => i.status !== 'voided') ?? []
  const serverSubtotal = serverItems.reduce((s, i) => s + i.totalPrice, 0)
  const totals = cartTotals(cart, discount)
  // activeOrder.totalAmount is the authoritative grand total (net + VAT after discount)
  const grandTotal = (activeOrder?.totalAmount ?? 0) + totals.total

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

  function selectTable(n: number) {
    const existing = occupiedByTable.get(n)
    if (existing) {
      setActiveOrderId(existing.id)
      setCart([])
      setDiscount(0)
      toast.info(`Table ${n} — opened existing ticket`)
    } else {
      setTableNumber(n)
      setActiveOrderId(null)
      setCart([])
      setDiscount(0)
      toast.info(`Table ${n} — new ticket`)
    }
  }

  function selectGuestForRoomService(g: InHouseGuest) {
    const existing = roomServiceByReservation.get(g.reservationId)
    setGuest(g)
    if (existing) {
      setActiveOrderId(existing.id)
      setCart([])
      toast.info(`Room ${g.roomNumber} — opened existing ticket`)
    } else {
      setActiveOrderId(null)
      setCart([])
      toast.info(`Room ${g.roomNumber} — new ticket for ${g.guestName}`)
    }
  }

  function resetTicket() {
    setCart([]); setDiscount(0); setActiveOrderId(null)
    setTableNumber(null); setGuest(null); setWalkInName(''); setGuestCount(2)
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
        guestName: orderType === 'room_service' ? guest?.guestName : walkInName || null,
        guestCount: orderType === 'dine_in' ? guestCount : 1,
        serverName,
      })
    }
    action.mutate(payload, {
      onSuccess: (res) => {
        const created = (res as { order?: PosOrder }).order
        if (created) setActiveOrderId(created.id)
        resetGuardRef.current = Date.now() + 5000 // grace window for refetch
        setCart([])
        setDiscount(0)
        toast.success(activeOrder ? 'Items added to ticket' : 'Order sent — ticket opened')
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

  function voidOrder() {
    if (!activeOrder) return
    action.mutate(
      { action: 'void_order', orderId: activeOrder.id, reason: 'Voided from terminal' },
      {
        onSuccess: () => { toast.success('Ticket voided'); resetTicket() },
        onError: (e: Error) => toast.error(e.message || 'Could not void ticket'),
      },
    )
  }

  const busy = action.isPending

  // ── render ──
  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground gap-2">
        <Loader2 className="size-5 animate-spin" /> Loading terminal…
      </div>
    )
  }

  const kitchenLoad = openOrders.filter((o) => o.status === 'in_progress' || o.status === 'ready').length
  const openTotal = round2(openOrders.reduce((s, o) => s + o.totalAmount, 0))

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── top bar: outlets + order type + menu manager ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {outlets.map((o) => {
            const Icon = OUTLET_ICONS[o.type] ?? UtensilsCrossed
            const active = outlet?.id === o.id
            return (
              <button
                key={o.id}
                onClick={() => { setOutletId(o.id); setCategory(''); resetTicket() }}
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
        <div className="ml-auto flex items-center gap-2">
          {/* live stats strip */}
          <div className="hidden items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground md:flex">
            <NotebookPen className="size-3.5 text-orange-500" />
            <span className="font-semibold text-foreground">{openOrders.length}</span> open
            <span className="text-border">·</span>
            <span className="font-semibold text-foreground">{fmt(openTotal).replace('Rs ', 'Rs')}</span>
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
                onClick={() => { setOrderType(t); resetTicket() }}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium transition-colors',
                  orderType === t ? 'bg-foreground text-background' : 'bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {ORDER_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMenuMgrOpen(true)}>
            <BookOpen className="size-3.5" /> Menu
          </Button>
        </div>
      </div>

      {/* ── 3-pane workspace ── */}
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[240px_1fr_320px]">
        {/* Service panel */}
        <Card title="Service">
          <ScrollArea className="h-full">
            {orderType === 'dine_in' && (
              <div className="grid grid-cols-3 gap-2">
                {TABLES.map((n) => {
                  const occ = occupiedByTable.get(n)
                  const selected = (activeOrder?.tableNumber ?? tableNumber) === n && (activeOrder || tableNumber != null)
                  return (
                    <button
                      key={n}
                      onClick={() => selectTable(n)}
                      className={cn(
                        'flex aspect-square flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold transition-all',
                        tableColor(occ),
                        selected && 'ring-2 ring-orange-400 ring-offset-1',
                      )}
                    >
                      <span className="text-sm">T{n}</span>
                      {occ ? (
                        <>
                          <span className="text-[9px] font-medium opacity-80">{fmt(occ.totalAmount).replace('Rs ', '')}</span>
                          <span className="flex items-center gap-0.5 text-[8px] font-normal opacity-70">
                            <Clock className="size-2.5" />{elapsedMinutes(occ.createdAt)}m
                          </span>
                        </>
                      ) : (
                        <span className="text-[9px] font-normal opacity-40">free</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
            {orderType === 'room_service' && (
              <div className="space-y-2">
                <p className="text-[11px] text-muted-foreground">In-house guests — charge posts to their folio</p>
                {inHouseGuests.length === 0 && (
                  <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                    No in-house guests right now
                  </p>
                )}
                {inHouseGuests.map((g) => (
                  <button
                    key={g.reservationId}
                    onClick={() => selectGuestForRoomService(g)}
                    className={cn(
                      'w-full rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:border-orange-300',
                      guest?.reservationId === g.reservationId && 'border-orange-400 ring-1 ring-orange-300',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">Room {g.roomNumber}</span>
                      {roomServiceByReservation.has(g.reservationId) && (
                        <Badge className="bg-amber-100 text-xs text-amber-700 dark:bg-amber-950 dark:text-amber-300">open</Badge>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground">{g.guestName}</p>
                    <p className="text-[10px] text-muted-foreground">Folio: {fmt(g.folioBalance)}</p>
                  </button>
                ))}
              </div>
            )}
            {orderType === 'take_away' && (
              <div className="space-y-3">
                <div>
                  <Label className="text-[11px]">Guest / caller name</Label>
                  <Input
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="e.g. Walk-in, Ramesh…"
                    className="mt-1 h-8 text-xs"
                  />
                </div>
                <p className="rounded-lg border border-dashed p-3 text-[11px] leading-relaxed text-muted-foreground">
                  Take-away & counter sales. Paid at pickup — cash or card at close.
                </p>
              </div>
            )}
            {orderType === 'dine_in' && (
              <div className="mt-3 border-t pt-3">
                <Label className="text-[11px] text-muted-foreground">Guests at table</Label>
                <div className="mt-1 flex items-center gap-1">
                  <Button variant="outline" size="icon" className="size-7" onClick={() => setGuestCount((c) => Math.max(1, c - 1))}>
                    <Minus className="size-3" />
                  </Button>
                  <span className="flex items-center gap-1 text-sm font-semibold"><Users className="size-3.5" /> {guestCount}</span>
                  <Button variant="outline" size="icon" className="size-7" onClick={() => setGuestCount((c) => Math.min(20, c + 1))}>
                    <Plus className="size-3" />
                  </Button>
                </div>
              </div>
            )}
          </ScrollArea>
        </Card>

        {/* Menu panel */}
        <Card title="Menu">
          <div className="flex h-full min-h-0 flex-col">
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
            <ScrollArea className="mt-3 min-h-0 flex-1 pr-2">
              <div className="grid grid-cols-2 gap-2 pb-2 sm:grid-cols-3 xl:grid-cols-4">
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
                  <p className="col-span-full rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                    No items in this category — add some via the Menu manager
                  </p>
                )}
              </div>
            </ScrollArea>
          </div>
        </Card>

        {/* Ticket panel */}
        <Card title="Ticket">
          <div className="flex h-full min-h-0 flex-col">
            {/* ticket header */}
            <div className="flex items-center justify-between rounded-lg bg-muted/60 px-2.5 py-1.5">
              <span className="truncate text-xs font-semibold">
                {activeOrder
                  ? `${ORDER_TYPE_LABEL[activeOrder.orderType] ?? activeOrder.orderType}${activeOrder.tableNumber ? ` · T${activeOrder.tableNumber}` : ''}${activeOrder.guestName ? ` · ${activeOrder.guestName}` : ''}`
                  : orderType === 'dine_in'
                    ? tableNumber ? `Dine-In · Table ${tableNumber}` : 'Pick a table →'
                    : orderType === 'room_service'
                      ? guest ? `Room Service · ${guest.guestName}` : 'Pick a guest →'
                      : walkInName ? `Take-Away · ${walkInName}` : 'Take-Away'}
              </span>
              {activeOrder && (
                <Badge variant="outline" className="shrink-0 text-[10px] capitalize">{activeOrder.status.replace('_', ' ')}</Badge>
              )}
            </div>

            <ScrollArea className="mt-2 min-h-0 flex-1 pr-2">
              {/* existing server-side items */}
              {serverItems.map((i) => (
                <div key={i.id} className="flex items-center gap-2 border-b border-dashed py-2">
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-xs font-medium', i.status === 'voided' && 'line-through opacity-50')}>{i.name}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {fmt(i.unitPrice)} × {i.quantity} {i.notes ? `· “${i.notes}”` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => changeItemQty(i.id, i.quantity - 1)}
                      className="rounded-md border border-border p-0.5 hover:bg-muted disabled:opacity-40"
                      disabled={busy || i.quantity <= 1}
                      aria-label={`Reduce ${i.name}`}
                    >
                      <Minus className="size-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-semibold">{i.quantity}</span>
                    <button
                      onClick={() => changeItemQty(i.id, i.quantity + 1)}
                      className="rounded-md border border-border p-0.5 hover:bg-muted disabled:opacity-40"
                      disabled={busy}
                      aria-label={`Add ${i.name}`}
                    >
                      <Plus className="size-3" />
                    </button>
                  </div>
                  <span className="w-16 text-right text-xs font-semibold">{fmt(i.totalPrice)}</span>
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
                <div className="flex h-full flex-col items-center justify-center gap-1 py-10 text-center text-muted-foreground">
                  <NotebookPen className="size-6 opacity-40" />
                  <p className="text-xs">Empty ticket — tap menu items to build the order</p>
                </div>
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
            </ScrollArea>

            {/* totals */}
            <div className="mt-2 space-y-1 border-t pt-2 text-xs">
              {(serverItems.length > 0 || cart.length > 0) && (
                <>
                  <Row label="Subtotal" value={fmt(serverSubtotal + totals.subtotal)} />
                  {activeOrder && activeOrder.discountAmount > 0 && (
                    <Row label="Ticket discount" value={`− ${fmt(activeOrder.discountAmount)}`} muted />
                  )}
                  {totals.discount > 0 && <Row label="New discount" value={`− ${fmt(totals.discount)}`} muted />}
                  <Row label="VAT (13%)" value={fmt(activeOrder ? activeOrder.taxAmount : totals.tax)} muted />
                  <Separator className="my-1" />
                  <div className="flex items-center justify-between text-sm font-bold">
                    <span>Total</span>
                    <span className="text-orange-600 dark:text-orange-400">
                      {fmt(grandTotal)}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* actions */}
            <div className="mt-2 flex flex-col gap-1.5">
              {!activeOrder && (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    value={discount || ''}
                    placeholder="Discount"
                    onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                    className="h-8 text-xs"
                  />
                </div>
              )}
              {activeOrder && (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    value={discount || ''}
                    placeholder="Extra discount"
                    onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                    className="h-8 text-xs"
                    disabled={busy}
                  />
                  <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={applyDiscount} disabled={busy || !discount}>
                    Apply
                  </Button>
                </div>
              )}
              <Button
                className="w-full gap-1.5 bg-orange-500 text-white hover:bg-orange-600"
                disabled={busy || !ticketReady}
                onClick={sendOrder}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                {activeOrder ? 'Add items to ticket' : 'Send order'}
              </Button>
              {activeOrder && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                    disabled={busy || serverItems.length === 0}
                    onClick={() => { setPayOrder(activeOrder); setPayOpen(true) }}
                  >
                    <Banknote className="size-4" /> Settle
                  </Button>
                  <Button variant="outline" className="gap-1.5 text-rose-600 hover:text-rose-700" disabled={busy} onClick={voidOrder}>
                    <X className="size-4" /> Void
                  </Button>
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* dialogs */}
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
            onSuccess: () => { onSuccess(); resetTicket() },
            onError: (e: Error) => toast.error(e.message || 'Settlement failed'),
          })
        }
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

function Card({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm',
        className,
      )}
      aria-label={title}
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
        <span className="size-1.5 rounded-full bg-border" aria-hidden />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-3">{children}</div>
    </section>
  )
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
  const { apiFetch: f } = await import('@/lib/api')
  return f(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
