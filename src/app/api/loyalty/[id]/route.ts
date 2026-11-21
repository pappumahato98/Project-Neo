import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single loyalty transaction ────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const transaction = await db.loyaltyTransaction.findUnique({
      where: { id },
      include: {
        guest: {
          select: {
            id: true, firstName: true, lastName: true, email: true,
            loyaltyPoints: true, loyaltyTier: true,
          },
        },
      },
    })
    if (!transaction) return cachedError('Transaction not found', 404)
    return cachedJson(transaction, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Loyalty [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch transaction', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update loyalty transaction ─────────────────────────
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

    // Verify transaction exists and belongs to property
    const existing = await db.loyaltyTransaction.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Transaction not found', 404)

    // Build update data from allowed fields
    const allowedFields = ['type', 'points', 'description', 'reference', 'createdBy'] as const
    const updateData: Record<string, unknown> = {}
    for (const field of allowedFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }

    const record = await db.loyaltyTransaction.update({
      where: { id },
      data: updateData,
      include: {
        guest: {
          select: {
            id: true, firstName: true, lastName: true, email: true,
            loyaltyPoints: true, loyaltyTier: true,
          },
        },
      },
    })

    afterMutation('guests')
    broadcastEvent('loyalty:updated', record)
    return NextResponse.json(record, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Loyalty [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update transaction', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete loyalty transaction ────────────────────────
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

    const existing = await db.loyaltyTransaction.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Transaction not found', 404)

    await db.loyaltyTransaction.delete({ where: { id } })

    afterMutation('guests')
    broadcastEvent('loyalty:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Loyalty [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete transaction', 500, msg.substring(0, 300))
  }
}
