import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getSettingsMap, afterMutation } from '@/lib/cache'
import { notifyPosChanged } from '@/lib/realtime-broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

// ─── Types ──────────────────────────────────────────────────────
export interface TableItem {
  id: number
  seats: number
  status: 'available' | 'occupied' | 'reserved' | 'needs_cleaning'
  guestCount?: number
  orderId?: string
}

export interface MenuItem {
  id: string
  name: string
  price: number
  category: string
  allergens?: string[]
  available: boolean
  recipeId?: string | null
  recipe?: {
    id: string
    name: string
    servings: number
    costPerServing?: number
    totalCost?: number
  } | null
}

export interface OrderItem {
  id: string
  menuItemId: string
  name: string
  price: number
  quantity: number
  notes?: string
}

export interface Order {
  id: string
  tableId: number
  items: OrderItem[]
  status: string
  createdAt: string
  rush?: boolean
  station?: string
  guestName?: string
  specialInstructions?: string
}

export interface BarStool {
  id: number
  status: 'available' | 'occupied' | 'reserved'
  tabId?: string
  guestName?: string
}

export interface BarTab {
  id: string
  stoolId: number
  guestName: string
  items: OrderItem[]
  total: number
  openedAt: string
  status: 'open' | 'closed'
}

export interface SpaService {
  id: string
  name: string
  duration: number
  price: number
  category: string
}

export interface Therapist {
  id: string
  name: string
  specialties: string[]
  status: 'available' | 'busy' | 'break'
}

export interface SpaAppointment {
  id: string
  serviceId: string
  serviceName: string
  therapistId: string
  therapistName: string
  guestName: string
  startTime: string
  endTime: string
  status: string
  room: string
}

export interface BizService {
  id: string
  name: string
  category: string
  pricePerUnit: number
  unit: string
  description: string
}

export interface MeetingRoom {
  id: string
  name: string
  capacity: number
  hourlyRate: number
  status: string
}

export interface ActiveRental {
  id: string
  serviceId: string
  serviceName: string
  guestName: string
  roomNumber: string
  startedAt: string
  estimatedEnd: string
  charges: number
}

export interface KitchenTicket {
  id: string
  orderId: string
  tableId: number
  items: { name: string; quantity: number }[]
  station: string
  status: string
  rush: boolean
  specialInstructions?: string
  createdAt: string
  completedAt?: string
}

export interface PosStats {
  openTables: number
  totalCovers: number
  revenueToday: number
  openOrders: number
  completedOrders: number
}

