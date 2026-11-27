"use strict";
/**
 * Notification Service — the property's operational notification hub.
 *
 * Microservice role in the Meridian platform:
 *   · The main app's API routes fire DOMAIN notifications here (POS
 *     settlements, KOT rounds, check-ins, housekeeping assignments,
 *     maintenance work orders, staff announcements…).
 *   · This service owns the notification FEED: audience routing
 *     (all / role / user), per-user read state, a bounded in-memory
 *     working set, and a file snapshot (`data.json` beside this file)
 *     so the feed survives service restarts — its own private
 *     persistence, following database-per-service.
 *   · Every stored notification fans out LIVE on the realtime bus
 *     (`notification:new`, property-scoped) so every connected browser's
 *     bell updates instantly.
 *   · The main app proxies reads (`/api/notifications`) — browsers never
 *     talk to this service directly; all endpoints require the internal
 *     shared secret.
 *
 * Endpoints (all X-Internal-Secret guarded except /health):
 *   POST /notify          — store + route + fan out a notification
 *   GET  /notifications   — per-user feed (audience-filtered, read state)
 *   POST /read            — mark ids (or 'all') read for a user
 *   GET  /stats           — per-property counters for dashboards
 */
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = require("fs");
const path_1 = require("path");
const crypto_1 = require("crypto");
const service_kit_1 = require("../_shared/service-kit");
const env_1 = require("../_shared/env");
// NEVER derive this from the ESM URL idiom (see the serviceDir docs in
// _shared/env.ts) — compiled CJS output crashes under Node otherwise.
const SERVICE_DIR = (0, env_1.serviceDir)('notification-service');
const DATA_FILE = (0, path_1.join)(SERVICE_DIR, 'data.json');
const SPEC = {
    id: 'notification-service',
    name: 'Notification Hub',
    port: 3005,
    version: '1.0.0',
    description: 'Domain notification hub — audience routing, read state, live bell fanout',
};
const CATEGORIES = new Set([
    'room', 'reservation', 'payment', 'housekeeping',
    'maintenance', 'inventory', 'security', 'activity', 'system',
]);
const SEVERITIES = new Set(['info', 'success', 'warning', 'error']);
// ─── Bounded store ─────────────────────────────────────────────────────
const MAX_PER_PROPERTY = 400;
const MAX_READ_IDS = 1500;
const DEDUPE_WINDOW_MS = 45_000;
const notifications = []; // newest FIRST (unshift)
const reads = new Map(); // userId -> read notification ids
let persistTimer = null;
function matchesAudience(n, userId, role) {
    if (n.audience === 'all')
        return true;
    if (n.audience === 'role')
        return !!n.audienceValue && n.audienceValue.toLowerCase() === role.toLowerCase();
    if (n.audience === 'user')
        return n.audienceValue === userId;
    return false;
}
function loadSnapshot() {
    try {
        if (!(0, fs_1.existsSync)(DATA_FILE))
            return;
        const raw = JSON.parse((0, fs_1.readFileSync)(DATA_FILE, 'utf8'));
        if (raw.version !== 1)
            return;
        notifications.push(...raw.notifications.slice(0, MAX_PER_PROPERTY * 3));
        for (const [userId, st] of Object.entries(raw.reads ?? {})) {
            reads.set(userId, new Set(st.readIds.slice(-MAX_READ_IDS)));
        }
        console.log(`[notification-service] restored ${notifications.length} notifications, ${reads.size} read-states`);
    }
    catch (err) {
        console.warn('[notification-service] snapshot restore failed:', err instanceof Error ? err.message : String(err));
    }
}
function persistSnapshot() {
    if (persistTimer)
        return;
    persistTimer = setTimeout(() => {
        persistTimer = null;
        try {
            (0, fs_1.mkdirSync)(SERVICE_DIR, { recursive: true });
            const shape = {
                version: 1,
                savedAt: new Date().toISOString(),
                notifications: notifications.slice(0, MAX_PER_PROPERTY * 3),
                reads: Object.fromEntries([...reads.entries()].map(([userId, set]) => [userId, { readIds: [...set].slice(-MAX_READ_IDS) }])),
            };
            (0, fs_1.writeFileSync)(DATA_FILE, JSON.stringify(shape));
        }
        catch (err) {
            console.warn('[notification-service] snapshot write failed:', err instanceof Error ? err.message : String(err));
        }
    }, 500);
    persistTimer.unref?.();
}
// ─── Validation helpers ────────────────────────────────────────────────
function str(v, max) {
    return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function validNotifyPayload(body) {
    const propertyId = str(body.propertyId, 64);
    if (!propertyId)
        return { ok: false, error: 'propertyId is required' };
    const audienceRaw = str(body.audience, 10) || 'all';
    if (audienceRaw !== 'all' && audienceRaw !== 'role' && audienceRaw !== 'user') {
        return { ok: false, error: 'audience must be all | role | user' };
    }
    const audience = audienceRaw;
    const audienceValue = str(body.audienceValue, 64) || null;
    if (audience !== 'all' && !audienceValue) {
        return { ok: false, error: `audienceValue is required for audience=${audience}` };
    }
    const categoryRaw = str(body.category, 20) || 'system';
    if (!CATEGORIES.has(categoryRaw))
        return { ok: false, error: `invalid category: ${categoryRaw}` };
    const severityRaw = str(body.severity, 10) || 'info';
    if (!SEVERITIES.has(severityRaw))
        return { ok: false, error: `invalid severity: ${severityRaw}` };
    const title = str(body.title, 120);
    const message = str(body.message, 400);
    if (!title)
        return { ok: false, error: 'title is required' };
    let action = null;
    if (body.action && typeof body.action === 'object') {
        const a = body.action;
        const moduleName = str(a.module, 40);
        if (moduleName) {
            action = {
                module: moduleName,
                subModule: str(a.subModule, 40) || undefined,
                contextId: str(a.contextId, 64) || undefined,
            };
        }
    }
    return {
        ok: true,
        value: {
            propertyId,
            audience,
            audienceValue,
            category: categoryRaw,
            severity: severityRaw,
            title,
            message,
            action,
            showToast: body.showToast !== false,
            dedupeKey: str(body.dedupeKey, 120) || null,
            createdBy: str(body.createdBy, 80) || null,
        },
    };
}
// ─── Routes ────────────────────────────────────────────────────────────
function guard(ctx, req, res) {
    if (ctx.isInternalAuthorized(req))
        return true;
    ctx.sendJson(res, 401, { error: 'Internal secret required' });
    return false;
}
function urlOf(req) {
    return new URL(req.url || '/', 'http://localhost');
}
(0, service_kit_1.startService)({
    spec: SPEC,
    onStart(ctx) {
        loadSnapshot();
        ctx.log('info', `notification hub ready — ${notifications.length} restored, persistence: ${DATA_FILE}`);
    },
    onShutdown() {
        // flush the debounced snapshot synchronously on shutdown
        try {
            if ((0, fs_1.existsSync)(SERVICE_DIR)) {
                const shape = {
                    version: 1,
                    savedAt: new Date().toISOString(),
                    notifications: notifications.slice(0, MAX_PER_PROPERTY * 3),
                    reads: Object.fromEntries([...reads.entries()].map(([userId, set]) => [userId, { readIds: [...set].slice(-MAX_READ_IDS) }])),
                };
                (0, fs_1.writeFileSync)(DATA_FILE, JSON.stringify(shape));
            }
        }
        catch {
            /* best effort */
        }
    },
    routes: (req, res, ctx) => {
        const method = req.method || 'GET';
        const url = urlOf(req);
        const path = url.pathname;
        // ── POST /notify — main app fires a domain notification ──
        if (method === 'POST' && path === '/notify') {
            if (!guard(ctx, req, res))
                return true;
            void (async () => {
                const body = (await ctx.readJson(req));
                if (!body) {
                    ctx.sendJson(res, 400, { error: 'Invalid JSON body' });
                    return;
                }
                const parsed = validNotifyPayload(body);
                if (!parsed.ok || !parsed.value) {
                    ctx.sendJson(res, 400, { error: parsed.error ?? 'Invalid payload' });
                    return;
                }
                // dedupe — same key inside the window skips the duplicate
                if (parsed.value.dedupeKey) {
                    const cutoff = Date.now() - DEDUPE_WINDOW_MS;
                    const dup = notifications.find((n) => n.dedupeKey === parsed.value.dedupeKey &&
                        n.propertyId === parsed.value.propertyId &&
                        Date.parse(n.createdAt) > cutoff);
                    if (dup) {
                        ctx.bump('notifications.deduped');
                        ctx.log('info', `deduped [${parsed.value.category}] "${parsed.value.title}"`);
                        ctx.sendJson(res, 200, { ok: true, deduped: true, id: dup.id });
                        return;
                    }
                }
                const notification = {
                    ...parsed.value,
                    id: (0, crypto_1.randomUUID)(),
                    createdAt: new Date().toISOString(),
                };
                notifications.unshift(notification);
                // bound per property
                let seen = 0;
                for (let i = 0; i < notifications.length; i++) {
                    if (notifications[i].propertyId === notification.propertyId) {
                        seen++;
                        if (seen > MAX_PER_PROPERTY) {
                            notifications.splice(i, 1);
                            i--;
                        }
                    }
                }
                // live fanout — TWO rooms:
                //   1. property room — every connected browser's bell updates instantly
                //   2. `services` room — the Admin → Microservices live event stream
                //      (documented platform contract: routed notifications are visible
                //      to services-room subscribers as well)
                ctx.publish('notification:new', {
                    propertyId: notification.propertyId,
                    notification: {
                        id: notification.id,
                        category: notification.category,
                        severity: notification.severity,
                        title: notification.title,
                        description: notification.message,
                        action: notification.action ?? undefined,
                        showToast: notification.showToast,
                        timestamp: notification.createdAt,
                    },
                });
                ctx.publish('notification:new', {
                    __room: 'services',
                    propertyId: notification.propertyId,
                    notification: {
                        id: notification.id,
                        category: notification.category,
                        severity: notification.severity,
                        title: notification.title,
                        description: notification.message,
                        action: notification.action ?? undefined,
                        showToast: notification.showToast,
                        timestamp: notification.createdAt,
                    },
                });
                persistSnapshot();
                ctx.bump('notifications.routed');
                ctx.bump(`notifications.category.${notification.category}`);
                ctx.log('info', `routed [${notification.category}/${notification.severity}] "${notification.title}" → ${notification.audience}${notification.audienceValue ? `:${notification.audienceValue}` : ''}`);
                ctx.sendJson(res, 200, { ok: true, id: notification.id, deduped: false });
            })();
            return true;
        }
        // ── GET /notifications — per-user feed ──
        if (method === 'GET' && path === '/notifications') {
            if (!guard(ctx, req, res))
                return true;
            const propertyId = url.searchParams.get('propertyId') || '';
            const userId = url.searchParams.get('userId') || '';
            const role = (url.searchParams.get('role') || '').toLowerCase();
            const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 40) || 40));
            const unreadOnly = url.searchParams.get('unreadOnly') === 'true';
            if (!propertyId || !userId) {
                ctx.sendJson(res, 400, { error: 'propertyId and userId are required' });
                return true;
            }
            const readSet = reads.get(userId) ?? new Set();
            const feed = notifications.filter((n) => n.propertyId === propertyId && matchesAudience(n, userId, role));
            const unreadCount = feed.filter((n) => !readSet.has(n.id)).length;
            const items = (unreadOnly ? feed.filter((n) => !readSet.has(n.id)) : feed).slice(0, limit);
            ctx.sendJson(res, 200, {
                propertyId,
                userId,
                total: feed.length,
                unreadCount,
                notifications: items.map((n) => ({
                    id: n.id,
                    category: n.category,
                    severity: n.severity,
                    title: n.title,
                    description: n.message,
                    action: n.action,
                    showToast: n.showToast,
                    read: readSet.has(n.id),
                    createdAt: n.createdAt,
                    createdBy: n.createdBy,
                })),
            });
            return true;
        }
        // ── POST /read — mark read for a user ──
        if (method === 'POST' && path === '/read') {
            if (!guard(ctx, req, res))
                return true;
            void (async () => {
                const body = (await ctx.readJson(req));
                const propertyId = str(body?.propertyId, 64);
                const userId = str(body?.userId, 64);
                if (!propertyId || !userId) {
                    ctx.sendJson(res, 400, { error: 'propertyId and userId are required' });
                    return;
                }
                let set = reads.get(userId);
                if (!set) {
                    set = new Set();
                    reads.set(userId, set);
                }
                if (body?.ids === 'all') {
                    for (const n of notifications) {
                        if (n.propertyId === propertyId && matchesAudience(n, userId, ''))
                            set.add(n.id);
                    }
                }
                else if (Array.isArray(body?.ids)) {
                    for (const raw of body.ids.slice(0, 200)) {
                        const id = str(raw, 64);
                        if (id)
                            set.add(id);
                    }
                }
                // bound the read set
                if (set.size > MAX_READ_IDS) {
                    const keep = [...set].slice(set.size - MAX_READ_IDS);
                    reads.set(userId, new Set(keep));
                }
                persistSnapshot();
                ctx.bump('notifications.read');
                ctx.sendJson(res, 200, { ok: true, marked: set.size });
            })();
            return true;
        }
        // ── GET /stats — dashboard counters ──
        if (method === 'GET' && path === '/stats') {
            if (!guard(ctx, req, res))
                return true;
            const propertyId = url.searchParams.get('propertyId') || '';
            if (!propertyId) {
                ctx.sendJson(res, 400, { error: 'propertyId is required' });
                return true;
            }
            const scoped = notifications.filter((n) => n.propertyId === propertyId);
            const byCategory = {};
            const bySeverity = {};
            for (const n of scoped) {
                byCategory[n.category] = (byCategory[n.category] ?? 0) + 1;
                bySeverity[n.severity] = (bySeverity[n.severity] ?? 0) + 1;
            }
            ctx.sendJson(res, 200, {
                propertyId,
                total: scoped.length,
                byCategory,
                bySeverity,
                latest: scoped.slice(0, 5).map((n) => ({ id: n.id, title: n.title, category: n.category, createdAt: n.createdAt })),
            });
            return true;
        }
        return false;
    },
});
(0, service_kit_1.ensureDevServer)();
