import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { requireAuth, requireRole } from '@/lib/security/auth-helpers'
import { postPosSettlement, postPosRoomCharge, postPosRefund } from '@/lib/accounting/auto-post'
import { broadcast } from '@/lib/realtime-broadcast'
import { notifyHub, resolveHubNotifications } from '@/lib/notify-hub'
import { getOrCreatePosSetting, ensurePosTables, ensureTableRow, dedupeTables, normPrefix, normBillNo } from '@/lib/pos-shared'
import { afterMutation } from '@/lib/cache'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * NeoPOS API — single action-oriented route.
 *
 * Views (GET /api/pos?view=…):
 *   terminal — outlets, menu, open orders, in-house guests (for room service),
 *              floor-plan tables, today's reservations and POS settings
 *   kitchen  — live tickets (open / in_progress / ready)
 *   room-service — the Room Service view's feed: live + today's room-service
 *              tickets with room / guest / folio context
 *   orders   — order history with filters
 *   payments — payment ledger: every cash / card / wallet-bank / credit /
 *              room-charge record with method details + method totals
 *   bills    — settled bills (reprint / unsettle / resettle workflows)
 *   analyzer — ticket analyzer: timings + server performance
 *
 * Actions (POST /api/pos { action: … }):
 *   create_order · add_items · update_order (punched-ticket sync) ·
 *   update_item_qty · set_item_status
 *   update_order_status · apply_discount · close_order (settle/resettle) ·
 *   void_order · refund_order · charge_to_room (manual folio post)
 *   update_guest · transfer_table · merge_orders · split_order · cancel_item
 *   cancel_items (Cancel Order popup → Items Wise: pick surplus / changed
 *     lines with quantities; one CANCEL KOT/BOT round regenerates the
 *     kitchen / bar tickets) · cancel_order · cancel_table (Cancel Order
 *     popup → Cancel Table: every running ticket on the table, each with
 *     its own CANCEL KOT/BOT round) · unsettle_order · comp_order · comp_item · print_bill
 *   print_kot · create_reservation · update_reservation_status · update_reservation · seat_reservation · force_take_table · expand_to_banquet · link_stay · unlink_stay
 *   add_waiter (supervisor+) · banquet_to_pos (Events & Banquet bridge) ·
 *   link_banquet_ticket (attach an unlinked banquet ticket to an event)
 *   split_item_qty · transfer_items · move_items (multi-way item moves —
 *     N { fromOrderId, toOrderId, itemIds } in one call: multi-target item
 *     transfer + multi-source item merging) · split_multi (one ticket's
 *     items into 3x+ new bills in one call) · add_delivery_person (rider +
 *     CRM "Delivery Person" profile)
 *
 * close_order takes a payments[] array (split settlements supported):
 *   { action: 'close_order', orderId, payments: [
 *       { method: 'cash', amount, tenderedAmount, changeAmount },
 *       { method: 'card', amount, cardType, cardLast4, authCode },
 *       { method: 'wallet_bank', amount, provider, referenceNo },
 *       { method: 'credit', amount, customerName, customerPhone, dueDate },
 *       { method: 'room_charge', amount, reservationId, folioId },
 *   ]}
 *   (room_charge must be the only payment — it posts to the guest folio)
 *
 * Cross-module integrations on close_order:
 *   cash / card / wallet / credit → postPosSettlement() → Journal
 *       (DR Cash · Card Receivable · Bank · AR / CR Revenue, CR VAT)
 *   room_charge  → FolioTransaction on the guest folio + balance update
 *                → postPosRoomCharge() → Journal (DR AR, CR Revenue, CR VAT)
 *   any close    → recipe-linked items decrement Inventory stock + StockMovement
 *
 * Money math (server-authoritative, see recomputeOrder):
 *   subtotal excludes voided AND complimentary items; tax is pro-rated by the
 *   discount factor; service charge applies on (subtotal − discount) when
 *   enabled in PosSetting; the grand total is rounded to settings.roundTo.
 *   Settling assigns a sequential billNo (kept across unsettle/resettle).
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

/** Statuses that end a ticket's lifecycle — no further edits afterwards. */
const TERMINAL_STATUSES = ['closed', 'voided', 'refunded', 'cancelled']

/** "Forcefully Take Table" grace window (user request): a booked table
 *  whose guest has not shown can be taken back for other guests only once
 *  the booking is this many minutes OVERDUE. Enforced server-side so no
 *  client can shortcut the commitment. */
const RESV_FORCE_TAKE_MS = 30 * 60 * 1000

function isTerminal(status: string): boolean {
  return TERMINAL_STATUSES.includes(status)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Flatten a menu item's recipe link into wire-friendly fields (recipeName,
 * costPerServing, …) — the same shape GET /api/pos/menu returns, so the
 * terminal/menu-manager UI can show recipe cost + margin without extra calls.
 */
function menuItemWithRecipeBrief<
  T extends {
    recipeId: string | null
    recipe?: {
      name: string
      servings: number
      isActive: boolean
      ingredients: { quantity: number; inventoryItem: { unitCost: number | null } }[]
    } | null
  },
>(item: T) {
  return {
    ...item,
    recipeName: item.recipe?.name ?? null,
    recipeServings: item.recipe?.servings ?? null,
    recipeActive: item.recipe?.isActive ?? null,
    recipeCostPerServing: item.recipe
      ? round2(
          item.recipe.ingredients.reduce(
            (s, i) => s + i.quantity * (i.inventoryItem.unitCost ?? 0),
            0,
          ) / Math.max(1, item.recipe.servings),
        )
      : null,
    recipe: undefined,
  }
}

/**
 * Terminal menu-item shape — everything the POS terminal needs on one row:
 * recipe cost brief (menuItemWithRecipeBrief) PLUS the menu-manager
 * enrichment (modifiers, price overrides, dietary labels, kitchen station)
 * and the stock-based availability (servings the pantry can still cover).
 */
function menuItemTerminalBrief(item: {
  id: string
  outletId: string
  name: string
  nameNp?: string | null
  category: string
  price: number
  taxRate: number
  available: boolean
  isSoldOut: boolean
  stockTracked: boolean
  sku?: string | null
  code?: string | null
  description?: string | null
  imageUrl?: string | null
  spiceLevel: number
  dietary?: string | null
  allergens?: string | null
  station?: string | null
  isCombo: boolean
  modifierGroups?: {
    id: string
    name: string
    nameNp: string | null
    minSelection: number
    maxSelection: number
    isRequired: boolean
    options: { id: string; name: string; nameNp: string | null; priceDelta: number; isDefault: boolean }[]
  }[]
  priceOverrides?: { id: string; outletId: string | null; serviceType: string | null; price: number }[]
  recipeId: string | null
  recipe?: {
    name: string
    servings: number
    isActive: boolean
    ingredients: { quantity: number; inventoryItem: { unitCost: number | null; currentStock: number } }[]
  } | null
}) {
  // stock-based availability: how many servings can the pantry still cover?
  let stockAvailable: number | null = null
  if (item.stockTracked && item.recipe && item.recipe.ingredients.length > 0) {
    stockAvailable = item.recipe.ingredients.reduce((min, ing) => {
      const perServing = ing.quantity / Math.max(1, item.recipe!.servings)
      if (perServing <= 0) return min
      return Math.min(min, Math.floor(ing.inventoryItem.currentStock / perServing))
    }, Number.POSITIVE_INFINITY)
    if (!Number.isFinite(stockAvailable)) stockAvailable = null
  }
  return {
    ...menuItemWithRecipeBrief(item),
    nameNp: item.nameNp ?? null,
    sku: item.sku ?? null,
    code: item.code ?? null,
    description: item.description ?? null,
    imageUrl: item.imageUrl ?? null,
    spiceLevel: item.spiceLevel,
    dietary: parseJsonArray(item.dietary),
    allergens: parseJsonArray(item.allergens),
    isSoldOut: item.isSoldOut,
    stockTracked: item.stockTracked,
    station: item.station ?? null,
    isCombo: item.isCombo,
    stockAvailable,
    modifierGroups: (item.modifierGroups ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      nameNp: g.nameNp,
      minSelection: g.minSelection,
      maxSelection: g.maxSelection,
      isRequired: g.isRequired,
      options: g.options.map((o) => ({
        id: o.id, name: o.name, nameNp: o.nameNp, priceDelta: o.priceDelta, isDefault: o.isDefault,
      })),
    })),
    priceOverrides: (item.priceOverrides ?? []).map((o) => ({
      id: o.id, outletId: o.outletId, serviceType: o.serviceType, price: o.price,
    })),
  }
}

/** Parse a JSON string column into a string[] (tolerant of junk). */
function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/** bad() + apiErrorFrom: correct status (400 client vs 500 server) and a
 *  friendly, non-leaking message from any caught error. */
function badFrom(fallback: string, err: unknown): NextResponse {
  const { message, status } = apiErrorFrom(fallback, err)
  return bad(message, status)
}

/** Flatten Prisma includes into the client-friendly PosOrder shape. */
function serializeOrder<
  T extends {
    outlet?: { name: string } | null
    items: { modifiers?: string | null; menuItem?: { name: string; taxRate?: number | null; category?: string | null; station?: string | null } | null }[]
    billNo?: string | null
    company?: { name: string } | null
    deliveryPerson?: { name: string } | null
  },
>(o: T) {
  return {
    ...o,
    // bill-number hygiene: collapse "--" from prefixes saved with a trailing dash
    billNo: normBillNo(o.billNo),
    outletName: o.outlet?.name ?? null,
    companyName: o.company?.name ?? null,
    company: undefined,
    deliveryPersonName: o.deliveryPerson?.name ?? null,
    deliveryPerson: undefined,
    // taxRate travels with each line so the terminal can flag non-VAT items;
    // isOpenOrder flags ad-hoc rows typed through the Open Order popup
    // (materialized as throwaway 'Custom' menu items — user request: these
    // lines carry an "Open Order" label in the ticket column and KOT/BOT)
    items: o.items.map(({ menuItem, modifiers, ...it }) => {
      let parsedModifiers: { name: string; priceDelta: number }[] | null = null
      if (typeof modifiers === 'string' && modifiers.length > 0) {
        try {
          const v = JSON.parse(modifiers) as { name?: unknown; priceDelta?: unknown }[]
          if (Array.isArray(v)) {
            parsedModifiers = v
              .filter((m) => m && typeof m.name === 'string')
              .map((m) => ({ name: String(m.name).slice(0, 60), priceDelta: Number(m.priceDelta) || 0 }))
          }
        } catch {
          parsedModifiers = null
        }
      }
      return {
        ...it,
        modifiers: parsedModifiers,
        name: menuItem?.name,
        taxRate: menuItem?.taxRate ?? null,
        station: menuItem?.station ?? null,
        isOpenOrder: menuItem?.category === 'Custom',
      }
    }),
  }
}

/** Flatten a PosPayment + nested order into the client-friendly shape. */
function serializePayment<
  T extends {
    order?: {
      billNo?: string | null
      outlet?: { name: string } | null
      items: { menuItem?: { name: string; category?: string | null } | null }[]
    } | null
  },
>(p: T) {
  const { order, ...payment } = p
  return {
    ...payment,
    order: order
      ? {
          ...order,
          billNo: normBillNo(order.billNo),
          outletName: order.outlet?.name ?? null,
          items: order.items.map(({ menuItem, ...it }) => ({
            ...it,
            name: menuItem?.name,
            isOpenOrder: menuItem?.category === 'Custom',
          })),
        }
      : null,
  }
}

/** Fetch one order with the standard include shape (items + outlet name). */
async function loadOrder(orderId: string) {
  return db.posOrder.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } },
      outlet: { select: { name: true } },
      company: { select: { name: true } },
      deliveryPerson: { select: { name: true } },
    },
  })
}

/** Write one PosActivity audit row — must never block the business action. */
async function logActivity(
  propertyId: string,
  orderId: string | null,
  action: string,
  details: string | null,
  userName: string,
): Promise<void> {
  try {
    await db.posActivity.create({ data: { propertyId, orderId, action, details, userName } })
  } catch (err) {
    console.warn('[pos] activity log skipped:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * Mark a table available again when its order ends. Skips the update when
 * another open ticket still occupies the same table (split bills share one).
 */
async function releaseTable(
  propertyId: string,
  outletId: string | null,
  tableNumber: number | null,
): Promise<void> {
  if (!outletId || tableNumber == null) return
  const stillOpen = await db.posOrder.findFirst({
    where: {
      propertyId,
      outletId,
      tableNumber,
      status: { notIn: TERMINAL_STATUSES },
    },
  })
  if (stillOpen) return
  await db.posTable.updateMany({
    where: { propertyId, outletId, number: tableNumber },
    data: { status: 'available' },
  })
}

/**
 * Lifecycle resolution for a SEATED booking whose ticket just ended:
 * settling the bill completes the booking's service, while cancelling or
 * voiding the whole ticket releases it back to cancelled — the reservation
 * must never stay "seated" (Re. Occupied) with no live bill behind it.
 * The orderId link is kept for history either way.
 */
async function resolveSeatedReservation(
  orderId: string,
  next: 'completed' | 'cancelled',
  note: string,
): Promise<void> {
  const resv = await db.posReservation.findFirst({ where: { orderId, status: 'seated' } })
  if (!resv) return
  await db.posReservation.update({ where: { id: resv.id }, data: { status: next } })
  await logActivity(
    resv.propertyId,
    orderId,
    next === 'completed' ? 'reservation_completed' : 'reservation_cancelled',
    `${resv.guestName} — ${note}`,
    'system',
  )
}

/**
 * Sequential bill number — assigned on first settlement, kept forever after
 * (unsettle → resettle reuses the same number). Read-then-increment is fine.
 */
async function assignBillNo(propertyId: string, order: { billNo: string | null }): Promise<string> {
  if (order.billNo) return normBillNo(order.billNo) ?? order.billNo // keep forever — but display-clean
  const settings = await getOrCreatePosSetting(propertyId)
  const prefix = normPrefix(settings.billPrefix, 'INV') // "POS-83/84-" → "POS-83/84"
  const billNo = `${prefix}-${String(settings.billNextNo).padStart(4, '0')}`
  await db.posSetting.update({ where: { id: settings.id }, data: { billNextNo: { increment: 1 } } })
  return billNo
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

  // Complimentary items are free — excluded from subtotal AND tax.
  const billable = items.filter((i) => !i.isComplimentary)
  const subtotal = billable.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  const rawTax = billable.reduce((s, i) => s + i.unitPrice * i.quantity * i.menuItem.taxRate, 0)
  const discount = Math.min(Math.max(0, order.discountAmount), subtotal)
  const factor = subtotal > 0 ? (subtotal - discount) / subtotal : 0
  const tax = rawTax * factor

  const settings = await getOrCreatePosSetting(order.propertyId)
  const serviceCharge = settings.enableServiceCharge
    ? (subtotal - discount) * (settings.serviceChargeRate / 100)
    : 0

  let total = subtotal - discount + serviceCharge + tax
  if (settings.roundTo > 0) total = Math.round(total / settings.roundTo) * settings.roundTo

  return db.posOrder.update({
    where: { id: orderId },
    data: {
      totalAmount: round2(total),
      taxAmount: round2(tax),
      discountAmount: round2(discount),
      serviceCharge: round2(serviceCharge),
    },
    include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } }, outlet: true },
  })
}

/**
 * Decrement inventory for recipe-linked items and log stock movements.
 *
 * Per-serving semantics: a recipe's ingredient quantities describe a WHOLE
 * BATCH (recipe.servings portions), while each sold menu item consumes ONE
 * portion. So every ingredient deducts `ing.quantity / servings × item.qty` —
 * deducting the full batch per item would over-consume by `servings`×.
 */
