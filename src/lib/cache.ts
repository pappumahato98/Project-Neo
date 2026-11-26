import { db } from '@/lib/db'

/**
 * Property-scoped cache key prefix.
 * ALL cache keys MUST include propertyId to prevent data leakage
 * between properties in a multi-tenant system.
 *
 * Usage:
 *   const key = propertyCacheKey('rooms:list', propertyId)
 *   // Result: 'prop:{propertyId}:rooms:list'
 */
export function propertyCacheKey(key: string, propertyId: string): string {
  return `prop:${propertyId}:${key}`
}

/**
 * Server-side in-memory cache with TTL + request deduplication.
 *
 * On Vercel each Serverless Function instance has its own memory space,
 * but within a single cold-start / warm invocation the cache survives
 * across concurrent requests — eliminating redundant DB round-trips
 * when the orchestrator + individual endpoints are hit simultaneously.
 *
 * For cross-instance dedup, rely on the 5-minute TTL being short enough
 * that stale data is never a problem.
 */

interface CacheEntry<T> {
  value: T
  expiresAt: number // epoch ms
}

const store = new Map<string, CacheEntry<unknown>>()

/** Default TTL: 5 minutes */
const DEFAULT_TTL_MS = 5 * 60 * 1000

// ─── In-flight request deduplication ────────────────────────────────────
// When multiple concurrent requests hit the same uncached key, only ONE
// DB call fires — all waiters share the same Promise. This eliminates
// thundering-herd on cache expiry (e.g. dashboard polling).
const inflight = new Map<string, Promise<unknown>>()

/**
 * Get a cached value, or compute + store it.
 * Returns `null` when the cache is empty / expired and `fn` is not provided.
 */
export function getCached<T>(key: string, ttlMs: number = DEFAULT_TTL_MS): T | null {
  const entry = store.get(key)
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value as T
  }
  if (entry) store.delete(key) // expired — clean up
  return null
}

/**
 * Compute and cache a value. If the key already has a fresh entry,
 * the existing value is returned without calling `fn`.
 *
 * Includes in-flight deduplication: if `fn` is already running for
 * this key (from a concurrent request), we piggyback on that Promise
 * instead of firing a duplicate DB call.
 */
export async function getOrSet<T>(
  key: string,
  fn: () => Promise<T>,
  ttlMs: number = DEFAULT_TTL_MS,
): Promise<T> {
  // 1. Check cache
  const cached = getCached<T>(key, ttlMs)
  if (cached !== null) return cached

  // 2. Check inflight — if another call is already computing, piggyback
  const pending = inflight.get(key) as Promise<T> | undefined
  if (pending) return pending

  // 3. Fire the computation
  const promise = fn().then((value) => {
    store.set(key, { value, expiresAt: Date.now() + ttlMs })
    inflight.delete(key) // done — allow future calls to run
    return value
  }).catch((err) => {
    inflight.delete(key) // failed — allow retry
    throw err
  })

  inflight.set(key, promise)
  return promise
}

/**
 * Manually invalidate a cache key or prefix (useful after mutations).
 * If a key ends with ':', it's treated as a prefix and all matching keys are deleted.
 */
export function invalidateCache(key: string | string[]): void {
  const keys = Array.isArray(key) ? key : [key]
  for (const k of keys) {
    // Prefix-based invalidation: delete all keys starting with the prefix
    const prefix = k.endsWith(':') ? k : k + ':'
    for (const sk of store.keys()) {
      if (sk === k || sk.startsWith(prefix)) store.delete(sk)
    }
  }
}

/**
 * Invalidate ALL dashboard cache entries.
 */
export function invalidateDashboardCache(): void {
  const prefix = 'dashboard:'
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) store.delete(k)
  }
}

/**
 * Invalidate ALL cache entries (nuclear option — use sparingly).
 */
export function invalidateAllCache(): void {
  store.clear()
  inflight.clear()
}

/**
 * Convenience: invalidate caches related to a specific module after a mutation.
 * Call this after every successful POST / PATCH / DELETE.
 *
 * Usage:
 *   afterMutation('rooms')          // invalidates room-related + dashboard caches
 *   afterMutation('reservations')    // invalidates reservation-related + dashboard caches
 *   afterMutation()                   // invalidates everything (dashboard + all module data)
 */
