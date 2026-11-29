import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postEventsRevenue, postEventDeposit } from '@/lib/accounting/auto-post'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { normalizePhone, isValidPhone, isValidEmail } from '@/lib/validation'
import { withModuleResilience } from '@/lib/resilience/guard'
import { safeActivityLogCreate } from '@/lib/security/activity-log'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const event = await healAndRetry(() => db.event.findUnique({ where: { id } }), ['Event'])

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

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify event belongs to property
    const existingEvent = await healAndRetry(() => db.event.findUnique({ where: { id } }), ['Event'])
    if (!existingEvent || existingEvent.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }

    const data: Record<string, unknown> = {}
    if (body.name) data.name = body.name
    if (body.organizerName) data.organizerName = body.organizerName
    if (body.organizerPhone !== undefined) data.organizerPhone = body.organizerPhone ? normalizePhone(String(body.organizerPhone)) : body.organizerPhone
    if (body.organizerEmail !== undefined) data.organizerEmail = body.organizerEmail
    if (body.organizerGuestId !== undefined) data.organizerGuestId = body.organizerGuestId || null
    if (body.takenByName !== undefined) data.takenByName = body.takenByName || null
    if (body.takenByPhone !== undefined) data.takenByPhone = body.takenByPhone ? normalizePhone(String(body.takenByPhone)) : null
    if (body.eventType) data.eventType = body.eventType
    if (body.venue !== undefined) data.venue = body.venue
    if (body.startDate) data.startDate = new Date(body.startDate)
    if (body.endDate) data.endDate = new Date(body.endDate)
    if (body.expectedPax !== undefined) data.expectedPax = body.expectedPax
    if (body.actualPax !== undefined) data.actualPax = body.actualPax ?? null
    if (body.status) data.status = body.status
    if (body.totalRevenue !== undefined) data.totalRevenue = body.totalRevenue
    if (body.depositAmount !== undefined) data.depositAmount = body.depositAmount
    if (body.depositPaid !== undefined) data.depositPaid = body.depositPaid
    if (body.notes !== undefined) data.notes = body.notes
    // ── calendar drag-n-drop audit trail (user request: moving an event
    //    records the operational reason) ──
    if (body.moveReason !== undefined) {
      const reason = String(body.moveReason ?? '').trim()
      if (!reason) return cachedError('A reason is required to move an event', 400)
      data.lastMoveReason = reason
      data.lastMovedAt = new Date()
      data.lastMovedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || 'Unknown'
    }

    // ── field validation on edits (user request: verified phone + email,
    //    mandatory venue / dates on the create form; edits keep the same
    //    format rules so bad data can't sneak in through PATCH) ──
    if (data.organizerPhone && !isValidPhone(String(data.organizerPhone))) {
      return cachedError('Invalid phone number — enter 10 digits, optionally with + country code (e.g. +977 98XXXXXXXX)', 400)
    }
    if (data.organizerEmail && !isValidEmail(String(data.organizerEmail))) {
      return cachedError('Invalid email address', 400)
    }
    if (data.takenByPhone && !isValidPhone(String(data.takenByPhone))) {
      return cachedError('Invalid handler phone — enter 10 digits, optionally with + country code', 400)
    }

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

    // Auto-post journal entry when the event is (freshly) confirmed or
    // completed — the toast in the Banquet page promises "revenue posted",
    // so ANY confirm path posts, not just explicit totalRevenue edits
    // (user request: reliable Events & Banquet ↔ Accounting link). The
    // amount falls back to the event's STORED totalRevenue when the body
    // doesn't carry one; postEventsRevenue is idempotent per event.
    const freshConfirm = (body.status === 'confirmed' || body.status === 'completed')
      && existingEvent.status !== body.status
    const bookableStatus = ['confirmed', 'completed'].includes(body.status ?? event.status)
    const revenueAmount = Number(body.totalRevenue ?? event.totalRevenue ?? 0)
    if (bookableStatus && revenueAmount > 0 && (body.totalRevenue !== undefined || freshConfirm)) {
      const taxAmount = revenueAmount * 0.13 // assume 13% VAT
      const netAmount = revenueAmount - taxAmount
      const postedBy = `${auth.user.firstName} ${auth.user.lastName}`
      postEventsRevenue({
        eventId: id,
        eventName: event.name || 'Event',
        amount: netAmount,
        taxAmount,
        postedBy,
        propertyId,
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

    // ── audit trail (user request: logs with user & date-time) — classify
    //    the PATCH into the operation the user actually performed so the
    //    Banquet Activity Log report reads like a story: moves carry the
    //    reason, deposits carry the amount, status changes carry both
    //    statuses, everything else is a plain field edit ──
    const actingUser = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    if (data.lastMoveReason) {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'event_moved',
        module: 'Events',
        details: `“${event.name}” rescheduled to ${event.startDate.toLocaleDateString('en-GB')} — reason: ${data.lastMoveReason}`,
        propertyId,
      })
    }
    if (Number.isFinite(depositPayment) && depositPayment > 0) {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'deposit_paid',
        module: 'Events',
        details: `Rs ${depositPayment.toLocaleString('en-IN')} deposit received for “${event.name}” (${event.organizerName}) — collected ${event.depositPaid.toLocaleString('en-IN')} of ${event.depositAmount.toLocaleString('en-IN')}`,
        propertyId,
      })
    }
    if (body.status && existingEvent.status !== body.status) {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'event_status_changed',
        module: 'Events',
        details: `“${event.name}” status: ${existingEvent.status} → ${event.status}`,
        propertyId,
      })
    } else if (!data.lastMoveReason && !(Number.isFinite(depositPayment) && depositPayment > 0)) {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'event_updated',
        module: 'Events',
        details: `“${event.name}” details edited${data.venue ? ` · venue ${data.venue}` : ''}${data.expectedPax !== undefined ? ` · ${data.expectedPax} pax` : ''}${data.totalRevenue !== undefined ? ` · Rs ${data.totalRevenue.toLocaleString('en-IN')}` : ''}`,
        propertyId,
      })
    }

    return NextResponse.json(event, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Event PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update event', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await healAndRetry(() => db.event.findUnique({ where: { id } }), ['Event'])
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }
    await db.event.delete({ where: { id } })
    broadcastEvent('event:deleted', { id })

    // ── audit trail (user request: logs with user & date-time) ──
    safeActivityLogCreate({
      userId: auth.user.userId,
      userName: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
      action: 'event_deleted',
      module: 'Events',
      details: `“${existing.name}” (${existing.eventType}${existing.venue ? ` · ${existing.venue}` : ''} · ${existing.expectedPax} pax) deleted — organizer ${existing.organizerName}`,
      propertyId,
    })

    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Event DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete event', 500, msg.substring(0, 300))
  }
}
