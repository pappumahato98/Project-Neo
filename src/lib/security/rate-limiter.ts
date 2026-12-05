/**
 * Distributed Sliding Window Rate Limiter
 *
 * Optimizations:
 * - In-memory mode: FULLY SYNCHRONOUS (zero async overhead)
 * - Authenticated users: rate limit check is O(1) array scan (~1μs)
 * - Redis mode: ZSET-based sliding window (atomic, distributed)
 *
 * Performance:
 * - In-memory: ~1μs per check (no Promise, no microtask)
 * - Redis: ~2-5ms per check (network round-trip)
 */

import { getStore, rateLimitKey } from '@/lib/redis'
import { getStoreSync } from '@/lib/redis'

export interface RateLimitConfig {
  maxRequests: number
  windowMs: number
}

export interface RateLimitResult {
  success: boolean
  remaining: number
  resetAt: number
  retryAfterMs?: number
}

// ─── In-Memory Fallback (SYNCHRONOUS) ─────────────────────────

interface SlidingWindow {
  timestamps: number[]
}

const memoryStore = new Map<string, SlidingWindow>()

// Cleanup every 60s — remove entries with all-expired timestamps
const _cleanupInterval = setInterval(() => {
  const now = Date.now()
  for (const [key, window] of memoryStore) {
    while (window.timestamps.length > 0 && window.timestamps[0] <= now - 300_000) {
      window.timestamps.shift()
    }
    if (window.timestamps.length === 0) memoryStore.delete(key)
  }
}, 60_000)

// Prevent the interval from keeping the process alive during tests
if (typeof process !== 'undefined' && process.env.NODE_ENV === 'test') {
  clearInterval(_cleanupInterval)
}

// ─── Main rate limit function ──────────────────────────────────

/**
 * Check rate limit for a given key.
 * - In-memory mode: SYNCHRONOUS (no async overhead at all)
 * - Redis mode: uses ZSET-based sliding window (atomic, distributed)
 */
export function rateLimit(
  key: string,
  config: RateLimitConfig,
): RateLimitResult | Promise<RateLimitResult> {
  // Synchronous fast path: in-memory mode
  const syncStore = getStoreSync()
  if (syncStore || !process.env.REDIS_URL) {
    return rateLimitMemory(key, config)
  }
  // Redis path — need async
  return rateLimitAsync(key, config)
}

// ─── Redis Implementation (Sorted Set Sliding Window) ─────────

/**
 * ONE atomic EVAL roundtrip via store.rateWindow (see lib/redis.ts) —
 * ZADD + ZREMRANGEBYSCORE + window count + (ZREM | EXPIRE) execute
 * server-side in a single Lua script.
 *
 * Previously this was 4 sequential awaited Redis commands per check;
 * at 2 checks per login (IP + email) and 1 check per EVERY
 * authenticated request, cross-region Redis RTT dominated the app's
 * latency budget (measured production login: ~2-3s, of which ~1.6s
 * was rate-limit roundtrips alone).
 */
async function rateLimitAsync(
  key: string,
  config: RateLimitConfig,
): Promise<RateLimitResult> {
  const store = await getStore()
  const now = Date.now()
  const redisKey = rateLimitKey(key)
  const requestId = `${now}-${Math.random().toString(36).slice(2, 10)}`
  const windowSeconds = Math.ceil(config.windowMs / 1000) + 1

  try {
    const { count, oldest } = await store.rateWindow(
      redisKey, requestId, now, config.windowMs, windowSeconds, config.maxRequests,
    )

    if (count > config.maxRequests) {
      const oldestScore = oldest ? parseInt(oldest.split('-')[0], 10) : now
      return {
        success: false,
        remaining: 0,
        resetAt: oldestScore + config.windowMs,
        retryAfterMs: oldestScore + config.windowMs - now,
      }
    }

    return {
      success: true,
      remaining: Math.max(0, config.maxRequests - count),
      resetAt: now + config.windowMs,
    }
  } catch (err) {
    console.warn('[rate-limiter] Redis error, falling back to in-memory:', err)
    return rateLimitMemory(key, config)
  }
}

// ─── In-Memory Implementation (SYNCHRONOUS) ────────────────────

function rateLimitMemory(
  key: string,
  config: RateLimitConfig,
): RateLimitResult {
  const now = Date.now()
  const windowStart = now - config.windowMs

  let entry = memoryStore.get(key)
  if (!entry) {
    entry = { timestamps: [] }
    memoryStore.set(key, entry)
  }

  // Prune expired timestamps (in-place sliding window)
  while (entry.timestamps.length > 0 && entry.timestamps[0] <= windowStart) {
    entry.timestamps.shift()
  }

  if (entry.timestamps.length >= config.maxRequests) {
    const oldest = entry.timestamps[0]
    return {
      success: false,
      remaining: 0,
      resetAt: oldest + config.windowMs,
      retryAfterMs: oldest + config.windowMs - now,
    }
  }

  entry.timestamps.push(now)
  return {
    success: true,
    remaining: config.maxRequests - entry.timestamps.length,
    resetAt: now + config.windowMs,
  }
}

// ─── Route group presets ─────────────────────────────────────

export const RATE_LIMITS: Record<string, RateLimitConfig> = {
  // Public auth endpoints — very strict
  'auth:login':           { maxRequests: 10, windowMs: 5 * 60_000 },
  'auth:login:email':     { maxRequests: 8,  windowMs: 5 * 60_000 },
  'auth:signup':          { maxRequests: 3,  windowMs: 60_000 },
  'auth:forgot-password': { maxRequests: 3,  windowMs: 15 * 60_000 },
  'auth:reset-password':  { maxRequests: 3,  windowMs: 15 * 60_000 },
  'auth:refresh':         { maxRequests: 10, windowMs: 60_000 },

  // SECURITY FIX (C-3): previously 'auth:2fa' was referenced by verify-2fa
  // but MISSING from this table — checkRateLimit() silently returned null,
  // making the 2FA brute-force limit a no-op. 6-digit TOTP has 10^6 space;
  // 5 attempts / 5 min per IP plus a per-account window makes online
  // brute force infeasible (~2×10⁻⁵ success probability per window).
  'auth:2fa':             { maxRequests: 5,  windowMs: 5 * 60_000 },
  'auth:2fa:user':        { maxRequests: 5,  windowMs: 15 * 60_000 },

  // Authenticated endpoints — per-user (generous — cache headers handle real throttling)
  'api:read':             { maxRequests: 300, windowMs: 60_000 },
  'api:write':            { maxRequests: 60,  windowMs: 60_000 },
  'auth:password':        { maxRequests: 3,   windowMs: 15 * 60_000 },

  // System endpoints
  'system:db-setup':      { maxRequests: 2,   windowMs: 60_000 },

  // AI endpoints — LLM completions are expensive; tighter than api:write.
  // Applied per-user on top of the standard api:write limit.
  'ai:chat':              { maxRequests: 12,  windowMs: 60_000 },
}
