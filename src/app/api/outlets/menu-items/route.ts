import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/outlets/menu-items — List menu items for the active property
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
    const category = searchParams.get('category')
    const available = searchParams.get('available')

    const where: Record<string, unknown> = { propertyId }
    if (outletId) where.outletId = outletId
    if (category) where.category = category
    if (available !== null) where.available = available === 'true'

    const items = await db.menuItem.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('MenuItems GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch menu items', 500, msg.substring(0, 300))
  }
}

// POST /api/outlets/menu-items — Create a menu item
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { outletId, name, category, price, taxRate, available, allergens, sortOrder, recipeId } = body

    if (!outletId || !name || !category || price === undefined) {
      return cachedError('outletId, name, category, and price are required', 400)
    }

    const item = await db.menuItem.create({
      data: {
        propertyId,
        outletId,
        name,
        category,
        price,
        taxRate: taxRate ?? 0.13,
        available: available !== undefined ? available : true,
        allergens: allergens || null,
        sortOrder: sortOrder ?? 0,
        recipeId: recipeId || null,
      },
    })

    broadcastEvent('menuItem:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('MenuItems POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create menu item', 500, msg.substring(0, 300))
  }
}
