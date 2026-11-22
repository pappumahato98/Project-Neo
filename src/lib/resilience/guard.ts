/**
 * withModuleResilience — the route-level fault-isolation guard.
 *
 * Wrap any API route handler and it gains microservice-style protection:
 *
 *   export const GET = withModuleResilience(async (req) => { ... })
 *
 * What the guard does per request:
 *   1. Resolves the owning module from the pathname (/api/pos/x → pos)
 *      — platform-critical modules (auth/admin/system) are tracked but
 *      NEVER gated: they are the recovery path.
 *   2. Checks the module's circuit breaker. While OPEN the handler is not
 *      executed at all — the client receives an immediate, friendly 503
 *      envelope with the module name, a reasonable message, retry hint
 *      and fix points. One crashed module can no longer take the app down.
 *   3. Executes the handler; measures latency; records telemetry.
 *   4. Any thrown error (or internally-returned 5xx) is classified:
 *        · P2024 pool timeout / DB unreachable → 503 + critical DB incident
 *        · Prisma P2xxx request errors       → 400 (client-side, no breaker hit)
 *        · everything else                    → 500 + module incident
 *      …and feeds the breaker (5 consecutive → OPEN for 30s).
 *
 * SECURITY: responses never leak stack traces. Error detail is capped and
 * routed into incidents, which only Admin/GM can read on System Health.
 *
 * ORDERING: authentication ALWAYS precedes tenant validation. The guard
 * deliberately does NOT pre-validate the x-property-id header — handlers
 * call requireAuth() first and resolvePropertyId() (which validates the
 * tenant against the DB) second. Pre-validating the tenant context here
 * would let an unauthenticated caller distinguish “invalid property” (400)
 * from “invalid credentials” (401) — a tenant-ID enumeration oracle.
 */

import { NextRequest, NextResponse } from 'next/server'
import { isPoolTimeoutError } from '@/lib/db'
import { PROPERTY_NOT_FOUND_MESSAGE } from '@/lib/api-error-detail'
import { findModule, resolveModuleKey, moduleFixPoints } from './modules'
import { getBreaker, BREAKER_CONFIG } from './circuit-breaker'
import { recordModuleRequest, recordShortCircuit } from './registry'
import { recordIncident } from './incidents'

/**
 * Next passes a route context whose `params` shape varies per route
 * (dynamic segments like { id: string }). Each wrapped handler keeps its
 * OWN precise ctx type — the guard only forwards it, so the loose type
 * here keeps every signature assignable while staying fully typed at
 * the call sites the codemod generates.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RouteHandler = (req: NextRequest, ctx?: any) => Promise<Response>

/**
 * Defense-in-depth: telemetry/incident recording must NEVER be able to
 * fail a request. If the observability layer itself has a bug, the module
 * still serves — the guard degrades to a plain try/catch wrapper.
 */
function safe(fn: () => void): void {
  try {
    fn()
  } catch {
    /* the guard itself must never become the failure point */
  }
}

export interface ResilienceOptions {
  /** force a module key instead of pathname resolution */
  module?: string
}

const NO_STORE = { 'Cache-Control': 'no-store' }

/** Recovery paths are never breaker-gated (chicken-and-egg protection). */
const RECOVERY_PREFIXES = ['/api/system', '/api/health', '/api/ping', '/api/auth/login', '/api/auth/refresh']

function isPrefixMatch(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

function prismaErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown })?.code
  return typeof code === 'string' ? code : null
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

/** Friendly 503 envelope while a module is isolated. */
function isolatedResponse(moduleKey: string, retryAfterSec: number, route: string): NextResponse {
  const mod = findModule(moduleKey)
  return NextResponse.json(
    {
      error: mod?.degradedMessage
        || `${mod?.name ?? 'This module'} is temporarily unavailable — it has been isolated to protect the rest of the system. Other modules keep working.`,
      module: moduleKey,
      moduleName: mod?.name ?? moduleKey,
      isolated: true,
      retryAfterSec,
      fixPoints: moduleFixPoints(moduleKey),
      hint: 'Details and fixes: Admin → System Health',
      route,
    },
    {
      status: 503,
      headers: { ...NO_STORE, 'Retry-After': String(retryAfterSec) },
    },
  )
}

