import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import { CLOSED_ORDER_STATUSES, loadFloorPlan, loadTableDTO } from '@/lib/floor-plan-loader'
import type { TableShape } from '@/lib/pos-admin-types'

/**
 * Table management API — floor-plan tables for the admin console.
 *
 * GET /api/pos/tables?outletId=…|all
 *   → { floors, tables } — the same payload as GET /api/pos/floors (shared
 *     loader); every table carries outlet/floor names, its live open dine-in
 *     ticket and the healed status projection.
 *
 * POST /api/pos/tables { action: … } — one action-oriented endpoint:
 *   create         { outletId, floorId?, number?, name?, seats, shape?,
 *                    x, y, width?, height?, rotation?, zone? } → { table }
 *   update         { id, …fields }                                   → { table }
 *   duplicate      { id } — next free number, x+30/y+30, available     → { table }
 *   layout         { updates: [{ id, x, y, width, height, rotation,
 *                    floorId? }] } — bulk designer save                → { ok, saved }
 *   status         { ids, status } — never `occupied` (system-driven)  → { ok }
 *   delete         { ids } — 409 while any table has an open ticket    → { ok }
 *   assign_floor   { ids, floorId } (null = unassigned pool)           → { ok }
 *
 * Every mutation logs to PosActivity with a human summary, broadcasts
 * `pos:changed` and invalidates the pos caches.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

/** Statuses an admin may set directly — `occupied` is driven by open tickets. */
const ASSIGNABLE_STATUSES = ['available', 'reserved', 'blocked', 'dirty', 'out_of_order'] as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

async function logActivity(
  propertyId: string,
  action: string,
  details: string,
  userName: string,
): Promise<void> {
  try {
    await db.posActivity.create({ data: { propertyId, orderId: null, action, details, userName } })
  } catch (err) {
    console.warn('[pos/tables] activity log skipped:', err instanceof Error ? err.message : String(err))
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown })?.code === 'P2002'
}

/** Tolerant numeric parse — accepts numbers or numeric strings, rejects junk. */
function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim())
    return Number.isFinite(n) ? n : null
  }
  return null
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

function parseShape(raw: unknown): TableShape | null {
  if (raw == null || raw === '') return 'square'
  if (raw === 'square' || raw === 'round' || raw === 'rect') return raw
  return null
}

/** ids must be a non-empty array of non-empty strings. */
function parseIdList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const ids = raw.map((v) => (typeof v === 'string' ? v : ''))
  if (ids.some((id) => id === '')) return null
  return ids
}

function tableLabels(numbers: number[]): string {
  return numbers
    .slice()
    .sort((a, b) => a - b)
    .map((n) => `T${n}`)
    .join(', ')
}

/** Validated, writable table fields shared by create and update. */
interface TableFieldData {
  number?: number
  name?: string | null
  seats?: number
  shape?: TableShape
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  zone?: string | null
  features?: string | null
  notes?: string | null
}

type FieldParseResult =
  | { ok: true; data: TableFieldData }
  | { ok: false; message: string }

