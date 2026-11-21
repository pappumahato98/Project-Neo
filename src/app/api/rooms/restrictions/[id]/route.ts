import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const body = await req.json()
    const propertyId = await resolvePropertyId(req)
    const existing = await db.roomRestriction.findFirst({ where: { id, propertyId } })
    if (!existing) return NextResponse.json({ error: 'Restriction not found' }, { status: 404 })
    const updateData: Record<string, unknown> = {}
    for (const field of ['restrictionType', 'value', 'reason']) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }
    const updated = await withRetry(() => db.roomRestriction.update({ where: { id }, data: updateData }))
    afterMutation('rooms')
    return NextResponse.json({ restriction: updated }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Update restriction error:', error)
    return NextResponse.json({ error: 'Failed to update restriction' }, { status: 500 })
  }
}

export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    const propertyId = await resolvePropertyId(request)

    const restriction = await db.roomRestriction.findUnique({ where: { id } })
    if (!restriction || restriction.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Restriction not found' }, { status: 404 })
    }

    await withRetry(() => db.roomRestriction.delete({ where: { id } }))
    afterMutation('rooms')
    return NextResponse.json({ success: true }, { headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Delete restriction error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Failed to delete restriction', detail: msg.substring(0, 300) }, { status: 500 })
  }
}
