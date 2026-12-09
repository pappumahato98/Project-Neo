import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { serviceFetch, findService } from '@/lib/microservices'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Notifications API — the browser's authenticated proxy to the
 * notification-service mini-service (port 3005).
 *
 * The service owns the notification feed (audience routing, per-user
 * read state, restart-safe snapshot). Browsers never talk to it
 * directly — this route forwards the user's identity (userId + role,
 * resolved from the session, never client-supplied) with the internal
 * secret.
 *
 *   GET  /api/notifications?limit=40&unreadOnly=true
 *   POST /api/notifications { op: 'read', ids: string[] | 'all' }
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const svc = findService('notification-service')
  if (!svc) return NextResponse.json({ error: 'Notification service not configured' }, { status: 500, headers: NO_STORE })

  const propertyId = request.headers.get('x-property-id')
  if (!propertyId) {
    return NextResponse.json({ error: 'x-property-id header is required' }, { status: 400, headers: NO_STORE })
  }

  const { searchParams } = new URL(request.url)
  const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') ?? 40) || 40))
  const unreadOnly = searchParams.get('unreadOnly') === 'true'

  const r = await serviceFetch<Record<string, unknown>>(
    svc,
    `/notifications?propertyId=${encodeURIComponent(propertyId)}&userId=${encodeURIComponent(auth.user.userId)}&role=${encodeURIComponent(auth.user.role)}&limit=${limit}${unreadOnly ? '&unreadOnly=true' : ''}`,
  )
  if (!r.ok || !r.data) {
    // Service down — degrade to an empty feed (the bell keeps working
    // from its in-memory store; live socket events still flow if the
    // realtime bus is up).
    return NextResponse.json(
      { notifications: [], total: 0, unreadCount: 0, degraded: true },
      { headers: NO_STORE },
    )
  }
  return NextResponse.json(r.data, { headers: NO_STORE })
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const svc = findService('notification-service')
  if (!svc) return NextResponse.json({ error: 'Notification service not configured' }, { status: 500, headers: NO_STORE })

  const propertyId = request.headers.get('x-property-id')
  if (!propertyId) {
    return NextResponse.json({ error: 'x-property-id header is required' }, { status: 400, headers: NO_STORE })
  }

  let body: { op?: string; ids?: unknown }
  try {
    body = (await request.json()) as { op?: string; ids?: unknown }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE })
  }

  if (body.op !== 'read') {
    return NextResponse.json({ error: 'Unknown op' }, { status: 400, headers: NO_STORE })
  }

  const ids =
    body.ids === 'all'
      ? 'all'
      : Array.isArray(body.ids)
        ? body.ids.slice(0, 200).map((x) => String(x).slice(0, 64))
        : []

  const r = await serviceFetch(svc, '/read', {
    method: 'POST',
    body: JSON.stringify({ propertyId, userId: auth.user.userId, role: auth.user.role, ids }),
  })
  if (!r.ok) {
    return NextResponse.json({ error: 'Notification service unreachable' }, { status: 502, headers: NO_STORE })
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
