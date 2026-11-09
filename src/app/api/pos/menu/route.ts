import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withErrorDetail } from '@/lib/api-error-detail'

/**
 * Menu manager API — CRUD for outlet menu items.
 *
 * GET    /api/pos/menu?outletId=…   → items (all outlets if omitted)
 * POST   /api/pos/menu              → create { outletId, name, category, price, taxRate, available }
 * PATCH  /api/pos/menu?id=…         → partial update
 * DELETE /api/pos/menu?id=…
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const outletId = searchParams.get('outletId')

    const items = await db.menuItem.findMany({
      where: { propertyId, ...(outletId ? { outletId } : {}) },
      orderBy: [{ outletId: 'asc' }, { category: 'asc' }, { name: 'asc' }],
    })
    return NextResponse.json({ items }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:GET]', err)
    return bad(withErrorDetail('Could not load menu', err), 500)
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    const outletId = String(body?.outletId ?? '')
    const name = String(body?.name ?? '').trim()
    const price = Number(body?.price)
    if (!outletId || !name || !Number.isFinite(price) || price < 0) {
      return bad('outletId, name and a valid price are required')
    }
    const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
    if (!outlet) return bad('Outlet not found', 404)

    const item = await db.menuItem.create({
      data: {
        outletId,
        propertyId,
        name,
        category: String(body?.category ?? 'General').trim() || 'General',
        price: Math.round(price * 100) / 100,
        taxRate: Number.isFinite(Number(body?.taxRate)) ? Number(body.taxRate) : 0.13,
        available: body?.available !== false,
        sortOrder: Number(body?.sortOrder ?? 0) || 0,
      },
    })
    return NextResponse.json({ item }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:POST]', err)
    return bad('Could not create menu item', 500)
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuItem.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Menu item not found', 404)

    const body = await request.json()
    const data: Record<string, unknown> = {}
    if (body?.name != null) data.name = String(body.name).trim()
    if (body?.category != null) data.category = String(body.category)
    if (body?.price != null && Number.isFinite(Number(body.price))) data.price = Number(body.price)
    if (body?.taxRate != null && Number.isFinite(Number(body.taxRate))) data.taxRate = Number(body.taxRate)
    if (body?.available != null) data.available = Boolean(body.available)
    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const item = await db.menuItem.update({ where: { id }, data })
    return NextResponse.json({ item }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:PATCH]', err)
    return bad('Could not update menu item', 500)
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return bad('id query parameter is required')

    const existing = await db.menuItem.findFirst({ where: { id, propertyId } })
    if (!existing) return bad('Menu item not found', 404)

    // Detach from past orders by keeping history safe: block delete if referenced
    const usedCount = await db.orderItem.count({ where: { menuItemId: id, propertyId } })
    if (usedCount > 0) {
      // Keep history — just make it unavailable instead of hard delete
      await db.menuItem.update({ where: { id }, data: { available: false } })
      return NextResponse.json(
        { ok: true, softDeleted: true, message: 'Item has order history — marked unavailable instead' },
        { headers: NO_STORE },
      )
    }

    await db.menuItem.delete({ where: { id } })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:DELETE]', err)
    return bad('Could not delete menu item', 500)
  }
}
