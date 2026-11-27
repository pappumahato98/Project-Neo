"use strict";
/**
 * Report Service — the platform's async report/job engine.
 *
 * Microservice role in the Meridian platform:
 *   · Heavy report generation (POS daily sales, night-audit summary,
 *     occupancy) runs HERE, off the request path of the main app.
 *   · Database-per-service boundary: this service NEVER touches the
 *     property database. It uses API COMPOSITION — calls back into the
 *     main app's whitelisted internal dataset endpoint
 *     (POST /api/microservices/data, internal secret) to fetch source
 *     data as JSON, then aggregates and builds the deliverable (CSV)
 *     locally.
 *   · Jobs are queued (max 50), run by a single worker (keeps the
 *     callback load on the main app light), report progress on the
 *     realtime bus (`report:progress`, services room) so dashboards
 *     render live progress bars, and keep results in a bounded LRU
 *     (1h TTL, max 20 files) for download through the app proxy.
 *
 * Endpoints (all X-Internal-Secret guarded except /health):
 *   POST /jobs            — enqueue { type, propertyId, params, requestedBy }
 *   GET  /jobs            — list jobs (newest first)
 *   GET  /jobs/:id        — job detail incl. progress
 *   POST /jobs/:id/cancel — cancel a queued/running job
 *   GET  /jobs/:id/result — download the artifact (CSV)
 */
