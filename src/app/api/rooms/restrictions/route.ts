import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, clearCacheHeaders } from '@/lib/api-response'
import type { Prisma } from '@prisma/client'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET — List room restrictions ─────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const roomTypeId = searchParams.get('roomTypeId')
    const date = searchParams.get('date')
    const restrictionType = searchParams.get('restrictionType')

    const data = await getOrSet(
      propertyCacheKey(`restrictions:${roomTypeId || ''}:${date || ''}:${restrictionType || ''}`, propertyId),
      async () => {
        const where: Prisma.RoomRestrictionWhereInput = { propertyId }
        if (roomTypeId) where.roomTypeId = roomTypeId
        if (date) where.date = new Date(date)
        if (restrictionType) where.restrictionType = restrictionType

        const restrictions = await db.roomRestriction.findMany({
          where,
          include: { roomType: { select: { id: true, name: true, code: true } } },
          orderBy: [{ date: 'asc' }, { restrictionType: 'asc' }],
          take: 500,
        })

        return { restrictions }
      },
      120,
    )

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Restrictions GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Failed to fetch restrictions', detail: msg.substring(0, 300) }, { status: 500 })
  }
}

// ─── POST — Create room restriction ───────────────────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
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
