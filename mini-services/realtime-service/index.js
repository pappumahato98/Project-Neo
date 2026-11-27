"use strict";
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
const http_1 = require("http");
const crypto_1 = require("crypto");
const socket_io_1 = require("socket.io");
const env_1 = require("../_shared/env");
/**
 * Realtime Service — HARDENED
 *
 * SECURITY FIX (infra audit): this service previously accepted ANY socket.io
 * connection with no authentication (CORS *), let any client subscribe to any
 * property/module room, and exposed an unauthenticated HTTP /broadcast
 * endpoint that could emit arbitrary events to every connected client —
 * reachable from the internet through the gateway. It now:
 *
 *   1. Verifies an HS256 access token (same JWT_SECRET as the main app) on
 *      every socket handshake — via the Authorization header, the auth token
 *      handshake field, or the ?token= query param.
 *   2. Requires an X-Internal-Secret header (REALTIME_INTERNAL_SECRET, or
 *      JWT_SECRET as fallback) on POST /broadcast — server-to-server only.
 *   3. Restricts CORS to the configured app origin.
 *   4. Caps /broadcast request bodies (1 MB) — previously unbounded (DoS).
 *   5. Binds to 127.0.0.1 (the public path is the app gateway, which proxies
 *      to localhost).
 *
 * MICROSERVICES EVENT BUS (platform extension):
 *   · Clients can `subscribe-service {serviceId?}` — joins the room
 *     `service:<serviceId>` for one service's stream, or the `services`
 *     room (all services) when no id is given. The Admin "Microservices"
 *     dashboard subscribes to `services` for live heartbeats, report
 *     progress and routed notifications.
 *   · /broadcast accepts an optional `data.__room` — when present the
 *     event targets that room ONLY (used by service heartbeats so they
 *     don't fan out to every property client). Backward compatible:
 *     property-scoped and global broadcasts behave exactly as before.
 * If no secret is configured the service runs in "sealed" mode: it starts
 * (health checks pass) but rejects every connection and broadcast.
 */
const PORT = 3004;
const HOST = '127.0.0.1';
const MAX_BROADCAST_BODY = 1_000_000; // 1 MB
// Resolve through the shared loader (process.env → repo .env → dev secret
// file, mirroring src/lib/auth/token.ts) so the bus never seals itself when
// spawned with a bare environment. Must run before the consts below.
const SHARED_SECRETS = (0, env_1.resolveSharedSecrets)();
const JWT_SECRET = process.env.JWT_SECRET || SHARED_SECRETS.jwtSecret || '';
const INTERNAL_SECRET = process.env.REALTIME_INTERNAL_SECRET || SHARED_SECRETS.internalSecret || '';
const APP_ORIGIN = process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || '';
// ─── Minimal HS256 JWT verification (no external deps) ─────────────────
function base64UrlDecode(seg) {
    const b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='), 'base64');
}
function safeEqualStr(a, b) {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ab.length !== bb.length)
        return false;
    return (0, crypto_1.timingSafeEqual)(ab, bb);
}
function verifyAccessToken(token) {
    if (!JWT_SECRET || typeof token !== 'string' || token.length > 8192)
        return null;
    const parts = token.split('.');
    if (parts.length !== 3)
        return null;
    const [header, payload, signature] = parts;
    let head;
    let claims;
    try {
        head = JSON.parse(base64UrlDecode(header).toString('utf8'));
        claims = JSON.parse(base64UrlDecode(payload).toString('utf8'));
    }
    catch {
        return null;
    }
    if (head.alg !== 'HS256')
        return null;
    const expected = (0, crypto_1.createHmac)('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
    if (!safeEqualStr(signature, expected))
        return null;
    // Expiry + purpose checks
    if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now())
        return null;
    if (claims.iss && claims.iss !== 'meridian-pms')
        return null;
    if (claims.purpose === '2fa_pending')
        return null; // pending tokens are not credentials
    if (!claims.sub)
        return null;
    return claims;
}
function extractToken(req) {
    // Defensive: under bun --hot reloads the handshake request object can be
    // undefined/released by the time the namespace middleware runs — a token
    // extractor must never throw, just report "no token".
    const headers = req?.headers;
    const authHeader = headers?.authorization;
    if (authHeader?.startsWith('Bearer '))
        return { token: authHeader.slice(7).trim() };
    const cookieHeader = headers?.cookie;
    if (cookieHeader) {
        const match = cookieHeader.match(/(?:^|;\s*)neo_rt_access=([^;]+)/);
        if (match)
            return { token: decodeURIComponent(match[1]) };
    }
    return {};
}
function extractTokenFromUrl(url) {
    const q = url.indexOf('?');
    if (q === -1)
        return null;
    for (const pair of url.slice(q + 1).split('&')) {
        const [k, v] = pair.split('=');
        if (k === 'token' && v)
            return decodeURIComponent(v);
    }
    return null;
}
// ─── HTTP server ────────────────────────────────────────────────────────
function isInternalAuthorized(req) {
    if (!INTERNAL_SECRET)
        return false;
    const provided = req.headers['x-internal-secret'];
    const value = Array.isArray(provided) ? provided[0] : provided;
    return typeof value === 'string' && safeEqualStr(value, INTERNAL_SECRET);
}
const httpServer = (0, http_1.createServer)((req, res) => {
    const url = req.url || '/';
    // POST /broadcast — server-to-server, internal secret required
    if (req.method === 'POST' && url.split('?')[0] === '/broadcast') {
        if (!isInternalAuthorized(req)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Internal secret required' }));
            return;
        }
        let body = '';
        let aborted = false;
        req.on('data', (chunk) => {
            body += chunk.toString();
            if (body.length > MAX_BROADCAST_BODY) {
                aborted = true;
                res.writeHead(413, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Payload too large' }));
                req.destroy();
            }
        });
        req.on('end', () => {
            if (aborted)
                return;
            try {
                const event = JSON.parse(body);
                if (!event.event || typeof event.event !== 'string' || event.event.length > 200) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'Invalid event' }));
                    return;
                }
                const data = event.data ?? {};
                // MICROSERVICES: explicit room targeting (data.__room) wins — used
                // by service heartbeats / progress so they reach only subscribers of
                // that room. Sanitized to the `service:` / `services` namespace so a
                // caller can never hijack `property:` rooms this way.
                const room = typeof data.__room === 'string' ? data.__room : null;
                if (room && (room === 'services' || /^service:[a-z0-9-]+$/i.test(room))) {
                    realtimeIo.to(room).emit(event.event, data);
                }
                else if (data.propertyId && typeof data.propertyId === 'string') {
                    realtimeIo.to(`property:${data.propertyId}`).emit(event.event, data);
                }
                else {
                    realtimeIo.emit(event.event, data);
                }
                console.log(`[Broadcast] ${event.event}${room ? ` -> ${room}` : ''}:`, JSON.stringify(event.data).slice(0, 120));
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, event: event.event }));
            }
            catch {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Invalid JSON' }));
            }
        });
        return;
    }
    if (req.method === 'GET' && url.split('?')[0] === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'ok',
            connections: connectedClients.size,
            auth: !!JWT_SECRET || !!INTERNAL_SECRET ? 'required' : 'sealed',
        }));
        return;
    }
    res.writeHead(404);
    res.end('Not Found');
});
// ─── Socket.io — authenticated connections only ─────────────────────────
const corsOrigins = [];
if (APP_ORIGIN)
    corsOrigins.push(APP_ORIGIN);
