/**
 * 09. Idempotency Key
 * A retry cannot charge twice.
 */

import { NextResponse } from 'next/server'
import { getStoreSync, getStore } from '@/lib/redis'

interface CachedResponse {
  status: number
  body: unknown
  headers?: Record<string, string>
  createdAt: number
}

// Memory fallback store for idempotency keys (TTL: 10 minutes)
const _idempotencyMemoryStore = new Map<string, CachedResponse>()

// Cleanup expired idempotency entries every 60s
setInterval(() => {
  const now = Date.now()
  const ttlMs = 10 * 60 * 1000
  for (const [key, value] of _idempotencyMemoryStore) {
    if (now - value.createdAt > ttlMs) {
      _idempotencyMemoryStore.delete(key)
    }
  }
}, 60_000)

/**
 * Check if a request has an Idempotency-Key header and if it was previously processed.
 */
export async function checkIdempotencyKey(
  req: Request
): Promise<{
  idempotencyKey: string | null
  cachedResponse: NextResponse | null
}> {
  const idempotencyKey = req.headers.get('idempotency-key') || req.headers.get('x-idempotency-key')
  if (!idempotencyKey) {
    return { idempotencyKey: null, cachedResponse: null }
  }

  const storeKey = `idempotency:${idempotencyKey}`

  // Check memory store
  const cachedMem = _idempotencyMemoryStore.get(storeKey)
  if (cachedMem) {
    const res = NextResponse.json(cachedMem.body, { status: cachedMem.status })
    res.headers.set('X-Cache-Lookup', 'IDEMPOTENCY_HIT')
    return { idempotencyKey, cachedResponse: res }
  }

  // Check Redis if available
  try {
    const store = await getStore()
    if (store.isDistributed) {
      const redisVal = await store.get(storeKey)
      if (redisVal) {
        const parsed: CachedResponse = JSON.parse(redisVal)
        const res = NextResponse.json(parsed.body, { status: parsed.status })
        res.headers.set('X-Cache-Lookup', 'IDEMPOTENCY_HIT')
        return { idempotencyKey, cachedResponse: res }
      }
    }
  } catch { /* ignore store errors */ }

  return { idempotencyKey, cachedResponse: null }
}

/**
 * Cache successful response for an Idempotency-Key.
 */
export async function saveIdempotencyResponse(
  idempotencyKey: string,
  status: number,
  body: unknown,
  ttlSeconds: number = 600
): Promise<void> {
  if (!idempotencyKey) return

  const cachedData: CachedResponse = {
    status,
    body,
    createdAt: Date.now(),
  }

  const storeKey = `idempotency:${idempotencyKey}`
  _idempotencyMemoryStore.set(storeKey, cachedData)

  try {
    const store = await getStore()
    if (store.isDistributed) {
      await store.set(storeKey, JSON.stringify(cachedData), ttlSeconds)
    }
  } catch { /* ignore store errors */ }
}

/**
 * Idempotency stats for security dashboard.
 */
export function getIdempotencyStats() {
  return {
    activeKeysTracked: _idempotencyMemoryStore.size,
    ttlSeconds: 600,
  }
}
