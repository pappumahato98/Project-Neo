import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Helpers ────────────────────────────────────────────────────────

function computeTier(points: number): string {
  if (points >= 1500) return 'platinum'
  if (points >= 500) return 'gold'
  if (points >= 100) return 'silver'
  return 'none'
}

// ─── GET: List Loyalty Transactions ──────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const guestId = searchParams.get('guestId')

    const data = await getOrSet(
      propertyCacheKey(`loyalty:list:${guestId || ''}`, propertyId),
      async () => {
        const where: Prisma.LoyaltyTransactionWhereInput = { propertyId }
        if (guestId) where.guestId = guestId

        const transactions = await db.loyaltyTransaction.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }],
          include: {
            guest: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                loyaltyPoints: true,
                loyaltyTier: true,
              },
            },
          },
          take: 200,
        })

        // Summary stats
        const totalEarned = transactions
          .filter(t => t.type === 'earn')
          .reduce((s, t) => s + t.points, 0)
        const totalRedeemed = transactions
          .filter(t => t.type === 'redeem')
          .reduce((s, t) => s + Math.abs(t.points), 0)
        const totalAdjusted = transactions
          .filter(t => t.type === 'adjust')
          .reduce((s, t) => s + t.points, 0)
        const totalExpired = transactions
          .filter(t => t.type === 'expire')
          .reduce((s, t) => s + Math.abs(t.points), 0)

        // Unique guests in result
        const guestMap = new Map<string, { id: string; firstName: string; lastName: string; loyaltyPoints: number; loyaltyTier: string }>()
        for (const t of transactions) {
          if (!guestMap.has(t.guest.id)) {
            guestMap.set(t.guest.id, {
              id: t.guest.id,
              firstName: t.guest.firstName,
              lastName: t.guest.lastName,
              loyaltyPoints: t.guest.loyaltyPoints,
              loyaltyTier: t.guest.loyaltyTier,
            })
          }
        }

        return {
          transactions,
          stats: {
            totalTransactions: transactions.length,
            totalEarned,
            totalRedeemed,
            totalAdjusted,
            totalExpired,
            netPoints: totalEarned - totalRedeemed + totalAdjusted - totalExpired,
            uniqueGuests: guestMap.size,
            guests: Array.from(guestMap.values()),
          },
        }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Loyalty API GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch loyalty transactions', 500, msg.substring(0, 300))
  }
}

// ─── POST: Create Loyalty Transaction ────────────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)
    const { guestId, type, points, description, reference, createdBy } = body

    // Validate required fields
    if (!guestId) {
      return cachedError('Missing required field: guestId', 400)
    }
    if (!type) {
      return cachedError('Missing required field: type', 400)
    }

    const validTypes = ['earn', 'redeem', 'adjust', 'expire']
    if (!validTypes.includes(type)) {
      return cachedError('Invalid type. Must be earn, redeem, adjust, or expire', 400)
    }

    if (points === undefined || points === null || typeof points !== 'number') {
      return cachedError('Missing or invalid field: points (must be a number)', 400)
    }

    // Validate points sign convention
    if (type === 'earn' && points <= 0) {
      return cachedError('Earn transactions must have positive points', 400)
    }
    if (type === 'redeem' && points >= 0) {
      return cachedError('Redeem transactions must have negative points', 400)
    }

    // Check guest exists
    const guest = await db.guest.findUnique({ where: { id: guestId } })
    if (!guest) {
      return cachedError('Guest not found', 404)
    }

    // For redeem: check guest has enough points
    if (type === 'redeem') {
      const redeemAmount = Math.abs(points)
      if (guest.loyaltyPoints < redeemAmount) {
        return cachedError(
          `Insufficient loyalty points. Guest has ${guest.loyaltyPoints} points, attempted to redeem ${redeemAmount}`,
          400,
        )
      }
    }

    // Create the transaction
    const record = await db.loyaltyTransaction.create({
      data: {
        propertyId,
        guestId,
        type,
        points,
        description: description || null,
        reference: reference || null,
        createdBy: createdBy || null,
      },
      include: {
        guest: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            loyaltyPoints: true,
            loyaltyTier: true,
          },
        },
      },
    })

    // Update guest loyalty points and tier
    const newPoints = type === 'earn'
      ? guest.loyaltyPoints + points
      : type === 'redeem'
        ? guest.loyaltyPoints + points // points is negative for redeem
        : type === 'adjust'
          ? guest.loyaltyPoints + points
          : type === 'expire'
            ? guest.loyaltyPoints + points // points is negative for expire
            : guest.loyaltyPoints

    const safePoints = Math.max(0, newPoints)
    const newTier = computeTier(safePoints)

    await db.guest.update({
      where: { id: guestId },
      data: {
        loyaltyPoints: safePoints,
        loyaltyTier: newTier,
      },
    })

    afterMutation('guests')
    broadcastEvent('loyalty:created', record)
    return NextResponse.json(record, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Loyalty API POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create loyalty transaction', 500, msg.substring(0, 300))
  }
}
