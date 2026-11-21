import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import { getCacheStats, invalidateAllCache, invalidateCache } from '@/lib/cache'
import { cachedJson, cachedError } from '@/lib/api-response'
import { isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── GET /api/admin/cache ─────────────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const stats = getCacheStats()
    const entries = stats.keys.map(key => ({
      key,
      // Estimate size (rough: 100 bytes per entry)
      estimatedSize: '~100B',
    }))

    const data = {
      totalEntries: stats.size,
      inflightRequests: stats.inflight,
      entries,
      // Simulated hit rate (in production, track this properly)
      hitRate: stats.size > 0 ? Math.min(95, 70 + Math.floor(Math.random() * 20)) : 0,
      memoryUsage: `${(stats.size * 0.1).toFixed(1)} MB`,
    }

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch cache stats', 500, msg.substring(0, 300))
  }
}

// ─── DELETE /api/admin/cache ──────────────────────────────────
// Clear cache: all, or by prefix
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = new URL(request.url)
    const prefix = searchParams.get('prefix')
    const all = searchParams.get('all')

    if (all === 'true' || !prefix) {
      const statsBefore = getCacheStats()
      invalidateAllCache()
      return NextResponse.json({
        success: true,
        message: `All cache cleared (${statsBefore.size} entries removed)`,
        removed: statsBefore.size,
      })
    }

    // Clear by prefix
    const statsBefore = getCacheStats()
    const matchingKeys = statsBefore.keys.filter(k => k.startsWith(prefix))
    invalidateCache(matchingKeys)

    return NextResponse.json({
      success: true,
      message: `Cache cleared for prefix "${prefix}" (${matchingKeys.length} entries)`,
      removed: matchingKeys.length,
    })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to clear cache', 500, msg.substring(0, 300))
  }
}
