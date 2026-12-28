import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { findNameClash } from '@/lib/dedupe'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const item = await db.inventoryItem.findUnique({ where: { id } })

    if (!item) {
      return cachedError('Inventory item not found', 404)
    }
    if (item.propertyId !== propertyId) {
      return cachedError('Inventory item not found', 404)
    }

    return cachedJson({ item }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Inventory Item GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch inventory item', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

/** case/space-insensitive "did the name actually change" — skipping the
 *  sibling scan when the name is untouched keeps the common stock-count
 *  edit path free of extra queries. */
function nameDiffers(next: string, current: string): boolean {
  const k = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  return k(next) !== k(current)
}

async function PATCHHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()

    // Verify item belongs to this property
    const existing = await db.inventoryItem.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Inventory item not found', 404)
    }

    // ── Duplicate block (user request): renaming an item to another
    //    product's name is rejected the same way as creating a dup. ──
    if (body.name) {
      const newName = String(body.name).trim()
      if (nameDiffers(newName, existing.name)) {
        const siblings = await withRetry(() =>
          db.inventoryItem.findMany({
            where: { propertyId },
            select: { id: true, name: true },
            take: 5000,
            orderBy: { createdAt: 'desc' },
          }),
        )
        const clash = findNameClash(siblings, newName, id)
        if (clash) {
          return cachedError(
            `An item named "${clash.name}" already exists in inventory — products cannot be duplicated by name`,
            409,
          )
        }
      }
    }

    const data: Record<string, unknown> = {}
    if (body.name) data.name = body.name
    if (body.category) data.category = body.category
    if (body.unit) data.unit = body.unit
    if (body.currentStock !== undefined) data.currentStock = body.currentStock
    if (body.reorderPoint !== undefined) data.reorderPoint = body.reorderPoint
    if (body.unitCost !== undefined) data.unitCost = body.unitCost
    if (body.supplier !== undefined) data.supplier = body.supplier
    if (body.location !== undefined) data.location = body.location
    if (body.minStock !== undefined) data.minStock = body.minStock
    if (body.maxStock !== undefined) data.maxStock = body.maxStock
    if (body.barcode !== undefined) data.barcode = body.barcode || null
    if (body.active !== undefined) data.active = body.active

    // Ledger integrity: when currentStock is edited directly on the item we
    // still record a StockMovement (type "adjustment") so the movement feed
    // and the material report opening/closing math never silently drift.
    const stockDelta =
      body.currentStock !== undefined
        ? Number(body.currentStock) - existing.currentStock
        : 0

    const item = await withRetry(() =>
      db.inventoryItem.update({
        where: { id },
        data,
      }),
    )

    if (stockDelta !== 0) {
      await db.stockMovement.create({
        data: {
          propertyId,
          inventoryItemId: id,
          type: 'adjustment',
          quantity: stockDelta,
          reference: id,
          notes: `Stock corrected from item edit (${existing.currentStock} → ${Number(body.currentStock)})`,
        },
      })
    }

    afterMutation('inventory')
    broadcastEvent('inventory:updated', item)
    return NextResponse.json({ item }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Inventory Item PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update inventory item', 500, msg.substring(0, 300))
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const existing = await db.inventoryItem.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Inventory item not found', 404)
    }
    await withRetry(() => db.inventoryItem.delete({ where: { id } }))
    afterMutation('inventory')
    broadcastEvent('inventory:deleted', { id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Inventory Item DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete inventory item', 500, msg.substring(0, 300))
  }
}
