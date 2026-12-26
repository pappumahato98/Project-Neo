#!/usr/bin/env node
/**
 * audit-column-types.cjs — PostgreSQL column TYPE-DRIFT detector (+ optional repair).
 *
 * Compares the LIVE database (DATABASE_URL) against prisma/schema.prisma via
 * the generated expectation list in src/lib/schema-patches.json.
 *
 * WHY THIS EXISTS
 * ───────────────
 * SQLSTATE 22P03 — "incorrect binary data format in bind parameter N".
 *
 * Prisma's extended-protocol clients bind each parameter in the BINARY
 * format of the type declared in prisma/schema.prisma (Float → binary
 * float8). PostgreSQL, when the client does not pin parameter types, parses
 * that parameter in the type of the TARGET COLUMN. When the live column has
 * drifted from the schema (e.g. a legacy NUMERIC column where the schema
 * declares Float / DOUBLE PRECISION — observed live on
 * StockMovement.quantity), the binary payload cannot be parsed → 22P03 and
 * every extended-protocol write to that column fails:
 *
 *   INSERT INTO "public"."StockMovement" (...) VALUES ($1..$8)
 *   → ERROR 22P03: incorrect binary data format in bind parameter 5  (quantity)
 *
 * The app runtime is NOT immune by itself — on Prisma 6.x even with
 * pgbouncer=true (src/lib/db.ts), binary float8 binds still occur (each
 * query is wrapped in BEGIN/DEALLOCATE ALL/COMMIT, but the Bind itself is
 * unchanged — verified against Postgres statement logs). The exposed class
 * is therefore EVERY client, runtime included. Closures for this drift:
 *   1. boot-time schema heal (src/lib/schema-heal.ts → repairColumnTypes)
 *      — repairs the auto-fixable float class automatically whenever
 *      writes are allowed (dev/staging, or prod with ALLOW_PROD_WRITES=1),
 *      and stages the SQL into backups/prepared-sql/pending-schema-heal.sql
 *      on write-denied production boots.
 *   2. this CLI (operator-run): report + --fix repair.
 * Bare `new PrismaClient()` operator scripts are normalized too
 * (db/*.mjs, scripts/seed-inventory-extras.js — see scripts/lib/db-url.js).
 *
 * Usage:
 *   node scripts/audit-column-types.cjs            # report drift, exit 1 if any
 *   node scripts/audit-column-types.cjs --fix      # repair the SAFE subset
 *   DATABASE_URL=postgresql://… node scripts/audit-column-types.cjs
 *
 * Auto-fix whitelist (--fix):
 *   expected DOUBLE PRECISION, observed numeric / integer / bigint /
 *   smallint / real / money / text / character varying
 *     → ALTER … TYPE DOUBLE PRECISION USING …::double precision
 *   (lossless for the 22P03 float class). Any other drift is REPORTED with
 *   ready-to-run SQL but never auto-applied.
 *
 * Prints `__AUDIT_TYPES_RESULT__ <json>` as the final line (same convention
 * as check-schema-parity.mjs / snapshot-db.mjs — machine-parsable result).
 */
'use strict'

const path = require('path')
const fs = require('fs')

// Pooler-safe protocol FIRST — this script is itself an operator client.
require('./lib/db-url.js').normalizeProcessEnvDatabaseUrl()

const { PrismaClient } = require('@prisma/client')

const PATCHES_PATH = path.join(__dirname, '..', 'src', 'lib', 'schema-patches.json')

// information_schema.data_type for each base type emitted by
// scripts/generate-schema-patches.js TYPE_MAP (keep both in sync!).
const EXPECTED_DATA_TYPE = {
  'TEXT': 'text',
  'INTEGER': 'integer',
  'BOOLEAN': 'boolean',
  'DOUBLE PRECISION': 'double precision',
  'TIMESTAMP(3)': 'timestamp without time zone',
  'JSONB': 'jsonb',
}

// Observed types that can be safely CAST to DOUBLE PRECISION — the
// auto-fix whitelist. Float drift is the 22P03 class; numeric/int/real/
// money and numeric text all cast cleanly.
const FLOAT_FIXABLE_FROM = new Set([
  'numeric', 'integer', 'bigint', 'smallint', 'real',
  'money', 'text', 'character varying',
])

/** Strip the DEFAULT clause generate-schema-patches.js appends: "TEXT DEFAULT 'x'". */
function baseType(pgType) {
  return String(pgType).split(' DEFAULT ')[0].trim()
}

/** Suggested repair SQL (printed; only the float whitelist is auto-applied). */
function suggestedSql(d) {
  const using =
    d.expected === 'BOOLEAN'
      ? `"${d.column}" <> 0` // int-family → boolean has no direct cast
      : `"${d.column}"::${d.expected}`
  return `ALTER TABLE "${d.table}" ALTER COLUMN "${d.column}" TYPE ${d.expected} USING ${using};`
}

