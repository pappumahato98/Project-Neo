/**
 * Lightweight keep-alive ping endpoint with DB diagnostics.
 */
import { getDbDiagnostics } from '@/lib/db'

export const dynamic = 'force-dynamic'

function redactUrl(url: string): string {
  return url.replace(/\/\/([^:]+):([^@]+)@/, (_, user, pass) => {
    return `//${user}:${pass.length}chars${pass.includes('%') ? '+pct' : ''}${pass.includes('@') ? '+at' : ''}@`
  })
}

/** Parse a PostgreSQL URL into components */
function parsePgUrl(url: string) {
  try {
    const u = new URL(url)
    return {
      host: u.hostname,
      port: u.port,
      user: u.username,
      pass: u.password,
      passLen: u.password.length,
      passHasAt: u.password.includes('@'),
      passHasPercent: u.password.includes('%'),
      db: u.pathname.slice(1),
    }
  } catch {
    return { error: 'invalid URL' }
  }
}

export async function GET() {
  const diag = getDbDiagnostics()
  const rawUrl = process.env.DATABASE_URL || ''
  const rawDirectUrl = process.env.DATABASE_DIRECT_URL || ''

  // Parse the URL to see how the runtime interprets it
  const parsedUrl = parsePgUrl(rawUrl)

  // Test 1: Raw pg connection with the URL as-is
  let rawPgResult: { ok: boolean; detail: string } = { ok: false, detail: 'not tested' }
  try {
    const { Client } = await import('pg')
    const client = new Client({
      connectionString: rawUrl,
      ssl: { rejectUnauthorized: false },
    })
    await client.connect()
    const res = await client.query('SELECT 1 as test')
    await client.end()
    rawPgResult = { ok: true, detail: `connected (test=${res.rows[0].test})` }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    rawPgResult = { ok: false, detail: msg.slice(0, 300) }
  }

  // Test 2: Try session mode (port 5432) instead of pooler (port 6543)
  let sessionResult: { ok: boolean; detail: string } = { ok: false, detail: 'not tested' }
  if (rawDirectUrl) {
    try {
      const { Client } = await import('pg')
      const client = new Client({
        connectionString: rawDirectUrl,
        ssl: { rejectUnauthorized: false },
      })
      await client.connect()
      const res = await client.query('SELECT 1 as test')
      await client.end()
      sessionResult = { ok: true, detail: `connected via session mode (test=${res.rows[0].test})` }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      sessionResult = { ok: false, detail: msg.slice(0, 300) }
    }
  } else {
    // Try constructing the direct URL from the pooler URL
    try {
      const { Client } = await import('pg')
      const u = new URL(rawUrl)
      // Replace pooler host with direct host
      const ref = u.hostname.split('.')[0] // e.g., 'aws-1-ap-south-1'
      // Direct connection uses: db.[project-ref].supabase.co:5432
      const projectRef = u.username.split('.')[1] // e.g., 'kiqnyuwypqhpjwamrqob'
      const directUrl = `postgresql://postgres.${projectRef}:${u.password}@db.${projectRef}.supabase.co:5432/postgres`
      const client = new Client({
        connectionString: directUrl,
        ssl: { rejectUnauthorized: false },
      })
      await client.connect()
      const res = await client.query('SELECT 1 as test')
      await client.end()
      sessionResult = { ok: true, detail: `connected via direct mode (test=${res.rows[0].test})` }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      sessionResult = { ok: false, detail: msg.slice(0, 300) }
    }
  }

  return Response.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      db: {
        envUrl: diag.envUrl,
        activeUrl: diag.dbUrl,
        directUrl: diag.directUrl,
        isPostgres: diag.isPostgres,
        isSupabase: diag.isSupabase,
        isSQLite: diag.isSQLite,
        rawUrlRedacted: redactUrl(rawUrl),
        rawDirectUrlRedacted: rawDirectUrl ? redactUrl(rawDirectUrl) : '(not set)',
        parsedUrl: parsedUrl.error ? parsedUrl : {
          ...parsedUrl,
          pass: `(${parsedUrl.passLen}chars)`, // Don't expose the actual password
        },
        testPooler: rawPgResult,
        testSession: sessionResult,
      },
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  )
}