function failureResponse(
  status: number,
  moduleKey: string,
  error: unknown,
  route: string,
  extra?: Record<string, unknown>,
): NextResponse {
  const mod = findModule(moduleKey)
  const code = prismaErrorCode(error)
  const isPropMissing = code === 'PROPERTY_NOT_FOUND'
  const body: Record<string, unknown> = {
    error: isPropMissing
      ? PROPERTY_NOT_FOUND_MESSAGE
      : status === 503
        ? `${mod?.name ?? 'The service'} could not reach the database — the request was rejected to protect the system. Please retry shortly.`
        : `${mod?.name ?? 'The service'} hit an unexpected error. The failure has been recorded and isolated; other modules are unaffected.`,
    module: moduleKey,
    moduleName: mod?.name ?? moduleKey,
    route,
    ...(code ? { code } : {}),
    ...extra,
  }
  return NextResponse.json(body, { status, headers: NO_STORE })
}

/** classifyAndRecord wrapped so a recorder bug can never mask the real error. */
function safeClassify(
  moduleKey: string,
  route: string,
  method: string,
  error: unknown,
): { status: number; countsAsFailure: boolean } {
  try {
    return classifyAndRecord(moduleKey, route, method, error)
  } catch {
    const code = (error as { code?: unknown })?.code
    return {
      status: typeof code === 'string' && code.startsWith('P2') ? 400 : 500,
      countsAsFailure: true,
    }
  }
}

function classifyAndRecord(
  moduleKey: string,
  route: string,
  method: string,
  error: unknown,
): { status: number; countsAsFailure: boolean } {
  const code = prismaErrorCode(error)
  const msg = errorText(error)

  // ── DB pool timeout → 503, critical database incident ──
  if (isPoolTimeoutError(error)) {
    recordIncident({
      moduleKey: 'database',
      moduleName: 'Database',
      component: 'database',
      severity: 'critical',
      title: 'Database connection pool exhausted (P2024)',
      message: `Query timed out waiting for a pooled connection — ${msg}`,
      errorCode: 'P2024',
      suggestions: findModule('database')?.fixPoints ?? [],
      meta: { route, method, moduleKey },
    })
    return { status: 503, countsAsFailure: true }
  }

  // ── DB unreachable (P1001 connection error, SQLITE can't open…) ──
  if (code === 'P1001' || code === 'P1002' || code === 'P1003') {
    recordIncident({
      moduleKey: 'database',
      moduleName: 'Database',
      component: 'database',
      severity: 'critical',
      title: `Database unreachable (${code})`,
      message: msg,
      errorCode: code,
      suggestions: findModule('database')?.fixPoints ?? [],
      meta: { route, method, moduleKey },
    })
    return { status: 503, countsAsFailure: true }
  }

  // ── Stale/invalid property context → 400 (client-side; NOT a module health hit) ──
  // The tenant header references a property that no longer exists. This is
  // a request-context problem (client holds a stale property selection),
  // never a module crash — it must not feed the breaker.
  if (code === 'PROPERTY_NOT_FOUND') {
    return { status: 400, countsAsFailure: false }
  }

  // ── Prisma request/validation errors → 400 (client-side; NOT a module health hit) ──
  if (code && code.startsWith('P2')) {
    return { status: 400, countsAsFailure: false }
  }

  // ── genuine module crash → 500 + incident ──
  const mod = findModule(moduleKey)
  recordIncident({
    moduleKey,
    moduleName: mod?.name ?? moduleKey,
    component: 'backend',
    severity: 'high',
    title: `${mod?.name ?? moduleKey} route crashed`,
    message: `${method} ${route} → ${msg}`,
    errorCode: code ?? 'ROUTE_500',
    suggestions: moduleFixPoints(moduleKey),
    meta: { route, method },
  })
  return { status: 500, countsAsFailure: true }
}

