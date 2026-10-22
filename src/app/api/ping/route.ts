/**
 * Lightweight keep-alive ping endpoint with DB diagnostics.
 */
import { getDbDiagnostics } from '@/lib/db'

export const dynamic = 'force-dynamic'

function redactUrl(url: string): string {
  return url.replace(/\/\/([^:]+):([^@]+)@/, (_, user, pass) => {
    return `//${user}:${pass.length}chars@`
  })
}

export async function GET() {
  const diag = getDbDiagnostics()
  const rawUrl = process.env.DATABASE_URL || ''
  const rawDirectUrl = process.env.DATABASE_DIRECT_URL || ''

  // Test multiple connection modes
  const tests: Record<string, { ok: boolean; detail: string }> = {}

  // Test 1: Original URL (pooler port 6543)
  try {
    const { Client } = await import('pg')
    const client = new Client({ connectionString: rawUrl, ssl: { rejectUnauthorized: false } })
    await client.connect()
    const res = await client.query('SELECT 1 as test')
    await client.end()
    tests.pooler6543 = { ok: true, detail: `ok (test=${res.rows[0].test})` }
  } catch (err) {
    tests.pooler6543 = { ok: false, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }

  // Test 2: Session mode pooler (port 5432 with pooler hostname)
  try {
    const { Client } = await import('pg')
    // Replace :6543 with :5432 in the URL
    const sessionUrl = rawUrl.replace(':6543', ':5432')
    const client = new Client({ connectionString: sessionUrl, ssl: { rejectUnauthorized: false } })
    await client.connect()
    const res = await client.query('SELECT 1 as test')
    await client.end()
    tests.pooler5432 = { ok: true, detail: `ok (test=${res.rows[0].test})` }
  } catch (err) {
    tests.pooler5432 = { ok: false, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }

  // Test 3: Direct connection (db.project-ref.supabase.co:5432)
  try {
    const { Client } = await import('pg')
    const parseMod = await import('pg-connection-string')
    const parsed = parseMod.parse(rawUrl)
    const projectRef = (parsed.user || '').split('.')[1] || ''
    const directUrl = `postgresql://postgres.${projectRef}:${encodeURIComponent(parsed.password || '')}@db.${projectRef}.supabase.co:5432/postgres`
    const client = new Client({ connectionString: directUrl, ssl: { rejectUnauthorized: false } })
    await client.connect()
    const res = await client.query('SELECT 1 as test')
    await client.end()
    tests.direct = { ok: true, detail: `ok (test=${res.rows[0].test})` }
  } catch (err) {
    tests.direct = { ok: false, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }

  return Response.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      db: {
        envUrl: diag.envUrl,
        directUrl: diag.directUrl,
        isPostgres: diag.isPostgres,
        isSupabase: diag.isSupabase,
        rawUrlRedacted: redactUrl(rawUrl),
        rawDirectUrlRedacted: rawDirectUrl ? redactUrl(rawDirectUrl) : '(not set)',
        tests,
      },
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}
