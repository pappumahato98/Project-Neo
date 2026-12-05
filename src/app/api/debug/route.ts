import { NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { isStaleDbHostError, STALE_DB_HOST_FIX, PREPARED_STATEMENT_LOST_FIX } from '@/lib/api-error-detail'
import { getDbHostHealInfo } from '@/lib/db-host-heal'
import { requireAuth } from '@/lib/security/auth-helpers'

// GET /api/debug — Diagnose deployment issues (admin only)
export async function GET(request: Request) {
  const auth = await requireAuth(request as any, ['admin'])
  if (auth instanceof NextResponse) return auth
  const checks: Array<{ name: string; ok: boolean; detail: string }> = []

  // 1. Check env vars
  // SECURITY FIX (M-6): never echo secret material to the client — not even
  // substrings. Previously the first 30 chars of DATABASE_URL (embeds the DB
  // password) and SUPABASE_SERVICE_ROLE_KEY (full RLS-bypass key) were
  // returned in the response. Presence/shape only now.
  const envVars: Record<string, string | undefined> = {
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  }

  for (const [key, value] of Object.entries(envVars)) {
    if (!value) {
      checks.push({ name: key, ok: false, detail: 'MISSING' })
    } else {
      if (key === 'DATABASE_URL') {
        // Pooler-safety check: the raw env URL should carry pgbouncer=true so
        // EVERY client reading it (app runtime self-heals, but operator
        // scripts / one-off shells read the RAW URL) is prepared-statement-safe
        // on Supavisor. `prepare=false` is a postgres.js parameter — NOT a
        // Prisma one; the Prisma remedy is pgbouncer=true (simple protocol).
        //
        // Host family (aws-0/aws-1 …) is surfaced — NOT secret — because
        // Supabase migrates poolers: a URL pinned to an old family resolves
        // and accepts TCP, then fails the tenant lookup with
        // "tenant/user postgres.<ref> not found" BEFORE auth. Comparing this
        // line with Supabase Dashboard → Settings → Database spots it fast.
        const hasPgbouncer = value.includes('pgbouncer=')
        const port = value.match(/:(\d+)\//)?.[1]
        const host = value.match(/@([^:@/]+)(?::\d+)?\//)?.[1] ?? '(not parsed)'
        checks.push({
          name: key,
          ok: hasPgbouncer,
          detail: `host=${host}, port=${port}, pgbouncer=${hasPgbouncer} (app runtime self-heals via @/lib/db-url; scripts read the raw URL — set it at the source)`,
        })
      } else if (key === 'DIRECT_URL') {
        const port = value.match(/:(\d+)\//)?.[1]
        checks.push({
          name: key,
          ok: port === '5432',
          detail: `port=${port} (should be 5432)`,
        })
      } else {
        checks.push({
          name: key,
          ok: true,
          detail: `set (${value.length} chars)`,
        })
      }
    }
  }

  // 2. Pooler-host heal state (informational — aws-0 → aws-1 family
  //    migrations). The boot sequence probes the host family with a
  //    credential-free startup message and remaps DATABASE_URL when the
  //    tenant moved (scripts/lib/db-host-heal.js). Hosts and reason only —
  //    never the URL, never credentials.
  const heal = getDbHostHealInfo()
  checks.push({
    name: 'db.host_heal',
    ok: !heal || heal.changed || !heal.staleDetected,
    detail: heal
      ? heal.changed
        ? `healed ${heal.fromHost} → ${heal.toHost} at boot (${new Date(heal.at).toISOString()}) — refresh the deployment env var when convenient`
        : heal.staleDetected
          ? `stale host detected but NOT healed: ${heal.reason}`
          : `not needed (${heal.reason})`
      : 'not run in this process yet',
  })

  // 3. Test DB connection
  try {
    const userCount = await db.authUser.count()
    checks.push({
      name: 'db.connect',
      ok: true,
      detail: `${userCount} users in DB`,
    })
  } catch (err) {
    if (isPoolTimeoutError(err)) return poolTimeoutResponse()
    const msg = err instanceof Error ? err.message : String(err)
    checks.push({
      name: 'db.connect',
      ok: false,
      detail: isStaleDbHostError(err)
        ? `${STALE_DB_HOST_FIX} — raw: ${msg.substring(0, 120)}`
        : msg.substring(0, 200),
    })
  }

  // 4. Check Supabase config (read-only — no hardcoded passwords, no sign-in attempt)
  const hasSupabaseUrl = !!process.env.NEXT_PUBLIC_SUPABASE_URL
  const hasSupabaseKey = !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  checks.push({
    name: 'supabase.config',
    ok: hasSupabaseUrl && hasSupabaseKey,
    detail: `URL=${hasSupabaseUrl}, Key=${hasSupabaseKey}`,
  })

  // 5. Check if admin user exists in AuthUser table
  try {
    const adminUser = await db.authUser.findFirst({
      where: { role: 'admin', active: true },
      select: { id: true, email: true, role: true },
    })
    if (adminUser) {
      checks.push({
        name: 'admin.exists',
        ok: true,
        detail: `${adminUser.email} (${adminUser.role})`,
      })
    } else {
      checks.push({
        name: 'admin.exists',
        ok: false,
        detail: 'No active admin user found — run seed',
      })
    }
  } catch (err) {
    if (isPoolTimeoutError(err)) return poolTimeoutResponse()
    const msg = err instanceof Error ? err.message : String(err)
    checks.push({
      name: 'admin.exists',
      ok: false,
      detail: `DB query failed: ${msg.substring(0, 150)}`,
    })
  }

  const allOk = checks.every((c) => c.ok)

  // Diagnosis for the two Supavisor failure classes seen in production:
  // 26000 (missing pgbouncer=true) and the stale-pooler-host ENOTFOUND
  // (tenant lookup fails before auth — the host family moved or the
  // project is paused). One surface, both remedies.
  const dbConnect = checks.find((c) => c.name === 'db.connect')
  const hint = dbConnect && !dbConnect.ok && isStaleDbHostError(dbConnect.detail)
    ? `${STALE_DB_HOST_FIX} (compare the host above with Supabase Dashboard → Project Settings → Database → Connection string).`
    : `If db.connect fails with SQLSTATE 26000 "prepared statement does not exist" (Supavisor/PgBouncer + Prisma): ${PREPARED_STATEMENT_LOST_FIX}.`

  return NextResponse.json(
    {
      status: allOk ? 'ok' : 'error',
      checks,
      hint,
    },
    { status: allOk ? 200 : 500 }
  )
}