function parseTableFields(body: Record<string, unknown>): FieldParseResult {
  const data: TableFieldData = {}

  if (body.number !== undefined) {
    const n = toFiniteNumber(body.number)
    if (n == null || !Number.isInteger(n) || n < 1 || n > 9999) {
      return { ok: false, message: 'Table number must be a whole number between 1 and 9999' }
    }
    data.number = n
  }

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name.length > 80) return { ok: false, message: 'Table name is too long (max 80 characters)' }
    data.name = name === '' ? null : name
  }

  if (body.seats !== undefined) {
    const s = toFiniteNumber(body.seats)
    if (s == null || s < 1 || s > 50) {
      return { ok: false, message: 'Seats must be a number between 1 and 50' }
    }
    data.seats = Math.round(s)
  }

  if (body.shape !== undefined) {
    const shape = parseShape(body.shape)
    if (shape == null) return { ok: false, message: 'Shape must be square, round or rect' }
    data.shape = shape
  }

  if (body.x !== undefined) {
    const x = toFiniteNumber(body.x)
    if (x == null) return { ok: false, message: 'x must be a number' }
    data.x = clamp(x, 0, 100000)
  }

  if (body.y !== undefined) {
    const y = toFiniteNumber(body.y)
    if (y == null) return { ok: false, message: 'y must be a number' }
    data.y = clamp(y, 0, 100000)
  }

  if (body.width !== undefined) {
    const w = toFiniteNumber(body.width)
    if (w == null) return { ok: false, message: 'width must be a number' }
    data.width = clamp(w, 40, 400)
  }

  if (body.height !== undefined) {
    const h = toFiniteNumber(body.height)
    if (h == null) return { ok: false, message: 'height must be a number' }
    data.height = clamp(h, 40, 400)
  }

  if (body.rotation !== undefined) {
    const r = toFiniteNumber(body.rotation)
    if (r == null) return { ok: false, message: 'rotation must be a number' }
    data.rotation = clamp(r, 0, 360)
  }

  if (body.zone !== undefined) {
    const zone = typeof body.zone === 'string' ? body.zone.trim() : ''
    if (zone.length > 60) return { ok: false, message: 'Zone is too long (max 60 characters)' }
    data.zone = zone === '' ? null : zone
  }

  if (body.features !== undefined) {
    const features = typeof body.features === 'string' ? body.features.trim() : ''
    data.features = features === '' ? null : features
  }

  if (body.notes !== undefined) {
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    data.notes = notes === '' ? null : notes
  }

  return { ok: true, data }
}

// ─────────────────────────────────────────────────────────────────
// GET — same floor-plan payload as /api/pos/floors (shared loader)
// ─────────────────────────────────────────────────────────────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const rawOutlet = searchParams.get('outletId')
    const outletId = !rawOutlet || rawOutlet === 'all' ? undefined : rawOutlet

    const payload = await loadFloorPlan(propertyId, outletId)
    return NextResponse.json(payload, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/tables:GET]', err)
    const failure = apiErrorFrom('Could not load tables', err)
    return bad(failure.message, failure.status)
  }
}

// ─────────────────────────────────────────────────────────────────
// POST — action-oriented mutations
// ─────────────────────────────────────────────────────────────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const action = String(body?.action ?? '')
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    switch (action) {
      case 'create':
        return await createTable(propertyId, body, postedBy)
      case 'update':
        return await updateTable(propertyId, body, postedBy)
      case 'duplicate':
        return await duplicateTable(propertyId, body, postedBy)
      case 'layout':
        return await saveLayout(propertyId, body, postedBy)
      case 'status':
        return await setStatus(propertyId, body, postedBy)
      case 'delete':
        return await deleteTables(propertyId, body, postedBy)
      case 'assign_floor':
        return await assignFloor(propertyId, body, postedBy)
      default:
        return bad(
          'Unknown action — expected one of create, update, duplicate, layout, status, delete, assign_floor',
        )
    }
  } catch (err) {
    console.error('[pos/tables:POST]', err)
    return bad('Could not process table action', 500)
  }
}

