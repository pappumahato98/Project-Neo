import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { broadcastEvent } from '@/lib/broadcast'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/security-events — List security events (admin-only, no propertyId filter)
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type')
    const level = searchParams.get('level')
    const userId = searchParams.get('userId')
    const limit = parseInt(searchParams.get('limit') || '50', 10)

    const where: Record<string, unknown> = {}
    if (type) where.type = type
    if (level) where.level = level
    if (userId) where.userId = userId

    const items = await db.securityEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    const total = await db.securityEvent.count({ where })

    return cachedJson({ items, total }, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('SecurityEvents GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch security events', 500, msg.substring(0, 300))
  }
}

// POST /api/security-events — Create a security event (admin-only, no propertyId)
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    const body = await request.json()
    const { type, level, userId, email, ipAddress, userAgent, path, method, details } = body

    if (!type) {
      return cachedError('type is required', 400)
    }

    const item = await db.securityEvent.create({
      data: {
        type,
        level: level || 'info',
        userId: userId || null,
        email: email || null,
        ipAddress: ipAddress || null,
        userAgent: userAgent || null,
        path: path || null,
        method: method || null,
        details: details || null,
      },
    })

    broadcastEvent('securityEvent:created', item)
    return NextResponse.json(item, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('SecurityEvents POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create security event', 500, msg.substring(0, 300))
  }
}
