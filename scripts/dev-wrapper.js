#!/usr/bin/env node
/**
 * dev-wrapper.js — Memory-safe dev server wrapper that:
 *   1. Forces .env values (overrides system DATABASE_URL=file:...)
 *   2. Spawns Next.js dev server with correct environment
 *   3. Auto-restarts if the server dies (e.g., OOM kill)
 *   4. Uses webpack mode by default (lower memory than Turbopack for large projects)
 *
 * The restart is rate-limited to prevent rapid crash loops.
 * After 5 rapid crashes (within 30s each), it stops retrying.
 */

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

// ── L2 redaction: never echo credentials into logs ──────────────────────
// The dev console feeds dev.log — an agent-readable surface (Five-Layer
// Defense L2, docs/FIVE_LAYER_DEFENSE.md §4). URL-shaped values print with
// their userinfo password masked, so a misconfigured remote DATABASE_URL
// can never write its credential prefix into the log surface.
const redactUrl = (v) =>
  String(v).replace(/(\/\/[^:/@\s]+:)[^@/\s]+@/g, '$1***@')

// ── Force-load .env values (overrides system env) ──────────────────────
// This is the critical fix: system DATABASE_URL=file:/... (SQLite) takes
// precedence over .env in Next.js/dotenv. We force .env values to win.
const envPath = path.join(process.cwd(), '.env')
if (fs.existsSync(envPath)) {
  const content = fs.readFileSync(envPath, 'utf8')
  let overrideCount = 0
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (match) {
      const [, key, value] = match
      const clean = value.replace(/^["']|["']$/g, '')
      if (clean) {
        const oldValue = process.env[key]
        if (oldValue !== undefined && oldValue !== clean) {
          console.log(`[dev-wrapper] Overriding system env ${key}: "${redactUrl(oldValue).substring(0, 40)}..." → "${redactUrl(clean).substring(0, 40)}..."`)
        }
        process.env[key] = clean
        overrideCount++
      }
    }
  }
  if (overrideCount > 0) {
    console.log(`[dev-wrapper] ✅ Loaded ${overrideCount} env vars from .env (overrides take precedence)`)
  }
} else {
  console.warn('[dev-wrapper] ⚠️ No .env file found')
}

// ── Build Next.js arguments ────────────────────────────────────────────
const args = process.argv.slice(2)
if (args.length === 0) {
  args.push('dev', '-p', '3000', '-H', '0.0.0.0', '--webpack')
}

// ── Set environment for child process ──────────────────────────────────
const env = { ...process.env }

// Set memory limit for Node.js (1536MB — the route tree outgrew 768MB and
// Turbopack's on-demand compiles were getting OOM-killed mid-flight, which
// sent the wrapper into EADDRINUSE crash-loops).
// Lower limit = more frequent GC = lower peak memory usage
// Trade-off: slower compilation, but server stays alive
if (!env.NODE_OPTIONS) {
  env.NODE_OPTIONS = '--max-old-space-size=1536'
} else if (!env.NODE_OPTIONS.includes('max-old-space-size')) {
  env.NODE_OPTIONS = `${env.NODE_OPTIONS} --max-old-space-size=1536`
}

// ── Auto-restart logic ─────────────────────────────────────────────────
const MAX_RAPID_RESTARTS = 5
const RAPID_THRESHOLD_MS = 30000
let rapidRestarts = 0
let lastStartTime = 0
let childProcess = null

function startServer() {
  const now = Date.now()
  const timeSinceLastStart = now - lastStartTime

  // Check for rapid restart loop
  if (lastStartTime > 0 && timeSinceLastStart < RAPID_THRESHOLD_MS) {
    rapidRestarts++
    if (rapidRestarts >= MAX_RAPID_RESTARTS) {
      console.error(`[dev-wrapper] ❌ Server crashed ${MAX_RAPID_RESTARTS} times rapidly. Stopping.`)
      process.exit(1)
    }
    console.warn(`[dev-wrapper] ⚠️ Server crashed quickly (${timeSinceLastStart / 1000}s). Restart attempt ${rapidRestarts}/${MAX_RAPID_RESTARTS}...`)
  } else if (timeSinceLastStart > RAPID_THRESHOLD_MS) {
    // Reset counter if server ran for a reasonable time
    rapidRestarts = 0
  }

  lastStartTime = now

  // Resolve the Next.js binary
  const nextBin = path.join(process.cwd(), 'node_modules', '.bin', 'next')

  console.log(`[dev-wrapper] Starting Next.js: node ${nextBin} ${args.join(' ')}`)
  console.log(`[dev-wrapper] DATABASE_URL=${redactUrl(env.DATABASE_URL || '').substring(0, 50)}...`)
  console.log(`[dev-wrapper] NODE_OPTIONS=${env.NODE_OPTIONS}`)

  childProcess = spawn('node', [nextBin, ...args], {
    cwd: process.cwd(),
    env,
    stdio: 'inherit',
  })

  childProcess.on('exit', (code, signal) => {
    if (signal === 'SIGTERM' || signal === 'SIGINT') {
      // Normal shutdown
      process.exit(code ?? 0)
    }
    // Unexpected exit — auto-restart after a brief delay
    const reason = signal ? `signal=${signal}` : `code=${code}`
    console.warn(`[dev-wrapper] Server exited (${reason}). Restarting in 3s...`)
    childProcess = null
    setTimeout(startServer, 3000)
  })

  childProcess.on('error', (err) => {
    console.error('[dev-wrapper] Failed to start Next.js:', err.message)
    childProcess = null
    setTimeout(startServer, 3000)
  })
}

// ── Forward signals to child ───────────────────────────────────────────
process.on('SIGTERM', () => {
  if (childProcess) childProcess.kill('SIGTERM')
  else process.exit(0)
})
process.on('SIGINT', () => {
  if (childProcess) childProcess.kill('SIGINT')
  else process.exit(0)
})

// ── Start ──────────────────────────────────────────────────────────────
startServer()
