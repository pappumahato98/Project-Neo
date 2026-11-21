import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/bank-accounts/transactions/[id]
export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const item = await db.bankTransaction.findUnique({ where: { id } })
    if (!item || item.propertyId !== propertyId) {
      return cachedError('Bank transaction not found', 404)
    }
    return cachedJson(item, request, { tier: 'medium' })
  } catch (error) {
    console.error('BankTransaction GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch bank transaction', 500, msg.substring(0, 300))
  }
}

// PATCH /api/bank-accounts/transactions/[id]
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    const existing = await db.bankTransaction.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Bank transaction not found', 404)
    }

    const data: Record<string, unknown> = {}
    const allowedFields = ['bankAccountId', 'date', 'description', 'reference', 'debit', 'credit', 'balance', 'type', 'status']
    for (const field of allowedFields) {
      if (body[field] !== undefined) data[field] = body[field]
    }

    const item = await db.bankTransaction.update({ where: { id }, data })
    broadcastEvent('bankTransaction:updated', item)
    return NextResponse.json(item, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('BankTransaction PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update bank transaction', 500, msg.substring(0, 300))
  }
}

// DELETE /api/bank-accounts/transactions/[id]
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.bankTransaction.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Bank transaction not found', 404)
    }
    await db.bankTransaction.delete({ where: { id } })
    broadcastEvent('bankTransaction:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('BankTransaction DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete bank transaction', 500, msg.substring(0, 300))
  }
}