export function withModuleResilience(handler: RouteHandler, options?: ResilienceOptions): RouteHandler {
  return async (req: NextRequest, ctx?: Parameters<RouteHandler>[1]) => {
    const pathname = new URL(req.url).pathname
    const moduleKey = options?.module ?? resolveModuleKey(pathname) ?? 'server'
    const mod = findModule(moduleKey)
    const route = `${req.method} ${pathname}`

    // 0. NOTE — no tenant-context pre-check here, on purpose: authentication
    //    must precede tenant validation (see the ORDERING note in the header).
    //    A stale x-property-id is rejected inside the handler by
    //    resolvePropertyId() → typed PROPERTY_NOT_FOUND error, which the
    //    classification below maps to a friendly 400 that never feeds the
    //    circuit breaker (5 stale-header requests must not isolate a healthy
    //    module).

    // 1. Breaker gate — only for protected modules, never on recovery paths
    const isRecoveryPath = isPrefixMatch(pathname, RECOVERY_PREFIXES)
    const gate = !!mod?.breakerProtected && !isRecoveryPath
    let breaker: ReturnType<typeof getBreaker> | null = null
    try {
      breaker = getBreaker(moduleKey)
    } catch {
      breaker = null // registry hiccup → serve ungated, still error-isolated
    }
    if (!breaker) {
      try {
        return await handler(req, ctx)
      } catch (error) {
        const { status } = safeClassify(moduleKey, route, req.method, error)
        return failureResponse(status, moduleKey, error, route)
      }
    }

    if (gate && !breaker.canExecute()) {
      const snap = breaker.snapshot()
      const retryAfterSec = Math.max(1, Math.ceil(snap.msUntilProbe / 1000) || Math.ceil(BREAKER_CONFIG.openMs / 1000))
      safe(() => recordShortCircuit(moduleKey, route))
      if (snap.state === 'open') {
        safe(() => recordIncident({
          moduleKey,
          moduleName: mod?.name ?? moduleKey,
          component: 'backend',
          severity: 'high',
          title: `${mod?.name ?? moduleKey} isolated by circuit breaker`,
          message: `Circuit breaker OPEN after ${snap.consecutiveFailures} consecutive failures (tripped ${snap.totalTrips}×). Last failure: ${snap.lastFailureReason ?? 'unknown'}`,
          errorCode: 'BREAKER_OPEN',
          suggestions: moduleFixPoints(moduleKey),
          meta: { route, shortCircuited: true },
        }))
      }
      return isolatedResponse(moduleKey, retryAfterSec, route)
    }

    // 2. Execute with telemetry + error isolation
    const began = Date.now()
    try {
      const res = await handler(req, ctx)
      const latency = Date.now() - began
      const is5xx = res.status >= 500

      safe(() => recordModuleRequest(moduleKey, !is5xx, latency, { status: res.status, route }))

      if (is5xx) {
        // route handled its own error but it is still a module health hit
        const { tripped } = breaker.recordFailure(`HTTP ${res.status} ${route}`)
        if (mod?.breakerProtected) {
          safe(() => recordIncident({
            moduleKey,
            moduleName: mod?.name ?? moduleKey,
            component: 'backend',
            severity: tripped ? 'critical' : 'high',
            title: `${mod?.name ?? moduleKey} returned HTTP ${res.status}`,
            message: `${route} responded ${res.status}. The module error rate is degrading system health.`,
            errorCode: `HTTP_${res.status}`,
            suggestions: moduleFixPoints(moduleKey),
            meta: { route },
          }))
        }
      } else if (gate || mod?.breakerProtected) {
        breaker.recordSuccess()
      }
      return res
    } catch (error) {
      const latency = Date.now() - began
      const { status, countsAsFailure } = safeClassify(moduleKey, route, req.method, error)
      safe(() => recordModuleRequest(moduleKey, false, latency, { status, error, route }))
      if (countsAsFailure) breaker.recordFailure(errorText(error))
      else breaker.recordSuccess() // client error — module itself is fine
      return failureResponse(status, moduleKey, error, route)
    }
  }
}

/**
 * withApiCatch compatibility — the legacy helper now routes through the
 * full resilience guard so every handler using it gets isolation + incidents.
 */
export function withApiCatch(handler: RouteHandler): RouteHandler {
  return withModuleResilience(handler)
}
