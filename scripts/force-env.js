#!/usr/bin/env node
/**
 * force-env.js — Node.js -r (require) preload script.
 *
 * This script is loaded BEFORE any application code via:
 *   NODE_OPTIONS="-r scripts/force-env.js"
 *
 * It reads the .env file and overrides process.env with its values,
 * ensuring the Supabase PostgreSQL URL always wins over the system
 * DATABASE_URL (which may point to a stale SQLite file).
 *
 * This is the MOST RELIABLE way to override system env vars because:
 *   1. It runs before any module loads (including Next.js, Prisma, etc.)
 *   2. It runs before instrumentation.ts or db.ts
 *   3. System env vars like DATABASE_URL=file:... are overridden
 *      before Prisma ever sees them
 */

const fs = require('fs')
const path = require('path')

// L2 redaction: the console is an agent-readable surface — URL-shaped
// values print with their userinfo password masked (docs/FIVE_LAYER_DEFENSE.md §4).
const redactUrl = (v) =>
  String(v).replace(/(\/\/[^:/@\s]+:)[^@/\s]+@/g, '$1***@')

try {
  const envPath = path.join(process.cwd(), '.env')
  if (!fs.existsSync(envPath)) return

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
          // Log when we override a system env var (critical for debugging)
          console.log(`[force-env] Overriding system env ${key}: "${redactUrl(oldValue).substring(0, 30)}..." → "${redactUrl(clean).substring(0, 30)}..."`)
        }
        process.env[key] = clean
        overrideCount++
      }
    }
  }

  if (overrideCount > 0) {
    console.log(`[force-env] ✅ Loaded ${overrideCount} env vars from .env (overrides take precedence)`)
  }
} catch (err) {
  console.warn('[force-env] ⚠️ Failed to load .env:', err.message)
}
