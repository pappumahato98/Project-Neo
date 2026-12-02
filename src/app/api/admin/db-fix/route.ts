import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { apiForbidden } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'
import { withErrorDetail, sanitizeErrorText } from '@/lib/api-error-detail'
import { auditSchema, cleanMigrationBookkeeping, healSchema } from '@/lib/schema-heal'
import { prodWritesDenied } from '@/lib/security/db-guard'

/**
 * POST /api/admin/db-fix — Database schema audit + repair.
 *
 * Actions:
 *   { action: 'status' }    (default) — read-only audit: which tables and
 *                             columns are missing relative to the Prisma
 *                             schema, plus _prisma_migrations health.
 *   { action: 'repair' }    — run the idempotent self-heal (missing tables,
 *                             columns, critical indexes + FKs), clear
 *                             poisoned migration bookkeeping, re-audit.
 *   { action: 'full-sync' } — heavy hammer: `prisma db push` via CLI.
 *
 * Why repair instead of migrations: production was provisioned with
 * `prisma db push`, so classic `prisma migrate deploy` died with 42P07
 * (relation already exists) on the very first CREATE TABLE. The heal path
 * applies only what is missing, over the app's own connection, with
 * IF NOT EXISTS everywhere — safe to run any number of times.
 *
 * SECURITY: responses carry object names and counts only — never SQL,
 * raw driver messages, or build paths.
 */

// The single idempotent baseline migration (prisma/migrations/…). Its
// _prisma_migrations rows are cleared during repair so a regenerated
// baseline re-applies as a no-op instead of tripping a checksum mismatch.
const BASELINE_MIGRATION_NAME = '20261122000000_schema_baseline'

export const POST = withModuleResilience(POSTHandler)

