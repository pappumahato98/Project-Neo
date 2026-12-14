import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  isServiceType,
  logMenuActivity,
  parsePrice,
  postedByFromAuth,
  priceOverrideToDTO,
} from '@/lib/pos-menu-mappers'

/**
 * Menu Manager — outlet-wise / service-type-wise price overrides.
 *
 * GET    /api/pos/menu/pricing[?outletId=…] → { overrides: PriceOverrideDTO[] }
 * POST   { menuItemId, outletId?, serviceType?, price } — at least ONE of
 *        outletId / serviceType is required (else edit the item's base price)
 * PATCH  ?id= { price?, isActive? } → { override }
 * DELETE ?id= → { ok: true }
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const outletId = searchParams.get('outletId')

    if (outletId) {
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
    }

    // ItemPriceOverride.outletId is a bare column (no Prisma relation) —
    // resolve outlet names from the property's outlets in one lookup.
    const [rows, outlets] = await Promise.all([
      db.itemPriceOverride.findMany({
        where: { propertyId, ...(outletId ? { outletId } : {}) },
        orderBy: [{ menuItem: { name: 'asc' } }, { serviceType: 'asc' }],
        include: { menuItem: { select: { name: true } } },
      }),
      db.outlet.findMany({ where: { propertyId }, select: { id: true, name: true } }),
    ])
    const outletNames: Record<string, string> = {}
    for (const o of outlets) outletNames[o.id] = o.name

    const overrides = rows.map((row) =>
      priceOverrideToDTO(
        row,
        row.menuItem.name,
        row.outletId ? outletNames[row.outletId] ?? null : null,
      ),
    )
    return NextResponse.json({ overrides }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/pricing:GET]', err)
    return bad('Could not load price overrides', 500)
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

    const menuItemId = String(body?.menuItemId ?? '')
    if (!menuItemId) return bad('menuItemId is required')
    const menuItem = await db.menuItem.findFirst({ where: { id: menuItemId, propertyId } })
    if (!menuItem) return bad('Menu item not found', 404)

    let outletId: string | null = null
    let outletName: string | null = null
    if (typeof body?.outletId === 'string' && body.outletId.trim() !== '') {
      const outlet = await db.outlet.findFirst({ where: { id: body.outletId, propertyId } })
      if (!outlet) return bad('Outlet not found', 404)
      outletId = outlet.id
      outletName = outlet.name
    }

    let serviceType: string | null = null
    if (typeof body?.serviceType === 'string' && body.serviceType.trim() !== '') {
      if (!isServiceType(body.serviceType)) {
        return bad('serviceType must be one of: dine_in, take_away, delivery, room_service, banquet')
      }
      serviceType = body.serviceType
    }

    if (!outletId && !serviceType) {
      return bad('Pick at least one of outlet or service type — otherwise edit the item\'s base price')
    }

    const price = parsePrice(body?.price)
    if (!Number.isFinite(price) || price < 0) {
      return bad('A valid price is required — e.g. 450 or 1,200')
    }

    // Duplicate guard — an ACTIVE override for the exact same scope conflicts.
    const clash = await db.itemPriceOverride.findFirst({
      where: { menuItemId, outletId, serviceType, isActive: true },
      select: { id: true },
    })
    if (clash) {
      return bad('An active price override already exists for this item, outlet and service type', 409)
    }

    const override = await db.itemPriceOverride.create({
      data: {
        propertyId,
        menuItemId,
        outletId,
        serviceType,
        price: Math.round(price * 100) / 100,
      },
      include: { menuItem: { select: { name: true } } },
    })

    const postedBy = postedByFromAuth(auth.user)
    const scope = [
      outletName,
      override.serviceType ? override.serviceType.replace('_', ' ') : null,
    ]
      .filter(Boolean)
      .join(' · ')
    await logMenuActivity(
      propertyId,
      'price_override_added',
      `Price override Rs ${override.price} for "${override.menuItem.name}"${scope ? ` (${scope})` : ''}`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      { override: priceOverrideToDTO(override, override.menuItem.name, outletName) },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menu/pricing:POST]', err)
    return bad('Could not create price override', 500)
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.itemPriceOverride.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Price override not found', 404)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const data: Record<string, unknown> = {}
    if (body?.price != null) {
      const price = parsePrice(body.price)
      if (!Number.isFinite(price) || price < 0) {
        return bad('A valid price is required — e.g. 450 or 1,200')
      }
      data.price = Math.round(price * 100) / 100
    }
    if (body?.isActive != null) data.isActive = Boolean(body.isActive)
    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const override = await db.itemPriceOverride.update({
      where: { id },
      data,
      include: { menuItem: { select: { name: true } } },
    })
    let outletName: string | null = null
    if (override.outletId) {
      const outlet = await db.outlet.findFirst({
        where: { id: override.outletId, propertyId },
        select: { name: true },
      })
      outletName = outlet?.name ?? null
    }

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'price_override_updated',
      `Price override for "${override.menuItem.name}" updated (${Object.keys(data).join(', ')})`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json(
      { override: priceOverrideToDTO(override, override.menuItem.name, outletName) },
      { headers: NO_STORE },
    )
  } catch (err) {
    console.error('[pos/menu/pricing:PATCH]', err)
    return bad('Could not update price override', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.itemPriceOverride.findFirst({
      where: { id, propertyId },
      include: { menuItem: { select: { name: true } } },
    })
    if (!existing) return bad('Price override not found', 404)

    await db.itemPriceOverride.delete({ where: { id } })

    const postedBy = postedByFromAuth(auth.user)
    await logMenuActivity(
      propertyId,
      'price_override_deleted',
      `Price override for "${existing.menuItem.name}" removed`,
      postedBy,
    )
    void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
    afterMutation('pos')

    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/pricing:DELETE]', err)
    return bad('Could not delete price override', 500)
  }
}