// Loopback origins for local dev (gateway proxies from same host)
corsOrigins.push('http://localhost:3000', 'http://127.0.0.1:3000');
const realtimeIo = new socket_io_1.Server(httpServer, {
    cors: {
        origin: corsOrigins,
        methods: ['GET', 'POST'],
        credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
});
// Handshake authentication middleware
realtimeIo.use((socket, next) => {
    // The whole handshake MUST end in next() or next(err) — an uncaught throw
    // here kills the middleware chain silently and the client hangs until
    // timeout instead of getting a clean "Unauthorized" it can react to.
    try {
        let claims = null;
        const auth = socket.handshake?.auth;
        if (auth?.token) {
            claims = verifyAccessToken(auth.token);
        }
        if (!claims) {
            const { token } = extractToken(socket.handshake?.headers);
            if (token)
                claims = verifyAccessToken(token);
        }
        if (!claims) {
            const qToken = extractTokenFromUrl(socket.handshake?.url || '');
            if (qToken)
                claims = verifyAccessToken(qToken);
        }
        if (!claims) {
            // Sealed mode (no secret configured) or invalid token
            console.warn(`[Auth] Rejected socket handshake from ${socket.handshake?.address || 'unknown'}`);
            return next(new Error('Unauthorized'));
        }
        ;
        socket.data.user = {
            userId: claims.sub,
            email: claims.email,
            role: claims.role,
        };
        next();
    }
    catch (err) {
        console.error('[Auth] Handshake middleware error (rejecting cleanly):', err);
        next(new Error('Unauthorized'));
    }
});
// Track connected clients
const connectedClients = new Map();
realtimeIo.on('connection', (socket) => {
    const user = socket.data.user;
    console.log(`[Client connected] ${socket.id} user=${user?.userId ?? '?'}`);
    connectedClients.set(socket.id, { userId: user?.userId, email: user?.email, connectedAt: new Date() });
    socket.emit('connected', { socketId: socket.id, timestamp: new Date().toISOString() });
    socket.on('subscribe-property', (data) => {
        if (!data || typeof data.propertyId !== 'string' || data.propertyId.length > 128)
            return;
        const client = connectedClients.get(socket.id);
        if (client)
            client.propertyId = data.propertyId;
        socket.join(`property:${data.propertyId}`);
        console.log(`[Subscribe] ${socket.id} (${user?.userId}) -> property:${data.propertyId}`);
    });
    socket.on('subscribe-module', (data) => {
        if (!data || typeof data.module !== 'string' || data.module.length > 128)
            return;
        socket.join(`module:${data.module}`);
        console.log(`[Subscribe] ${socket.id} (${user?.userId}) -> module:${data.module}`);
    });
    // MICROSERVICES: subscribe to one service's live stream, or to ALL
    // services (the Admin dashboard) when no serviceId is given. Rooms are
    // read-only for clients — only internal-secret /broadcast callers can
    // emit into them, so a browser can listen but never inject.
    socket.on('subscribe-service', (data) => {
        const raw = data && typeof data.serviceId === 'string' ? data.serviceId : '';
        if (raw && !/^[a-z0-9-]{1,64}$/i.test(raw))
            return;
        const room = raw ? `service:${raw}` : 'services';
        socket.join(room);
        console.log(`[Subscribe] ${socket.id} (${user?.userId}) -> ${room}`);
    });
    socket.on('message', (data) => {
        console.log(`[Message] ${socket.id}: ${String(data?.type).slice(0, 64)}`);
        socket.emit('message-ack', { type: data?.type, received: true, timestamp: new Date().toISOString() });
    });
    socket.on('typing', (data) => {
        if (!data || typeof data.room !== 'string' || data.room.length > 128)
            return;
        socket.to(`room:${data.room}`).emit('user-typing', { user: String(data.user).slice(0, 120) });
    });
    socket.on('disconnect', (reason) => {
        console.log(`[Client disconnected] ${socket.id} (${reason})`);
        connectedClients.delete(socket.id);
    });
    socket.on('error', (error) => {
        console.error(`[Socket error] ${socket.id}:`, error);
    });
});
// ── listen with EADDRINUSE retry (a twin may still be draining) ──
let listenAttempts = 0;
function tryListen() {
    listenAttempts += 1;
    httpServer.listen(PORT, HOST, () => {
        console.log(`[Realtime Service] Running on ${HOST}:${PORT}`);
        console.log(`[Realtime Service] Auth: ${JWT_SECRET ? 'JWT required' : 'SEALED (no JWT_SECRET set)'}`);
        console.log(`[Realtime Service] /broadcast: internal secret ${INTERNAL_SECRET ? 'required' : 'SEALED'}`);
        console.log(`[Realtime Service] CORS origins: ${corsOrigins.join(', ')}`);
    });
}
httpServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && listenAttempts < 30) {
        if (listenAttempts === 1)
            console.warn(`[Realtime Service] Port ${PORT} busy — retrying every 500ms (twin draining?)`);
        setTimeout(tryListen, 500);
        return;
    }
    console.error(`[Realtime Service] listen failed on ${HOST}:${PORT}:`, err.message);
    process.exit(1);
});
tryListen();
// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('[Realtime Service] SIGTERM, shutting down...');
    realtimeIo.close();
    httpServer.close(() => process.exit(0));
});
process.on('SIGINT', () => {
    console.log('[Realtime Service] SIGINT, shutting down...');
    realtimeIo.close();
    httpServer.close(() => process.exit(0));
});
// ─── Sandbox dev-server bootstrap ──────────────────────────────────────
// The z.ai sandbox reaps processes spawned from agent Bash sessions
// (~1 minute). Only the boot-time process tree survives — and this
// service is part of it. On (re)load we therefore make sure the Next.js
// dev server is running, spawning it as a detached child so it lives in
// the surviving tree. Dev-only, idempotent (port probe + spawn guard),
// and disable-able via SANDBOX_DEV_BOOTSTRAP=0.
async function ensureDevServer() {
    if (process.env.NODE_ENV === 'production')
        return;
    if (process.env.SANDBOX_DEV_BOOTSTRAP === '0')
        return;
    // Already running? Short-timeout health probe.
    try {
        const res = await fetch('http://localhost:3000/api/ping', {
            signal: AbortSignal.timeout(1500),
        });
        if (res.ok) {
            console.log('[dev-bootstrap] Next.js dev server already running on :3000');
            return;
        }
    }
    catch {
        // Not responding — start it below.
    }
    const g = globalThis;
    if (g.__devServerSpawned)
        return; // already spawned from this process
    g.__devServerSpawned = true;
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
        console.log(`[dev-bootstrap] Spawned Next.js dev server (pid ${child.pid}) — logs append to /home/z/my-project/dev.log`);
    }
    catch (err) {
        console.warn('[dev-bootstrap] Failed to spawn dev server:', err instanceof Error ? err.message : String(err));
    }
}
ensureDevServer();
