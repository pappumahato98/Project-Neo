import { db, withRetry, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { findGuestDuplicate, guestLabel } from '@/lib/dedupe'
import { afterMutation } from '@/lib/cache'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/guests/[id] — Fetch single guest
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await params
    const propertyId = await resolvePropertyId(req)
    const guest = await healAndRetry(() => db.guest.findUnique({
      where: { id },
      include: {
        reservations: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: { room: { select: { number: true, type: { select: { name: true } } } } },
        },
      },
    }), ['Guest'])
    if (!guest || guest.propertyId !== propertyId) {
      return cachedError('Guest not found', 404)
    }
    return cachedJson({ guest }, req, { tier: 'medium' })
  } catch (error) {
    console.error('Fetch guest error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Internal server error', 500, msg.substring(0, 300))
  }
}

// PATCH /api/guests/[id] — Update guest
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await params
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()

    const allowedFields = [
      'firstName', 'lastName', 'email', 'phone', 'nationality',
      'idType', 'idNumber', 'dateOfBirth', 'gender', 'address',
      'city', 'country', 'vipLevel', 'preferences', 'loyaltyPoints',
      'loyaltyTier', 'notes',
      // Guest/Company Profile form fields (user request)
      'title', 'category', 'companyName', 'vatPanNumber', 'telephone', 'website',
    ]

    const data: Record<string, unknown> = {}
    for (const key of allowedFields) {
      if (key in body) {
        data[key] = body[key]
      }
    }

    if (Object.keys(data).length === 0) {
      return cachedError('No valid fields to update', 400)
    }

    // Validate name not empty — single-word names may carry an empty
    // lastName (never duplicated); only firstName is mandatory.
    if (data.firstName !== undefined && (!data.firstName || String(data.firstName).trim() === '')) {
      return cachedError('First name is required', 400)
    }

    // Validate guest exists and belongs to property
    const existing = await db.guest.findUnique({
      where: { id },
      select: {
        propertyId: true, firstName: true, lastName: true,
        phone: true, telephone: true, vatPanNumber: true,
      },
    })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Guest not found', 404)
    }

    // ── Duplicate CRM profile block (user request): the merged update
    //    (existing record + the patched fields) may not collide with
    //    another profile by name + phone / name + VAT-PAN. ──
    const merged = {
      firstName: String(data.firstName ?? existing.firstName),
      lastName: String(data.lastName ?? existing.lastName ?? ''),
      phone: (data.phone ?? existing.phone) as string | null,
      telephone: (data.telephone ?? existing.telephone) as string | null,
      vatPanNumber: (data.vatPanNumber ?? existing.vatPanNumber) as string | null,
    }
    const dupScan = await healAndRetry(() => withRetry(() =>
      db.guest.findMany({
        where: { propertyId },
        select: { id: true, firstName: true, lastName: true, phone: true, telephone: true, vatPanNumber: true },
        take: 5000,
        orderBy: { createdAt: 'desc' },
      })), ['Guest'])
    const clash = findGuestDuplicate(dupScan, merged, id)
    if (clash) {
      const dupVat = clash.vatPanNumber ? ` · VAT/PAN ${clash.vatPanNumber}` : ''
      const clashPhone = clash.phone || clash.telephone
      const dupPhone = clashPhone ? ` · ${clashPhone}` : ''
      return cachedError(
        `A CRM profile for "${guestLabel(clash)}" already exists${dupPhone}${dupVat} — profiles cannot be duplicated by name and phone / VAT-PAN`,
        409,
      )
    }

    const updated = await healAndRetry(() => withRetry(() => db.guest.update({
      where: { id },
      data,
    })), ['Guest'])

    afterMutation('guests')
    return NextResponse.json({ guest: updated, message: 'Guest updated successfully' }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Update guest error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Internal server error', 500, msg.substring(0, 300))
  }
}

// DELETE /api/guests/[id] — Delete guest
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const { id } = await params
    const propertyId = await resolvePropertyId(req)

    // Check if guest has active reservations
    const activeReservations = await db.reservation.count({
      where: {
        propertyId,
        guestId: id,
        status: { in: ['confirmed', 'checked_in', 'tentative'] },
      },
    })

    if (activeReservations > 0) {
      return cachedError(`Cannot delete guest with ${activeReservations} active reservation(s)`, 409)
    }

    // Verify guest belongs to property
    const existing = await db.guest.findUnique({ where: { id }, select: { propertyId: true } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Guest not found', 404)
    }

    await withRetry(() => db.guest.delete({ where: { id } }))
    afterMutation('guests')
    return NextResponse.json({ success: true, message: 'Guest deleted successfully' }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Delete guest error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete guest', 500, msg.substring(0, 300))
  }
}
