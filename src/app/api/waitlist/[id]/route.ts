import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { guestName, contactPhone, contactEmail, roomPreference, roomTypeId, checkInDate, checkOutDate, adults, children, priority, status, notes } = body

    // Verify entry belongs to property
    const existing = await db.waitlistEntry.findUnique({ where: { id }, select: { propertyId: true } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Waitlist entry not found', 404)
    }

    const data: Record<string, unknown> = {}
    if (guestName !== undefined) data.guestName = guestName
    if (contactPhone !== undefined) data.contactPhone = contactPhone || null
    if (contactEmail !== undefined) data.contactEmail = contactEmail || null
    if (roomPreference !== undefined) data.roomPreference = roomPreference || null
    if (roomTypeId !== undefined) data.roomTypeId = roomTypeId || null
    if (checkInDate !== undefined) data.checkInDate = checkInDate
    if (checkOutDate !== undefined) data.checkOutDate = checkOutDate
    if (adults !== undefined) data.adults = adults
    if (children !== undefined) data.children = children
    if (priority !== undefined) data.priority = priority
    if (status !== undefined) data.status = status
    if (notes !== undefined) data.notes = notes || null

    const entry = await db.waitlistEntry.update({
      where: { id },
      data,
    })

    return NextResponse.json({ entry }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Waitlist PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update waitlist entry', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    // Verify entry belongs to property
    const existing = await db.waitlistEntry.findUnique({ where: { id }, select: { propertyId: true } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Waitlist entry not found', 404)
    }

    await db.waitlistEntry.delete({ where: { id } })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Waitlist DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete waitlist entry', 500, msg.substring(0, 300))
  }
}