import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postDepreciationRun } from '@/lib/accounting/auto-post'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET: List depreciation entries with filters
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const period = searchParams.get('period')
    const assetId = searchParams.get('assetId')

    const where: { propertyId?: string; period?: string; assetId?: string } = { propertyId }
    if (period) where.period = period
    if (assetId) where.assetId = assetId

    const entries = await db.depreciationEntry.findMany({
      where,
      include: {
        asset: {
          select: {
            id: true,
            name: true,
            category: true,
            purchaseCost: true,
            accumulatedDepreciation: true,
            bookValue: true,
            depreciationMethod: true,
          },
        },
      },
      orderBy: [{ period: 'desc' }, { asset: { name: 'asc' } }],
      take: 500,
    })

    // Summary stats
    const totalDepreciation = entries.reduce((s, e) => s + e.amount, 0)
    const uniqueAssets = new Set(entries.map((e) => e.assetId)).size
    const periods = [...new Set(entries.map((e) => e.period))].sort().reverse()

    return cachedJson(
      {
        entries: entries.map((e) => ({
          id: e.id,
          assetId: e.assetId,
          asset: e.asset,
          period: e.period,
          amount: e.amount,
          method: e.method,
          bookValueBefore: e.bookValueBefore,
          bookValueAfter: e.bookValueAfter,
          createdAt: e.createdAt.toISOString(),
        })),
        stats: {
          totalEntries: entries.length,
          totalDepreciation: Math.round(totalDepreciation * 100) / 100,
          uniqueAssets,
          periods,
        },
      },
      request,
      { tier: 'short' },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Depreciation GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch depreciation entries', 500, msg.substring(0, 300))
  }
}

// POST: Calculate and post depreciation for a given period
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { period } = body

    if (!period || !/^\d{4}-\d{2}$/.test(period)) {
      return cachedError('period is required in "YYYY-MM" format', 400)
    }

    // Get all active assets
    const assets = await db.fixedAsset.findMany({
      where: { propertyId, status: 'active' },
    })

    if (assets.length === 0) {
      return cachedError('No active assets found to depreciate', 400)
    }

    // Check which assets already have depreciation for this period
    const existingEntries = await db.depreciationEntry.findMany({
      where: { propertyId, period },
      select: { assetId: true },
    })
    const alreadyDepreciated = new Set(existingEntries.map((e) => e.assetId))

    const results: {
      assetId: string
      assetName: string
      method: string
      amount: number
      bookValueBefore: number
      bookValueAfter: number
      skipped: boolean
    }[] = []

    await db.$transaction(async (tx) => {
      for (const asset of assets) {
        if (alreadyDepreciated.has(asset.id)) {
          results.push({
            assetId: asset.id,
            assetName: asset.name,
            method: asset.depreciationMethod,
            amount: 0,
            bookValueBefore: asset.bookValue,
            bookValueAfter: asset.bookValue,
            skipped: true,
          })
          continue
        }

        const bookValueBefore = asset.bookValue
        let depreciationAmount = 0

        if (asset.depreciationMethod === 'straight_line') {
          // Straight-line: (cost - salvage) / usefulLifeYears / 12
          const usefulLifeMonths = (asset.usefulLifeYears || 5) * 12
          depreciationAmount = (asset.purchaseCost - asset.salvageValue) / usefulLifeMonths
        } else if (asset.depreciationMethod === 'declining_balance') {
          // Double declining balance: bookValue * (2 / usefulLifeYears) / 12
          const rate = asset.depreciationRate || (2 / (asset.usefulLifeYears || 5))
          depreciationAmount = (asset.bookValue * rate) / 12
        } else {
          // Units of production — simplified as straight-line fallback
          const usefulLifeMonths = (asset.usefulLifeYears || 5) * 12
          depreciationAmount = (asset.purchaseCost - asset.salvageValue) / usefulLifeMonths
        }

        // Ensure depreciation doesn't go below salvage value
        const maxDepreciation = asset.bookValue - asset.salvageValue
        if (maxDepreciation <= 0) {
          // Fully depreciated
          results.push({
            assetId: asset.id,
            assetName: asset.name,
            method: asset.depreciationMethod,
            amount: 0,
            bookValueBefore,
            bookValueAfter: bookValueBefore,
            skipped: true,
          })
          continue
        }

        depreciationAmount = Math.min(depreciationAmount, maxDepreciation)
        depreciationAmount = Math.round(depreciationAmount * 100) / 100

        const newAccumDep = asset.accumulatedDepreciation + depreciationAmount
        const newBookValue = asset.bookValue - depreciationAmount

        // Create depreciation entry
        await tx.depreciationEntry.create({
      data: {
        propertyId,
            assetId: asset.id,
            period,
            amount: depreciationAmount,
            method: asset.depreciationMethod,
            bookValueBefore,
            bookValueAfter: Math.round(newBookValue * 100) / 100,
          },
        })

        // Update asset
        await tx.fixedAsset.update({
          where: { id: asset.id },
          data: {
            accumulatedDepreciation: Math.round(newAccumDep * 100) / 100,
            netBookValue: Math.round(newBookValue * 100) / 100,
            bookValue: Math.round(newBookValue * 100) / 100,
            lastDepreciationDate: new Date(),
          },
        })

        results.push({
          assetId: asset.id,
          assetName: asset.name,
          method: asset.depreciationMethod,
          amount: depreciationAmount,
          bookValueBefore,
          bookValueAfter: Math.round(newBookValue * 100) / 100,
          skipped: false,
        })
      }
    })

    afterMutation('maintenance')
    broadcastEvent('depreciation:posted', { period, count: results.filter((r) => !r.skipped).length })

    const totalDepreciation = results.reduce((s, r) => s + r.amount, 0)

    // Post the consolidated depreciation journal to the GL (idempotent by
    // DEP-<period>) — previously schedules were computed but never journalized,
    // understating expenses on the P&L.
    const journal = await postDepreciationRun({
      period,
      totalDepreciation,
      assetCount: results.filter((r) => !r.skipped).length,
      postedBy: `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email,
      propertyId,
    })
    afterMutation('accounting')

    return NextResponse.json(
      {
        period,
        results,
        summary: {
          totalAssets: assets.length,
          depreciated: results.filter((r) => !r.skipped).length,
          skipped: results.filter((r) => r.skipped).length,
          totalDepreciation: Math.round(totalDepreciation * 100) / 100,
        },
        journal,
      },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Depreciation POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to post depreciation', 500, msg.substring(0, 300))
  }
}
