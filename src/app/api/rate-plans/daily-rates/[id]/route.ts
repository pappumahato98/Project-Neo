import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/rate-plans/daily-rates/[id]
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
    const item = await db.dailyRate.findUnique({ where: { id } })
    if (!item || item.propertyId !== propertyId) {
      return cachedError('Daily rate not found', 404)
    }
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    console.error('DailyRate GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch daily rate', 500, msg.substring(0, 300))
  }
}

// PATCH /api/rate-plans/daily-rates/[id]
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

    const existing = await db.dailyRate.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Daily rate not found', 404)
    }

    const data: Record<string, unknown> = {}
    const allowedFields = ['ratePlanId', 'rate', 'available']
    for (const field of allowedFields) {
      if (body[field] !== undefined) data[field] = body[field]
    }
    if (body.date !== undefined) data.date = new Date(body.date)

    const item = await db.dailyRate.update({ where: { id }, data })
    broadcastEvent('dailyRate:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('DailyRate PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update daily rate', 500, msg.substring(0, 300))
  }
}

// DELETE /api/rate-plans/daily-rates/[id]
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
    const existing = await db.dailyRate.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Daily rate not found', 404)
    }
    await db.dailyRate.delete({ where: { id } })
    broadcastEvent('dailyRate:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('DailyRate DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete daily rate', 500, msg.substring(0, 300))
  }
}
