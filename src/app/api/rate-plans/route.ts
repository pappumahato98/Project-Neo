import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/rate-plans — List all rate plans for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const active = searchParams.get('active')
    const channel = searchParams.get('channel')
    const roomTypeId = searchParams.get('roomTypeId')

    const where: Record<string, unknown> = { propertyId }
    if (active !== null) where.active = active === 'true'
    if (channel) where.channel = channel
    if (roomTypeId) where.roomTypeId = roomTypeId

    const items = await db.ratePlan.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('RatePlans GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch rate plans', 500, msg.substring(0, 300))
  }
}

// POST /api/rate-plans — Create a new rate plan
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { name, code, description, roomTypeId, baseRate, taxInclusive, active, channel } = body

    if (!name || !code || baseRate === undefined) {
      return cachedError('name, code, and baseRate are required', 400)
    }

    const item = await db.ratePlan.create({
      data: {
        propertyId,
        name,
        code,
        description: description || null,
        roomTypeId: roomTypeId || null,
        baseRate,
        taxInclusive: taxInclusive ?? false,
        active: active !== undefined ? active : true,
        channel: channel || null,
      },
    })

    broadcastEvent('ratePlan:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('RatePlans POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create rate plan', 500, msg.substring(0, 300))
  }
}
