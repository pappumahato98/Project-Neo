import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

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

    // Verify ticket belongs to property
    const existing = await db.supportTicket.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Support ticket not found', 404)
    }

    const data: Record<string, unknown> = {}
    if (body.subject) data.subject = body.subject
    if (body.description !== undefined) data.description = body.description
    if (body.category) data.category = body.category
    if (body.priority) data.priority = body.priority
    if (body.status) data.status = body.status
    if (body.assignedTo !== undefined) data.assignedTo = body.assignedTo
    if (body.assignedName !== undefined) data.assignedName = body.assignedName
    if (body.resolution !== undefined) data.resolution = body.resolution

    if (body.status === 'resolved' || body.status === 'closed') {
      data.resolvedAt = new Date()
    }

    const ticket = await db.supportTicket.update({
      where: { id },
      data,
    })

    return NextResponse.json(ticket, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Support Ticket PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update support ticket', 500, msg.substring(0, 300))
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
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.supportTicket.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Support ticket not found', 404)
    }
    await db.supportTicket.delete({ where: { id } })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Support Ticket DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete support ticket', 500, msg.substring(0, 300))
  }
}
