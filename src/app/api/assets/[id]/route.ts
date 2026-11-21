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
    const item = await db.asset.findFirst({ where: { id, propertyId } })
    if (!item) return cachedError('Asset not found', 404)
    return cachedJson(item, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch asset', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    // Tenant scoping — verify the asset belongs to this property first
    const existing = await db.asset.findFirst({ where: { id, propertyId }, select: { id: true } })
    if (!existing) return cachedError('Asset not found', 404)

    const body = await request.json()
    const { id: _id, propertyId: _pid, createdAt: _ca, ...updateData } = body
    const item = await db.asset.update({ where: { id }, data: updateData })
    afterMutation('maintenance')
    broadcastEvent('asset:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update asset', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    // Tenant scoping — can only delete assets of this property
    const existing = await db.asset.findFirst({ where: { id, propertyId }, select: { id: true } })
    if (!existing) return cachedError('Asset not found', 404)

    await db.asset.delete({ where: { id } })
    afterMutation('maintenance')
    broadcastEvent('asset:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete asset', 500, msg.substring(0, 300))
  }
}
