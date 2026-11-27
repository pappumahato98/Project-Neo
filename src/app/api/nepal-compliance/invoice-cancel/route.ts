import { NextRequest, NextResponse } from 'next/server'
import { cancelInvoice } from '@/lib/nepal-compliance/invoice-rules'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { resolvePropertyId } from '@/lib/db'
import { broadcast } from '@/lib/realtime-broadcast'

// ─── POST: Cancel an invoice (IRD-compliant, no deletion) ──────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'manager', 'gm'])
    if (auth instanceof NextResponse) return auth

    const body = await request.json()
    const { invoiceId, reason } = body as {
      invoiceId?: string
      reason?: string
    }

    if (!invoiceId || typeof invoiceId !== 'string') {
      return cachedError('invoiceId is required.', 400)
    }

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return cachedError('reason is required and must be a non-empty string.', 400)
    }

    const ipAddress = getClientIp(request)
    const userName = `${auth.user.firstName} ${auth.user.lastName}`

    const result = await cancelInvoice(
      invoiceId,
      reason,
      auth.user.userId,
      userName,
      ipAddress,
    )

    if (!result.success) {
      return cachedError(result.message, 400)
    }

    // REALTIME (Thread B): an IRD-compliant cancellation changes the VAT
    // registers, the compliance audit trail and the overview KPIs. Push
    // `nepal-compliance:changed` through the realtime bus so every
    // connected browser's Nepal ERP views refetch instantly (see
    // use-module-sync-realtime.ts).
    try {
      const propertyId = await resolvePropertyId(request)
      void broadcast('nepal-compliance:changed', {
        propertyId,
        reason: 'invoice-cancelled',
        invoiceId,
      })
    } catch {
      // No resolvable property — skip the push; readers refetch on focus
    }

    return NextResponse.json({ success: true, message: result.message }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('[invoice-cancel] POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to cancel invoice.', 500, msg.substring(0, 300))
  }
}
