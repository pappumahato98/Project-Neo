/**
 * Floor-plan loader — the shared read model behind the Table Management &
 * Floor Plan APIs.
 *
 * Used by:
 *   GET /api/pos/floors   → { floors, tables } (floors + positioned tables
 *                           + live open-ticket state, outlet-filterable)
 *   GET /api/pos/tables   → the identical payload (one contract, two entry
 *                           points — the UI hits whichever it imported)
 *
 * Wire contract: src/lib/pos-admin-types.ts (PosFloorDTO, PosTableDTO,
 * TableOpenOrderDTO) — the exact field names below are what the
 * floor-manager UI consumes; do not rename them.
 *
 * Floor-status heal (same concept as the POS terminal view, but READ-ONLY —
 * nothing is written here; the terminal's own heal persists it):
 *   • a table with an open dine-in ticket projects as `occupied`
 *   • a table stored `occupied` with no open ticket projects as `available`
 *   • `reserved` / `blocked` / `dirty` / `out_of_order` pass through untouched
 */
import { db } from '@/lib/db'
import type {
  PosFloorDTO,
  PosOutletSummaryDTO,
  PosTableDTO,
  TableOpenOrderDTO,
  TableShape,
  TableStatus,
} from '@/lib/pos-admin-types'

/** Order statuses that no longer count as live (open) tickets. */
export const CLOSED_ORDER_STATUSES = ['closed', 'cancelled', 'voided', 'refunded'] as const

const TABLE_STATUSES: readonly TableStatus[] = [
  'available', 'occupied', 'reserved', 'blocked', 'dirty', 'out_of_order',
]

/** Structural shape of a PosTable row loaded with its outlet/floor names. */
interface TableWithRelations {
  id: string
  outletId: string
  number: number
  seats: number
  zone: string | null
  status: string
  features: string | null
  notes: string | null
  floorId: string | null
  name: string | null
  shape: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  outlet: { name: string; type: string }
  floor: { name: string } | null
}

/** Structural shape of an open dine-in order with its item statuses. */
interface OpenOrderWithItems {
  id: string
  outletId: string | null
  tableNumber: number | null
  guestName: string | null
  guestCount: number
  totalAmount: number
  orderType: string
  createdAt: Date
  items: { status: string }[]
}

/** The { floors, tables, outlets } payload both GET endpoints return. */
export interface FloorPlanPayload {
  floors: PosFloorDTO[]
  tables: PosTableDTO[]
  /** every ACTIVE POS outlet of the property — even with 0 tables/floors */
  outlets: PosOutletSummaryDTO[]
}

function toOpenOrderDTO(order: OpenOrderWithItems): TableOpenOrderDTO {
  return {
    id: order.id,
    tableNumber: order.tableNumber ?? 0,
    guestName: order.guestName,
    guestCount: order.guestCount,
    totalAmount: order.totalAmount,
    openedAt: order.createdAt.toISOString(),
    // voided lines never count toward the live item badge
    itemsCount: order.items.filter((item) => item.status !== 'voided').length,
    orderType: order.orderType,
  }
}

function normalizeShape(raw: string): TableShape {
  return raw === 'round' || raw === 'rect' ? raw : 'square'
}

/** Read-only heal: an open ticket always wins; a stale `occupied` falls back to open. */
function projectedStatus(stored: string, hasOpenOrder: boolean): TableStatus {
  if (hasOpenOrder) return 'occupied'
  if (stored !== 'occupied' && TABLE_STATUSES.includes(stored as TableStatus)) {
    return stored as TableStatus
  }
  return 'available'
}

/** Map one PosTable row (+ its live open order, if any) onto the wire DTO. */
export function serializeTable(
  row: TableWithRelations,
  openOrder: OpenOrderWithItems | null,
): PosTableDTO {
  return {
    id: row.id,
    outletId: row.outletId,
    outletName: row.outlet.name,
    outletType: row.outlet.type,
    floorId: row.floorId,
    floorName: row.floor?.name ?? null,
    number: row.number,
    name: row.name,
    seats: row.seats,
    shape: normalizeShape(row.shape),
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    rotation: row.rotation,
    zone: row.zone,
    status: projectedStatus(row.status, openOrder !== null),
    features: row.features,
    notes: row.notes,
    openOrder: openOrder ? toOpenOrderDTO(openOrder) : null,
  }
}

/**
 * Load the full floor plan for a property (optionally narrowed to one
 * outlet): floors with table counts, tables with outlet/floor names and
 * their live open dine-in ticket, statuses projected through the heal
 * rules. Read-only — no heal is persisted here.
 */
