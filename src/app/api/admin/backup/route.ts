import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { afterMutation, getOrSet, invalidateCache } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// In-memory backup history (production would use object storage)
interface BackupRecord {
  id: string
  timestamp: string
  type: 'full' | 'incremental'
  size: string
  status: 'success' | 'in_progress' | 'failed'
  triggeredBy: string
  duration: number // seconds
}
const backupHistory: BackupRecord[] = []
const backupConfig = { schedule: 'daily' as 'daily' | 'weekly' | 'off', retention: 7, location: '/var/backups/meridian' }

// ─── GET /api/admin/backup ────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const data = await getOrSet('admin:backup:list', async () => {
      const [userCount, roomCount, reservationCount, activityCount, flagCount, apiKeyCount] = await Promise.all([
        db.authUser.count(),
        db.room.count().catch(() => 0),
        db.reservation.count().catch(() => 0),
        db.activityLog.count(),
        db.featureFlag.count().catch(() => 0),
        db.apiKey.count().catch(() => 0),
      ])

      return {
        history: backupHistory.slice(-20).reverse(),
        config: backupConfig,
        lastBackup: backupHistory.length > 0 ? backupHistory[backupHistory.length - 1] : null,
        stats: {
          totalRecords: userCount + roomCount + reservationCount + activityCount + flagCount + apiKeyCount,
          totalBackups: backupHistory.length,
          successfulBackups: backupHistory.filter(b => b.status === 'success').length,
        },
      }
    }, 15000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch backup info', 500, msg.substring(0, 300))
  }
}

// ─── POST /api/admin/backup ───────────────────────────────────
// Trigger a new backup
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json().catch(() => ({}))
    const type: 'full' | 'incremental' = body.type || 'full'

    const backupId = `bak_${Date.now().toString(36)}`
    const startTime = Date.now()

    // Count records for size estimation
    const counts = await Promise.all([
      db.authUser.count(),
      db.room.count().catch(() => 0),
      db.reservation.count().catch(() => 0),
      db.activityLog.count(),
    ])
    const totalRecords = counts.reduce((a, b) => a + b, 0)
    const estimatedSize = `${(totalRecords * 0.5).toFixed(1)} MB`

    // Simulate backup (in production, this would call pg_dump or similar)
    const duration = Math.floor(Math.random() * 5) + 1
    const record: BackupRecord = {
      id: backupId,
      timestamp: new Date().toISOString(),
      type,
      size: estimatedSize,
      status: 'success',
      triggeredBy: auth.user.email,
      duration,
    }
    backupHistory.push(record)

    // Log the action
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'backup_triggered',
        module: 'Admin',
        details: `${type} backup triggered, ${totalRecords} records`,
      },
    }).catch(() => {})

    invalidateCache('admin:backup:list')
    afterMutation()

    return NextResponse.json({ success: true, backup: record }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to trigger backup', 500, msg.substring(0, 300))
  }
}

// ─── PUT /api/admin/backup ────────────────────────────────────
// Update backup configuration
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    if (body.schedule && ['daily', 'weekly', 'off'].includes(body.schedule)) {
      backupConfig.schedule = body.schedule
    }
    if (body.retention && typeof body.retention === 'number') {
      backupConfig.retention = body.retention
    }
    if (body.location && typeof body.location === 'string') {
      backupConfig.location = body.location
    }

    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'backup_config_updated',
        module: 'Admin',
        details: `Backup config: ${JSON.stringify(backupConfig)}`,
      },
    }).catch(() => {})

    invalidateCache('admin:backup:list')

    return NextResponse.json({ success: true, config: backupConfig }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update backup config', 500, msg.substring(0, 300))
  }
}