async function decrementInventoryForOrder(orderId: string): Promise<void> {
  try {
    const [items, order] = await Promise.all([
      db.orderItem.findMany({
        where: { orderId, status: { not: 'voided' } },
        include: { menuItem: { include: { recipe: { include: { ingredients: true } } } } },
      }),
      db.posOrder.findUnique({ where: { id: orderId }, select: { propertyId: true } }),
    ])
    // StockMovement.propertyId has a 'prop-001' client-side default that is
    // invalid outside local dev — always stamp the order's true property.
    const propertyId = order?.propertyId
    for (const item of items) {
      const recipe = item.menuItem.recipe
      if (!recipe) continue
      // Ingredient quantities are per BATCH — each sold item eats one servings-th.
      for (const ing of recipe.ingredients) {
        const perServing = ing.quantity / Math.max(1, recipe.servings)
        await db.inventoryItem.update({
          where: { id: ing.inventoryItemId },
          data: { currentStock: { decrement: perServing * item.quantity } },
        })
        await db.stockMovement.create({
          data: {
            ...(propertyId ? { propertyId } : {}),
            inventoryItemId: ing.inventoryItemId,
            type: 'sale',
            quantity: -round2(perServing * item.quantity),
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

/**
 * Restore recipe-linked stock when a settled order is refunded / unsettled.
 *
 * Mirrors decrementInventoryForOrder's per-serving math (ingredients are per
 * BATCH; each refunded item restores one servings-th) so refunds always give
 * back exactly what the settlement took.
 */
async function restoreInventoryForOrder(orderId: string): Promise<void> {
  try {
    const [items, order] = await Promise.all([
      db.orderItem.findMany({
        where: { orderId, status: { not: 'voided' } },
        include: { menuItem: { include: { recipe: { include: { ingredients: true } } } } },
      }),
      db.posOrder.findUnique({ where: { id: orderId }, select: { propertyId: true } }),
    ])
    // StockMovement.propertyId has a 'prop-001' client-side default that is
    // invalid outside local dev — always stamp the order's true property.
    const propertyId = order?.propertyId
    for (const item of items) {
      const recipe = item.menuItem.recipe
      if (!recipe) continue
      // Same per-serving math as the deduction (batch ÷ servings per item).
      for (const ing of recipe.ingredients) {
        const perServing = ing.quantity / Math.max(1, recipe.servings)
        await db.inventoryItem.update({
          where: { id: ing.inventoryItemId },
          data: { currentStock: { increment: perServing * item.quantity } },
        })
        await db.stockMovement.create({
          data: {
            ...(propertyId ? { propertyId } : {}),
            inventoryItemId: ing.inventoryItemId,
            type: 'return',
            quantity: round2(perServing * item.quantity),
            reference: `POS-RF-${orderId.slice(0, 8)}`,
            notes: `Refund — ${item.menuItem.name} × ${item.quantity} restored`,
          },
        })
      }
    }
  } catch (err) {
    console.warn('[pos] inventory restore skipped:', err instanceof Error ? err.message : String(err))
  }
}

// ─── GET views ──────────────────────────────────────────────────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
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
      await ensurePosTables(propertyId)

      const now = new Date()
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())

      const [outlets, menuItems, openOrders, checkedIn, tables, reservations, settings, companies, deliveryPersons, staffUsers] = await Promise.all([
        db.outlet.findMany({ where: { propertyId, active: true }, orderBy: { createdAt: 'asc' } }),
        db.menuItem.findMany({
          where: { propertyId },
          orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
          include: {
            recipe: {
              select: {
                id: true,
                name: true,
                servings: true,
                isActive: true,
                ingredients: { select: { quantity: true, inventoryItem: { select: { unitCost: true, currentStock: true } } } },
              },
            },
            modifierGroups: { where: { isActive: true }, orderBy: { sortOrder: 'asc' }, include: { options: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } } } },
            priceOverrides: { where: { isActive: true } },
          },
        }),
        db.posOrder.findMany({
          where: { propertyId, status: { notIn: TERMINAL_STATUSES } },
          include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } }, outlet: { select: { name: true } }, company: { select: { name: true } }, deliveryPerson: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        }),
        db.reservation.findMany({
          where: { propertyId, status: 'checked_in' },
          include: {
            room: { select: { number: true } },
            guest: { select: { firstName: true, lastName: true, phone: true } },
            // newest folios first, NO status filter — checked-in guests
            // without an open folio must still appear in the room-service
            // picker (the JS pick below prefers an open one, else newest)
            folios: { select: { id: true, balance: true, status: true }, orderBy: { createdAt: 'desc' }, take: 5 },
          },
        }),
        db.posTable.findMany({
          where: { propertyId },
          orderBy: [{ outletId: 'asc' }, { number: 'asc' }],
        }),
        db.posReservation.findMany({
          where: { propertyId, reservedAt: { gte: startOfToday } },
          orderBy: { reservedAt: 'asc' },
          // cross-module links (user request): the booking's banquet Event
          // (pax expanded into a banquet) and the in-house stay it belongs
          // to — the reservation popup shows both
          include: {
            banquetEvent: {
              select: { id: true, name: true, eventType: true, venue: true, expectedPax: true, status: true, startDate: true },
            },
            stayReservation: {
              select: {
                id: true, confirmationNo: true, status: true, checkIn: true, checkOut: true,
                room: { select: { number: true } },
                guest: { select: { firstName: true, lastName: true } },
              },
            },
          },
        }),
        getOrCreatePosSetting(propertyId),
        db.posCompany.findMany({
          where: { propertyId, active: true },
          orderBy: { name: 'asc' },
        }),
        // take-away delivery riders for the Delivery Person box ('+' roster)
        db.posDeliveryPerson.findMany({
          where: { propertyId, active: true },
          orderBy: { name: 'asc' },
        }),
        // waiters / servers for the terminal's Waiter picker — every active
        // user is assignable (front-desk, F&B staff, managers). AuthUser is
        // not property-scoped in this schema, so we take the active roster.
        db.authUser.findMany({
          where: { active: true },
          select: { firstName: true, lastName: true, position: true, department: true },
          orderBy: [{ firstName: 'asc' }],
          take: 100,
        }),
      ])

      // EVERY checked-in guest is pickable for room service — not just
      // those with an open folio (walk-ins / imported reservations can lack
      // one; close_order auto-creates the folio at settlement). The folio
      // pick is best-effort: an open folio wins, else the newest one, else
      // null (folioId null → server resolves/creates at charge time).
      const inHouseGuests = checkedIn.map((r) => {
        const folio = r.folios.find((f) => f.status === 'open') ?? r.folios[0]
        return {
          reservationId: r.id,
          folioId: folio?.id ?? null,
          roomNumber: r.room?.number ?? '—',
          guestName: `${r.guest?.firstName ?? ''} ${r.guest?.lastName ?? ''}`.trim() || 'Guest',
          // room-service auto-fill — the in-house guest's phone travels with
          // the reservation so the Customer Info tab fills itself in
          guestPhone: r.guest?.phone ?? null,
          folioBalance: folio?.balance ?? 0,
        }
      })

      // waiter names for the terminal's Waiter picker (unique, sorted)
      const waiters = Array.from(
        new Set(
          staffUsers
            .map((u) => `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim())
            .filter((n): n is string => n.length > 0),
        ),
      ).sort((a, b) => a.localeCompare(b))

      // ── floor-plan row heal (terminal ↔ floor plan sync) — every open
      //    dine-in ticket whose tableNumber has NO PosTable row gets one
      //    created (first free grid spot on the outlet's first floor).
      //    Before this heal those tables only existed as derived cards on
      //    the terminal while the Floor Plan (designer + live views, which
      //    render geometric rows only) never showed them — the two views
      //    disagreed and "not all tables" were visible. heal happens BEFORE
      //    the status pass so the fresh rows land as `occupied`. ──
      const tableKeySet = new Set(tables.map((t) => `${t.outletId ?? ''}:${t.number}`))
      const missingPairs = new Map<string, { outletId: string; number: number }>()
      for (const o of openOrders) {
        if (o.orderType !== 'dine_in' || !o.outletId || o.tableNumber == null) continue
        const key = `${o.outletId}:${o.tableNumber}`
        if (!tableKeySet.has(key)) missingPairs.set(key, { outletId: o.outletId, number: o.tableNumber })
      }
      if (missingPairs.size > 0) {
        for (const pair of missingPairs.values()) {
          await ensureTableRow(propertyId, pair.outletId, pair.number)
        }
        const healed = await db.posTable.findMany({
          where: {
            propertyId,
            outletId: { in: [...missingPairs.values()].map((p) => p.outletId) },
            number: { in: [...missingPairs.values()].map((p) => p.number) },
          },
          orderBy: [{ outletId: 'asc' }, { number: 'asc' }],
        })
        const existingIds = new Set(tables.map((t) => t.id))
        for (const row of healed) {
          if (!existingIds.has(row.id)) tables.push(row)
        }
        tables.sort((a, b) => (a.outletId ?? '').localeCompare(b.outletId ?? '') || a.number - b.number)
      }

      // ── floor-status heal — reconcile stale PosTable statuses with the live
      //    order feed: a table with an open dine-in ticket IS occupied, and a
      //    table still marked occupied with no open order is available again.
      //    'dirty' and 'reserved' rows keep their state (only an 'occupied'
      //    row with no order resets). Keeps the DB agreeing with what the
      //    terminal shows, so every view answers occupancy the same way.
      //    PERF: two bulk updateMany statements (was one await per table,
      //    which serialized SQLite writes and slowed the terminal reload). ──
      const serving = new Set(
        openOrders
          .filter((o) => o.orderType === 'dine_in' && o.tableNumber != null)
          .map((o) => `${o.outletId ?? ''}:${o.tableNumber}`),
      )
      const busyIds: string[] = []
      const freeIds: string[] = []
      for (const t of tables) {
        const busyTable = serving.has(`${t.outletId ?? ''}:${t.number}`)
        if (busyTable && t.status !== 'occupied') busyIds.push(t.id)
        else if (!busyTable && t.status === 'occupied') freeIds.push(t.id)
      }
      const healedTables = tables.map((t) => ({ ...t }))
      if (busyIds.length > 0) {
        await db.posTable.updateMany({ where: { id: { in: busyIds } }, data: { status: 'occupied' } })
        for (const t of healedTables) if (busyIds.includes(t.id)) t.status = 'occupied'
      }
      if (freeIds.length > 0) {
        await db.posTable.updateMany({ where: { id: { in: freeIds } }, data: { status: 'available' } })
        for (const t of healedTables) if (freeIds.includes(t.id)) t.status = 'available'
      }

      return NextResponse.json(
        {
          outlets: outlets.map((o) => ({ id: o.id, name: o.name, code: o.code, type: o.type })),
          menuItems: menuItems.map(menuItemTerminalBrief),
          openOrders: openOrders.map(serializeOrder),
          inHouseGuests,
          // dedupe legacy double-seeded floor plans — Radix Select in the
          // terminal requires unique table numbers per outlet
          tables: dedupeTables(healedTables),
          // cross-module links travel as flat optional fields — banquetEvent
          // (the pax-expansion) and stay (the in-house room the guest runs)
          reservations: reservations.map((r) => ({
            ...r,
            banquetEvent: r.banquetEvent ?? null,
            stay: r.stayReservation
              ? {
                  reservationId: r.stayReservation.id,
                  confirmationNo: r.stayReservation.confirmationNo,
                  roomNumber: r.stayReservation.room?.number ?? '—',
                  guestName: `${r.stayReservation.guest?.firstName ?? ''} ${r.stayReservation.guest?.lastName ?? ''}`.trim() || 'Guest',
                  status: r.stayReservation.status,
                }
              : null,
            stayReservation: undefined,
          })),
          settings,
          companies,
          waiters,
          deliveryPersons,
        },
        { headers: NO_STORE },
      )
    }

    if (view === 'kitchen') {
      const orders = await db.posOrder.findMany({
        where: { propertyId, status: { in: ['open', 'in_progress', 'ready'] } },
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } }, outlet: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      })
      return NextResponse.json({ orders: orders.map(serializeOrder) }, { headers: NO_STORE })
    }

    // ── room-service — the Room Service view's feed: every live
    //    room-service ticket (open → served) plus today's terminal ones,
    //    enriched with room / guest / folio context so the view renders
    //    cards without extra round-trips. Table transfers to Room Service
    //    land here (orderType flip + reservation/folio link). ──
    if (view === 'room-service') {
      const now = new Date()
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const orders = await db.posOrder.findMany({
        where: {
          propertyId,
          orderType: 'room_service',
          OR: [{ status: { notIn: TERMINAL_STATUSES } }, { createdAt: { gte: startOfToday } }],
        },
        include: {
          items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } },
          outlet: { select: { name: true } },
          reservation: {
            select: {
              id: true,
              room: { select: { number: true, floor: true } },
              guest: { select: { firstName: true, lastName: true, phone: true } },
            },
          },
          folio: { select: { id: true, balance: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
      return NextResponse.json(
        {
          orders: orders.map(({ reservation, folio, ...o }) => {
            const reservationGuest =
              `${reservation?.guest?.firstName ?? ''} ${reservation?.guest?.lastName ?? ''}`.trim()
            return {
              ...serializeOrder(o),
              roomNumber: reservation?.room?.number ?? null,
              roomFloor: reservation?.room?.floor ?? null,
              guestName: o.guestName ?? (reservationGuest || null),
              guestPhone: reservation?.guest?.phone ?? o.guestPhone ?? null,
              reservationId: o.reservationId,
              folioId: o.folioId,
              folioStatus: folio?.status ?? null,
            }
          }),
        },
        { headers: NO_STORE },
      )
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
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } }, outlet: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
      return NextResponse.json({ orders: orders.map(serializeOrder) }, { headers: NO_STORE })
    }

    // ── bills — settled bills for reprint / unsettle / resettle ──
    if (view === 'bills') {
      const range = searchParams.get('range') ?? 'today'
      const q = (searchParams.get('q') ?? '').trim()
      const outletId = searchParams.get('outletId')

      const and: Record<string, unknown>[] = [
        { propertyId },
        { status: { in: ['closed', 'refunded'] } },
        // A 'closed' + 'unpaid' order is a zombie state (bad seed / legacy
        // data) — it was never actually paid, so it must NOT appear in the
        // Settled Bills tab with an "Unpaid" badge.
        { paymentStatus: { not: 'unpaid' } },
      ]
      if (outletId && outletId !== 'all') and.push({ outletId })

      const now = new Date()
      let start: Date | null = null
      if (range === 'today') start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      else if (range === '7d') start = new Date(now.getTime() - 7 * 86400000)
      else if (range === '30d') start = new Date(now.getTime() - 30 * 86400000)
      // range applies to settledAt, falling back to createdAt when null
      if (start) {
        and.push({ OR: [{ settledAt: { gte: start } }, { settledAt: null, createdAt: { gte: start } }] })
      }

      if (q) {
        const conds: Record<string, unknown>[] = [
          { billNo: { contains: q } },
          { guestName: { contains: q } },
          { serverName: { contains: q } },
        ]
        if (/^\d+$/.test(q)) conds.push({ tableNumber: Number(q) })
        and.push({ OR: conds })
      }

      const bills = await db.posOrder.findMany({
        where: { AND: and } as Parameters<typeof db.posOrder.findMany>[0]['where'],
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } }, outlet: { select: { name: true } } },
        orderBy: [{ settledAt: 'desc' }, { createdAt: 'desc' }],
        take: 300,
      })
      return NextResponse.json({ bills: bills.map(serializeOrder) }, { headers: NO_STORE })
    }

    // ── analyzer — live + recent ticket timings & server performance ──
    if (view === 'analyzer') {
      const range = searchParams.get('range') ?? 'today'
      const now = new Date()
      const start = range === '7d'
        ? new Date(now.getTime() - 7 * 86400000)
        : new Date(now.getFullYear(), now.getMonth(), now.getDate())

      const orders = await db.posOrder.findMany({
        where: { propertyId, createdAt: { gte: start } },
        include: { items: true, outlet: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      })

      const minsSince = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60000))

      const rows = orders.map((o) => ({
        id: o.id,
        billNo: normBillNo(o.billNo),
        outletName: o.outlet?.name ?? null,
        orderType: o.orderType,
        tableNumber: o.tableNumber,
        guestName: o.guestName,
        serverName: o.serverName,
        createdAt: o.createdAt.toISOString(),
        firstKotAt: o.kotPrintedAt?.toISOString() ?? null,
        servedAt: o.servedAt?.toISOString() ?? o.billPrintedAt?.toISOString() ?? null, // real delivery time, bill-print fallback
        settledAt: o.settledAt?.toISOString() ?? null,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalAmount: o.totalAmount,
        itemCount: o.items.filter((i) => i.status !== 'voided').reduce((s, i) => s + i.quantity, 0),
        kotMinutes: o.kotPrintedAt ? minsSince(o.createdAt, o.kotPrintedAt) : null,
        dineMinutes: o.settledAt ? minsSince(o.createdAt, o.settledAt) : minsSince(o.createdAt, now),
        settleMinutes: o.billPrintedAt && o.settledAt ? minsSince(o.billPrintedAt, o.settledAt) : null,
      }))

      const settledIds = new Set(rows.filter((r) => ['closed', 'refunded'].includes(r.status)).map((r) => r.id))
      const kotValues = rows.filter((r) => r.kotMinutes != null).map((r) => r.kotMinutes as number)
      const dineValues = rows.filter((r) => settledIds.has(r.id)).map((r) => r.dineMinutes ?? 0)
      const settleValues = rows.filter((r) => r.settleMinutes != null).map((r) => r.settleMinutes as number)
      const avg = (xs: number[]) => (xs.length > 0 ? round2(xs.reduce((s, x) => s + x, 0) / xs.length) : 0)

      const byServerMap = new Map<string, { orders: number; revenue: number; dine: number[] }>()
      const byOutletMap = new Map<string, { orders: number; revenue: number; dine: number[] }>()
      for (const r of rows) {
        const serverKey = r.serverName ?? 'Unassigned'
        const outletKey = r.outletName ?? 'Outlet'
        const sc = byServerMap.get(serverKey) ?? { orders: 0, revenue: 0, dine: [] }
        const oc = byOutletMap.get(outletKey) ?? { orders: 0, revenue: 0, dine: [] }
        sc.orders += 1
        oc.orders += 1
        if (settledIds.has(r.id)) {
          sc.revenue += r.totalAmount
          oc.revenue += r.totalAmount
          if (r.dineMinutes != null) {
            sc.dine.push(r.dineMinutes)
            oc.dine.push(r.dineMinutes)
          }
        }
        byServerMap.set(serverKey, sc)
        byOutletMap.set(outletKey, oc)
      }

      return NextResponse.json(
        {
          orders: rows,
          kpis: {
            orderCount: rows.length,
            avgKotMinutes: avg(kotValues),
            avgDineMinutes: avg(dineValues),
            avgSettleMinutes: avg(settleValues),
            byServer: Array.from(byServerMap.entries())
              .map(([serverName, v]) => ({
                serverName,
                orders: v.orders,
                revenue: round2(v.revenue),
                avgDineMinutes: avg(v.dine),
              }))
              .sort((a, b) => b.revenue - a.revenue),
            byOutlet: Array.from(byOutletMap.entries())
              .map(([outletName, v]) => ({
                outletName,
                orders: v.orders,
                revenue: round2(v.revenue),
                avgDineMinutes: avg(v.dine),
              }))
              .sort((a, b) => b.revenue - a.revenue),
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── payments ledger — every recorded settlement, with method details ──
    if (view === 'payments') {
      const range = searchParams.get('range') ?? 'today'
      const method = searchParams.get('method') ?? 'all'
      const outletId = searchParams.get('outletId') ?? 'all'
      const status = searchParams.get('status') ?? 'all'
      const orderId = searchParams.get('orderId')
      const q = (searchParams.get('q') ?? '').trim().toLowerCase()

      const where: Record<string, unknown> = { propertyId }
      if (method !== 'all') where.method = method
      if (status !== 'all') where.status = status
      if (orderId) where.orderId = orderId
      if (outletId !== 'all') where.order = { outletId }

      const now = new Date()
      if (range === 'today') {
        where.createdAt = { gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) }
      } else if (range === '7d') {
        where.createdAt = { gte: new Date(now.getTime() - 7 * 86400000) }
      } else if (range === '30d') {
        where.createdAt = { gte: new Date(now.getTime() - 30 * 86400000) }
      }

      if (q) {
        where.OR = [
          { customerName: { contains: q } },
          { referenceNo: { contains: q } },
          { provider: { contains: q } },
          { cardLast4: { contains: q } },
          { receivedBy: { contains: q } },
          { order: { guestName: { contains: q } } },
          { order: { outlet: { name: { contains: q } } } },
        ]
      }

      const [payments, outlets] = await Promise.all([
        db.posPayment.findMany({
          where: where as Parameters<typeof db.posPayment.findMany>[0]['where'],
          include: {
            order: {
              select: {
                id: true, billNo: true, orderType: true, tableNumber: true, guestName: true,
                status: true, paymentStatus: true, totalAmount: true, taxAmount: true,
                discountAmount: true, serverName: true,
                outlet: { select: { name: true } },
                items: { where: { status: { not: 'voided' } }, include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 500,
        }),
        orderId ? Promise.resolve([]) : db.outlet.findMany({
          where: { propertyId, active: true },
          select: { id: true, name: true },
          orderBy: { createdAt: 'asc' },
        }),
      ])

      // unsettled rows are listed but excluded from money totals entirely
      const byMethod = new Map<string, { count: number; amount: number }>()
      for (const p of payments) {
        const cur = byMethod.get(p.method) ?? { count: 0, amount: 0 }
        cur.count += 1
        if (p.status !== 'unsettled') {
          cur.amount += p.status === 'refunded' ? -p.amount : p.amount
        }
        byMethod.set(p.method, cur)
      }

      return NextResponse.json(
        {
          payments: payments.map(serializePayment),
          outlets: outlets.map((o) => ({ id: o.id, name: o.name })),
          totals: {
            count: payments.length,
            amount: round2(
              payments.reduce(
                (s, p) => (p.status === 'unsettled' ? s : s + (p.status === 'refunded' ? -p.amount : p.amount)),
                0,
              ),
            ),
            byMethod: Array.from(byMethod.entries())
              .map(([m, v]) => ({ method: m, count: v.count, amount: round2(v.amount) }))
              .sort((a, b) => b.amount - a.amount),
          },
        },
        { headers: NO_STORE },
      )
    }

    return bad('Unknown view. Use terminal | kitchen | room-service | orders | payments | bills | analyzer.')
  } catch (err) {
    console.error('[pos:GET]', err)
    return badFrom('Could not load POS data', err)
  }
}

// ─── POST actions ───────────────────────────────────────────────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const response = await handlePosPost(request)

  // ── Realtime push — every successful POS mutation fires `pos:changed`
  //    through the socket.io mini-service so every connected terminal,
  //    kitchen display and report view invalidates its caches instantly
  //    (table occupancy, open tickets, payments). Fire-and-forget: when the
  //    realtime service is down this no-ops and 8–30s polling takes over. ──
  if (response.ok) {
    try {
      const propertyId = await resolvePropertyId(request)
      const body = (await request.clone().json().catch(() => ({}))) as { action?: string }
      void broadcast('pos:changed', { propertyId, action: body.action ?? '' })
    } catch {
      // property resolution failed — the mutation itself already succeeded
    }
  }

  return response
}

async function handlePosPost(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const action = String(body.action ?? '')
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    // ── SECURITY FIX (F-07): server-side authority for money-impacting actions ──
    // Previously ANY authenticated staff token could comp 100% of bills,
    // apply unlimited discounts, void/unsettle settled bills and refund
    // payments — with a client-supplied free-text "approvedBy" as the only
    // "control". Authority is now enforced from the authenticated session:
    //   • supervisor+ : apply_discount, cancel_order
    //   • manager+   : comp_order, comp_item, void_order, refund_order,
    //                  unsettle_order
    // The recorded approver is always the authenticated identity (postedBy),
    // never client free text.
    const SUPERVISOR_ACTIONS = new Set(['apply_discount', 'cancel_order', 'add_waiter'])
    const MANAGER_ACTIONS = new Set(['comp_order', 'comp_item', 'void_order', 'refund_order', 'unsettle_order'])
    if (SUPERVISOR_ACTIONS.has(action) || MANAGER_ACTIONS.has(action)) {
      const neededRoles = MANAGER_ACTIONS.has(action)
        ? (['manager', 'gm', 'admin'] as const)
        : (['supervisor', 'manager', 'gm', 'admin'] as const)
      const roleErr = await requireRole(...neededRoles)(request, auth.user)
      if (roleErr) return roleErr
    }

    // ── create_order ──
    if (action === 'create_order') {
      const outletId = String(body.outletId ?? '')
      const orderType = String(body.orderType ?? 'dine_in')
      const rawItems = Array.isArray(body.items)
        ? (body.items as { menuItemId?: string; name?: string; price?: number; taxRate?: number; quantity: number; notes?: string }[])
        : []
      if (!outletId || rawItems.length === 0) return bad('outletId and at least one item are required')

      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)

      // reuse an existing open ticket for the same table / reservation
      let existing: { id: string } | null = null
      if (orderType === 'dine_in' && body.tableNumber != null) {
        existing = await db.posOrder.findFirst({
          where: { propertyId, outletId, tableNumber: Number(body.tableNumber), status: { notIn: TERMINAL_STATUSES } },
        })
      } else if (orderType === 'room_service' && body.reservationId) {
        existing = await db.posOrder.findFirst({
          where: { propertyId, reservationId: String(body.reservationId), status: { notIn: TERMINAL_STATUSES } },
        })
      }

      const orderId = existing?.id ?? (await db.posOrder.create({
        data: {
          propertyId,
          outletId,
          orderType,
          tableNumber: orderType === 'dine_in' && body.tableNumber != null ? Number(body.tableNumber) : null,
          guestName: body.guestName ? String(body.guestName) : null,
          guestPhone: body.guestPhone ? String(body.guestPhone) : null,
          customerAddress: body.customerAddress ? String(body.customerAddress) : null,
          customerPanVat: body.customerPanVat ? String(body.customerPanVat) : null,
          companyId: body.companyId ? String(body.companyId) : null,
          crmGuestId: body.crmGuestId ? String(body.crmGuestId) : null,
          reservationId: body.reservationId ? String(body.reservationId) : null,
          folioId: body.folioId ? String(body.folioId) : null,
          guestCount: Number(body.guestCount ?? 1) || 1,
          // waiter only when explicitly picked — the terminal no longer
          // auto-assigns the signed-in cashier (user request: no auto-select)
          serverName: body.serverName ? String(body.serverName) : null,
          // take-away rider assignment (Delivery Person box)
          deliveryPersonId: body.deliveryPersonId ? String(body.deliveryPersonId) : null,
          status: 'open',
        },
      })).id

      // reuse: refresh the customer info captured in the Customer Info tab
      // (name / phone / address / PAN-VAT / company / CRM link / rider)
      // BEFORE the items land so the serialized response carries the fresh values
      if (existing) {
        const patch: Record<string, unknown> = {}
        if (body.guestName !== undefined) patch.guestName = body.guestName ? String(body.guestName) : null
        if (body.guestPhone !== undefined) patch.guestPhone = body.guestPhone ? String(body.guestPhone) : null
        if (body.customerAddress !== undefined) patch.customerAddress = body.customerAddress ? String(body.customerAddress) : null
        if (body.customerPanVat !== undefined) patch.customerPanVat = body.customerPanVat ? String(body.customerPanVat) : null
        if (body.companyId !== undefined) patch.companyId = body.companyId ? String(body.companyId) : null
        if (body.crmGuestId !== undefined) patch.crmGuestId = body.crmGuestId ? String(body.crmGuestId) : null
        if (body.notes !== undefined) patch.notes = body.notes ? String(body.notes) : null
        if (body.deliveryPersonId !== undefined) patch.deliveryPersonId = body.deliveryPersonId ? String(body.deliveryPersonId) : null
        if (Object.keys(patch).length > 0) {
          await db.posOrder.update({
            where: { id: existing.id },
            data: patch as Parameters<typeof db.posOrder.update>[0]['data'],
          })
        }
      }

      await addItemsToOrder(orderId, rawItems, propertyId, outletId, orderType)
      // ── discount typed in the subtotal boxes travels with the punch —
      // no separate Apply step any more (user request: remove the Apply
      // button; the amount lands on the ticket with the KOT round). ──
      const punchDiscount = Math.max(0, Number(body.discountAmount ?? 0))
      if (punchDiscount > 0) {
        await db.posOrder.update({ where: { id: orderId }, data: { discountAmount: round2(punchDiscount) } })
        // audit trail — the discount must show in the Activity Log (user +
        // date/time) even though it rode along with the punch
        await logActivity(propertyId, orderId, 'discount_applied', `Discount Rs ${round2(punchDiscount)} applied`, postedBy)
      }
      // ── KOT round — every "send to kitchen" bumps the round counter so
      // this round's kitchen ticket gets a NEW KOT number. A different
      // waiter picked for the round takes over serving (serverName) and
      // their name prints on the KOT + the audit log. ──
      if (body.serverName) {
        await db.posOrder.update({
          where: { id: orderId },
          data: { serverName: String(body.serverName) },
        })
      }
      const kotRound = await db.posOrder.update({
        where: { id: orderId },
        data: { kotSeq: { increment: 1 } },
        select: { kotSeq: true, serverName: true },
      })
      const order = await recomputeOrder(orderId)

      if (orderType === 'dine_in' && body.tableNumber != null) {
        // terminal ↔ floor-plan sync: the table the ticket lands on must
        // exist as a PosTable row — create it (first free grid spot on the
        // outlet's first floor) when a quick-add / typed number has none
        await ensureTableRow(propertyId, outletId, Number(body.tableNumber))
        await db.posTable.updateMany({
          where: { propertyId, outletId, number: Number(body.tableNumber) },
          data: { status: 'occupied' },
        })
      }
      if (!existing) {
        await logActivity(
          propertyId,
          orderId,
          'order_opened',
          `${outlet.name}${body.tableNumber != null ? ` · T${Number(body.tableNumber)}` : ''}${body.guestName ? ` · ${String(body.guestName)}` : ''}`,
          postedBy,
        )
      }
      await logActivity(
        propertyId,
        orderId,
        'kot_issued',
        `KOT #${kotRound.kotSeq} · ${rawItems.length} item${rawItems.length === 1 ? '' : 's'}${kotRound.serverName ? ` · Waiter: ${kotRound.serverName}` : ''}`,
        postedBy,
      )
      // ── MICROSERVICES: fire a live kitchen notification through the
      // notification hub (port 3005) — every subscribed browser's bell
      // gets the KOT instantly; degrades silently when the hub is down ──
      void notifyHub({
        propertyId,
        category: 'activity',
        severity: 'info',
        title: `KOT #${kotRound.kotSeq} · ${outlet.name}`,
        message: `${rawItems.length} item${rawItems.length === 1 ? '' : 's'} fired to the kitchen${body.tableNumber != null ? ` · Table T${Number(body.tableNumber)}` : body.guestName ? ` · ${String(body.guestName)}` : ''}${kotRound.serverName ? ` · Waiter: ${kotRound.serverName}` : ''}`,
        // contextId = orderId → auto-resolved by the hub the moment this
        // order is delivered (kitchen marks it served) or settled — the
        // "fired to kitchen" notification then stops counting as pending
        // work in every bell (see update_order_status + close_order)
        action: { module: 'pos', subModule: 'terminal', contextId: orderId },
        dedupeKey: `kot:${orderId}:${kotRound.kotSeq}`,
        createdBy: postedBy,
        showToast: false,
      })
      // open-order count changed — refresh the Operations dashboard
      afterMutation('operations')
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── add_items ──
    if (action === 'add_items') {
      const orderId = String(body.orderId ?? '')
      const rawItems = Array.isArray(body.items)
        ? (body.items as { menuItemId?: string; name?: string; price?: number; taxRate?: number; quantity: number; notes?: string }[])
        : []
      if (!orderId || rawItems.length === 0) return bad('orderId and items are required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      // take-away rider re-assignment on a saved ticket (Delivery Person box)
      if (body.deliveryPersonId !== undefined) {
        const riderId = body.deliveryPersonId ? String(body.deliveryPersonId) : null
        if (riderId !== order.deliveryPersonId) {
          await db.posOrder.update({ where: { id: orderId }, data: { deliveryPersonId: riderId } })
        }
      }
      await addItemsToOrder(orderId, rawItems, propertyId, order.outletId ?? undefined, order.orderType)
      // ── discount typed in the subtotal boxes travels with the send —
      // applied atomically with the items (no separate Apply step). ──
      const punchDiscount = Math.max(0, Number(body.discountAmount ?? 0))
      if (punchDiscount > 0) {
        await db.posOrder.update({ where: { id: orderId }, data: { discountAmount: round2(punchDiscount) } })
        await logActivity(propertyId, orderId, 'discount_applied', `Discount Rs ${round2(punchDiscount)} applied`, postedBy)
      }
      // ── new round, new KOT — a freshly picked waiter takes over the
      // ticket (their name prints on this round's kitchen ticket); the
      // round counter gives the kitchen a new KOT number to track. ──
      const newWaiter = body.serverName ? String(body.serverName).trim() : ''
      const kotRound = await db.posOrder.update({
        where: { id: orderId },
        data: {
          kotSeq: { increment: 1 },
          ...(newWaiter && newWaiter !== order.serverName ? { serverName: newWaiter } : {}),
        },
        select: { kotSeq: true, serverName: true },
      })
      const updated = await recomputeOrder(orderId)
      await logActivity(
        propertyId,
        orderId,
        'kot_issued',
        `KOT #${kotRound.kotSeq} · ${rawItems.length} item${rawItems.length === 1 ? '' : 's'}${kotRound.serverName ? ` · Waiter: ${kotRound.serverName}` : ''}`,
        postedBy,
      )
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── update_order (user request: "Update Order" button) ──
    // One atomic sync for an ALREADY-PUNCHED ticket: new cart lines go to
    // the kitchen as a fresh KOT round, buffered qty edits apply to the
    // existing lines, and a pending discount lands on the ticket — all in
    // one mutation so the terminal's busy state and the response stay
    // consistent.
    if (action === 'update_order') {
      const orderId = String(body.orderId ?? '')
      const rawItems = Array.isArray(body.items)
        ? (body.items as { menuItemId?: string; name?: string; price?: number; taxRate?: number; quantity: number; notes?: string }[])
        : []
      const qtyEdits = Array.isArray(body.qtyEdits)
        ? (body.qtyEdits as { itemId?: string; quantity?: number }[])
            .map((e) => ({ itemId: String(e.itemId ?? ''), quantity: Math.floor(Number(e.quantity ?? 0)) }))
            .filter((e) => e.itemId && Number.isFinite(e.quantity))
        : []
      const hasDiscount = body.discountAmount !== undefined
      const discountAmount = Math.max(0, Number(body.discountAmount ?? 0))
      if (!orderId) return bad('orderId is required')
      if (rawItems.length === 0 && qtyEdits.length === 0 && !hasDiscount && body.serverName === undefined && body.deliveryPersonId === undefined) {
        return bad('Nothing to update — items, qtyEdits, discountAmount, serverName or deliveryPersonId')
      }
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      // 1) new lines → kitchen (KOT round bumps only when items ship)
      if (rawItems.length > 0) {
        await addItemsToOrder(orderId, rawItems, propertyId, order.outletId ?? undefined, order.orderType)
      }

      // 2) buffered qty edits on the existing lines (0 voids the line)
      let qtyApplied = 0
      for (const edit of qtyEdits) {
        const item = await db.orderItem.findFirst({ where: { id: edit.itemId, orderId } })
        if (!item) continue
        if (edit.quantity <= 0) {
          await db.orderItem.update({ where: { id: edit.itemId }, data: { status: 'voided', quantity: 0, totalPrice: 0 } })
        } else if (edit.quantity !== item.quantity) {
          await db.orderItem.update({
            where: { id: edit.itemId },
            data: { quantity: edit.quantity, totalPrice: round2(item.unitPrice * edit.quantity) },
          })
        }
        qtyApplied++
      }

      // 3) order-level fields — pending discount + waiter/rider refresh
      const patch: Record<string, unknown> = {}
      if (hasDiscount) patch.discountAmount = round2(discountAmount)
      if (body.serverName !== undefined) {
        const v = String(body.serverName ?? '').trim()
        patch.serverName = v === '' ? null : v
      }
      if (body.deliveryPersonId !== undefined) {
        const v = String(body.deliveryPersonId ?? '').trim()
        patch.deliveryPersonId = v === '' ? null : v
      }

      let kotSeq = order.kotSeq
      if (rawItems.length > 0) {
        const r = await db.posOrder.update({
          where: { id: orderId },
          data: { kotSeq: { increment: 1 }, ...patch },
          select: { kotSeq: true, serverName: true },
        })
        kotSeq = r.kotSeq
        await logActivity(
          propertyId,
          orderId,
          'kot_issued',
          `KOT #${kotSeq} · update — ${rawItems.length} item${rawItems.length === 1 ? '' : 's'}${qtyApplied > 0 ? ` · ${qtyApplied} qty change${qtyApplied === 1 ? '' : 's'}` : ''}${r.serverName ? ` · Waiter: ${r.serverName}` : ''}`,
          postedBy,
        )
      } else if (Object.keys(patch).length > 0) {
        await db.posOrder.update({ where: { id: orderId }, data: patch as Parameters<typeof db.posOrder.update>[0]['data'] })
        // dedicated discount audit row when a discount was staged (> 0) —
        // the generic order_updated row below also mentions it, but the
        // Activity Log's Discount Applied chip/filter counts dedicated rows
        if (hasDiscount && discountAmount > 0) {
          await logActivity(propertyId, orderId, 'discount_applied', `Discount Rs ${round2(discountAmount)} applied`, postedBy)
        }
        await logActivity(
          propertyId,
          orderId,
          'order_updated',
          `Ticket updated${qtyApplied > 0 ? ` · ${qtyApplied} qty change${qtyApplied === 1 ? '' : 's'}` : ''}${hasDiscount ? ` · discount ${discountAmount > 0 ? discountAmount : 'cleared'}` : ''}`,
          postedBy,
        )
      }

      const updated = await recomputeOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── update_item_qty ──
    // PERF/atomicity: qty update + order recompute run in one transaction
    // so a concurrent punch can never compute totals against stale rows.
    if (action === 'update_item_qty') {
      const itemId = String(body.itemId ?? '')
      const qty = Math.floor(Number(body.quantity ?? 0))
      const item = await db.orderItem.findFirst({
        where: { id: itemId, propertyId },
        include: { order: true },
      })
      if (!item) return bad('Item not found', 404)
      if (isTerminal(item.order.status)) return bad('Order is already settled')

      await db.$transaction([
        qty <= 0
          ? db.orderItem.update({ where: { id: itemId }, data: { status: 'voided', quantity: 0, totalPrice: 0 } })
          : db.orderItem.update({
              where: { id: itemId },
              data: { quantity: qty, totalPrice: round2(item.unitPrice * qty) },
            }),
      ])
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

    // ── rename_item (bill presentation) ──
    // Sets the customer-facing label printed on the INVOICE BILL. The
    // original menu name is untouched: KOT/BOT keep printing it, the DB
    // keeps both, and any future bill (re)print shows the renamed label.
    if (action === 'rename_item') {
      const itemId = String(body.itemId ?? '')
      const displayName = String(body.displayName ?? '').trim()
      if (!itemId) return bad('itemId is required')
      if (!displayName) return bad('A new bill name is required')
      if (displayName.length > 80) return bad('Bill name is too long (max 80 chars)')
      const item = await db.orderItem.findFirst({
        where: { id: itemId, propertyId },
        include: { order: true, menuItem: { select: { name: true, taxRate: true, category: true, station: true } } },
      })
      if (!item) return bad('Item not found', 404)
      if (isTerminal(item.order.status)) return bad('Order is already settled')
      if (displayName === item.menuItem.name) return bad('The bill name matches the original item name')

      await db.orderItem.update({ where: { id: itemId }, data: { displayName } })
      if (displayName !== (item.displayName ?? '')) {
        await logActivity(
          propertyId,
          item.orderId,
          'item_renamed',
          `${item.menuItem.name} → “${displayName}” (bill name)`,
          postedBy,
        )
      }
      const order = await recomputeOrder(item.orderId)
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── update_order_status ──
    if (action === 'update_order_status') {
      const orderId = String(body.orderId ?? '')
      const status = String(body.status ?? '')
      if (!['open', 'in_progress', 'ready', 'served'].includes(status)) return bad('Invalid order status')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { outlet: { select: { name: true } } },
      })
      if (!order) return bad('Order not found', 404)
      // terminal statuses (closed / cancelled / voided / refunded) are
      // frozen — re-marking a dead ticket "served" would corrupt delivery
      // reports and the kitchen's completed counts
      if (isTerminal(order.status)) return bad('Order is already settled')

      const delivered = status === 'served' && order.status !== 'served'
      await db.posOrder.update({
        where: { id: orderId },
        data: {
          status,
          // stamp the FIRST delivery time — analytics fire→deliver timing
          // uses the real served moment, not the bill-print approximation
          ...(delivered && !order.servedAt ? { servedAt: new Date() } : {}),
        },
      })

      if (delivered) {
        const outletName = order.outlet?.name ?? 'Outlet'
        const target =
          order.orderType === 'take_away'
            ? `${outletName} · Take-away`
            : order.orderType === 'room_service'
              ? `${outletName} · Room service`
              : order.tableNumber != null
                ? `${outletName} · Table T${order.tableNumber}`
                : outletName
        await logActivity(
          propertyId,
          orderId,
          'order_served',
          `Delivered · ${target}${order.guestName ? ` · ${order.guestName}` : ''}`,
          postedBy,
        )
        // ── MICROSERVICES: DELIVERED notification through the notification
        // hub — the terminal / front desk sees the delivery live in every
        // bell; degrades silently when the hub is down. Its contextId uses
        // the `served:` namespace so the KOT resolve below can never clear
        // this brand-new notification itself (see close_order for the
        // full lifecycle). ──
        void notifyHub({
          propertyId,
          category: 'activity',
          severity: 'success',
          title: `Delivered · ${target}`,
          message: `Order delivered${order.guestName ? ` · ${order.guestName}` : ''} · by ${postedBy}`,
          action: { module: 'pos', subModule: 'orders', contextId: `served:${orderId}` },
          dedupeKey: `served:${orderId}`,
          createdBy: postedBy,
        })
        // ── LIFECYCLE RESOLUTION: the order's "fired to kitchen" KOT
        // notifications (contextId = orderId) are finished work now —
        // they stop counting as unread in every bell, live. ──
        void resolveHubNotifications(propertyId, [orderId])
      }

      afterMutation('operations') // open-order state feeds the audit checklists
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── apply_discount ──
    if (action === 'apply_discount') {
      const orderId = String(body.orderId ?? '')
      const discountAmount = Math.max(0, Number(body.discountAmount ?? 0))
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')
      await db.posOrder.update({ where: { id: orderId }, data: { discountAmount: round2(discountAmount) } })
      // audit trail — discounts are a supervisor action, they must show up in
      // the Activity Log report (user + date/time), like comps and voids do
      await logActivity(propertyId, orderId, 'discount_applied', `Discount Rs ${round2(discountAmount)} applied${order.discountAmount > 0 && discountAmount === 0 ? ' — removed' : ''}`, postedBy)
      const updated = await recomputeOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── close_order (multi-method payment + integrations) ──
    if (action === 'close_order') {
      const orderId = String(body.orderId ?? '')

      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { outlet: true, items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } } },
      })
      if (!order) return bad('Order not found', 404)
      if (order.status === 'closed') return bad('Order is already closed')
      if (order.status === 'voided') return bad('Order was voided')
      if (order.status === 'cancelled') return bad('Order was cancelled')
      if (order.status === 'refunded') return bad('Order was refunded — open a new ticket instead')

      const activeItems = order.items.filter((i) => i.status !== 'voided')
      if (activeItems.length === 0) return bad('Nothing to settle — all items were removed')

      // ── normalize payments[] (split-capable; legacy paymentMethod accepted) ──
      interface PaymentInput {
        method: string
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
        notes?: string
      }
      let payments: PaymentInput[]
      if (Array.isArray(body.payments)) {
        payments = (body.payments as PaymentInput[]).map((p) => ({
          ...p,
          method: String(p.method ?? ''),
          amount: round2(Number(p.amount ?? 0)),
        }))
      } else if (body.paymentMethod) {
        payments = [{
          method: String(body.paymentMethod),
          amount: order.totalAmount,
          tenderedAmount: body.tenderedAmount != null ? Number(body.tenderedAmount) : undefined,
        }]
      } else {
        payments = []
      }
      payments = payments.filter((p) => p.method && p.amount > 0)
      if (payments.length === 0) return bad('At least one payment (method + amount) is required')

      const grandTotal = order.totalAmount // includes service charge + rounding
      const paidSum = round2(payments.reduce((s, p) => s + p.amount, 0))
      if (Math.abs(paidSum - grandTotal) > 0.011) {
        return bad(`Payments total ${paidSum.toFixed(2)} must equal the amount due ${grandTotal.toFixed(2)}`)
      }
      const hasRoomCharge = payments.some((p) => p.method === 'room_charge')
      if (hasRoomCharge && payments.length > 1) {
        return bad('Charge-to-room must be the only payment method on a ticket')
      }
      if (payments.filter((p) => p.method === 'credit').length > 1) {
        return bad('Only one credit (city-ledger) payment per ticket')
      }

      const net = round2(grandTotal - order.taxAmount)
      const outletName = order.outlet?.name ?? 'Outlet'
      const outletCode = order.outlet?.code

      // ── Charge to room: folio transaction + AR journal ──
      let roomCharge: { folioId: string; reservationId: string } | null = null
      let roomChargeTxnId: string | null = null
      if (hasRoomCharge) {
        const p = payments.find((x) => x.method === 'room_charge')!
        const reservationId = String(p.reservationId ?? body.reservationId ?? order.reservationId ?? '')
        if (!reservationId) return bad('Select the in-house guest to charge')
        const folioId = String(p.folioId ?? body.folioId ?? order.folioId ?? '') || null
        let folio =
          (folioId ? await db.folio.findFirst({ where: { id: folioId, propertyId } }) : null) ??
          (await db.folio.findFirst({ where: { reservationId, propertyId, status: 'open' } }))
        // a checked-in reservation can exist without any folio (walk-in /
        // import gap) — auto-create an open guest folio so the room charge
        // always lands on the guest ledger instead of failing the settle
        if (!folio) {
          const reservation = await db.reservation.findFirst({
            where: { id: reservationId, propertyId },
            select: { guestId: true },
          })
          if (reservation?.guestId) {
            folio = await db.folio.create({
              data: {
                reservationId,
                guestId: reservation.guestId,
                folioType: 'guest',
                status: 'open',
                balance: 0,
                propertyId,
              },
            })
          }
        }
        if (!folio) return bad('No open folio found for that guest')

        const transactionType =
          order.outlet?.type === 'spa' ? 'spa'
          : order.outlet?.type === 'business_center' ? 'business_center'
          : 'f_and_b'
        const summary = activeItems.slice(0, 3).map((i) => i.menuItem.name).join(', ') + (activeItems.length > 3 ? ` +${activeItems.length - 3}` : '')

        const folioTxn = await db.folioTransaction.create({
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
        roomChargeTxnId = folioTxn.id
        await db.folio.update({ where: { id: folio.id }, data: { balance: { increment: grandTotal } } })
        // the front-desk folio list is server-cached (getOrSet) — drop it so
        // the POS room-charge amount shows at the desk immediately
        afterMutation('folio')
        roomCharge = { folioId: folio.id, reservationId }
        p.folioId = folio.id
        p.reservationId = reservationId
      }

      // ── Record EVERY payment in the PosPayment ledger ──
      await db.posPayment.createMany({
        data: payments.map((p) => ({
          orderId: order.id,
          method: p.method,
          amount: p.amount,
          tenderedAmount: p.tenderedAmount != null ? round2(p.tenderedAmount) : null,
          changeAmount: p.changeAmount != null ? round2(p.changeAmount) : null,
          cardType: p.cardType || null,
          cardLast4: p.cardLast4 ? p.cardLast4.replace(/\D/g, '').slice(-4) : null,
          authCode: p.authCode || null,
          provider: p.provider || null,
          referenceNo: p.referenceNo || null,
          customerName: p.customerName || null,
          customerPhone: p.customerPhone || null,
          dueDate: p.dueDate ? new Date(p.dueDate) : null,
          reservationId: p.reservationId || null,
          folioId: p.folioId || null,
          status: 'completed',
          receivedBy: postedBy,
          notes: p.notes || null,
          propertyId,
        })),
      })

      const paymentStatus =
        payments.length > 1 ? 'paid_split'
        : payments[0].method === 'cash' ? 'paid_cash'
        : payments[0].method === 'card' ? 'paid_card'
        : payments[0].method === 'wallet_bank' ? 'paid_wallet'
        : payments[0].method === 'credit' ? 'paid_credit'
        : 'room_charge'

      // ── Bill numbering: assign on first settlement, keep on resettle ──
      const billNo = await assignBillNo(propertyId, order)

      await db.posOrder.update({
        where: { id: order.id },
        data: {
          status: 'closed',
          paymentStatus,
          folioId: roomCharge?.folioId ?? order.folioId,
          reservationId: roomCharge?.reservationId ?? order.reservationId,
          billNo,
          settledAt: new Date(), // resettle refreshes the time, billNo is kept
          settledBy: postedBy,
        },
      })
      await releaseTable(propertyId, order.outletId, order.tableNumber)
      // a SEATED booking whose bill settled has finished its service —
      // the reservation completes with the ticket (never stays Re. Occupied)
      await resolveSeatedReservation(order.id, 'completed', `bill ${billNo} settled`)
      await logActivity(
        propertyId,
        order.id,
        'settled',
        `Bill ${billNo} settled via ${payments.map((p) => p.method).join('+')}`,
        postedBy,
      )
      // ── MICROSERVICES: payment notification through the notification
      // hub — the front desk / cash office sees every settlement live in
      // their bell (toast on delivery); degrades silently when down ──
      void notifyHub({
        propertyId,
        category: 'payment',
        severity: 'success',
        title: `Bill ${billNo} settled · Rs ${grandTotal.toLocaleString('en-IN')}`,
        message: `${outletName} · ${payments.map((p) => p.method.replace('_', ' ')).join(' + ')}${order.tableNumber != null ? ` · Table T${order.tableNumber}` : order.orderType === 'room_service' ? ' · Room service' : order.orderType === 'take_away' ? ' · Take-away' : ''} · by ${postedBy}`,
        // `settled:` namespace — settlements are informational and stay
        // unread until each user reads them; the close below resolves the
        // order's KOT / Delivered notifications instead
        action: { module: 'pos', subModule: 'payments', contextId: `settled:${order.id}` },
        dedupeKey: `settle:${order.id}:${billNo}`,
        createdBy: postedBy,
      })
      // ── LIFECYCLE RESOLUTION: the ticket is fully finished — resolve its
      // kitchen notifications (KOT rounds, contextId = orderId) and its
      // Delivered notification (`served:` namespace) so no finished work
      // keeps nagging bells as unread. The settlement notification above
      // uses a different contextId, so it is untouched. ──
      void resolveHubNotifications(propertyId, [order.id, `served:${order.id}`])
      // settled revenue + payments feed the Operations dashboard (night
      // audit / day close / cashier summary) — drop its server cache
      afterMutation('operations')

      // ── Accounting: one journal per order, DR lines per method ──
      // (propertyId passed so account lookups stay property-scoped and can
      // self-heal a missing chart of accounts)
      if (roomCharge) {
        const posted = await postPosRoomCharge({
          orderId: order.id, folioId: roomCharge.folioId, outletName, outletCode,
          amount: net, taxAmount: order.taxAmount, postedBy, propertyId,
        })
        // LINK the folio transaction to its journal — without journalEntryId
        // the sync-sales backfill cannot tell this charge is already posted
        // and would double-post it on the next run.
        if (posted.entryId && roomChargeTxnId) {
          await db.folioTransaction.update({
            where: { id: roomChargeTxnId },
            data: { journalEntryId: posted.entryId },
          }).catch(() => {})
        }
      }
      const directPayments = payments.filter((p) => p.method !== 'room_charge')
      if (directPayments.length > 0) {
        await postPosSettlement({
          orderId: order.id, outletName, outletCode,
          payments: directPayments.map((p) => ({
            method: p.method,
            amount: p.amount,
            reference:
              p.method === 'card' ? [p.cardType, p.cardLast4].filter(Boolean).join(' • ')
              : p.method === 'wallet_bank' ? p.provider
              : p.method === 'credit' ? p.customerName
              : undefined,
          })),
          amount: net, taxAmount: order.taxAmount, postedBy, propertyId,
        })
      }

      // ── Inventory: decrement recipe-linked stock ──
      await decrementInventoryForOrder(order.id)

      const settled = await loadOrder(order.id)
      return NextResponse.json(
        {
          ok: true,
          orderId: order.id,
          paymentStatus,
          paymentsCreated: payments.length,
          billNo,
          order: settled ? serializeOrder(settled) : null,
        },
        { headers: NO_STORE },
      )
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
      await releaseTable(propertyId, order.outletId, order.tableNumber)
      // the whole ticket was voided — a seated booking behind it never
      // really dined; release it back so the card/list don't say Re. Occupied
      await resolveSeatedReservation(orderId, 'cancelled', 'ticket voided')
      await logActivity(propertyId, orderId, 'order_voided', reason, postedBy)
      afterMutation('operations') // open-order count + revenue changed
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── refund_order (any method; reverses payments, folio & journal) ──
    if (action === 'refund_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '')
      if (!reason) return bad('A refund reason is required')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { outlet: true, payments: true },
      })
      if (!order) return bad('Order not found', 404)
      if (order.status !== 'closed') return bad('Only settled orders can be refunded')
      if (order.payments.length === 0) return bad('No payment records found for this order')

      const grandTotal = order.totalAmount
      const net = round2(grandTotal - order.taxAmount)
      const outletName = order.outlet?.name ?? 'Outlet'
      const outletCode = order.outlet?.code

      // reverse the folio transaction for room-charge settlements
      const roomPayment = order.payments.find((p) => p.method === 'room_charge' && p.folioId)
      if (roomPayment?.folioId) {
        const folio = await db.folio.findFirst({ where: { id: roomPayment.folioId, propertyId } })
        if (folio) {
          await db.folioTransaction.create({
            data: {
              folioId: folio.id,
              transactionType: 'miscellaneous',
              description: `POS refund — ${outletName} (${reason.slice(0, 48)})`,
              amount: -net,
              taxAmount: -order.taxAmount,
              totalAmount: -grandTotal,
              reference: `POS-RF-${order.id.slice(0, 8)}`,
              outlet: outletName,
              postedBy,
              propertyId,
            },
          })
          await db.folio.update({ where: { id: folio.id }, data: { balance: { decrement: grandTotal } } })
          // reversed folio balance — drop the cached folio list so the desk
          // sees the corrected amount immediately
          afterMutation('folio')
        }
      }

      await db.posPayment.updateMany({ where: { orderId: order.id }, data: { status: 'refunded' } })
      await db.posOrder.update({
        where: { id: orderId },
        data: { status: 'refunded', refundedAt: new Date(), refundReason: reason },
      })
      if (order.orderType === 'dine_in') {
        await releaseTable(propertyId, order.outletId, order.tableNumber)
      }

      // reversal journal: DR Revenue + DR VAT, CR each original method account
      await postPosRefund({
        orderId: order.id, outletName, outletCode,
        payments: order.payments.map((p) => ({
          method: p.method, amount: p.amount,
          reference: p.customerName ?? p.provider ?? undefined,
        })),
        amount: net, taxAmount: order.taxAmount, reason, postedBy, propertyId,
      })

      // restore recipe-linked inventory stock
      await restoreInventoryForOrder(order.id)

      await logActivity(propertyId, orderId, 'order_refunded', reason, postedBy)
      afterMutation('operations') // settled revenue reversed
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── update_guest ──
    if (action === 'update_guest') {
      const orderId = String(body.orderId ?? '')
      if (!orderId) return bad('orderId is required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      const data: Record<string, unknown> = {}
      if (body.guestName !== undefined) {
        const v = body.guestName == null ? '' : String(body.guestName).trim()
        data.guestName = v === '' ? null : v
      }
      // waiter re-assignment on a saved ticket (terminal's Waiter picker)
      if (body.serverName !== undefined) {
        const v = body.serverName == null ? '' : String(body.serverName).trim()
        data.serverName = v === '' ? null : v
      }
      if (body.guestPhone !== undefined) {
        const v = body.guestPhone == null ? '' : String(body.guestPhone).trim()
        data.guestPhone = v === '' ? null : v
      }
      if (body.guestCount !== undefined) {
        data.guestCount = Math.max(1, Math.floor(Number(body.guestCount) || 1))
      }
      if (body.notes !== undefined) {
        const v = body.notes == null ? '' : String(body.notes).trim()
        data.notes = v === '' ? null : v
      }
      // ── Customer Info tab fields ──
      if (body.customerAddress !== undefined) {
        const v = body.customerAddress == null ? '' : String(body.customerAddress).trim()
        data.customerAddress = v === '' ? null : v
      }
      if (body.customerPanVat !== undefined) {
        const v = body.customerPanVat == null ? '' : String(body.customerPanVat).trim()
        data.customerPanVat = v === '' ? null : v
      }
      if (body.companyId !== undefined) {
        const v = body.companyId == null ? '' : String(body.companyId).trim()
        data.companyId = v === '' ? null : v
      }
      if (body.crmGuestId !== undefined) {
        const v = body.crmGuestId == null ? '' : String(body.crmGuestId).trim()
        data.crmGuestId = v === '' ? null : v
      }
      // take-away rider re-assignment on a saved ticket (Delivery Person box)
      if (body.deliveryPersonId !== undefined) {
        const v = body.deliveryPersonId == null ? '' : String(body.deliveryPersonId).trim()
        data.deliveryPersonId = v === '' ? null : v
      }
      if (Object.keys(data).length === 0) {
        return bad('Nothing to update — provide guestName, guestPhone, guestCount, notes, customerAddress, customerPanVat, companyId, crmGuestId or deliveryPersonId')
      }

      await db.posOrder.update({
        where: { id: orderId },
        data: data as Parameters<typeof db.posOrder.update>[0]['data'],
      })
      await logActivity(propertyId, orderId, 'guest_updated', `Updated ${Object.keys(data).join(', ')}`, postedBy)
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── create_company (Customer Info tab '+' button) ──
    if (action === 'create_company') {
      const name = String(body.name ?? '').trim()
      if (!name) return bad('Company name is required')

      // upsert semantics — a company with the same name just wakes up
      const existingCompany = await db.posCompany.findFirst({
        where: { propertyId, name },
      })
      if (existingCompany) {
        if (existingCompany.active) return bad(`“${name}” already exists`, 409)
        const revived = await db.posCompany.update({
          where: { id: existingCompany.id },
          data: { active: true } })
        return NextResponse.json({ company: revived }, { headers: NO_STORE })
      }

      const company = await db.posCompany.create({
        data: {
          propertyId,
          name,
          address: body.address ? String(body.address).trim() : null,
          panVatNo: body.panVatNo ? String(body.panVatNo).trim() : null,
          phone: body.phone ? String(body.phone).trim() : null,
          contactPerson: body.contactPerson ? String(body.contactPerson).trim() : null,
        },
      })
      await logActivity(propertyId, null, 'company_created', `Company “${name}” created`, postedBy)
      return NextResponse.json({ company }, { headers: NO_STORE })
    }

    // ── merge_tables (Table tab — join tables for a big party) ──
    // Moves every open dine-in bill from the source tables onto the primary
    // table (merging them into the primary's newest bill), then frees the
    // source tables. The floor plan instantly reflects one big party.
    if (action === 'merge_tables') {
      const outletId = String(body.outletId ?? '')
      const primaryTableNumber = Number(body.primaryTableNumber)
      const sourceTableNumbers = Array.isArray(body.sourceTableNumbers)
        ? (body.sourceTableNumbers as unknown[]).map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
        : []
      if (!outletId || !Number.isFinite(primaryTableNumber) || primaryTableNumber <= 0 || sourceTableNumbers.length === 0) {
        return bad('outletId, primaryTableNumber and at least one sourceTableNumber are required')
      }
      if (sourceTableNumbers.includes(primaryTableNumber)) {
        return bad('The primary table cannot also be a source')
      }

      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)

      const openAtTables = await db.posOrder.findMany({
        where: {
          propertyId,
          outletId,
          orderType: 'dine_in',
          tableNumber: { in: [primaryTableNumber, ...sourceTableNumbers] },
          status: { notIn: TERMINAL_STATUSES },
        },
        orderBy: { createdAt: 'asc' },
      })
      for (const o of openAtTables) {
        if (isTerminal(o.status)) return bad(`Order ${o.billNo ?? o.id.slice(-6)} is already closed`)
      }

      const primaryOrders = openAtTables.filter((o) => o.tableNumber === primaryTableNumber)
      const target = primaryOrders.length > 0
        ? primaryOrders.reduce((a, b) => (new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b))
        : null

      const sourceOrders = openAtTables.filter((o) => o.tableNumber !== primaryTableNumber)
      const movedTables: number[] = []

      for (const src of sourceOrders) {
        if (target) {
          // fold this bill into the primary bill (same semantics as merge_orders)
          await db.orderItem.updateMany({ where: { orderId: src.id }, data: { orderId: target.id } })
          let mergedIds: string[] = []
          try {
            const parsed: unknown = target.mergedFrom ? JSON.parse(target.mergedFrom) : []
            if (Array.isArray(parsed)) mergedIds = parsed.map(String)
          } catch { mergedIds = [] }
          await db.posOrder.update({
            where: { id: src.id },
            data: {
              status: 'voided',
              voidedAt: new Date(),
              voidReason: `Table merged into T${primaryTableNumber}`,
            },
          })
          await db.posOrder.update({
            where: { id: target.id },
            data: { mergedFrom: JSON.stringify([...mergedIds, src.id]) },
          })
        } else {
          // no bill at the primary yet — just move the ticket over
          await db.posOrder.update({
            where: { id: src.id },
            data: { tableNumber: primaryTableNumber },
          })
        }
        if (src.tableNumber != null) movedTables.push(src.tableNumber)
      }

      // free the source tables + stamp them for the floor plan
      for (const n of sourceTableNumbers) {
        await db.posTable.updateMany({
          where: { propertyId, outletId, number: n },
          data: { status: 'available', notes: `Merged into T${primaryTableNumber}` },
        })
      }
      // the primary table must exist as a floor-plan row (sync guarantee)
      await ensureTableRow(propertyId, outletId, primaryTableNumber)
      await db.posTable.updateMany({
        where: { propertyId, outletId, number: primaryTableNumber },
        data: { status: 'occupied' },
      })

      if (target) await recomputeOrder(target.id)
      await logActivity(
        propertyId,
        target?.id ?? null,
        'tables_merged',
        `Tables ${sourceTableNumbers.map((n) => `T${n}`).join(', ')} merged into T${primaryTableNumber} · ${sourceOrders.length} bill${sourceOrders.length === 1 ? '' : 's'} moved`,
        postedBy,
      )
      const updated = target ? await loadOrder(target.id) : null
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null, movedTables }, { headers: NO_STORE })
    }

    // ── update_table_features (Table tab — feature chips editor) ──
    if (action === 'update_table_features') {
      const tableId = String(body.tableId ?? '')
      const features = body.features == null ? '' : String(body.features).trim()
      if (!tableId) return bad('tableId is required')

      const table = await db.posTable.findFirst({ where: { id: tableId, propertyId } })
      if (!table) return bad('Table not found', 404)

      await db.posTable.update({
        where: { id: tableId },
        data: { features: features === '' ? null : features },
      })
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ── transfer_table ──
    // Two destinations from the Table Transfer menu:
    //   • another table (toTableNumber) — the classic move
    //   • Room Service (toRoomService + reservationId) — the ticket converts
    //     to a room-service order charged to the guest's folio and the
    //     table is CLEARED (released) for the next party
    if (action === 'transfer_table') {
      const orderId = String(body.orderId ?? '')
      const toTableNumber = Number(body.toTableNumber)
      const toRoomService = body.toRoomService === true
      const toTakeAway = body.toTakeAway === true
      const toBanquet = body.toBanquet === true
      const reason = body.reason ? String(body.reason).trim() : ''
      if (!orderId) return bad('orderId is required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already closed')
      if (order.orderType !== 'dine_in') return bad('Only dine-in orders can change tables')

      // ── Transfer to Room Service — clear the table, charge the folio ──
      if (toRoomService) {
        const reservationId = String(body.reservationId ?? '')
        if (!reservationId) return bad('reservationId is required for a room-service transfer')
        const reservation = await db.reservation.findFirst({
          where: { id: reservationId, propertyId, status: 'checked_in' },
          include: {
            room: { select: { number: true } },
            guest: { select: { firstName: true, lastName: true } },
            folios: { where: { status: 'open' }, select: { id: true }, take: 1 },
          },
        })
        if (!reservation) return bad('In-house guest not found — the guest must be checked in', 404)
        const folioId = reservation.folios[0]?.id ?? null
        const fromTable = order.tableNumber
        const roomLabel = reservation.room?.number ?? '—'
        const reservationGuestName =
          `${reservation.guest?.firstName ?? ''} ${reservation.guest?.lastName ?? ''}`.trim()
        const guestName = order.guestName ?? (reservationGuestName || null)

        await db.posOrder.update({
          where: { id: orderId },
          data: { orderType: 'room_service', tableNumber: null, reservationId, folioId, guestName },
        })
        // the table is cleared for the next party
        if (order.outletId && fromTable != null) {
          await releaseTable(propertyId, order.outletId, fromTable)
        }
        await logActivity(
          propertyId,
          orderId,
          'table_transferred',
          `T${fromTable ?? '—'} → Room ${roomLabel} (room service, table cleared)${reason ? `: ${reason}` : ''}`,
          postedBy,
        )
        const updatedRs = await loadOrder(orderId)
        return NextResponse.json({ order: updatedRs ? serializeOrder(updatedRs) : null }, { headers: NO_STORE })
      }

      // ── Transfer to Take-away — the ticket leaves the table and becomes a
      //    take-away order (user request: more transfer destinations). The
      //    delivery rider / customer details are completed in Customer Info
      //    before the next punch; an optional rider can ride along here. ──
      if (toTakeAway) {
        const fromTable = order.tableNumber
        const riderId = body.deliveryPersonId ? String(body.deliveryPersonId) : null
        await db.posOrder.update({
          where: { id: orderId },
          data: {
            orderType: 'take_away',
            tableNumber: null,
            ...(riderId ? { deliveryPersonId: riderId } : {}),
          },
        })
        if (order.outletId && fromTable != null) {
          await releaseTable(propertyId, order.outletId, fromTable)
        }
        await logActivity(
          propertyId,
          orderId,
          'table_transferred',
          `T${fromTable ?? '—'} → Take-away (table cleared)${reason ? `: ${reason}` : ''}`,
          postedBy,
        )
        const updatedTa = await loadOrder(orderId)
        return NextResponse.json({ order: updatedTa ? serializeOrder(updatedTa) : null }, { headers: NO_STORE })
      }

      // ── Transfer to Banquet — the ticket becomes a banquet (event) order
      //    and the table is freed for the floor (user request). An optional
      //    eventId links it straight to that event's BEO; without one the
      //    ticket surfaces under "Transferred Tickets" in Events & Banquet
      //    where it can be linked later (link_banquet_ticket). ──
      if (toBanquet) {
        const eventId = body.eventId ? String(body.eventId) : null
        let event: { id: string; name: string } | null = null
        if (eventId) {
          const found = await db.event.findFirst({ where: { id: eventId, propertyId } })
          if (!found) return bad('Event not found', 404)
          event = found
        }
        const fromTable = order.tableNumber
        await db.posOrder.update({
          where: { id: orderId },
          data: {
            orderType: 'banquet',
            tableNumber: null,
            ...(event ? { eventId: event.id } : {}),
          },
        })
        if (order.outletId && fromTable != null) {
          await releaseTable(propertyId, order.outletId, fromTable)
        }
        await logActivity(
          propertyId,
          orderId,
          'table_transferred',
          `T${fromTable ?? '—'} → Banquet${event ? ` (${event.name})` : ' (table cleared)'}${reason ? `: ${reason}` : ''}`,
          postedBy,
        )
        afterMutation('events') // the Events & Banquet feed (BEO posTickets + unlinked Transferred Tickets) must not serve its 'medium' server cache after this
        afterMutation('operations')
        const updatedBq = await loadOrder(orderId)
        return NextResponse.json({ order: updatedBq ? serializeOrder(updatedBq) : null }, { headers: NO_STORE })
      }

      if (!Number.isFinite(toTableNumber) || toTableNumber <= 0) {
        return bad('orderId and a positive toTableNumber are required')
      }

      const clash = await db.posOrder.findFirst({
        where: {
          propertyId,
          outletId: order.outletId ?? undefined,
          tableNumber: toTableNumber,
          id: { not: order.id },
          status: { notIn: TERMINAL_STATUSES },
        },
      })
      if (clash) return bad(`Table ${toTableNumber} is already occupied by another open ticket`)

      const fromTable = order.tableNumber
      await db.posOrder.update({ where: { id: orderId }, data: { tableNumber: toTableNumber } })
      if (order.outletId) {
        // the destination table must exist as a floor-plan row (sync
        // guarantee — same rule as create_order)
        await ensureTableRow(propertyId, order.outletId, toTableNumber)
        if (fromTable != null) {
          await releaseTable(propertyId, order.outletId, fromTable)
        }
        await db.posTable.updateMany({
          where: { propertyId, outletId: order.outletId, number: toTableNumber },
          data: { status: 'occupied' },
        })
      }
      await logActivity(
        propertyId,
        orderId,
        'table_transferred',
        `T${fromTable ?? '—'} → T${toTableNumber}${reason ? `: ${reason}` : ''}`,
        postedBy,
      )
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── merge_orders ──
    if (action === 'merge_orders') {
      const targetOrderId = String(body.targetOrderId ?? '')
      const sourceOrderIds = Array.isArray(body.sourceOrderIds)
        ? (body.sourceOrderIds as unknown[]).map((v) => String(v)).filter(Boolean)
        : []
      if (!targetOrderId || sourceOrderIds.length === 0) return bad('targetOrderId and sourceOrderIds are required')
      if (sourceOrderIds.includes(targetOrderId)) return bad('Cannot merge a bill into itself')

      const found = await db.posOrder.findMany({
        where: { id: { in: [targetOrderId, ...sourceOrderIds] }, propertyId },
      })
      const target = found.find((o) => o.id === targetOrderId)
      if (!target) return bad('Target order not found', 404)
      const sources = found.filter((o) => o.id !== targetOrderId)
      if (sources.length !== sourceOrderIds.length) return bad('A source order was not found', 404)
      for (const o of [target, ...sources]) {
        if (isTerminal(o.status)) return bad(`Order ${o.billNo ?? o.id.slice(-6)} is already closed`)
      }
      const outletSet = new Set([target, ...sources].map((o) => o.outletId))
      if (outletSet.size > 1) return bad('Bills can only be merged within the same outlet')

      const billLabel = target.billNo ?? target.id.slice(-6)
      let mergedIds: string[] = []
      try {
        const parsed: unknown = target.mergedFrom ? JSON.parse(target.mergedFrom) : []
        if (Array.isArray(parsed)) mergedIds = parsed.map(String)
      } catch {
        mergedIds = []
      }

      for (const src of sources) {
        await db.orderItem.updateMany({ where: { orderId: src.id }, data: { orderId: targetOrderId } })
        await db.posOrder.update({
          where: { id: src.id },
          data: {
            status: 'voided',
            voidedAt: new Date(),
            voidReason: `Merged into bill ${billLabel}`,
          },
        })
        if (src.tableNumber != null && src.tableNumber !== target.tableNumber) {
          await releaseTable(propertyId, src.outletId, src.tableNumber)
        }
      }

      await db.posOrder.update({
        where: { id: targetOrderId },
        data: { mergedFrom: JSON.stringify([...mergedIds, ...sourceOrderIds]) },
      })
      const updated = await recomputeOrder(targetOrderId)
      await logActivity(
        propertyId,
        targetOrderId,
        'order_merged',
        `Merged ${sources.length} bill${sources.length > 1 ? 's' : ''} into ${billLabel}`,
        postedBy,
      )
      afterMutation('operations') // open-order count changed
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── split_order ──
    if (action === 'split_order') {
      const orderId = String(body.orderId ?? '')
      const itemIds = Array.isArray(body.itemIds)
        ? (body.itemIds as unknown[]).map((v) => String(v)).filter(Boolean)
        : []
      if (!orderId || itemIds.length === 0) return bad('orderId and itemIds are required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      const items = await db.orderItem.findMany({ where: { id: { in: itemIds }, orderId, propertyId } })
      if (items.length !== itemIds.length) return bad('Some items do not belong to this order')

      // Split table — where the new ticket sits. Without toTableNumber the
      // split bill shares the source table (classic same-table split); with it
      // the new bill moves to another table (party split across two tables).
      let toTable = order.orderType === 'dine_in' ? order.tableNumber : null
      if (body.toTableNumber != null && String(body.toTableNumber) !== '') {
        const n = Number(body.toTableNumber)
        if (!Number.isFinite(n) || n <= 0) return bad('toTableNumber must be a positive number')
        if (order.orderType !== 'dine_in') return bad('Only dine-in tickets can hold a table')
        if (n !== order.tableNumber) {
          const clash = await db.posOrder.findFirst({
            where: {
              propertyId,
              outletId: order.outletId ?? undefined,
              tableNumber: n,
              id: { not: order.id },
              status: { notIn: TERMINAL_STATUSES },
            },
          })
          if (clash) return bad(`Table ${n} is already occupied by another open ticket`)
        }
        toTable = n
      }

      const newOrder = await db.posOrder.create({
        data: {
          propertyId,
          outletId: order.outletId,
          orderType: order.orderType,
          tableNumber: toTable,
          guestName: body.guestName ? String(body.guestName) : `${order.guestName ?? 'Guest'} (B)`,
          guestCount: 1,
          serverName: order.serverName,
          status: 'open',
          splitFromId: orderId,
          // the child inherits the kitchen state — its items were already
          // announced in the parent's KOT rounds, so the ticket is punched
          // from birth (payment / Generate Bill show immediately — user
          // request: payment was missing on split bills)
          kotSeq: Math.max(1, order.kotSeq ?? 0),
        },
      })
      await db.orderItem.updateMany({ where: { id: { in: itemIds } }, data: { orderId: newOrder.id } })

      // the split bill's table is now serving a guest — mark it occupied
      if (order.outletId && toTable != null) {
        await db.posTable.updateMany({
          where: { propertyId, outletId: order.outletId, number: toTable },
          data: { status: 'occupied' },
        })
      }

      const [parent, child] = await Promise.all([recomputeOrder(orderId), recomputeOrder(newOrder.id)])
      await logActivity(
        propertyId,
        orderId,
        'order_split',
        `Split ${itemIds.length} item(s) to bill ${newOrder.id.slice(-6)}${toTable != null ? ` · T${toTable}` : ''}`,
        postedBy,
      )
      await logActivity(propertyId, newOrder.id, 'order_split', `Split from bill ${order.billNo ?? orderId.slice(-6)}`, postedBy)
      afterMutation('operations') // new open ticket
      return NextResponse.json(
        { order: child ? serializeOrder(child) : null, source: parent ? serializeOrder(parent) : null },
        { headers: NO_STORE },
      )
    }

    // ── transfer_items (item-level transfer / merge — user request:
    //    the Transfer popup gained an "Item Transfer" tab and the Merging
    //    popup an "Item Merging" tab) ──
    // Moves the picked ITEMS from one open ticket onto another open ticket
    // of the same outlet — the direction only depends on which ticket the
    // cashier is working from. When the source loses ALL its active items
    // it is retired (voided with a traceable reason, table released),
    // mirroring merge_orders.
    if (action === 'transfer_items') {
      const fromOrderId = String(body.fromOrderId ?? '')
      const toOrderId = String(body.toOrderId ?? '')
      const itemIds = Array.isArray(body.itemIds)
        ? (body.itemIds as unknown[]).map((v) => String(v)).filter(Boolean)
        : []
      const reason = body.reason ? String(body.reason).trim() : ''
      if (!fromOrderId || !toOrderId) return bad('fromOrderId and toOrderId are required')
      if (fromOrderId === toOrderId) return bad('Cannot move items within the same ticket')
      if (itemIds.length === 0) return bad('Pick at least one item to move')

      const found = await db.posOrder.findMany({
        where: { id: { in: [fromOrderId, toOrderId] }, propertyId },
      })
      const from = found.find((o) => o.id === fromOrderId)
      const to = found.find((o) => o.id === toOrderId)
      if (!from || !to) return bad('Ticket not found', 404)
      if (isTerminal(from.status)) return bad('The source ticket is already settled')
      if (isTerminal(to.status)) return bad('The target ticket is already settled')
      if (from.outletId !== to.outletId) return bad('Items can only move within the same outlet')

      const items = await db.orderItem.findMany({
        where: { id: { in: itemIds }, orderId: fromOrderId, status: { not: 'voided' } },
        include: { menuItem: { select: { name: true } } },
      })
      if (items.length !== itemIds.length) return bad('Some items do not belong to the source ticket')

      await db.orderItem.updateMany({ where: { id: { in: itemIds } }, data: { orderId: toOrderId } })

      // the receiving ticket may never have been punched itself (e.g. it was
      // raised by a split) — it now holds kitchen-known items, so it is
      // punched from this moment on and payment can open (user request:
      // transferred bills were missing the payment feature)
      if ((to.kotSeq ?? 0) === 0) {
        await db.posOrder.update({ where: { id: toOrderId }, data: { kotSeq: 1 } })
      }

      // source emptied → retire it and free its table (merge semantics)
      const remaining = await db.orderItem.count({
        where: { orderId: fromOrderId, status: { not: 'voided' } },
      })
      if (remaining === 0) {
        await db.posOrder.update({
          where: { id: fromOrderId },
          data: {
            status: 'voided',
            voidedAt: new Date(),
            voidReason: 'All items moved to another ticket',
          },
        })
        if (from.tableNumber != null) {
          await releaseTable(propertyId, from.outletId, from.tableNumber)
        }
      }

      const [fromUpdated, toUpdated] = await Promise.all([
        recomputeOrder(fromOrderId),
        recomputeOrder(toOrderId),
      ])
      const toLabel = to.billNo ?? `bill ${to.id.slice(-6)}`
      const itemNames = items.map((i) => `${i.menuItem?.name ?? 'Item'} × ${i.quantity}`)
      await logActivity(
        propertyId,
        fromOrderId,
        'items_transferred',
        `${itemNames.join(', ')} → ${toLabel}${reason ? `: ${reason}` : ''}`,
        postedBy,
      )
      await logActivity(
        propertyId,
        toOrderId,
        'items_transferred',
        `Received ${itemNames.join(', ')} from ${from.billNo ?? `bill ${from.id.slice(-6)}`}${reason ? `: ${reason}` : ''}`,
        postedBy,
      )
      afterMutation('operations') // open-ticket state changed
      return NextResponse.json(
        {
          order: fromUpdated ? serializeOrder(fromUpdated) : null,
          target: toUpdated ? serializeOrder(toUpdated) : null,
        },
        { headers: NO_STORE },
      )
    }

    // ── move_items (multi-way item moves — user request: a running
    //    table's items transfer / merge into 3x plus other bills in one
    //    smooth flow) ──
    // N moves in one call, each { fromOrderId, toOrderId, itemIds }:
    //   • Item Transfer — distribute this ticket's picked items across
    //     SEVERAL other open tickets (one move per target)
    //   • Item Merging — pull picked items from SEVERAL source tickets
    //     onto this bill (one move per source)
    // Every emptied source retires (void + table released); every target
    // that was never punched itself becomes punched (kotSeq 1) so payment
    // opens immediately.
    if (action === 'move_items') {
      const movesRaw = Array.isArray(body.moves) ? (body.moves as Record<string, unknown>[]) : []
      const reason = body.reason ? String(body.reason).trim() : ''
      if (movesRaw.length === 0) return bad('At least one move is required')
      if (movesRaw.length > 20) return bad('At most 20 moves at once')

      const moves = movesRaw.map((m) => ({
        fromOrderId: String(m?.fromOrderId ?? ''),
        toOrderId: String(m?.toOrderId ?? ''),
        itemIds: Array.isArray(m?.itemIds)
          ? (m.itemIds as unknown[]).map((v) => String(v)).filter(Boolean)
          : [],
      }))
      for (const m of moves) {
        if (!m.fromOrderId || !m.toOrderId) return bad('Every move needs a source and a target ticket')
        if (m.fromOrderId === m.toOrderId) return bad('Cannot move items within the same ticket')
        if (m.itemIds.length === 0) return bad('Every move needs at least one item')
      }
      // an item can only move ONCE in the batch
      const seenItems = new Set<string>()
      for (const m of moves) {
        for (const id of m.itemIds) {
          if (seenItems.has(id)) return bad('An item cannot be moved twice in one batch')
          seenItems.add(id)
        }
      }

      const orderIds = Array.from(new Set(moves.flatMap((m) => [m.fromOrderId, m.toOrderId])))
      const found = await db.posOrder.findMany({ where: { id: { in: orderIds }, propertyId } })
      const orderOf = new Map(found.map((o) => [o.id, o]))
      for (const id of orderIds) {
        if (!orderOf.has(id)) return bad('A ticket in the batch was not found', 404)
      }
      for (const o of found) {
        if (isTerminal(o.status)) return bad(`Ticket ${o.billNo ?? o.id.slice(-6)} is already closed`)
      }
      const outletSet = new Set(found.map((o) => o.outletId))
      if (outletSet.size > 1) return bad('Items can only move within the same outlet')

      // validate every item belongs to its move's source ticket
      const items = await db.orderItem.findMany({
        where: { id: { in: Array.from(seenItems) }, status: { not: 'voided' } },
        include: { menuItem: { select: { name: true } } },
      })
      const itemOf = new Map(items.map((i) => [i.id, i]))
      for (const m of moves) {
        for (const id of m.itemIds) {
          const it = itemOf.get(id)
          if (!it || it.orderId !== m.fromOrderId) {
            return bad('Some items do not belong to their move’s source ticket')
          }
        }
      }

      // execute the moves
      for (const m of moves) {
        await db.orderItem.updateMany({ where: { id: { in: m.itemIds } }, data: { orderId: m.toOrderId } })
      }

      // a target that was never punched itself now holds kitchen-known
      // items → punched from this moment on (payment opens immediately)
      for (const m of moves) {
        const to = orderOf.get(m.toOrderId)
        if (to && (to.kotSeq ?? 0) === 0) {
          await db.posOrder.update({ where: { id: to.id }, data: { kotSeq: 1 } })
        }
      }

      // retire every emptied source (merge semantics) + free its table
      const retired: string[] = []
      for (const id of new Set(moves.map((m) => m.fromOrderId))) {
        const remaining = await db.orderItem.count({ where: { orderId: id, status: { not: 'voided' } } })
        if (remaining === 0) {
          const src = orderOf.get(id)
          retired.push(id)
          await db.posOrder.update({
            where: { id },
            data: {
              status: 'voided',
              voidedAt: new Date(),
              voidReason: 'All items moved to other tickets',
            },
          })
          if (src?.tableNumber != null) await releaseTable(propertyId, src.outletId, src.tableNumber)
        }
      }

      const recomputed = await Promise.all(orderIds.map((id) => recomputeOrder(id)))
      for (const m of moves) {
        const from = orderOf.get(m.fromOrderId)
        const to = orderOf.get(m.toOrderId)
        const names = m.itemIds
          .map((id) => itemOf.get(id))
          .filter(Boolean)
          .map((i) => `${(i as { menuItem?: { name?: string } }).menuItem?.name ?? 'Item'} × ${(i as { quantity: number }).quantity}`)
        const toLabel = to ? (to.billNo ?? `bill ${to.id.slice(-6)}`) : 'another ticket'
        const fromLabel = from ? (from.billNo ?? `bill ${from.id.slice(-6)}`) : 'a ticket'
        await logActivity(
          propertyId,
          m.fromOrderId,
          'items_transferred',
          `${names.join(', ')} → ${toLabel}${reason ? `: ${reason}` : ''}`,
          postedBy,
        )
        await logActivity(
          propertyId,
          m.toOrderId,
          'items_transferred',
          `Received ${names.join(', ')} from ${fromLabel}${reason ? `: ${reason}` : ''}`,
          postedBy,
        )
      }
      afterMutation('operations') // open-ticket state changed
      return NextResponse.json(
        {
          orders: recomputed.map((o) => (o ? serializeOrder(o) : null)).filter(Boolean),
          retired,
        },
        { headers: NO_STORE },
      )
    }

    // ── split_item_qty (Item Splitting tab) ──
    // Splits PART of an item's quantity onto a brand-new ticket — e.g. 4×
    // Thukpa becomes 2× here + 2× on the new bill. Each entry carries how
    // many units LEAVE; the source line keeps the rest and is deleted when
    // it reaches zero (the units physically moved to the other ticket —
    // nothing was cancelled, so no cancellation KOT noise).
    if (action === 'split_item_qty') {
      const orderId = String(body.orderId ?? '')
      const entries = Array.isArray(body.entries)
        ? (body.entries as { itemId?: unknown; quantity?: unknown }[])
            .map((e) => ({ itemId: String(e?.itemId ?? ''), quantity: Math.floor(Number(e?.quantity ?? 0)) }))
            .filter((e) => e.itemId && Number.isFinite(e.quantity) && e.quantity > 0)
        : []
      if (!orderId || entries.length === 0) return bad('orderId and at least one item quantity are required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      const items = await db.orderItem.findMany({
        where: { id: { in: entries.map((e) => e.itemId) }, orderId, status: { not: 'voided' } },
        include: { menuItem: { select: { name: true } } },
      })
      if (items.length !== entries.length) return bad('Some items do not belong to this order')
      for (const e of entries) {
        const it = items.find((i) => i.id === e.itemId)
        if (it && e.quantity > it.quantity) {
          return bad(`Cannot split more than the ordered quantity of ${it.menuItem?.name ?? 'an item'}`)
        }
      }

      // where the new ticket sits — same rules as split_order
      let toTable = order.orderType === 'dine_in' ? order.tableNumber : null
      if (body.toTableNumber != null && String(body.toTableNumber) !== '') {
        const n = Number(body.toTableNumber)
        if (!Number.isFinite(n) || n <= 0) return bad('toTableNumber must be a positive number')
        if (order.orderType !== 'dine_in') return bad('Only dine-in tickets can hold a table')
        if (n !== order.tableNumber) {
          const clash = await db.posOrder.findFirst({
            where: {
              propertyId,
              outletId: order.outletId ?? undefined,
              tableNumber: n,
              id: { not: order.id },
              status: { notIn: TERMINAL_STATUSES },
            },
          })
          if (clash) return bad(`Table ${n} is already occupied by another open ticket`)
        }
        toTable = n
      }

      const newOrder = await db.posOrder.create({
        data: {
          propertyId,
          outletId: order.outletId,
          orderType: order.orderType,
          tableNumber: toTable,
          guestName: body.guestName ? String(body.guestName) : `${order.guestName ?? 'Guest'} (B)`,
          guestCount: 1,
          serverName: order.serverName,
          status: 'open',
          splitFromId: orderId,
          // the child inherits the kitchen state (punched from birth) —
          // payment / Generate Bill show immediately on the split bill
          kotSeq: Math.max(1, order.kotSeq ?? 0),
        },
      })

      for (const e of entries) {
        const it = items.find((i) => i.id === e.itemId)
        if (!it) continue
        const keepQty = it.quantity - e.quantity
        if (keepQty > 0) {
          await db.orderItem.update({
            where: { id: it.id },
            data: { quantity: keepQty, totalPrice: round2(it.unitPrice * keepQty) },
          })
        } else {
          // every unit moved — the line physically left this ticket
          await db.orderItem.delete({ where: { id: it.id } })
        }
        await db.orderItem.create({
          data: {
            orderId: newOrder.id,
            menuItemId: it.menuItemId,
            quantity: e.quantity,
            unitPrice: it.unitPrice,
            totalPrice: round2(it.unitPrice * e.quantity),
            status: it.status,
            notes: it.notes,
            isComplimentary: it.isComplimentary,
            compReason: it.compReason,
            displayName: it.displayName,
            propertyId: it.propertyId,
          },
        })
      }

      // the split bill's table is now serving a guest — mark it occupied
      if (order.outletId && toTable != null) {
        await db.posTable.updateMany({
          where: { propertyId, outletId: order.outletId, number: toTable },
          data: { status: 'occupied' },
        })
      }

      // source emptied (every unit split off) → retire it like a merge
      const remaining = await db.orderItem.count({
        where: { orderId, status: { not: 'voided' } },
      })
      if (remaining === 0) {
        await db.posOrder.update({
          where: { id: orderId },
          data: {
            status: 'voided',
            voidedAt: new Date(),
            voidReason: `All items split to bill ${newOrder.id.slice(-6)}`,
          },
        })
        if (order.tableNumber != null) await releaseTable(propertyId, order.outletId, order.tableNumber)
      }

      const [parent, child] = await Promise.all([recomputeOrder(orderId), recomputeOrder(newOrder.id)])
      const units = entries.reduce((s, e) => s + e.quantity, 0)
      await logActivity(
        propertyId,
        orderId,
        'order_split',
        `Split ${units} unit(s) to bill ${newOrder.id.slice(-6)}${toTable != null ? ` · T${toTable}` : ''}`,
        postedBy,
      )
      await logActivity(propertyId, newOrder.id, 'order_split', `Split from bill ${order.billNo ?? orderId.slice(-6)}`, postedBy)
      afterMutation('operations') // new open ticket
      return NextResponse.json(
        { order: child ? serializeOrder(child) : null, source: parent ? serializeOrder(parent) : null },
        { headers: NO_STORE },
      )
    }

    // ── split_multi (Table Splitting popup — user request: a running
    //    table's items split into 3x PLUS new bills in one smooth flow) ──
    // Creates N brand-new bills from one ticket in a single call. Each bill
    // entry carries whole lines (itemIds) and/or partial units
    // (quantities — an item's units may spread across several bills, e.g.
    // 4× Thukpa → 2 on Bill B, 1 on Bill C, 1 stays). Every child inherits
    // the kitchen state (punched from birth → payment works immediately);
    // the source keeps the unassigned remainder and retires when emptied.
    if (action === 'split_multi') {
      const orderId = String(body.orderId ?? '')
      const billsRaw = Array.isArray(body.bills) ? (body.bills as Record<string, unknown>[]) : []
      if (!orderId) return bad('orderId is required')
      if (billsRaw.length === 0) return bad('Add at least one new bill')
      if (billsRaw.length > 8) return bad('At most 8 new bills at once')

      // parse + normalize each bill entry
      const bills = billsRaw.map((b, idx) => {
        const itemIds = Array.isArray(b?.itemIds)
          ? (b.itemIds as unknown[]).map((v) => String(v)).filter(Boolean)
          : []
        const quantities = Array.isArray(b?.quantities)
          ? (b.quantities as { itemId?: unknown; quantity?: unknown }[])
              .map((q) => ({ itemId: String(q?.itemId ?? ''), quantity: Math.floor(Number(q?.quantity ?? 0)) }))
              .filter((q) => q.itemId && Number.isFinite(q.quantity) && q.quantity > 0)
          : []
        return {
          idx,
          itemIds,
          quantities,
          guestName: b?.guestName ? String(b.guestName).trim().slice(0, 80) : '',
          toTableNumber: b?.toTableNumber != null && String(b.toTableNumber) !== '' ? Number(b.toTableNumber) : null,
        }
      })
      for (const b of bills) {
        if (b.itemIds.length === 0 && b.quantities.length === 0) {
          return bad('Every new bill needs at least one item')
        }
        if (b.toTableNumber != null && (!Number.isFinite(b.toTableNumber) || b.toTableNumber <= 0)) {
          return bad('toTableNumber must be a positive number')
        }
      }

      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      const activeItems = await db.orderItem.findMany({
        where: { orderId, status: { not: 'voided' } },
        include: { menuItem: { select: { name: true } } },
      })
      const lineOf = new Map(activeItems.map((i) => [i.id, i]))

      // per-line accounting — units leaving must not exceed the line qty
      const leaving = new Map<string, number>() // itemId → units leaving
      const note = (id: string) => lineOf.get(id)?.menuItem?.name ?? 'an item'
      for (const b of bills) {
        for (const id of b.itemIds) {
          if (!lineOf.has(id)) return bad('Some items do not belong to this order')
          if (b.quantities.some((q) => q.itemId === id)) {
            return bad(`${note(id)} is set both whole and partial on the same bill — pick one`)
          }
          leaving.set(id, (leaving.get(id) ?? 0) + (lineOf.get(id)?.quantity ?? 0))
        }
        for (const q of b.quantities) {
          if (!lineOf.has(q.itemId)) return bad('Some items do not belong to this order')
          leaving.set(q.itemId, (leaving.get(q.itemId) ?? 0) + q.quantity)
        }
      }
      for (const [id, units] of leaving) {
        const line = lineOf.get(id)
        if (line && units > line.quantity) {
          return bad(`Cannot split more than the ordered quantity of ${note(id)}`)
        }
      }

      // table targets — the same clash rules as split_order, plus each new
      // bill needs its own table (two bills cannot share one table number)
      const tableTargets = new Set<number>()
      if (order.orderType !== 'dine_in') {
        for (const b of bills) {
          if (b.toTableNumber != null) return bad('Only dine-in tickets can hold a table')
        }
      }
      for (const b of bills) {
        if (b.toTableNumber == null || b.toTableNumber === order.tableNumber) continue
        if (tableTargets.has(b.toTableNumber)) {
          return bad(`Two new bills cannot both sit at Table ${b.toTableNumber}`)
        }
        tableTargets.add(b.toTableNumber)
        const clash = await db.posOrder.findFirst({
          where: {
            propertyId,
            outletId: order.outletId ?? undefined,
            tableNumber: b.toTableNumber,
            id: { not: order.id },
            status: { notIn: TERMINAL_STATUSES },
          },
        })
        if (clash) return bad(`Table ${b.toTableNumber} is already occupied by another open ticket`)
      }

      // ── partial lines — settle the SOURCE once per line ──
      // A line's units may spread across several bills (4× → 2 on B, 1 on
      // C, 1 stays): compute the final remaining quantity up-front, then
      // update/delete the source line exactly once.
      const settled = new Set<string>()
      for (const q of bills.flatMap((b) => b.quantities)) {
        if (settled.has(q.itemId)) continue
        settled.add(q.itemId)
        const it = lineOf.get(q.itemId)
        if (!it) continue
        const totalLeaving = leaving.get(q.itemId) ?? 0
        if (totalLeaving >= it.quantity) {
          await db.orderItem.delete({ where: { id: it.id } })
        } else {
          await db.orderItem.update({
            where: { id: it.id },
            data: { quantity: it.quantity - totalLeaving, totalPrice: round2(it.unitPrice * (it.quantity - totalLeaving)) },
          })
        }
      }

      // create the bills
      const created: { id: string; label: string }[] = []
      for (const b of bills) {
        const label = b.guestName || `Guest (B${created.length + 2})`
        const newOrder = await db.posOrder.create({
          data: {
            propertyId,
            outletId: order.outletId,
            orderType: order.orderType,
            tableNumber: b.toTableNumber ?? (order.orderType === 'dine_in' ? order.tableNumber : null),
            guestName: label,
            guestCount: 1,
            serverName: order.serverName,
            status: 'open',
            splitFromId: orderId,
            // punched from birth — the items were already announced to the
            // kitchen, so payment opens immediately on every new bill
            kotSeq: Math.max(1, order.kotSeq ?? 0),
          },
        })
        // whole lines move across
        if (b.itemIds.length > 0) {
          await db.orderItem.updateMany({ where: { id: { in: b.itemIds } }, data: { orderId: newOrder.id } })
        }
        // partial units — the source line was already settled above; each
        // bill now copies ITS allocated units onto its own ticket
        for (const q of b.quantities) {
          const it = lineOf.get(q.itemId)
          if (!it) continue
          await db.orderItem.create({
            data: {
              orderId: newOrder.id,
              menuItemId: it.menuItemId,
              quantity: q.quantity,
              unitPrice: it.unitPrice,
              totalPrice: round2(it.unitPrice * q.quantity),
              status: it.status,
              notes: it.notes,
              isComplimentary: it.isComplimentary,
              compReason: it.compReason,
              displayName: it.displayName,
              propertyId: it.propertyId,
            },
          })
        }
        created.push({ id: newOrder.id, label })
        if (order.outletId && b.toTableNumber != null) {
          await db.posTable.updateMany({
            where: { propertyId, outletId: order.outletId, number: b.toTableNumber },
            data: { status: 'occupied' },
          })
        }
      }

      // retire the source only when NOTHING is left on it
      const remaining = await db.orderItem.count({ where: { orderId, status: { not: 'voided' } } })
      let sourceRetired = false
      if (remaining === 0) {
        sourceRetired = true
        await db.posOrder.update({
          where: { id: orderId },
          data: {
            status: 'voided',
            voidedAt: new Date(),
            voidReason: `All items split across ${created.length} new bill${created.length === 1 ? '' : 's'}`,
          },
        })
        if (order.tableNumber != null) await releaseTable(propertyId, order.outletId, order.tableNumber)
      }

      const ids = [orderId, ...created.map((c) => c.id)]
      const recomputed = await Promise.all(ids.map((id) => recomputeOrder(id)))
      await logActivity(
        propertyId,
        orderId,
        'order_split',
        `Split into ${created.length} new bill${created.length === 1 ? '' : 's'} — ${created.map((c) => c.label).join(', ')}`,
        postedBy,
      )
      for (const c of created) {
        await logActivity(propertyId, c.id, 'order_split', `Split from bill ${order.billNo ?? orderId.slice(-6)}`, postedBy)
      }
      afterMutation('operations') // new open tickets
      return NextResponse.json(
        {
          orders: recomputed.slice(1).map((o) => (o ? serializeOrder(o) : null)).filter(Boolean),
          source: recomputed[0] ? serializeOrder(recomputed[0]) : null,
          sourceRetired,
        },
        { headers: NO_STORE },
      )
    }

    // ── cancel_item ──
    if (action === 'cancel_item') {
      const itemId = String(body.itemId ?? '')
      const reason = String(body.reason ?? '').trim()
      if (!itemId) return bad('itemId is required')
      if (!reason) return bad('A cancel reason is required')
      const item = await db.orderItem.findFirst({
        where: { id: itemId, propertyId },
        include: { order: true, menuItem: { select: { name: true, taxRate: true, category: true, station: true } } },
      })
      if (!item) return bad('Item not found', 404)
      if (isTerminal(item.order.status)) return bad('Order is already settled')

      // keep quantity — cancel reports value the item at unitPrice × quantity.
      // The cancellation gets its own KOT/BOT round so the kitchen/bar is
      // formally told to stop preparing, with the reason on the ticket.
      const kotRound = await db.posOrder.update({
        where: { id: item.orderId },
        data: { kotSeq: { increment: 1 } },
        select: { kotSeq: true },
      })
      await db.orderItem.update({
        where: { id: itemId },
        data: { status: 'voided', voidReason: reason, cancelKotNo: kotRound.kotSeq },
      })
      const order = await recomputeOrder(item.orderId)
      await logActivity(
        propertyId,
        item.orderId,
        'item_cancelled',
        `${item.menuItem.name} × ${item.quantity} — ${reason}`,
        postedBy,
      )
      await logActivity(
        propertyId,
        item.orderId,
        'kot_cancelled',
        `CANCEL KOT #${kotRound.kotSeq} — ${item.menuItem.name} × ${item.quantity} — ${reason}`,
        postedBy,
      )
      return NextResponse.json(
        {
          order: order ? serializeOrder(order) : null,
          cancelKot: {
            kotSeq: kotRound.kotSeq,
            reason,
            scope: 'item' as const,
            items: [{ name: item.menuItem.name ?? 'Item', quantity: item.quantity }],
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── cancel_order ──
    if (action === 'cancel_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '').trim()
      if (!orderId) return bad('orderId is required')
      if (!reason) return bad('A cancel reason is required')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } } },
      })
      if (!order) return bad('Order not found', 404)
      if (order.paymentStatus !== 'unpaid') {
        return bad('Settled orders must be unsettled or refunded, not cancelled')
      }
      if (order.status === 'cancelled') return NextResponse.json({ ok: true }, { headers: NO_STORE })

      // cancellation KOT/BOT — a fresh round number announces the stop to
      // the kitchen/bar with the reason; every sent item is voided with it.
      const kotRound = await db.posOrder.update({
        where: { id: orderId },
        data: { kotSeq: { increment: 1 } },
        select: { kotSeq: true },
      })
      const cancelledItems = order.items
        .filter((i) => i.status !== 'voided')
        .map((i) => ({ name: i.menuItem?.name ?? 'Item', quantity: i.quantity }))
      await db.posOrder.update({
        where: { id: orderId },
        data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, cancelKotNo: kotRound.kotSeq },
      })
      await db.orderItem.updateMany({
        where: { orderId, status: { not: 'voided' } },
        data: { status: 'voided', cancelKotNo: kotRound.kotSeq },
      })
      await releaseTable(propertyId, order.outletId, order.tableNumber)
      // same logic as void — the cancelled ticket ends the seated booking
      await resolveSeatedReservation(orderId, 'cancelled', `ticket cancelled (${reason})`)
      await logActivity(propertyId, orderId, 'order_cancelled', reason, postedBy)
      await logActivity(
        propertyId,
        orderId,
        'kot_cancelled',
        `CANCEL KOT #${kotRound.kotSeq} — whole ticket (${cancelledItems.length} item${cancelledItems.length === 1 ? '' : 's'}) — ${reason}`,
        postedBy,
      )
      afterMutation('operations') // open-order count changed
      return NextResponse.json(
        {
          ok: true,
          cancelKot: {
            kotSeq: kotRound.kotSeq,
            reason,
            scope: 'order' as const,
            items: cancelledItems,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── cancel_items (Cancel Order popup → "Items Wise" tab) ──
    // Cancel the picked surplus / minus / changed lines of ONE ticket: a
    // full-qty pick voids the line (same as cancel_item); a partial pick
    // (qty < line qty) only decrements the line and reports the cancelled
    // amount. One CANCEL KOT/BOT round announces every picked line to the
    // kitchen / bar of that outlet, so the station tickets regenerate.
    if (action === 'cancel_items') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '').trim()
      const picks = Array.isArray(body.items) ? body.items : []
      if (!orderId) return bad('orderId is required')
      if (!reason) return bad('A cancel reason is required')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } } },
      })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')

      // validate + normalize the picks (qty 1..line qty, live lines only)
      const picked = picks
        .map((raw: { itemId?: unknown; qty?: unknown }) => ({
          itemId: String(raw?.itemId ?? ''),
          qty: Math.floor(Number(raw?.qty ?? 0)),
        }))
        .filter((p: { itemId: string; qty: number }) => p.itemId !== '' && p.qty > 0)
      if (picked.length === 0) return bad('Pick at least one item to cancel')

      const lines = new Map(order.items.map((i) => [i.id, i]))
      const valid = picked.filter((p: { itemId: string; qty: number }) => lines.has(p.itemId))
      if (valid.length === 0) return bad('None of the picked items belong to this ticket')

      // ONE cancellation round for the whole pick-set
      const kotRound = await db.posOrder.update({
        where: { id: orderId },
        data: { kotSeq: { increment: 1 } },
        select: { kotSeq: true },
      })
      const cancelLines: { name: string; quantity: number }[] = []
      for (const p of valid as { itemId: string; qty: number }[]) {
        const line = lines.get(p.itemId)!
        if (line.status === 'voided') continue
        const qty = Math.min(p.qty, line.quantity)
        if (qty <= 0) continue
        if (qty >= line.quantity) {
          // whole line gone — void it (cancel reports value qty × unitPrice)
          await db.orderItem.update({
            where: { id: line.id },
            data: { status: 'voided', voidReason: reason, cancelKotNo: kotRound.kotSeq },
          })
        } else {
          // partial — the line keeps running with the remaining qty; the
          // cancelled amount is announced on the round ticket + activity
          await db.orderItem.update({
            where: { id: line.id },
            data: { quantity: line.quantity - qty },
          })
        }
        cancelLines.push({ name: line.menuItem?.name ?? line.displayName ?? 'Item', quantity: qty })
        await logActivity(
          propertyId,
          orderId,
          'item_cancelled',
          `${line.menuItem?.name ?? 'Item'} × ${qty} — ${reason}`,
          postedBy,
        )
      }
      if (cancelLines.length === 0) return bad('Nothing left to cancel on those items')
      const updated = await recomputeOrder(orderId)
      await logActivity(
        propertyId,
        orderId,
        'kot_cancelled',
        `CANCEL KOT #${kotRound.kotSeq} — items wise (${cancelLines.length} line${cancelLines.length === 1 ? '' : 's'}) — ${reason}`,
        postedBy,
      )
      return NextResponse.json(
        {
          order: updated ? serializeOrder(updated) : null,
          cancelKot: { kotSeq: kotRound.kotSeq, reason, scope: 'items' as const, items: cancelLines },
        },
        { headers: NO_STORE },
      )
    }

    // ── cancel_table (Cancel Order popup → "Cancel Table" tab) ──
    // Cancels EVERY running ticket on one table of one outlet in a single
    // action — each ticket gets its own CANCEL KOT/BOT round for the
    // kitchen / bar, the table is released and the seated booking ends.
    if (action === 'cancel_table') {
      const outletId = String(body.outletId ?? '')
      const tableNumber = Number(body.tableNumber)
      const reason = String(body.reason ?? '').trim()
      if (!outletId) return bad('outletId is required')
      if (!Number.isFinite(tableNumber) || tableNumber < 0) return bad('tableNumber is required')
      if (!reason) return bad('A cancel reason is required')

      const openOrders = await db.posOrder.findMany({
        where: {
          propertyId,
          outletId,
          tableNumber,
          status: { notIn: TERMINAL_STATUSES },
        },
        include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } } },
        orderBy: { createdAt: 'asc' },
      })
      if (openOrders.length === 0) return bad('No running tickets on that table')

      const cancelledOrders = []
      const cancelLines: { name: string; quantity: number }[] = []
      let maxKot = 0
      for (const order of openOrders) {
        const kotRound = await db.posOrder.update({
          where: { id: order.id },
          data: { kotSeq: { increment: 1 } },
          select: { kotSeq: true },
        })
        maxKot = Math.max(maxKot, kotRound.kotSeq)
        const items = order.items
          .filter((i) => i.status !== 'voided')
          .map((i) => ({ name: i.menuItem?.name ?? 'Item', quantity: i.quantity }))
        cancelLines.push(...items)
        await db.posOrder.update({
          where: { id: order.id },
          data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, cancelKotNo: kotRound.kotSeq },
        })
        await db.orderItem.updateMany({
          where: { orderId: order.id, status: { not: 'voided' } },
          data: { status: 'voided', cancelKotNo: kotRound.kotSeq },
        })
        await resolveSeatedReservation(order.id, 'cancelled', `table cancelled (${reason})`)
        await logActivity(
          propertyId,
          order.id,
          'order_cancelled',
          `Table T${tableNumber} — whole table (${items.length} item${items.length === 1 ? '' : 's'}) — ${reason}`,
          postedBy,
        )
        await logActivity(
          propertyId,
          order.id,
          'kot_cancelled',
          `CANCEL KOT #${kotRound.kotSeq} — whole table T${tableNumber} — ${reason}`,
          postedBy,
        )
        const fresh = await db.posOrder.findFirst({
          where: { id: order.id },
          include: { items: { include: { menuItem: { select: { name: true, taxRate: true, category: true, station: true } } } } },
        })
        if (fresh) cancelledOrders.push(serializeOrder(fresh))
      }
      await releaseTable(propertyId, outletId, tableNumber)
      afterMutation('operations') // open-order counts changed
      return NextResponse.json(
        {
          ok: true,
          cancelledCount: cancelledOrders.length,
          cancelled: cancelledOrders,
          cancelKot: {
            kotSeq: maxKot,
            reason,
            scope: 'table' as const,
            billsCount: cancelledOrders.length,
            items: cancelLines,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── unsettle_order (reopen a settled bill; reverses folio & journal) ──
    if (action === 'unsettle_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '').trim()
      if (!orderId) return bad('orderId is required')
      if (!reason) return bad('An unsettle reason is required')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { outlet: true, payments: true },
      })
      if (!order) return bad('Order not found', 404)
      if (order.status !== 'closed') {
        return bad('Only settled orders can be unsettled (refunded/voided bills cannot)')
      }

      const grandTotal = order.totalAmount
      const net = round2(grandTotal - order.taxAmount)
      const outletName = order.outlet?.name ?? 'Outlet'
      const outletCode = order.outlet?.code

      // reverse the folio transaction for room-charge settlements (mirrors refund)
      const roomPayment = order.payments.find((p) => p.method === 'room_charge' && p.folioId)
      if (roomPayment?.folioId) {
        const folio = await db.folio.findFirst({ where: { id: roomPayment.folioId, propertyId } })
        if (folio) {
          await db.folioTransaction.create({
            data: {
              folioId: folio.id,
              transactionType: 'miscellaneous',
              description: `POS unsettle — ${outletName} (${reason.slice(0, 48)})`,
              amount: -net,
              taxAmount: -order.taxAmount,
              totalAmount: -grandTotal,
              reference: `POS-US-${order.id.slice(0, 8)}`,
              outlet: outletName,
              postedBy,
              propertyId,
            },
          })
          await db.folio.update({ where: { id: folio.id }, data: { balance: { decrement: grandTotal } } })
          // reversed folio balance — drop the cached folio list so the desk
          // sees the corrected amount immediately
          afterMutation('folio')
        }
      }

      // the original payments stay on the ledger, flagged as unsettled
      await db.posPayment.updateMany({ where: { orderId: order.id }, data: { status: 'unsettled' } })

      // reversal journal — a later resettle posts a fresh settlement entry
      await postPosRefund({
        orderId: order.id, outletName, outletCode,
        payments: order.payments.map((p) => ({
          method: p.method, amount: p.amount,
          reference: p.customerName ?? p.provider ?? undefined,
        })),
        amount: net, taxAmount: order.taxAmount, reason: `Unsettle: ${reason}`, postedBy, propertyId,
      })

      // restore recipe-linked stock so a resettle re-decrements cleanly
      await restoreInventoryForOrder(order.id)

      await db.posOrder.update({
        where: { id: orderId },
        data: {
          status: 'open',
          paymentStatus: 'unpaid',
          resettleCount: { increment: 1 },
          settledAt: null,
          settledBy: null,
          // billNo is intentionally kept for the resettle
        },
      })
      if (order.orderType === 'dine_in' && order.outletId && order.tableNumber != null) {
        await db.posTable.updateMany({
          where: { propertyId, outletId: order.outletId, number: order.tableNumber },
          data: { status: 'occupied' },
        })
      }
      await logActivity(propertyId, orderId, 'unsettled', reason, postedBy)
      afterMutation('operations') // order reopened — audit checklists change
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── comp_order (whole bill complimentary — zero revenue) ──
    if (action === 'comp_order') {
      const orderId = String(body.orderId ?? '')
      const reason = String(body.reason ?? '').trim()
      // SECURITY FIX (F-7): approver of record = authenticated identity.
      // Client-supplied approvedBy free text is no longer trusted.
      const approvedBy = postedBy
      if (!orderId) return bad('orderId is required')
      if (!reason) return bad('reason is required')
      const order = await db.posOrder.findFirst({
        where: { id: orderId, propertyId },
        include: { items: true, outlet: true },
      })
      if (!order) return bad('Order not found', 404)
      if (isTerminal(order.status)) return bad('Order is already settled')
      if (!order.items.some((i) => i.status !== 'voided')) return bad('Nothing to comp — all items were removed')

      // 100% of the billable subtotal; recompute caps it and zeroes the total
      const billableSubtotal = order.items
        .filter((i) => i.status !== 'voided' && !i.isComplimentary)
        .reduce((s, i) => s + i.unitPrice * i.quantity, 0)
      await db.posOrder.update({
        where: { id: orderId },
        data: {
          isComplimentary: true,
          compReason: reason,
          compBy: approvedBy,
          discountAmount: round2(billableSubtotal),
        },
      })
      await recomputeOrder(orderId)

      const billNo = await assignBillNo(propertyId, order)
      await db.posOrder.update({
        where: { id: orderId },
        data: {
          status: 'closed',
          paymentStatus: 'complimentary',
          settledAt: new Date(),
          settledBy: postedBy,
          billNo,
        },
      })
      // comped items still consume stock; NO PosPayment rows, NO journal
      await decrementInventoryForOrder(orderId)
      await releaseTable(propertyId, order.outletId, order.tableNumber)
      // service was rendered (and closed) — the seated booking completes
      await resolveSeatedReservation(orderId, 'completed', `ticket comped (${reason})`)
      await logActivity(propertyId, orderId, 'comp_applied', `Comped by ${approvedBy} — ${reason}`, postedBy)
      afterMutation('operations') // ticket closed — audit checklists change
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── comp_item (single item complimentary) ──
    if (action === 'comp_item') {
      const itemId = String(body.itemId ?? '')
      const reason = String(body.reason ?? '').trim()
      if (!itemId) return bad('itemId is required')
      if (!reason) return bad('A comp reason is required')
      const item = await db.orderItem.findFirst({
        where: { id: itemId, propertyId },
        include: { order: true, menuItem: { select: { name: true, taxRate: true, category: true, station: true } } },
      })
      if (!item) return bad('Item not found', 404)
      if (isTerminal(item.order.status)) return bad('Order is already settled')

      // status/quantity are kept — recompute excludes comps from the totals
      await db.orderItem.update({ where: { id: itemId }, data: { isComplimentary: true, compReason: reason } })
      const order = await recomputeOrder(item.orderId)
      await logActivity(
        propertyId,
        item.orderId,
        'comp_applied',
        `${item.menuItem.name} × ${item.quantity} comped — ${reason}`,
        postedBy,
      )
      return NextResponse.json({ order: order ? serializeOrder(order) : null }, { headers: NO_STORE })
    }

    // ── print_bill (first print vs reprint) ──
    if (action === 'print_bill') {
      const orderId = String(body.orderId ?? '')
      if (!orderId) return bad('orderId is required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      const billLabel = order.billNo ?? orderId.slice(-6)
      if (order.billPrintedAt) {
        await db.posOrder.update({
          where: { id: orderId },
          data: { reprintCount: { increment: 1 }, billPrintedAt: new Date() },
        })
        await logActivity(propertyId, orderId, 'bill_reprinted', `Bill ${billLabel} reprinted (×${order.reprintCount + 1})`, postedBy)
      } else {
        await db.posOrder.update({ where: { id: orderId }, data: { billPrintedAt: new Date() } })
        await logActivity(propertyId, orderId, 'bill_printed', `Bill ${billLabel} printed`, postedBy)
      }
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── print_kot (kitchen order ticket) ──
    if (action === 'print_kot') {
      const orderId = String(body.orderId ?? '')
      if (!orderId) return bad('orderId is required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (!order.kotPrintedAt) {
        await db.posOrder.update({ where: { id: orderId }, data: { kotPrintedAt: new Date() } })
      }
      // track the print — KOT number (round) + the steward who served it
      await logActivity(
        propertyId,
        orderId,
        'kot_printed',
        `KOT #${order.kotSeq || 1} · ${order.billNo ?? orderId.slice(-6)}${order.serverName ? ` · Waiter: ${order.serverName}` : ''}`,
        postedBy,
      )
      const updated = await loadOrder(orderId)
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── add_waiter ('+' beside the Waiter picker) ──
    // Creates an active staff AuthUser for the new waiter so they appear in
    // the terminal roster. Supervisors+ only — cashiers cannot mint logins.
    // A random password is generated (bcrypt-hashed); an admin can reset it
    // later from Staff Management. The waiter is ALSO raised in CRM as a
    // Staff guest profile (user request) — the Add-waiter dialog shows it
    // right away and it is searchable from CRM ▸ Guest/Company Profiles.
    if (action === 'add_waiter') {
      const name = String(body.name ?? '').trim()
      if (!name) return bad('Waiter name is required')
      if (name.length > 60) return bad('Name is too long')

      const parts = name.split(/\s+/)
      const firstName = parts[0]
      const lastName = parts.slice(1).join(' ') || ''
      const phone = body.phone ? String(body.phone).trim().slice(0, 20) : null

      // auto email — first.last@staff.local, de-duplicated with a counter
      const slug = `${firstName}.${lastName || 'waiter'}`.toLowerCase().replace(/[^a-z0-9.]+/g, '')
      let email = `${slug}@staff.local`
      for (let i = 2; ; i++) {
        const clash = await db.authUser.findUnique({ where: { email } })
        if (!clash) break
        email = `${slug}${i}@staff.local`
        if (i > 50) return bad('Could not derive a unique email — add the waiter from Staff Management')
      }

      const password = crypto.randomUUID().replace(/-/g, '') // random login; admin resets later
      const bcrypt = (await import('bcryptjs')).default
      const passwordHash = await bcrypt.hash(password, 10)

      await db.authUser.create({
        data: {
          email,
          passwordHash,
          firstName,
          lastName: lastName || '',
          role: 'staff',
          department: 'F&B',
          position: 'Waiter',
          phone,
          active: true,
        },
      })
      const waiterName = `${firstName}${lastName ? ` ${lastName}` : ''}`

      // CRM Staff profile (user request) — reuse an existing one with the
      // same name (double-adding a waiter never duplicates profiles) or
      // raise a fresh one carrying the phone + staff-account email.
      const profileSelect = {
        id: true, firstName: true, lastName: true, phone: true, email: true,
        category: true, createdAt: true,
      } as const
      let profile = await db.guest.findFirst({
        where: { propertyId, category: 'Staff', firstName, lastName: lastName || '' },
        select: profileSelect,
      })
      if (!profile) {
        profile = await db.guest.create({
          data: {
            firstName,
            lastName: lastName || '',
            phone,
            email,
            category: 'Staff',
            propertyId,
          },
          select: profileSelect,
        })
      }

      await logActivity(propertyId, null, 'waiter_added', `${waiterName} added to the terminal roster`, postedBy)
      return NextResponse.json({
        ok: true,
        waiter: waiterName,
        profile: {
          id: profile.id,
          name: `${profile.firstName}${profile.lastName ? ` ${profile.lastName}` : ''}`,
          phone: profile.phone,
          email: profile.email,
          category: profile.category,
          createdAt: profile.createdAt,
        },
      }, { headers: NO_STORE })
    }

    // ── add_delivery_person ('+' beside the Delivery Person box) ──
    // Quick-add a take-away rider to the property's delivery roster.
    // Unlike add_waiter this creates NO login — riders are contacts, not
    // system users — so any authenticated cashier can add one.
    // The rider ALSO carries a CRM Guest profile (user request): a
    // guestId links the exact profile the cashier picked/created in the
    // dialog; otherwise the first same-name profile is reused, and a
    // fresh one is raised with category "Delivery Person" — visible and
    // searchable in CRM ▸ Guest/Company Profiles.
    if (action === 'add_delivery_person') {
      const name = String(body.name ?? '').trim()
      if (!name) return bad('Delivery person name is required')
      if (name.length > 60) return bad('Name is too long')
      const phone = body.phone ? String(body.phone).trim().slice(0, 20) : null

      // upsert-ish: reuse an existing (active) rider with the same name so
      // double-clicking '+' never duplicates the roster
      const existing = await db.posDeliveryPerson.findFirst({
        where: { propertyId, name },
      })
      const rider = existing
        ? existing
        : await db.posDeliveryPerson.create({
            data: { name, phone, propertyId, active: true },
          })

      // ── CRM profile (user request) ──
      const profileSelect = {
        id: true, firstName: true, lastName: true, phone: true, email: true,
        category: true, createdAt: true,
      } as const
      const parts = name.split(/\s+/)
      const firstName = parts[0]
      const lastName = parts.slice(1).join(' ') || ''
      let profile: {
        id: string
        firstName: string
        lastName: string
        phone: string | null
        email: string | null
        category: string | null
        createdAt: Date
      } | null = null

      const guestId = body.guestId ? String(body.guestId) : ''
      if (guestId) {
        // the cashier picked/created this exact profile — link it as-is
        profile = await db.guest.findFirst({ where: { id: guestId, propertyId }, select: profileSelect })
      }
      if (!profile) {
        // reuse a same-name profile (any category) before raising a new one
        profile = await db.guest.findFirst({
          where: { propertyId, firstName, lastName },
          select: profileSelect,
        })
      }
      if (!profile) {
        profile = await db.guest.create({
          data: {
            firstName,
            lastName,
            phone,
            category: 'Delivery Person',
            propertyId,
          },
          select: profileSelect,
        })
      }
      // keep the rider's phone in step with the profile when either is blank
      if (!rider.phone && profile.phone) {
        await db.posDeliveryPerson.update({ where: { id: rider.id }, data: { phone: profile.phone } })
      }

      if (!existing) {
        await logActivity(propertyId, null, 'delivery_person_added', `${name} added to the delivery roster`, postedBy)
      }
      await logActivity(
        propertyId,
        null,
        'crm_profile_linked',
        `Delivery person ${name} carries the CRM profile “${profile.firstName}${profile.lastName ? ` ${profile.lastName}` : ''}” (${profile.category ?? 'Uncategorised'})`,
        postedBy,
      )
      return NextResponse.json(
        {
          ok: true,
          deliveryPerson: { id: rider.id, name: rider.name, phone: rider.phone },
          profile: {
            id: profile.id,
            name: `${profile.firstName}${profile.lastName ? ` ${profile.lastName}` : ''}`,
            phone: profile.phone,
            email: profile.email,
            category: profile.category,
            createdAt: profile.createdAt,
          },
        },
        { headers: NO_STORE },
      )
    }

    // ── create_reservation ──
    if (action === 'create_reservation') {
      const outletId = String(body.outletId ?? '')
      const guestName = String(body.guestName ?? '').trim()
      const reservedAtRaw = body.reservedAt ? String(body.reservedAt) : ''
      if (!outletId || !guestName || !reservedAtRaw) {
        return bad('outletId, guestName and reservedAt are required')
      }
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
      const reservedAt = new Date(reservedAtRaw)
      if (Number.isNaN(reservedAt.getTime())) return bad('Invalid reservedAt date')

      const partySize = Math.max(1, Math.floor(Number(body.partySize ?? 2)) || 2)
      const tableNumber = body.tableNumber != null && String(body.tableNumber) !== '' ? Number(body.tableNumber) : null
      // table conflict validation (double-booking guard): a committed
      // table must be free — no other booked reservation, no open bill,
      // not out of order. Without this, back-to-back bookings from the
      // panel's pre-selected table could silently land on the SAME table
      // (the pre-select re-seeds from live data, but the first moments
      // after a booking race the refetch).
      if (tableNumber != null && Number.isFinite(tableNumber)) {
        const clash = await db.posReservation.findFirst({
          where: {
            propertyId,
            outletId,
            tableNumber,
            status: 'booked',
          },
        })
        if (clash) return bad(`T${tableNumber} already holds a booking — ${clash.guestName}`)
        const openOrder = await db.posOrder.findFirst({
          where: {
            propertyId,
            outletId,
            tableNumber,
            status: { notIn: TERMINAL_STATUSES },
          },
        })
        if (openOrder) return bad(`T${tableNumber} is occupied right now`)
        const ooo = await db.posTable.findFirst({
          where: { propertyId, outletId, number: tableNumber, status: 'out_of_order' },
        })
        if (ooo) return bad(`T${tableNumber} is out of order`)
      }
      const reservation = await db.posReservation.create({
        data: {
          propertyId,
          outletId,
          guestName,
          guestPhone: body.guestPhone ? String(body.guestPhone) : null,
          partySize,
          reservedAt,
          tableNumber: tableNumber != null && Number.isFinite(tableNumber) ? tableNumber : null,
          notes: body.notes ? String(body.notes) : null,
          status: 'booked',
        },
      })
      if (reservation.tableNumber != null) {
        await db.posTable.updateMany({
          where: { propertyId, outletId, number: reservation.tableNumber },
          data: { status: 'reserved' },
        })
      }
      await logActivity(
        propertyId,
        null,
        'reservation_created',
        `${guestName} · ${partySize} pax · ${outlet.name}`,
        postedBy,
      )
      return NextResponse.json({ reservation }, { headers: NO_STORE })
    }

    // ── update_reservation_status ──
    if (action === 'update_reservation_status') {
      const reservationId = String(body.reservationId ?? '')
      const status = String(body.status ?? '')
      if (!reservationId) return bad('reservationId is required')
      if (!['booked', 'seated', 'completed', 'cancelled', 'no_show'].includes(status)) {
        return bad('Invalid reservation status')
      }
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)

      const updated = await db.posReservation.update({ where: { id: reservationId }, data: { status } })
      // free the table when the booking dies or the party is done
      if (
        reservation.tableNumber != null &&
        ['cancelled', 'no_show', 'completed'].includes(status)
      ) {
        await releaseTable(propertyId, reservation.outletId, reservation.tableNumber)
      }
      await logActivity(propertyId, updated.orderId, `reservation_${status}`, `${updated.guestName} → ${status}`, postedBy)
      return NextResponse.json({ reservation: updated }, { headers: NO_STORE })
    }

    // ── update_reservation (edit a booked reservation — user request:
    //    guest details / time / table / notes are editable from the
    //    double-click reservation popup) ──
    if (action === 'update_reservation') {
      const reservationId = String(body.reservationId ?? '')
      if (!reservationId) return bad('reservationId is required')
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)
      if (reservation.status !== 'booked') return bad('Only booked reservations can be edited')

      const guestName = body.guestName != null ? String(body.guestName).trim() : reservation.guestName
      if (!guestName) return bad('Guest name cannot be empty')
      const partySize = body.partySize != null
        ? Math.max(1, Math.floor(Number(body.partySize) || 1))
        : reservation.partySize
      let reservedAt = reservation.reservedAt
      if (body.reservedAt != null && String(body.reservedAt) !== '') {
        const d = new Date(String(body.reservedAt))
        if (Number.isNaN(d.getTime())) return bad('Invalid reservedAt date')
        reservedAt = d
      }
      // table move — the new table must be free: no other booking, no open bill
      let tableNumber = reservation.tableNumber
      if (body.tableNumber !== undefined) {
        if (body.tableNumber == null || String(body.tableNumber) === '') {
          tableNumber = null
        } else {
          const n = Number(body.tableNumber)
          if (!Number.isInteger(n) || n < 1) return bad('Invalid tableNumber')
          if (n !== reservation.tableNumber) {
            const clash = await db.posReservation.findFirst({
              where: {
                propertyId,
                outletId: reservation.outletId,
                tableNumber: n,
                status: 'booked',
                id: { not: reservationId },
              },
            })
            if (clash) return bad(`T${n} already holds a booking — ${clash.guestName}`)
            const openOrder = await db.posOrder.findFirst({
              where: {
                propertyId,
                outletId: reservation.outletId,
                tableNumber: n,
                status: { notIn: TERMINAL_STATUSES },
              },
            })
            if (openOrder) return bad(`T${n} is occupied right now`)
          }
          tableNumber = n
        }
      }
      const updated = await db.posReservation.update({
        where: { id: reservationId },
        data: {
          guestName,
          guestPhone: body.guestPhone !== undefined
            ? (body.guestPhone ? String(body.guestPhone) : null)
            : reservation.guestPhone,
          partySize,
          reservedAt,
          tableNumber,
          notes: body.notes !== undefined
            ? (body.notes ? String(body.notes) : null)
            : reservation.notes,
        },
      })
      // flip the floor status when the booking moved tables: the old
      // table releases, the new one commits
      if (reservation.tableNumber != null && reservation.tableNumber !== tableNumber) {
        await releaseTable(propertyId, reservation.outletId, reservation.tableNumber)
      }
      if (tableNumber != null && tableNumber !== reservation.tableNumber) {
        await db.posTable.updateMany({
          where: { propertyId, outletId: reservation.outletId, number: tableNumber },
          data: { status: 'reserved' },
        })
      }
      await logActivity(propertyId, reservation.orderId, 'reservation_updated', `${guestName} — booking edited`, postedBy)
      return NextResponse.json({ reservation: updated }, { headers: NO_STORE })
    }

    // ── expand_to_banquet (user request: a table party that EXPANDED its
    //    pax to organise a banquet is linked with the Banquet module) ──
    // Creates a tentative Event for the booking's guest (organizer, phone,
    // pax, venue = outlet + table) and links it back on the reservation —
    // both modules can then trace each other.
    if (action === 'expand_to_banquet') {
      const reservationId = String(body.reservationId ?? '')
      if (!reservationId) return bad('reservationId is required')
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)
      if (reservation.banquetEventId) return bad('This booking already carries a linked banquet')
      const expectedPax = Math.max(1, Math.floor(Number(body.expectedPax ?? reservation.partySize) || reservation.partySize))
      const outlet = await db.outlet.findFirst({ where: { id: reservation.outletId } })
      const start = new Date(reservation.reservedAt)
      const end = new Date(start.getTime() + 4 * 60 * 60 * 1000)
      const eventType = String(body.eventType ?? '').trim() || 'corporate'
      const venue = String(body.venue ?? '').trim() || `${outlet?.name ?? 'Outlet'} · T${reservation.tableNumber ?? '—'}`
      const event = await db.event.create({
        data: {
          propertyId,
          name: String(body.name ?? '').trim() || `${reservation.guestName} — Banquet`,
          organizerName: reservation.guestName,
          organizerPhone: reservation.guestPhone,
          eventType,
          venue,
          startDate: start,
          endDate: end,
          expectedPax,
          status: 'tentative',
        },
      })
      const updated = await db.posReservation.update({
        where: { id: reservationId },
        data: { banquetEventId: event.id },
      })
      await logActivity(
        propertyId,
        reservation.orderId,
        'reservation_expanded_to_banquet',
        `T${reservation.tableNumber ?? '—'} · ${reservation.guestName} expanded ${reservation.partySize} → ${expectedPax} pax into banquet “${event.name}”`,
        postedBy,
      )
      return NextResponse.json({ reservation: updated, event }, { headers: NO_STORE })
    }

    // ── link_stay / unlink_stay (user request: the table booking is
    //    logically linked with the Front Desk stay — the popup shows the
    //    guest's room number) ──
    if (action === 'link_stay' || action === 'unlink_stay') {
      const reservationId = String(body.reservationId ?? '')
      if (!reservationId) return bad('reservationId is required')
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)
      if (action === 'unlink_stay') {
        if (!reservation.stayReservationId) return bad('This booking has no linked stay')
        const updated = await db.posReservation.update({
          where: { id: reservationId },
          data: { stayReservationId: null },
        })
        await logActivity(
          propertyId,
          reservation.orderId,
          'reservation_stay_unlinked',
          `T${reservation.tableNumber ?? '—'} · ${reservation.guestName} — room stay link removed`,
          postedBy,
        )
        return NextResponse.json({ reservation: updated }, { headers: NO_STORE })
      }
      const stayReservationId = String(body.stayReservationId ?? '')
      if (!stayReservationId) return bad('stayReservationId is required')
      const stay = await db.reservation.findFirst({
        where: { id: stayReservationId, propertyId },
        include: { room: { select: { number: true } }, guest: { select: { firstName: true, lastName: true } } },
      })
      if (!stay) return bad('Stay reservation not found', 404)
      if (stay.status !== 'checked_in') return bad('Only in-house (checked-in) stays can be linked')
      const updated = await db.posReservation.update({
        where: { id: reservationId },
        data: { stayReservationId: stay.id },
      })
      const stayGuest = `${stay.guest?.firstName ?? ''} ${stay.guest?.lastName ?? ''}`.trim() || 'Guest'
      await logActivity(
        propertyId,
        reservation.orderId,
        'reservation_stay_linked',
        `T${reservation.tableNumber ?? '—'} · ${reservation.guestName} linked with room ${stay.room?.number ?? '—'} (${stayGuest})`,
        postedBy,
      )
      return NextResponse.json({ reservation: updated }, { headers: NO_STORE })
    }

    // ── force_take_table (user request: "Forcefully Take Table") ──
    // A booked reservation 30+ minutes overdue (the guest never showed)
    // releases its committed table to other guests: the booking flips to
    // no_show and the floor row goes back to available. The 30-minute
    // grace window is enforced HERE as well — before it the commitment
    // stands and the caller gets a " Xm to go" message.
    if (action === 'force_take_table') {
      const reservationId = String(body.reservationId ?? '')
      if (!reservationId) return bad('reservationId is required')
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)
      if (reservation.status !== 'booked') return bad('Only booked reservations can be force-taken')
      const overdueMs = Date.now() - reservation.reservedAt.getTime()
      if (overdueMs < RESV_FORCE_TAKE_MS) {
        const toGo = Math.max(1, Math.ceil((RESV_FORCE_TAKE_MS - overdueMs) / 60000))
        return bad(`The booking is only ${Math.floor(Math.max(0, overdueMs) / 60000)}m overdue — force-take unlocks ${toGo}m after that (30m grace)`)
      }
      const updated = await db.posReservation.update({ where: { id: reservationId }, data: { status: 'no_show' } })
      if (reservation.tableNumber != null) {
        await releaseTable(propertyId, reservation.outletId, reservation.tableNumber)
      }
      await logActivity(
        propertyId,
        reservation.orderId,
        'reservation_force_taken',
        `T${reservation.tableNumber ?? '—'} taken back — ${reservation.guestName} marked no-show (${Math.floor(overdueMs / 60000)}m overdue)`,
        postedBy,
      )
      return NextResponse.json({ reservation: updated }, { headers: NO_STORE })
    }

    // ── seat_reservation (open a dine-in ticket for the booking) ──
    if (action === 'seat_reservation') {
      const reservationId = String(body.reservationId ?? '')
      if (!reservationId) return bad('reservationId is required')
      const reservation = await db.posReservation.findFirst({ where: { id: reservationId, propertyId } })
      if (!reservation) return bad('Reservation not found', 404)
      if (reservation.status !== 'booked') return bad('Only booked reservations can be seated')

      const tableNumber =
        body.tableNumber != null && String(body.tableNumber) !== ''
          ? Number(body.tableNumber)
          : reservation.tableNumber
      const order = await db.posOrder.create({
        data: {
          propertyId,
          outletId: reservation.outletId,
          orderType: 'dine_in',
          tableNumber: tableNumber != null && Number.isFinite(tableNumber) ? tableNumber : null,
          guestName: reservation.guestName,
          guestCount: Math.max(1, reservation.partySize),
          serverName: postedBy,
          status: 'open',
        },
      })
      await db.posReservation.update({
        where: { id: reservationId },
        data: { status: 'seated', orderId: order.id },
      })
      if (order.tableNumber != null) {
        await db.posTable.updateMany({
          where: { propertyId, outletId: reservation.outletId, number: order.tableNumber },
          data: { status: 'occupied' },
        })
      }
      await logActivity(
        propertyId,
        order.id,
        'reservation_seated',
        `${reservation.guestName} seated${order.tableNumber != null ? ` at T${order.tableNumber}` : ''}`,
        postedBy,
      )
      afterMutation('operations') // new open ticket
      const created = await loadOrder(order.id)
      return NextResponse.json({ order: created ? serializeOrder(created) : null }, { headers: NO_STORE })
    }

    // ── banquet_to_pos (Events & Banquet ↔ POS bridge, user request) ──
    // Raises (or tops up) the banquet POS order for an event's BEO: the
    // sheet's service lines become ad-hoc order items on a `banquet`-type
    // ticket linked back to the event via PosOrder.eventId, so the kitchen
    // display, POS orders audit and settlement all track the banquet while
    // the Banquet page shows the live ticket status. Settling from POS can
    // also charge an in-house guest's room (Front Desk folio link).
    if (action === 'banquet_to_pos') {
      const eventId = String(body.eventId ?? '')
      const eventName = String(body.eventName ?? '').trim()
      const rawItems = Array.isArray(body.items)
        ? (body.items as { name?: string; price?: number; taxRate?: number; quantity: number }[])
        : []
      if (!eventId) return bad('eventId is required')
      if (rawItems.length === 0) return bad('At least one BEO line is required')
      const event = await db.event.findFirst({ where: { id: eventId, propertyId } })
      if (!event) return bad('Event not found', 404)

      // banquet tickets live under the property's restaurant outlet (any
      // outlet as fallback) so menu/KOT plumbing keeps working
      let outlet = await db.outlet.findFirst({ where: { propertyId, type: 'restaurant' }, orderBy: { name: 'asc' } })
      if (!outlet) outlet = await db.outlet.findFirst({ where: { propertyId }, orderBy: { name: 'asc' } })
      if (!outlet) return bad('No outlet exists yet — create one in POS Settings first')

      // reuse this event's open banquet ticket; settled sheets raise a new one
      const existing = await db.posOrder.findFirst({
        where: { propertyId, eventId, orderType: 'banquet', status: { notIn: TERMINAL_STATUSES } },
        orderBy: { createdAt: 'desc' },
      })

      const orderId = existing?.id ?? (await db.posOrder.create({
        data: {
          propertyId,
          outletId: outlet.id,
          orderType: 'banquet',
          eventId,
          guestName: event.organizerName || eventName || 'Banquet guest',
          guestPhone: event.organizerPhone,
          guestCount: Math.max(1, event.expectedPax || 1),
          tableNumber: null,
          status: 'open',
        },
      })).id

      await addItemsToOrder(
        orderId,
        rawItems.map((i) => ({
          name: String(i.name ?? 'Banquet item').slice(0, 80),
          price: Math.max(0, Number(i.price ?? 0)),
          taxRate: Number.isFinite(Number(i.taxRate)) ? Number(i.taxRate) : 0.13,
          quantity: Math.max(1, Math.floor(Number(i.quantity) || 1)),
        })),
        propertyId,
        outlet.id,
      )
      const kotRound = await db.posOrder.update({
        where: { id: orderId },
        data: { kotSeq: { increment: 1 } },
        select: { kotSeq: true },
      })
      const updated = await recomputeOrder(orderId)
      await logActivity(
        propertyId,
        orderId,
        'kot_issued',
        `KOT #${kotRound.kotSeq} · banquet sheet — ${event.name}${existing ? ' (updated)' : ''}`,
        postedBy,
      )
      afterMutation('operations') // open banquet ticket feeds the audit checklists
      return NextResponse.json({ order: updated ? serializeOrder(updated) : null }, { headers: NO_STORE })
    }

    // ── link_banquet_ticket (Events & Banquet ↔ POS bridge) ──
    // Attaches an unlinked banquet ticket (a dine-in ticket moved to Banquet
    // via Table Transfer WITHOUT picking an event) to a real Event, so it
    // shows on that event's BEO. The reverse-direction companion of
    // banquet_to_pos.
    if (action === 'link_banquet_ticket') {
      const orderId = String(body.orderId ?? '')
      const eventId = String(body.eventId ?? '')
      if (!orderId || !eventId) return bad('orderId and eventId are required')
      const order = await db.posOrder.findFirst({ where: { id: orderId, propertyId } })
      if (!order) return bad('Order not found', 404)
      if (order.orderType !== 'banquet') return bad('Only banquet tickets can be linked to an event')
      if (isTerminal(order.status)) return bad('Order is already settled')
      const event = await db.event.findFirst({ where: { id: eventId, propertyId } })
      if (!event) return bad('Event not found', 404)
      await db.posOrder.update({ where: { id: orderId }, data: { eventId } })
      await logActivity(propertyId, orderId, 'banquet_linked', `Linked to event "${event.name}"`, postedBy)
      afterMutation('events') // the Events & Banquet feed (BEO posTickets + unlinked Transferred Tickets) must not serve its 'medium' server cache after this
      afterMutation('operations') // banquet feeds the Operations audit checklists
      const linked = await loadOrder(orderId)
      return NextResponse.json({ order: linked ? serializeOrder(linked) : null }, { headers: NO_STORE })
    }

    // ── charge_to_room (manual folio post — legacy quick-charge dialogs in
    //    Room Service / Restaurant / Business Center) ──
    // Body: { reservationId, amount, description?, outletId? }
    // Posts an f_and_b FolioTransaction on the in-house guest's folio and
    // bumps the balance; auto-creates an open folio when none exists yet.
    if (action === 'charge_to_room') {
      const reservationId = String(body.reservationId ?? '')
      const amount = round2(Number(body.amount ?? 0))
      const description = String(body.description ?? '').trim()
      if (!reservationId) return bad('reservationId is required')
      if (!Number.isFinite(amount) || amount <= 0) return bad('A positive amount is required')

      const reservation = await db.reservation.findFirst({
        where: { id: reservationId, propertyId },
        select: { guestId: true },
      })
      if (!reservation) return bad('Reservation not found', 404)

      // open folio first, else the newest one, else auto-create (mirrors close_order)
      let folio = await db.folio.findFirst({ where: { reservationId, propertyId, status: 'open' } })
      if (!folio) {
        folio = await db.folio.findFirst({ where: { reservationId, propertyId }, orderBy: { createdAt: 'desc' } })
      }
      if (!folio && reservation.guestId) {
        folio = await db.folio.create({
          data: {
            reservationId,
            guestId: reservation.guestId,
            folioType: 'guest',
            status: 'open',
            balance: 0,
            propertyId,
          },
        })
      }
      if (!folio) return bad('No open folio found for that guest')

      const folioTransaction = await db.folioTransaction.create({
        data: {
          folioId: folio.id,
          transactionType: 'f_and_b',
          description: `POS charge — ${description || 'Room service'}`,
          amount,
          taxAmount: 0,
          totalAmount: amount,
          reference: 'POS-MANUAL',
          outlet: null,
          postedBy,
          propertyId,
        },
      })
      await db.folio.update({ where: { id: folio.id }, data: { balance: { increment: amount } } })

      // keep the AR journal in sync with the manual folio post (never
      // throws — postPosRoomCharge swallows its own errors). propertyId is
      // passed so the account lookup stays property-scoped (and can
      // self-heal a missing chart of accounts). The resulting journal is
      // LINKED to the folio transaction so the sync-sales backfill skips it.
      const posted = await postPosRoomCharge({
        orderId: reservationId, folioId: folio.id, outletName: 'Room Service',
        amount, taxAmount: 0, postedBy, propertyId,
      })
      if (posted.entryId) {
        await db.folioTransaction.update({
          where: { id: folioTransaction.id },
          data: { journalEntryId: posted.entryId },
        }).catch(() => {})
      }

      afterMutation('folio')
      afterMutation('reservations')
      await logActivity(
        propertyId,
        null,
        'room_charge',
        `${description || 'Room service'} · ${amount.toFixed(2)} posted to folio`,
        postedBy,
      )
      return NextResponse.json({ ok: true, folioTransaction }, { headers: NO_STORE })
    }

    return bad('Unknown action')
  } catch (err) {
    console.error('[pos:POST]', err)
    return badFrom('POS action failed', err)
  }
}

