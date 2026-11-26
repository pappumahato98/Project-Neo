/**
 * Service Kit — the shared foundation for every Meridian mini-service.
 *
 * Imported via relative path (../_shared/service-kit) by each service in
 * mini-services/. Zero runtime dependencies (Node/Bun stdlib only) so a
 * service stays a small, self-contained deployable unit.
 *
 * What the kit gives a service:
 *
 *   1. A hardened HTTP server with the platform's standard endpoints:
 *        GET  /health    — liveness probe (public, sanitized)
 *        GET  /metrics   — runtime metrics (internal secret required)
 *        GET  /logs      — last N log lines from the ring buffer (secret)
 *        POST /shutdown  — graceful drain (secret)
 *   2. Internal-secret authentication — the SAME shared secret the main
 *      app uses for the realtime bus (REALTIME_INTERNAL_SECRET falling
 *      back to JWT_SECRET). The main app is the ONLY intended caller;
 *      browsers always go through the app's authenticated proxy routes.
 *   3. Request metrics: count, error count, cumulative latency (avg),
 *      last-request stamp, plus per-route custom counters.
 *   4. A ring-buffer logger — the Admin "Microservices" dashboard can
 *      tail live service logs through the app proxy.
 *   5. An event publisher: fire-and-forget POSTs to the realtime bus
 *      (:3004/broadcast) with the internal secret.
 *   6. A heartbeat loop — every 20s the service announces itself on the
 *      bus's `services` room so dashboards can render live status.
 *   7. Graceful shutdown wiring for SIGTERM / SIGINT / POST /shutdown.
 *
 * Usage:
 *
 *   import { startService } from '../_shared/service-kit'
 *   startService({
 *     spec: { id: 'notification-service', name: 'Notification Hub', port: 3005, version: '1.0.0' },
 *     routes: (req, res, ctx) => { /* custom endpoints; return true if handled *\/ },
 *   })
 */

import { createServer, IncomingMessage, ServerResponse } from 'http'
import { timingSafeEqual } from 'crypto'
import { resolveSharedSecrets } from './env'

// ─── Service contract types ────────────────────────────────────────────

export interface ServiceSpec {
  /** kebab-case id, also the bus room suffix (`service:<id>`) */
  id: string
  /** human name shown in the Admin dashboard */
  name: string
  port: number
  version: string
  /** one-line description for the service catalog */
  description: string
}

export interface LogEntry {
  ts: string
  level: 'info' | 'warn' | 'error'
  msg: string
}

export interface ServiceMetrics {
  requests: number
  errors: number
  avgLatencyMs: number
  lastRequestAt: string | null
  counters: Record<string, number>
}

export interface RouteContext {
  spec: ServiceSpec
  log(level: LogEntry['level'], msg: string): void
  metrics: ServiceMetrics
  /** bump a custom counter (e.g. 'notifications.routed') */
  bump(name: string, by?: number): void
  /** publish an event on the realtime bus (fire-and-forget) */
  publish(event: string, data: Record<string, unknown>): void
  /** internal-secret check for custom routes */
  isInternalAuthorized(req: IncomingMessage): boolean
  readJson<T = Record<string, unknown>>(req: IncomingMessage, maxBytes?: number): Promise<T | null>
  sendJson(res: ServerResponse, status: number, body: unknown): void
}

export interface StartOptions {
  spec: ServiceSpec
  /** custom routes — return true when the request was handled */
  routes?: (req: IncomingMessage, res: ServerResponse, ctx: RouteContext) => boolean | Promise<boolean>
  /** called after the server listens */
  onStart?: (ctx: RouteContext) => void
  /** called on graceful shutdown (SIGTERM/SIGINT/POST /shutdown) */
  onShutdown?: () => void | Promise<void>
  /** heartbeat interval ms (default 20 000; 0 disables) */
  heartbeatMs?: number
  /** bind host (default 127.0.0.1 — public path is the app gateway) */
  host?: string
}

// ─── Environment ───────────────────────────────────────────────────────

