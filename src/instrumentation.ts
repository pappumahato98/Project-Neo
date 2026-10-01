/**
 * Next.js Instrumentation — runs once at server startup.
 *
 * What runs here (fast):
 *   1. Environment validation (< 1ms)
 *   2. Token cleanup timer (< 1ms)
 *   3. Store init (< 100ms, in-memory or Redis connect)
 *   4. Self-ping keep-alive (for non-Render environments)
 *
 * Note: This file must be compatible with Edge Runtime.
 * Node.js-specific code (like db.ts which uses process.cwd) is
 * only imported after confirming we're in Node.js runtime.
 */

export async function register() {
  // Skip Node.js-specific initialization in Edge Runtime
  if (process.env.NEXT_RUNTIME === 'edge') {
    return
  }

  // Dynamic import to avoid circular dependencies at module evaluation time
  const { validateEnv } = await import('@/lib/env')
  const result = validateEnv()

  if (!result.valid) {
    const errMsg = result.errors.map(e => `  - ${e.key}: ${e.message}`).join('\n')
    if (process.env.NODE_ENV === 'production') {
      console.error(`[startup] ⚠️  Environment has ${result.errors.length} error(s):\n${errMsg}\n[startup] App starting anyway — /api/health for diagnostics`)
    } else {
      console.log(`[startup] Environment validation ⚠️ — ${result.errors.length} errors, ${result.warnings.length} warnings`)
    }
  } else if (process.env.NODE_ENV !== 'production') {
    console.log(`[startup] Environment validation ✅ — ${result.errors.length} errors, ${result.warnings.length} warnings`)
  }

  // Start periodic cleanup of expired refresh tokens (every 5 min)
  try {
    const { startTokenCleanup } = await import('@/lib/auth/cleanup')
    startTokenCleanup()
    console.log('[startup] Token cleanup daemon started (5-min interval)')
  } catch (err) {
    console.warn('[startup] Could not start token cleanup:', err)
  }

  // Pre-warm the store connection (Redis or in-memory) — fast, non-blocking
  try {
    const { getStore, isDistributedStore } = await import('@/lib/redis')
    const store = await getStore()
    const distributed = await isDistributedStore()
    console.log(`[startup] Store initialized — ${distributed ? 'Redis (distributed)' : 'in-memory (single-instance)'}`)
  } catch (err) {
    console.warn('[startup] Store initialization warning:', err)
  }

  // ─── Self-Ping Keep-Alive ────────────────────────────────────────────
  // Prevents free-tier services (Render, Railway, etc.) from spinning down
  // due to 15-min inactivity. Pings /api/ping every 14 minutes.
  //
  // ⚠️  LIMITATION: If the server is ALREADY sleeping, this internal timer
  //     is also sleeping — it CANNOT wake itself. For Render specifically,
  //     use an EXTERNAL cron (UptimeRobot, cron-job.org, or render.yaml cron)
  //     as the PRIMARY keep-alive method. This internal ping is a BACKUP.
  //
  // ⚠️  NOT FOR VERCEL: Vercel uses serverless functions — there is no
  //     persistent server to ping. setInterval doesn't survive between
  //     invocations. Skip entirely on Vercel.
  //
  // Set KEEP_ALIVE=false to disable (e.g. if using only external pings).
  if (!process.env.VERCEL) {
    startKeepAlive()
  }
}

// ─── Keep-Alive Implementation ────────────────────────────────────────
function startKeepAlive() {
  // Disable if explicitly turned off
  if (process.env.KEEP_ALIVE === 'false') return

  // Skip on Vercel — serverless functions don't support persistent timers
  if (process.env.VERCEL) return

  // Only run in production or when explicitly enabled
  // In development, the server is always awake
  const isProduction = process.env.NODE_ENV === 'production'
  const isKeepAliveDev = process.env.KEEP_ALIVE === 'true'
  if (!isProduction && !isKeepAliveDev) return

  const PING_INTERVAL_MS = 14 * 60 * 1000 // 14 minutes (Render sleeps at 15 min)
  const port = process.env.PORT || '3000'

  // Determine the self-ping URL
  // In production on Render/Railway, the app serves on 0.0.0.0:PORT
  // We ping localhost to avoid going through the public internet
  const pingUrl = `http://localhost:${port}/api/ping`

  const timer = setInterval(async () => {
    try {
      const res = await fetch(pingUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000), // 10s timeout
      })
      if (res.ok) {
        const data = await res.json()
        console.log(`[keep-alive] ✅ Self-ping OK — uptime: ${Math.round(data.uptime || 0)}s`)
      } else {
        console.warn(`[keep-alive] ⚠️ Self-ping returned ${res.status}`)
      }
    } catch (err) {
      // Non-fatal — server might be shutting down or network issue
      console.warn(`[keep-alive] ⚠️ Self-ping failed:`, err instanceof Error ? err.message : String(err))
    }
  }, PING_INTERVAL_MS)

  // Keep the interval referenced so it keeps the process alive.
  // Previously used .unref() which allowed the process to exit prematurely
  // when no HTTP connections were active (caused server to die after ~30s).

  // Also ping once after a short delay (let server fully start)
  setTimeout(async () => {
    try {
      const res = await fetch(pingUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        console.log(`[keep-alive] ✅ Initial self-ping OK — server is awake`)
      }
    } catch {
      // Ignore — server might still be starting
    }
  }, 5_000)

  console.log(`[startup] Keep-alive daemon started — pings /api/ping every 14 min`)
}
