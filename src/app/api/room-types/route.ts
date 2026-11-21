import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, withPoolRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

// GET /api/room-types — List all room types for the active property
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(req)
    const data = await getOrSet(propertyCacheKey('room-types:list', propertyId), async () => {
      const roomTypes = await withPoolRetry(() =>
        db.roomType.findMany({
          where: { propertyId },
          include: {
            rooms: { select: { id: true } },
            ratePlans: { where: { active: true }, select: { id: true, name: true, code: true, baseRate: true, channel: true } },
          },
          orderBy: { sortOrder: 'asc' },
        })
      )
      return roomTypes.map(rt => ({ ...rt, roomCount: rt.rooms.length }))
    }, 120000)
    return cachedJson(data, req, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Room types API error:', error)
    return cachedError('Failed to fetch room types', 500)
  }
}

// POST /api/room-types — Create a new room type
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await req.json()
    const { name, code, baseOccupancy, maxOccupancy, bedConfig, areaSqFt, view, amenities, sortOrder, active } = body
    if (!name || !code) {
      return NextResponse.json({ error: 'Missing required fields: name, code' }, { status: 400 })
    }
    const propertyId = await resolvePropertyId(req)
    const created = await withRetry(() =>
      db.roomType.create({
        data: {
          name,
          code,
          baseOccupancy: baseOccupancy ?? 1,
          maxOccupancy: maxOccupancy ?? 2,
          bedConfig: bedConfig || 'Single',
          areaSqFt: areaSqFt ?? null,
          view: view || null,
          amenities: amenities || null,
          sortOrder: sortOrder ?? 0,
          active: active !== undefined ? active : true,
          propertyId,
        },
      })
    )
    afterMutation('rooms')
    return NextResponse.json({ roomType: created }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Create room type error:', error)
    return cachedError('Failed to create room type', 500)
  }
}
