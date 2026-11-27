"use strict";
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
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.uptimeText = uptimeText;
exports.startService = startService;
exports.ensureDevServer = ensureDevServer;
const http_1 = require("http");
const crypto_1 = require("crypto");
const env_1 = require("./env");
// ─── Environment ───────────────────────────────────────────────────────
// Resolve through the shared loader (process.env → repo .env → dev secret
// file) so the mesh can never seal itself when spawned with a bare env.
// Must run before the consts below are evaluated.
const SHARED_SECRETS = (0, env_1.resolveSharedSecrets)();
const INTERNAL_SECRET = process.env.REALTIME_INTERNAL_SECRET || SHARED_SECRETS.internalSecret || '';
const REALTIME_URL = process.env.REALTIME_SERVICE_URL || 'http://localhost:3004';
// ─── Internals ─────────────────────────────────────────────────────────
const LOG_RING_SIZE = 300;
const MAX_JSON_BODY = 256_000; // 256 KB — service payloads are small
function safeEqualStr(a, b) {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ab.length !== bb.length)
        return false;
    return (0, crypto_1.timingSafeEqual)(ab, bb);
}
function makeCtx(spec) {
    const kit = {
        logs: [],
        startedAt: Date.now(),
        totalLatency: 0,
        markRequest() {
            metrics.requests += 1;
            metrics.lastRequestAt = new Date().toISOString();
        },
        markError() {
            metrics.errors += 1;
        },
        addLatency(ms) {
            kit.totalLatency += ms;
            metrics.avgLatencyMs = Math.round((kit.totalLatency / Math.max(1, metrics.requests)) * 100) / 100;
        },
    };
    const metrics = {
        requests: 0,
        errors: 0,
        avgLatencyMs: 0,
        lastRequestAt: null,
        counters: {},
    };
    const ctx = {
        __kit: kit,
        spec,
        metrics,
        log(level, msg) {
            const entry = { ts: new Date().toISOString(), level, msg: String(msg).slice(0, 500) };
            kit.logs.push(entry);
            if (kit.logs.length > LOG_RING_SIZE)
                kit.logs.splice(0, kit.logs.length - LOG_RING_SIZE);
            const line = `[${spec.id}] ${entry.ts} ${level.toUpperCase()} ${entry.msg}`;
            if (level === 'error')
                console.error(line);
            else if (level === 'warn')
                console.warn(line);
            else
                console.log(line);
        },
        bump(name, by = 1) {
            metrics.counters[name] = (metrics.counters[name] ?? 0) + by;
        },
        publish(event, data) {
            if (typeof fetch === 'undefined')
                return;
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
            });
        },
        isInternalAuthorized(req) {
            if (!INTERNAL_SECRET)
                return false;
            const provided = req.headers['x-internal-secret'];
            const value = Array.isArray(provided) ? provided[0] : provided;
            return typeof value === 'string' && safeEqualStr(value, INTERNAL_SECRET);
        },
        readJson(req, maxBytes = MAX_JSON_BODY) {
            return new Promise((resolve) => {
                let body = '';
                let aborted = false;
                req.on('data', (chunk) => {
                    body += chunk.toString();
                    if (body.length > maxBytes) {
                        aborted = true;
                        req.destroy();
                        resolve(null);
                    }
                });
                req.on('end', () => {
                    if (aborted)
                        return;
                    try {
                        resolve(JSON.parse(body || '{}'));
                    }
                    catch {
                        resolve(null);
                    }
                });
                req.on('error', () => resolve(null));
            });
        },
        sendJson(res, status, body) {
            const payload = JSON.stringify(body);
            res.writeHead(status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'Content-Length': Buffer.byteLength(payload),
            });
            res.end(payload);
        },
    };
    return ctx;
}
function memorySnapshot() {
    const m = process.memoryUsage();
    return {
        rssMb: Math.round((m.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((m.heapUsed / 1024 / 1024) * 10) / 10,
        heapTotalMb: Math.round((m.heapTotal / 1024 / 1024) * 10) / 10,
    };
}
function uptimeText(ms) {
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0)
        return `${d}d ${h}h`;
    if (h > 0)
        return `${h}h ${m}m`;
    return `${m}m ${s % 60}s`;
}
// ─── Server factory ────────────────────────────────────────────────────
function startService(options) {
    const { spec, routes, onStart, onShutdown } = options;
    const host = options.host ?? '127.0.0.1';
    const heartbeatMs = options.heartbeatMs ?? 20_000;
    const ctx = makeCtx(spec);
    const kit = ctx.__kit;
    let shuttingDown = false;
    const server = (0, http_1.createServer)(async (req, res) => {
        const began = Date.now();
        const url = (req.url || '/').split('?')[0];
        const method = req.method || 'GET';
        const finish = (status) => {
            kit.markRequest();
            kit.addLatency(Date.now() - began);
            if (status >= 500)
                kit.markError();
        };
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
                });
                finish(200);
                return;
            }
            // ── GET /metrics — internal secret required ──
            if (method === 'GET' && url === '/metrics') {
                if (!ctx.isInternalAuthorized(req)) {
                    ctx.sendJson(res, 401, { error: 'Internal secret required' });
                    finish(401);
                    return;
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
                });
                finish(200);
                return;
            }
            // ── GET /logs — internal secret required ──
            if (method === 'GET' && url === '/logs') {
                if (!ctx.isInternalAuthorized(req)) {
                    ctx.sendJson(res, 401, { error: 'Internal secret required' });
                    finish(401);
                    return;
                }
                const q = new URL(req.url || '/', 'http://localhost');
                const limit = Math.min(300, Math.max(1, Number(q.searchParams.get('limit') ?? 60) || 60));
                const level = q.searchParams.get('level');
                const filtered = level ? kit.logs.filter((l) => l.level === level) : kit.logs;
                ctx.sendJson(res, 200, {
                    service: spec.id,
                    total: filtered.length,
                    logs: filtered.slice(-limit).reverse(), // newest first
                });
                finish(200);
                return;
            }
            // ── POST /shutdown — graceful drain (internal secret) ──
            if (method === 'POST' && url === '/shutdown') {
                if (!ctx.isInternalAuthorized(req)) {
                    ctx.sendJson(res, 401, { error: 'Internal secret required' });
                    finish(401);
                    return;
                }
                ctx.log('warn', 'shutdown requested via POST /shutdown');
                ctx.sendJson(res, 200, { ok: true, service: spec.id, shuttingDown: true });
                finish(200);
                setTimeout(() => void gracefulShutdown(), 150);
                return;
            }
            // ── custom service routes ──
            const handled = routes ? await routes(req, res, ctx) : false;
            if (handled) {
                finish(res.statusCode);
                return;
            }
            ctx.sendJson(res, 404, { error: 'Not found', service: spec.id });
            finish(404);
        }
        catch (err) {
            ctx.log('error', `unhandled route error ${method} ${url}: ${err instanceof Error ? err.message : String(err)}`);
            if (!res.headersSent)
                ctx.sendJson(res, 500, { error: 'Internal service error' });
            finish(500);
        }
    });
    // ── heartbeat — announce on the bus's `services` room ──
    let heartbeatTimer = null;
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
            });
        }, heartbeatMs);
        heartbeatTimer.unref?.();
    }
    async function gracefulShutdown() {
        if (shuttingDown)
            return;
        shuttingDown = true;
        ctx.log('info', 'graceful shutdown starting');
        if (heartbeatTimer)
            clearInterval(heartbeatTimer);
        try {
            await onShutdown?.();
        }
        catch (err) {
            ctx.log('error', `onShutdown failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        ctx.publish('service:offline', { __room: 'services', service: spec.id, name: spec.name, at: new Date().toISOString() });
        server.close(() => process.exit(0));
        // Hard exit fallback if sockets linger
        setTimeout(() => process.exit(0), 3000).unref?.();
    }
    process.on('SIGTERM', () => void gracefulShutdown());
    process.on('SIGINT', () => void gracefulShutdown());
    // ── listen with EADDRINUSE retry ──
    // A dashboard Restart races the old process draining its keep-alive
    // sockets: the respawn may hit EADDRINUSE for a second or two. Retry
    // instead of dying (the old twin exits, the port frees, we bind).
    let listenAttempts = 0;
    const tryListen = () => {
        listenAttempts += 1;
        server.listen(spec.port, host, () => {
            ctx.log('info', `${spec.name} listening on ${host}:${spec.port} (v${spec.version})`);
            if (!INTERNAL_SECRET) {
                ctx.log('warn', 'no REALTIME_INTERNAL_SECRET/JWT_SECRET configured — running SEALED (data routes reject callers)');
            }
            onStart?.(ctx);
        });
    };
    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE' && listenAttempts < 30) {
            if (listenAttempts === 1)
                ctx.log('warn', `port ${spec.port} still busy — retrying every 500ms (previous twin draining?)`);
            setTimeout(tryListen, 500);
            return;
        }
        ctx.log('error', `listen failed on ${host}:${spec.port}: ${err.message}`);
        process.exit(1);
    });
    tryListen();
}
// ─── Sandbox dev-server bootstrap ──────────────────────────────────────
// The z.ai sandbox reaps processes spawned from agent Bash sessions.
// Services are normally spawned by the Next.js instrumentation (surviving
// boot-time tree); this helper lets a service reciprocally ensure the dev
// server is up when a service outlives it. Idempotent + disable-able.
function ensureDevServer() {
    if (process.env.NODE_ENV === 'production')
        return;
    if (process.env.SANDBOX_DEV_BOOTSTRAP === '0')
        return;
    const g = globalThis;
    void (async () => {
        try {
            const res = await fetch('http://localhost:3000/api/ping', { signal: AbortSignal.timeout(1500) });
            if (res.ok)
                return;
        }
        catch {
            /* not responding — spawn below */
        }
        if (g.__kitDevServerSpawned)
            return;
        g.__kitDevServerSpawned = true;
        try {
            const { spawn } = await Promise.resolve().then(() => __importStar(require('child_process')));
            const fs = await Promise.resolve().then(() => __importStar(require('fs')));
            const logFd = fs.openSync('/home/z/my-project/dev.log', 'a');
            const child = spawn('bun', ['run', 'dev'], {
                cwd: '/home/z/my-project',
                detached: true,
                stdio: ['ignore', logFd, logFd],
                env: { ...process.env },
            });
            child.unref();
            console.log(`[dev-bootstrap] spawned Next.js dev server (pid ${child.pid})`);
        }
        catch (err) {
            console.warn('[dev-bootstrap] failed:', err instanceof Error ? err.message : String(err));
        }
    })();
}
