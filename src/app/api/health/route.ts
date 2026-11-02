import { NextResponse } from 'next/server'
import { hasPostgresConfigured, hasDatabaseConfigured } from '@/lib/env'
import { isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'

// Cache DB check for 2 minutes (Render health checks every ~15-30s)
let _lastCheck: { ok: boolean; detail: string; ts: number } | null = null
const CHECK_TTL = 120_000

export const dynamic = 'force-dynamic'

export async function GET() {
  const checks: { name: string; ok: boolean; optional?: boolean; detail?: string }[] = []

  // 1. Environment validation
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    checks.push({ name: 'DATABASE_URL', ok: false, detail: 'not set' })
  } else if (!hasDatabaseConfigured()) {
    checks.push({ name: 'DATABASE_URL', ok: false, detail: 'invalid format' })
  } else {
    checks.push({ name: 'DATABASE_URL', ok: true, detail: 'configured' })
  }

  // 2. JWT Auth configuration
  // SECURITY FIX (M-6): public endpoint — do not disclose secret length or
  // stack configuration details beyond ok/not-ok.
  const jwtSecret = process.env.JWT_SECRET
  checks.push({ name: 'jwt.secret', ok: !!jwtSecret && jwtSecret.length >= 32, detail: jwtSecret ? 'configured' : 'missing' })

  // 3. App mode
  checks.push({ name: 'app.auth', ok: true, detail: 'JWT (self-contained)' })

  // 4. Supabase Realtime configuration
  // OPTIONAL dependency — when not configured the app falls back to the
  // socket.io realtime mini-service (:3004). A missing optional dependency
  // must NOT fail this probe: the client network-status indicator pings
  // /api/health and a 500 would show a false "offline/degraded" banner.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (supabaseUrl) {
    checks.push({ name: 'supabase.realtime', ok: true, detail: 'configured' })
  } else {
    checks.push({ name: 'supabase.realtime', ok: false, optional: true, detail: 'not set (socket.io fallback)' })
  }

  // 5. Redis Cache configuration
  const redisUrl = process.env.REDIS_URL
  if (redisUrl) {
    try {
      const { getStore, isDistributedStore } = await import('@/lib/redis')
      const store = await getStore()
      const ping = await store.ping()
      const distributed = await isDistributedStore()
      checks.push({
        name: 'redis.cache',
        ok: ping,
        detail: distributed ? 'Redis (distributed)' : 'in-memory (fallback)',
      })
    } catch {
      checks.push({ name: 'redis.cache', ok: false, detail: 'connection error' })
    }
  } else {
    checks.push({ name: 'redis.cache', ok: true, detail: 'in-memory (no REDIS_URL)' })
  }

  // 6. DB connectivity — only checked every 2 minutes
  if (hasDatabaseConfigured()) {
    const now = Date.now()
    if (!_lastCheck || (now - _lastCheck.ts) > CHECK_TTL) {
      try {
        // Lightweight DB ping — just get the Prisma client
        const { db } = await import('@/lib/db')
        await db.authUser.count({ take: 1 })
        _lastCheck = { ok: true, detail: 'connected', ts: now }
      } catch (e: unknown) {
        if (isPoolTimeoutError(e)) return poolTimeoutResponse()
        const msg = e instanceof Error ? e.message : String(e)
        _lastCheck = { ok: false, detail: msg.slice(0, 200), ts: now }
      }
    }
    checks.push({ name: 'db.connect', ok: _lastCheck.ok, detail: _lastCheck.detail })
    checks.push({ name: 'db.seeded', ok: _lastCheck.ok, detail: _lastCheck.ok ? 'ready' : 'not ready' })
  }

  // Required checks decide the HTTP status; optional checks only downgrade
  // the reported status to "degraded" (never to a 500) so health-based
  // online/offline probes stay truthful for the fallback architecture.
  const requiredOk = checks.filter((c) => !c.optional).every((c) => c.ok)
  const anyOptionalMissing = checks.some((c) => c.optional && !c.ok)
  return NextResponse.json(
    {
      status: !requiredOk ? 'error' : anyOptionalMissing ? 'degraded' : 'ok',
      checks,
    },
    {
      status: requiredOk ? 200 : 500,
      headers: {
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      },
    },
  )
}
