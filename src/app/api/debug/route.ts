import { NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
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
        const hasPgbouncer = value.includes('pgbouncer=true')
        const hasPrepareFalse = value.includes('prepare=false')
        const port = value.match(/:(\d+)\//)?.[1]
        checks.push({
          name: key,
          ok: hasPgbouncer && hasPrepareFalse,
          detail: `port=${port}, pgbouncer=${hasPgbouncer}, prepare=false=${hasPrepareFalse}`,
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

  // 2. Test DB connection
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
      detail: msg.substring(0, 200),
    })
  }

  // 3. Check Supabase config (read-only — no hardcoded passwords, no sign-in attempt)
  const hasSupabaseUrl = !!process.env.NEXT_PUBLIC_SUPABASE_URL
  const hasSupabaseKey = !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  checks.push({
    name: 'supabase.config',
    ok: hasSupabaseUrl && hasSupabaseKey,
    detail: `URL=${hasSupabaseUrl}, Key=${hasSupabaseKey}`,
  })

  // 4. Check if admin user exists in AuthUser table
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

  return NextResponse.json(
    {
      status: allOk ? 'ok' : 'error',
      checks,
      hint:
        'If db.connect fails with "prepared statement already exists", ensure DATABASE_URL ends with ?pgbouncer=true&prepare=false',
    },
    { status: allOk ? 200 : 500 }
  )
}
