/**
 * Microservices platform library — the main app's view of the service mesh.
 *
 * The platform runs small, autonomous services beside the Next.js app
 * (mini-services/*), each on its own port behind the gateway:
 *
 *   · realtime-service      :3004 — socket.io event bus (JWT clients)
 *   · notification-service  :3005 — domain notification hub
 *   · report-service        :3006 — async report/job engine
 *
 * ARCHITECTURE (deep microservice principles):
 *   · Database-per-service — ONLY the main app touches Prisma. The report
 *     service fetches datasets through the whitelisted internal endpoint
 *     (/api/microservices/data) via API composition.
 *   · Service-to-service auth — every service-to-app and app-to-service
 *     call carries X-Internal-Secret (REALTIME_INTERNAL_SECRET falling
 *     back to JWT_SECRET). Browsers NEVER talk to services directly;
 *     they use the app's authenticated proxy routes.
 *   · Async messaging — services publish domain events on the realtime
 *     bus (rooms `services` / `service:<id>`); dashboards subscribe live.
 *   · Autonomous services — every service exposes /health, /metrics,
 *     /logs and graceful /shutdown through the shared service kit.
 */

import { getSigningSecret } from '@/lib/auth/token'

// ─── Service catalog ───────────────────────────────────────────────────

export interface MicroServiceDescriptor {
  id: string
  name: string
  port: number
  /** mini-services/<dir> — used by the supervisor/restart */
  dir: string
  version: string
  description: string
  /** modules that consume/produce through this service */
  relatedModules: string[]
  capabilities: string[]
  /** accent classes for the dashboard card */
  accent: {
    icon: string
    chip: string
    dot: string
    ring: string
  }
  icon: 'radio' | 'bell' | 'file-chart'
}

export const MICROSERVICES: readonly MicroServiceDescriptor[] = [
  {
    id: 'realtime-service',
    name: 'Realtime Bus',
    port: 3004,
    dir: 'realtime-service',
    version: '1.1.0',
    description: 'Socket.io event hub — authenticated browser clients, property/module/service rooms, internal broadcasts',
    relatedModules: ['POS', 'Front Desk', 'Operations', 'All modules'],
    capabilities: ['JWT handshake auth', 'property rooms', 'service rooms', 'internal /broadcast'],
    accent: {
      icon: 'text-sky-600',
      chip: 'bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900',
      dot: 'bg-sky-500',
      ring: 'ring-sky-500/30',
    },
    icon: 'radio',
  },
  {
    id: 'notification-service',
    name: 'Notification Hub',
    port: 3005,
    dir: 'notification-service',
    version: '1.0.0',
    description: 'Domain notification pipeline — audience routing (all/role/user), read state, file-persisted feed, live bell fanout',
    relatedModules: ['Front Desk', 'POS', 'Housekeeping', 'Maintenance', 'Staff'],
    capabilities: ['audience routing', 'per-user read state', 'dedupe window', 'restart-safe snapshot', 'live bell fanout'],
    accent: {
      icon: 'text-violet-600',
      chip: 'bg-violet-100 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-900',
      dot: 'bg-violet-500',
      ring: 'ring-violet-500/30',
    },
    icon: 'bell',
  },
  {
    id: 'report-service',
    name: 'Report Engine',
    port: 3006,
    dir: 'report-service',
    version: '1.0.0',
    description: 'Async report jobs — queued generation with live progress, CSV artifacts, datasets via API composition',
    relatedModules: ['Operations', 'POS Reports', 'Admin'],
    capabilities: ['job queue', 'live progress events', 'CSV artifacts', 'cancel support', 'API composition'],
    accent: {
      icon: 'text-emerald-600',
      chip: 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900',
      dot: 'bg-emerald-500',
      ring: 'ring-emerald-500/30',
    },
    icon: 'file-chart',
  },
] as const

export function findService(id: string): MicroServiceDescriptor | undefined {
  return MICROSERVICES.find((s) => s.id === id)
}

// ─── Service client (server-side only) ────────────────────────────────

