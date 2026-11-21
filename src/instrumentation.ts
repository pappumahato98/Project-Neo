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

  // ── Safety net: Force-correct DATABASE_URL if system env points to SQLite ──
  // The dev-wrapper.js handles env override before the server starts.
  // This is a runtime fallback using a server-only dynamic import.
  const _currentUrl = process.env.DATABASE_URL || ''
  if (_currentUrl.startsWith('file:')) {
    try {
      await import('@/lib/force-env-server')
    } catch {
      // .env loading failed — non-fatal
    }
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

  // ─── Self-Healing Schema Sync ────────────────────────────────────────
  // On every server start, check for and apply missing columns/tables.
  // This uses direct SQL (ALTER TABLE ADD COLUMN / CREATE TABLE IF NOT EXISTS)
  // which is fast, safe, and doesn't depend on migration history.
  // Also includes auto-seed safety net for empty databases.
  // Fire-and-forget — doesn't block server startup, but other modules
  // can await schemaSyncPromise to ensure DB is ready.
  syncSchema()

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

  // ─── Dev-only: Realtime Mini-Service Autostart ───────────────────────
  // (merged from the former src/instrumentation/node.ts — single-file
  // instrumentation avoids ambiguous hook resolution)
  // Auto-starts the socket.io realtime mini-service (:3004) in development
  // if it is not already running. Skipped in production: single-service
  // hosts (e.g. Render) don't run the mini-service; the app falls back to
  // polling there.
  await maybeStartRealtimeService()

  // ─── Process-level crash guards (resilience layer) ───────────────────
  // An uncaught exception or rejected promise anywhere in the app must
  // NEVER take the whole server down (one module's crash ≠ everyone's
  // downtime). Instead it is recorded as a critical "server" incident —
  // visible with fix points on Admin → System Health — and the process
  // keeps serving every other module.
  installCrashGuards()
}

function installCrashGuards(): void {
  const g = globalThis as unknown as { __meridianCrashGuards?: boolean }
  if (g.__meridianCrashGuards) return // HMR-safe: register once
  g.__meridianCrashGuards = true

  const report = (kind: 'uncaughtException' | 'unhandledRejection', detail: string) => {
    console.error(`[crash-guard] ${kind} contained:`, detail.slice(0, 300))
    try {
      // dynamic import keeps instrumentation edge-compatible at parse time
      void import('@/lib/resilience/incidents').then(({ recordIncident }) => {
        recordIncident({
          moduleKey: 'server',
          moduleName: 'Server Runtime',
          component: 'server',
          severity: 'critical',
          title: kind === 'uncaughtException' ? 'Uncaught server exception (contained)' : 'Unhandled promise rejection (contained)',
          message: detail.slice(0, 500),
          errorCode: kind === 'uncaughtException' ? 'UNCAUGHT' : 'UNHANDLED_REJECTION',
          suggestions: [
            'The process was kept alive — other modules are unaffected; check which route triggered this',
            'Inspect the server log (dev.log) for the full stack trace at the incident timestamp',
            'If it repeats on one route, the module breaker will isolate it automatically after 5 failures',
            'Use Admin → System Health → Run Full Diagnostics to verify every component afterwards',
          ],
          meta: { kind },
        })
      })
    } catch {
      /* never let the crash guard itself crash */
    }
  }

  process.on('uncaughtException', (err: Error) => {
    report('uncaughtException', `${err.message}\n${(err.stack ?? '').split('\n').slice(1, 4).join('\n')}`)
  })

  process.on('unhandledRejection', (reason: unknown) => {
    const detail = reason instanceof Error
      ? `${reason.message}\n${(reason.stack ?? '').split('\n').slice(1, 4).join('\n')}`
      : String(reason)
    report('unhandledRejection', detail)
  })

  console.log('[startup] Crash guards installed — uncaught errors become incidents, not downtime')
}