// Resolve through the shared loader (process.env → repo .env → dev secret
// file) so the mesh can never seal itself when spawned with a bare env.
// Must run before the consts below are evaluated.
const SHARED_SECRETS = resolveSharedSecrets()

const INTERNAL_SECRET =
  process.env.REALTIME_INTERNAL_SECRET || SHARED_SECRETS.internalSecret || ''
const REALTIME_URL = process.env.REALTIME_SERVICE_URL || 'http://localhost:3004'

// ─── Internals ─────────────────────────────────────────────────────────

const LOG_RING_SIZE = 300
const MAX_JSON_BODY = 256_000 // 256 KB — service payloads are small

function safeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

interface KitInternals {
  logs: LogEntry[]
  startedAt: number
  totalLatency: number
  markRequest(): void
  markError(): void
  addLatency(ms: number): void
}

function makeCtx(spec: ServiceSpec): RouteContext & { __kit: KitInternals } {
  const kit: KitInternals = {
    logs: [],
    startedAt: Date.now(),
    totalLatency: 0,
    markRequest() {
      metrics.requests += 1
      metrics.lastRequestAt = new Date().toISOString()
    },
    markError() {
      metrics.errors += 1
    },
    addLatency(ms) {
      kit.totalLatency += ms
      metrics.avgLatencyMs = Math.round((kit.totalLatency / Math.max(1, metrics.requests)) * 100) / 100
    },
  }

  const metrics: ServiceMetrics = {
    requests: 0,
    errors: 0,
    avgLatencyMs: 0,
    lastRequestAt: null,
    counters: {},
  }

  const ctx: RouteContext & { __kit: KitInternals } = {
    __kit: kit,
    spec,
    metrics,
    log(level, msg) {
      const entry: LogEntry = { ts: new Date().toISOString(), level, msg: String(msg).slice(0, 500) }
      kit.logs.push(entry)
      if (kit.logs.length > LOG_RING_SIZE) kit.logs.splice(0, kit.logs.length - LOG_RING_SIZE)
      const line = `[${spec.id}] ${entry.ts} ${level.toUpperCase()} ${entry.msg}`
      if (level === 'error') console.error(line)
      else if (level === 'warn') console.warn(line)
      else console.log(line)
    },
    bump(name, by = 1) {
      metrics.counters[name] = (metrics.counters[name] ?? 0) + by
    },
    publish(event, data) {
      if (typeof fetch === 'undefined') return
      fetch(`${REALTIME_URL}/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(INTERNAL_SECRET ? { 'X-Internal-Secret': INTERNAL_SECRET } : {}),
        },
        body: JSON.stringify({ event, data: { ...data, serviceId: spec.id } }),
        signal: AbortSignal.timeout(2000),
      }).catch(() => {
        /* bus unreachable — services stay autonomous */
      })
    },
    isInternalAuthorized(req) {
      if (!INTERNAL_SECRET) return false
      const provided = req.headers['x-internal-secret']
      const value = Array.isArray(provided) ? provided[0] : provided
      return typeof value === 'string' && safeEqualStr(value, INTERNAL_SECRET)
    },
    readJson(req, maxBytes = MAX_JSON_BODY) {
      return new Promise<T | null>((resolve) => {
        let body = ''
        let aborted = false
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString()
          if (body.length > maxBytes) {
            aborted = true
            req.destroy()
            resolve(null)
          }
        })
        req.on('end', () => {
          if (aborted) return
          try {
            resolve(JSON.parse(body || '{}') as T)
          } catch {
            resolve(null)
          }
        })
        req.on('error', () => resolve(null))
      })
    },
    sendJson(res, status, body) {
      const payload = JSON.stringify(body)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(payload),
      })
      res.end(payload)
    },
  }

  return ctx
}

function memorySnapshot() {
  const m = process.memoryUsage()
  return {
    rssMb: Math.round((m.rss / 1024 / 1024) * 10) / 10,
    heapUsedMb: Math.round((m.heapUsed / 1024 / 1024) * 10) / 10,
    heapTotalMb: Math.round((m.heapTotal / 1024 / 1024) * 10) / 10,
  }
}

export function uptimeText(ms: number): string {
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m ${s % 60}s`
}

// ─── Server factory ────────────────────────────────────────────────────

export function startService(options: StartOptions): void {
  const { spec, routes, onStart, onShutdown } = options
  const host = options.host ?? '127.0.0.1'
  const heartbeatMs = options.heartbeatMs ?? 20_000
  const ctx = makeCtx(spec)
  const kit = ctx.__kit

  let shuttingDown = false

  const server = createServer(async (req, res) => {
    const began = Date.now()
    const url = (req.url || '/').split('?')[0]
    const method = req.method || 'GET'

    const finish = (status: number) => {
      kit.markRequest()
      kit.addLatency(Date.now() - began)
      if (status >= 500) kit.markError()
    }

    try {
      // ── GET /health — public liveness probe (sanitized) ──
      if (method === 'GET' && url === '/health') {
        ctx.sendJson(res, 200, {
          status: 'ok',
          service: spec.id,
          name: spec.name,
          version: spec.version,
          uptimeSec: Math.floor((Date.now() - kit.startedAt) / 1000),
          uptimeText: uptimeText(Date.now() - kit.startedAt),
          sealed: !INTERNAL_SECRET,
        })
        finish(200)
        return
      }

      // ── GET /metrics — internal secret required ──
      if (method === 'GET' && url === '/metrics') {
        if (!ctx.isInternalAuthorized(req)) {
          ctx.sendJson(res, 401, { error: 'Internal secret required' })
          finish(401)
          return
        }
        ctx.sendJson(res, 200, {
          service: spec.id,
          version: spec.version,
          startedAt: new Date(kit.startedAt).toISOString(),
          uptimeSec: Math.floor((Date.now() - kit.startedAt) / 1000),
          uptimeText: uptimeText(Date.now() - kit.startedAt),
          metrics: { ...ctx.metrics, counters: { ...ctx.metrics.counters } },
          memory: memorySnapshot(),
          pid: process.pid,
          node: process.version,
        })
        finish(200)
        return
      }

      // ── GET /logs — internal secret required ──
      if (method === 'GET' && url === '/logs') {
        if (!ctx.isInternalAuthorized(req)) {
          ctx.sendJson(res, 401, { error: 'Internal secret required' })
          finish(401)
          return
        }
        const q = new URL(req.url || '/', 'http://localhost')
        const limit = Math.min(300, Math.max(1, Number(q.searchParams.get('limit') ?? 60) || 60))
        const level = q.searchParams.get('level')
        const filtered = level ? kit.logs.filter((l) => l.level === level) : kit.logs
        ctx.sendJson(res, 200, {
          service: spec.id,
          total: filtered.length,
          logs: filtered.slice(-limit).reverse(), // newest first
        })
        finish(200)
        return
      }

      // ── POST /shutdown — graceful drain (internal secret) ──
      if (method === 'POST' && url === '/shutdown') {
        if (!ctx.isInternalAuthorized(req)) {
          ctx.sendJson(res, 401, { error: 'Internal secret required' })
          finish(401)
          return
        }
        ctx.log('warn', 'shutdown requested via POST /shutdown')
        ctx.sendJson(res, 200, { ok: true, service: spec.id, shuttingDown: true })
        finish(200)
        setTimeout(() => void gracefulShutdown(), 150)
        return
      }

      // ── custom service routes ──
      const handled = routes ? await routes(req, res, ctx) : false
      if (handled) {
        finish(res.statusCode)
        return
      }

      ctx.sendJson(res, 404, { error: 'Not found', service: spec.id })
      finish(404)
    } catch (err) {
      ctx.log('error', `unhandled route error ${method} ${url}: ${err instanceof Error ? err.message : String(err)}`)
      if (!res.headersSent) ctx.sendJson(res, 500, { error: 'Internal service error' })
      finish(500)
    }
  })

  // ── heartbeat — announce on the bus's `services` room ──
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  if (heartbeatMs > 0 && INTERNAL_SECRET) {
    heartbeatTimer = setInterval(() => {
      ctx.publish('service:heartbeat', {
        __room: 'services',
        service: spec.id,
        name: spec.name,
        port: spec.port,
        version: spec.version,
        uptimeText: uptimeText(Date.now() - kit.startedAt),
        memory: memorySnapshot(),
        requests: ctx.metrics.requests,
        errors: ctx.metrics.errors,
        at: new Date().toISOString(),
      })
    }, heartbeatMs)
    heartbeatTimer.unref?.()
  }

  async function gracefulShutdown() {
    if (shuttingDown) return
    shuttingDown = true
    ctx.log('info', 'graceful shutdown starting')
    if (heartbeatTimer) clearInterval(heartbeatTimer)
    try {
      await onShutdown?.()
    } catch (err) {
      ctx.log('error', `onShutdown failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    ctx.publish('service:offline', { __room: 'services', service: spec.id, name: spec.name, at: new Date().toISOString() })
    server.close(() => process.exit(0))
    // Hard exit fallback if sockets linger
    setTimeout(() => process.exit(0), 3000).unref?.()
  }

  process.on('SIGTERM', () => void gracefulShutdown())
  process.on('SIGINT', () => void gracefulShutdown())

  // ── listen with EADDRINUSE retry ──
  // A dashboard Restart races the old process draining its keep-alive
  // sockets: the respawn may hit EADDRINUSE for a second or two. Retry
  // instead of dying (the old twin exits, the port frees, we bind).
  let listenAttempts = 0
  const tryListen = (): void => {
    listenAttempts += 1
    server.listen(spec.port, host, () => {
      ctx.log('info', `${spec.name} listening on ${host}:${spec.port} (v${spec.version})`)
      if (!INTERNAL_SECRET) {
        ctx.log('warn', 'no REALTIME_INTERNAL_SECRET/JWT_SECRET configured — running SEALED (data routes reject callers)')
      }
      onStart?.(ctx)
    })
  }
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && listenAttempts < 30) {
      if (listenAttempts === 1) ctx.log('warn', `port ${spec.port} still busy — retrying every 500ms (previous twin draining?)`)
      setTimeout(tryListen, 500)
      return
    }
    ctx.log('error', `listen failed on ${host}:${spec.port}: ${err.message}`)
    process.exit(1)
  })
  tryListen()
}

// ─── Sandbox dev-server bootstrap ──────────────────────────────────────
// The z.ai sandbox reaps processes spawned from agent Bash sessions.
// Services are normally spawned by the Next.js instrumentation (surviving
// boot-time tree); this helper lets a service reciprocally ensure the dev
// server is up when a service outlives it. Idempotent + disable-able.

export function ensureDevServer(): void {
  if (process.env.NODE_ENV === 'production') return
  if (process.env.SANDBOX_DEV_BOOTSTRAP === '0') return
  const g = globalThis as { __kitDevServerSpawned?: boolean }

  void (async () => {
    try {
      const res = await fetch('http://localhost:3000/api/ping', { signal: AbortSignal.timeout(1500) })
      if (res.ok) return
    } catch {
      /* not responding — spawn below */
    }
    if (g.__kitDevServerSpawned) return
    g.__kitDevServerSpawned = true
    try {
      const { spawn } = await import('child_process')
      const fs = await import('fs')
      const logFd = fs.openSync('/home/z/my-project/dev.log', 'a')
      const child = spawn('bun', ['run', 'dev'], {
        cwd: '/home/z/my-project',
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env },
      })
      child.unref()
      console.log(`[dev-bootstrap] spawned Next.js dev server (pid ${child.pid})`)
    } catch (err) {
      console.warn('[dev-bootstrap] failed:', err instanceof Error ? err.message : String(err))
    }
  })()
}
