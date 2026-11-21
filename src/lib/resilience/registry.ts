/**
 * Module runtime registry — live telemetry for every module.
 *
 * The guard (guard.ts) reports every guarded request here; the health
 * endpoints (health.ts) read it; the Admin System Health page renders
 * it. One record per module on globalThis (HMR-safe).
 */

import { RESILIENCE_MODULES, findModule, resolveModuleKey } from './modules'
import { getBreaker, type BreakerSnapshot } from './circuit-breaker'

export type ModuleStatus = 'healthy' | 'degraded' | 'isolated' | 'down' | 'idle'

export interface LastError {
  message: string
  code: string | null
  route: string | null
  at: number
  status: number | null
}

export interface ModuleRuntime {
  key: string
  requests: number
  errors: number
  shortCircuited: number
  /** exponentially-weighted moving average latency (ms) */
  avgLatencyMs: number
  consecutive5xx: number
  lastRequestAt: number | null
  lastSuccessAt: number | null
  lastError: LastError | null
  /** set by the diagnostics runner (per-module DB probe outcome) */
  lastProbe: { ok: boolean; at: number; detail: string; latencyMs: number } | null
}

export interface ModuleHealthSnapshot {
  key: string
  name: string
  kind: 'app' | 'platform'
  description: string
  icon: string
  accent: { icon: string; chip: string; dot: string }
  breakerProtected: boolean
  degradedMessage: string
  status: ModuleStatus
  runtime: ModuleRuntime
  breaker: BreakerSnapshot
  errorRate: number // 0..100 (of requests, -1 when no traffic)
}

interface RegistryShape {
  modules: Map<string, ModuleRuntime>
}

const G = globalThis as unknown as { __meridianRegistry?: RegistryShape }

function registry(): RegistryShape {
  if (!G.__meridianRegistry) {
    const modules = new Map<string, ModuleRuntime>()
    for (const m of RESILIENCE_MODULES) {
      modules.set(m.key, blankRuntime(m.key))
    }
    G.__meridianRegistry = { modules }
  }
  return G.__meridianRegistry
}

function blankRuntime(key: string): ModuleRuntime {
  return {
    key,
    requests: 0,
    errors: 0,
    shortCircuited: 0,
    avgLatencyMs: 0,
    consecutive5xx: 0,
    lastRequestAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastProbe: null,
  }
}

// ─── Recording API (called by the guard) ───────────────────────────────

export function recordModuleRequest(
  moduleKey: string,
  ok: boolean,
  latencyMs: number,
  info?: { status?: number; error?: unknown; route?: string },
): void {
  const reg = registry()
  const rt = reg.modules.get(moduleKey) ?? blankRuntime(moduleKey)
  reg.modules.set(moduleKey, rt)

  rt.requests += 1
  rt.lastRequestAt = Date.now()
  // EWMA with α = 0.2 — responsive but not jittery
  rt.avgLatencyMs = rt.avgLatencyMs === 0
    ? latencyMs
    : Math.round((rt.avgLatencyMs * 0.8 + latencyMs * 0.2) * 10) / 10

  if (ok) {
    rt.consecutive5xx = 0
    rt.lastSuccessAt = Date.now()
  } else {
    rt.errors += 1
    rt.consecutive5xx += 1
    const err = info?.error
    rt.lastError = {
      message: err instanceof Error ? err.message.slice(0, 300) : String(err ?? 'unknown error').slice(0, 300),
      code: (err as { code?: string } | undefined)?.code ?? null,
      route: info?.route ?? null,
      at: Date.now(),
      status: info?.status ?? null,
    }
  }
}

export function recordShortCircuit(moduleKey: string, route: string | null): void {
  const reg = registry()
  const rt = reg.modules.get(moduleKey) ?? blankRuntime(moduleKey)
  reg.modules.set(moduleKey, rt)
  rt.shortCircuited += 1
  rt.lastRequestAt = Date.now()
  if (!rt.lastError) {
    rt.lastError = { message: 'Circuit breaker open — requests short-circuited', code: 'BREAKER_OPEN', route, at: Date.now(), status: 503 }
  }
}

export function recordProbeResult(moduleKey: string, ok: boolean, detail: string, latencyMs: number): void {
  const reg = registry()
  const rt = reg.modules.get(moduleKey) ?? blankRuntime(moduleKey)
  reg.modules.set(moduleKey, rt)
  rt.lastProbe = { ok, at: Date.now(), detail: detail.slice(0, 200), latencyMs }
}

// ─── Reset (admin restart action) ──────────────────────────────────────

export function resetModuleRuntime(moduleKey: string): void {
  const reg = registry()
  const rt = reg.modules.get(moduleKey)
  if (!rt) return
  rt.errors = 0
  rt.shortCircuited = 0
  rt.consecutive5xx = 0
  rt.lastError = null
  rt.lastProbe = null
  getBreaker(moduleKey).reset()
}

// ─── Snapshots ─────────────────────────────────────────────────────────

function deriveStatus(key: string, rt: ModuleRuntime): ModuleStatus {
  const mod = findModule(key)
  const breaker = getBreaker(key)
  const state = breaker.snapshot().state

  if (state === 'open') return 'isolated'
  // database module: probe outcome decides (down when DB unreachable)
  if (key === 'database' || key === 'server') {
    if (rt.lastProbe && !rt.lastProbe.ok) return 'down'
    if (rt.lastProbe && rt.lastProbe.ok) return 'healthy'
    return 'idle'
  }
  if (state === 'half-open') return 'degraded'
  if (rt.requests >= 10) {
    const errorRate = (rt.errors / rt.requests) * 100
    if (errorRate >= 25 || rt.consecutive5xx >= 3) return 'degraded'
  }
  if (rt.lastProbe && !rt.lastProbe.ok && mod?.kind === 'app') return 'degraded'
  if (rt.requests === 0 && !rt.lastProbe && !rt.lastError) return 'idle'
  return 'healthy'
}

export function getModuleHealth(key: string): ModuleHealthSnapshot | null {
  const mod = findModule(key)
  if (!mod) return null
  const reg = registry()
  const rt = reg.modules.get(key) ?? blankRuntime(key)
  return {
    key: mod.key,
    name: mod.name,
    kind: mod.kind,
    description: mod.description,
    icon: mod.icon,
    accent: mod.accent,
    breakerProtected: mod.breakerProtected,
    degradedMessage: mod.degradedMessage,
    status: deriveStatus(key, rt),
    runtime: rt,
    breaker: getBreaker(key).snapshot(),
    errorRate: rt.requests > 0 ? Math.round((rt.errors / rt.requests) * 1000) / 10 : -1,
  }
}

export function getAllModuleHealth(): ModuleHealthSnapshot[] {
  return RESILIENCE_MODULES.map((m) => getModuleHealth(m.key)).filter((s): s is ModuleHealthSnapshot => !!s)
}

export { resolveModuleKey }
