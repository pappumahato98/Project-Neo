import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import { loadFloorPlan } from '@/lib/floor-plan-loader'

/**
 * Floor management API — CRUD for outlet floors (Floor Plan module).
 *
 * GET    /api/pos/floors?outletId=…|all  → { floors, tables } — floors with
 *        table counts plus every table (outlet/floor names, live open
 *        ticket, healed status). Default (or outletId=all): whole property.
 * POST   /api/pos/floors                 → create { outletId, name, sortOrder? }
 * PATCH  /api/pos/floors?id=…            → rename / reorder / notes
 * DELETE /api/pos/floors?id=…            → detach the floor's tables to the
 *        outlet's unassigned pool, then delete the floor
 *
 * Every mutation logs to PosActivity, broadcasts `pos:changed` and
 * invalidates the pos caches so terminals and the floor designer refresh.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

function parseSortOrder(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) ? Math.round(n) : 0
}

function parseNotes(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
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
    console.warn('[pos/floors] activity log skipped:', err instanceof Error ? err.message : String(err))
  }
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const rawOutlet = searchParams.get('outletId')
    const outletId = !rawOutlet || rawOutlet === 'all' ? undefined : rawOutlet

    const payload = await loadFloorPlan(propertyId, outletId)
    return NextResponse.json(payload, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/floors:GET]', err)
    const failure = apiErrorFrom('Could not load floors', err)
    return bad(failure.message, failure.status)
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    const outletId = String(body?.outletId ?? '')
    const name = String(body?.name ?? '').trim()
    if (!outletId || !name) return bad('outletId and name are required')
    if (name.length > 80) return bad('Floor name is too long (max 80 characters)')

    const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
    if (!outlet) return bad('Outlet not found', 404)

    const floor = await db.posFloor.create({
      data: {
        outletId,
        propertyId,
        name,
        sortOrder: parseSortOrder(body?.sortOrder),
        notes: parseNotes(body?.notes),
      },
    })

    await logActivity(propertyId, 'floor_created', `Floor "${name}" created in ${outlet.name}`, postedBy)
    void broadcast('pos:changed', { propertyId, action: 'floor_created' })
    afterMutation('pos')

    return NextResponse.json(
      {
        floor: {
          id: floor.id,
          outletId: floor.outletId,
          outletName: outlet.name,
          name: floor.name,
          sortOrder: floor.sortOrder,
          notes: floor.notes,
          tableCount: 0,
          createdAt: floor.createdAt.toISOString(),
        },
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/floors:POST]', err)
    return bad('Could not create floor', 500)
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.posFloor.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Floor not found', 404)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const data: Record<string, unknown> = {}
    if (body?.name != null) {
      const name = String(body.name).trim()
      if (!name) return bad('Floor name cannot be empty')
      if (name.length > 80) return bad('Floor name is too long (max 80 characters)')
      data.name = name
    }
    if (body?.sortOrder != null) data.sortOrder = parseSortOrder(body.sortOrder)
    if (body?.notes !== undefined) data.notes = parseNotes(body.notes)
    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const floor = await db.posFloor.update({ where: { id }, data })

    // fresh table count + outlet name for the DTO
    const [tableCount, outlet] = await Promise.all([
      db.posTable.count({ where: { floorId: id, propertyId } }),
      db.outlet.findFirst({ where: { id: floor.outletId, propertyId }, select: { name: true } }),
    ])

    await logActivity(propertyId, 'floor_updated', `Floor "${floor.name}" updated — fields: ${Object.keys(data).join(', ')}`, postedBy)
    void broadcast('pos:changed', { propertyId, action: 'floor_updated' })
    afterMutation('pos')

    return NextResponse.json(
      {
        floor: {
          id: floor.id,
          outletId: floor.outletId,
          outletName: outlet?.name ?? '',
          name: floor.name,
          sortOrder: floor.sortOrder,
          notes: floor.notes,
          tableCount,
          createdAt: floor.createdAt.toISOString(),
        },
      },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/floors:PATCH]', err)
    return bad('Could not update floor', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.posFloor.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Floor not found', 404)

    // Detach the floor's tables first — they fall back to the outlet's
    // unassigned pool so no table is ever orphaned by the delete.
    const detached = await db.posTable.updateMany({
      where: { floorId: id, propertyId },
      data: { floorId: null },
    })
    await db.posFloor.delete({ where: { id } })

    await logActivity(
      propertyId,
      'floor_deleted',
      `Floor "${existing.name}" deleted — ${detached.count} tables moved to unassigned`,
      postedBy || 'system',
    )
    void broadcast('pos:changed', { propertyId, action: 'floor_deleted' })
    afterMutation('pos')

    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/floors:DELETE]', err)
    return bad('Could not delete floor', 500)
  }
}
