/**
 * Server-only module to force .env values over system env vars.
 * 
 * This handles the case where system DATABASE_URL=file:/... (SQLite)
 * overrides the .env PostgreSQL URL. It reads .env and overrides
 * process.env with the .env values.
 * 
 * This module MUST only be imported via dynamic import in server-side code,
 * never directly (to avoid Edge Runtime and webpack bundling issues).
 */

// Guard: only run in Node.js server runtime
if (typeof process === 'undefined' || process.env.NEXT_RUNTIME === 'edge') {
  // Not in Node.js server runtime — skip
} else {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path')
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
          if (clean && process.env[key] !== clean) {
            process.env[key] = clean
            overrideCount++
          }
        }
      }
      if (overrideCount > 0) {
        console.log(`[force-env-server] ✅ Overrode ${overrideCount} env vars from .env`)
      }
    }
  } catch {
    // Failed to read .env — non-fatal
  }
}

// Side-effect-only module (imported dynamically for its effect, never for
// its values) — an explicit export marker makes it a valid ES module for
// TypeScript without changing any behavior.
export {}
