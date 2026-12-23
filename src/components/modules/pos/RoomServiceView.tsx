'use client'

import React, { useState, useMemo, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'

import {
  BellRing, ClipboardCheck, ChefHat, Truck, XCircle, Plus, Clock,
  BedDouble, MessageSquare, DollarSign, Filter, Building2,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { formatNPR, timeAgo } from './pos-types'
import { usePropertyStore } from '@/lib/store'

// ─── Types ────────────────────────────────────────────────────────────
interface RoomServiceItem {
  name: string
  quantity: number
  price: number
  menuItemId?: string
}

interface RoomServiceOrder {
  id: string
  roomNumber: string
  floor: number
  guestName: string
  items: RoomServiceItem[]
  status: 'received' | 'preparing' | 'delivered' | 'cancelled'
  total: number
  specialInstructions: string
  createdAt: string
  phone: string
  reservationId?: string
  posOrderId?: string
  /** the guest's open folio — the ticket settles to it (room_charge) */
  folioId?: string | null
  paymentStatus?: string
}

/** One room-service ticket as returned by GET /api/pos?view=room-service —
 *  a serialized PosOrder (items already flattened) plus room / guest /
 *  folio context resolved from the linked reservation. */
interface RsApiOrder {
  id: string
  status: string
  orderType: string
  paymentStatus: string
  guestName: string | null
  guestPhone?: string | null
  notes?: string | null
  totalAmount: number
  taxAmount: number
  createdAt: string
  roomNumber: string | null
  roomFloor: number | null
  reservationId: string | null
  folioId: string | null
  folioStatus: string | null
  outletName?: string | null
  items: { id: string; name?: string | null; quantity: number; unitPrice: number; notes?: string | null; status: string }[]
}

// ─── Menu Config (local, not from DB) ─────────────────────────────────
const MENU_ITEMS = [
  { id: 'm1', name: 'Chicken Momo (8pc)', price: 450, category: 'Appetizer' },
  { id: 'm2', name: 'Thali Set', price: 650, category: 'Main Course' },
  { id: 'm3', name: 'Masala Tea', price: 80, category: 'Beverage' },
  { id: 'm4', name: 'Continental Breakfast', price: 800, category: 'Breakfast' },
  { id: 'm5', name: 'Fresh Orange Juice', price: 250, category: 'Beverage' },
  { id: 'm6', name: 'Paneer Tikka', price: 350, category: 'Appetizer' },
  { id: 'm7', name: 'Garlic Naan', price: 120, category: 'Bread' },
  { id: 'm8', name: 'Dal Makhani', price: 280, category: 'Main Course' },
  { id: 'm9', name: 'Lassi', price: 150, category: 'Beverage' },
  { id: 'm10', name: 'Club Sandwich', price: 520, category: 'Main Course' },
  { id: 'm11', name: 'Iced Coffee', price: 220, category: 'Beverage' },
  { id: 'm12', name: 'Caesar Salad', price: 420, category: 'Salad' },
  { id: 'm13', name: 'Grilled Salmon', price: 1200, category: 'Main Course' },
  { id: 'm14', name: 'Biryani (Chicken)', price: 550, category: 'Main Course' },
  { id: 'm15', name: 'Gulab Jamun', price: 180, category: 'Dessert' },
]

// ─── Status Config ───────────────────────────────────────────────────
const STATUS_CONFIG: Record<RoomServiceOrder['status'], { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline'; className: string }> = {
  received: { label: 'Received', variant: 'default', className: 'bg-amber-600 hover:bg-amber-600 text-white' },
  preparing: { label: 'Preparing', variant: 'secondary', className: 'bg-blue-600 hover:bg-blue-600 text-white' },
  delivered: { label: 'Delivered', variant: 'default', className: 'bg-emerald-600 hover:bg-emerald-600 text-white' },
  cancelled: { label: 'Cancelled', variant: 'destructive', className: '' },
}

// ─── Summary Cards ───────────────────────────────────────────────────
function SummaryCards({ orders }: { orders: RoomServiceOrder[] }) {
  const active = orders.filter((o) => o.status === 'received' || o.status === 'preparing').length
  const preparing = orders.filter((o) => o.status === 'preparing').length
  const delivered = orders.filter((o) => o.status === 'delivered').length
  const revenue = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0)

  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const cards = [
    { label: 'Active Orders', value: active, icon: BellRing, color: 'text-amber-600', bg: 'bg-amber-50 dark:bg-amber-950/40' },
    { label: 'Preparing Now', value: preparing, icon: ChefHat, color: 'text-blue-600', bg: 'bg-blue-50 dark:bg-blue-950/40' },
    { label: 'Delivered Today', value: delivered, icon: Truck, color: 'text-emerald-600', bg: 'bg-emerald-50 dark:bg-emerald-950/40' },
    { label: 'Revenue Today', value: formatNPR(revenue), icon: DollarSign, color: 'text-violet-600', bg: 'bg-violet-50 dark:bg-violet-950/40' },
  ]

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {cards.map((card) => (
        <Card key={card.label} className="py-3">
          <CardContent className="flex items-center gap-2 px-4 py-0">
            <div className={`rounded-lg p-2 ${card.bg} ${card.color}`}>
              <card.icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground truncate">{card.label}</p>
              <p className="text-sm font-bold truncate">{card.value}</p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ─── Status Badge ──────────────────────────────────────────────────────
function StatusBadge({ status }: { status: RoomServiceOrder['status'] }) {
  const config = STATUS_CONFIG[status]
  return (
    <Badge variant={config.variant} className={`text-[10px] ${config.className}`}>
      {config.label}
    </Badge>
  )
}

// ─── Order Card ────────────────────────────────────────────────────────
function OrderCard({
  order,
  onStatusChange,
  folioLinked,
  busy,
}: {
  order: RoomServiceOrder
  onStatusChange: (id: string, status: RoomServiceOrder['status']) => void
  /** the ticket carries a folio link — it settles to the guest's folio */
  folioLinked?: boolean
  /** a status mutation is in flight for THIS ticket */
  busy?: boolean
}) {
  const nextStatus = useMemo(() => {
    if (order.status === 'received') return 'preparing'
    if (order.status === 'preparing') return 'delivered'
    return null
  }, [order.status])

  return (
    <Card className="rounded-lg">
      <CardHeader className="pb-2 pt-4 px-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BedDouble className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm">Room {order.roomNumber}</CardTitle>
            <StatusBadge status={order.status} />
            {folioLinked && (
              <Badge variant="outline" className="text-[10px]" title="Settles to the guest's folio (room charge)">
                Folio
              </Badge>
            )}
          </div>
          <span className="text-[10px] text-muted-foreground flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {timeAgo(order.createdAt)} ago
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-xs text-muted-foreground">{order.guestName} · {order.phone}</p>
          {order.paymentStatus === 'unpaid' && (
            <Badge variant="outline" className="text-[10px] border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Unpaid
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-3 space-y-2">
        {/* Items */}
        <div className="space-y-1.5">
          {order.items.map((item, idx) => (
            <div key={idx} className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {item.name} <span className="font-medium text-foreground">×{item.quantity}</span>
              </span>
              <span className="font-medium">{formatNPR(item.price * item.quantity)}</span>
            </div>
          ))}
        </div>

        <Separator />

        {/* Total & Special Instructions */}
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold">Total</span>
          <span className="text-sm font-bold">{formatNPR(order.total)}</span>
        </div>

        {order.specialInstructions && (
          <div className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-2 flex items-start gap-2">
            <MessageSquare className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-amber-700 dark:text-amber-300">{order.specialInstructions}</p>
          </div>
        )}

        {/* Action Buttons */}
        {order.status !== 'cancelled' && order.status !== 'delivered' && (
          <div className="flex gap-2 pt-1">
            {nextStatus && (
              <Button
                size="sm"
                className="flex-1 gap-1 text-[11px] h-7"
                disabled={busy}
                onClick={() => onStatusChange(order.id, nextStatus as RoomServiceOrder['status'])}
              >
                {nextStatus === 'preparing' && <ChefHat className="h-3.5 w-3.5" />}
                {nextStatus === 'delivered' && <Truck className="h-3.5 w-3.5" />}
                {nextStatus === 'preparing' ? 'Start Preparing' : 'Mark Delivered'}
              </Button>
            )}
            <Button
              size="sm"
              variant="destructive"
              className="gap-1 text-[11px] h-7"
              disabled={busy}
              onClick={() => onStatusChange(order.id, 'cancelled')}
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── In-House Guest Type (derived from API) ──────────────────────────
interface InHouseGuest {
  id: string
  name: string
  room: string
  floor: number
  phone: string
  reservationId: string
}

// ─── New Order Dialog ─────────────────────────────────────────────────
function NewOrderDialog({
  open,
  onClose,
  onSubmit,
  guests,
  outlets,
  defaultOutletId,
  isPending,
}: {
  open: boolean
  onClose: () => void
  onSubmit: (order: Omit<RoomServiceOrder, 'id' | 'createdAt' | 'status' | 'total'> & { total: number; outletId: string }) => void
  guests: InHouseGuest[]
  /** POS outlets — create_order requires the outlet the ticket lives under */
  outlets: { id: string; name: string; type?: string }[]
  defaultOutletId: string
  isPending: boolean
}) {
  const [selectedGuest, setSelectedGuest] = useState('')
  // explicit outlet override — falls back to the property default (first
  // restaurant outlet) until the outlets list finishes loading
  const [outletOverride, setOutletOverride] = useState('')
  const outletId = outletOverride || defaultOutletId
  const [orderItems, setOrderItems] = useState<{ name: string; quantity: number; price: number; menuItemId: string }[]>([])
  const [specialInstructions, setSpecialInstructions] = useState('')
  const [selectedMenuCategory, setSelectedMenuCategory] = useState('all')

  const selectedGuestData = guests.find((g) => g.id === selectedGuest)

  const menuCategories = ['all', 'Appetizer', 'Main Course', 'Beverage', 'Breakfast', 'Bread', 'Salad', 'Dessert']
  const filteredMenu = MENU_ITEMS.filter((m) => selectedMenuCategory === 'all' || m.category === selectedMenuCategory)

  const handleAddItem = (menuItem: typeof MENU_ITEMS[0]) => {
    const existing = orderItems.find((i) => i.name === menuItem.name)
    if (existing) {
      setOrderItems(orderItems.map((i) => i.name === menuItem.name ? { ...i, quantity: i.quantity + 1 } : i))
    } else {
      setOrderItems([...orderItems, { name: menuItem.name, quantity: 1, price: menuItem.price, menuItemId: menuItem.id }])
    }
  }

  const handleRemoveItem = (name: string) => {
    setOrderItems(orderItems.filter((i) => i.name !== name))
  }

  const handleQtyChange = (name: string, delta: number) => {
    setOrderItems(orderItems.map((i) => {
      if (i.name !== name) return i
      const newQty = Math.max(0, i.quantity + delta)
      return { ...i, quantity: newQty }
    }).filter((i) => i.quantity > 0))
  }

  const total = orderItems.reduce((s, i) => s + i.price * i.quantity, 0)

  const handleSubmit = () => {
    if (!selectedGuest || orderItems.length === 0) {
      toast.error('Please select a guest and add at least one item')
      return
    }
    if (!outletId) {
      toast.error('Pick the outlet this order is served from')
      return
    }
    onSubmit({
      roomNumber: selectedGuestData!.room,
      floor: selectedGuestData!.floor,
      guestName: selectedGuestData!.name,
      phone: selectedGuestData?.phone || '',
      items: orderItems,
      specialInstructions,
      total,
      reservationId: selectedGuestData!.reservationId,
      outletId,
    })
    setSelectedGuest('')
    setOrderItems([])
    setSpecialInstructions('')
    setSelectedMenuCategory('all')
  }

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setSelectedGuest('')
      setOutletOverride('')
      setOrderItems([])
      setSpecialInstructions('')
      setSelectedMenuCategory('all')
      onClose()
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BellRing className="h-4 w-4" />
            New Room Service Order
          </DialogTitle>
          <DialogDescription className="sr-only">Create a new room service order</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {/* Guest Selection */}
          <div>
            <Label className="text-sm font-medium">Select Guest</Label>
            <Select value={selectedGuest} onValueChange={setSelectedGuest}>
              <SelectTrigger className="mt-1.5">
                <SelectValue placeholder="Choose in-house guest..." />
              </SelectTrigger>
              <SelectContent>
                {guests.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name} — Room {g.room} (Floor {g.floor})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Outlet — create_order requires it; defaults to the restaurant */}
          <div>
            <Label className="text-sm font-medium">Served from Outlet</Label>
            <Select value={outletId || undefined} onValueChange={setOutletOverride}>
              <SelectTrigger className="mt-1.5">
                <SelectValue placeholder="Pick outlet..." />
              </SelectTrigger>
              <SelectContent>
                {outlets.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Menu Items */}
          <div>
            <Label className="text-sm font-medium">Add Items from Menu</Label>
            <Select value={selectedMenuCategory} onValueChange={setSelectedMenuCategory}>
              <SelectTrigger className="mt-1.5 mb-2">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {menuCategories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat === 'all' ? 'All Categories' : cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ScrollArea className="h-48">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-2">
                {filteredMenu.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => handleAddItem(item)}
                    className="flex items-center justify-between rounded-md border p-2 text-left text-xs hover:bg-muted/50 transition-colors"
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="ml-2 flex items-center gap-1 flex-shrink-0">
                      <span className="font-medium">{formatNPR(item.price)}</span>
                      <Plus className="h-3 w-3 text-muted-foreground" />
                    </span>
                  </button>
                ))}
              </div>
            </ScrollArea>
          </div>

          <Separator />

          {/* Selected Items */}
          {orderItems.length > 0 && (
            <div>
              <Label className="text-sm font-medium">Order Items</Label>
              <div className="mt-2 space-y-1.5">
                {orderItems.map((item) => (
                  <div key={item.name} className="flex items-center justify-between rounded-md border p-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{item.name}</p>
                      <p className="text-[10px] text-muted-foreground">{formatNPR(item.price)}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="icon" className="h-6 w-6" onClick={() => handleQtyChange(item.name, -1)}>
                        <span className="text-xs">−</span>
                      </Button>
                      <span className="w-6 text-center text-xs font-medium">{item.quantity}</span>
                      <Button variant="outline" size="icon" className="h-6 w-6" onClick={() => handleQtyChange(item.name, 1)}>
                        <span className="text-xs">+</span>
                      </Button>
                    </div>
                    <span className="text-xs font-medium w-16 text-right">{formatNPR(item.price * item.quantity)}</span>
                    <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => handleRemoveItem(item.name)}>
                      <XCircle className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
                <div className="flex justify-between pt-1 text-sm font-bold border-t mt-2 pt-2">
                  <span>Total</span>
                  <span>{formatNPR(total)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Special Instructions */}
          <div>
            <Label className="text-sm font-medium">Special Instructions</Label>
            <Input
              placeholder="Any dietary requirements or special requests..."
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              className="mt-1.5"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!selectedGuest || orderItems.length === 0 || isPending}>
            {isPending && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent mr-1.5" />
            )}
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Place Order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Main RoomServiceView ────────────────────────────────────────────
export default function RoomServiceView({ serverName, active = true }: { serverName?: string; active?: boolean }) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const { data: guestsData, isLoading } = useQuery({
    queryKey: ['pos-guests', pid],
    queryFn: () => apiFetch<{ guests: Array<{ id: string; firstName: string; lastName: string; phone: string | null; reservations: Array<{ id: string; room: { number: string } | null; status: string }> }> }>('/api/guests'),
    refetchInterval: 120000,
    enabled: !!pid && active,
  })

  const inHouseGuests: InHouseGuest[] = useMemo(() => {
    const allGuests = guestsData?.guests || []
    return allGuests
      .filter((g) => g.reservations?.some((r) => r.status === 'checked_in'))
      .map((g) => {
        const activeRes = g.reservations.find((r) => r.status === 'checked_in')
        const roomNumber = activeRes?.room?.number || ''
        const floor = roomNumber ? Math.floor(parseInt(roomNumber, 10) / 100) : 0
        return {
          id: g.id,
          name: `${g.firstName} ${g.lastName}`,
          room: roomNumber,
          floor,
          phone: g.phone || '',
          reservationId: activeRes?.id || '',
        }
      })
  }, [guestsData])

  // ─── Server-driven orders — GET /api/pos?view=room-service ─────
  // Every room-service ticket (its own NEW orders AND table transfers from
  // the dine-in terminal) lives in the DB and lands here — local useState
  // used to lose everything on refresh and never saw transferred tickets.
  const rsQuery = useQuery({
    queryKey: ['pos', pid, 'room-service'],
    queryFn: () => apiFetch<{ orders: RsApiOrder[] }>('/api/pos?view=room-service'),
    // PERF: the 30s poll stops while the Room Service page is hidden;
    // refetch on activation keeps the first look fresh
    enabled: !!pid && active,
    refetchInterval: 30000,
  })
  useEffect(() => {
    if (active) void rsQuery.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  // outlets for the New Order dialog — same cache key / endpoint the
  // terminal view uses, so it shares the entry already in the query cache
  const outletsQuery = useQuery({
    queryKey: ['pos', pid, 'terminal'],
    queryFn: () => apiFetch<{ outlets: { id: string; name: string; type?: string }[] }>('/api/pos?view=terminal'),
    enabled: !!pid,
    staleTime: 60000,
  })
  const outlets = useMemo(() => outletsQuery.data?.outlets ?? [], [outletsQuery.data])
  const defaultOutletId = useMemo(
    () => (outlets.find((o) => o.type === 'restaurant') ?? outlets[0])?.id ?? '',
    [outlets],
  )

  // map the API tickets onto the card model
  const orders: RoomServiceOrder[] = useMemo(() => {
    const statusOf = (s: string): RoomServiceOrder['status'] => {
      if (s === 'open') return 'received'
      if (s === 'in_progress' || s === 'ready') return 'preparing'
      if (s === 'served' || s === 'closed') return 'delivered'
      return 'cancelled' // cancelled | voided | refunded
    }
    return (rsQuery.data?.orders ?? []).map((o) => {
      const roomNumber = o.roomNumber ?? '—'
      const floor =
        o.roomFloor ?? ((roomNumber !== '—' ? Math.floor(parseInt(roomNumber, 10) / 100) : 0) || 0)
      return {
        id: o.id,
        roomNumber,
        floor,
        guestName: o.guestName || 'Guest',
        items: o.items
          .filter((i) => i.status !== 'voided')
          .map((i) => ({ name: i.name ?? 'Item', quantity: i.quantity, price: i.unitPrice })),
        status: statusOf(o.status),
        total: o.totalAmount,
        specialInstructions: o.notes ?? '',
        createdAt: o.createdAt,
        phone: o.guestPhone ?? '',
        reservationId: o.reservationId ?? undefined,
        posOrderId: o.id,
        folioId: o.folioId,
        paymentStatus: o.paymentStatus,
      }
    })
  }, [rsQuery.data])

  const [statusFilter, setStatusFilter] = useState('all')
  const [floorFilter, setFloorFilter] = useState('all')
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  // the ticket whose status mutation is in flight (disables its card buttons)
  const [pendingId, setPendingId] = useState<string | null>(null)

  const floors = useMemo(() => {
    const f = [...new Set(orders.map((o) => o.floor))].sort()
    return f
  }, [orders])

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false
      if (floorFilter !== 'all' && o.floor !== Number(floorFilter)) return false
      return true
    })
  }, [orders, statusFilter, floorFilter])

  // ─── Create Order Mutation (create_order — with the REQUIRED outletId) ──
  const createOrderMutation = useMutation({
    mutationFn: async (params: {
      outletId: string
      reservationId: string
      guestName: string
      guestPhone?: string
      items: { name: string; quantity: number; price: number }[]
      specialInstructions: string
    }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_order',
          orderType: 'room_service',
          outletId: params.outletId,
          reservationId: params.reservationId,
          guestName: params.guestName,
          ...(params.guestPhone ? { guestPhone: params.guestPhone } : {}),
          serverName: serverName?.trim() ? `Room Service — ${serverName.trim()}` : 'Room Service',
          notes: params.specialInstructions,
          items: params.items.map((i) => ({
            menuItemId: null, // local menu items don't have real DB IDs
            name: i.name,
            quantity: i.quantity,
            price: i.price,
          })),
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pos', pid, 'room-service'] })
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
    },
    onError: (e: Error) => {
      toast.error(e.message || 'Failed to place the order')
    },
  })

  // ─── Update Order Status Mutation ─────────────────────────────
  // preparing → in_progress · delivered → served · cancelled → voided.
  // 'voided' is NOT an update_order_status status (that action only takes
  // open/in_progress/ready/served) — the cancel path uses void_order, which
  // also voids the items, releases the table and writes the audit log.
  const updateStatusMutation = useMutation({
    mutationFn: async ({ posOrderId, status }: { posOrderId: string; status: string }) => {
      return apiFetch('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          status === 'voided'
            ? { action: 'void_order', orderId: posOrderId, reason: 'Cancelled from the Room Service view' }
            : { action: 'update_order_status', orderId: posOrderId, status },
        ),
      })
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ['pos', pid, 'room-service'] })
      queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      const actionLabels: Record<string, string> = {
        in_progress: 'Order is now being prepared',
        served: 'Order marked as delivered',
        voided: 'Order has been cancelled',
      }
      toast.success(actionLabels[vars.status] ?? 'Order updated')
    },
    onError: (e: Error) => {
      toast.error(e.message || 'Could not update the order')
    },
    onSettled: () => setPendingId(null),
  })

  // NOTE — no charge_to_room post on delivery: the folio charge happens at
  // SETTLEMENT (close_order with method 'room_charge'), so posting here
  // too would double-charge the guest. The card shows a "Folio" badge when
  // the ticket carries the folio link instead.

  const handleStatusChange = (id: string, newStatus: RoomServiceOrder['status']) => {
    const order = orders.find((o) => o.id === id)
    if (!order?.posOrderId) return
    const statusMap: Record<RoomServiceOrder['status'], string> = {
      received: 'open',
      preparing: 'in_progress',
      delivered: 'served',
      cancelled: 'voided',
    }
    setPendingId(order.posOrderId)
    updateStatusMutation.mutate({ posOrderId: order.posOrderId, status: statusMap[newStatus] })
  }

  const handleNewOrder = (order: Omit<RoomServiceOrder, 'id' | 'createdAt' | 'status' | 'total'> & { total: number; outletId: string }) => {
    // server-driven: the order is created through create_order and the
    // room-service query refetch brings it back — no optimistic local rows
    createOrderMutation.mutate(
      {
        outletId: order.outletId,
        reservationId: order.reservationId || '',
        guestName: order.guestName,
        guestPhone: order.phone || undefined,
        items: order.items,
        specialInstructions: order.specialInstructions,
      },
      {
        onSuccess: () => {
          toast.success(`Room service order placed for Room ${order.roomNumber}`)
          setNewOrderOpen(false)
        },
      },
    )
  }

  if ((isLoading && !guestsData) || (rsQuery.isLoading && !rsQuery.data)) {
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-10 w-40 rounded-md" />
          <Skeleton className="h-10 w-40 rounded-md" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          <Skeleton className="h-60 rounded-lg" />
          <Skeleton className="h-60 rounded-lg" />
        </div>
      </div>
    )
  }

  // error state — the live feed failed (DB / network); retry instead of an
  // empty-looking view that silently hides the room-service tickets
  if (rsQuery.isError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <XCircle className="h-10 w-10 text-muted-foreground/40" />
        <p className="text-sm text-muted-foreground">
          {(rsQuery.error as Error)?.message || 'Could not load room service orders'}
        </p>
        <Button size="sm" variant="outline" onClick={() => void rsQuery.refetch()}>
          Retry
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* Summary Cards */}
      <SummaryCards orders={orders} />

      {/* Filters & Actions */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <Filter className="h-3.5 w-3.5 text-muted-foreground" />
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-36 data-[size=default]:h-7 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="received">Received</SelectItem>
              <SelectItem value="preparing">Preparing</SelectItem>
              <SelectItem value="delivered">Delivered</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
          <Select value={floorFilter} onValueChange={setFloorFilter}>
            <SelectTrigger className="w-36 data-[size=default]:h-7 text-xs">
              <SelectValue placeholder="Floor" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Floors</SelectItem>
              {floors.map((f) => (
                <SelectItem key={f} value={String(f)}>Floor {f}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button className="ml-auto gap-1 text-[11px]" onClick={() => setNewOrderOpen(true)}>
          <Plus className="h-3.5 w-3.5" />
          New Room Service Order
        </Button>
      </div>

      {/* Floor Sections */}
      {filteredOrders.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <ClipboardCheck className="h-10 w-10 text-muted-foreground/40" />
          <p className="mt-2 text-sm text-muted-foreground">No room service orders match the selected filters</p>
        </div>
      ) : (
        floors
          .filter((f) => floorFilter === 'all' || f === Number(floorFilter))
          .map((floor) => {
            const floorOrders = filteredOrders.filter((o) => o.floor === floor)
            if (floorOrders.length === 0) return null
            return (
              <div key={floor} className="space-y-2">
                <div className="flex items-center gap-2">
                  <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                  <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
                    Floor {floor}
                  </h2>
                  <Badge variant="outline" className="text-[10px]">
                    {floorOrders.length} {floorOrders.length === 1 ? 'order' : 'orders'}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                  {floorOrders.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      onStatusChange={handleStatusChange}
                      folioLinked={!!order.folioId}
                      busy={pendingId === order.posOrderId}
                    />
                  ))}
                </div>
              </div>
            )
          })
      )}

      {/* New Order Dialog */}
      <NewOrderDialog
        open={newOrderOpen}
        onClose={() => setNewOrderOpen(false)}
        onSubmit={handleNewOrder}
        guests={inHouseGuests}
        outlets={outlets}
        defaultOutletId={defaultOutletId}
        isPending={createOrderMutation.isPending}
      />
    </div>
  )
}
