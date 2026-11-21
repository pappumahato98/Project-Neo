import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/fixed-assets/disposals — List asset disposals for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const assetId = searchParams.get('assetId')

    const where: Record<string, unknown> = { propertyId }
    if (assetId) where.assetId = assetId

    const items = await db.assetDisposal.findMany({
      where,
      orderBy: { disposalDate: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AssetDisposals GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch asset disposals', 500, msg.substring(0, 300))
  }
}

// POST /api/fixed-assets/disposals — Create an asset disposal
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { assetId, disposalDate, disposalValue, bookValueAtDisposal, gainLoss, reason } = body

    if (!assetId || !disposalDate) {
      return cachedError('assetId and disposalDate are required', 400)
    }

    const item = await db.assetDisposal.create({
      data: {
        propertyId,
        assetId,
        disposalDate,
        disposalValue: disposalValue ?? 0,
        bookValueAtDisposal: bookValueAtDisposal ?? 0,
        gainLoss: gainLoss ?? 0,
        reason: reason || null,
      },
    })

    broadcastEvent('assetDisposal:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('AssetDisposals POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create asset disposal', 500, msg.substring(0, 300))
  }
}