async function createTable(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const outletId = String(body.outletId ?? '')
  if (!outletId) return bad('outletId is required')

  const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
  if (!outlet) return bad('Outlet not found', 404)

  const parsed = parseTableFields(body)
  if (!parsed.ok) return bad(parsed.message)

  // Optional floor must belong to the SAME outlet as the table
  let floorId: string | null = null
  if (body.floorId !== undefined && body.floorId !== null && String(body.floorId) !== '') {
    const fid = String(body.floorId)
    const floor = await db.posFloor.findFirst({ where: { id: fid, propertyId } })
    if (!floor) return bad('Floor not found', 404)
    if (floor.outletId !== outletId) return bad('Floor belongs to a different outlet')
    floorId = fid
  }

  // Auto number = highest number in this outlet + 1
  let number = parsed.data.number
  if (number == null) {
    const maxRow = await db.posTable.findFirst({
      where: { outletId, propertyId },
      orderBy: { number: 'desc' },
      select: { number: true },
    })
    number = (maxRow?.number ?? 0) + 1
  }

  let created
  try {
    created = await db.posTable.create({
      data: {
        outletId,
        propertyId,
        number,
        seats: parsed.data.seats ?? 4,
        shape: parsed.data.shape ?? 'square',
        x: parsed.data.x ?? 40,
        y: parsed.data.y ?? 60,
        width: parsed.data.width ?? 90,
        height: parsed.data.height ?? 90,
        rotation: parsed.data.rotation ?? 0,
        zone: parsed.data.zone ?? null,
        name: parsed.data.name ?? null,
        features: parsed.data.features ?? null,
        notes: parsed.data.notes ?? null,
        ...(floorId ? { floorId } : {}),
      },
    })
  } catch (err) {
    if (isUniqueViolation(err)) {
      return bad(`Table number ${number} is already in use in ${outlet.name}`, 409)
    }
    throw err
  }

  await logActivity(
    propertyId,
    'table_created',
    `Table T${number} (${created.seats} seats) created in ${outlet.name}`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_created' })
  afterMutation('pos')

  const table = await loadTableDTO(propertyId, created.id)
  return NextResponse.json({ table }, { headers: NO_STORE })
}

async function updateTable(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const id = String(body.id ?? '')
  if (!id) return bad('id is required')

  const existing = await db.posTable.findFirst({ where: { id, propertyId } })
  if (!existing) return bad('Table not found', 404)

  const parsed = parseTableFields(body)
  if (!parsed.ok) return bad(parsed.message)

  // Optional floor reassignment: null unassigns; a floor must belong to the
  // table's own outlet
  let floorId: string | null | undefined
  if (body.floorId !== undefined) {
    if (body.floorId === null || String(body.floorId) === '') {
      floorId = null
    } else {
      const fid = String(body.floorId)
      const floor = await db.posFloor.findFirst({ where: { id: fid, propertyId } })
      if (!floor) return bad('Floor not found', 404)
      if (floor.outletId !== existing.outletId) return bad('Floor belongs to a different outlet')
      floorId = fid
    }
  }

  const data: Record<string, unknown> = { ...parsed.data }
  if (floorId !== undefined) data.floorId = floorId
  if (Object.keys(data).length === 0) return bad('Nothing to update')

  let updated
  try {
    updated = await db.posTable.update({ where: { id }, data })
  } catch (err) {
    if (isUniqueViolation(err)) {
      return bad(
        `Table number ${parsed.data.number ?? existing.number} is already in use in this outlet`,
        409,
      )
    }
    throw err
  }

  await logActivity(
    propertyId,
    'table_updated',
    `Table T${updated.number}${updated.name ? ` "${updated.name}"` : ''} updated — fields: ${Object.keys(data).join(', ')}`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_updated' })
  afterMutation('pos')

  const table = await loadTableDTO(propertyId, updated.id)
  return NextResponse.json({ table }, { headers: NO_STORE })
}

async function duplicateTable(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const id = String(body.id ?? '')
  if (!id) return bad('id is required')

  const src = await db.posTable.findFirst({ where: { id, propertyId } })
  if (!src) return bad('Table not found', 404)

  // next free number in the source table's outlet
  const maxRow = await db.posTable.findFirst({
    where: { outletId: src.outletId, propertyId },
    orderBy: { number: 'desc' },
    select: { number: true },
  })
  const nextNumber = (maxRow?.number ?? 0) + 1
  const copyName = src.name && src.name.trim() !== '' ? `${src.name} (copy)` : null

  let created
  try {
    created = await db.posTable.create({
      data: {
        outletId: src.outletId,
        propertyId,
        number: nextNumber,
        seats: src.seats,
        zone: src.zone,
        features: src.features,
        notes: src.notes,
        status: 'available',
        floorId: src.floorId,
        name: copyName,
        shape: src.shape,
        x: src.x + 30,
        y: src.y + 30,
        width: src.width,
        height: src.height,
        rotation: src.rotation,
      },
    })
  } catch (err) {
    if (isUniqueViolation(err)) {
      return bad(`Table number ${nextNumber} is already in use in this outlet`, 409)
    }
    throw err
  }

  await logActivity(
    propertyId,
    'table_duplicated',
    `Table T${src.number} duplicated as T${nextNumber} (${copyName ?? 'no name'})`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_duplicated' })
  afterMutation('pos')

  const table = await loadTableDTO(propertyId, created.id)
  return NextResponse.json({ table }, { headers: NO_STORE })
}

interface LayoutRow {
  id: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  floorId: string | null | undefined
}

async function saveLayout(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const updates = Array.isArray(body.updates) ? body.updates : []
  if (updates.length === 0) return bad('updates must be a non-empty array of table layout patches')

  const rows: LayoutRow[] = []
  for (let i = 0; i < updates.length; i++) {
    const raw = updates[i]
    if (typeof raw !== 'object' || raw === null) return bad(`updates[${i}] must be an object`)
    const row = raw as Record<string, unknown>

    const id = typeof row.id === 'string' ? row.id : ''
    if (!id) return bad(`updates[${i}].id is required`)

    const x = toFiniteNumber(row.x)
    const y = toFiniteNumber(row.y)
    const width = toFiniteNumber(row.width)
    const height = toFiniteNumber(row.height)
    const rotation = toFiniteNumber(row.rotation)
    if (x == null || y == null || width == null || height == null || rotation == null) {
      return bad(`updates[${i}] needs numeric x, y, width, height and rotation`)
    }

    let floorId: string | null | undefined
    if (row.floorId !== undefined) {
      floorId = typeof row.floorId === 'string' && row.floorId !== '' ? row.floorId : null
    }

    rows.push({
      id,
      x: clamp(x, 0, 100000),
      y: clamp(y, 0, 100000),
      width: clamp(width, 40, 400),
      height: clamp(height, 40, 400),
      rotation: clamp(rotation, 0, 360),
      floorId,
    })
  }

  // Tenant safety: every id must belong to the property
  const ids = Array.from(new Set(rows.map((row) => row.id)))
  const foundTables = await db.posTable.findMany({
    where: { id: { in: ids }, propertyId },
    select: { id: true },
  })
  if (foundTables.length !== ids.length) {
    return bad('One or more tables were not found in this property', 404)
  }

  // Any floor referenced must belong to the property as well
  const floorIds = Array.from(
    new Set(rows.filter((row) => typeof row.floorId === 'string').map((row) => row.floorId as string)),
  )
  if (floorIds.length > 0) {
    const foundFloors = await db.posFloor.findMany({
      where: { id: { in: floorIds }, propertyId },
      select: { id: true },
    })
    if (foundFloors.length !== floorIds.length) {
      return bad('One or more floors were not found in this property', 404)
    }
  }

  // Single transaction — either the whole layout saves or nothing moves
  const saved = await db.$transaction(async (tx) => {
    for (const row of rows) {
      await tx.posTable.update({
        where: { id: row.id },
        data: {
          x: row.x,
          y: row.y,
          width: row.width,
          height: row.height,
          rotation: row.rotation,
          ...(row.floorId !== undefined ? { floorId: row.floorId } : {}),
        },
      })
    }
    return rows.length
  })

  await logActivity(
    propertyId,
    'table_layout_saved',
    `Floor layout saved — ${saved} table${saved === 1 ? '' : 's'} repositioned`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_layout_saved' })
  afterMutation('pos')

  return NextResponse.json({ ok: true, saved }, { headers: NO_STORE })
}

async function setStatus(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const status = String(body.status ?? '')
  if (status === 'occupied') {
    return bad('occupied is driven by open tickets — close or transfer the open ticket instead')
  }
  if (!(ASSIGNABLE_STATUSES as readonly string[]).includes(status)) {
    return bad('status must be one of: available, reserved, blocked, dirty, out_of_order')
  }

  const ids = parseIdList(body.ids)
  if (!ids) return bad('ids must be a non-empty array of table ids')

  const tables = await db.posTable.findMany({ where: { id: { in: ids }, propertyId } })
  if (tables.length !== new Set(ids).size) return bad('One or more tables were not found', 404)

  // Open tickets are left alone — the heal projection keeps a ticketed table
  // looking occupied no matter what is stored here.
  await db.posTable.updateMany({
    where: { id: { in: ids }, propertyId },
    data: { status },
  })

  await logActivity(
    propertyId,
    'table_status_changed',
    `Status set to ${status} for ${tables.length} table${tables.length === 1 ? '' : 's'}: ${tableLabels(tables.map((t) => t.number))}`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_status_changed' })
  afterMutation('pos')

  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}

async function deleteTables(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const ids = parseIdList(body.ids)
  if (!ids) return bad('ids must be a non-empty array of table ids')

  const tables = await db.posTable.findMany({ where: { id: { in: ids }, propertyId } })
  if (tables.length !== new Set(ids).size) return bad('One or more tables were not found', 404)

  // Block while ANY table still has an open dine-in ticket
  const openOrders = await db.posOrder.findMany({
    where: {
      propertyId,
      status: { notIn: [...CLOSED_ORDER_STATUSES] },
      orderType: 'dine_in',
      tableNumber: { not: null },
    },
    select: { outletId: true, tableNumber: true },
  })
  const openKeys = new Set(openOrders.map((o) => `${o.outletId ?? ''}:${o.tableNumber}`))
  const blockedTables = tables.filter((t) => openKeys.has(`${t.outletId}:${t.number}`))
  if (blockedTables.length > 0) {
    return bad(
      `Cannot delete occupied tables (${tableLabels(blockedTables.map((t) => t.number))}) — close or move their open tickets first`,
      409,
    )
  }

  await db.posTable.deleteMany({ where: { id: { in: ids }, propertyId } })

  await logActivity(
    propertyId,
    'table_deleted',
    `Deleted ${tables.length} table${tables.length === 1 ? '' : 's'}: ${tableLabels(tables.map((t) => t.number))}`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'table_deleted' })
  afterMutation('pos')

  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}

async function assignFloor(
  propertyId: string,
  body: Record<string, unknown>,
  postedBy: string,
): Promise<NextResponse> {
  const ids = parseIdList(body.ids)
  if (!ids) return bad('ids must be a non-empty array of table ids')

  // null / '' floorId = move to the outlet's unassigned pool
  let floorId: string | null = null
  let floorLabel = 'the unassigned pool'
  if (body.floorId !== undefined && body.floorId !== null && String(body.floorId) !== '') {
    const fid = String(body.floorId)
    const floor = await db.posFloor.findFirst({ where: { id: fid, propertyId } })
    if (!floor) return bad('Floor not found', 404)
    floorId = fid
    floorLabel = `floor "${floor.name}"`
  }

  const tables = await db.posTable.findMany({
    where: { id: { in: ids }, propertyId },
    select: { id: true },
  })
  if (tables.length !== new Set(ids).size) return bad('One or more tables were not found', 404)

  await db.posTable.updateMany({
    where: { id: { in: ids }, propertyId },
    data: { floorId },
  })

  await logActivity(
    propertyId,
    'tables_assigned_floor',
    `Moved ${ids.length} table${ids.length === 1 ? '' : 's'} to ${floorLabel}`,
    postedBy,
  )
  void broadcast('pos:changed', { propertyId, action: 'tables_assigned_floor' })
  afterMutation('pos')

  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