async function maybeStartRealtimeService() {
  if (process.env.NODE_ENV === 'production') return

  // ── MICROSERVICES platform autostart ──
  // Every mini-service gets the same idempotent treatment: probe the
  // port, spawn detached (`bun run dev` — hot reload) when not answering.
  // The children live in the surviving dev-server process tree.
  const SERVICES: { id: string; dir: string; port: number }[] = [
    { id: 'realtime-service', dir: 'realtime-service', port: 3004 },
    { id: 'notification-service', dir: 'notification-service', port: 3005 },
    { id: 'report-service', dir: 'report-service', port: 3006 },
  ]

  for (const svc of SERVICES) {
    // Already running? (e.g. dev server restart while service survives)
    try {
      const res = await fetch(`http://localhost:${svc.port}/health`, {
        signal: AbortSignal.timeout(1500),
      })
      if (res.ok) {
        console.log(`[instrumentation] ${svc.id} already running on :${svc.port}`)
        continue
      }
    } catch {
      // Not running — start it below.
    }

    try {
      const { spawn } = await import('child_process')
      const path = await import('path')
      const fs = await import('fs')

      const svcDir = path.join(process.cwd(), 'mini-services', svc.dir)
      if (!fs.existsSync(path.join(svcDir, 'index.ts'))) {
        console.warn(`[instrumentation] ${svc.id} not found, skipping autostart`)
        continue
      }

      // Detached + unref: the service runs independently of the server
      // process lifecycle; logs append to /tmp/<svc>.log.
      const logFd = fs.openSync(`/tmp/${svc.id}.log`, 'a')
      const child = spawn('bun', ['run', 'dev'], {
        cwd: svcDir,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env },
      })
      child.unref()
      console.log(`[instrumentation] ${svc.id} spawned on :${svc.port} (pid ${child.pid})`)
    } catch (err) {
      console.warn(`[instrumentation] failed to autostart ${svc.id}:`, err)
    }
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

// ─── Self-Healing Schema Sync ──────────────────────────────────────────
// Comprehensive: covers ALL tables and non-id columns from the Prisma schema.
// The healing core (schema-patches.json -> CREATE TABLE / ALTER TABLE) lives
// in src/lib/schema-heal.ts -- shared with the request-time safety net
// (healAndRetry) so a failed cold-start sync can be recovered on demand.
// On server start:
//   1. Checks which tables exist → creates missing ones with ALL columns
//   2. Checks which columns exist → adds missing ones via ALTER TABLE ADD COLUMN
//   3. Adds critical indexes and FK constraints
// This eliminates the 42P01 (undefined table) error that occurred when
// ALTER TABLE was called on a table that didn't exist in the deployed DB.

// ─── Awaitable Schema Sync ────────────────────────────────────────────
// Uses globalThis to communicate sync state to db.ts without creating
// circular imports (instrumentation → db → instrumentation).
const globalForSync = globalThis as unknown as {
  __schemaSyncDone?: boolean
  __schemaSyncPromise?: Promise<void>
}

let _schemaSyncResolve: () => void
globalForSync.__schemaSyncPromise = new Promise<void>((resolve) => {
  _schemaSyncResolve = resolve
})
globalForSync.__schemaSyncDone = false

async function syncSchema() {
  // Short delay to let DB connection pool initialize first
  // (200ms — just enough for the pool to be ready on cold starts)
  await new Promise(r => setTimeout(r, 200))

  try {
    const { db } = await import('@/lib/db')
    const { healSchema } = await import('@/lib/schema-heal')

    // ── Core healing (tables + columns), with cold-wake retries ────────
    // On free-tier hosts (Render) the database may not accept connections
    // in the first moments after a cold wake. A single failed attempt used
    // to leave the app running against an unhealed schema — every query on
    // the affected tables then failed with 42703 ("column does not exist")
    // until the next restart. Retry a few times; if ALL attempts fail, the
    // request-time safety net (healAndRetry in schema-heal.ts) heals the
    // affected tables on demand and retries the query.
    let healed = false
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await healSchema({ db, log: true, full: true })
        healed = true
        break
      } catch (err) {
        console.warn(`[schema-sync] ⚠️ Attempt ${attempt}/3 failed:`, err instanceof Error ? err.message : String(err))
        if (attempt < 3) await new Promise(r => setTimeout(r, 3_000 * attempt))
      }
    }
    if (!healed) {
      console.warn('[schema-sync] ⚠️ All sync attempts failed — request-time healing (healAndRetry) will catch 42703/42P01 errors on demand')
    }

    // ── Unique-constraint healing (both providers) ─────────────────────
    // Deployments that created PosTable/PosSetting BEFORE their unique
    // constraints were added to UNIQUE_CONSTRAINTS may carry duplicate rows
    // (double-seeded floor plans / forked bill-counter settings). Dedupe
    // first (keep the lowest id per natural key), then create the unique
    // index so the race can never duplicate rows again. Non-fatal.
    const uniqueHealing: [string, string][] = [
      [
        'PosTable',
        `DELETE FROM "PosTable" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosTable" GROUP BY "outletId", "number")`,
      ],
      [
        'PosTable',
        `CREATE UNIQUE INDEX IF NOT EXISTS "PosTable_outletId_number_key" ON "PosTable"("outletId", "number")`,
      ],
      [
        'PosSetting',
        `DELETE FROM "PosSetting" WHERE "id" NOT IN (SELECT MIN("id") FROM "PosSetting" GROUP BY "propertyId")`,
      ],
      [
        'PosSetting',
        `CREATE UNIQUE INDEX IF NOT EXISTS "PosSetting_propertyId_key" ON "PosSetting"("propertyId")`,
      ],
    ]
    for (const [table, sql] of uniqueHealing) {
      try {
        await db.$executeRawUnsafe(sql)
      } catch (err) {
        console.warn(
          `[schema-sync] ⚠️ Unique healing skipped for ${table}:`,
          err instanceof Error ? err.message : String(err),
        )
      }
    }

    // ── Auto-Seed Safety Net ──────────────────────────────────────────
    // If the AuthUser table is empty, run the BASE seed (scripts/auto-seed.js
    // → prisma/seed.js: property, users, rooms, outlets, menu) as a detached
    // child process, then best-effort the supplemental seed via /api/seed.
    // This heals environments where the boot sequence only ran `prisma db
    // push` (schema but zero rows) — e.g. a sandbox state-restore that drops
    // the gitignored SQLite file. Fire-and-forget: the app serves meanwhile
    // and works once the seed lands.
    try {
      const userCount = await db.authUser.count()
      if (userCount === 0) {
        console.log('[schema-sync] ⚠️ Database is empty — spawning base seed (scripts/auto-seed.js)')
        setTimeout(async () => {
          try {
            const { spawn } = await import('child_process')
            const fs = await import('fs')
            const logFd = fs.openSync('/tmp/auto-seed.log', 'a')
            const child = spawn('node', ['scripts/auto-seed.js'], {
              cwd: process.cwd(),
              detached: true,
              stdio: ['ignore', logFd, logFd],
              env: { ...process.env },
            })
            child.unref()
            // supplemental demo data (rooms occupied, HK workflows, ledger,
            // payroll…) — only when the deployment sets the internal secret;
            // skipped silently in dev sandboxes where JWT_SECRET is unset.
            child.on?.('exit', () => {
              const seedUrl = `http://localhost:${process.env.PORT || '3000'}/api/seed?seed=true`
              fetch(seedUrl, {
                method: 'POST',
                headers: { 'x-internal-secret': process.env.JWT_SECRET || '' },
                signal: AbortSignal.timeout(120_000),
              })
                .then(res => {
                  if (res.ok) console.log('[schema-sync] ✅ Supplemental seed completed')
                })
                .catch(() => { /* best-effort only */ })
            })
          } catch (spawnErr) {
            console.warn('[schema-sync] ⚠️ Base seed spawn failed:', spawnErr instanceof Error ? spawnErr.message : String(spawnErr))
          }
        }, 2000)
      } else {
        console.log(`[schema-sync] ✅ Database has ${userCount} users — seed not needed`)
      }
    } catch (countErr) {
      console.warn('[schema-sync] ⚠️ Could not check user count:', countErr instanceof Error ? countErr.message : String(countErr))
    }

    // Mark sync as complete
    globalForSync.__schemaSyncDone = true
    _schemaSyncResolve()
  } catch (err) {
    console.warn('[schema-sync] ⚠️ Schema sync failed (non-fatal):', err instanceof Error ? err.message : String(err))
    // Still resolve so requests don't hang forever — the app may still work
    // if prisma db push already ran in the start command.
    globalForSync.__schemaSyncDone = true
    _schemaSyncResolve()
  }
}
