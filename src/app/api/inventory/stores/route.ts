import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

/*
 * Stores — physical stores / godowns managed from Inventory Settings.
 * The purchase entry form ("Vendor Details" → Store) picks from this list
 * (legacy free-text item locations are still offered alongside).
 */

interface StoreShape {
  id: string
  name: string
  code: string | null
  location: string | null
  manager: string | null
  phone: string | null
  active: boolean
  isDefault: boolean
  createdAt: Date
  updatedAt: Date
}

function shapeStore(s: StoreShape, itemCount = 0, billCount = 0) {
  return {
    id: s.id,
    name: s.name,
    code: s.code,
    location: s.location,
    manager: s.manager,
    phone: s.phone,
    active: s.active,
    isDefault: s.isDefault,
    itemCount,
    billCount,
    createdAt: s.createdAt.toISOString(),
  }
}

// ─── GET: Stores list (optional ?active=true) ───────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const active = searchParams.get('active')

    const data = await getOrSet(
      propertyCacheKey(`inventory:stores:${active || ''}`, propertyId),
      async () => {
        const stores = await db.store.findMany({
          where: {
            propertyId,
            ...(active !== null && active !== '' ? { active: active === 'true' } : {}),
          },
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
          take: 200,
        })

        // usage counts — how many inventory items / purchase bills name this store
        const items = await db.inventoryItem.findMany({
          where: { propertyId },
          select: { location: true },
        })
        const bills = await db.purchaseBill.findMany({
          where: { propertyId },
          select: { store: true },
        })
        const itemByLoc = new Map<string, number>()
        for (const i of items) {
          const loc = (i.location ?? '').trim()
          if (loc) itemByLoc.set(loc, (itemByLoc.get(loc) ?? 0) + 1)
        }
        const billByStore = new Map<string, number>()
        for (const b of bills) {
          const s = (b.store ?? '').trim()
          if (s) billByStore.set(s, (billByStore.get(s) ?? 0) + 1)
        }

        return {
          stores: stores.map((s) => shapeStore(s, itemByLoc.get(s.name) ?? 0, billByStore.get(s.name) ?? 0)),
        }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stores API GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch stores', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create store ─────────────────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { name, code, location, manager, phone, isDefault, active } = body as {
      name?: string; code?: string; location?: string; manager?: string
      phone?: string; isDefault?: boolean; active?: boolean
    }
    const propertyId = await resolvePropertyId(request)

    const cleanName = (name ?? '').trim()
    if (!cleanName) return cachedError('Store name is required', 400)

    const dupe = await db.store.findFirst({ where: { name: cleanName, propertyId } })
    if (dupe) return cachedError('A store with this name already exists', 400)

    // only one default store per property
    if (isDefault) {
      await db.store.updateMany({ where: { propertyId, isDefault: true }, data: { isDefault: false } })
    }

    const record = await db.store.create({
      data: {
        name: cleanName,
        code: (code ?? '').trim() || null,
        location: (location ?? '').trim() || null,
        manager: (manager ?? '').trim() || null,
        phone: (phone ?? '').trim() || null,
        active: active !== undefined ? !!active : true,
        isDefault: !!isDefault,
        propertyId,
      },
    })

    afterMutation('inventory')
    broadcastEvent('store:created', { id: record.id, name: record.name })
    return NextResponse.json(shapeStore(record), { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stores API POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create store', 500, msg.substring(0, 300))
  }
}

// ─── PATCH: Update store ────────────────────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { id, name, code, location, manager, phone, isDefault, active } = body as {
      id?: string; name?: string; code?: string; location?: string
      manager?: string; phone?: string; isDefault?: boolean; active?: boolean
    }
    const propertyId = await resolvePropertyId(request)

    if (!id) return cachedError('ID is required', 400)
    const existing = await db.store.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Store not found', 404)

    if (name !== undefined) {
      const cleanName = name.trim()
      if (!cleanName) return cachedError('Store name cannot be empty', 400)
      const dupe = await db.store.findFirst({ where: { name: cleanName, propertyId, id: { not: id } } })
      if (dupe) return cachedError('A store with this name already exists', 400)
    }

    // moving the default flag: clear it from the others first
    if (isDefault === true) {
      await db.store.updateMany({ where: { propertyId, isDefault: true }, data: { isDefault: false } })
    }

    const record = await db.store.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: name.trim() } : {}),
        ...(code !== undefined ? { code: code.trim() || null } : {}),
        ...(location !== undefined ? { location: location.trim() || null } : {}),
        ...(manager !== undefined ? { manager: manager.trim() || null } : {}),
        ...(phone !== undefined ? { phone: phone.trim() || null } : {}),
        ...(isDefault !== undefined ? { isDefault: !!isDefault } : {}),
        ...(active !== undefined ? { active: !!active } : {}),
      },
    })

    afterMutation('inventory')
    broadcastEvent('store:updated', { id: record.id, name: record.name })
    return NextResponse.json(shapeStore(record), { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stores API PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update store', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Delete store (blocked when purchase bills reference it) ─
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('ID is required', 400)

    const existing = await db.store.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Store not found', 404)

    const billCount = await db.purchaseBill.count({ where: { propertyId, store: existing.name } })
    if (billCount > 0) {
      return cachedError(
        `${billCount} purchase bill(s) were received in "${existing.name}" — deactivate the store instead of deleting it`,
        409,
      )
    }

    await db.store.delete({ where: { id } })
    afterMutation('inventory')
    broadcastEvent('store:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stores API DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete store', 500, msg.substring(0, 300))
  }
}
