import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const period = searchParams.get('period') // YYYY-MM

    const cacheKey = `profit-centers:list:${period || ''}`
    const data = await getOrSet(propertyCacheKey(cacheKey, propertyId), async () => {
      const where: Prisma.ProfitCenterWhereInput = { propertyId }

      if (period) where.period = period

      const centers = await db.profitCenter.findMany({
        where,
        orderBy: [{ period: 'desc' }, { name: 'asc' }],
      })

      // Compute totals
      const totalRevenue = centers.reduce((s, c) => s + c.revenue, 0)
      const totalDirectCosts = centers.reduce((s, c) => s + c.directCosts, 0)
      const totalLaborCosts = centers.reduce((s, c) => s + c.laborCosts, 0)
      const totalMaterialCosts = centers.reduce((s, c) => s + c.materialCosts, 0)
      const totalOverheadCosts = centers.reduce((s, c) => s + c.overheadCosts, 0)
      const totalGrossProfit = centers.reduce((s, c) => s + c.grossProfit, 0)
      const overallMargin = totalRevenue > 0 ? (totalGrossProfit / totalRevenue) * 100 : 0

      // Rank by gross profit (descending)
      const ranked = [...centers]
        .sort((a, b) => b.grossProfit - a.grossProfit)
        .map((c, i) => ({ id: c.id, name: c.name, code: c.code, rank: i + 1, grossProfit: c.grossProfit, marginPct: c.marginPct }))

      // Active vs inactive
      const activeCount = centers.filter((c) => c.active).length
      const inactiveCount = centers.filter((c) => !c.active).length

      return {
        centers,
        totals: {
          totalRevenue: Math.round(totalRevenue * 100) / 100,
          totalDirectCosts: Math.round(totalDirectCosts * 100) / 100,
          totalLaborCosts: Math.round(totalLaborCosts * 100) / 100,
          totalMaterialCosts: Math.round(totalMaterialCosts * 100) / 100,
          totalOverheadCosts: Math.round(totalOverheadCosts * 100) / 100,
          totalGrossProfit: Math.round(totalGrossProfit * 100) / 100,
          overallMargin: Math.round(overallMargin * 100) / 100,
        },
        rankings: ranked,
        activeCount,
        inactiveCount,
      }
    }, 120000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Profit centers API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('column')) {
      return cachedError('Database schema is out of date. A column or table is missing.', 503, msg.substring(0, 300))
    }
    return cachedError('Failed to fetch profit centers', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const {
      name, code, period,
      revenue, directCosts, laborCosts, materialCosts, overheadCosts,
      active,
    } = body

    if (!name || !code || !period) {
      return cachedError('Missing required fields: name, code, period', 400)
    }

    // Calculate derived values
    const rev = parseFloat(revenue) || 0
    const dCosts = parseFloat(directCosts) || 0
    const grossProfit = rev - dCosts
    const marginPct = rev > 0 ? (grossProfit / rev) * 100 : 0

    // Check if code already exists (it's @unique within property)
    const existing = await db.profitCenter.findFirst({ where: { code, propertyId } })
    if (existing) {
      // Update existing profit center
      const updated = await withRetry(() =>
        db.profitCenter.update({
          where: { code },
          data: {
            name,
            revenue: rev,
            directCosts: dCosts,
            laborCosts: parseFloat(laborCosts) || 0,
            materialCosts: parseFloat(materialCosts) || 0,
            overheadCosts: parseFloat(overheadCosts) || 0,
            grossProfit: Math.round(grossProfit * 100) / 100,
            marginPct: Math.round(marginPct * 100) / 100,
            period,
            active: active !== undefined ? active : true,
          },
        }),
      )

      afterMutation('accounting')
      broadcastEvent('profit-center:updated', updated)
      return NextResponse.json({ center: updated }, { status: 201, headers: clearCacheHeaders() })
    }

    // Create new profit center
    const center = await withRetry(() =>
      db.profitCenter.create({
      data: {
        propertyId,
          name,
          code,
          period,
          revenue: rev,
          directCosts: dCosts,
          laborCosts: parseFloat(laborCosts) || 0,
          materialCosts: parseFloat(materialCosts) || 0,
          overheadCosts: parseFloat(overheadCosts) || 0,
          grossProfit: Math.round(grossProfit * 100) / 100,
          marginPct: Math.round(marginPct * 100) / 100,
          active: active !== undefined ? active : true,
        },
      }),
    )

    afterMutation('accounting')
    broadcastEvent('profit-center:created', center)
    return NextResponse.json({ center }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Profit centers API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create profit center', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { id, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    // Verify profit center exists
    const existing = await db.profitCenter.findFirst({ where: { id, propertyId } })
    if (!existing) {
      return cachedError('Profit center not found', 404)
    }

    // If revenue or directCosts are being updated, recalculate derived values
    const newRevenue = data.revenue !== undefined ? parseFloat(data.revenue) : existing.revenue
    const newDirectCosts = data.directCosts !== undefined ? parseFloat(data.directCosts) : existing.directCosts
    const grossProfit = newRevenue - newDirectCosts
    const marginPct = newRevenue > 0 ? (grossProfit / newRevenue) * 100 : 0

    const updateData: Prisma.ProfitCenterUpdateInput = {
      name: data.name ?? undefined,
      revenue: data.revenue !== undefined ? newRevenue : undefined,
      directCosts: data.directCosts !== undefined ? newDirectCosts : undefined,
      laborCosts: data.laborCosts !== undefined ? parseFloat(data.laborCosts) : undefined,
      materialCosts: data.materialCosts !== undefined ? parseFloat(data.materialCosts) : undefined,
      overheadCosts: data.overheadCosts !== undefined ? parseFloat(data.overheadCosts) : undefined,
      grossProfit: Math.round(grossProfit * 100) / 100,
      marginPct: Math.round(marginPct * 100) / 100,
      active: data.active !== undefined ? data.active : undefined,
      period: data.period ?? undefined,
    }

    const center = await withRetry(() =>
      db.profitCenter.update({
        where: { id },
        data: updateData,
      }),
    )

    afterMutation('accounting')
    broadcastEvent('profit-center:updated', center)
    return NextResponse.json({ center }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Profit centers API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update profit center', 500, msg.substring(0, 300))
  }
}
