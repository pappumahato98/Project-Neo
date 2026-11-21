import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single competitor rate ────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const rate = await db.competitorRate.findUnique({ where: { id } })
    if (!rate) return cachedError('Competitor rate not found', 404)
    return cachedJson(rate, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitor [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch competitor rate', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update competitor rate ────────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify record exists and belongs to property
    const existing = await db.competitorRate.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Competitor rate not found', 404)
    }

    // Build update data from allowed fields
    const updateData: Record<string, unknown> = {}
    const allowedFields = ['competitorName', 'roomType', 'date', 'currency', 'source'] as const
    for (const field of allowedFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }
    if (body.rate !== undefined) updateData.rate = parseFloat(body.rate)
    if (body.occupancyPct !== undefined) {
      updateData.occupancyPct = body.occupancyPct !== null ? parseFloat(body.occupancyPct) : null
    }

    const record = await db.competitorRate.update({
      where: { id },
      data: updateData,
    })

    afterMutation('revenue')
    broadcastEvent('competitor-rate:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitor [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update competitor rate', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete competitor rate ───────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const existing = await db.competitorRate.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Competitor rate not found', 404)
    }

    await db.competitorRate.delete({ where: { id } })

    afterMutation('revenue')
    broadcastEvent('competitor-rate:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitor [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete competitor rate', 500, msg.substring(0, 300))
  }
}
