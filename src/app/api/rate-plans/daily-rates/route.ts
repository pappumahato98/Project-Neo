import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/rate-plans/daily-rates — List daily rates for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const ratePlanId = searchParams.get('ratePlanId')
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')

    const where: Record<string, unknown> = { propertyId }
    if (ratePlanId) where.ratePlanId = ratePlanId
    if (dateFrom || dateTo) {
      const dateFilter: Record<string, unknown> = {}
      if (dateFrom) dateFilter.gte = new Date(dateFrom)
      if (dateTo) dateFilter.lte = new Date(dateTo)
      where.date = dateFilter
    }

    const items = await db.dailyRate.findMany({
      where,
      orderBy: { date: 'asc' },
    })

    return cachedJson({ items, total: items.length }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('DailyRates GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch daily rates', 500, msg.substring(0, 300))
  }
}

// POST /api/rate-plans/daily-rates — Create a daily rate
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { ratePlanId, date, rate, available } = body

    if (!ratePlanId || !date || rate === undefined) {
      return cachedError('ratePlanId, date, and rate are required', 400)
    }

    const item = await db.dailyRate.create({
      data: {
        propertyId,
        ratePlanId,
        date: new Date(date),
        rate,
        available: available ?? 0,
      },
    })

    broadcastEvent('dailyRate:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('DailyRates POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create daily rate', 500, msg.substring(0, 300))
  }
}
