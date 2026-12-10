import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { normalizePhone, isValidPhone, isValidEmail } from '@/lib/validation'
import { withModuleResilience } from '@/lib/resilience/guard'
import { safeActivityLogCreate } from '@/lib/security/activity-log'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    // Wait for the startup self-heal (Event columns like lastMoveReason may
    // still be syncing on a cold production start — 42703 guard)
    await awaitSchemaSync()
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const eventType = searchParams.get('eventType')

    const where: Prisma.EventWhereInput = { propertyId }

    if (status) where.status = status
    if (eventType) where.eventType = eventType

    const events = await healAndRetry(() => db.event.findMany({
      where,
      orderBy: { startDate: 'asc' },
      take: 50,
    }), ['Event'])

    const total = await db.event.count({ where })

    // ── POS origin link (user request): a restaurant table booking that
    //    EXPANDED its pax into a banquet carries the link back to the Event
    //    (PosReservation.banquetEventId — "PosReservationBanquet" relation).
    //    One extra query picks up every linked table booking for the events
    //    on this page, then each event is enriched with its origin ──
    const linkedReservations = events.length
      ? await db.posReservation.findMany({
          where: { propertyId, banquetEventId: { in: events.map((e) => e.id) } },
          select: { id: true, banquetEventId: true, tableNumber: true, guestName: true, partySize: true, status: true, outletId: true, reservedAt: true },
        })
      : []

    const linkByEventId = new Map<string, (typeof linkedReservations)[number]>()
    for (const r of linkedReservations) {
      if (r.banquetEventId && !linkByEventId.has(r.banquetEventId)) {
        linkByEventId.set(r.banquetEventId, r)
      }
    }

    const enriched = events.map((e) => {
      const link = linkByEventId.get(e.id)
      return {
        ...e,
        linkedPosBooking: link
          ? { reservationId: link.id, tableNumber: link.tableNumber, guestName: link.guestName, partySize: link.partySize, status: link.status, outletId: link.outletId }
          : null,
      }
    })

    const totalRevenue = enriched.reduce((sum, e) => sum + e.totalRevenue, 0)
    const totalDepositsPaid = enriched.reduce((sum, e) => sum + e.depositPaid, 0)
    const totalDepositsPending = enriched.reduce((sum, e) => sum + (e.depositAmount - e.depositPaid), 0)

    return cachedJson({
      events: enriched,
      total,
      summary: { totalRevenue, totalDepositsPaid, totalDepositsPending },
    }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Events API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch events', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    await awaitSchemaSync()
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)

    // ── mandatory-field validation (user request) ──
    const name = String(body.name ?? '').trim()
    const organizerName = String(body.organizerName ?? '').trim()
    const venue = String(body.venue ?? '').trim()
    const phone = normalizePhone(String(body.organizerPhone ?? ''))
    const email = String(body.organizerEmail ?? '').trim()
    const takenByName = String(body.takenByName ?? '').trim()
    const takenByPhone = normalizePhone(String(body.takenByPhone ?? ''))

    if (!name) return cachedError('Event name is required', 400)
    if (!organizerName) return cachedError('Organizer is required — pick a CRM profile or add a new one', 400)
    if (!phone) return cachedError('Phone number is required', 400)
    if (!isValidPhone(phone)) {
      return cachedError('Invalid phone number — enter 10 digits, optionally with + country code (e.g. +977 98XXXXXXXX)', 400)
    }
    if (email && !isValidEmail(email)) {
      return cachedError('Invalid email address', 400)
    }
    if (!venue) return cachedError('Venue is required', 400)
    if (takenByPhone && !isValidPhone(takenByPhone)) {
      return cachedError('Invalid handler phone — enter 10 digits, optionally with + country code', 400)
    }
    if (!body.startDate || !body.endDate) {
      return cachedError('Start and end date & time are required', 400)
    }
    const startDate = new Date(body.startDate)
    const endDate = new Date(body.endDate)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      return cachedError('Invalid start / end date & time', 400)
    }
    if (endDate.getTime() < startDate.getTime()) {
      return cachedError('End date & time cannot be before the start', 400)
    }

    // ── organizer CRM link (user request: "if already data in CRM database
    //    or '+' add new"). When the form carries an explicit guest id we
    //    trust it; otherwise we look the name up and fall back to creating
    //    a CRM profile for the organizer so every event organizer lives in
    //    the Guest database (cross-module linkage). ──
    let organizerGuestId: string | null = body.organizerGuestId ? String(body.organizerGuestId) : null
    if (organizerGuestId) {
      const guest = await healAndRetry(() => db.guest.findFirst({ where: { id: organizerGuestId, propertyId } }), ['Guest'])
      if (!guest) organizerGuestId = null
    }
    if (!organizerGuestId && organizerName) {
      const tokens = organizerName.split(/\s+/).filter(Boolean)
      const firstName = tokens[0] ?? organizerName
      const lastName = tokens.slice(1).join(' ') || firstName
      const existing = await healAndRetry(() => db.guest.findFirst({
        where: {
          propertyId,
          firstName: { equals: firstName },
          lastName: { equals: lastName },
        },
      }), ['Guest'])
      organizerGuestId = existing?.id ?? (await db.guest.create({
        data: {
          propertyId,
          firstName,
          lastName,
          phone: phone || null,
          email: email || null,
          notes: 'Created as event organizer (Events & Banquet)',
        },
      })).id
      if (!existing) afterMutation('guests')
    }

    const event = await healAndRetry(() => db.event.create({
      data: {
        propertyId,
        name,
        organizerName,
        organizerPhone: phone || null,
        organizerEmail: email || null,
        organizerGuestId,
        takenByName: takenByName || null,
        takenByPhone: takenByPhone || null,
        eventType: body.eventType || 'corporate',
        venue: venue || null,
        startDate,
        endDate,
        expectedPax: body.expectedPax || 0,
        actualPax: body.actualPax ?? null,
        status: body.status || 'tentative',
        totalRevenue: body.totalRevenue || 0,
        depositAmount: body.depositAmount || 0,
        depositPaid: body.depositPaid || 0,
        notes: body.notes || null,
      },
    }), ['Event'])

    broadcastEvent('event:created', event)

    // ── audit trail (user request: logs with user & date-time) — every
    //    banquet event creation records WHO booked WHAT and WHEN; the
    //    Banquet Activity Log report surfaces these entries ──
    safeActivityLogCreate({
      userId: auth.user.userId,
      userName: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
      action: 'event_created',
      module: 'Events',
      details: `“${event.name}” — ${event.eventType}${event.venue ? ` · ${event.venue}` : ''} · ${event.expectedPax} pax · Rs ${event.totalRevenue.toLocaleString('en-IN')} · organizer ${event.organizerName}`,
      propertyId,
    })

    return NextResponse.json(event, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Events POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create event', 500, msg.substring(0, 300))
  }
}
