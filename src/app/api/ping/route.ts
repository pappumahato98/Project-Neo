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

export async function GET() {
  const diag = getDbDiagnostics()
  const rawUrl = process.env.DATABASE_URL || ''
  const rawDirectUrl = process.env.DATABASE_DIRECT_URL || ''

  // Try raw pg connection (bypasses Prisma) to isolate the issue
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
    rawPgResult = { ok: false, detail: msg.slice(0, 200) }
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
        rawUrlLength: rawUrl.length,
        rawUrlHasPercent: rawUrl.includes('%'),
        rawUrlAtCount: (rawUrl.match(/@/g) || []).length,
        rawPgTest: rawPgResult,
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
