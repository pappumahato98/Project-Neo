/**
 * SSE Endpoint for Real-time Permission Change Notifications
 *
 * GET /api/admin/staff-permissions/events
 *
 * Clients connect to this endpoint and receive a stream of
 * Server-Sent Events whenever staff permissions are updated or reset.
 * Includes a brief replay of recent events on connect.
 *
 * Auth: Since EventSource cannot send custom headers, this endpoint
 * supports authentication via:
 *   1. Authorization: Bearer <token> header (standard)
 *   2. ?token=<access_token> query parameter (for EventSource)
 */

import { NextRequest, NextResponse } from 'next/server'
import { onPermissionEvent, getRecentPermissionEvents, getListenerCount } from '@/lib/permission-event-bus'
import { verifyAccessToken } from '@/lib/auth/token'
import { apiUnauthorized } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const dynamic = 'force-dynamic'

async function authenticateSSE(request: NextRequest): Promise<{ userId: string; email: string; role: string; firstName: string; lastName: string } | null> {
  // Try Authorization header first
  const authHeader = request.headers.get('authorization')
  let token: string | null = null

  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim()
  }

  // Fallback: token in query parameter (for EventSource which can't send headers)
  if (!token) {
    token = request.nextUrl.searchParams.get('token')
  }

  if (!token) return null

  try {
    const payload = await verifyAccessToken(token)
    if (!payload) return null

    // Check role
    const role = (payload as Record<string, unknown>).role as string
    if (!role || !['admin', 'gm'].includes(role)) return null

    return {
      userId: (payload as Record<string, unknown>).sub as string,
      email: (payload as Record<string, unknown>).email as string,
      role,
      firstName: (payload as Record<string, unknown>).firstName as string ?? '',
      lastName: (payload as Record<string, unknown>).lastName as string ?? '',
    }
  } catch {
    return null
  }
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const user = await authenticateSSE(request)
  if (!user) {
    return apiUnauthorized()
  }

  // Create a TransformStream for SSE
  const encoder = new TextEncoder()
  const stream = new TransformStream()
  const writer = stream.writable.getWriter()

  // Helper to send SSE messages
  const send = async (event: string, data: unknown) => {
    try {
      await writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
    } catch {
      // Client disconnected
    }
  }

  // Send initial connection message
  const recentEvents = getRecentPermissionEvents()
  await send('connected', {
    message: 'Connected to permission events stream',
    listenerCount: getListenerCount(),
    recentEventCount: recentEvents.length,
  })

  // Replay recent events (last 20)
  const replayEvents = recentEvents.slice(0, 20)
  for (const event of replayEvents) {
    await send('permission-change', event)
  }

  // Subscribe to new events
  const unsubscribe = onPermissionEvent(async (event) => {
    await send('permission-change', event)
  })

  // Handle client disconnect
  request.signal.addEventListener('abort', () => {
    unsubscribe()
    writer.close().catch(() => {})
  })

  return new NextResponse(stream.readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // Disable nginx buffering
    },
  })
}
