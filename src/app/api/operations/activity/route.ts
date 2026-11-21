import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { getHotelStartOfDay, getHotelNow } from '@/lib/timezone'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * GET /api/operations/activity — user-wise work records for the
 * Operations module.
 *
 * Requirement: record EVERY logged-in user's work — across Front Desk,
 * POS, Revenue and every other module — WITHOUT requiring a cashier
 * shift to be started. Data source is the ActivityLog, which is written
 * automatically by:
 *
 *   1. The central mutation tracker (requireAuth → trackUserMutation)
 *      for every authenticated write request, and
 *   2. The Revenue module's cross-module sync entries, and
 *   3. Frontend module-view tracking ("user opened module X").
 *
 * Response:
 *   - summary: range + today KPIs (active users, actions, modules, …)
 *   - users:   per-user records (actions, last active, modules worked,
 *              open-shift status — informational only, shifts NOT required)
 *   - feed:    recent activity entries (optionally filtered by user)
 */

const RANGE_MS: Record<string, number> = {
  today: 24 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
}

// How many entries power the aggregation (newest first)
const AGGREGATE_WINDOW = 2000
// Recent feed length returned to the client
const FEED_LIMIT = 60
// A user counts as "online" if they worked within the last 5 minutes
const ONLINE_WINDOW_MS = 5 * 60 * 1000

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  // User activity of the whole staff is management-level data.
  const auth = await requireAuth(req, ['admin', 'gm', 'manager', 'supervisor'])
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(req)
    const { searchParams } = req.nextUrl
    const rangeKey = searchParams.get('range') ?? '7d'
    const rangeMs = RANGE_MS[rangeKey] ?? RANGE_MS['7d']
    const rangeStart = new Date(Date.now() - rangeMs)
    // getHotelStartOfDay() returns hotel wall-clock midnight encoded as a
    // SHIFTED Date (its UTC fields hold local time). ActivityLog.createdAt
    // is a REAL UTC instant (Prisma @default(now())), so convert the hotel
    // day boundary back to a true UTC instant before comparing.
    const hotelOffsetMs = getHotelNow().getTime() - Date.now()
    const todayStart = new Date(getHotelStartOfDay().getTime() - hotelOffsetMs)
    const feedUserFilter = searchParams.get('userId')

    // ── Fetch in parallel ─────────────────────────────────────────
    const [entries, staffUsers, openShifts] = await Promise.all([
      // Activity entries for the aggregation window (property-scoped)
      db.activityLog.findMany({
        where: {
          propertyId,
          createdAt: { gte: rangeStart },
        },
        orderBy: { createdAt: 'desc' },
        take: AGGREGATE_WINDOW,
        select: {
          id: true,
          userId: true,
          userName: true,
          action: true,
          module: true,
          details: true,
          createdAt: true,
        },
      }),
      // Active staff (roles for display)
      db.authUser.findMany({
        where: { active: true },
        select: { id: true, firstName: true, lastName: true, email: true, role: true },
      }),
      // Open cashier shifts — informational only (tracking works
      // WITHOUT a shift; this just flags who currently has one)
      db.cashierShift.findMany({
        where: { propertyId, status: 'open' },
        select: { cashierName: true, shiftType: true, startDate: true },
      }),
    ])

    // ── User-wise aggregation ─────────────────────────────────────
    interface UserAgg {
      userId: string
      userName: string
      total: number
      today: number
      lastActiveAt: Date
      modules: Map<string, number>
    }
    const userAgg = new Map<string, UserAgg>()

    let actionsToday = 0
    let revenueSyncToday = 0
    const moduleTotals = new Map<string, number>()

    for (const e of entries) {
      const uid = e.userId || 'system'
      let agg = userAgg.get(uid)
      if (!agg) {
        agg = {
          userId: uid,
          userName: e.userName || 'Unknown',
          total: 0,
          today: 0,
          lastActiveAt: e.createdAt,
          modules: new Map<string, number>(),
        }
        userAgg.set(uid, agg)
      }
      agg.total += 1
      agg.modules.set(e.module, (agg.modules.get(e.module) ?? 0) + 1)

      const isToday = e.createdAt >= todayStart
      if (isToday) {
        agg.today += 1
        actionsToday += 1
        if (e.module === 'Revenue') revenueSyncToday += 1
      }
      moduleTotals.set(e.module, (moduleTotals.get(e.module) ?? 0) + 1)
    }

    const staffById = new Map(staffUsers.map((u) => [u.id, u]))
    const now = Date.now()

    const users = Array.from(userAgg.values())
      .map((agg) => {
        const staff = staffById.get(agg.userId)
        const openShift = openShifts.find(
          (s) => s.cashierName && s.cashierName === agg.userName,
        ) ?? null
        return {
          userId: agg.userId,
          userName: agg.userName,
          role: staff?.role ?? (agg.userId === 'system' ? 'system' : 'staff'),
          email: staff?.email ?? null,
          totalActions: agg.total,
          actionsToday: agg.today,
          lastActiveAt: agg.lastActiveAt.toISOString(),
          online: now - agg.lastActiveAt.getTime() < ONLINE_WINDOW_MS,
          modules: Array.from(agg.modules.entries())
            .map(([module, count]) => ({ module, count }))
            .sort((a, b) => b.count - a.count),
          // Informational — work is tracked whether or not a shift is open
          openShift: openShift
            ? { shiftType: openShift.shiftType, since: openShift.startDate.toISOString() }
            : null,
        }
      })
      .sort((a, b) => b.actionsToday - a.actionsToday || b.totalActions - a.totalActions)

    // ── Summary KPIs ──────────────────────────────────────────────
    const usersToday = users.filter((u) => u.actionsToday > 0).length
    const summary = {
      range: rangeKey,
      activeUsers: users.length,
      usersToday,
      totalActions: entries.length,
      actionsToday,
      modulesActive: moduleTotals.size,
      revenueSyncToday,
      modules: Array.from(moduleTotals.entries())
        .map(([module, count]) => ({ module, count }))
        .sort((a, b) => b.count - a.count),
      noShiftRequired: true,
      openShifts: openShifts.length,
    }

    // ── Recent feed (optionally user-filtered) ────────────────────
    const feedSource = feedUserFilter
      ? entries.filter((e) => (e.userId || 'system') === feedUserFilter)
      : entries
    const feed = feedSource.slice(0, FEED_LIMIT).map((e) => ({
      id: e.id,
      userId: e.userId || 'system',
      userName: e.userName,
      action: e.action,
      module: e.module,
      details: e.details,
      createdAt: e.createdAt.toISOString(),
    }))

    return NextResponse.json(
      { summary, users, feed },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('[operations/activity] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch user activity' }, { status: 500 })
  }
}
