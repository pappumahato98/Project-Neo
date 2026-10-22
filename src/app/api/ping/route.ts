/**
 * Ultra-lightweight keep-alive ping endpoint.
 *
 * Used by cron jobs / UptimeRobot / Render cron to prevent
 * free-tier spin-down (Render sleeps after 15 min inactivity).
 *
 * This endpoint does NO database queries — just returns 200 immediately.
 * For a full health check with DB connectivity, use /api/health instead.
 */
import { getDbDiagnostics } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const diag = getDbDiagnostics()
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
