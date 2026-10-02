import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const item = await db.asset.findUnique({ where: { id } })
    if (!item) return cachedError('Asset not found', 404)
    return cachedJson(item, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch asset', 500, msg.substring(0, 300))
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await request.json()
    const { id: _id, ...updateData } = body
    const item = await db.asset.update({ where: { id }, data: updateData })
    broadcastEvent('asset:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update asset', 500, msg.substring(0, 300))
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    await db.asset.delete({ where: { id } })
    broadcastEvent('asset:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete asset', 500, msg.substring(0, 300))
  }
}