function countMissingColumns(a: { missingColumns: Array<{ columns: string[] }> }): number {
  return a.missingColumns.reduce((n, t) => n + t.columns.length, 0)
}

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  if (auth.user.role !== 'admin') {
    return apiForbidden('Admin access required')
  }

  const body = await req.json().catch(() => ({}))
  const action = body?.action || 'status'

  // ── status: read-only audit ──────────────────────────────────────────
  if (action === 'status') {
    try {
      const audit = await auditSchema(db)
      return NextResponse.json({
        provider: audit.provider,
        expectedTables: audit.expectedTables,
        existingTables: audit.existingTables,
        missingTables: audit.missingTables,
        missingColumns: audit.missingColumns,
        migrationState: audit.migrationState,
        ok: audit.ok,
        summary: audit.ok
          ? `Schema is in sync (${audit.existingTables}/${audit.expectedTables} tables present)`
          : `Missing ${audit.missingTables.length} table(s) and ${countMissingColumns(audit)} column(s)`,
      })
    } catch (e: unknown) {
      // SECURITY: raw driver errors can carry SQL + build paths — sanitize.
      return NextResponse.json({ error: withErrorDetail('Could not audit the database schema', e) }, { status: 500 })
    }
  }

  // ── repair: idempotent heal + migration bookkeeping cleanup ─────────
  if (action === 'repair') {
    try {
      const before = await auditSchema(db)

      // 1. Create missing tables, add missing columns, ensure critical
      //    indexes + FKs. Idempotent; errors are counted per item inside.
      const heal = await healSchema({ db, log: true, full: true })

      // L3: on a production-classified instance the guard denies every
      // write — healSchema DEFERRED (read-only pre-checks only) and staged
      // the exact SQL for the operator. Nothing was attempted or applied.
      if (heal.deferred) {
        return NextResponse.json({
          status: 'deferred',
          deferred: true,
          repaired: false,
          preparedSqlPath: heal.prepared?.path ?? null,
          message:
            'Production-classified database — writes are denied by the db-guard (Five-Layer Defense L1/L4). ' +
            'The exact healing SQL has been staged for the operator path: apply it during a human-approved ' +
            'deployment window (ALLOW_PROD_WRITES=1) or with the owner role. Nothing was executed.',
          before: {
            missingTables: before.missingTables.length,
            missingColumns: countMissingColumns(before),
          },
          heal: {
            tablesCreated: 0,
            columnsAdded: 0,
            alreadyPresent: 0,
            errors: 0,
          },
          migrationRowsCleared: 0,
          after: {
            provider: before.provider,
            expectedTables: before.expectedTables,
            existingTables: before.existingTables,
            missingTables: before.missingTables,
            missingColumns: before.missingColumns,
            migrationState: before.migrationState,
            ok: before.ok,
            summary: before.ok
              ? `Schema is in sync (${before.existingTables}/${before.expectedTables} tables present)`
              : `Missing ${before.missingTables.length} table(s) and ${countMissingColumns(before)} column(s)`,
          },
        })
      }

      // 2. Clear failed/stale migration rows so `prisma migrate deploy`
      //    (opt-in path) can re-apply the idempotent baseline cleanly.
      const migrationRowsCleared = await cleanMigrationBookkeeping(db, BASELINE_MIGRATION_NAME)

      // 3. Re-audit to report the result.
      const after = await auditSchema(db)

      return NextResponse.json({
        status: after.ok ? 'ok' : heal.errors > 0 ? 'partial' : 'ok',
        repaired: after.ok && !before.ok,
        before: {
          missingTables: before.missingTables.length,
          missingColumns: countMissingColumns(before),
        },
        heal: {
          tablesCreated: heal.tablesCreated,
          columnsAdded: heal.columnsAdded,
          alreadyPresent: heal.skipped,
          errors: heal.errors,
        },
        migrationRowsCleared,
        after: {
          provider: after.provider,
          expectedTables: after.expectedTables,
          existingTables: after.existingTables,
          missingTables: after.missingTables,
          missingColumns: after.missingColumns,
          migrationState: after.migrationState,
          ok: after.ok,
          summary: after.ok
            ? `Schema is in sync (${after.existingTables}/${after.expectedTables} tables present)`
            : `Missing ${after.missingTables.length} table(s) and ${countMissingColumns(after)} column(s)`,
        },
      })
    } catch (e: unknown) {
      return NextResponse.json({ error: withErrorDetail('Could not repair the database schema', e) }, { status: 500 })
    }
  }

  // ── full-sync: prisma db push via CLI (heavy hammer) ────────────────
  if (action === 'full-sync') {
    // L3 Human Approval Gate: the prisma CLI does NOT travel through the
    // runtime db-guard (it holds its own connection), so this endpoint
    // would otherwise be a one-click, unreviewed schema write against a
    // production-classified database. On prod it is refused here — the
    // prepared-SQL artifact + an ALLOW_PROD_WRITES=1 deployment window (or
    // the operator running the CLI by hand) are the sanctioned paths.
    if (prodWritesDenied()) {
      return NextResponse.json(
        {
          error: 'Schema sync is blocked on a production-classified database',
          code: 'SCHEMA_SYNC_BLOCKED_IN_PRODUCTION',
          detail:
            'prisma db push is a gated destructive action (Five-Layer Defense L3). Apply the prepared SQL ' +
            '(backups/prepared-sql/pending-schema-heal.sql) or run the deploy during a human-approved ' +
            'ALLOW_PROD_WRITES=1 window.',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    try {
      const { execSync } = await import('child_process')
      const output = execSync('npx prisma db push 2>&1', {
        timeout: 120_000,
        env: { ...process.env },
      }).toString()
      // SECURITY: prisma CLI output embeds absolute paths — sanitize.
      return NextResponse.json({ status: 'ok', output: sanitizeErrorText(output, 2000) })
    } catch (e: unknown) {
      const err = e as { stdout?: string; stderr?: string; message?: string }
      return NextResponse.json({
        status: 'error',
        // SECURITY: prisma CLI output embeds absolute paths and environment
        // details — sanitize before it reaches the browser.
        output: sanitizeErrorText(err.stdout || '', 1000),
        error: sanitizeErrorText(err.stderr || err.message || 'Schema sync failed', 1000),
      })
    }
  }

  return NextResponse.json({
    error: 'Unknown action',
    availableActions: ['status', 'repair', 'full-sync'],
  }, { status: 400 })
}
