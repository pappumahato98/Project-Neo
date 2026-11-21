import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireRole } from '@/lib/security/auth-helpers'
import { quickHealth, runDiagnostics } from '@/lib/resilience/health'

/**
 * System health API — the app-facing heartbeat of the resilience layer.
 *
 *   GET  /api/system/health   → quick health report (cached probes):
 *                                every module's live status + breaker,
 *                                database, server, mini-services, open
 *                                incident count. Used by the frontend
 *                                module gates (30s poll) and the admin
 *                                System Health overview. (auth required)
 *
 *   POST /api/system/health   → run FULL diagnostics (admin/gm/manager):
 *                                per-module DB table probes, frontend
 *                                crash stats, fresh service probes —
 *                                every failing component comes back with
 *                                actionable fix points.
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const report = await quickHealth()
    return NextResponse.json(report, { headers: NO_STORE })
  } catch (error) {
    // the health endpoint itself must never 500 hard — report the failure
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        overall: 'critical',
        error: 'Health aggregation failed',
        detail: msg.slice(0, 200),
      },
      { status: 200, headers: NO_STORE },
    )
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const roleErr = await requireRole('admin', 'gm', 'manager')(request, auth.user)
  if (roleErr) return roleErr

  const report = await runDiagnostics()
  return NextResponse.json(report, { headers: NO_STORE })
}
