import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postPosRevenue, postPosRoomCharge } from '@/lib/accounting/auto-post'

/**
 * NeoPOS API — single action-oriented route.
 *
 * Views (GET /api/pos?view=…):
 *   terminal — outlets, menu, open orders, in-house guests (for room service)
 *   kitchen  — live tickets (open / in_progress / ready)
 *   orders   — order history with filters
 *
 * Actions (POST /api/pos { action: … }):
 *   create_order · add_items · update_item_qty · set_item_status
 *   update_order_status · apply_discount · close_order · void_order · refund_order
 *
 * Cross-module integrations on close_order:
 *   cash / card  → postPosRevenue()      → Journal (DR Cash, CR Revenue, CR VAT)
 *   room_charge  → FolioTransaction on the guest folio + balance update
 *                → postPosRoomCharge()   → Journal (DR AR, CR Revenue, CR VAT)
 *   any close    → recipe-linked items decrement Inventory stock + StockMovement
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/** Flatten Prisma includes into the client-friendly PosOrder shape. */
function serializeOrder<T extends { outlet?: { name: string } | null; items: { menuItem?: { name: string } | null }[] }>(
  o: T,
) {
  return {
    ...o,
    outletName: o.outlet?.name ?? null,
    items: o.items.map(({ menuItem, ...it }) => ({ ...it, name: menuItem?.name })),
  }
}

// ─── Default outlets & menu seeding (first use) ─────────────────────

const DEFAULT_OUTLETS = [
  { code: 'REST', name: 'Restaurant', type: 'restaurant' },
  { code: 'BAR', name: 'Bar & Lounge', type: 'bar' },
  { code: 'SPA', name: 'Spa', type: 'spa' },
  { code: 'BIZC', name: 'Business Center', type: 'business_center' },
]

const DEFAULT_MENU: Record<string, [string, string, number][]> = {
  REST: [
    ['Starters', 'Chicken Sekuwa', 400], ['Starters', 'Paneer Tikka', 380], ['Starters', 'Veg Samosa (2pc)', 120],
    ['Mains', 'Chicken Momo (10pc)', 280], ['Mains', 'Veg Momo (10pc)', 220], ['Mains', 'Chicken Thukpa', 320],
    ['Mains', 'Daal Bhat Set', 450], ['Mains', 'Chicken Chilli', 420],
    ['Desserts', 'Gulab Jamun (2pc)', 180], ['Desserts', 'Vanilla Ice Cream', 220],
    ['Beverages', 'Masala Tea', 80], ['Beverages', 'Sweet Lassi', 180],
  ],
  BAR: [
    ['Beer', 'Gorkha Strong (650ml)', 450], ['Beer', 'Tiger Can', 500],
    ['Spirits', 'Rum & Coke', 550], ['Spirits', 'Whiskey Soda', 750],
    ['Cocktails', 'Gin & Tonic', 650], ['Cocktails', 'Virgin Mojito', 600],
    ['Soft Drinks', 'Coca-Cola', 150], ['Soft Drinks', 'Sparkling Water', 180],
  ],
  SPA: [
    ['Massage', 'Swedish Massage 60m', 3500], ['Massage', 'Deep Tissue 60m', 4000],
    ['Massage', 'Foot Reflexology 45m', 1800],
    ['Treatments', 'Aromatherapy 75m', 4500], ['Treatments', 'Facial Treatment 45m', 2500],
  ],
  BIZC: [
    ['Rooms', 'Meeting Room / hour', 2000], ['Rooms', 'Board Room / half-day', 8000],
    ['Services', 'Printing (per page)', 25], ['Services', 'Scanning (per page)', 50],
    ['Rentals', 'Laptop / hour', 500], ['Rentals', 'Projector / hour', 1200],
  ],
}

