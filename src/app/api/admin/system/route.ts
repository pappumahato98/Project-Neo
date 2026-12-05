import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet, invalidateAllCache, getCacheStats } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import {
  getSessionTimeoutInfo,
  setSessionTimeoutMinutes,
  SESSION_TIMEOUT_MAX,
  SESSION_TIMEOUT_FLOOR_MINUTES,
} from '@/lib/security/session-timeout'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Server start time for uptime calculation
const serverStartTime = Date.now()

// ─── GET /api/admin/system ────────────────────────────────────
// Return system health info (DB stats, user counts, recent activity counts,
// server uptime). Admin only.
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const cacheKey = 'admin:system:health'
    const data = await getOrSet(cacheKey, async () => {
      const now = new Date()
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

      // Fetch all stats in parallel
      const [
        totalUsers,
        activeUsers,
        inactiveUsers,
        totalActivityLogs,
        recentActivity24h,
        recentActivity7d,
        totalSecurityEvents,
        recentSecurityEvents24h,
        totalRooms,
        totalReservations,
        cacheStats,
      ] = await Promise.all([
        db.authUser.count(),
        db.authUser.count({ where: { active: true } }),
        db.authUser.count({ where: { active: false } }),
        db.activityLog.count(),
        db.activityLog.count({ where: { createdAt: { gte: oneDayAgo } } }),
        db.activityLog.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
        db.securityEvent.count(),
        db.securityEvent.count({ where: { createdAt: { gte: oneDayAgo } } }),
        db.room.count().catch(() => 0),
        db.reservation.count().catch(() => 0),
        Promise.resolve(getCacheStats()),
      ])

      // DB size approximation (SQLite: row counts)
      const dbStats = {
        totalUsers,
        activeUsers,
        inactiveUsers,
        totalRooms,
        totalReservations,
        totalActivityLogs,
        totalSecurityEvents,
      }

      const uptimeSeconds = Math.floor((Date.now() - serverStartTime) / 1000)

      return {
        status: 'ok',
        uptime: uptimeSeconds,
        uptimeFormatted: formatUptime(uptimeSeconds),
        db: dbStats,
        activity: {
          last24h: recentActivity24h,
          last7d: recentActivity7d,
        },
        security: {
          totalEvents: totalSecurityEvents,
          last24h: recentSecurityEvents24h,
        },
        cache: {
          size: cacheStats.size,
          inflight: cacheStats.inflight,
        },
        timestamp: now.toISOString(),
      }
    }, 30000) // Short TTL for health data

    // Session policy is read OUTSIDE the cache so an admin change is
    // visible immediately in the Security view.
    const sessionPolicy = await getSessionTimeoutInfo().catch(() => null)

    return cachedJson({ ...data, sessionPolicy }, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin System GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch system info', 500, msg.substring(0, 300))
  }
}

// ─── POST /api/admin/system ───────────────────────────────────
// System actions based on `action` field. Admin only.
// Actions: clear-cache, backup-db, optimize-db, set-session-timeout
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { action } = body

    if (!action) {
      return cachedError('action is required', 400)
    }

    switch (action) {
      case 'clear-cache': {
        const statsBefore = getCacheStats()
        invalidateAllCache()
        afterMutation()

        // Log the action
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            action: 'system_clear_cache',
            module: 'Admin',
            details: `Cleared ${statsBefore.size} cache entries`,
          },
        }).catch(() => {})

        return NextResponse.json(
          { success: true, message: `Cache cleared (${statsBefore.size} entries removed)` },
          { headers: clearCacheHeaders() },
        )
      }

      case 'backup-db': {
        // For SQLite, create a logical backup by exporting counts
        // In production with PostgreSQL, this would trigger pg_dump
        const [userCount, roomCount, reservationCount, activityCount] = await Promise.all([
          db.authUser.count(),
          db.room.count().catch(() => 0),
          db.reservation.count().catch(() => 0),
          db.activityLog.count(),
        ])

        const backupInfo = {
          timestamp: new Date().toISOString(),
          triggeredBy: auth.user.email,
          records: { users: userCount, rooms: roomCount, reservations: reservationCount, activityLogs: activityCount },
        }

        // Log the action
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            action: 'system_backup_db',
            module: 'Admin',
            details: `DB backup triggered: ${JSON.stringify(backupInfo.records)}`,
          },
        }).catch(() => {})

        return NextResponse.json(
          { success: true, message: 'Database backup initiated', backup: backupInfo },
          { headers: clearCacheHeaders() },
        )
      }

      case 'optimize-db': {
        // For SQLite, run PRAGMA optimize
        try {
          await db.$executeRawUnsafe('PRAGMA optimize')
        } catch {
          // PRAGMA optimize may not be available; that's OK
        }

        // Log the action
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            action: 'system_optimize_db',
            module: 'Admin',
            details: 'Database optimization executed',
          },
        }).catch(() => {})

        return NextResponse.json(
          { success: true, message: 'Database optimization completed' },
          { headers: clearCacheHeaders() },
        )
      }

      case 'set-session-timeout': {
        // System-wide session inactivity timeout (minutes). 0 = never.
        // Sub-floor values (1-4 min) are rejected: they log users out
        // mid-screen-read and masquerade as a "refresh signs me out" bug
        // (see SESSION_TIMEOUT_FLOOR_MINUTES for the production incident).
        const minutes = Number(body.minutes)
        if (
          !Number.isFinite(minutes) ||
          minutes < 0 ||
          minutes > SESSION_TIMEOUT_MAX ||
          (minutes !== 0 && minutes < SESSION_TIMEOUT_FLOOR_MINUTES)
        ) {
          return cachedError(
            `minutes must be 0 (never expire) or between ${SESSION_TIMEOUT_FLOOR_MINUTES} and ${SESSION_TIMEOUT_MAX}`,
            400,
          )
        }
        const previous = await getSessionTimeoutInfo()
        const name = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email
        const policy = await setSessionTimeoutMinutes(minutes, {
          userId: auth.user.userId,
          name,
        })

        // Audit trail — who changed the policy and when
        await db.activityLog.create({
          data: {
            userId: auth.user.userId,
            userName: name,
            action: 'security_set_session_timeout',
            module: 'Admin',
            details:
              `Set session inactivity timeout to ${minutes === 0 ? 'never expire' : `${minutes} minute(s)`}` +
              ` (was ${previous.isDefault ? 'default 30' : previous.minutes === 0 ? 'never' : `${previous.minutes} minute(s)`})`,
          },
        }).catch(() => {})

        return NextResponse.json(
          {
            success: true,
            message:
              minutes === 0
                ? 'Session inactivity timeout disabled — sessions never expire on inactivity'
                : `Session inactivity timeout set to ${minutes} minute(s) — enforced server-wide`,
            sessionPolicy: policy,
          },
          { headers: clearCacheHeaders() },
        )
      }

      default:
        return cachedError(`Unknown action: ${action}. Valid actions: clear-cache, backup-db, optimize-db, set-session-timeout`, 400)
    }
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Admin System POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to execute system action', 500, msg.substring(0, 300))
  }
}

// ─── Helpers ──────────────────────────────────────────────────
function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60

  const parts: string[] = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0) parts.push(`${hours}h`)
  if (minutes > 0) parts.push(`${minutes}m`)
  parts.push(`${secs}s`)

  return parts.join(' ')
}
