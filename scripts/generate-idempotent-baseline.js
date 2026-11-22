#!/usr/bin/env node
/**
 * generate-idempotent-baseline.js — Rebuilds the single, idempotent
 * Prisma migration baseline from prisma/schema.prisma.
 *
 * WHY THIS EXISTS:
 *   Production (Supabase Postgres) was provisioned with `prisma db push`,
 *   NOT with migrations — `_prisma_migrations` was never baselined. The old
 *   migrations folder mixed a full-schema baseline with stale incremental
 *   migrations that re-created the same tables, so `prisma migrate deploy`
 *   (run as a boot fallback) always died on the very first statement with
 *   PostgreSQL 42P07 (relation "AuthUser" already exists) — noisy, and it
 *   could never succeed on that database.
 *
 *   This script replaces that folder with ONE migration that is safe to run
 *   against ANY database state:
 *     - CREATE TABLE IF NOT EXISTS ...     (missing tables get created,
 *                                            existing ones are skipped)
 *     - CREATE [UNIQUE] INDEX IF NOT EXISTS
 *     - ALTER TABLE ... DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT (FK pair,
 *       same pattern the runtime self-heal uses — no dollar-quoting, so the
 *       script works via `prisma migrate deploy`, `prisma db execute`,
 *       $executeRawUnsafe, AND the Supabase SQL Editor)
 *
 *   Because it is idempotent, ALL repair paths converge:
 *     fresh database      → full schema created
 *     drifted production  → only missing objects are added
 *     already-synced      → no-op, migration recorded as applied
 *
 * WHEN TO RUN:
 *   node scripts/generate-idempotent-baseline.js   (or: bun run db:baseline)
 *
 *   Run AFTER a schema.prisma change IF you want the migration baseline to
 *   track it. Note: regenerating changes the file checksum — environments
 *   where this migration was already recorded in `_prisma_migrations` must
 *   clear that row first (Admin → System Health → Database Schema → Repair
 *   does this, or: DELETE FROM "_prisma_migrations" WHERE finished_at IS
 *   NULL OR migration_name LIKE '%schema_baseline';).
 *
 * The day-to-day schema sync for this project remains:
 *   prisma db push (boot) + runtime self-heal (instrumentation.ts) +
 *   on-demand healAndRetry — the baseline is the defense-in-depth layer for
 *   anyone who prefers `prisma migrate deploy`.
 */

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const SCHEMA_PATH = path.join(ROOT, 'prisma', 'schema.prisma')
const TMP_SCHEMA = path.join(ROOT, 'prisma', '.tmp-baseline-schema.prisma')
const OUT_DIR = path.join(ROOT, 'prisma', 'migrations', '20261122000000_schema_baseline')
const OUT_PATH = path.join(OUT_DIR, 'migration.sql')

const MIGRATION_NAME = '20261122000000_schema_baseline'

