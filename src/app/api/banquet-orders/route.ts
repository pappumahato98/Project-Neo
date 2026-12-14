import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { postEventsRevenue } from '@/lib/accounting/auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'
import { safeActivityLogCreate } from '@/lib/security/activity-log'
import { normBillNo } from '@/lib/pos-shared'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    // Banquet orders are stored as JSON in Event notes
    // First try to load from DB Events with banquet order data
    const events = await db.event.findMany({
      where: { propertyId },
      orderBy: { startDate: 'asc' },
      take: 50,
    })

    // Linked POS banquet tickets (raised via "Send to POS") — one query,
    // grouped by event so every BEO can show its live kitchen/settlement
    // status without extra round-trips (user request: POS linkage).
    const posTickets = await db.posOrder.findMany({
      where: { propertyId, eventId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, eventId: true, status: true, orderType: true,
        totalAmount: true, taxAmount: true, paymentStatus: true,
        billNo: true, kotSeq: true, createdAt: true,
      },
    })
    const ticketsByEvent = new Map<string, typeof posTickets>()
    for (const t of posTickets) {
      if (!t.eventId) continue
      const list = ticketsByEvent.get(t.eventId) ?? []
      list.push(t)
      ticketsByEvent.set(t.eventId, list)
    }

    // Build banquet orders from events — parse order data from event.notes JSON
    const banquetOrders = events.map((event) => {
      // Parse banquet order data from event notes (stored by POST/PATCH handlers)
      let orderData: { items?: Array<{ id?: string; service: string; description: string; quantity: number; unitPrice: number; total: number }>; status?: string; orderDate?: string; totalAmount?: number } = {}
      if (event.notes) {
        try {
          orderData = JSON.parse(event.notes)
        } catch {
          // notes is not JSON — ignore
        }
      }

      const items = orderData.items || []
      const totalAmount = orderData.totalAmount ?? event.totalRevenue ?? 0

      return {
        id: event.id,
        eventId: event.id,
        eventName: event.name,
        orderDate: orderData.orderDate || event.startDate.toISOString().split('T')[0],
        status: orderData.status || (event.status === 'confirmed' ? 'confirmed' : event.status === 'in_progress' ? 'in_progress' : 'draft'),
        items,
        totalAmount,
        eventStatus: event.status,
        organizerName: event.organizerName,
        organizerPhone: event.organizerPhone,
        takenByName: event.takenByName,
        venue: event.venue,
        expectedPax: event.expectedPax,
        depositAmount: event.depositAmount,
        depositPaid: event.depositPaid,
        startDate: event.startDate,
        endDate: event.endDate,
        posTickets: ticketsByEvent.get(event.id) ?? [],
      }
    })

    const total = banquetOrders.length
    const confirmed = banquetOrders.filter((o) => o.status === 'confirmed').length
    const inProgress = banquetOrders.filter((o) => o.status === 'in_progress').length
    const draft = banquetOrders.filter((o) => o.status === 'draft').length
    const totalAmount = banquetOrders.reduce((s, o) => s + o.totalAmount, 0)

    // Unlinked banquet tickets — dine-in tickets converted to Banquet via the
    // POS terminal's Table Transfer WITHOUT an event picked. They belong to
    // no event's BEO, so they surface separately under "Transferred Tickets"
    // in Events & Banquet with a Link-to-event action instead of vanishing.
    const unlinked = await db.posOrder.findMany({
      where: {
        propertyId,
        orderType: 'banquet',
        eventId: null,
        status: { notIn: ['closed', 'voided', 'refunded', 'cancelled'] },
      },
      include: {
        items: { include: { menuItem: { select: { name: true } } } },
        outlet: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    const unlinkedTickets = unlinked.map((t) => ({
      id: t.id,
      billNo: normBillNo(t.billNo),
      guestName: t.guestName,
      guestPhone: t.guestPhone,
      status: t.status,
      paymentStatus: t.paymentStatus,
      totalAmount: t.totalAmount,
      taxAmount: t.taxAmount,
      kotSeq: t.kotSeq,
      createdAt: t.createdAt,
      outletName: t.outlet?.name ?? null,
      items: t.items
        .filter((i) => i.status !== 'voided')
        .map((i) => ({ name: i.menuItem?.name ?? 'Item', quantity: i.quantity, unitPrice: i.unitPrice })),
    }))

    return cachedJson({
      orders: banquetOrders,
      total,
      summary: { confirmed, inProgress, draft, totalAmount },
      unlinkedTickets,
    }, req, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Banquet Orders API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch banquet orders', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { eventId, eventName, items, status, orderDate } = body

    // Store banquet order data in the event's notes field as JSON
    const orderData = {
      items,
      status: status || 'draft',
      orderDate: orderDate || new Date().toISOString().split('T')[0],
      totalAmount: items?.reduce((sum: number, item: { total: number }) => sum + item.total, 0) || 0,
    }

    const event = await db.event.update({
      where: { id: eventId },
      data: {
        notes: JSON.stringify(orderData),
        totalRevenue: orderData.totalAmount,
      },
    })

    broadcastEvent('banquet_order:created', { eventId, ...orderData })

    // ── audit trail (user request: logs with user & date-time) — BEO
    //    sheet saves record WHO prepared WHAT and WHEN ──
    safeActivityLogCreate({
      userId: auth.user.userId,
      userName: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
      action: 'beo_saved',
      module: 'Events',
      details: `BEO sheet for “${eventName || event.name}” — ${items?.length ?? 0} line(s) · Rs ${(orderData.totalAmount ?? 0).toLocaleString('en-IN')} · status ${orderData.status}`,
      propertyId,
    })

    // Auto-post to accounting when banquet order is confirmed (fire-and-forget).
    // propertyId scopes the GL lookup AND lets findAccountByCode self-heal
    // (seed the chart of accounts) when a property has none yet — without
    // it the posting silently skipped (user request: reliable link).
    if (orderData.status === 'confirmed' || orderData.status === 'in_progress') {
      postEventsRevenue({
        eventId,
        eventName: eventName || `Event ${eventId.slice(0, 8)}`,
        amount: orderData.totalAmount,
        taxAmount: orderData.totalAmount * 0.13, // Nepal VAT 13%
        postedBy: 'System',
        propertyId,
      }).catch(err => console.error('[auto-post] Banquet order (POST) events revenue posting failed:', err))
    }

    return NextResponse.json({ eventId, ...orderData, event }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Banquet Orders POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create banquet order', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { eventId, status, items, orderDate } = body

    const propertyId = await resolvePropertyId(request)
    const existing = await db.event.findUnique({ where: { id: eventId } })
    if (!existing) {
      return cachedError('Event not found', 404)
    }
    if (existing.propertyId !== propertyId) {
      return cachedError('Event not found', 404)
    }

    const existingNotes = existing.notes ? (() => { try { return JSON.parse(existing.notes) } catch { return {} } })() : {}
    const updatedNotes = {
      ...existingNotes,
      ...(items && { items }),
      ...(status && { status }),
      ...(orderDate && { orderDate }),
    }

    const totalAmount = updatedNotes.items?.reduce((sum: number, item: { total: number }) => sum + item.total, 0) || existing.totalRevenue

    const event = await db.event.update({
      where: { id: eventId },
      data: {
        notes: JSON.stringify(updatedNotes),
        totalRevenue: totalAmount,
      },
    })

    broadcastEvent('banquet_order:updated', { eventId, ...updatedNotes })

    // ── audit trail (user request: logs with user & date-time) — status
    //    changes are separated from item edits so the Activity Log reads
    //    like the actual operation ──
    const actingUser = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    const hadItems = Array.isArray(items) && items.length > 0
    const beoStatusChanged = status && existingNotes.status !== status
    if (beoStatusChanged && !hadItems) {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'beo_status_changed',
        module: 'Events',
        details: `BEO for “${existing.name}” status: ${existingNotes.status ?? 'draft'} → ${status}`,
        propertyId,
      })
    } else {
      safeActivityLogCreate({
        userId: auth.user.userId,
        userName: actingUser,
        action: 'beo_saved',
        module: 'Events',
        details: `BEO sheet for “${existing.name}” updated — ${updatedNotes.items?.length ?? 0} line(s) · Rs ${(totalAmount ?? 0).toLocaleString('en-IN')} · status ${updatedNotes.status ?? 'draft'}`,
        propertyId,
      })
    }

    // Auto-post to accounting when banquet order is confirmed or in-progress (fire-and-forget)
    if (status === 'confirmed' || status === 'in_progress') {
      postEventsRevenue({
        eventId,
        eventName: existing.name || `Event ${eventId.slice(0, 8)}`,
        amount: totalAmount,
        taxAmount: totalAmount * 0.13, // Nepal VAT 13%
        postedBy: 'System',
        propertyId,
      }).catch(err => console.error('[auto-post] Banquet order (PATCH) events revenue posting failed:', err))
    }

    return NextResponse.json({ eventId, ...updatedNotes, event }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Banquet Orders PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update banquet order', 500, msg.substring(0, 300))
  }
}
