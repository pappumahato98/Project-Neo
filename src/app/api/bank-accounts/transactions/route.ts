import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/bank-accounts/transactions — List bank transactions for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const bankAccountId = searchParams.get('bankAccountId')
    const type = searchParams.get('type')
    const status = searchParams.get('status')
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')

    const where: Record<string, unknown> = { propertyId }
    if (bankAccountId) where.bankAccountId = bankAccountId
    if (type) where.type = type
    if (status) where.status = status
    if (dateFrom || dateTo) {
      const dateFilter: Record<string, unknown> = {}
      if (dateFrom) dateFilter.gte = dateFrom
      if (dateTo) dateFilter.lte = dateTo
      where.date = dateFilter
    }

    const items = await db.bankTransaction.findMany({
      where,
      orderBy: { date: 'desc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('BankTransactions GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch bank transactions', 500, msg.substring(0, 300))
  }
}

// POST /api/bank-accounts/transactions — Create a bank transaction
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { bankAccountId, date, description, reference, debit, credit, balance, type, status } = body

    if (!bankAccountId || !date || !description) {
      return cachedError('bankAccountId, date, and description are required', 400)
    }

    const item = await db.bankTransaction.create({
      data: {
        propertyId,
        bankAccountId,
        date,
        description,
        reference: reference || null,
        debit: debit ?? 0,
        credit: credit ?? 0,
        balance: balance ?? 0,
        type: type || 'deposit',
        status: status || 'posted',
      },
    })

    broadcastEvent('bankTransaction:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('BankTransactions POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create bank transaction', 500, msg.substring(0, 300))
  }
}
