/**
 * CDN-Ready API Response Helper & Security Hygenic Responses
 */

import { NextResponse } from 'next/server'
import { hasDatabaseConfigured } from '@/lib/env'

type CacheTier = 'short' | 'medium' | 'long' | 'static'

/**
 * HTTP cache policy for authenticated ERP data.
 *
 * IMPORTANT: responses are always `private, max-age=0, must-revalidate`.
 * An earlier version used `public, max-age=15..300` which let the BROWSER
 * serve stale list data for up to 30s after a mutation — the UI looked
 * "stuck" (status pills not updating) even though the POST had succeeded
 * and React Query had refetched. Server-side caching (getOrSet) plus the
 * ETag/304 handshake below still keep revalidation cheap: the browser
 * revalidates on every fetch, the server answers 304 when the (purged-on-
 * mutation) memory cache still yields a byte-identical payload.
 */
const REVALIDATE_POLICY = 'private, max-age=0, must-revalidate'

const CACHE_TIERS: Record<CacheTier, { maxAge: number; swr: number; description: string }> = {
  short:  { maxAge: 0, swr: 0, description: 'always revalidate (ETag 304)' },
  medium: { maxAge: 0, swr: 0, description: 'always revalidate (ETag 304)' },
  long:   { maxAge: 0, swr: 0, description: 'always revalidate (ETag 304)' },
  static: { maxAge: 0, swr: 0, description: 'always revalidate (ETag 304)' },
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
          : REVALIDATE_POLICY,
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
    // Revalidation-only policy — see REVALIDATE_POLICY note above. The tier
    // is kept for API-compatibility (call sites pass it) but no longer grants
    // the browser a freshness window that would hide just-mutated data.
    headers['Cache-Control'] = REVALIDATE_POLICY
    headers['CDN-Cache-Control'] = REVALIDATE_POLICY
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
