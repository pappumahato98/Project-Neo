import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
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
    const item = await db.performanceReview.findUnique({ where: { id } })
    if (!item) return cachedError('Performance review not found', 404)
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch performance review', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await request.json()
    const { id: _id, ...updateData } = body
    const item = await db.performanceReview.update({ where: { id }, data: updateData })
    afterMutation('hr')
    broadcastEvent('performance:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update performance review', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    await db.performanceReview.delete({ where: { id } })
    afterMutation('hr')
    broadcastEvent('performance:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Performance DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete performance review', 500, msg.substring(0, 300))
  }
}
