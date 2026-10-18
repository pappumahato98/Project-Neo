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

  // ─── Self-Healing Schema Sync ────────────────────────────────────────
  // On every server start, check for and apply missing columns/tables.
  // This uses direct SQL (ALTER TABLE ADD COLUMN / CREATE TABLE IF NOT EXISTS)
  // which is fast, safe, and doesn't depend on migration history.
  // Runs fire-and-forget — doesn't block server startup.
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
// Columns that may be missing from older deployed databases.
// Each entry: [table, column, postgresSQL, sqliteSQL]
const SCHEMA_PATCHES: [string, string, string, string][] = [
  // Cross-module relations
  ['FolioTransaction', 'journalEntryId', 'TEXT', 'TEXT'],
  ['FolioTransaction', 'isVoided', 'BOOLEAN NOT NULL DEFAULT false', 'BOOLEAN NOT NULL DEFAULT 0'],
  // LedgerAccount hierarchy
  ['LedgerAccount', 'parentId', 'TEXT', 'TEXT'],
  // JournalEntry extended fields
  ['JournalEntry', 'fiscalYear', 'TEXT', 'TEXT'],
  ['JournalEntry', 'voucherType', 'TEXT', 'TEXT'],
  ['JournalEntry', 'voucherNo', 'TEXT', 'TEXT'],
  ['JournalEntry', 'narration', 'TEXT', 'TEXT'],
  ['JournalEntry', 'attachments', 'TEXT', 'TEXT'],
  ['JournalEntry', 'status', "TEXT NOT NULL DEFAULT 'draft'", "TEXT NOT NULL DEFAULT 'draft'"],
  ['JournalEntry', 'sourceModule', 'TEXT', 'TEXT'],
  ['JournalEntry', 'sourceId', 'TEXT', 'TEXT'],
  ['JournalEntry', 'createdBy', 'TEXT', 'TEXT'],
  ['JournalEntry', 'postedBy', 'TEXT', 'TEXT'],
  ['JournalEntry', 'postedAt', 'TIMESTAMP(3)', 'DATETIME'],
  // JournalEntryLine extended fields
  ['JournalEntryLine', 'subAccountId', 'TEXT', 'TEXT'],
  ['JournalEntryLine', 'ledgerFolio', 'TEXT', 'TEXT'],
  ['JournalEntryLine', 'narration', 'TEXT', 'TEXT'],
  ['JournalEntryLine', 'remarks', 'TEXT', 'TEXT'],
  // PosOrder void fields
  ['PosOrder', 'voidedAt', 'TIMESTAMP(3)', 'DATETIME'],
  ['PosOrder', 'voidedBy', 'TEXT', 'TEXT'],
  ['PosOrder', 'voidReason', 'TEXT', 'TEXT'],
]

// Tables that may be missing entirely
const MISSING_TABLES_PG = [
  `CREATE TABLE IF NOT EXISTS "WebhookSubscription" (
    "id" TEXT NOT NULL, "name" TEXT NOT NULL, "url" TEXT NOT NULL, "secret" TEXT NOT NULL,
    "events" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true, "headers" TEXT,
    "lastSentAt" TIMESTAMP(3), "lastStatus" TEXT, "failCount" INTEGER NOT NULL DEFAULT 0,
    "propertyId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
    "id" TEXT NOT NULL, "subscriptionId" TEXT NOT NULL, "event" TEXT NOT NULL,
    "payload" TEXT NOT NULL, "statusCode" INTEGER, "response" TEXT, "duration" INTEGER,
    "success" BOOLEAN NOT NULL, "error" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
  )`,
]

const MISSING_TABLES_SQLITE = [
  `CREATE TABLE IF NOT EXISTS "WebhookSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "url" TEXT NOT NULL, "secret" TEXT NOT NULL,
    "events" TEXT NOT NULL, "active" INTEGER NOT NULL DEFAULT 1, "headers" TEXT,
    "lastSentAt" DATETIME, "lastStatus" TEXT, "failCount" INTEGER NOT NULL DEFAULT 0,
    "propertyId" TEXT, "createdAt" DATETIME NOT NULL DEFAULT (datetime('now')),
    "updatedAt" DATETIME NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY, "subscriptionId" TEXT NOT NULL, "event" TEXT NOT NULL,
    "payload" TEXT NOT NULL, "statusCode" INTEGER, "response" TEXT, "duration" INTEGER,
    "success" INTEGER NOT NULL, "error" TEXT, "createdAt" DATETIME NOT NULL DEFAULT (datetime('now'))
  )`,
]

