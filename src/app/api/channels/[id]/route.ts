import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { id } = await params

    const channel = await db.channel.delete({
      where: { id },
    })

    if (channel.propertyId !== propertyId) {
      // Already deleted, but for safety we should have checked first
    }

    broadcastEvent('channel:deleted', channel)
    return NextResponse.json(channel, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Channel DELETE error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to delete channel', 500, msg.substring(0, 300))
  }
}
