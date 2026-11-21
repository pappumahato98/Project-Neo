import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// Our property's reference rate for market position comparison (NPR)
const OUR_RATE = 12500

// ─── GET: Competitor Rates List ───────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date')
    const competitorName = searchParams.get('competitorName')

    const data = await getOrSet(
      propertyCacheKey(`competitors:list:${date || ''}:${competitorName || ''}`, propertyId),
      async () => {
        const where: Prisma.CompetitorRateWhereInput = { propertyId }
        if (date) where.date = date
        if (competitorName) where.competitorName = competitorName

        const rates = await db.competitorRate.findMany({
          where,
          orderBy: [{ date: 'desc' }, { competitorName: 'asc' }, { roomType: 'asc' }],
          take: 500,
        })

        // Group rates by competitor name
        const grouped = new Map<string, typeof rates>()
        for (const r of rates) {
          const existing = grouped.get(r.competitorName) ?? []
          existing.push(r)
          grouped.set(r.competitorName, existing)
        }

        const competitors = Array.from(grouped.entries()).map(([name, entries]) => ({
          name,
          rates: entries,
        }))

        // Market summary
        const allRates = rates.map(r => r.rate)
        const averageRate = allRates.length > 0
          ? Math.round((allRates.reduce((s, r) => s + r, 0) / allRates.length) * 100) / 100
          : 0

        // Our position: "above", "below", or "at" the market average
        let ourPosition: 'above' | 'below' | 'at' = 'at'
        if (OUR_RATE > averageRate) ourPosition = 'above'
        else if (OUR_RATE < averageRate) ourPosition = 'below'

        const priceGap = Math.round((OUR_RATE - averageRate) * 100) / 100

        return {
          competitors,
          marketSummary: {
            averageRate,
            ourRate: OUR_RATE,
            ourPosition,
            priceGap,
            competitorCount: grouped.size,
            totalRates: rates.length,
          },
        }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitors API GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch competitor rates', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create / Upsert Competitor Rate ────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { competitorName, roomType, date, rate, currency, source, occupancyPct } = body

    if (!competitorName || !roomType || !date) {
      return cachedError('Missing required fields: competitorName, roomType, date', 400)
    }

    if (rate === undefined || rate === null) {
      return cachedError('Missing required field: rate', 400)
    }

    const validSources = ['manual', 'ota', 'scraping', 'api']
    if (source && !validSources.includes(source)) {
      return cachedError('Invalid source. Must be manual, ota, scraping, or api', 400)
    }

    // Use findFirst + update/create instead of upsert to avoid
    // PostgreSQL ON CONFLICT errors with compound unique constraints.
    const existing = await db.competitorRate.findFirst({
      where: { competitorName, roomType, date },
    })
    const parsedRate = parseFloat(rate)
    const parsedOccupancy = occupancyPct !== undefined && occupancyPct !== null
      ? parseFloat(occupancyPct)
      : null
    const record = existing
      ? await db.competitorRate.update({
          where: { id: existing.id },
          data: {
            rate: parsedRate,
            currency: currency || 'NPR',
            source: source || 'manual',
            occupancyPct: parsedOccupancy,
          },
        })
      : await db.competitorRate.create({
          data: {
            propertyId,
            competitorName,
            roomType,
            date,
            rate: parsedRate,
            currency: currency || 'NPR',
            source: source || 'manual',
            occupancyPct: parsedOccupancy,
          },
        })

    afterMutation('revenue')
    broadcastEvent('competitor-rate:upserted', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitors API POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create/update competitor rate', 500, msg.substring(0, 300))
  }
}

// ─── DELETE: Delete Competitor Rate ───────────────────────────────────
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return cachedError('ID is required', 400)

    const existing = await db.competitorRate.findUnique({ where: { id } })
    if (!existing) return cachedError('Competitor rate not found', 404)
    if (existing.propertyId !== propertyId) return cachedError('Competitor rate not found', 404)

    await db.competitorRate.delete({ where: { id } })
    afterMutation('revenue')
    broadcastEvent('competitor-rate:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Competitors API DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete competitor rate', 500, msg.substring(0, 300))
  }
}
