import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

// PATCH /api/room-types/[id] — Update a room type
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await req.json()
    const propertyId = await resolvePropertyId(req)

    // Verify room type belongs to this property
    const existing = await db.roomType.findFirst({ where: { id, propertyId } })
    if (!existing) {
      return NextResponse.json({ error: 'Room type not found' }, { status: 404 })
    }

    const updateData: Record<string, unknown> = {}
    const allowedFields = ['name', 'code', 'baseOccupancy', 'maxOccupancy', 'bedConfig', 'areaSqFt', 'view', 'amenities', 'sortOrder', 'active']
    for (const field of allowedFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }

    const updated = await withRetry(() =>
      db.roomType.update({ where: { id }, data: updateData })
    )
    afterMutation('rooms')
    return NextResponse.json({ roomType: updated }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Update room type error:', error)
    return NextResponse.json({ error: 'Failed to update room type' }, { status: 500 })
  }
}

// DELETE /api/room-types/[id] — Delete a room type
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(req)

    const existing = await db.roomType.findFirst({
      where: { id, propertyId },
      include: { rooms: { select: { id: true }, take: 1 } },
    })
    if (!existing) {
      return NextResponse.json({ error: 'Room type not found' }, { status: 404 })
    }
    if (existing.rooms.length > 0) {
      return NextResponse.json({ error: 'Cannot delete room type with assigned rooms. Reassign rooms first.' }, { status: 400 })
    }

    await withRetry(() => db.roomType.delete({ where: { id } }))
    afterMutation('rooms')
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Delete room type error:', error)
    return NextResponse.json({ error: 'Failed to delete room type' }, { status: 500 })
  }
}
