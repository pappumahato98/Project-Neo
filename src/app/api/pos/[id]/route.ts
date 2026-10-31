import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { notifyPosChanged } from '@/lib/realtime-broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { getSettingsMap } from '@/lib/cache'

// ─── GET — Fetch single POS order ──────────────────────────────
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const order = await db.posOrder.findUnique({
      where: { id },
      include: {
        items: { include: { menuItem: true } },
        outlet: true,
      },
    })
    if (!order) {
      return cachedError('Order not found', 404)
    }
    if (order.propertyId !== propertyId) {
      return cachedError('Order not found', 404)
    }
    // noCache — order state changes must always be reflected
    return cachedJson({ order }, request, { noCache: true })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('POS Order GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch order', 500, msg.substring(0, 300))
  }
}

// ─── PATCH — Update order, including void/refund actions ───────
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params
    const body = await request.json()
    const { action, reason } = body

    // ── Void Order ───────────────────────────────────────────────
    if (action === 'void') {
      if (!reason || reason.trim().length === 0) {
        return cachedError('Void reason is required', 400)
      }

      const existingOrder = await db.posOrder.findUnique({
        where: { id },
        include: { items: { include: { menuItem: true } } },
      })
      if (!existingOrder) {
        return cachedError('Order not found', 404)
      }
      if (existingOrder.propertyId !== propertyId) {
        return cachedError('Order not found', 404)
      }
      if (existingOrder.status === 'voided') {
        return cachedError('Order is already voided', 400)
      }
      if (existingOrder.status === 'refunded') {
        return cachedError('Cannot void a refunded order', 400)
      }

      // Restore inventory stock for each non-voided order item
      for (const orderItem of existingOrder.items) {
        if (orderItem.status === 'voided') continue
        const menuItemName = orderItem.menuItem?.name || ''
        if (!menuItemName) continue

        const invItem = await db.inventoryItem.findFirst({
          where: { name: { equals: menuItemName }, active: true },
        })
        if (!invItem) continue

        // Restore stock
        await db.inventoryItem.update({
          where: { id: invItem.id },
          data: { currentStock: { increment: orderItem.quantity } },
        })
        // Create audit trail
        await db.stockMovement.create({
          data: {
            inventoryItemId: invItem.id,
            type: 'void',
            quantity: orderItem.quantity,
            reference: id,
            notes: `Void — ${menuItemName} restored (order ${id.slice(-8)}, reason: ${reason.trim().substring(0, 100)})`,
          },
        })
      }

      const updated = await db.posOrder.update({
        where: { id },
        data: {
          status: 'voided',
          voidedAt: new Date(),
          voidReason: reason.trim(),
        },
      })

      afterMutation('pos')
      afterMutation('inventory')
      notifyPosChanged(propertyId, 'void_order', { orderId: id, reason })
      return NextResponse.json({ order: updated }, { headers: clearCacheHeaders() })
    }

    // ── Refund Order ─────────────────────────────────────────────
    if (action === 'refund') {
      if (!reason || reason.trim().length === 0) {
        return cachedError('Refund reason is required', 400)
      }

      const existingOrder = await db.posOrder.findUnique({
        where: { id },
        include: { items: { include: { menuItem: true } } },
      })
      if (!existingOrder) {
        return cachedError('Order not found', 404)
      }
      if (existingOrder.propertyId !== propertyId) {
        return cachedError('Order not found', 404)
      }
      if (existingOrder.status !== 'closed' && existingOrder.paymentStatus !== 'paid') {
        return cachedError('Only paid/closed orders can be refunded', 400)
      }

      // Restore inventory stock for each non-voided order item
      for (const orderItem of existingOrder.items) {
        if (orderItem.status === 'voided') continue
        const menuItemName = orderItem.menuItem?.name || ''
        if (!menuItemName) continue

        const invItem = await db.inventoryItem.findFirst({
          where: { name: { equals: menuItemName }, active: true },
        })
        if (!invItem) continue

        // Restore stock
        await db.inventoryItem.update({
          where: { id: invItem.id },
          data: { currentStock: { increment: orderItem.quantity } },
        })
        // Create audit trail
        await db.stockMovement.create({
          data: {
            inventoryItemId: invItem.id,
            type: 'return',
            quantity: orderItem.quantity,
            reference: id,
            notes: `Refund — ${menuItemName} restored (order ${id.slice(-8)}, reason: ${reason.trim().substring(0, 100)})`,
          },
        })
      }

      // If order was charged to a room (folioId), create a credit on the folio
      if (existingOrder.folioId) {
        const sMap = await getSettingsMap()
        const taxRateDecimal = ((sMap.taxRate as number) || NEPAL_VAT_RATE) / 100
        const refundAmount = existingOrder.totalAmount
        const taxAmt = existingOrder.taxAmount || 0

        // Create a negative folio transaction (credit)
        await db.folioTransaction.create({
          data: {
            folioId: existingOrder.folioId,
            transactionType: 'f_and_b',
            description: `Refund — Order ${id.slice(-8)}`,
            amount: -refundAmount,
            taxAmount: -taxAmt,
            totalAmount: -(refundAmount + taxAmt),
            quantity: 1,
            outlet: 'Refund',
            postedBy: auth ? `${auth.user.firstName} ${auth.user.lastName}` : 'System',
          },
        })

        // Recalculate folio balance
        const [allCharges, allPayments] = await Promise.all([
          db.folioTransaction.findMany({ where: { folioId: existingOrder.folioId }, select: { totalAmount: true } }),
          db.folioPayment.findMany({ where: { folioId: existingOrder.folioId }, select: { amount: true } }),
        ])
        const newBalance = allCharges.reduce((s: number, c: { totalAmount: number }) => s + c.totalAmount, 0) - allPayments.reduce((s: number, p: { amount: number }) => s + p.amount, 0)
        await db.folio.update({
          where: { id: existingOrder.folioId },
          data: { balance: newBalance },
        })
        afterMutation('folio')
      }

      const updated = await db.posOrder.update({
        where: { id },
        data: {
          status: 'refunded',
          paymentStatus: 'refunded',
          refundedAt: new Date(),
          refundReason: reason.trim(),
        },
      })

      afterMutation('pos')
      afterMutation('inventory')
      notifyPosChanged(propertyId, 'refund_order', { orderId: id, reason })
      return NextResponse.json({ order: updated }, { headers: clearCacheHeaders() })
    }

    // ── Generic status update ────────────────────────────────────
    if (body.status) {
      const updated = await withRetry(() =>
        db.posOrder.update({
          where: { id },
          data: { status: body.status },
        }),
      )
      afterMutation('pos')
      notifyPosChanged(propertyId, 'update_order_status', { orderId: id, status: body.status })
      return NextResponse.json({ order: updated }, { headers: clearCacheHeaders() })
    }

    return cachedError('Unknown action. Supported: void, refund, or provide status', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('POS Order PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update order', 500, msg.substring(0, 300))
  }
}

// ─── DELETE — Delete POS order ────────────────────────────────
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const existing = await db.posOrder.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return cachedError('Order not found', 404)
    }

    // Only allow deleting orders that are not in an active state
    const nonDeletableStatuses = ['open', 'in_progress']
    if (nonDeletableStatuses.includes(existing.status)) {
      return cachedError('Cannot delete an active order. Void or close it first.', 400)
    }

    await db.posOrder.delete({ where: { id } })

    afterMutation('pos')
    notifyPosChanged(propertyId, 'delete_order', { orderId: id })
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('POS Order DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete order', 500, msg.substring(0, 300))
  }
}
