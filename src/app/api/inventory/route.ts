import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { findNameClash } from '@/lib/dedupe'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const barcode = searchParams.get('barcode')
    const scan = searchParams.get('scan')

    // Scan mode: look up single item by barcode
    if (scan) {
      const item = await db.inventoryItem.findUnique({
        where: { barcode: scan },
      })
      if (!item) {
        return cachedJson({ item: null, found: false }, request, { tier: 'short' })
      }
      if (item.propertyId !== propertyId) {
        return cachedJson({ item: null, found: false }, request, { tier: 'short' })
      }
      return cachedJson({ item, found: true }, request, { tier: 'short' })
    }

    // Barcode search: filter by barcode
    const where: Prisma.InventoryItemWhereInput = { propertyId }

    if (category) where.category = category
    if (barcode) where.barcode = barcode

    const items = await db.inventoryItem.findMany({
      where,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      take: 500,
    })

    const total = await db.inventoryItem.count({ where })

    // Low stock alerts
    const lowStockItems = items.filter((item) => item.currentStock <= item.reorderPoint)

    // Category breakdown
    const categories = [...new Set(items.map((i) => i.category))]

    const totalValue = items.reduce((sum, item) => sum + item.currentStock * item.unitCost, 0)

    return cachedJson({
      items,
      total,
      categories,
      lowStockItems,
      totalValue,
    }, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Inventory API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch inventory', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const propertyId = await resolvePropertyId(request)

    // ── Duplicate block (user request): no two products (inventory
    //    items) may share the same name within a property. Compared
    //    case-insensitively with collapsed whitespace. ──
    const newName = String(body.name ?? '').trim()
    if (newName) {
      const siblings = await withRetry(() =>
        db.inventoryItem.findMany({
          where: { propertyId },
          select: { id: true, name: true },
          take: 5000,
          orderBy: { createdAt: 'desc' },
        }),
      )
      const clash = findNameClash(siblings, newName)
      if (clash) {
        return cachedError(
          `An item named "${clash.name}" already exists in inventory — products cannot be duplicated by name`,
          409,
        )
      }
    }

    const item = await withRetry(() =>
      db.inventoryItem.create({
        data: {
          propertyId,
          name: body.name,
          category: body.category || '',
          unit: body.unit || 'piece',
          currentStock: body.currentStock || 0,
          reorderPoint: body.reorderPoint || 0,
          unitCost: body.unitCost || 0,
          supplier: body.supplier || null,
          location: body.location || null,
          minStock: body.minStock || 0,
          maxStock: body.maxStock || 0,
          barcode: body.barcode || null,
          active: body.active !== false,
        },
      }),
    )

    afterMutation('inventory')
    broadcastEvent('inventory:created', item)
    return NextResponse.json({ item }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Inventory POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create inventory item', 500, msg.substring(0, 300))
  }
}