// ─── GET Handler ─────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
  const propertyId = await resolvePropertyId(request)
  const { searchParams } = new URL(request.url)
  const section = searchParams.get('section') ?? 'all'

  // NOTE: POS data is intentionally NOT server-cached (getOrSet removed).
  // The floor plan / order panel / kitchen display must reflect every
  // mutation immediately (add item, open/close order, table status).
  // A shared 60s cache served stale data for up to a minute after edits.
  const data = await (async () => {
  const result: Record<string, unknown> = {}

  // ─── Pre-fetch all outlets grouped by type (used by multiple sections) ───
  const menuItemsInclude = {
    include: {
      recipe: {
        include: {
          ingredients: {
            include: { inventoryItem: true },
          },
        },
      },
    },
  }
  const allOutlets = await db.outlet.findMany({
    where: { propertyId, active: true },
    include: { menuItems: menuItemsInclude },
    orderBy: { name: 'asc' },
  })

  const restaurantOutlets = allOutlets.filter((o) => o.type === 'restaurant')
  const barOutlets = allOutlets.filter((o) => o.type === 'bar')
  const spaOutlets = allOutlets.filter((o) => o.type === 'spa')
  const bizCenterOutlets = allOutlets.filter((o) => o.type === 'business_center')

  const restaurantOutletIds = restaurantOutlets.map((o) => o.id)
  const barOutletIds = barOutlets.map((o) => o.id)
  const spaOutletIds = spaOutlets.map((o) => o.id)
  const bizCenterOutletIds = bizCenterOutlets.map((o) => o.id)

  // ─── Restaurant section ───
  if (section === 'all' || section === 'restaurant') {
    // Menu items from restaurant outlets
    const menuItems: MenuItem[] = restaurantOutlets.flatMap((o) =>
      o.menuItems.map((m) => {
        const recipeData = m.recipe ? {
          id: m.recipe.id,
          name: m.recipe.name,
          servings: m.recipe.servings,
          totalCost: m.recipe.ingredients.reduce((sum, ri) => sum + ri.quantity * (ri.inventoryItem?.unitCost ?? 0), 0),
        } : null
        return {
          id: m.id,
          name: m.name,
          price: m.price,
          category: m.category,
          available: m.available,
          allergens: m.allergens ? JSON.parse(m.allergens) : undefined,
          recipeId: m.recipeId,
          recipe: recipeData ? {
            ...recipeData,
            costPerServing: recipeData.totalCost / (m.recipe!.servings || 1),
          } : null,
        }
      })
    )

    // Active orders for restaurant outlets
    const activeOrders = await db.posOrder.findMany({
      where: { propertyId, outletId: { in: restaurantOutletIds }, status: { notIn: ['closed', 'voided'] } },
      include: { items: { include: { menuItem: { select: { name: true, category: true } } } }, outlet: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    })

    const orders: Order[] = activeOrders.map((o) => ({
      id: o.id,
      // ?? 0 (not || 1): orders without a table (e.g. room-service style
      // orders on a restaurant outlet) must never attach to table 1 —
      // table 0 doesn't exist in the floor plan, so the panel simply won't
      // match them, while the floor plan keeps showing table 1 as available.
      tableId: o.tableNumber ?? 0,
      items: o.items
        .filter((i) => i.status !== 'voided')
        .map((i) => ({
          id: i.id,
          menuItemId: i.menuItemId,
          name: i.menuItem?.name || 'Unknown',
          price: i.unitPrice,
          quantity: i.quantity,
          notes: i.notes || undefined,
        })),
      status: o.status,
      createdAt: o.createdAt.toISOString(),
      station: 'hot_kitchen',
      guestName: o.serverName || (o.tableNumber != null ? `Table ${o.tableNumber}` : 'No table'),
    }))

    // Build table layout: static floor plan + dynamic order status
    // Static floor plan ensures tables are always visible even with no orders
    const FLOOR_PLAN_TABLES = [
      { id: 1, seats: 4 }, { id: 2, seats: 2 }, { id: 3, seats: 4 }, { id: 4, seats: 6 },
      { id: 5, seats: 2 }, { id: 6, seats: 4 }, { id: 7, seats: 4 }, { id: 8, seats: 2 },
      { id: 9, seats: 6 }, { id: 10, seats: 4 }, { id: 11, seats: 2 }, { id: 12, seats: 4 },
    ]
    const occupiedMap = new Map<number, { id: string; guestCount: number }>()
    for (const o of activeOrders) {
      if (o.tableNumber != null) {
        occupiedMap.set(o.tableNumber, { id: o.id, guestCount: o.guestCount })
      }
    }
    // Merge static floor plan with any additional table numbers from orders
    const allTableNumbers = new Set(FLOOR_PLAN_TABLES.map(t => t.id))
    for (const o of activeOrders) {
      if (o.tableNumber != null) allTableNumbers.add(o.tableNumber)
    }
    const tables: TableItem[] = Array.from(allTableNumbers).sort((a, b) => a - b).map((tn) => {
      const occupied = occupiedMap.get(tn)
      const floorPlanEntry = FLOOR_PLAN_TABLES.find(t => t.id === tn)
      if (occupied) {
        return {
          id: tn,
          seats: occupied.guestCount || floorPlanEntry?.seats || 4,
          status: 'occupied' as const,
          guestCount: occupied.guestCount,
          orderId: occupied.id,
        }
      }
      return { id: tn, seats: floorPlanEntry?.seats || 4, status: 'available' as const }
    })

    // Guest reservations (in-house guests)
    const guestReservations = await db.reservation.findMany({
      where: { propertyId, status: 'checked_in' },
      include: {
        guest: { select: { firstName: true, lastName: true } },
        room: { select: { number: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    const formattedGuestReservations = guestReservations.map((r) => ({
      id: r.id,
      guestName: r.guest
        ? `${r.guest.firstName} ${r.guest.lastName}`
        : 'Unknown Guest',
      roomNumber: r.room?.number || '—',
    }))

    result.tables = tables
    result.menuItems = menuItems
    result.orders = orders
    result.guestReservations = formattedGuestReservations
    result.outlets = restaurantOutlets.map(o => ({ id: o.id, name: o.name, type: o.type }))
  }

  // ─── Bar section ───
  if (section === 'all' || section === 'bar') {
    const barMenuItems: MenuItem[] = barOutlets.flatMap((o) =>
      o.menuItems.map((m) => {
        const recipeData = m.recipe ? {
          id: m.recipe.id,
          name: m.recipe.name,
          servings: m.recipe.servings,
          totalCost: m.recipe.ingredients.reduce((sum, ri) => sum + ri.quantity * (ri.inventoryItem?.unitCost ?? 0), 0),
        } : null
        return {
          id: m.id,
          name: m.name,
          price: m.price,
          category: m.category,
          available: m.available,
          allergens: m.allergens ? JSON.parse(m.allergens) : undefined,
          recipeId: m.recipeId,
          recipe: recipeData ? {
            ...recipeData,
            costPerServing: recipeData.totalCost / (m.recipe!.servings || 1),
          } : null,
        }
      })
    )

    // Active bar orders represent occupied stools
    const activeBarOrders = await db.posOrder.findMany({
      where: { propertyId, outletId: { in: barOutletIds }, status: { notIn: ['closed', 'voided'] } },
      include: {
        items: { include: { menuItem: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    })

    // Determine stool count from all historical bar orders with tableNumber
    const allBarOrders = await db.posOrder.findMany({
      where: { propertyId, outletId: { in: barOutletIds }, tableNumber: { not: null } },
      select: { tableNumber: true },
      distinct: ['tableNumber'],
      orderBy: { tableNumber: 'asc' },
    })
    const allStoolNumbers = allBarOrders.map((o) => o.tableNumber!)
    const maxStoolNumber = allStoolNumbers.length > 0 ? Math.max(...allStoolNumbers) : 0

    // Map active orders to their stool numbers
    const orderToStool = new Map<string, number>()
    for (const order of activeBarOrders) {
      if (order.tableNumber != null) {
        orderToStool.set(order.id, order.tableNumber)
      }
    }
    // For orders without tableNumber, assign sequential stool numbers starting after max used
    let nextStool = maxStoolNumber + 1
    for (const order of activeBarOrders) {
      if (order.tableNumber == null) {
        orderToStool.set(order.id, nextStool++)
      }
    }

    const totalStoolCount = Math.max(maxStoolNumber, nextStool - 1, 0)
    const barStools: BarStool[] = []
    for (let i = 1; i <= totalStoolCount; i++) {
      const activeOrder = activeBarOrders.find((o) => orderToStool.get(o.id) === i)
      if (activeOrder) {
        barStools.push({
          id: i,
          status: 'occupied',
          tabId: activeOrder.id,
          guestName: activeOrder.serverName || `Guest ${i}`,
        })
      } else {
        barStools.push({ id: i, status: 'available' })
      }
    }

    // Build bar tabs from active orders
    const barTabs: BarTab[] = activeBarOrders.map((o) => {
      const stoolId = orderToStool.get(o.id) || 1
      return {
        id: o.id,
        stoolId,
        guestName: o.serverName || `Guest ${stoolId}`,
        items: o.items.map((i) => ({
          id: i.id,
          menuItemId: i.menuItemId,
          name: i.menuItem?.name || 'Unknown',
          price: i.unitPrice,
          quantity: i.quantity,
          notes: i.notes || undefined,
        })),
        total: o.totalAmount,
        openedAt: o.createdAt.toISOString(),
        status: 'open' as const,
      }
    })

    result.barStools = barStools
    result.barTabs = barTabs.filter((t) => t.status === 'open')
    result.barMenuItems = barMenuItems
    result.outlets = barOutlets.map(o => ({ id: o.id, name: o.name, type: o.type }))
  }

  // ─── Spa section ───
  if (section === 'all' || section === 'spa') {
    // Spa services from menu items
    const spaServices: SpaService[] = spaOutlets.flatMap((o) =>
      o.menuItems.map((m) => ({
        id: m.id,
        name: m.name,
        duration: 60, // default since MenuItem has no duration field
        price: m.price,
        category: m.category,
      }))
    )

    // Therapists from Employee records in Spa department
    const therapists = await db.employee.findMany({
      where: { propertyId, department: { contains: 'Spa' }, status: 'active' },
      orderBy: { firstName: 'asc' },
    })
    const formattedTherapists: Therapist[] = therapists.map((e) => ({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`,
      specialties: [e.position || 'general'],
      status: 'available' as const,
    }))

    // Spa appointments from active PosOrders for spa outlets
    const activeSpaOrders = await db.posOrder.findMany({
      where: {
        propertyId,
        outletId: { in: spaOutletIds },
        status: { in: ['open', 'in_progress'] },
      },
      include: {
        items: { include: { menuItem: { select: { name: true } } } },
        outlet: { select: { name: true, location: true } },
      },
      orderBy: { createdAt: 'asc' },
    })
    const spaAppointments: SpaAppointment[] = activeSpaOrders.map((o) => {
      const firstItem = o.items[0]
      return {
        id: o.id,
        serviceId: firstItem?.menuItemId || '',
        serviceName: firstItem?.menuItem?.name || 'Spa Service',
        therapistId: '',
        therapistName: o.serverName || '',
        guestName: o.serverName || 'Guest',
        startTime: o.createdAt.toISOString(),
        endTime: new Date(o.createdAt.getTime() + 60 * 60000).toISOString(),
        status: o.status === 'in_progress' ? 'in_progress' : 'scheduled',
        room: o.outlet?.location || o.outlet?.name || 'Spa Room',
      }
    })

    // Mark therapists as busy if they are assigned to an active appointment
    for (const apt of spaAppointments) {
      if (apt.therapistName) {
        const therapist = formattedTherapists.find((t) => t.name === apt.therapistName)
        if (therapist) {
          therapist.status = 'busy'
        }
      }
    }

    result.spaServices = spaServices
    result.therapists = formattedTherapists
    result.appointments = spaAppointments
    result.outlets = spaOutlets.map(o => ({ id: o.id, name: o.name, type: o.type }))
  }

  // ─── Business Center section ───
  if (section === 'all' || section === 'business-center') {
    // All business center menu items as services
    const bizServices: BizService[] = bizCenterOutlets.flatMap((o) =>
      o.menuItems.map((m) => ({
        id: m.id,
        name: m.name,
        category: m.category,
        pricePerUnit: m.price,
        unit: m.category === 'printing' ? 'page' : m.category === 'calls' ? 'minute' : m.category === 'courier' ? 'delivery' : 'hour',
        description: '',
      }))
    )

    // Meeting rooms from business center menu items with category 'meeting_room'
    const meetingRoomItems = bizCenterOutlets.flatMap((o) =>
      o.menuItems.filter((m) => m.category === 'meeting_room')
    )
    // Get active orders for meeting room items to determine status
    const meetingRoomOrderIds = new Set<string>()
    const activeBizOrders = await db.posOrder.findMany({
      where: { propertyId, outletId: { in: bizCenterOutletIds }, status: { notIn: ['closed', 'voided'] } },
      include: { items: { select: { menuItemId: true } } },
    })
    for (const order of activeBizOrders) {
      for (const item of order.items) {
        if (meetingRoomItems.some((m) => m.id === item.menuItemId)) {
          meetingRoomOrderIds.add(item.menuItemId)
        }
      }
    }
    const meetingRooms: MeetingRoom[] = meetingRoomItems.map((m) => ({
      id: m.id,
      name: m.name,
      capacity: 8, // default since MenuItem has no capacity field
      hourlyRate: m.price,
      status: meetingRoomOrderIds.has(m.id) ? 'occupied' : 'available',
    }))

    // Active rentals from open business center orders (excluding meeting rooms)
    const rentalOrders = activeBizOrders.filter((o) =>
      o.items.some((item) => !meetingRoomItems.some((m) => m.id === item.menuItemId))
    )
    // Enrich with reservation info for guest name and room number
    const rentalReservationIds = rentalOrders
      .map((o) => o.reservationId)
      .filter((id): id is string => id != null)
    const rentalReservations = rentalReservationIds.length > 0
      ? await db.reservation.findMany({
          where: { propertyId, id: { in: rentalReservationIds } },
          include: {
            guest: { select: { firstName: true, lastName: true } },
            room: { select: { number: true } },
          },
        })
      : []
    const reservationMap = new Map(rentalReservations.map((r) => [r.id, r]))

    // Build a lookup for menu item names across all biz center outlets
    const allBizMenuItems = bizCenterOutlets.flatMap((o) => o.menuItems)
    const menuItemLookup = new Map(allBizMenuItems.map((m) => [m.id, m]))

    const activeRentals: ActiveRental[] = rentalOrders.map((o) => {
      const firstNonMeetingItem = o.items.find(
        (item) => !meetingRoomItems.some((m) => m.id === item.menuItemId)
      )
      const res = o.reservationId ? reservationMap.get(o.reservationId) : null
      const serviceMenuItem = firstNonMeetingItem ? menuItemLookup.get(firstNonMeetingItem.menuItemId) : null
      return {
        id: o.id,
        serviceId: firstNonMeetingItem?.menuItemId || '',
        serviceName: serviceMenuItem?.name || 'Service',
        guestName: res?.guest
          ? `${res.guest.firstName} ${res.guest.lastName}`
          : o.serverName || 'Guest',
        roomNumber: res?.room?.number || '—',
        startedAt: o.createdAt.toISOString(),
        estimatedEnd: new Date(o.createdAt.getTime() + 60 * 60000).toISOString(),
        charges: o.totalAmount,
      }
    })

    result.bizServices = bizServices
    result.meetingRooms = meetingRooms
    result.activeRentals = activeRentals
    result.outlets = bizCenterOutlets.map(o => ({ id: o.id, name: o.name, type: o.type }))
  }

  // ─── Kitchen Display section ───
  if (section === 'all' || section === 'kitchen-display') {
    // Kitchen tickets from OrderItems with pending/preparing/ready status
    // for restaurant and bar outlets
    const fAndBOutletIds = [...restaurantOutletIds, ...barOutletIds]
    const kitchenOrderItems = await db.orderItem.findMany({
      where: {
        status: { in: ['pending', 'preparing', 'ready'] },
        order: {
          propertyId,
          outletId: { in: fAndBOutletIds },
          status: { notIn: ['closed', 'voided'] },
        },
      },
      include: {
        order: {
          include: {
            outlet: { select: { type: true, name: true } },
          },
        },
        menuItem: { select: { name: true, category: true } },
      },
      orderBy: { createdAt: 'asc' },
    })

    // Group items by orderId to form tickets
    const ticketMap = new Map<string, (typeof kitchenOrderItems)[number][]>()
    for (const item of kitchenOrderItems) {
      const existing = ticketMap.get(item.orderId) || []
      existing.push(item)
      ticketMap.set(item.orderId, existing)
    }

    const kitchenTickets: KitchenTicket[] = []
    for (const [orderId, items] of ticketMap) {
      const order = items[0].order
      const station = order.outlet?.type === 'bar' ? 'bar' : 'hot_kitchen'
      // Check if any item has notes containing 'rush' or 'urgent'
      const isRush = items.some(
        (i) => i.notes?.toLowerCase().includes('rush') || i.notes?.toLowerCase().includes('urgent')
      )
      const specialNotes = items
        .map((i) => i.notes)
        .filter((n): n is string => n != null && n.length > 0 && !n.toLowerCase().includes('rush') && !n.toLowerCase().includes('urgent'))
        .join('; ') || undefined

      kitchenTickets.push({
        id: `KT-${orderId.slice(0, 8)}`,
        orderId,
        tableId: order.tableNumber ?? 0,
        items: items.map((i) => ({
          name: i.menuItem?.name || 'Unknown',
          quantity: i.quantity,
        })),
        station,
        status: items[0].status,
        rush: isRush,
        specialInstructions: specialNotes,
        createdAt: items[0].createdAt.toISOString(),
      })
    }

    result.kitchenTickets = kitchenTickets
  }

  // ─── Order History section ───
  if (section === 'order-history') {
    const dateFilter = searchParams.get('date')
    const statusFilter = searchParams.get('status') ?? 'all'

    const today = new Date()
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())

    // Build where clause
    const where: Record<string, unknown> = { propertyId }
    if (dateFilter) {
      const filterDate = new Date(dateFilter)
      const filterStart = new Date(filterDate.getFullYear(), filterDate.getMonth(), filterDate.getDate())
      const filterEnd = new Date(filterDate.getFullYear(), filterDate.getMonth(), filterDate.getDate(), 23, 59, 59, 999)
      where.createdAt = { gte: filterStart, lte: filterEnd }
    }
    if (statusFilter !== 'all') {
      where.status = statusFilter
    }

    const historyOrders = await db.posOrder.findMany({
      where,
      include: {
        items: {
          include: { menuItem: { select: { name: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    const formattedOrders = historyOrders.map((o) => {
      const subtotal = o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
      return {
        id: o.id,
        tableId: o.tableNumber,
        items: o.items.map((i) => ({
          id: i.id,
          name: i.menuItem?.name || 'Unknown',
          price: i.unitPrice,
          quantity: i.quantity,
          notes: i.notes || undefined,
        })),
        itemCount: o.items.length,
        subtotal,
        taxAmount: o.taxAmount,
        discountAmount: o.discountAmount,
        totalAmount: o.totalAmount,
        status: o.status,
        paymentStatus: o.paymentStatus,
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      }
    })

    // Stats (always for today)
    const allTodayOrders = await db.posOrder.findMany({
      where: { propertyId, createdAt: { gte: todayStart } },
    })
    const todayClosed = allTodayOrders.filter((o) => o.status === 'closed')
    const todayRevenue = todayClosed.reduce((s, o) => s + o.totalAmount, 0)
    const todayVoided = allTodayOrders.filter((o) => o.status === 'voided')

    result.orders = formattedOrders
    result.stats = {
      todayOrders: allTodayOrders.length,
      todayRevenue,
      avgOrderValue: todayClosed.length > 0 ? Math.round(todayRevenue / todayClosed.length) : 0,
      voidCount: todayVoided.length,
    }

    return result
  }

  // ─── Compute stats from DB ───
  const today = new Date()
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())

  const [allOrders, todayOrders] = await Promise.all([
    db.posOrder.findMany({ where: { propertyId } }),
    db.posOrder.findMany({ where: { propertyId, createdAt: { gte: todayStart } } }),
  ])

  const openOrders = allOrders.filter((o) => o.status !== 'closed' && o.status !== 'voided')
  const completedOrders = allOrders.filter((o) => o.status === 'closed')
  const revenueToday = todayOrders
    .filter((o) => o.status === 'closed')
    .reduce((sum, o) => sum + o.totalAmount, 0)
  const totalCovers = openOrders.reduce((sum, o) => sum + o.guestCount, 0)

  // Count occupied restaurant tables from DB
  const occupiedTableCount = await db.posOrder.groupBy({
    by: ['tableNumber'],
    where: {
      outletId: { in: restaurantOutletIds },
      tableNumber: { not: null },
      status: { notIn: ['closed', 'voided'] },
    },
  })

  result.stats = {
    openTables: occupiedTableCount.length,
    totalCovers,
    revenueToday,
    openOrders: openOrders.length,
    completedOrders: completedOrders.length,
  }

  return result
  })()

  // noCache — the browser must always revalidate POS data so React Query
  // refetches (polling + realtime invalidation) hit the server and get
  // fresh data instead of a max-age/SWR-cached stale response.
  return cachedJson(data, request, { noCache: true })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('[pos] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch POS data', 500, msg.substring(0, 300))
  }
}

// ─── POST Handler - Create Order ────────────────────────────────
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    // ─── Fetch system settings ─────────────────────────────
    const sMap = await getSettingsMap()
    const taxRateDecimal = ((sMap.taxRate as number) || NEPAL_VAT_RATE) / 100

    const body = await request.json()
    const { action, outletId, tableNumber, items, guestCount, serverName, guestName, rush, specialInstructions } = body

    if (action === 'create_order') {
      // ── Dedup guard ────────────────────────────────────────────
      // If an open order already exists for the same table + outlet,
      // REUSE it instead of creating another one. Retries (slow networks,
      // cold-start delays, double clicks, two terminals) must never stack
      // duplicate open orders on the same table.
      const existingOpen = tableNumber != null
        ? await db.posOrder.findFirst({
            where: {
              propertyId,
              outletId: outletId || null,
              tableNumber,
              status: { notIn: ['closed', 'voided'] },
            },
            orderBy: { createdAt: 'desc' },
          })
        : null

      const order = existingOpen ?? await db.posOrder.create({
        data: {
          propertyId,
          outletId: outletId || null,
          tableNumber: tableNumber ?? null,
          guestCount: guestCount || 1,
          serverName: serverName || null,
          status: 'open',
          totalAmount: 0,
          taxAmount: 0,
        },
      })

      // Create order items — batch fetch menu prices, then createMany
      let totalAmount = 0
      if (items && Array.isArray(items)) {
        // Batch fetch all menu items
        const menuItemIds = items.map(i => i.menuItemId).filter(Boolean)
        const menuItems = menuItemIds.length > 0
          ? await db.menuItem.findMany({ where: { id: { in: menuItemIds } }, select: { id: true, price: true } })
          : []
        const priceMap = new Map(menuItems.map(m => [m.id, m.price]))

        const orderItemsData = items.map(item => {
          const qty = item.quantity || 1
          const unitPrice = item.price || priceMap.get(item.menuItemId) || 0
          const itemTotal = unitPrice * qty
          totalAmount += itemTotal
          return {
            orderId: order.id,
            menuItemId: item.menuItemId,
            quantity: qty,
            unitPrice,
            totalPrice: itemTotal,
            status: 'pending' as const,
            notes: item.notes || null,
            propertyId,
          }
        })

        if (orderItemsData.length > 0) {
          await db.orderItem.createMany({ data: orderItemsData })
        }
      }

      // Update order totals
      const updated = await db.posOrder.update({
        where: { id: order.id },
        data: { totalAmount, taxAmount: Math.round(totalAmount * taxRateDecimal) },
      })

      notifyPosChanged(propertyId, 'create_order', { orderId: order.id, tableNumber })
      afterMutation('pos')
      return NextResponse.json(updated, { status: 201, headers: clearCacheHeaders() })
    }

    if (action === 'close_order') {
      const { orderId: closeOrderId, paymentMethod, paymentAmount } = body
      const existingOrder = await db.posOrder.findUnique({
        where: { id: closeOrderId },
        include: { items: { include: { menuItem: true } } },
      })
      if (!existingOrder) {
        return cachedError('Order not found', 404)
      }

      // ── Inventory stock decrement ───────────────────────────────
      // For each order item, find matching InventoryItem by menu item name
      // and decrement stock. If stock would go below 0, reject the order.
      const stockErrors: string[] = []
      const stockUpdates: { inventoryItemId: string; menuItemName: string; qty: number; currentStock: number }[] = []

      for (const orderItem of existingOrder.items) {
        if (orderItem.status === 'voided') continue // skip voided items
        const menuItemName = orderItem.menuItem?.name || ''
        if (!menuItemName) continue

        // Find inventory item by name match (case-insensitive)
        const invItem = await db.inventoryItem.findFirst({
          where: { name: { equals: menuItemName }, active: true },
        })
        if (!invItem) continue // no matching inventory item — skip

        const newStock = invItem.currentStock - orderItem.quantity
        if (newStock < 0) {
          stockErrors.push(`${menuItemName}: need ${orderItem.quantity}, have ${invItem.currentStock} ${invItem.unit}`)
        } else {
          stockUpdates.push({
            inventoryItemId: invItem.id,
            menuItemName,
            qty: orderItem.quantity,
            currentStock: invItem.currentStock,
          })
        }
      }

      if (stockErrors.length > 0) {
        return cachedError(`Insufficient stock: ${stockErrors.join('; ')}`, 400)
      }

      // Apply stock decrements + create audit trail StockMovements
      for (const su of stockUpdates) {
        await db.inventoryItem.update({
          where: { id: su.inventoryItemId },
          data: { currentStock: { decrement: su.qty } },
        })
        await db.stockMovement.create({
          data: {
            inventoryItemId: su.inventoryItemId,
            type: 'sale',
            quantity: -su.qty,
            reference: closeOrderId,
            notes: `POS sale — ${su.menuItemName} (order ${closeOrderId.slice(-8)})`,
            propertyId,
          },
        })
      }

      const finalAmount = paymentAmount || existingOrder.totalAmount
      const isRoomCharge = existingOrder.folioId != null && existingOrder.paymentStatus !== 'paid'
      const updated = await db.posOrder.update({
        where: { id: closeOrderId },
        data: {
          status: 'closed',
          paymentStatus: isRoomCharge ? 'room_charge' : 'paid',
          // Store payment method in serverName if empty, or append as JSON
          serverName: existingOrder.serverName
            ? JSON.stringify({ guestName: existingOrder.serverName, paymentMethod: paymentMethod || (isRoomCharge ? 'room_charge' : 'cash') })
            : paymentMethod || (isRoomCharge ? 'room_charge' : 'cash'),
        },
      })
      notifyPosChanged(propertyId, 'close_order', { orderId: closeOrderId, paymentMethod, finalAmount })
      afterMutation('pos')
      afterMutation('inventory')

      // Auto-post POS revenue to journal (fire-and-forget)
      // For room charges: DR Accounts Receivable, CR Revenue (via postPosRoomCharge)
      // For cash/card payments: DR Cash, CR Revenue (via postPosRevenue)
      const outlet = await db.outlet.findUnique({ where: { id: existingOrder.outletId }, select: { name: true, code: true } })
      const taxAmt = existingOrder.taxAmount || 0
      const netAmt = (finalAmount || existingOrder.totalAmount) - taxAmt
      const postedBy = auth ? `${auth.user.firstName} ${auth.user.lastName}` : 'System'

      if (isRoomCharge && existingOrder.folioId) {
        // Room charge: post DR AR, CR Revenue
        const { postPosRoomCharge } = await import('@/lib/accounting/auto-post')
        postPosRoomCharge({
          orderId: closeOrderId,
          folioId: existingOrder.folioId,
          outletName: outlet?.name || 'Unknown',
          outletCode: outlet?.code || undefined,
          amount: netAmt,
          taxAmount: taxAmt,
          postedBy,
        }).catch(() => {})
      } else {
        // Cash payment: post DR Cash, CR Revenue
        const { postPosRevenue } = await import('@/lib/accounting/auto-post')
        postPosRevenue({
          orderId: closeOrderId,
          outletName: outlet?.name || 'Unknown',
          outletCode: outlet?.code || undefined,
          amount: netAmt,
          taxAmount: taxAmt,
          postedBy,
        }).catch(() => {})
      }

      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'add_item') {
      const { orderId: addItemOrderId, menuItemId, quantity } = body
      const qty = quantity || 1
      const menuItem = await db.menuItem.findUnique({ where: { id: menuItemId } })
      if (!menuItem) {
        return cachedError('Menu item not found', 404)
      }
      const itemTotal = menuItem.price * qty
      await db.orderItem.create({
        data: {
          orderId: addItemOrderId,
          menuItemId,
          quantity: qty,
          unitPrice: menuItem.price,
          totalPrice: itemTotal,
          status: 'pending',
          propertyId,
        },
      })
      // Recalculate order totals
      const allItems = await db.orderItem.findMany({ where: { orderId: addItemOrderId, status: { not: 'voided' } } })
      const newTotal = allItems.reduce((s, i) => s + i.totalPrice, 0)
      const updated = await db.posOrder.update({
        where: { id: addItemOrderId },
        data: {
          totalAmount: newTotal,
          taxAmount: Math.round(newTotal * taxRateDecimal),
        },
      })
      notifyPosChanged(propertyId, 'add_item', { orderId: addItemOrderId, menuItemId, quantity: qty })
      afterMutation('pos')
      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'update_item_qty') {
      const { itemId: updateItemId, quantity: newQty } = body
      if (!updateItemId || !newQty || newQty < 1) {
        return cachedError('Valid itemId and quantity required', 400)
      }
      const existingItem = await db.orderItem.findUnique({
        where: { id: updateItemId },
        include: { order: true },
      })
      if (!existingItem) {
        return cachedError('Order item not found', 404)
      }
      if (existingItem.status === 'voided') {
        return cachedError('Cannot update voided item', 400)
      }
      const itemTotal = existingItem.unitPrice * newQty
      await db.orderItem.update({
        where: { id: updateItemId },
        data: { quantity: newQty, totalPrice: itemTotal },
      })
      // Recalculate order totals
      const allItems = await db.orderItem.findMany({ where: { orderId: existingItem.orderId, status: { not: 'voided' } } })
      const newTotal = allItems.reduce((s, i) => s + i.totalPrice, 0)
      const updated = await db.posOrder.update({
        where: { id: existingItem.orderId },
        data: { totalAmount: newTotal, taxAmount: Math.round(newTotal * taxRateDecimal) },
      })
      notifyPosChanged(propertyId, 'update_item_qty', { itemId: updateItemId, quantity: newQty })
      afterMutation('pos')
      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'update_item_status') {
      const { itemId, status: itemStatus } = body
      const updated = await db.orderItem.update({
        where: { id: itemId },
        data: { status: itemStatus },
      })
      notifyPosChanged(propertyId, 'update_item_status', { itemId, status: itemStatus })
      afterMutation('pos')
      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'update_order_status') {
      const { orderId, status } = body
      const updated = await db.posOrder.update({
        where: { id: orderId },
        data: { status },
      })
      notifyPosChanged(propertyId, 'update_order_status', { orderId, status })
      afterMutation('pos')
      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'apply_discount') {
      const { orderId: discOrderId, discountType: discType, discountValue: discValue, reason: discReason } = body

      const existingOrder = await db.posOrder.findUnique({
        where: { id: discOrderId },
        include: { items: true },
      })

      if (!existingOrder) {
        return cachedError('Order not found', 404)
      }

      const subtotal = existingOrder.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
      const discountAmount = Math.min(discValue, subtotal)
      const taxableAmount = subtotal - discountAmount
      const taxAmount = Math.round(taxableAmount * taxRateDecimal)
      const totalAmount = taxableAmount + taxAmount

      const updated = await db.posOrder.update({
        where: { id: discOrderId },
        data: {
          discountAmount,
          taxAmount,
          totalAmount,
        },
      })

      notifyPosChanged(propertyId, 'apply_discount', { orderId: discOrderId, discountAmount })
      afterMutation('pos')
      return NextResponse.json(updated, { headers: clearCacheHeaders() })
    }

    if (action === 'split_bill') {
      const { orderId: splitOrderId, assignments: splitAssignments, splitSubtotals } = body

      const existingOrder = await db.posOrder.findUnique({ where: { id: splitOrderId } })
      if (!existingOrder) {
        return cachedError('Order not found', 404)
      }

      // Store split bill info as a special order item note
      const splitInfo = JSON.stringify({
        type: 'split_bill',
        assignments: splitAssignments,
        splitSubtotals,
        createdAt: new Date().toISOString(),
      })

      await db.orderItem.create({
        data: {
          orderId: splitOrderId,
          menuItemId: '',
          quantity: 0,
          unitPrice: 0,
          totalPrice: 0,
          status: 'served',
          notes: splitInfo,
          propertyId,
        },
      })

      notifyPosChanged(propertyId, 'split_bill', { orderId: splitOrderId })
      afterMutation('pos')
      return NextResponse.json({ success: true, orderId: splitOrderId, splitSubtotals }, { headers: clearCacheHeaders() })
    }

    if (action === 'charge_to_room') {
      const { reservationId, amount, description, orderId: chargeOrderId } = body

      // Find folio for this reservation
      let folio = await db.folio.findFirst({
        where: { reservationId },
        include: { guest: { select: { firstName: true, lastName: true } } },
      })
      if (!folio) {
        const reservation = await db.reservation.findUnique({ where: { id: reservationId }, select: { guestId: true } })
        if (!reservation) {
          return cachedError('Reservation not found', 404)
        }
        folio = await db.folio.create({ data: { reservationId, guestId: reservation.guestId, propertyId } })
        // Re-fetch with guest info
        folio = await db.folio.findUnique({
          where: { id: folio.id },
          include: { guest: { select: { firstName: true, lastName: true } } },
        })
      }

      // Post charge to folio
      const taxAmt = Math.round(amount * taxRateDecimal)
      const folioTxn = await db.folioTransaction.create({
        data: {
          folioId: folio!.id,
          transactionType: 'f_and_b',
          description: description || 'Restaurant charge to room',
          amount,
          taxAmount: taxAmt,
          totalAmount: amount + taxAmt,
          quantity: 1,
          outlet: 'Restaurant',
          postedBy: 'POS',
          reference: chargeOrderId || null,
          propertyId,
        },
      })

      // Link POS order to folio if orderId provided
      if (chargeOrderId) {
        await db.posOrder.update({
          where: { id: chargeOrderId },
          data: { folioId: folio!.id, reservationId, paymentStatus: 'room_charge' },
        }).catch(() => {})
      }

      // Recalculate folio balance
      const [allCharges, allPayments] = await Promise.all([
        db.folioTransaction.findMany({ where: { folioId: folio!.id }, select: { totalAmount: true } }),
        db.folioPayment.findMany({ where: { folioId: folio!.id }, select: { amount: true } }),
      ])
      const newBalance = allCharges.reduce((s, c) => s + c.totalAmount, 0) - allPayments.reduce((s, p) => s + p.amount, 0)
      await db.folio.update({ where: { id: folio!.id }, data: { balance: newBalance } })

      // Update reservation totals
      await db.reservation.update({
        where: { id: reservationId },
        data: { totalAmount: { increment: amount + taxAmt } },
      }).catch(() => {})

      afterMutation('folio')
      afterMutation('reservations')
      notifyPosChanged(propertyId, 'charge_to_room', { folioId: folio!.id, amount, reservationId })

      // Auto-post to accounting: DR Accounts Receivable, CR Revenue (fire-and-forget)
      const { postFolioCharge } = await import('@/lib/accounting/auto-post')
      const guestName = folio!.guest ? `${folio!.guest.firstName} ${folio!.guest.lastName}`.trim() : 'Guest'
      const postedBy = auth ? `${auth.user.firstName} ${auth.user.lastName}` : 'System'
      postFolioCharge({
        folioId: folio!.id,
        guestName,
        transactionType: 'f_and_b',
        amount,
        taxAmount: taxAmt,
        description: description || 'Restaurant charge to room',
        outlet: 'Restaurant',
        postedBy,
      }).then(async (result) => {
        // Store journal entry link on the folio transaction for future void tracking
        if (result !== undefined) {
          // The postFolioCharge returns void, but the journal entry is created
          // We'll track via sourceModule/sourceId on the journal entry
        }
      }).catch(() => {})

      return NextResponse.json({ success: true, folioId: folio!.id, amount, folioTransactionId: folioTxn.id }, { headers: clearCacheHeaders() })
    }

    if (action === 'link_recipe') {
      const { menuItemId: linkMenuItemId, recipeId: linkRecipeId } = body
      if (!linkMenuItemId) {
        return cachedError('menuItemId is required', 400)
      }
      const updated = await db.menuItem.update({
        where: { id: linkMenuItemId },
        data: { recipeId: linkRecipeId || null },
        include: menuItemsInclude,
      })
      notifyPosChanged(propertyId, 'link_recipe', { menuItemId: linkMenuItemId, recipeId: linkRecipeId })
      afterMutation('pos')
      return NextResponse.json({ item: updated }, { headers: clearCacheHeaders() })
    }

    if (action === 'get_recipes') {
      // Fetch available recipes for linking
      const recipes = await db.recipe.findMany({
        where: { propertyId, isActive: true },
        include: { ingredients: { include: { inventoryItem: true } } },
        orderBy: { name: 'asc' },
      })
      const recipesWithCost = recipes.map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        servings: r.servings,
        totalCost: r.ingredients.reduce((sum, ri) => sum + ri.quantity * (ri.inventoryItem?.unitCost ?? 0), 0),
        costPerServing: r.ingredients.reduce((sum, ri) => sum + ri.quantity * (ri.inventoryItem?.unitCost ?? 0), 0) / (r.servings || 1),
      }))
      return NextResponse.json({ recipes: recipesWithCost }, { headers: clearCacheHeaders() })
    }

    if (action === 'book_appointment') {
      // Book a spa appointment — creates a POS order for the spa outlet
      const { guestName, serviceName, therapistId, therapistName, timeSlot, price } = body
      if (!guestName || !serviceName) {
        return cachedError('Guest name and service name required', 400)
      }
      const spaOutlet = await db.outlet.findFirst({ where: { propertyId, type: 'spa' } })
      const order = await db.posOrder.create({
        data: {
          propertyId,
          outletId: spaOutlet?.id || body.outletId || '',
          guestCount: 1,
          serverName: guestName,
          status: 'open',
          totalAmount: price || 0,
          taxAmount: Math.round((price || 0) * taxRateDecimal),
          specialInstructions: `Spa: ${serviceName} | Therapist: ${therapistName || 'Any'} | Time: ${timeSlot || 'TBD'}`,
        },
      })
      notifyPosChanged(propertyId, 'book_appointment', { orderId: order.id, guestName, serviceName })
      afterMutation('pos')
      return NextResponse.json(order, { status: 201, headers: clearCacheHeaders() })
    }

    if (action === 'charge_service') {
      // Charge a business center service — creates a POS order
      const { guestName, roomNumber, serviceName, price: servicePrice, quantity: serviceQty } = body
      if (!guestName || !serviceName) {
        return cachedError('Guest name and service name required', 400)
      }
      const order = await db.posOrder.create({
        data: {
          propertyId,
          outletId: body.outletId || '',
          guestCount: 1,
          serverName: guestName,
          status: 'closed',
          paymentStatus: 'paid',
          totalAmount: servicePrice || 0,
          taxAmount: Math.round((servicePrice || 0) * taxRateDecimal),
          specialInstructions: `Service: ${serviceName} | Room: ${roomNumber || 'N/A'} | Qty: ${serviceQty || 1}`,
        },
      })
      notifyPosChanged(propertyId, 'charge_service', { orderId: order.id, guestName, serviceName })
      afterMutation('pos')
      return NextResponse.json(order, { status: 201, headers: clearCacheHeaders() })
    }

    return cachedError('Unknown action', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('POS POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to process POS request', 500, msg.substring(0, 300))
  }
}
