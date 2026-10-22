/**
 * Lightweight keep-alive ping endpoint with DB diagnostics.
 */
import { getDbDiagnostics } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const diag = getDbDiagnostics()
  const rawUrl = process.env.DATABASE_URL || ''

  // Step-by-step password decoding analysis
  let urlAnalysis: Record<string, unknown> = {}
  try {
    // Step 1: Raw env var
    urlAnalysis.rawLength = rawUrl.length
    urlAnalysis.rawAtCount = (rawUrl.match(/@/g) || []).length
    urlAnalysis.rawHasPercent40 = rawUrl.includes('%40')

    // Step 2: new URL() parsing
    const u = new URL(rawUrl)
    urlAnalysis.urlUsername = u.username
    urlAnalysis.urlPassword = u.password
    urlAnalysis.urlPasswordLen = u.password.length
    urlAnalysis.urlPasswordHasAt = u.password.includes('@')
    urlAnalysis.urlPasswordHasPercent = u.password.includes('%')
    urlAnalysis.urlHost = u.hostname
    urlAnalysis.urlPort = u.port

    // Step 3: decodeURIComponent of URL.password
    const decodedPass = decodeURIComponent(u.password)
    urlAnalysis.decodedPasswordLen = decodedPass.length
    urlAnalysis.decodedPasswordHasAt = decodedPass.includes('@')
    urlAnalysis.decodedPasswordHasPercent = decodedPass.includes('%')

    // Step 4: pg-connection-string parsing
    const parseMod = await import('pg-connection-string')
    const parsed = parseMod.parse(rawUrl)
    urlAnalysis.pgsUser = parsed.user
    urlAnalysis.pgsPasswordLen = (parsed.password || '').length
    urlAnalysis.pgsPasswordHasAt = (parsed.password || '').includes('@')
    urlAnalysis.pgsPasswordHasPercent = (parsed.password || '').includes('%')
    urlAnalysis.pgsHost = parsed.host
    urlAnalysis.pgsPort = parsed.port
  } catch (err) {
    urlAnalysis.error = (err instanceof Error ? err.message : String(err)).slice(0, 200)
  }

  // Test connection with explicit credentials (bypass URL parsing)
  let explicitTest: { ok: boolean; detail: string } = { ok: false, detail: 'not tested' }
  try {
    const { Client } = await import('pg')
    const parseMod = await import('pg-connection-string')
    const parsed = parseMod.parse(rawUrl)
    // Use parsed credentials directly (not from URL)
    const client = new Client({
      host: parsed.host,
      port: parseInt(parsed.port || '6543'),
      user: parsed.user,
      password: parsed.password,
      database: parsed.database,
      ssl: { rejectUnauthorized: false },
    })
    await client.connect()
    const res = await client.query('SELECT 1 as test')
    await client.end()
    explicitTest = { ok: true, detail: `connected! test=${res.rows[0].test}` }
  } catch (err) {
    explicitTest = { ok: false, detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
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
      },
      urlAnalysis,
      explicitTest,
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}
