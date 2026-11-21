import { NextRequest, NextResponse } from 'next/server'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const reportType = searchParams.get('type') || 'summary'
    const dateFrom = searchParams.get('dateFrom')
    const dateTo = searchParams.get('dateTo')

    switch (reportType) {
      case 'arrivals': {
        const data = await getOrSet(propertyCacheKey(`front-desk:report:arrivals:${dateFrom || ''}:${dateTo || ''}`, propertyId), async () => {
        const targetDate = dateFrom ? new Date(dateFrom) : new Date()
        targetDate.setHours(0, 0, 0, 0)
        const nextDay = new Date(targetDate)
        nextDay.setDate(nextDay.getDate() + 1)

        const reservations = await db.reservation.findMany({
          where: {
            propertyId,
            checkIn: { gte: targetDate, lt: nextDay },
            status: { notIn: ['cancelled', 'checked_out', 'no_show'] },
          },
          include: {
            guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, vipLevel: true } },
            room: { select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true, code: true, bedConfig: true } } } },
          },
          orderBy: { checkIn: 'asc' },
        })
        return { report: 'arrivals', date: targetDate.toISOString(), reservations, total: reservations.length }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }

      case 'departures': {
        const data = await getOrSet(propertyCacheKey(`front-desk:report:departures:${dateFrom || ''}:${dateTo || ''}`, propertyId), async () => {
        const targetDate = dateFrom ? new Date(dateFrom) : new Date()
        targetDate.setHours(0, 0, 0, 0)
        const nextDay = new Date(targetDate)
        nextDay.setDate(nextDay.getDate() + 1)

        const reservations = await db.reservation.findMany({
          where: {
            propertyId,
            checkOut: { gte: targetDate, lt: nextDay },
            status: { in: ['confirmed', 'checked_in'] },
          },
          include: {
            guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, vipLevel: true } },
            room: { select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true, code: true, bedConfig: true } } } },
            folios: { select: { id: true, balance: true, status: true } },
          },
          orderBy: { checkOut: 'asc' },
        })
        return { report: 'departures', date: targetDate.toISOString(), reservations, total: reservations.length }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }

      case 'inhouse': {
        const data = await getOrSet(propertyCacheKey('front-desk:report:inhouse::', propertyId), async () => {
        const reservations = await db.reservation.findMany({
          where: { propertyId, status: 'checked_in' },
          include: {
            guest: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, vipLevel: true } },
            room: { select: { id: true, number: true, floor: true, wing: true, type: { select: { name: true, code: true, bedConfig: true } } } },
            folios: { select: { id: true, balance: true, status: true } },
          },
          orderBy: { room: { number: 'asc' } },
        })
        return { report: 'inhouse', reservations, total: reservations.length }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }

      case 'room-moves': {
        const limit = parseInt(searchParams.get('limit') || '50')
        const offset = parseInt(searchParams.get('offset') || '0')
        const moves = await db.roomMoveLog.findMany({
          where: { propertyId },
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
        })
        const total = await db.roomMoveLog.count({ where: { propertyId } })
        return cachedJson({ report: 'room-moves', moves, total }, request, { tier: 'long' })
      }

      case 'occupancy': {
        const data = await getOrSet(propertyCacheKey(`front-desk:report:occupancy:${dateFrom || ''}:${dateTo || ''}`, propertyId), async () => {
        const startDate = dateFrom ? new Date(dateFrom) : new Date()
        startDate.setHours(0, 0, 0, 0)
        const endDate = dateTo ? new Date(dateTo) : new Date(startDate)
        endDate.setDate(endDate.getDate() + 7)

        const totalRooms = await db.room.count({ where: { propertyId } })
        const days: Array<{ date: string; total: number; occupied: number; arrivals: number; departures: number }> = []

        const [allActive, allArrivals, allDepartures] = await Promise.all([
          db.reservation.findMany({
            where: { propertyId, status: 'checked_in', checkIn: { lt: endDate }, checkOut: { gt: startDate } },
            select: { checkIn: true, checkOut: true },
          }),
          db.reservation.findMany({
            where: { propertyId, checkIn: { gte: startDate, lt: endDate }, status: { notIn: ['cancelled', 'checked_out', 'no_show'] } },
            select: { checkIn: true },
          }),
          db.reservation.findMany({
            where: { propertyId, checkOut: { gte: startDate, lt: endDate }, status: { in: ['confirmed', 'checked_in'] } },
            select: { checkOut: true },
          }),
        ])

        for (let d = new Date(startDate); d < endDate; d.setDate(d.getDate() + 1)) {
          const nextD = new Date(d)
          nextD.setDate(nextD.getDate() + 1)
          const dStr = d.toISOString().split('T')[0]
          days.push({
            date: dStr, total: totalRooms,
            occupied: allActive.filter(r => r.checkIn < nextD && r.checkOut > d).length,
            arrivals: allArrivals.filter(r => r.checkIn >= d && r.checkIn < nextD).length,
            departures: allDepartures.filter(r => r.checkOut >= d && r.checkOut < nextD).length,
          })
        }

        return { report: 'occupancy', totalRooms, days }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }

      case 'revenue': {
        const data = await getOrSet(propertyCacheKey(`front-desk:report:revenue:${dateFrom || ''}:${dateTo || ''}`, propertyId), async () => {
        const start = dateFrom ? new Date(dateFrom) : new Date()
        start.setDate(start.getDate() - 30)
        start.setHours(0, 0, 0, 0)
        const end = dateTo ? new Date(dateTo) : new Date()
        end.setHours(23, 59, 59, 999)

        const reservations = await db.reservation.findMany({
          where: { propertyId, createdAt: { gte: start, lte: end }, status: { not: 'cancelled' } },
          select: { totalAmount: true, paidAmount: true, roomRate: true, checkIn: true, checkOut: true, source: true, status: true },
        })

        const totalRevenue = reservations.reduce((sum, r) => sum + (r.totalAmount || 0), 0)
        const totalPaid = reservations.reduce((sum, r) => sum + (r.paidAmount || 0), 0)
        const totalRooms = await db.room.count({ where: { propertyId } })

        return {
          report: 'revenue', totalRevenue, totalPaid,
          outstanding: totalRevenue - totalPaid,
          totalReservations: reservations.length, totalRooms,
          averageRate: reservations.length > 0 ? reservations.reduce((sum, r) => sum + (r.roomRate || 0), 0) / reservations.length : 0,
        }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }

      default: {
        const data = await getOrSet(propertyCacheKey(`front-desk:report:summary:${dateFrom || ''}:${dateTo || ''}`, propertyId), async () => {
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const nextDay = new Date(today)
        nextDay.setDate(nextDay.getDate() + 1)

        const [totalRooms, arrivals, departures, inHouse, reservations, moves] = await Promise.all([
          db.room.count({ where: { propertyId } }),
          db.reservation.count({ where: { propertyId, checkIn: { gte: today, lt: nextDay }, status: { notIn: ['cancelled', 'checked_out', 'no_show'] } } }),
          db.reservation.count({ where: { propertyId, checkOut: { gte: today, lt: nextDay }, status: { in: ['confirmed', 'checked_in'] } } }),
          db.reservation.count({ where: { propertyId, status: 'checked_in' } }),
          db.reservation.count({ where: { propertyId, status: { notIn: ['cancelled', 'checked_out', 'no_show'] } } }),
          db.roomMoveLog.count({ where: { propertyId } }),
        ])

        const totalRevenue = await db.reservation.aggregate({
          where: { propertyId, status: { not: 'cancelled' } },
          _sum: { totalAmount: true, paidAmount: true },
        })

        return {
          report: 'summary', totalRooms, arrivals, departures, inHouse,
          totalReservations: reservations,
          occupancyPct: totalRooms > 0 ? Math.round((inHouse / totalRooms) * 100) : 0,
          totalRevenue: totalRevenue._sum.totalAmount || 0,
          totalPaid: totalRevenue._sum.paidAmount || 0,
          outstanding: (totalRevenue._sum.totalAmount || 0) - (totalRevenue._sum.paidAmount || 0),
          moveLogs: moves,
        }
        }, 300000)
        return cachedJson(data, request, { tier: 'long' })
      }
    }
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Front Desk Reports API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch report', 500, msg.substring(0, 300))
  }
}