Object.defineProperty(exports, "__esModule", { value: true });
const crypto_1 = require("crypto");
const service_kit_1 = require("../_shared/service-kit");
const SPEC = {
    id: 'report-service',
    name: 'Report Engine',
    port: 3006,
    version: '1.0.0',
    description: 'Async report jobs — queued generation, live progress, CSV artifacts',
};
const MAIN_APP_URL = process.env.MAIN_APP_URL || process.env.APP_ORIGIN || 'http://localhost:3000';
const INTERNAL_SECRET = process.env.REALTIME_INTERNAL_SECRET || process.env.JWT_SECRET || '';
const MAX_JOBS = 50;
const MAX_RESULTS = 20;
const RESULT_TTL_MS = 60 * 60 * 1000; // 1h
const JOB_TYPES = {
    pos_daily_sales: { label: 'POS Daily Sales', params: ['date'] },
    night_audit_summary: { label: 'Night Audit Summary', params: ['date'] },
    occupancy_report: { label: 'Occupancy & RevPAR', params: ['from', 'to'] },
};
const jobs = []; // newest first
const results = new Map(); // jobId -> artifact
function publicJob(j) {
    return { ...j };
}
// ─── Realtime progress helper ──────────────────────────────────────────
function reportProgress(ctx, job) {
    ctx.publish('report:progress', {
        __room: 'services',
        propertyId: job.propertyId,
        jobId: job.id,
        type: job.type,
        label: JOB_TYPES[job.type].label,
        status: job.status,
        progress: job.progress,
        stage: job.stage,
        requestedBy: job.requestedBy,
        at: new Date().toISOString(),
    });
}
// ─── API composition — fetch a dataset from the main app ───────────────
async function fetchDataset(dataset, propertyId, params) {
    const res = await fetch(`${MAIN_APP_URL}/api/microservices/data`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(INTERNAL_SECRET ? { 'X-Internal-Secret': INTERNAL_SECRET } : {}),
        },
        body: JSON.stringify({ dataset, propertyId, params }),
        signal: AbortSignal.timeout(20_000),
        cache: 'no-store',
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`dataset "${dataset}" fetch failed (${res.status}): ${text.slice(0, 200)}`);
    }
    return res.json();
}
// ─── CSV builder (zero-dep, RFC4180-quoted) ────────────────────────────
function csvEscape(value) {
    const s = value == null ? '' : String(value);
    if (/[",\n\r]/.test(s))
        return `"${s.replace(/"/g, '""')}"`;
    return s;
}
function buildCsv(headers, rows) {
    const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
    return '\uFEFF' + lines.join('\r\n') + '\r\n'; // BOM so Excel opens UTF-8
}
function transformPosDailySales(data, date) {
    const outlets = Array.isArray(data.outlets) ? data.outlets : [];
    const rows = outlets.map((o) => [
        o.outletName, o.orderCount, o.itemCount, o.grossAmount, o.discountAmount,
        o.taxAmount, o.netAmount, o.settledCount, o.openCount,
    ]);
    const t = (data.totals ?? {});
    rows.push([
        'TOTAL', t.orderCount ?? 0, t.itemCount ?? 0, t.grossAmount ?? 0, t.discountAmount ?? 0,
        t.taxAmount ?? 0, t.netAmount ?? 0, t.settledCount ?? 0, t.openCount ?? 0,
    ]);
    return {
        filename: `pos-daily-sales-${date}.csv`,
        headers: ['Outlet', 'Orders', 'Items', 'Gross (Rs)', 'Discount (Rs)', 'Tax (Rs)', 'Net (Rs)', 'Settled', 'Open'],
        rows,
    };
}
function transformNightAudit(data, date) {
    const s = (data.summary ?? {});
    const rows = [
        ['Business date', date],
        ['Arrivals (checked in)', s.arrivalsCheckedIn ?? 0],
        ['Arrivals (pending)', s.arrivalsPending ?? 0],
        ['Departures (checked out)', s.departuresCheckedOut ?? 0],
        ['Departures (pending)', s.departuresPending ?? 0],
        ['In-house guests', s.inHouse ?? 0],
        ['Rooms occupied', s.roomsOccupied ?? 0],
        ['Rooms vacant', s.roomsVacant ?? 0],
        ['No-shows', s.noShows ?? 0],
        ['Room revenue (Rs)', s.roomRevenue ?? 0],
        ['POS revenue (Rs)', s.posRevenue ?? 0],
        ['Payments received (Rs)', s.paymentsReceived ?? 0],
    ];
    return { filename: `night-audit-${date}.csv`, headers: ['Metric', 'Value'], rows };
}
function transformOccupancy(data) {
    const days = Array.isArray(data.days) ? data.days : [];
    const rows = days.map((d) => [d.date, d.occupied, d.total, d.occupancyPct, d.adr, d.revpar]);
    return {
        filename: `occupancy-${days[0]?.date ?? 'range'}_${days[days.length - 1]?.date ?? ''}.csv`,
        headers: ['Date', 'Rooms Occupied', 'Rooms Total', 'Occupancy %', 'ADR (Rs)', 'RevPAR (Rs)'],
        rows,
    };
}
// ─── Worker ────────────────────────────────────────────────────────────
let working = false;
async function runNextJob(ctx) {
    if (working)
        return;
    const job = [...jobs].reverse().find((j) => j.status === 'queued'); // oldest queued first
    if (!job)
        return;
    working = true;
    job.status = 'running';
    job.startedAt = new Date().toISOString();
    job.progress = 5;
    job.stage = 'starting';
    reportProgress(ctx, job);
    ctx.bump('jobs.started');
    try {
        job.stage = 'fetching source data from PMS';
        job.progress = 25;
        reportProgress(ctx, job);
        const dataset = job.type === 'pos_daily_sales' ? 'pos-daily-sales'
            : job.type === 'night_audit_summary' ? 'night-audit-summary'
                : 'occupancy';
        const data = (await fetchDataset(dataset, job.propertyId, job.params));
        if (job.status === 'cancelled')
            throw new Error('cancelled');
        job.stage = 'transforming';
        job.progress = 60;
        reportProgress(ctx, job);
        const { filename, headers, rows } = job.type === 'pos_daily_sales'
            ? transformPosDailySales(data, job.params.date ?? '')
            : job.type === 'night_audit_summary'
                ? transformNightAudit(data, job.params.date ?? '')
                : transformOccupancy(data);
        job.stage = 'building artifact';
        job.progress = 85;
        reportProgress(ctx, job);
        const csv = buildCsv(headers, rows);
        job.rows = rows.length;
        job.result = { filename, contentType: 'text/csv; charset=utf-8', sizeBytes: Buffer.byteLength(csv) };
        results.set(job.id, { job, csv, storedAt: Date.now() });
        // bound the result LRU
        while (results.size > MAX_RESULTS) {
            const oldestKey = results.keys().next().value;
            results.delete(oldestKey);
        }
        job.status = 'done';
        job.progress = 100;
        job.stage = 'ready for download';
        job.finishedAt = new Date().toISOString();
        ctx.bump('jobs.done');
        ctx.log('info', `job ${job.id} (${job.type}) done — ${rows.length} rows, ${(job.result.sizeBytes / 1024).toFixed(1)} KB`);
    }
    catch (err) {
        if (job.status === 'cancelled') {
            job.stage = 'cancelled';
            job.finishedAt = new Date().toISOString();
            ctx.bump('jobs.cancelled');
        }
        else {
            job.status = 'failed';
            job.error = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
            job.stage = 'failed';
            job.finishedAt = new Date().toISOString();
            ctx.bump('jobs.failed');
            ctx.log('error', `job ${job.id} (${job.type}) failed: ${job.error}`);
        }
    }
    finally {
        reportProgress(ctx, job);
        working = false;
        // chain to the next queued job (also evicts expired results)
        pruneResults();
        setTimeout(() => void runNextJob(ctx), 100);
    }
}
function pruneResults() {
    const cutoff = Date.now() - RESULT_TTL_MS;
    for (const [id, r] of results) {
        if (r.storedAt < cutoff)
            results.delete(id);
    }
}
// ─── Validation ────────────────────────────────────────────────────────
function str(v, max) {
    return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function validDate(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}
// ─── Routes ────────────────────────────────────────────────────────────
function guard(ctx, req, res) {
    if (ctx.isInternalAuthorized(req))
        return true;
    ctx.sendJson(res, 401, { error: 'Internal secret required' });
    return false;
}
(0, service_kit_1.startService)({
    spec: SPEC,
    onStart(ctx) {
        ctx.log('info', `report engine ready — datasets via API composition → ${MAIN_APP_URL}`);
        // periodic prune
        const t = setInterval(pruneResults, 10 * 60 * 1000);
        t.unref?.();
    },
    routes: (req, res, ctx) => {
        const method = req.method || 'GET';
        const url = new URL(req.url || '/', 'http://localhost');
        const path = url.pathname;
        // ── POST /jobs — enqueue ──
        if (method === 'POST' && path === '/jobs') {
            if (!guard(ctx, req, res))
                return true;
            void (async () => {
                const body = (await ctx.readJson(req));
                if (!body) {
                    ctx.sendJson(res, 400, { error: 'Invalid JSON body' });
                    return;
                }
                const type = str(body.type, 40);
                const meta = JOB_TYPES[type];
                if (!meta) {
                    ctx.sendJson(res, 400, { error: `Unknown report type "${type}"`, available: Object.keys(JOB_TYPES) });
                    return;
                }
                const propertyId = str(body.propertyId, 64);
                if (!propertyId) {
                    ctx.sendJson(res, 400, { error: 'propertyId is required' });
                    return;
                }
                const rawParams = (body.params && typeof body.params === 'object' ? body.params : {});
                const params = {};
                for (const key of meta.params) {
                    const v = str(rawParams[key], 20);
                    if (!v || !validDate(v)) {
                        ctx.sendJson(res, 400, { error: `params.${key} must be a YYYY-MM-DD date` });
                        return;
                    }
                    params[key] = v;
                }
                // occupancy: from <= to
                if (type === 'occupancy_report' && params.from > params.to) {
                    ctx.sendJson(res, 400, { error: 'params.from must be before params.to' });
                    return;
                }
                const queuedCount = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
                if (queuedCount >= 10) {
                    ctx.sendJson(res, 429, { error: 'Job queue is busy — try again shortly' });
                    return;
                }
                const job = {
                    id: (0, crypto_1.randomUUID)(),
                    type,
                    propertyId,
                    params,
                    requestedBy: str(body.requestedBy, 80) || null,
                    status: 'queued',
                    progress: 0,
                    stage: 'queued',
                    createdAt: new Date().toISOString(),
                    startedAt: null,
                    finishedAt: null,
                    error: null,
                    rows: 0,
                    result: null,
                };
                jobs.unshift(job);
                while (jobs.length > MAX_JOBS)
                    jobs.pop();
                ctx.bump('jobs.enqueued');
                ctx.log('info', `job ${job.id} enqueued (${type}) by ${job.requestedBy ?? 'system'}`);
                reportProgress(ctx, job);
                ctx.sendJson(res, 200, { ok: true, job: publicJob(job) });
                setTimeout(() => void runNextJob(ctx), 50);
            })();
            return true;
        }
        // ── GET /jobs — list ──
        if (method === 'GET' && path === '/jobs') {
            if (!guard(ctx, req, res))
                return true;
            const propertyId = url.searchParams.get('propertyId');
            const list = (propertyId ? jobs.filter((j) => j.propertyId === propertyId) : jobs).slice(0, 40);
            ctx.sendJson(res, 200, {
                jobs: list.map(publicJob),
                queue: {
                    queued: jobs.filter((j) => j.status === 'queued').length,
                    running: jobs.filter((j) => j.status === 'running').length,
                    done: jobs.filter((j) => j.status === 'done').length,
                    failed: jobs.filter((j) => j.status === 'failed').length,
                },
                types: Object.entries(JOB_TYPES).map(([id, m]) => ({ id, label: m.label, params: m.params })),
            });
            return true;
        }
        // ── POST /jobs/:id/cancel ──
        const cancelMatch = path.match(/^\/jobs\/([a-zA-Z0-9-]+)\/cancel$/);
        if (method === 'POST' && cancelMatch) {
            if (!guard(ctx, req, res))
                return true;
            const job = jobs.find((j) => j.id === cancelMatch[1]);
            if (!job) {
                ctx.sendJson(res, 404, { error: 'Job not found' });
                return true;
            }
            if (job.status !== 'queued' && job.status !== 'running') {
                ctx.sendJson(res, 409, { error: `Job is already ${job.status}` });
                return true;
            }
            job.status = 'cancelled';
            job.stage = 'cancelled';
            job.finishedAt = new Date().toISOString();
            reportProgress(ctx, job);
            ctx.sendJson(res, 200, { ok: true, job: publicJob(job) });
            return true;
        }
        // ── GET /jobs/:id/result — artifact download ──
        const resultMatch = path.match(/^\/jobs\/([a-zA-Z0-9-]+)\/result$/);
        if (method === 'GET' && resultMatch) {
            if (!guard(ctx, req, res))
                return true;
            const artifact = results.get(resultMatch[1]);
            if (!artifact || artifact.job.status !== 'done') {
                ctx.sendJson(res, 404, { error: 'Result not available (expired or job not done)' });
                return true;
            }
            const buf = Buffer.from(artifact.csv, 'utf8');
            res.writeHead(200, {
                'Content-Type': artifact.job.result?.contentType ?? 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${artifact.job.result?.filename ?? 'report.csv'}"`,
                'Content-Length': buf.byteLength,
                'Cache-Control': 'no-store',
            });
            res.end(buf);
            ctx.bump('artifacts.downloaded');
            return true;
        }
        // ── GET /jobs/:id — detail ──
        const detailMatch = path.match(/^\/jobs\/([a-zA-Z0-9-]+)$/);
        if (method === 'GET' && detailMatch) {
            if (!guard(ctx, req, res))
                return true;
            const job = jobs.find((j) => j.id === detailMatch[1]);
            if (!job) {
                ctx.sendJson(res, 404, { error: 'Job not found' });
                return true;
            }
            ctx.sendJson(res, 200, { job: publicJob(job) });
            return true;
        }
        return false;
    },
});
(0, service_kit_1.ensureDevServer)();
