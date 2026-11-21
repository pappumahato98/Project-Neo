import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/outlets — List all outlets for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type')
    const active = searchParams.get('active')

    const where: Record<string, unknown> = { propertyId }
    if (type) where.type = type
    if (active !== null) where.active = active === 'true'

    const items = await db.outlet.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Outlets GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch outlets', 500, msg.substring(0, 300))
  }
}

// POST /api/outlets — Create a new outlet
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { name, code, type, description, location, active } = body

    if (!name || !code || !type) {
      return cachedError('name, code, and type are required', 400)
    }

    const item = await db.outlet.create({
      data: {
        propertyId,
        name,
        code,
        type,
        description: description || null,
        location: location || null,
        active: active !== undefined ? active : true,
      },
    })

    broadcastEvent('outlet:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Outlets POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create outlet', 500, msg.substring(0, 300))
  }
}
