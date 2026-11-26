import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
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
    const item = await db.fixedAsset.findUnique({ where: { id } })
    if (!item) return cachedError('Fixed asset not found', 404)
    return cachedJson(item, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('FixedAsset GET [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch fixed asset', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

/** Accept UI labels ('Straight Line') or canonical snake_case for the method. */
function normalizeDepreciationMethod(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return ['straight_line', 'declining_balance', 'units_of_production'].includes(key) ? key : null
}

async function PATCHHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await request.json()
    const { id: _id, depreciationMethod, ...updateData } = body
    if (depreciationMethod !== undefined) {
      const normalized = normalizeDepreciationMethod(depreciationMethod)
      if (!normalized) {
        return cachedError('Invalid depreciationMethod. Must be straight_line, declining_balance, or units_of_production', 400)
      }
      updateData.depreciationMethod = normalized
    }
    const item = await withRetry(() => db.fixedAsset.update({ where: { id }, data: updateData }))
    afterMutation('maintenance')
    broadcastEvent('fixed-asset:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('FixedAsset PATCH [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update fixed asset', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    await withRetry(() => db.fixedAsset.delete({ where: { id } }))
    afterMutation('maintenance')
    broadcastEvent('fixed-asset:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('FixedAsset DELETE [id] error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete fixed asset', 500, msg.substring(0, 300))
  }
}