export function afterMutation(module?: string): void {
  // Always invalidate dashboard (it aggregates everything)
  invalidateDashboardCache()

  if (!module) {
    invalidateAllCache()
    return
  }

  // Module-specific cache keys
  //
  // The Operations dashboard (night audit / day close / cashier / handover)
  // aggregates data from rooms, reservations, folios, housekeeping AND POS.
  // Any mutation in those scopes must ALSO drop the 'operations' cache keys,
  // otherwise the Operations module serves stale data for up to 2 minutes
  // (its server cache TTL) after every front-desk / POS action.
  const moduleKeys: Record<string, string[]> = {
    rooms: ['rooms', 'room-status', 'room-types', 'operations'],
    reservations: ['reservations', 'arrivals', 'departures', 'in-house', 'operations'],
    guests: ['guests', 'guest-directory'],
    folio: ['folio', 'folio-transactions', 'guest-ledger', 'room-rate-posting', 'operations'],
    'check-in': ['rooms', 'reservations', 'in-house', 'arrivals', 'operations'],
    employees: ['employees'],
    'work-orders': ['work-orders', 'maintenance'],
    housekeeping: ['housekeeping', 'hk-tasks', 'hk-workflow', 'operations'],
    inventory: ['inventory', 'stock', 'purchase-orders', 'requisitions'],
    settings: ['settings', 'system-settings'],
    accounting: ['accounting', 'journal', 'ledger', 'financial-reports', 'profit-centers', 'budget', 'invoices', 'trial-balance', 'cash-flow'],
    events: ['events', 'banquet-orders'],
    // Revenue changes fan out to every module that consumes pricing /
    // rate-plan / demand data: Front Desk (reservation rates + dashboard),
    // Operations (night audit / day close revenue views) and POS (outlet
    // pricing context). Without this, those modules serve stale caches for
    // up to 5 minutes after a rate plan / daily rate change.
    revenue: ['revenue', 'rate-plans', 'demand-calendar', 'operations', 'front-desk', 'reservations', 'pos'],
    channels: ['channels', 'channel-bookings'],
    hr: ['hr', 'employees', 'attendance', 'payroll', 'overtime', 'schedules', 'leave', 'training', 'performance', 'shift-exchange', 'recruitment', 'grievances', 'disciplinary', 'employee-documents', 'departments', 'salary-structures', 'budget', 'invoices', 'trial-balance', 'cash-flow'],
    // POS mutations change open tables / settled revenue / outlet payments —
    // all shown on the Operations dashboard.
    pos: ['pos', 'operations'],
    operations: ['operations', 'night-audit', 'shift-handover', 'cashier'],
    // fixed-assets mutations (create/update/dispose/depreciate/condition
    // change) all invalidate the register list — the GET caches under
    // 'fixed-assets:list:*' which 'maintenance' alone never matched, serving
    // stale register data for up to 2 minutes after every change.
    maintenance: ['maintenance', 'work-orders', 'assets', 'fixed-assets', 'asset-disposals', 'depreciation'],
  }

  const keys = moduleKeys[module]
  if (keys) {
    // Match both bare keys ('pos:...') and property-scoped keys
    // ('prop:{propertyId}:pos:...') produced by propertyCacheKey().
    // A bare startsWith check would silently miss every property-scoped
    // key, leaving stale cached data after mutations for up to 5 minutes.
    const matches = (k: string, prefix: string) =>
      k === prefix || k.startsWith(prefix + ':') || k.includes(':' + prefix + ':')
    for (const k of store.keys()) {
      if (keys.some(prefix => matches(k, prefix))) {
        store.delete(k)
      }
    }
    // Also clear any inflight promises for invalidated keys
    for (const k of inflight.keys()) {
      if (keys.some(prefix => matches(k, prefix))) {
        inflight.delete(k)
      }
    }
  }
}

/**
 * Debug helper — returns cache size (used in dev only).
 */
export function getCacheStats(): { size: number; keys: string[]; inflight: number } {
  return { size: store.size, keys: [...store.keys()], inflight: inflight.size }
}

/**
 * Pre-warm a cache key in the background (fire-and-forget).
 * Useful for warming critical paths on server init.
 */
export function prewarm(key: string, fn: () => Promise<unknown>, ttlMs?: number): void {
  // Only fire if not already cached or inflight
  if (getCached(key) !== null) return
  if (inflight.has(key)) return
  getOrSet(key, fn, ttlMs).catch(() => { /* swallow prewarm errors */ })
}

/**
 * Returns a cached settings map (key → parsed value).
 * TTL: 5 minutes — settings change rarely.
 */
/**
 * Returns a cached settings map (key → parsed value).
 * TTL: 5 minutes — settings change rarely.
 *
 * IMPORTANT: Settings are property-scoped. Each property has its own settings.
 */
export async function getSettingsMap(propertyId?: string): Promise<Record<string, unknown>> {
  const cacheKey = propertyId ? propertyCacheKey('system-settings:map', propertyId) : 'system-settings:map'
  return getOrSet(cacheKey, async () => {
    const where = propertyId ? { propertyId } : {}
    const rows = await db.systemSetting.findMany({ where })
    const map: Record<string, unknown> = {}
    for (const s of rows) {
      if (s.type === 'number') map[s.key] = parseFloat(s.value)
      else if (s.type === 'boolean') map[s.key] = s.value === 'true'
      else if (s.type === 'json') { try { map[s.key] = JSON.parse(s.value) } catch { map[s.key] = s.value } }
      else map[s.key] = s.value
    }
    return map
  }, 5 * 60 * 1000)
}
