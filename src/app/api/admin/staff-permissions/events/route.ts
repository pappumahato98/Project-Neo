/**
 * SSE Endpoint for Real-time Permission Change Notifications
 *
 * GET /api/admin/staff-permissions/events
 *
 * Clients connect to this endpoint and receive a stream of
 * Server-Sent Events whenever staff permissions are updated or reset.
 * Includes a brief replay of recent events on connect.
 */

import { NextRequest, NextResponse } from 'next/server'
import { onPermissionEvent, getRecentPermissionEvents, getListenerCount } from '@/lib/permission-event-bus'
import { requireAuth } from '@/lib/security/auth-helpers'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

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