async function main() {
  const fix = process.argv.includes('--fix')

  const url = process.env.DATABASE_URL || ''
  if (!(url.startsWith('postgresql://') || url.startsWith('postgres://'))) {
    console.log('[audit-column-types] DATABASE_URL is not PostgreSQL (SQLite/local dev) — type-drift audit is PostgreSQL-only. Nothing to do.')
    console.log('__AUDIT_TYPES_RESULT__ ' + JSON.stringify({ ok: true, skipped: true }))
    process.exit(0)
  }

  if (!fs.existsSync(PATCHES_PATH)) {
    console.error('[audit-column-types] src/lib/schema-patches.json not found — run `bun run db:schema-patches` first.')
    process.exit(1)
  }
  const patches = JSON.parse(fs.readFileSync(PATCHES_PATH, 'utf8'))

  const prisma = new PrismaClient({ log: ['error'] })
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT table_name, column_name, data_type
         FROM information_schema.columns
        WHERE table_schema = 'public'`,
    )
    const live = new Map(rows.map((r) => [`${r.table_name}.${r.column_name}`, r.data_type]))

    const drift = []
    const missing = []
    const unmapped = []
    const tables = new Set(patches.map((p) => p[0]))

    for (const [table, column, pgType] of patches) {
      const expected = EXPECTED_DATA_TYPE[baseType(pgType)]
      if (!expected) {
        unmapped.push(`${table}.${column} (${baseType(pgType)})`)
        continue
      }
      const observed = live.get(`${table}.${column}`)
      if (observed === undefined) {
        missing.push(`${table}.${column}`)
        continue
      }
      if (observed !== expected) {
        drift.push({ table, column, expected: baseType(pgType), observed })
      }
    }

    console.log(`[audit-column-types] checked ${patches.length} columns across ${tables.size} tables (live: ${rows.length} columns)`)

    if (missing.length) {
      console.log(`\nMISSING COLUMNS (${missing.length}) — the boot-time schema heal creates these; listed for awareness:`)
      for (const m of missing) console.log(`  - ${m}`)
    }
    if (unmapped.length) {
      console.log(`\nUNMAPPED EXPECTED TYPES (${unmapped.length}) — not checked by this audit:`)
      for (const u of unmapped) console.log(`  - ${u}`)
    }

    if (drift.length === 0) {
      console.log('\nNo column type drift — live types match prisma/schema.prisma.')
      console.log('__AUDIT_TYPES_RESULT__ ' + JSON.stringify({ ok: true, drift: 0 }))
      process.exit(0)
    }

    console.log(`\nTYPE DRIFT (${drift.length}) — live column type differs from prisma/schema.prisma:`)
    for (const d of drift) {
      console.log(`  ✗ ${d.table}.${d.column}: expected ${d.expected}, observed ${d.observed}`)
    }

    const fixable = drift.filter(
      (d) => d.expected === 'DOUBLE PRECISION' && FLOAT_FIXABLE_FROM.has(d.observed),
    )
    const manual = drift.filter((d) => !fixable.includes(d))

    if (!fix) {
      console.log('\nSuggested repairs (NOT applied — re-run with --fix to repair the safe float subset):')
      for (const d of drift) console.log(`  ${suggestedSql(d)}`)
      console.log(
        `\nNote: the app itself works despite float drift (simple protocol sends text literals),` +
          ` but any extended-protocol client dies with SQLSTATE 22P03 on these columns.`,
      )
      console.log('__AUDIT_TYPES_RESULT__ ' + JSON.stringify({ ok: false, drift: drift.length }))
      process.exit(1)
    }

    // ── --fix: apply the safe float subset ─────────────────────────────
    const applied = []
    const failed = []
    for (const d of fixable) {
      const sql =
        `ALTER TABLE "${d.table}" ALTER COLUMN "${d.column}" TYPE DOUBLE PRECISION ` +
        `USING "${d.column}"::double precision`
      try {
        await prisma.$executeRawUnsafe(sql)
        applied.push(`${d.table}.${d.column}`)
        console.log(`  ✓ FIXED ${d.table}.${d.column}: ${d.observed} → double precision`)
      } catch (e) {
        failed.push(`${d.table}.${d.column}: ${e.message}`)
        console.error(`  ✗ FAILED ${d.table}.${d.column}: ${e.message}`)
      }
    }
    if (manual.length) {
      console.log(`\nNOT AUTO-FIXABLE (${manual.length}) — review and apply manually:`)
      for (const d of manual) console.log(`  ${suggestedSql(d)}`)
    }

    const remaining = manual.length + failed.length
    if (remaining === 0) {
      console.log(`\nAll drift repaired (${applied.length} column(s) converted to DOUBLE PRECISION).`)
    } else {
      console.log(`\n${applied.length} fixed, ${remaining} remaining (see above).`)
    }
    console.log('__AUDIT_TYPES_RESULT__ ' + JSON.stringify({ ok: remaining === 0, fixed: applied.length, remaining }))
    process.exit(remaining === 0 ? 0 : 1)
  } finally {
    await prisma.$disconnect().catch(() => {})
  }
}

main().catch((e) => {
  console.error('[audit-column-types] fatal:', e && e.message ? e.message : e)
  process.exit(1)
})
