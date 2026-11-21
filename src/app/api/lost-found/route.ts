import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/lost-found — List lost & found items for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const category = searchParams.get('category')
    const roomId = searchParams.get('roomId')

    const where: Record<string, unknown> = { propertyId }
    if (status) where.status = status
    if (category) where.category = category
    if (roomId) where.roomId = roomId

    const items = await db.lostFound.findMany({
      where,
      orderBy: { foundDate: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('LostFound GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch lost & found items', 500, msg.substring(0, 300))
  }
}

// POST /api/lost-found — Create a lost & found item
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { roomId, itemName, category, description, storageLocation, foundBy, foundDate, claimedBy, claimDate, status, identityVerified, claimAttachment } = body

    if (!itemName || !category || !foundBy) {
      return cachedError('itemName, category, and foundBy are required', 400)
    }

    const item = await db.lostFound.create({
      data: {
        propertyId,
        roomId: roomId || null,
        itemName,
        category,
        description: description || null,
        storageLocation: storageLocation || null,
        foundBy,
        foundDate: foundDate ? new Date(foundDate) : new Date(),
        claimedBy: claimedBy || null,
        claimDate: claimDate ? new Date(claimDate) : null,
        status: status || 'found',
        identityVerified: identityVerified ?? false,
        claimAttachment: claimAttachment || null,
      },
    })

    broadcastEvent('lostFound:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('LostFound POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create lost & found item', 500, msg.substring(0, 300))
  }
}
