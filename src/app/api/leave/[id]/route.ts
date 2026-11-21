import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const item = await db.leaveRequest.findFirst({ where: { id, propertyId } })
    if (!item) return cachedError('Leave request not found', 404)
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Leave GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch leave request', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Approval/rejection is a managerial action — staff can only read
  const auth = await requireAuth(request, ['admin', 'gm', 'manager', 'supervisor'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    // Tenant scoping — only leave requests of this property
    const existing = await db.leaveRequest.findFirst({ where: { id, propertyId }, select: { id: true, status: true } })
    if (!existing) return cachedError('Leave request not found', 404)

    const body = await request.json()
    const { id: _id, propertyId: _pid, status, ...rest } = body

    const data: Record<string, unknown> = { ...rest }
    if (status) {
      if (!['Pending', 'Approved', 'Rejected', 'Cancelled'].includes(status)) {
        return cachedError('Invalid status', 400)
      }
      if (existing.status !== 'Pending') {
        return cachedError(`Request already ${existing.status} — only pending requests can be actioned`, 409)
      }
      data.status = status
      // Server-derived approver identity, never client-supplied
      data.approvedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    }

    const item = await db.leaveRequest.update({ where: { id }, data })
    afterMutation('hr')
    broadcastEvent('leave:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Leave PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update leave request', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)
    const existing = await db.leaveRequest.findFirst({ where: { id, propertyId }, select: { id: true } })
    if (!existing) return cachedError('Leave request not found', 404)
    await db.leaveRequest.delete({ where: { id } })
    afterMutation('hr')
    broadcastEvent('leave:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Leave DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete leave request', 500, msg.substring(0, 300))
  }
}
