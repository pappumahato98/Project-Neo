import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, checkRateLimit } from '@/lib/security/auth-helpers'
import { listIncidents, recordIncident, type IncidentComponent, type IncidentSeverity } from '@/lib/resilience/incidents'
import { findModule, moduleFixPoints } from '@/lib/resilience/modules'

/**
 * System incidents API — the bug/crash/shutdown stream.
 *
 *   GET  /api/system/incidents?status=&severity=&component=&module=&limit=
 *        → incidents merged from the DB + memory ring (DB-down incidents
 *          survive in the ring), newest first, unresolved first.
 *
 *   POST /api/system/incidents   → FRONTEND crash report. The upgraded
 *        ModuleErrorBoundary posts render crashes here so browser-side
 *        failures appear on Admin → System Health with the same fix-point
 *        treatment as backend errors. Strictly sanitized: module key is
 *        whitelisted against the catalog, all strings capped.
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

const COMPONENTS: IncidentComponent[] = ['backend', 'frontend', 'database', 'server', 'service', 'external']
const SEVERITIES: IncidentSeverity[] = ['critical', 'high', 'medium', 'low']

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status') ?? 'all'
  const severity = searchParams.get('severity') ?? 'all'
  const component = searchParams.get('component') ?? 'all'
  const moduleKey = searchParams.get('module') ?? 'all'
  const limit = Number(searchParams.get('limit') ?? 50) || 50

  const incidents = await listIncidents({
    status: (SEVERITIES.includes(severity as IncidentSeverity) || ['all', 'open', 'acknowledged', 'resolved'].includes(status))
      ? status as never
      : 'all',
    severity: severity as never,
    component: component as never,
    moduleKey,
    limit,
  })

  return NextResponse.json({ incidents, generatedAt: new Date().toISOString() }, { headers: NO_STORE })
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // tighter rate limit — crash reports can come in bursts (retry loops)
  const rateErr = await checkRateLimit(request, 'api:write', `incident-report:${auth.user.userId}`)
  if (rateErr) return rateErr

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE })
  }

  const moduleKey = String(body.moduleKey ?? '')
  const mod = findModule(moduleKey)
  if (!mod) {
    return NextResponse.json({ error: 'Unknown module key' }, { status: 400, headers: NO_STORE })
  }

  // ── sanitize: cap every free-form string, strip anything token-like ──
  const clean = (v: unknown, max: number): string =>
    String(v ?? '')
      .replace(/[?&](token|access_token|secret|password)=[^&\s]+/gi, '') // query-string secrets
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
      .slice(0, max)

  const errorMessage = clean(body.error, 600)
  if (!errorMessage) {
    return NextResponse.json({ error: 'error message is required' }, { status: 400, headers: NO_STORE })
  }

  const reportedComponent = String(body.component ?? 'frontend')
  const component: IncidentComponent = COMPONENTS.includes(reportedComponent as IncidentComponent)
    ? reportedComponent as IncidentComponent
    : 'frontend'

  const stack = clean(body.stack, 900)
  const subModule = clean(body.subModule, 120)
  const userAgent = clean(body.userAgent, 200)

  const incident = recordIncident({
    moduleKey: mod.key,
    moduleName: mod.name,
    component,
    severity: 'medium',
    title: `${mod.name} crashed in the browser`,
    message: subModule ? `${subModule}: ${errorMessage}` : errorMessage,
    errorCode: 'FRONTEND_CRASH',
    suggestions: [
      'The error boundary contained the crash — every other module kept working',
      'Retry the module (the boundary offers a Retry button) or hard-reload for a fresh bundle',
      'Cross-check backend incidents at the same timestamp — frontend crashes often mirror API failures',
      'If only this module crashes repeatedly, its latest code change is the prime suspect (roll back)',
      ...moduleFixPoints(mod.key).slice(0, 2),
    ],
    meta: {
      ...(stack ? { componentStack: stack } : {}),
      ...(subModule ? { subModule } : {}),
      userAgent,
      reportedByUser: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
      email: auth.user.email,
    },
    reportedBy: auth.user.userId,
  })

  return NextResponse.json({ ok: true, incidentId: incident.id }, { headers: NO_STORE })
}
