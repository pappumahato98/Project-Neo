import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { clearCacheHeaders } from '@/lib/api-response'

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { roomTypeId, date, restrictionType, value, reason } = body

    if (!roomTypeId || !date || !restrictionType) {
      return NextResponse.json(
        { error: 'Missing required fields: roomTypeId, date, restrictionType' },
        { status: 400 },
      )
    }

    const restriction = await withRetry(() =>
      db.roomRestriction.create({
        data: {
          propertyId,
          roomTypeId,
          date: new Date(date),
          restrictionType,
          value: value ?? null,
          reason: reason || null,
        },
        include: { roomType: { select: { id: true, name: true, code: true } } },
      }),
    )

    afterMutation('rooms')
    return NextResponse.json({ restriction }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Create restriction error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Failed to create restriction', detail: msg.substring(0, 300) }, { status: 500 })
  }
}