function internalSecret(): string {
  // REALTIME_INTERNAL_SECRET (explicit ops override) → the app's effective
  // JWT signing secret. The mini-services resolve the exact same chain
  // (mini-services/_shared/env.ts), so both sides always converge.
  return process.env.REALTIME_INTERNAL_SECRET || getSigningSecret()
}

function serviceUrl(port: number, path: string): string {
  return `http://localhost:${port}${path}`
}

export interface ServiceStatus {
  /** catalog descriptor */
  id: string
  name: string
  port: number
  version: string
  description: string
  relatedModules: string[]
  capabilities: string[]
  accent: MicroServiceDescriptor['accent']
  icon: MicroServiceDescriptor['icon']
  /** live probe result */
  status: 'healthy' | 'down'
  latencyMs: number | null
  health: Record<string, unknown> | null
  metrics: {
    uptimeText: string
    requests: number
    errors: number
    avgLatencyMs: number
    counters: Record<string, number>
    memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number }
    lastRequestAt: string | null
    pid: number | null
  } | null
}

/** Probe one service: /health (public) then /metrics (internal secret). */
export async function probeService(svc: MicroServiceDescriptor): Promise<ServiceStatus> {
  const base: ServiceStatus = {
    id: svc.id,
    name: svc.name,
    port: svc.port,
    version: svc.version,
    description: svc.description,
    relatedModules: svc.relatedModules,
    capabilities: svc.capabilities,
    accent: svc.accent,
    icon: svc.icon,
    status: 'down',
    latencyMs: null,
    health: null,
    metrics: null,
  }

  const began = Date.now()
  try {
    const res = await fetch(serviceUrl(svc.port, '/health'), {
      signal: AbortSignal.timeout(2000),
      cache: 'no-store',
    })
    if (!res.ok) return { ...base, latencyMs: Date.now() - began }
    const health = (await res.json().catch(() => null)) as Record<string, unknown> | null
    const status: ServiceStatus = {
      ...base,
      status: 'healthy',
      latencyMs: Date.now() - began,
      health,
      metrics: null,
    }

    // enrich with metrics (best effort — sealed services reject)
    try {
      const mres = await fetch(serviceUrl(svc.port, '/metrics'), {
        headers: { 'X-Internal-Secret': internalSecret() },
        signal: AbortSignal.timeout(2000),
        cache: 'no-store',
      })
      if (mres.ok) {
        const m = (await mres.json()) as {
          uptimeText?: string
          metrics?: {
            requests?: number
            errors?: number
            avgLatencyMs?: number
            lastRequestAt?: string | null
            counters?: Record<string, number>
          }
          memory?: { rssMb?: number; heapUsedMb?: number; heapTotalMb?: number }
          pid?: number
        }
        status.metrics = {
          uptimeText: m.uptimeText ?? '—',
          requests: m.metrics?.requests ?? 0,
          errors: m.metrics?.errors ?? 0,
          avgLatencyMs: m.metrics?.avgLatencyMs ?? 0,
          counters: m.metrics?.counters ?? {},
          memory: {
            rssMb: m.memory?.rssMb ?? 0,
            heapUsedMb: m.memory?.heapUsedMb ?? 0,
            heapTotalMb: m.memory?.heapTotalMb ?? 0,
          },
          lastRequestAt: m.metrics?.lastRequestAt ?? null,
          pid: m.pid ?? null,
        }
      }
    } catch {
      /* metrics unavailable — health is enough */
    }
    return status
  } catch {
    return { ...base, latencyMs: Date.now() - began }
  }
}

/** Call a service endpoint with the internal secret. Returns null when unreachable. */
export async function serviceFetch<T = unknown>(
  svc: MicroServiceDescriptor,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await fetch(serviceUrl(svc.port, path), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': internalSecret(),
        ...(init.headers ?? {}),
      },
      signal: init.signal ?? AbortSignal.timeout(5000),
      cache: 'no-store',
    })
    const data = (await res.json().catch(() => null)) as T | null
    return { ok: res.ok, status: res.status, data }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : String(err) }
  }
}
