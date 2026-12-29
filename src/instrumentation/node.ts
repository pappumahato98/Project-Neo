/**
 * Next.js Instrumentation (Node runtime only) — runs once when the
 * server starts. Automatically excluded from the Edge bundle by
 * placing this in instrumentation/node.ts.
 *
 * Dev-only: auto-starts the platform's mini-services (microservices)
 * if they are not already running:
 *   · realtime-service      :3004 — socket.io event bus
 *   · notification-service  :3005 — domain notification hub
 *   · report-service        :3006 — async report/job engine
 * The Caddy gateway routes service traffic via XTransformPort.
 *
 * Skipped in production (NODE_ENV=production): single-service hosts
 * (e.g. Render) do not run the mini-services; the app falls back to
 * polling / degrades gracefully there.
 */

export async function register() {
  if (process.env.NODE_ENV === 'production') return

  const SERVICES: { id: string; dir: string; port: number }[] = [
    { id: 'realtime-service', dir: 'realtime-service', port: 3004 },
    { id: 'notification-service', dir: 'notification-service', port: 3005 },
    { id: 'report-service', dir: 'report-service', port: 3006 },
  ]

  for (const svc of SERVICES) {
    // Already running? (e.g. dev server restart while service survives)
    try {
      const res = await fetch(`http://localhost:${svc.port}/health`, {
        signal: AbortSignal.timeout(1500),
      })
      if (res.ok) {
        console.log(`[instrumentation] ${svc.id} already running on :${svc.port}`)
        continue
      }
    } catch {
      // Not running — start it below.
    }

    try {
      const { spawn } = await import('child_process')
      const path = await import('path')
      const fs = await import('fs')

      const svcDir = path.join(process.cwd(), 'mini-services', svc.dir)
      if (!fs.existsSync(path.join(svcDir, 'index.ts'))) {
        console.warn(`[instrumentation] ${svc.id} not found, skipping autostart`)
        continue
      }

      // Detached + unref: the service runs independently of the server
      // process lifecycle; logs append to /tmp/<svc>.log.
      const logFd = fs.openSync(`/tmp/${svc.id}.log`, 'a')
      const child = spawn('bun', ['run', 'dev'], {
        cwd: svcDir,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env },
      })
      child.unref()
      console.log(`[instrumentation] ${svc.id} spawned on :${svc.port} (pid ${child.pid})`)
    } catch (err) {
      console.warn(`[instrumentation] failed to autostart ${svc.id}:`, err)
    }
  }
}