export async function loadFloorPlan(
  propertyId: string,
  outletId?: string,
): Promise<FloorPlanPayload> {
  const outletFilter = outletId ? { outletId } : {}

  const [floors, tables, openOrders, outlets] = await Promise.all([
    db.posFloor.findMany({
      where: { propertyId, ...outletFilter },
      include: { outlet: { select: { name: true, type: true } } },
      orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    db.posTable.findMany({
      where: { propertyId, ...outletFilter },
      include: {
        outlet: { select: { name: true, type: true } },
        floor: { select: { name: true } },
      },
      orderBy: [{ outletId: 'asc' }, { number: 'asc' }],
    }),
    // live open tickets across the property (small set — open orders only);
    // newest first so the first hit per (outlet, table) is the current one
    db.posOrder.findMany({
      where: {
        propertyId,
        status: { notIn: [...CLOSED_ORDER_STATUSES] },
        orderType: 'dine_in',
        tableNumber: { not: null },
      },
      include: { items: { select: { status: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    // every active POS outlet — the designer/live/reports scoping lists these
    // so a property whose outlets have no PosTable rows yet still gets a
    // full outlet picker instead of a dead-end empty state
    db.outlet.findMany({
      where: { propertyId, active: true },
      select: { id: true, name: true, type: true },
      orderBy: { name: 'asc' },
    }),
  ])

  const openOrderByKey = new Map<string, OpenOrderWithItems>()
  for (const order of openOrders) {
    if (order.outletId == null || order.tableNumber == null) continue
    const key = `${order.outletId}:${order.tableNumber}`
    if (!openOrderByKey.has(key)) openOrderByKey.set(key, order)
  }

  // ── Legacy double-seed guard (user report: every floor chip showed up
  //    twice) — older seeds inserted each floor TWICE per outlet (same
  //    name, different ids), which doubled the floor chips/dropdown and
  //    split the tables between the twins. Collapse each outlet's floors
  //    by name — first (lowest sortOrder / oldest) wins — and re-point
  //    the twin's tables at the kept row so counts and grouping stay
  //    correct everywhere the payload feeds (designer, live map, terminal
  //    floor chips + cards-mode floor dropdown). ──
  const floorByKey = new Map<string, (typeof floors)[number]>()
  const floorIdRemap = new Map<string, string>()
  const dedupedFloors: typeof floors = []
  for (const floor of floors) {
    const key = `${floor.outletId}::${floor.name.trim().toLowerCase()}`
    const kept = floorByKey.get(key)
    if (!kept) {
      floorByKey.set(key, floor)
      dedupedFloors.push(floor)
    } else {
      floorIdRemap.set(floor.id, kept.id)
    }
  }
  const effTables = floorIdRemap.size
    ? tables.map((table) => {
        const remapped = table.floorId != null ? floorIdRemap.get(table.floorId) : undefined
        return remapped ? { ...table, floorId: remapped } : table
      })
    : tables

  const floorDTOs: PosFloorDTO[] = dedupedFloors.map((floor) => ({
    id: floor.id,
    outletId: floor.outletId,
    outletName: floor.outlet.name,
    name: floor.name,
    sortOrder: floor.sortOrder,
    notes: floor.notes,
    tableCount: effTables.filter((table) => table.floorId === floor.id).length,
    createdAt: floor.createdAt.toISOString(),
  }))

  const tableDTOs: PosTableDTO[] = effTables.map((table) =>
    serializeTable(
      table,
      openOrderByKey.get(`${table.outletId}:${table.number}`) ?? null,
    ),
  )

  const outletDTOs: PosOutletSummaryDTO[] = outlets.map((o) => ({ id: o.id, name: o.name, type: o.type }))

  return { floors: floorDTOs, tables: tableDTOs, outlets: outletDTOs }
}

/**
 * Load a single table (by id, property-scoped) as its wire DTO, including
 * its live open ticket and the healed status projection. Used by the
 * mutation endpoints to return the fresh row without a full reload.
 */
export async function loadTableDTO(
  propertyId: string,
  tableId: string,
): Promise<PosTableDTO | null> {
  const table = await db.posTable.findFirst({
    where: { id: tableId, propertyId },
    include: {
      outlet: { select: { name: true, type: true } },
      floor: { select: { name: true } },
    },
  })
  if (!table) return null

  const openOrder = await db.posOrder.findFirst({
    where: {
      propertyId,
      outletId: table.outletId,
      tableNumber: table.number,
      status: { notIn: [...CLOSED_ORDER_STATUSES] },
      orderType: 'dine_in',
    },
    include: { items: { select: { status: true } } },
    orderBy: { createdAt: 'desc' },
  })

  return serializeTable(table, openOrder)
}