async function ensureDefaults(propertyId: string): Promise<void> {
  const outletCount = await db.outlet.count({ where: { propertyId } })
  if (outletCount > 0) return

  for (const o of DEFAULT_OUTLETS) {
    const outlet = await db.outlet.create({
      data: { ...o, propertyId, description: `${o.name} outlet` },
    })
    const items = DEFAULT_MENU[o.code] ?? []
    if (items.length > 0) {
      await db.menuItem.createMany({
        data: items.map(([category, name, price], i) => ({
          outletId: outlet.id,
          name,
          category,
          price,
          taxRate: 0.13,
          sortOrder: i,
          propertyId,
        })),
      })
    }
  }
}

// ─── Order math (server-authoritative) ──────────────────────────────

async function recomputeOrder(orderId: string) {
  const items = await db.orderItem.findMany({
    where: { orderId, status: { not: 'voided' } },
    include: { menuItem: true },
  })
  const order = await db.posOrder.findUnique({ where: { id: orderId } })
  if (!order) return null

  const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  const rawTax = items.reduce((s, i) => s + i.unitPrice * i.quantity * i.menuItem.taxRate, 0)
  const discount = Math.min(Math.max(0, order.discountAmount), subtotal)
  const factor = subtotal > 0 ? (subtotal - discount) / subtotal : 0
  const tax = rawTax * factor

  return db.posOrder.update({
    where: { id: orderId },
    data: {
      totalAmount: round2(subtotal - discount + tax),
      taxAmount: round2(tax),
      discountAmount: round2(discount),
    },
    include: { items: { include: { menuItem: { select: { name: true } } } }, outlet: true },
  })
}

/** Decrement inventory for recipe-linked items and log stock movements. */
async function decrementInventoryForOrder(orderId: string): Promise<void> {
  try {
    const items = await db.orderItem.findMany({
      where: { orderId, status: { not: 'voided' } },
      include: { menuItem: { include: { recipe: { include: { ingredients: true } } } } },
    })
    for (const item of items) {
      const recipe = item.menuItem.recipe
      if (!recipe) continue
      for (const ing of recipe.ingredients) {
        await db.inventoryItem.update({
          where: { id: ing.inventoryItemId },
          data: { currentStock: { decrement: ing.quantity * item.quantity } },
        })
        await db.stockMovement.create({
          data: {
            inventoryItemId: ing.inventoryItemId,
            type: 'sale',
            quantity: -Math.round(ing.quantity * item.quantity),
            reference: `POS-${orderId.slice(0, 8)}`,
            notes: `${item.menuItem.name} × ${item.quantity}`,
          },
        })
      }
    }
  } catch (err) {
    // Inventory integration must never block a sale
    console.warn('[pos] inventory decrement skipped:', err instanceof Error ? err.message : String(err))
  }
}

