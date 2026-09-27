import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { clearCacheHeaders } from '@/lib/api-response'

export async function DELETE(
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
