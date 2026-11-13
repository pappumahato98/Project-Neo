/**
 * CDN-Ready API Response Helper & Security Hygenic Responses
 */

import { NextResponse } from 'next/server'
import { hasDatabaseConfigured } from '@/lib/env'

type CacheTier = 'short' | 'medium' | 'long' | 'static'

const CACHE_TIERS: Record<CacheTier, { maxAge: number; swr: number; description: string }> = {
  short:  { maxAge: 15,  swr: 60,  description: '15s fresh, 60s stale-while-revalidate' },
  medium: { maxAge: 30,  swr: 120, description: '30s fresh, 120s stale-while-revalidate' },
  long:   { maxAge: 60,  swr: 300, description: '60s fresh, 5min stale-while-revalidate' },
  static: { maxAge: 300, swr: 600, description: '5min fresh, 10min stale-while-revalidate' },
}

function fastHash(str: string): string {
  let hash = 5381
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0x7fffffff
  }
  return hash.toString(36)
}

export interface CacheResponseOptions {
  tier?: CacheTier
  vary?: string[]
  noCache?: boolean
}

export function cachedJson(
  data: unknown,
  req: Request,
  options: CacheResponseOptions = {},
): NextResponse {
  const { tier = 'medium', vary = ['Authorization'], noCache = false } = options

  const jsonStr = JSON.stringify(data)
  const etag = `"${fastHash(jsonStr)}"`

  const ifNoneMatch = req.headers.get('if-none-match')
  if (ifNoneMatch && ifNoneMatch === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': noCache
          ? 'no-store, no-cache, must-revalidate'
          : `public, max-age=${CACHE_TIERS[tier].maxAge}, stale-while-revalidate=${CACHE_TIERS[tier].swr}`,
      },
    })
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ETag: etag,
    'X-Response-Time': `${Date.now()}`,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block',
  }

  if (!noCache) {
    const t = CACHE_TIERS[tier]
    headers['Cache-Control'] = `public, max-age=${t.maxAge}, stale-while-revalidate=${t.swr}`
    headers['CDN-Cache-Control'] = `public, max-age=${t.maxAge}, stale-while-revalidate=${t.swr}`
    headers['Vary'] = vary.join(', ')
  } else {
    headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
  }

  return new NextResponse(jsonStr, { headers })
}

export function cachedError(
  error: string,
  status: number,
  detail?: string,
): NextResponse {
  const isDev = process.env.NODE_ENV === 'development'
  return NextResponse.json(
    {
      error,
      code: status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 400 ? 'BAD_REQUEST' : status === 404 ? 'NOT_FOUND' : 'SERVER_ERROR',
      ...(detail && (isDev || status < 500) ? { detail: detail.substring(0, 500) } : {}),
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'CDN-Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'X-XSS-Protection': '1; mode=block',
      },
    },
  )
}

/**
 * 401 Unauthorized — built on cachedError for security-hygienic headers + code.
 */
export function apiUnauthorized(message: string = 'Unauthorized access'): NextResponse {
  return cachedError(message, 401)
}

/**
 * 403 Forbidden — built on cachedError for security-hygienic headers + code.
 */
export function apiForbidden(message: string = 'Access denied'): NextResponse {
  return cachedError(message, 403)
}

export function apiBadRequest(message: string = 'Bad request', detail?: string): NextResponse {
  return cachedError(message, 400, detail)
}

export function apiNotFound(message: string = 'Resource not found'): NextResponse {
  return cachedError(message, 404)
}

export function apiServerError(message: string = 'Internal server error', detail?: string): NextResponse {
  return cachedError(message, 500, detail)
}

/**
 * Invalidate hint for mutations — tells browser to revalidate cached responses.
 * Call this after POST/PATCH/DELETE to ensure stale cache is purged.
 *
 * Usage (in mutation handlers):
 *   return NextResponse.json({ ...created }, { headers: clearCacheHeaders() })
 */
export function clearCacheHeaders(): Record<string, string> {
  return {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'CDN-Cache-Control': 'no-store',
    'Clear-Site-Data': '"cache"',
    'X-Cache-Invalidate': 'all',
  }
}

export function withCache(
  handler: (req: Request) => Promise<unknown>,
  options: CacheResponseOptions = {},
) {
  return async (req: Request) => {
    try {
      if (!hasDatabaseConfigured()) {
        return NextResponse.json(
          { error: 'Database not configured', code: 'DB_NOT_CONFIGURED', detail: 'DATABASE_URL is not set.' },
          { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' } },
        )
      }
      const result = await handler(req)
      if (result instanceof NextResponse) return result
      return cachedJson(result, req, options)
    } catch (error) {
      console.error('[withCache] error:', error)
      const msg = error instanceof Error ? error.message : String(error)
      const errCode = (error as Record<string, unknown>)?.code ?? ''
      if (errCode === 'P2024' || msg.includes('Timed out fetching a new connection')) {
        return NextResponse.json(
          { error: 'Database connection pool full', code: 'DB_POOL_EXHAUSTED', detail: msg.substring(0, 300) },
          { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' } },
        )
      }
      const errName = error?.constructor?.name ?? ''
      if (msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') ||
          msg.includes('P1001') || msg.includes('P1008') ||
          msg.includes('authentication failed') || msg.includes('password authentication') ||
          errName === 'PrismaClientUnknownRequestError' ||
          errCode === 'P1001' || errCode === 'P1008' || errCode === 'P2025') {
        const isSchemaError = errName === 'PrismaClientUnknownRequestError' ||
          msg.includes('column') || msg.includes('relation') || msg.includes('table')
        return NextResponse.json(
          {
            error: isSchemaError ? 'Database schema mismatch' : 'Database unreachable',
            code: isSchemaError ? 'DB_SCHEMA_ERROR' : 'DB_UNREACHABLE',
            detail: msg.substring(0, 300),
          },
          { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '10' } },
        )
      }
      return cachedError('Internal server error', 500, msg)
    }
  }
}
