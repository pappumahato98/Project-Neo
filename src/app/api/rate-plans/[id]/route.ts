import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/rate-plans/[id]
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const item = await db.ratePlan.findUnique({ where: { id } })
    if (!item || item.propertyId !== propertyId) {
      return cachedError('Rate plan not found', 404)
    }
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    console.error('RatePlan GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch rate plan', 500, msg.substring(0, 300))
  }
}

// PATCH /api/rate-plans/[id]
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    const existing = await db.ratePlan.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Rate plan not found', 404)
    }

    const data: Record<string, unknown> = {}
    const allowedFields = ['name', 'code', 'description', 'roomTypeId', 'baseRate', 'taxInclusive', 'active', 'channel']
    for (const field of allowedFields) {
      if (body[field] !== undefined) data[field] = body[field]
    }

    const item = await db.ratePlan.update({ where: { id }, data })
    broadcastEvent('ratePlan:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('RatePlan PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update rate plan', 500, msg.substring(0, 300))
  }
}

// DELETE /api/rate-plans/[id]
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.ratePlan.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Rate plan not found', 404)
    }
    await db.ratePlan.delete({ where: { id } })
    broadcastEvent('ratePlan:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('RatePlan DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete rate plan', 500, msg.substring(0, 300))
  }
}