// ─── helpers ────────────────────────────────────────────────────────

type RawOrderItem = {
  menuItemId?: string
  name?: string
  price?: number
  taxRate?: number
  quantity: number
  notes?: string
  /** chosen modifiers — the delta is folded into the line's unitPrice */
  modifiers?: { name: string; priceDelta: number }[]
}

/** Sanitize a client-supplied modifier selection into a persisted JSON shape. */
function sanitizeModifiers(raw: unknown): { name: string; priceDelta: number }[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const out: { name: string; priceDelta: number }[] = []
  for (const m of raw.slice(0, 8)) {
    const name = String((m as { name?: unknown })?.name ?? '').trim().slice(0, 60)
    if (!name) continue
    const delta = Number((m as { priceDelta?: unknown })?.priceDelta ?? 0)
    out.push({ name, priceDelta: Math.min(5000, Math.max(-1000, Number.isFinite(delta) ? delta : 0)) })
  }
  return out.length > 0 ? out : null
}

/**
 * Effective unit price for a known menu item in the order's context.
 * Most specific active override wins:
 *   (outlet + serviceType) > (property + serviceType) > (outlet only) > base
 */
function pickEffectivePrice(
  base: number,
  overrides: { outletId: string | null; serviceType: string | null; price: number; isActive: boolean }[],
  outletId: string | undefined,
  orderType: string | undefined,
): number {
  if (overrides.length === 0) return base
  const active = overrides.filter((o) => o.isActive)
  if (active.length === 0) return base
  const byOutletService = active.find((o) => o.outletId && o.outletId === outletId && o.serviceType === orderType)
  if (byOutletService) return byOutletService.price
  const byService = active.find((o) => o.outletId == null && o.serviceType === orderType)
  if (byService) return byService.price
  const byOutlet = active.find((o) => o.outletId && o.outletId === outletId && o.serviceType == null)
  if (byOutlet) return byOutlet.price
  return base
}

