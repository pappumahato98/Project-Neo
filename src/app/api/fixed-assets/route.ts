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
    const category = searchParams.get('category')
    const status = searchParams.get('status')
    const location = searchParams.get('location')

    const cacheKey = `fixed-assets:list:${category || ''}:${status || ''}:${location || ''}`
    const data = await getOrSet(propertyCacheKey(cacheKey, propertyId), async () => {
      const where: Prisma.FixedAssetWhereInput = { propertyId }

      if (category) where.category = category
      if (status) where.status = status
      if (location) where.location = location

      const assets = await db.fixedAsset.findMany({
        where,
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      })

      // Stats
      const totalAssets = assets.length
      const totalBookValue = assets.reduce((s, a) => s + a.bookValue, 0)
      const totalAccumDepreciation = assets.reduce((s, a) => s + a.accumulatedDepreciation, 0)
      const dueForReview = assets.filter((a) => a.status === 'under_review').length

      // Category breakdown
      const byCategory: Record<string, { count: number; bookValue: number; purchaseCost: number }> = {}
      for (const a of assets) {
        if (!byCategory[a.category]) {
          byCategory[a.category] = { count: 0, bookValue: 0, purchaseCost: 0 }
        }
        byCategory[a.category].count++
        byCategory[a.category].bookValue += a.bookValue
        byCategory[a.category].purchaseCost += a.purchaseCost
      }

      return {
        assets,
        stats: {
          totalAssets,
          totalBookValue: Math.round(totalBookValue * 100) / 100,
          totalAccumDepreciation: Math.round(totalAccumDepreciation * 100) / 100,
          dueForReview,
          byCategory,
        },
      }
    }, 120000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fixed assets API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('column')) {
      return cachedError('Database schema is out of date. A column or table is missing.', 503, msg.substring(0, 300))
    }
    return cachedError('Failed to fetch fixed assets', 500, msg.substring(0, 300))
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
      name, category, purchaseDate, purchaseCost,
      usefulLifeYears, depreciationMethod, salvageValue,
      location, glAccountId, notes,
    } = body

    if (!name || !category || !purchaseDate || purchaseCost === undefined || !usefulLifeYears || !depreciationMethod) {
      return cachedError(
        'Missing required fields: name, category, purchaseDate, purchaseCost, usefulLifeYears, depreciationMethod',
        400,
      )
    }

    // Validate depreciationMethod
    if (!['straight_line', 'declining_balance', 'units_of_production'].includes(depreciationMethod)) {
      return cachedError('Invalid depreciationMethod. Must be straight_line, declining_balance, or units_of_production', 400)
    }

    const cost = parseFloat(purchaseCost) || 0
    const salvage = parseFloat(salvageValue) || 0
    const lifeYears = parseInt(usefulLifeYears) || 5

    // Calculate initial bookValue = purchaseCost - salvageValue
    const bookValue = cost - salvage

    // Calculate depreciation rate for declining balance method
    let depreciationRate = 0
    if (depreciationMethod === 'declining_balance') {
      depreciationRate = (1 / lifeYears) * 2 // double declining balance
    }

    const asset = await withRetry(() =>
      db.fixedAsset.create({
      data: {
        propertyId,
          name,
          category,
          purchaseDate,
          purchaseCost: cost,
          salvageValue: salvage,
          usefulLifeYears: lifeYears,
          depreciationMethod,
          accumulatedDepreciation: 0,
          bookValue: Math.round(bookValue * 100) / 100,
          depreciationRate: Math.round(depreciationRate * 1000) / 1000,
          location: location || null,
          glAccountId: glAccountId || null,
          notes: notes || null,
          status: 'active',
        },
      }),
    )

    afterMutation('maintenance')
    broadcastEvent('fixed-asset:created', asset)
    return NextResponse.json({ asset }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fixed assets API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create fixed asset', 500, msg.substring(0, 300))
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
    const { id, action, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    // Verify asset exists
    const existing = await db.fixedAsset.findFirst({ where: { id, propertyId } })
    if (!existing) {
      return cachedError('Fixed asset not found', 404)
    }

    if (action === 'dispose') {
      // Record disposal
      const disposalValue = parseFloat(data.disposalValue) || 0
      const disposalDate = data.disposalDate || new Date().toISOString().split('T')[0]
      const bookValueAtDisposal = existing.bookValue
      const gainLoss = disposalValue - bookValueAtDisposal

      // Update asset status
      const updatedAsset = await withRetry(() =>
        db.fixedAsset.update({
          where: { id },
          data: {
            status: 'disposed',
            disposedAt: new Date(),
            disposalValue,
          },
        }),
      )

      // Create AssetDisposal record
      const disposal = await withRetry(() =>
        db.assetDisposal.create({
      data: {
        propertyId,
            assetId: id,
            disposalDate,
            disposalValue,
            bookValueAtDisposal,
            gainLoss: Math.round(gainLoss * 100) / 100,
            reason: data.reason || null,
          },
        }),
      )

      afterMutation('maintenance')
      broadcastEvent('fixed-asset:disposed', { asset: updatedAsset, disposal })
      return NextResponse.json({ asset: updatedAsset, disposal }, { headers: clearCacheHeaders() })
    }

    // General update
    const updateData: Prisma.FixedAssetUpdateInput = {
      name: data.name ?? undefined,
      category: data.category ?? undefined,
      location: data.location ?? undefined,
      purchaseCost: data.purchaseCost !== undefined ? parseFloat(data.purchaseCost) : undefined,
      salvageValue: data.salvageValue !== undefined ? parseFloat(data.salvageValue) : undefined,
      usefulLifeYears: data.usefulLifeYears !== undefined ? parseInt(data.usefulLifeYears) : undefined,
      depreciationMethod: data.depreciationMethod ?? undefined,
      accumulatedDepreciation: data.accumulatedDepreciation !== undefined ? parseFloat(data.accumulatedDepreciation) : undefined,
      bookValue: data.bookValue !== undefined ? parseFloat(data.bookValue) : undefined,
      depreciationRate: data.depreciationRate !== undefined ? parseFloat(data.depreciationRate) : undefined,
      glAccountId: data.glAccountId ?? undefined,
      status: data.status ?? undefined,
      notes: data.notes ?? undefined,
    }

    const asset = await withRetry(() =>
      db.fixedAsset.update({
        where: { id },
        data: updateData,
      }),
    )

    afterMutation('maintenance')
    broadcastEvent('fixed-asset:updated', asset)
    return NextResponse.json({ asset }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Fixed assets API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update fixed asset', 500, msg.substring(0, 300))
  }
}
