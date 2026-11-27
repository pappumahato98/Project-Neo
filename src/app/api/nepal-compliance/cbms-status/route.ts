import { NextRequest, NextResponse } from 'next/server'
import { validateCBMSSettings, syncFailedInvoices } from '@/lib/nepal-compliance/cbms'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { resolvePropertyId } from '@/lib/db'
import { broadcast } from '@/lib/realtime-broadcast'

// ─── GET: CBMS configuration status and recent sync results ──────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  // SECURITY FIX (M-1): previously unauthenticated — leaked which CBMS
  // (Nepal tax-portal) credential fields are configured (config recon).
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const validation = await validateCBMSSettings()

    return cachedJson({
      configured: validation.configured,
      missingFields: validation.missingFields,
      enabled: validation.configured,
      lastSyncAt: null,
      status: validation.configured ? 'ready' : 'not_configured',
    }, request, { tier: 'long' })
  } catch (error) {
    console.error('[cbms-status] GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to retrieve CBMS status.', 500, msg.substring(0, 300))
  }
}

// ─── POST: Manually trigger CBMS sync for failed invoices ───────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'manager', 'gm'])
    if (auth instanceof NextResponse) return auth

    const result = await syncFailedInvoices()

    // REALTIME (Thread B): a manual CBMS sync re-queues invoices — push
    // `nepal-compliance:changed` so every connected browser's Nepal ERP
    // views (sync status, VAT registers, overview) refetch instantly.
    try {
      const propertyId = await resolvePropertyId(request)
      void broadcast('nepal-compliance:changed', {
        propertyId,
        reason: 'cbms-sync',
        queuedCount: result.count,
      })
    } catch {
      // No resolvable property — skip the push
    }

    return NextResponse.json({
      success: result.queued,
      message: result.queued
        ? `Queued ${result.count} invoices for CBMS sync.`
        : 'No pending invoices found for sync.',
      queuedCount: result.count,
    }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('[cbms-status] POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to trigger CBMS sync.', 500, msg.substring(0, 300))
  }
}
