#!/usr/bin/env node
/**
 * dev-wrapper.js — Wrapper script that:
 *   1. Forces .env values (overrides system DATABASE_URL=file:...)
 *   2. Spawns Next.js dev server with correct environment
 *   3. Auto-restarts if the server dies (e.g., OOM kill)
 *
 * The restart is rate-limited to prevent rapid crash loops.
 * After 3 rapid crashes (within 30s each), it stops retrying.
 */

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

// ── Force-load .env values ──────────────────────────────────────────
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
          console.log(`[dev-wrapper] Overriding system env ${key}: "${oldValue.substring(0, 40)}..." → "${clean.substring(0, 40)}..."`)
        }
        process.env[key] = clean
        overrideCount++
      }
    }
  }
  if (overrideCount > 0) {
    console.log(`[dev-wrapper] ✅ Loaded ${overrideCount} env vars from .env (overrides take precedence)`)
  }
}

// ── Spawn Next.js dev server with corrected environment ─────────────
const args = process.argv.slice(2)
if (args.length === 0) {
  args.push('dev', '-p', '3000', '-H', '0.0.0.0')
}

// Set memory limit for Node.js
const env = { ...process.env }
if (!env.NODE_OPTIONS) {
  env.NODE_OPTIONS = '--max-old-space-size=1536'
} else if (!env.NODE_OPTIONS.includes('max-old-space-size')) {
  env.NODE_OPTIONS = `${env.NODE_OPTIONS} --max-old-space-size=1536`
}

// Auto-restart logic
const MAX_RAPID_RESTARTS = 3
const RAPID_THRESHOLD_MS = 30000
let rapidRestarts = 0
let lastStartTime = 0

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
  } else {
    // Reset counter if server ran for a reasonable time
    rapidRestarts = 0
  }

  lastStartTime = now

  const child = spawn('node', ['node_modules/.bin/next', ...args], {
    cwd: process.cwd(),
    env,
    stdio: 'inherit',
  })

  child.on('exit', (code, signal) => {
    if (signal === 'SIGTERM' || signal === 'SIGINT') {
      // Normal shutdown
      process.exit(code ?? 0)
    }
    // Unexpected exit — auto-restart after a brief delay
    console.warn(`[dev-wrapper] Server exited (code=${code}, signal=${signal}). Restarting in 3s...`)
    setTimeout(startServer, 3000)
  })

  child.on('error', (err) => {
    console.error('[dev-wrapper] Failed to start Next.js:', err.message)
    setTimeout(startServer, 3000)
  })

  // Forward signals
  process.on('SIGTERM', () => child.kill('SIGTERM'))
  process.on('SIGINT', () => child.kill('SIGINT'))
}

startServer()
