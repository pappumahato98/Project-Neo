import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireRole } from '@/lib/security/auth-helpers'
import { findModule } from '@/lib/resilience/modules'
import { probeSingleModule, restartModule } from '@/lib/resilience/health'
import { recordIncident } from '@/lib/resilience/incidents'

/**
 * POST /api/system/modules/[key] — admin recovery actions (admin/gm only).
 *
 *   { action: 'probe' }   → fresh deep check: probes the module's
 *                           representative DB table, updates its health
 *                           record, records an incident when it fails.
 *   { action: 'restart' } → "restart" an in-app module microservice:
 *                           resets its circuit breaker to CLOSED, clears
 *                           error counters, then runs a fresh probe — the
 *                           module immediately accepts traffic again.
 *   { action: 'isolate' } → manually trip the breaker (take a misbehaving
 *                           module offline without touching the others).
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

// one manual restart per module per 15s — prevents restart hammering
const G = globalThis as unknown as { __moduleRestartAt?: Map<string, number> }
const RESTART_AT: Map<string, number> = G.__moduleRestartAt ?? new Map()
G.__moduleRestartAt = RESTART_AT

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ key: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const roleErr = await requireRole('admin', 'gm')(request, auth.user)
  if (roleErr) return roleErr

  const { key } = await ctx.params
  const mod = findModule(key)
  if (!mod) {
    return NextResponse.json({ error: 'Unknown module' }, { status: 404, headers: NO_STORE })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    body = {}
  }
  const action = String(body.action ?? 'probe')
  const by = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

  if (action === 'probe') {
    const health = await probeSingleModule(key)
    return NextResponse.json(
      {
        ok: health?.status === 'healthy' || health?.status === 'idle',
        action,
        module: health,
        message: health?.runtime.lastProbe?.ok
          ? `${mod.name} probe OK — ${health.runtime.lastProbe.detail} (${health.runtime.lastProbe.latencyMs}ms)`
          : `${mod.name} probe FAILED — ${health?.runtime.lastProbe?.detail ?? 'unknown error'}`,
      },
      { headers: NO_STORE },
    )
  }

  if (action === 'restart') {
    const last = RESTART_AT.get(key) ?? 0
    if (Date.now() - last < 15_000) {
      const wait = Math.ceil((15_000 - (Date.now() - last)) / 1000)
      return NextResponse.json(
        { error: `Restart cooling down — try again in ${wait}s` },
        { status: 429, headers: NO_STORE },
      )
    }
    RESTART_AT.set(key, Date.now())

    const { health, note } = await restartModule(key)
    recordIncident({
      moduleKey: key,
      moduleName: mod.name,
      component: 'backend',
      severity: 'low',
      title: `${mod.name} manually restarted by ${by}`,
      message: note,
      errorCode: 'MODULE_RESTART',
      suggestions: [],
      meta: { action: 'restart', by },
      reportedBy: auth.user.userId,
    })
    return NextResponse.json({ ok: true, action, module: health, message: note }, { headers: NO_STORE })
  }

  if (action === 'isolate') {
    const { getBreaker } = await import('@/lib/resilience/circuit-breaker')
    for (let i = 0; i < 5; i++) getBreaker(key).recordFailure(`manual isolation by ${by}`)
    recordIncident({
      moduleKey: key,
      moduleName: mod.name,
      component: 'backend',
      severity: 'high',
      title: `${mod.name} manually isolated by ${by}`,
      message: `Circuit breaker forced OPEN from the System Health page. Traffic is short-circuited until it auto-half-opens (~30s) or an admin restarts the module.`,
      errorCode: 'MANUAL_ISOLATE',
      suggestions: [
        'Use Restart Module when the underlying problem is fixed',
        'The breaker auto-recovers after ~30s — manual isolation is for taking a misbehaving module offline fast',
      ],
      meta: { action: 'isolate', by },
      reportedBy: auth.user.userId,
    })
    return NextResponse.json(
      { ok: true, action, message: `${mod.name} isolated — guarded routes now return the degraded envelope.` },
      { headers: NO_STORE },
    )
  }

  return NextResponse.json({ error: 'Unknown action (probe | restart | isolate)' }, { status: 400, headers: NO_STORE })
}
