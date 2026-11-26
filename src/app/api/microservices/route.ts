import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireRole } from '@/lib/security/auth-helpers'
import { MICROSERVICES, findService, probeService, serviceFetch, type ServiceStatus } from '@/lib/microservices'
import { getSigningSecret } from '@/lib/auth/token'

/**
 * Microservices platform API — the app's authenticated proxy to the
 * service mesh. Browsers NEVER talk to mini-services directly:
 *
 *   GET  /api/microservices
 *        → aggregated service status (health + metrics + latency),
 *          the service catalog, and the report-job queue snapshot.
 *
 *   GET  /api/microservices?download=<jobId>
 *        → download a finished report artifact (CSV) from the
 *          report-service, streamed with Content-Disposition.
 *
 *   POST /api/microservices { action }
 *        → ping              — fresh probe of one service
 *          restart           — graceful shutdown + respawn (admin/gm only)
 *          create_report_job— enqueue a report job
 *          cancel_report_job— cancel queued/running job
 *          service_logs     — tail a service's ring-buffer logs
 *          service_stats    — notification-hub counters for a property
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

// One restart attempt per service per 30s — respawn storms help nobody
const restartAt = new Map<string, number>()
const RESTART_COOLDOWN_MS = 30_000

async function aggregateStatus(): Promise<{ services: ServiceStatus[]; generatedAt: string }> {
  const services = await Promise.all(MICROSERVICES.map((s) => probeService(s)))
  return { services, generatedAt: new Date().toISOString() }
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const { searchParams } = new URL(request.url)
  const download = searchParams.get('download')

  // ── artifact download (report-service result) ──
  if (download) {
    const report = findService('report-service')
    if (!report) return NextResponse.json({ error: 'Report service not configured' }, { status: 500, headers: NO_STORE })
    try {
      const res = await fetch(`http://localhost:${report.port}/jobs/${encodeURIComponent(download)}/result`, {
        headers: {
          // Same resolution chain as the report-service (mini-services/_shared/env.ts)
          'X-Internal-Secret': process.env.REALTIME_INTERNAL_SECRET || getSigningSecret(),
        },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      })
      if (!res.ok || !res.body) {
        return NextResponse.json({ error: 'Result not available (expired or job not done)' }, { status: 404, headers: NO_STORE })
      }
      const filename = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] ?? 'report.csv'
      return new NextResponse(res.body, {
        status: 200,
        headers: {
          'Content-Type': res.headers.get('content-type') ?? 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      })
    } catch {
      return NextResponse.json({ error: 'Report service unreachable' }, { status: 502, headers: NO_STORE })
    }
  }

  // ── aggregated status + job queue snapshot ──
  try {
    const { services, generatedAt } = await aggregateStatus()

    // attach the report queue snapshot (best effort)
    let reportQueue: unknown = null
    const reportSvc = findService('report-service')
    if (reportSvc) {
      const qr = await serviceFetch<{ queue?: unknown; types?: unknown; jobs?: unknown }>(reportSvc, '/jobs')
      if (qr.ok && qr.data) {
        reportQueue = { queue: qr.data.queue, types: qr.data.types, jobs: (qr.data.jobs ?? []).slice(0, 12) }
      }
    }

    return NextResponse.json(
      {
        services,
        reportQueue,
        generatedAt,
        // Lets the dashboard tell "dev mesh (auto-starts)" apart from
        // "production sidecars (started by the deploy script)" when a
        // service is unreachable.
        env: process.env.NODE_ENV === 'production' ? 'production' : 'development',
        architecture: {
          gateway: 'Next.js app :3000 (user JWT) → mini-services (X-Internal-Secret)',
          eventBus: 'realtime-service :3004 — property / module / service rooms',
          dataOwnership: 'database owned by the app; services use API composition',
        },
      },
      { headers: NO_STORE },
    )
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: 'Failed to aggregate service status', detail: msg.slice(0, 200) }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE })
  }
  const action = String(body.action ?? '')

  // ── ping — fresh probe of one service ──
  if (action === 'ping') {
    const svc = findService(String(body.serviceId ?? ''))
    if (!svc) return NextResponse.json({ error: 'Unknown service' }, { status: 400, headers: NO_STORE })
    const status = await probeService(svc)
    return NextResponse.json({ service: status }, { headers: NO_STORE })
  }

  // ── service_logs — tail a service's ring buffer ──
  if (action === 'service_logs') {
    const svc = findService(String(body.serviceId ?? ''))
    if (!svc) return NextResponse.json({ error: 'Unknown service' }, { status: 400, headers: NO_STORE })
    const limit = Math.min(200, Math.max(10, Number(body.limit ?? 60) || 60))
    const level = ['info', 'warn', 'error'].includes(String(body.level ?? '')) ? String(body.level) : ''
    const r = await serviceFetch<{ logs?: unknown[] }>(svc, `/logs?limit=${limit}${level ? `&level=${level}` : ''}`)
    if (!r.ok) {
      return NextResponse.json({ error: 'Service unreachable or rejected the request' }, { status: 502, headers: NO_STORE })
    }
    return NextResponse.json({ serviceId: svc.id, logs: r.data?.logs ?? [] }, { headers: NO_STORE })
  }

  // ── service_stats — notification-hub counters ──
  if (action === 'service_stats') {
    const svc = findService('notification-service')
    if (!svc) return NextResponse.json({ error: 'Notification service not configured' }, { status: 500, headers: NO_STORE })
    const propertyId = String(body.propertyId ?? '')
    if (!propertyId) return NextResponse.json({ error: 'propertyId is required' }, { status: 400, headers: NO_STORE })
    const r = await serviceFetch<Record<string, unknown>>(svc, `/stats?propertyId=${encodeURIComponent(propertyId)}`)
    if (!r.ok) {
      return NextResponse.json({ error: 'Notification service unreachable' }, { status: 502, headers: NO_STORE })
    }
    return NextResponse.json(r.data, { headers: NO_STORE })
  }

  // ── restart — graceful shutdown + respawn (admin/gm only) ──
  if (action === 'restart') {
    const roleErr = await requireRole('admin', 'gm')(request, auth.user)
    if (roleErr) return roleErr

    const svc = findService(String(body.serviceId ?? ''))
    if (!svc) return NextResponse.json({ error: 'Unknown service' }, { status: 400, headers: NO_STORE })
    if (svc.id === 'realtime-service' && process.env.ALLOW_BUS_RESTART !== '1') {
      return NextResponse.json(
        { error: 'The realtime bus cannot be restarted from the dashboard (it would drop every live client)' },
        { status: 409, headers: NO_STORE },
      )
    }

    // cooldown — one restart per service per 30s
    const last = restartAt.get(svc.id) ?? 0
    if (Date.now() - last < RESTART_COOLDOWN_MS) {
      const wait = Math.ceil((RESTART_COOLDOWN_MS - (Date.now() - last)) / 1000)
      return NextResponse.json({ error: `Restart cooling down — try again in ${wait}s` }, { status: 429, headers: NO_STORE })
    }
    restartAt.set(svc.id, Date.now())

    // 1. graceful shutdown (service flushes its snapshot)
    await serviceFetch(svc, '/shutdown', { method: 'POST' })
    // 2. wait for the port to drain
    await new Promise((r) => setTimeout(r, 1500))
    // 3. respawn detached (same pattern as the instrumentation autostart —
    //    the child lives in the surviving dev-server process tree)
    try {
      const { spawn } = await import('child_process')
      const path = await import('path')
      const fs = await import('fs')
      const svcDir = path.join(process.cwd(), 'mini-services', svc.dir)
      if (!fs.existsSync(path.join(svcDir, 'index.ts'))) {
        return NextResponse.json({ error: 'Service directory not found' }, { status: 500, headers: NO_STORE })
      }
      const logFd = fs.openSync(`/tmp/${svc.id}.log`, 'a')
      const child = spawn('bun', ['run', 'dev'], {
        cwd: svcDir,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env },
      })
      child.unref()

      // 4. probe until it answers (max ~6s)
      let status: ServiceStatus | null = null
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 800))
        status = await probeService(svc)
        if (status.status === 'healthy') break
      }
      const healthy = status?.status === 'healthy'
      return NextResponse.json(
        {
          ok: healthy,
          message: healthy
            ? `${svc.name} restarted (new pid ${status?.metrics?.pid ?? 'unknown'})`
            : `${svc.name} respawn issued (pid ${child.pid}) — still warming up; refresh in a moment`,
          service: status,
        },
        { headers: NO_STORE },
      )
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return NextResponse.json({ error: 'Restart failed', detail: msg.slice(0, 200) }, { status: 500, headers: NO_STORE })
    }
  }

  // ── create_report_job — enqueue on the report-service ──
  if (action === 'create_report_job') {
    const svc = findService('report-service')
    if (!svc) return NextResponse.json({ error: 'Report service not configured' }, { status: 500, headers: NO_STORE })
    const propertyId = String(body.propertyId ?? '')
    if (!propertyId) return NextResponse.json({ error: 'propertyId is required' }, { status: 400, headers: NO_STORE })
    const type = String(body.type ?? '')
    const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>
    const requestedBy = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    const r = await serviceFetch<{ job?: unknown; error?: string }>(svc, '/jobs', {
      method: 'POST',
      body: JSON.stringify({ type, propertyId, params, requestedBy }),
    })
    if (!r.ok) {
      return NextResponse.json(
        { error: r.data?.error ?? 'Report service rejected the job' },
        { status: r.status === 429 ? 429 : 502, headers: NO_STORE },
      )
    }
    return NextResponse.json({ ok: true, job: r.data?.job }, { headers: NO_STORE })
  }

  // ── cancel_report_job ──
  if (action === 'cancel_report_job') {
    const svc = findService('report-service')
    if (!svc) return NextResponse.json({ error: 'Report service not configured' }, { status: 500, headers: NO_STORE })
    const jobId = String(body.jobId ?? '')
    if (!jobId) return NextResponse.json({ error: 'jobId is required' }, { status: 400, headers: NO_STORE })
    const r = await serviceFetch<{ job?: unknown; error?: string }>(svc, `/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    })
    if (!r.ok) {
      return NextResponse.json({ error: r.data?.error ?? 'Cancel failed' }, { status: r.status === 404 ? 404 : 502, headers: NO_STORE })
    }
    return NextResponse.json({ ok: true, job: r.data?.job }, { headers: NO_STORE })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400, headers: NO_STORE })
}
