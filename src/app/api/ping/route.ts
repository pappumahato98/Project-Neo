/**
 * Lightweight keep-alive ping endpoint with DB diagnostics.
 */
import { getDbDiagnostics } from '@/lib/db'

export const dynamic = 'force-dynamic'

function redactUrl(url: string): string {
  // Redact password but show its length and whether it has special chars
  return url.replace(/\/\/([^:]+):([^@]+)@/, (_, user, pass) => {
    return `//${user}:${pass.length}chars${pass.includes('%') ? '+pct' : ''}${pass.includes('@') ? '+at' : ''}@`
  })
}

export async function GET() {
  const diag = getDbDiagnostics()
  const rawUrl = process.env.DATABASE_URL || ''
  const rawDirectUrl = process.env.DATABASE_DIRECT_URL || ''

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
        // Detailed URL analysis
        rawUrlRedacted: redactUrl(rawUrl),
        rawDirectUrlRedacted: rawDirectUrl ? redactUrl(rawDirectUrl) : '(not set)',
        rawUrlLength: rawUrl.length,
        rawUrlHasPercent: rawUrl.includes('%'),
        rawUrlHasAt: (rawUrl.match(/@/g) || []).length,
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