async function syncSchema() {
  // Don't block server startup — run async
  setTimeout(async () => {
    try {
      const { db } = await import('@/lib/db')

      // Detect PostgreSQL vs SQLite
      let isPostgres = false
      try {
        await db.$queryRaw`SELECT 1 FROM pg_tables LIMIT 1`
        isPostgres = true
      } catch {
        isPostgres = false
      }

      console.log(`[schema-sync] Checking for missing columns/tables (${isPostgres ? 'PostgreSQL' : 'SQLite'})...`)

      let addedColumns = 0
      let addedTables = 0
      let skipped = 0
      let errors = 0

      // 1. Create missing tables
      const tableSQLs = isPostgres ? MISSING_TABLES_PG : MISSING_TABLES_SQLITE
      for (const sql of tableSQLs) {
        try {
          await db.$executeRawUnsafe(sql)
          addedTables++
        } catch {
          // Table likely already exists — that's fine
          skipped++
        }
      }

      // 2. Add missing columns
      for (const [table, column, pgType, sqliteType] of SCHEMA_PATCHES) {
        try {
          let columnExists = false

          if (isPostgres) {
            const cols = await db.$queryRawUnsafe(
              `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = '${column}'`
            ) as Array<{ column_name: string }>
            columnExists = cols.length > 0
          } else {
            const cols = await db.$queryRawUnsafe(`PRAGMA table_info("${table}")`) as Array<{ name: string }>
            columnExists = cols.some(c => c.name === column)
          }

          if (columnExists) {
            skipped++
            continue
          }

          // Add the missing column
          const colType = isPostgres ? pgType : sqliteType
          if (isPostgres) {
            // PostgreSQL: ALTER TABLE ADD COLUMN IF NOT EXISTS
            await db.$executeRawUnsafe(
              `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" ${colType}`
            )
          } else {
            // SQLite: ALTER TABLE ADD COLUMN (no IF NOT EXISTS)
            await db.$executeRawUnsafe(
              `ALTER TABLE "${table}" ADD COLUMN "${column}" ${colType}`
            )
          }
          console.log(`[schema-sync] ✅ Added ${table}.${column}`)
          addedColumns++
        } catch (e) {
          // Column likely already exists or type mismatch — non-fatal
          errors++
        }
      }

      // 3. Add critical indexes (PostgreSQL only)
      if (isPostgres) {
        const indexes = [
          `CREATE INDEX IF NOT EXISTS "FolioTransaction_journalEntryId_idx" ON "FolioTransaction"("journalEntryId")`,
          `CREATE INDEX IF NOT EXISTS "PosOrder_reservationId_idx" ON "PosOrder"("reservationId")`,
          `CREATE INDEX IF NOT EXISTS "PosOrder_folioId_idx" ON "PosOrder"("folioId")`,
          `CREATE INDEX IF NOT EXISTS "LedgerAccount_parentId_idx" ON "LedgerAccount"("parentId")`,
        ]
        for (const idxSQL of indexes) {
          try { await db.$executeRawUnsafe(idxSQL) } catch { /* non-fatal */ }
        }

        // Add critical FK constraints (non-fatal if fails)
        const fks = [
          `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_reservationId_fkey"`,
          `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
          `ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_folioId_fkey"`,
          `ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
        ]
        for (const fkSQL of fks) {
          try { await db.$executeRawUnsafe(fkSQL) } catch { /* non-fatal */ }
        }
      }

      if (addedColumns > 0 || addedTables > 0) {
        console.log(`[schema-sync] ✅ Schema patched: ${addedColumns} columns added, ${addedTables} tables created, ${skipped} already exist, ${errors} errors`)
      } else {
        console.log(`[schema-sync] ✅ Schema is up to date (${skipped} columns checked)`)
      }
    } catch (err) {
      console.warn('[schema-sync] ⚠️ Schema sync failed (non-fatal):', err instanceof Error ? err.message : String(err))
    }
  }, 3000) // 3s delay — let DB connection pool initialize first
}
