import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation, getOrSet, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { broadcast } from '@/lib/realtime-broadcast'
import { requireAuth, getClientIp } from '@/lib/security/auth-helpers'
import { logActivityAsync } from '@/lib/security/activity-log'
import { getHotelNow } from '@/lib/timezone'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Hotel timezone helper (replaces manual offset math)
function getNepalToday(): Date {
  const d = getHotelNow()
  d.setHours(0, 0, 0, 0)
  return d
}

// Generate demand calendar from real reservation data for the next 30 days
async function generateDemandCalendar(propertyId: string) {
  const today = getNepalToday()
  today.setHours(0, 0, 0, 0)

  const startDate = today
  const endDate = new Date(today)
  endDate.setDate(endDate.getDate() + 30)

  // Fetch rooms count and reservations in parallel
  const [totalRooms, reservations] = await Promise.all([
    db.room.count({ where: { propertyId } }),
    db.reservation.findMany({
      where: {
        propertyId,
        status: { in: ['confirmed', 'checked_in'] },
        OR: [
          { checkIn: { lt: endDate } },
          { checkOut: { gt: startDate } },
        ],
      },
      select: {
        checkIn: true,
        checkOut: true,
        status: true,
      },
    }),
  ])

  const days = []
  for (let i = 0; i < 30; i++) {
    const date = new Date(today)
    date.setDate(today.getDate() + i)
    const nextDay = new Date(date)
    nextDay.setDate(date.getDate() + 1)

    // Count guests in-house on this day
    const inHouseCount = reservations.filter((r) =>
      r.checkIn < nextDay && r.checkOut > date && r.status === 'checked_in'
    ).length

    // Count expected check-ins (confirmed arriving today)
    const arrivalsCount = reservations.filter((r) =>
      r.checkIn >= date && r.checkIn < nextDay && r.status === 'confirmed'
    ).length

    const occupancy = totalRooms > 0 ? Math.round((inHouseCount / totalRooms) * 100) : 0
    const demandLevel = occupancy > 80 ? 'high' : occupancy > 50 ? 'medium' : 'low'

    days.push({
      date: date.toISOString().split('T')[0],
      dayOfWeek: date.toLocaleDateString('en-US', { weekday: 'short' }),
      day: date.getDate(),
      month: date.toLocaleDateString('en-US', { month: 'short' }),
      demandLevel,
      occupancy,
      availableRooms: Math.max(0, totalRooms - inHouseCount),
      totalRooms,
    })
  }

  return days
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const data = await getOrSet(propertyCacheKey('revenue:data', propertyId), async () => {
      // Fetch rate plans, rate rules, and demand calendar in parallel
      const [ratePlans, dailyRates, demandCalendar] = await Promise.all([
        db.ratePlan.findMany({
          where: { propertyId },
          include: { roomType: { select: { name: true } } },
          orderBy: { name: 'asc' },
        }),
        db.dailyRate.findMany({
          where: { propertyId, date: { gte: new Date() } },
          include: { ratePlan: { select: { name: true, code: true } } },
          orderBy: { date: 'asc' },
          take: 100,
        }),
        generateDemandCalendar(propertyId),
      ])

      const mappedPlans = ratePlans.map((rp) => ({
        id: rp.id,
        name: rp.name,
        roomType: rp.roomType?.name || 'All',
        baseRate: rp.baseRate,
        channel: rp.channel || 'Direct',
        active: rp.active,
        // User-wise attribution — who created this rate plan
        createdBy: rp.createdByName || null,
      }))

      // Build pricing rules from active daily rates
      const pricingRules = dailyRates.map((dr) => ({
        id: dr.id,
        name: dr.ratePlan.name || dr.ratePlan.code,
        type: 'override' as const,
        value: dr.rate,
        appliesTo: dr.ratePlan.name,
        dates: dr.date.toISOString().split('T')[0],
        active: true,
        createdBy: dr.createdByName || null,
      }))
      const highDays = demandCalendar.filter((d) => d.demandLevel === 'high').length
      const mediumDays = demandCalendar.filter((d) => d.demandLevel === 'medium').length
      const lowDays = demandCalendar.filter((d) => d.demandLevel === 'low').length

      return {
        demandCalendar,
        ratePlans: mappedPlans,
        pricingRules,
        summary: { highDays, mediumDays, lowDays },
      }
    }, 120000)

    return cachedJson(data, req, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Revenue API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch revenue data', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const { action, ...data } = body

    // ── User-wise attribution (who used the Revenue module) ──
    const userId = auth.user.userId
    const userName = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
    const userIp = getClientIp(request)

    // ── Async cross-module sync (Revenue → Operations / POS / Front Desk) ──
    // 1. Server cache fan-out: afterMutation('revenue') drops the revenue,
    //    operations, front-desk, reservations AND pos cache scopes (see
    //    cache.ts) so every module serves fresh data on its next read.
    // 2. Realtime push: `revenue:changed` reaches every connected browser
    //    through the socket.io mini-service; each open module view
    //    invalidates its React Query caches and refetches instantly.
    // 3. User-wise record: an ActivityLog entry marks WHO made the change —
    //    visible in Operations → User Activity without any cashier shift.
    const syncRevenueChange = (change: string, entity: string) => {
      afterMutation('revenue')
      broadcastEvent(`revenue_${change}`, { propertyId })
      void broadcast('revenue:changed', {
        propertyId,
        action: change,
        entity,
        userId,
        userName,
      })
      logActivityAsync({
        userId,
        userName,
        action: change,
        module: 'Revenue',
        details: `${entity} — by ${userName} (synced to Operations, POS & Front Desk)`,
        ipAddress: userIp,
        propertyId,
      })
    }

    if (action === 'create_rate_plan') {
      const ratePlan = await withRetry(() =>
        db.ratePlan.create({
          data: {
            name: data.name,
            code: data.code || `RP-${Date.now()}`,
            propertyId: propertyId,
            roomTypeId: data.roomTypeId || null,
            baseRate: data.baseRate || 0,
            channel: data.channel || 'direct',
            active: data.active !== false,
            createdById: userId,
            createdByName: userName,
          },
        }),
      )
      syncRevenueChange('rate_plan_created', `Rate plan "${ratePlan.name}"`)
      return NextResponse.json({ ratePlan }, { status: 201, headers: clearCacheHeaders() })
    }

    if (action === 'create_daily_rate') {
      // Upsert on (ratePlanId, date): setting a rate for a date that
      // already has one updates it instead of failing the unique index.
      const dailyRate = await withRetry(() =>
        db.dailyRate.upsert({
          where: {
            ratePlanId_date: {
              ratePlanId: data.ratePlanId,
              date: new Date(data.date),
            },
          },
          create: {
            propertyId,
            ratePlanId: data.ratePlanId,
            date: new Date(data.date),
            rate: data.rate,
            available: data.available || 0,
            createdById: userId,
            createdByName: userName,
          },
          update: {
            rate: data.rate,
            available: data.available || 0,
            createdById: userId,
            createdByName: userName,
          },
        }),
      )
      syncRevenueChange('daily_rate_created', `Daily rate ${dailyRate.rate} for ${dailyRate.date.toISOString().split('T')[0]}`)
      return NextResponse.json({ dailyRate }, { status: 201, headers: clearCacheHeaders() })
    }

    return cachedError('Unknown action', 400)
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Revenue POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create revenue data', 500, msg.substring(0, 300))
  }
}
