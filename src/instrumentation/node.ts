/**
 * Next.js Instrumentation (Node runtime only) — runs once when the
 * server starts. Automatically excluded from the Edge bundle by
 * placing this in instrumentation/node.ts.
 *
 * Dev-only: auto-starts the socket.io realtime mini-service
 * (mini-services/realtime-service, port 3004) if it is not already
 * running. The mini-service powers cross-client realtime POS updates
 * (see src/lib/realtime-broadcast.ts + src/hooks/use-pos-realtime.ts).
 * The Caddy gateway routes /socket.io/* to port 3004.
 *
 * Skipped in production (NODE_ENV=production): single-service hosts
 * (e.g. Render) do not run the mini-service; the app falls back to
 * polling there.
 */

export async function register() {
  if (process.env.NODE_ENV === 'production') return

  // Already running? (e.g. dev server restart while service survives)
  try {
    const res = await fetch('http://localhost:3004/health', {
      signal: AbortSignal.timeout(1500),
    })
    if (res.ok) {
      console.log('[instrumentation] realtime-service already running on :3004')
      return
    }
  } catch {
    // Not running — start it below.
  }

  try {
    const { spawn } = await import('child_process')
    const path = await import('path')
    const fs = await import('fs')

    const svcDir = path.join(process.cwd(), 'mini-services', 'realtime-service')
    if (!fs.existsSync(path.join(svcDir, 'index.ts'))) {
      console.warn('[instrumentation] realtime-service not found, skipping autostart')
      return
    }

    // Detached + unref: the service runs independently of the server
    // process lifecycle; logs append to /tmp/rt-svc.log.
    const logFd = fs.openSync('/tmp/rt-svc.log', 'a')
    const child = spawn('bun', ['run', 'dev'], {
      cwd: svcDir,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env },
    })
    child.unref()
    console.log(`[instrumentation] realtime-service spawned on :3004 (pid ${child.pid})`)
  } catch (err) {
    console.warn('[instrumentation] failed to autostart realtime-service:', err)
  }
}
