import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/bank-accounts/transfers — List bank transfers for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const fromAccountId = searchParams.get('fromAccountId')
    const toAccountId = searchParams.get('toAccountId')
    const status = searchParams.get('status')
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')

    const where: Record<string, unknown> = { propertyId }
    if (fromAccountId) where.fromAccountId = fromAccountId
    if (toAccountId) where.toAccountId = toAccountId
    if (status) where.status = status
    if (dateFrom || dateTo) {
      const dateFilter: Record<string, unknown> = {}
      if (dateFrom) dateFilter.gte = dateFrom
      if (dateTo) dateFilter.lte = dateTo
      where.date = dateFilter
    }

    const items = await db.bankTransfer.findMany({
      where,
      orderBy: { date: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('BankTransfers GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch bank transfers', 500, msg.substring(0, 300))
  }
}

// POST /api/bank-accounts/transfers — Create a bank transfer
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { fromAccountId, toAccountId, amount, date, reference, notes, status } = body

    if (!fromAccountId || !toAccountId || !date || amount === undefined) {
      return cachedError('fromAccountId, toAccountId, date, and amount are required', 400)
    }

    const item = await db.bankTransfer.create({
      data: {
        propertyId,
        fromAccountId,
        toAccountId,
        amount: amount ?? 0,
        date,
        reference: reference || null,
        notes: notes || null,
        status: status || 'completed',
      },
    })

    broadcastEvent('bankTransfer:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('BankTransfers POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create bank transfer', 500, msg.substring(0, 300))
  }
}
