import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/lost-found/[id]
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
    const item = await db.lostFound.findUnique({ where: { id } })
    if (!item || item.propertyId !== propertyId) {
      return cachedError('Lost & found item not found', 404)
    }
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    console.error('LostFound GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch lost & found item', 500, msg.substring(0, 300))
  }
}

// PATCH /api/lost-found/[id]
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

    const existing = await db.lostFound.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Lost & found item not found', 404)
    }

    const data: Record<string, unknown> = {}
    const allowedFields = ['roomId', 'itemName', 'category', 'description', 'storageLocation', 'foundBy', 'claimedBy', 'status', 'identityVerified', 'claimAttachment']
    for (const field of allowedFields) {
      if (body[field] !== undefined) data[field] = body[field]
    }
    if (body.foundDate !== undefined) data.foundDate = new Date(body.foundDate)
    if (body.claimDate !== undefined) data.claimDate = body.claimDate ? new Date(body.claimDate) : null

    const item = await db.lostFound.update({ where: { id }, data })
    broadcastEvent('lostFound:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('LostFound PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update lost & found item', 500, msg.substring(0, 300))
  }
}

// DELETE /api/lost-found/[id]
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
    const existing = await db.lostFound.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Lost & found item not found', 404)
    }
    await db.lostFound.delete({ where: { id } })
    broadcastEvent('lostFound:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('LostFound DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete lost & found item', 500, msg.substring(0, 300))
  }
}
