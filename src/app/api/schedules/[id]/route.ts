import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single shift assignment ───────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const assignment = await db.shiftAssignment.findUnique({
      where: { id },
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, department: true, position: true },
        },
      },
    })
    if (!assignment) return cachedError('Shift assignment not found', 404)
    return cachedJson(assignment, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch shift assignment', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update shift assignment ───────────────────────────
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify assignment exists and belongs to property
    const existing = await db.shiftAssignment.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Shift assignment not found', 404)

    // Build update data from allowed fields
    const updateData: Record<string, unknown> = {}
    if (body.shiftType !== undefined) updateData.shiftType = body.shiftType
    if (body.date !== undefined) {
      const dateObj = new Date(body.date)
      updateData.date = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate())
    }

    const record = await db.shiftAssignment.update({
      where: { id },
      data: updateData,
      include: {
        employee: {
          select: { id: true, firstName: true, lastName: true, department: true, position: true },
        },
      },
    })

    afterMutation('schedules')
    broadcastEvent('schedules:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update shift assignment', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete shift assignment ──────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const existing = await db.shiftAssignment.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Shift assignment not found', 404)

    await db.shiftAssignment.delete({ where: { id } })

    afterMutation('schedules')
    broadcastEvent('schedules:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Schedules [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete shift assignment', 500, msg.substring(0, 300))
  }
}
