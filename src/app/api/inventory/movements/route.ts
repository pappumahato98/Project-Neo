import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import type { Prisma } from '@prisma/client'
import { withModuleResilience } from '@/lib/resilience/guard'
import { healAndRetry } from '@/lib/schema-heal'

// ─── Stock movements — list + single manual posting ────────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const itemId = searchParams.get('itemId')
    const type = searchParams.get('type')
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(500, Math.max(1, parseInt(searchParams.get('pageSize') || '50', 10)))

    const where: Prisma.StockMovementWhereInput = { inventoryItem: { propertyId } }

    if (itemId) where.inventoryItemId = itemId
    if (type) where.type = type
    if (startDate || endDate) {
      where.createdAt = {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate ? { lte: new Date(endDate) } : {}),
      }
    }

    const [movements, total] = await Promise.all([
      db.stockMovement.findMany({
        where,
        include: {
          inventoryItem: {
            select: { id: true, name: true, category: true, unit: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.stockMovement.count({ where }),
    ])

    return cachedJson({
      movements,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stock Movements GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch stock movements', 500, msg.substring(0, 300))
  }
}

// ─── POST — Create a stock movement (manual adjustment) ────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { inventoryItemId, type, quantity, reference, notes } = body

    if (!inventoryItemId || !type || quantity === undefined || quantity === null) {
      return cachedError('inventoryItemId, type, and quantity are required', 400)
    }

    const invItem = await db.inventoryItem.findUnique({ where: { id: inventoryItemId } })
    if (!invItem) {
      return cachedError('Inventory item not found', 404)
    }
    if (invItem.propertyId !== propertyId) {
      return cachedError('Inventory item not found', 404)
    }

    // Create the movement record — healAndRetry closes the SQLSTATE 22P03
    // binary-bind failure class (drifted column type on production
    // Supabase, observed on StockMovement.quantity) by repairing the
    // column type and re-running the insert.
    const movement = await healAndRetry(
      () => db.stockMovement.create({
        data: {
          propertyId,
          inventoryItemId,
          type,
          quantity: Number(quantity),
          reference: reference || null,
          notes: notes || null,
        },
      }),
      ['StockMovement'],
    )

    // Update inventory stock
    const qty = Number(quantity)
    await db.inventoryItem.update({
      where: { id: inventoryItemId },
      data: {
        currentStock: qty >= 0
          ? { increment: qty }
          : { decrement: Math.abs(qty) },
      },
    })

    afterMutation('inventory')
    broadcastEvent('inventory:movement_created', movement)
    return NextResponse.json({ movement }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Stock Movements POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create stock movement', 500, msg.substring(0, 300))
  }
}
