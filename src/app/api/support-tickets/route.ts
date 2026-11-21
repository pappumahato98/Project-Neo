import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const tickets = await db.supportTicket.findMany({
      where: { propertyId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return cachedJson(tickets, req, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Support Tickets GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch support tickets', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const ticketNo = 'TKT-' + Math.random().toString().slice(2, 8)

    const propertyId = await resolvePropertyId(request)
    const ticket = await db.supportTicket.create({
      data: {
        propertyId,
        ticketNo,
        subject: body.subject,
        description: body.description,
        category: body.category || 'general',
        priority: body.priority || 'normal',
        status: 'open',
        createdBy: body.createdBy,
        createdByName: body.createdByName,
        department: body.department || '',
      },
    })

    return NextResponse.json(ticket, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Support Tickets POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create support ticket', 500, msg.substring(0, 300))
  }
}