/**
 * Add items to an order (shared by create_order + add_items).
 *
 * MANUAL ITEMS (Open Order popup): a row without menuItemId but with a
 * name + price is an ad-hoc item typed by the cashier — a throwaway
 * MenuItem row (category 'Custom') is created on the fly so the FK-backed
 * OrderItem keeps the manual name/price/taxRate for KOT, bills and reports.
 * Custom items are kept out of the terminal's menu grid (search-only) so
 * the curated menu stays clean.
 *
 * PERF: rows pointing at the same menu item (and same notes) merge into a
 * single OrderItem instead of stacking duplicate lines.
 */
async function addItemsToOrder(
  orderId: string,
  rawItems: RawOrderItem[],
  propertyId: string,
  outletId?: string,
  orderType?: string | null,
): Promise<void> {
  const ids = rawItems.map((i) => i.menuItemId).filter((v): v is string => !!v)
  const menuItems = ids.length > 0
    ? await db.menuItem.findMany({ where: { id: { in: ids }, propertyId } })
    : []
  const byId = new Map(menuItems.map((m) => [m.id, m]))

  // price-override index for every referenced item (one query)
  const overrideRows = ids.length > 0
    ? await db.itemPriceOverride.findMany({ where: { menuItemId: { in: ids }, propertyId } })
    : []
  const overridesByItem = new Map<string, typeof overrideRows>()
  for (const o of overrideRows) {
    const list = overridesByItem.get(o.menuItemId) ?? []
    list.push(o)
    overridesByItem.set(o.menuItemId, list)
  }

  // resolve every row → { menuItemId, quantity, notes, modifiers }; manual
  // rows spawn their throwaway MenuItem first so the OrderItem FK stays
  // valid. priceById carries EVERY resolved item's effective price (known
  // + manual) so the OrderItem rows bill the right amount.
  const priceById = new Map<string, number>()
  const resolved: {
    menuItemId: string
    quantity: number
    notes: string | null
    modifiers: { name: string; priceDelta: number }[] | null
    modifierDelta: number
  }[] = []
  for (const raw of rawItems) {
    const modifiers = sanitizeModifiers(raw.modifiers)
    const modifierDelta = modifiers ? modifiers.reduce((s, m) => s + m.priceDelta, 0) : 0
    const known = raw.menuItemId ? byId.get(raw.menuItemId) : undefined
    if (known) {
      // skip unavailable rows AND today's 86'd items — the server is the
      // authority on what the kitchen can fire
      if (!known.available || known.isSoldOut) continue
      const base = pickEffectivePrice(
        known.price,
        overridesByItem.get(known.id) ?? [],
        outletId,
        orderType ?? undefined,
      )
      priceById.set(known.id, base)
      resolved.push({
        menuItemId: known.id,
        quantity: Math.max(1, Math.floor(Number(raw.quantity) || 1)),
        notes: raw.notes || null,
        modifiers,
        modifierDelta,
      })
      continue
    }
    // manual / ad-hoc item (Open Order popup) — requires an outlet + name
    const name = (raw.name ?? '').trim().slice(0, 80)
    if (!outletId || !name) continue
    const price = Math.max(0, Number(raw.price) || 0)
    const taxRate = Number.isFinite(Number(raw.taxRate)) ? Math.min(0.5, Math.max(0, Number(raw.taxRate))) : 0.13
    const created = await db.menuItem.create({
      data: {
        outletId,
        name,
        category: 'Custom',
        price,
        taxRate,
        available: true,
        propertyId,
      },
    })
    priceById.set(created.id, price)
    resolved.push({
      menuItemId: created.id,
      quantity: Math.max(1, Math.floor(Number(raw.quantity) || 1)),
      notes: raw.notes || null,
      modifiers,
      modifierDelta,
    })
  }

  // merge duplicates — same menu item AND same notes AND same modifiers
  // become one line
  const merged = new Map<
    string,
    { menuItemId: string; quantity: number; notes: string | null; modifiers: { name: string; priceDelta: number }[] | null; modifierDelta: number }
  >()
  for (const r of resolved) {
    const modKey = r.modifiers ? JSON.stringify(r.modifiers) : ''
    const key = `${r.menuItemId}|${r.notes ?? ''}|${modKey}`
    const ex = merged.get(key)
    if (ex) ex.quantity += r.quantity
    else merged.set(key, { ...r })
  }

  const rows = Array.from(merged.values()).map((r) => {
    const base = priceById.get(r.menuItemId) ?? 0
    const unitPrice = round2(Math.max(0, base + r.modifierDelta))
    return {
      orderId,
      menuItemId: r.menuItemId,
      quantity: r.quantity,
      unitPrice,
      totalPrice: round2(unitPrice * r.quantity),
      status: 'pending',
      notes: r.notes,
      modifiers: r.modifiers ? JSON.stringify(r.modifiers) : null,
      propertyId,
    }
  })

  // ── merge into EXISTING identical lines (user request: one row per
  //    item — "why separate all orders there, why not merge?") — the same
  //    menu item with the same notes + modifier set + unit price bumps
  //    the EXISTING line's quantity instead of appending a duplicate row,
  //    so a second punch of the same item keeps one merged line on the
  //    ticket. Complimentary lines never absorb paid additions; genuinely
  //    new identities create their line as before. ──
  const existingLines = await db.orderItem.findMany({
    where: { orderId, status: { not: 'voided' }, isComplimentary: false },
    select: { id: true, menuItemId: true, notes: true, modifiers: true, unitPrice: true, quantity: true },
  })
  const normMods = (s: string | null): string => {
    if (!s) return ''
    try {
      const arr = JSON.parse(s) as { name?: unknown; priceDelta?: unknown }[]
      if (!Array.isArray(arr) || arr.length === 0) return ''
      return JSON.stringify(
        arr
          .map((m) => ({ name: String(m.name ?? ''), priceDelta: Number(m.priceDelta ?? 0) }))
          .sort((a, b) => a.name.localeCompare(b.name) || a.priceDelta - b.priceDelta),
      )
    } catch {
      return s
    }
  }
  const fresh: typeof rows = []
  for (const row of rows) {
    const hit = existingLines.find(
      (e) =>
        e.menuItemId === row.menuItemId
        && (e.notes ?? '') === (row.notes ?? '')
        && normMods(e.modifiers) === normMods(row.modifiers)
        && Math.abs(e.unitPrice - row.unitPrice) < 0.005,
    )
    if (hit) {
      const quantity = hit.quantity + row.quantity
      await db.orderItem.update({
        where: { id: hit.id },
        data: { quantity, totalPrice: round2(hit.unitPrice * quantity) },
      })
    } else {
      fresh.push(row)
    }
  }

  if (fresh.length > 0) await db.orderItem.createMany({ data: fresh })
}
