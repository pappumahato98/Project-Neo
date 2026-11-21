import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { getAuditLog, type AuditDocType } from '@/lib/nepal-compliance/audit-trail'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET: Paginated audit log entries ─────────────────────────────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = request.nextUrl

    const entityType = searchParams.get('entityType') ?? undefined
    const entityId = searchParams.get('entityId') ?? undefined
    const userId = searchParams.get('userId') ?? undefined
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const limitParam = searchParams.get('limit')
    const offsetParam = searchParams.get('offset')

    const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 100, 1), 500) : 100
    const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0

    const fromDate = from ? new Date(from) : undefined
    const toDate = to ? new Date(to) : undefined

    if (fromDate && isNaN(fromDate.getTime())) {
      return cachedError('Invalid date format for "from". Use YYYY-MM-DD.', 400)
    }

    if (toDate && isNaN(toDate.getTime())) {
      return cachedError('Invalid date format for "to". Use YYYY-MM-DD.', 400)
    }

    const entries = await getAuditLog({
      userId,
      docType: entityType as AuditDocType,
      docId: entityId,
      fromDate,
      toDate,
      limit,
      offset,
    })

    return cachedJson({
      entries,
      pagination: { limit, offset },
    }, request, { tier: 'long' })
  } catch (error) {
    console.error('[audit-log] GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to retrieve audit log.', 500, msg.substring(0, 300))
  }
}
