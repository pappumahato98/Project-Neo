import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postEventsRevenue, postEventDeposit } from '@/lib/accounting/auto-post'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const event = await db.event.findUnique({ where: { id } })

    if (!event) {
      return cachedError('Event not found', 404)
    }
    if (event.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }

    return cachedJson(event, request, { tier: 'medium' })
  } catch (error) {
    console.error('Event GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch event', 500, msg.substring(0, 300))
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify event belongs to property
    const existingEvent = await db.event.findUnique({ where: { id } })
    if (!existingEvent || existingEvent.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }

    const data: Record<string, unknown> = {}
    if (body.name) data.name = body.name
    if (body.organizerName) data.organizerName = body.organizerName
    if (body.organizerPhone !== undefined) data.organizerPhone = body.organizerPhone
    if (body.organizerEmail !== undefined) data.organizerEmail = body.organizerEmail
    if (body.eventType) data.eventType = body.eventType
    if (body.venue !== undefined) data.venue = body.venue
    if (body.startDate) data.startDate = new Date(body.startDate)
    if (body.endDate) data.endDate = new Date(body.endDate)
    if (body.expectedPax !== undefined) data.expectedPax = body.expectedPax
    if (body.status) data.status = body.status
    if (body.totalRevenue !== undefined) data.totalRevenue = body.totalRevenue
    if (body.depositAmount !== undefined) data.depositAmount = body.depositAmount
    if (body.depositPaid !== undefined) data.depositPaid = body.depositPaid
    if (body.notes !== undefined) data.notes = body.notes

    // ── deposit receipt (user request: Events & Banquet ↔ Accounting) ──
    // `depositPayment` ADDS to depositPaid (a receipt, not a setter) and
    // journals DR Cash / CR Accounts Receivable — settling part of the
    // event receivable booked at confirmation.
    const depositPayment = Number(body.depositPayment)
    if (Number.isFinite(depositPayment) && depositPayment > 0) {
      data.depositPaid = Math.max(0, existingEvent.depositPaid + depositPayment)
    }

    const event = await db.event.update({
      where: { id },
      data,
    })

    if (Number.isFinite(depositPayment) && depositPayment > 0) {
      const postedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || 'Front Office'
      postEventDeposit({
        eventId: id,
        eventName: event.name || 'Event',
        amount: depositPayment,
        postedBy,
      }).catch(() => {})
    }

    // Auto-post journal entry when event revenue is set and status is completed
    if (body.totalRevenue !== undefined && body.totalRevenue > 0 && (body.status === 'completed' || body.status === 'confirmed')) {
      const taxAmount = body.totalRevenue * 0.13 // assume 13% VAT
      const netAmount = body.totalRevenue - taxAmount
      const postedBy = `${auth.user.firstName} ${auth.user.lastName}`
      postEventsRevenue({
        eventId: id,
        eventName: event.name || 'Event',
        amount: netAmount,
        taxAmount,
        postedBy,
      }).catch(() => {})
    }

    // ── confirmation raises the banquet setup task for Housekeeping /
    //    Room Management (user request: cross-module linkage). Idempotent:
    //    one open setup task per event. ──
    if (body.status === 'confirmed' && existingEvent.status !== 'confirmed') {
      const openSetup = await db.hkWorkFlow.findFirst({
        where: { propertyId, title: `Banquet setup — ${event.name}`, status: { not: 'completed' } },
      })
      if (!openSetup) {
        await db.hkWorkFlow.create({
          data: {
            propertyId,
            title: `Banquet setup — ${event.name}`,
            description: `Venue preparation for “${event.name}” (${event.expectedPax} pax)${event.venue ? ` at ${event.venue}` : ''}. Raised automatically on event confirmation — visible on the Housekeeping Work Flow board.`,
            priority: 'high',
            category: 'service',
            area: event.venue ?? 'Banquet venue',
            status: 'open',
            dueDate: event.startDate,
          },
        })
      }
    }

    broadcastEvent('event:updated', event)
    return NextResponse.json(event, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Event PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update event', 500, msg.substring(0, 300))
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.event.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }
    await db.event.delete({ where: { id } })
    broadcastEvent('event:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Event DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete event', 500, msg.substring(0, 300))
  }
}
