import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const item = await db.overtimeEntry.findUnique({ where: { id } })
    if (!item) return cachedError('Overtime entry not found', 404)
    return cachedJson(item, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch overtime entry', 500, msg.substring(0, 300))
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await request.json()
    const { id: _id, ...updateData } = body
    const item = await withRetry(() => db.overtimeEntry.update({ where: { id }, data: updateData }))
    afterMutation('hr')
    broadcastEvent('overtime:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update overtime entry', 500, msg.substring(0, 300))
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    await withRetry(() => db.overtimeEntry.delete({ where: { id } }))
    afterMutation('hr')
    broadcastEvent('overtime:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Overtime DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete overtime entry', 500, msg.substring(0, 300))
  }
}
