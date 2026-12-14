import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiErrorFrom } from '@/lib/api-error-detail'
import { withModuleResilience } from '@/lib/resilience/guard'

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

function round2(n: number): number {
  return Math.round(n * 100) / 100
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
    const outletId = searchParams.get('outletId')

    const rows = await db.menuItem.findMany({
      where: { propertyId, ...(outletId ? { outletId } : {}) },
      orderBy: [{ outletId: 'asc' }, { category: 'asc' }, { name: 'asc' }],
      include: {
        recipe: {
          select: {
            id: true,
            name: true,
            servings: true,
            isActive: true,
            ingredients: { select: { quantity: true, inventoryItem: { select: { unitCost: true } } } },
          },
        },
      },
    })
    // Flatten the recipe link into menu-friendly fields (name, per-serving
    // cost) so the POS settings UI can show cost + margin without extra calls.
    const items = rows.map((item) => ({
      ...item,
      recipeId: item.recipeId,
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
    }))
    return NextResponse.json({ items }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:GET]', err)
    const failure = apiErrorFrom('Could not load menu', err)
    return bad(failure.message, failure.status)
  }
}

/**
 * Tolerant price parsing — cashiers type prices like "1,200", "450.", " 800 "
 * or paste them from spreadsheets. Strip the noise, then validate, so a
 * comma never turns into "a valid price is required".
 */
function parsePrice(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (typeof raw !== 'string') return Number.NaN
  const cleaned = raw.replace(/[,\s_]/g, '').replace(/^Rs\.?/i, '').trim()
  return cleaned === '' ? Number.NaN : Number(cleaned)
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()

    const outletId = String(body?.outletId ?? '')
    const name = String(body?.name ?? '').trim()
    const price = parsePrice(body?.price)
    if (!outletId || !name) {
      return bad('outletId and name are required')
    }
    if (!Number.isFinite(price) || price < 0) {
      return bad('A valid price is required — e.g. 450 or 1,200')
    }
    const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId } })
    if (!outlet) return bad('Outlet not found', 404)

    // Optional recipe link — '' or null means "no recipe"
    const recipeId = typeof body?.recipeId === 'string' && body.recipeId.trim() !== '' ? body.recipeId.trim() : null
    if (recipeId) {
      const recipe = await db.recipe.findFirst({ where: { id: recipeId, propertyId } })
      if (!recipe) return bad('Recipe not found', 404)
    }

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
        ...(recipeId ? { recipeId } : {}),
      },
    })
    return NextResponse.json({ item }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:POST]', err)
    return bad('Could not create menu item', 500)
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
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
    if (body?.price != null) {
      const price = parsePrice(body.price)
      if (!Number.isFinite(price) || price < 0) return bad('A valid price is required — e.g. 450 or 1,200')
      data.price = price
    }
    if (body?.taxRate != null) {
      const rate = parsePrice(body.taxRate)
      if (!Number.isFinite(rate) || rate < 0) return bad('A valid tax rate is required')
      data.taxRate = rate
    }
    if (body?.available != null) data.available = Boolean(body.available)
    // Recipe link: '' or null unlinks; a real id must belong to this property.
    if (body?.recipeId !== undefined) {
      const recipeId =
        typeof body.recipeId === 'string' && body.recipeId.trim() !== '' ? body.recipeId.trim() : null
      if (recipeId) {
        const recipe = await db.recipe.findFirst({ where: { id: recipeId, propertyId } })
        if (!recipe) return bad('Recipe not found', 404)
      }
      data.recipeId = recipeId
    }
    if (Object.keys(data).length === 0) return bad('Nothing to update')

    const item = await db.menuItem.update({ where: { id }, data })
    return NextResponse.json({ item }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu:PATCH]', err)
    return bad('Could not update menu item', 500)
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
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
