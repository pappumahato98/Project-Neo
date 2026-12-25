import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — Fetch single vendor ────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const vendor = await db.vendor.findUnique({ where: { id } })
    if (!vendor) return cachedError('Vendor not found', 404)
    return cachedJson(vendor, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendor [id] GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch vendor', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update vendor ─────────────────────────────────────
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

    // Verify vendor exists and belongs to property
    const existing = await db.vendor.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Vendor not found', 404)

    const updateData: Record<string, unknown> = {}
    const allowedFields = ['name', 'contact', 'phone', 'email', 'category', 'rating', 'status', 'totalOrders', 'address', 'notes'] as const
    for (const field of allowedFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }
    // CRM profile link — null unlinks (only when the caller sends the key)
    if ('crmGuestId' in body) updateData.crmGuestId = body.crmGuestId || null
    // Handle date field separately
    if (body.lastOrderDate !== undefined) {
      updateData.lastOrderDate = body.lastOrderDate ? new Date(body.lastOrderDate) : null
    }

    const vendor = await db.vendor.update({
      where: { id },
      data: updateData,
    })

    afterMutation('vendors')
    broadcastEvent('vendor:updated', vendor)
    return NextResponse.json(vendor, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendor [id] PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update vendor', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete vendor ────────────────────────────────────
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

    const existing = await db.vendor.findFirst({ where: { id, propertyId } })
    if (!existing) return cachedError('Vendor not found', 404)

    await db.vendor.delete({ where: { id } })

    afterMutation('vendors')
    broadcastEvent('vendor:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Vendor [id] DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete vendor', 500, msg.substring(0, 300))
  }
}