// ─── GET views ──────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const view = searchParams.get('view') ?? 'terminal'

    if (view === 'terminal') {
      await ensureDefaults(propertyId)

      const [outlets, menuItems, openOrders, checkedIn] = await Promise.all([
        db.outlet.findMany({ where: { propertyId, active: true }, orderBy: { createdAt: 'asc' } }),
        db.menuItem.findMany({
          where: { propertyId },
          orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
        }),
        db.posOrder.findMany({
          where: { propertyId, status: { notIn: ['closed', 'voided', 'refunded'] } },
          include: { items: { include: { menuItem: { select: { name: true } } } }, outlet: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        }),
        db.reservation.findMany({
          where: { propertyId, status: 'checked_in' },
          include: {
            room: { select: { number: true } },
            guest: { select: { firstName: true, lastName: true } },
            folios: { where: { status: 'open' }, select: { id: true, balance: true }, take: 1 },
          },
        }),
      ])

      const inHouseGuests = checkedIn
        .filter((r) => r.folios.length > 0)
        .map((r) => ({
          reservationId: r.id,
          folioId: r.folios[0].id,
          roomNumber: r.room?.number ?? '—',
          guestName: `${r.guest?.firstName ?? ''} ${r.guest?.lastName ?? ''}`.trim() || 'Guest',
          folioBalance: r.folios[0].balance,
        }))

      return NextResponse.json(
        {
          outlets: outlets.map((o) => ({ id: o.id, name: o.name, code: o.code, type: o.type })),
          menuItems,
          openOrders: openOrders.map(serializeOrder),
          inHouseGuests,
        },
        { headers: NO_STORE },
      )
    }

    if (view === 'kitchen') {
      const orders = await db.posOrder.findMany({
        where: { propertyId, status: { in: ['open', 'in_progress', 'ready'] } },
        include: { items: { include: { menuItem: { select: { name: true } } } }, outlet: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      })
      return NextResponse.json({ orders: orders.map(serializeOrder) }, { headers: NO_STORE })
    }

    if (view === 'orders') {
      const range = searchParams.get('range') ?? 'today'
      const outletId = searchParams.get('outletId')
      const status = searchParams.get('status')
      const payment = searchParams.get('payment')

      const where: Record<string, unknown> = { propertyId }
      if (outletId && outletId !== 'all') where.outletId = outletId
      if (status && status !== 'all') where.status = status
      if (payment && payment !== 'all') where.paymentStatus = payment

      const now = new Date()
      if (range === 'today') {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        where.createdAt = { gte: start }
      } else if (range === 'yesterday') {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        where.createdAt = { gte: start, lt: end }
      } else if (range === '7d') {
        const start = new Date(now.getTime() - 7 * 86400000)
        where.createdAt = { gte: start }
      }

      const orders = await db.posOrder.findMany({
        where: where as Parameters<typeof db.posOrder.findMany>[0]['where'],
        include: { items: { include: { menuItem: { select: { name: true } } } }, outlet: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
      return NextResponse.json({ orders: orders.map(serializeOrder) }, { headers: NO_STORE })
    }

    return bad('Unknown view. Use terminal | kitchen | orders.')
  } catch (err) {
    console.error('[pos:GET]', err)
    return bad('Could not load POS data', 500)
  }
}

// ─── POST actions ───────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const action = String(body.action ?? '')
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    // ── create_order ──
    if (action === 'create_order') {
      const outletId = String(body.outletId ?? '')
      const orderType = String(body.orderType ?? 'dine_in')
      const rawItems = Array.isArray(body.items) ? (body.items as { menuItemId: string; quantity: number; notes?: string }[]) : []
      if (!outletId || rawItems.length === 0) return bad('outletId and at least one item are required')

      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)

      // reuse an existing open ticket for the same table / reservation
      let existing: { id: string } | null = null
      if (orderType === 'dine_in' && body.tableNumber != null) {
        existing = await db.posOrder.findFirst({
          where: { propertyId, outletId, tableNumber: Number(body.tableNumber), status: { notIn: ['closed', 'voided', 'refunded'] } },
        })
      } else if (orderType === 'room_service' && body.reservationId) {
        existing = await db.posOrder.findFirst({
          where: { propertyId, reservationId: String(body.reservationId), status: { notIn: ['closed', 'voided', 'refunded'] } },
        })
      }

      const orderId = existing?.id ?? (await db.posOrder.create({
        data: {
          propertyId,
          outletId,
          orderType,
          tableNumber: orderType === 'dine_in' && body.tableNumber != null ? Number(body.tableNumber) : null,
          guestName: body.guestName ? String(body.guestName) : null,
          reservationId: body.reservationId ? String(body.reservationId) : null,
          folioId: body.folioId ? String(body.folioId) : null,
          guestCount: Number(body.guestCount ?? 1) || 1,
          serverName: body.serverName ? String(body.serverName) : postedBy,
          status: 'open',
        },
      })).id

      await addItemsToOrder(orderId, rawItems, propertyId)
      const order = await recomputeOrder(orderId)
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── add_items ──
    if (action === 'add_items') {
      const orderId = String(body.orderId ?? '')
      const rawItems = Array.isArray(body.items) ? (body.items as { menuItemId: string; quantity: number; notes?: string }[]) : []
      if (!orderId || rawItems.length === 0) return bad('orderId and items are required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (['closed', 'voided', 'refunded'].includes(order.status)) return bad('Order is already settled')

      await addItemsToOrder(orderId, rawItems, propertyId)
      const updated = await recomputeOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── update_item_qty ──
    if (action === 'update_item_qty') {
      const itemId = String(body.itemId ?? '')
      const qty = Math.floor(Number(body.quantity ?? 0))
      const item = await db.orderItem.findFirst({
        where: { id: itemId, propertyId },
        include: { order: true },
      })
      if (!item) return bad('Item not found', 404)
      if (['closed', 'voided', 'refunded'].includes(item.order.status)) return bad('Order is already settled')

      if (qty <= 0) {
        await db.orderItem.update({ where: { id: itemId }, data: { status: 'voided', quantity: 0, totalPrice: 0 } })
      } else {
        await db.orderItem.update({
          where: { id: itemId },
          data: { quantity: qty, totalPrice: round2(item.unitPrice * qty) },
        })
      }
      const order = await recomputeOrder(item.orderId)
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── set_item_status ──
    if (action === 'set_item_status') {
      const itemId = String(body.itemId ?? '')
      const status = String(body.status ?? '')
      if (!['pending', 'preparing', 'ready', 'served', 'voided'].includes(status)) return bad('Invalid item status')
      const item = await db.orderItem.findFirst({ where: { id: itemId, propertyId }, include: { order: true } })
      if (!item) return bad('Item not found', 404)

      await db.orderItem.update({ where: { id: itemId }, data: { status } })
      // nudge the parent order forward when the kitchen starts cooking
      if (status === 'preparing' && item.order.status === 'open') {
        await db.posOrder.update({ where: { id: item.orderId }, data: { status: 'in_progress' } })
      }
      const order = await recomputeOrder(item.orderId)
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── update_order_status ──
    if (action === 'update_order_status') {
      const orderId = String(body.orderId ?? '')
      const status = String(body.status ?? '')
      if (!['open', 'in_progress', 'ready', 'served'].includes(status)) return bad('Invalid order status')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      await db.posOrder.update({ where: { id: orderId }, data: { status } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── apply_discount ──
    if (action === 'apply_discount') {
      const orderId = String(body.orderId ?? '')
      const discountAmount = Math.max(0, Number(body.discountAmount ?? 0))
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (['closed', 'voided', 'refunded'].includes(order.status)) return bad('Order is already settled')
      await db.posOrder.update({ where: { id: orderId }, data: { discountAmount: round2(discountAmount) } })
      const updated = await recomputeOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── close_order (payment + integrations) ──
    if (action === 'close_order') {
      const orderId = String(body.orderId ?? '')
      const paymentMethod = String(body.paymentMethod ?? 'cash')
      if (!['cash', 'card', 'room_charge'].includes(paymentMethod)) return bad('Invalid payment method')

      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { outlet: true, items: { include: { menuItem: { select: { name: true } } } } },
      })
      if (!order) return bad('Order not found', 404)
      if (order.status === 'closed') return bad('Order is already closed')
      if (order.status === 'voided') return bad('Order was voided')

      const activeItems = order.items.filter((i) => i.status !== 'voided')
      if (activeItems.length === 0) return bad('Nothing to settle — all items were removed')

      const grandTotal = order.totalAmount
      const net = round2(grandTotal - order.taxAmount)
      const outletName = order.outlet?.name ?? 'Outlet'
      const outletCode = order.outlet?.code

      // ── Charge to room: folio transaction + AR journal ──
      if (paymentMethod === 'room_charge') {
        const reservationId = String(body.reservationId ?? order.reservationId ?? '')
        if (!reservationId) return bad('Select the in-house guest to charge')
        const folioId = String(body.folioId ?? order.folioId ?? '') || null
        const folio =
          (folioId ? await db.folio.findFirst({ where: { id: folioId, propertyId } }) : null) ??
          (await db.folio.findFirst({ where: { reservationId, propertyId, status: 'open' } }))
        if (!folio) return bad('No open folio found for that guest')

        const transactionType =
          order.outlet?.type === 'spa' ? 'spa'
          : order.outlet?.type === 'business_center' ? 'business_center'
          : 'f_and_b'
        const summary = activeItems.slice(0, 3).map((i) => i.menuItem.name).join(', ') + (activeItems.length > 3 ? ` +${activeItems.length - 3}` : '')

        await db.folioTransaction.create({
          data: {
            folioId: folio.id,
            transactionType,
            description: `${outletName} — ${summary}`,
            amount: net,
            taxAmount: order.taxAmount,
            totalAmount: grandTotal,
            reference: `POS-${order.id.slice(0, 8)}`,
            outlet: outletName,
            postedBy,
            propertyId,
          },
        })
        await db.folio.update({ where: { id: folio.id }, data: { balance: { increment: grandTotal } } })

        await db.posOrder.update({
          where: { id: order.id },
          data: { status: 'closed', paymentStatus: 'room_charge', folioId: folio.id, reservationId },
        })
        await postPosRoomCharge({
          orderId: order.id, folioId: folio.id, outletName, outletCode,
          amount: net, taxAmount: order.taxAmount, postedBy,
        })
      } else {
        // ── Cash / card: DR Cash, CR Revenue + VAT ──
        await db.posOrder.update({
          where: { id: order.id },
          data: { status: 'closed', paymentStatus: paymentMethod === 'card' ? 'paid_card' : 'paid_cash' },
        })
        await postPosRevenue({
          orderId: order.id, outletName, outletCode,
          amount: net, taxAmount: order.taxAmount, postedBy,
        })
      }

      // ── Inventory: decrement recipe-linked stock ──
      await decrementInventoryForOrder(order.id)

      return NextResponse.json({ ok: true, orderId: order.id }, { headers: NO_STORE })
    }

    // ── void_order ──
    if (action === 'void_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? 'Voided at terminal')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (order.paymentStatus !== 'unpaid') return bad('Settled orders must be refunded, not voided')
      if (order.status === 'voided') return NextResponse.json({ ok: true }, { headers: NO_STORE })

      await db.posOrder.update({
        where: { id: orderId },
        data: { status: 'voided', voidedAt: new Date(), voidReason: reason },
      })
      await db.orderItem.updateMany({ where: { orderId }, data: { status: 'voided' } })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── refund_order ──
    if (action === 'refund_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '')
      if (!reason) return bad('A refund reason is required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (!['paid_cash', 'paid_card'].includes(order.paymentStatus)) {
        return bad('Only cash or card payments can be refunded here')
      }

      await db.posOrder.update({
        where: { id: orderId },
        data: { status: 'refunded', refundedAt: new Date(), refundReason: reason },
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    return bad('Unknown action')
  } catch (err) {
    console.error('[pos:POST]', err)
    return bad('POS action failed', 500)
  }
}

// ─── helpers ────────────────────────────────────────────────────────

async function addItemsToOrder(
  orderId: string,
  rawItems: { menuItemId: string; quantity: number; notes?: string }[],
  propertyId: string,
): Promise<void> {
  const ids = rawItems.map((i) => i.menuItemId)
  const menuItems = await db.menuItem.findMany({ where: { id: { in: ids }, propertyId } })
  const byId = new Map(menuItems.map((m) => [m.id, m]))

  const rows = rawItems
    .map((raw) => {
      const item = byId.get(raw.menuItemId)
      if (!item || !item.available) return null
      const qty = Math.max(1, Math.floor(Number(raw.quantity) || 1))
      return {
        orderId,
        menuItemId: item.id,
        quantity: qty,
        unitPrice: item.price,
        totalPrice: round2(item.price * qty),
        status: 'pending',
        notes: raw.notes || null,
        propertyId,
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)

  if (rows.length > 0) await db.orderItem.createMany({ data: rows })
}