function main() {
  if (!fs.existsSync(SCHEMA_PATH)) {
    console.error('[gen-baseline] prisma/schema.prisma not found')
    process.exit(1)
  }

  // ── 1. Temp Postgres-flavoured copy of the schema ────────────────────
  // `migrate diff` needs the provider the target database uses (production
  // is PostgreSQL; the sandbox schema file says sqlite and setup-prisma.js
  // flips it at deploy time — we flip it here for the diff only).
  let schema = fs.readFileSync(SCHEMA_PATH, 'utf8')
  if (/provider\s*=\s*"sqlite"/.test(schema)) {
    schema = schema.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"')
  }
  // directUrl is only valid for real deployments; drop it so the diff never
  // tries to resolve DATABASE_DIRECT_URL.
  schema = schema.replace(/\n\s*directUrl\s*=\s*env\("DATABASE_DIRECT_URL"\)/, '')
  fs.writeFileSync(TMP_SCHEMA, schema)

  try {
    // ── 2. Generate the from-empty DDL with the Prisma engine ──────────
    // (authoritative type mapping — identical to what a real migration
    // would contain: TEXT / TIMESTAMP(3) / BOOLEAN / JSONB ...)
    const env = {
      ...process.env,
      // Dummy URL — `migrate diff --from-empty --to-schema-datamodel` never
      // connects, the value just has to parse.
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/postgres',
    }
    const sql = execFileSync(
      'npx',
      ['prisma', 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', TMP_SCHEMA, '--script'],
      { env, timeout: 120_000, encoding: 'utf8', cwd: ROOT },
    )

    // ── 3. Transform into idempotent statements ────────────────────────
    const transformed = transformToIdempotent(sql)

    // ── 4. Write the baseline migration ────────────────────────────────
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const header = [
      '-- ══════════════════════════════════════════════════════════════════',
      '-- IDEMPOTENT SCHEMA BASELINE — safe on ANY database state.',
      '--',
      '-- Production was provisioned with `prisma db push`, so a classic',
      '-- non-baselined `migrate deploy` used to fail with 42P07 (relation',
      '-- already exists). Every statement below is guarded:',
      '--   * tables/indexes  → IF NOT EXISTS',
      '--   * foreign keys     → DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT',
      '-- so this migration converges the schema no matter what already',
      '-- exists: fresh DBs get everything, drifted DBs get only what is',
      '-- missing, synced DBs no-op and just record the migration.',
      '--',
      '-- Regenerate after schema.prisma changes with:',
      '--   bun run db:baseline',
      '-- (and clear stale _prisma_migrations rows for this name first —',
      '-- Admin → System Health → Database Schema → Repair does that).',
      '--',
      '-- It can also be pasted as-is into the Supabase SQL Editor for a',
      '-- manual production repair.',
      '-- ══════════════════════════════════════════════════════════════════',
      '',
    ].join('\n')
    fs.writeFileSync(OUT_PATH, header + transformed.sql + '\n')

    console.log(`[gen-baseline] ✅ Wrote ${path.relative(ROOT, OUT_PATH)}`)
    console.log(`[gen-baseline]    ${transformed.counts.tables} tables, ${transformed.counts.indexes} indexes, ${transformed.counts.fks} foreign keys, ${transformed.counts.other} other statements`)
    console.log(`[gen-baseline]    The migrations folder should contain ONLY this baseline.`)
    console.log(`[gen-baseline]    If environments already recorded '${MIGRATION_NAME}', clear those rows before re-deploying.`)
  } finally {
    try { fs.unlinkSync(TMP_SCHEMA) } catch { /* already gone */ }
  }
}

/**
 * Transform prisma-generated DDL into idempotent DDL.
 *
 * Statement splitting: this schema contains no semicolons inside string
 * literals (all @default values are plain words/numbers) and no function
 * bodies, so splitting on ';' is exact. The transform FAILS LOUDLY on any
 * statement shape it does not recognise — never emit something unverified.
 */
function transformToIdempotent(sql) {
  const counts = { tables: 0, indexes: 0, fks: 0, other: 0 }
  const out = []

  // Split into statements, keeping leading comment lines attached.
  const chunks = sql.split(';').map(c => c.trim()).filter(Boolean)

  for (const chunk of chunks) {
    const lines = chunk.split('\n')
    const comments = lines.filter(l => l.trim().startsWith('--'))
    const stmt = lines.filter(l => !l.trim().startsWith('--')).join('\n').trim()

    if (!stmt) continue // comment-only chunk (e.g. trailing header)

    if (/^CREATE SCHEMA/i.test(stmt)) {
      // Prisma already emits IF NOT EXISTS here; normalise anyway.
      const safe = /^CREATE SCHEMA IF NOT EXISTS/i.test(stmt)
        ? stmt
        : stmt.replace(/^CREATE SCHEMA/i, 'CREATE SCHEMA IF NOT EXISTS')
      out.push([...comments, safe].join('\n') + ';')
      counts.other++
      continue
    }

    if (/^CREATE TABLE /i.test(stmt)) {
      out.push([...comments, stmt.replace(/^CREATE TABLE /i, 'CREATE TABLE IF NOT EXISTS ')].join('\n') + ';')
      counts.tables++
      continue
    }

    if (/^CREATE (UNIQUE )?INDEX /i.test(stmt)) {
      out.push([...comments, stmt.replace(/^CREATE (UNIQUE )?INDEX /i, 'CREATE $1INDEX IF NOT EXISTS ')].join('\n') + ';')
      counts.indexes++
      continue
    }

    const fkMatch = stmt.match(/^ALTER TABLE ("[^"]+") ADD CONSTRAINT ("[^"]+") FOREIGN KEY /i)
    if (fkMatch) {
      const [, table, constraint] = fkMatch
      // Same DROP+ADD pattern the runtime self-heal uses (schema-heal.ts):
      // no dollar-quoted DO blocks, so ANY executor can run it —
      // prisma migrate deploy's statement splitter, db execute,
      // $executeRawUnsafe, and the Supabase SQL Editor.
      out.push([...comments, `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${constraint};`].join('\n'))
      out.push(stmt + ';')
      counts.fks++
      continue
    }

    if (/^ALTER TABLE /i.test(stmt)) {
      // Unexpected ALTER variant (e.g. ADD GENERATED for autoincrement).
      // This schema has none — fail loudly rather than emit non-idempotent SQL.
      console.error('[gen-baseline] ❌ Unrecognised ALTER statement — refusing to emit non-idempotent SQL:')
      console.error(stmt.slice(0, 200))
      process.exit(1)
    }

    console.error('[gen-baseline] ❌ Unrecognised statement — refusing to emit non-idempotent SQL:')
    console.error(stmt.slice(0, 200))
    process.exit(1)
  }

  return { sql: out.join('\n\n'), counts }
}

main()
