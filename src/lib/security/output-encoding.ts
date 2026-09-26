/**
 * 05. Output Encoding
 * Stops injected markup running.
 */

import { NextResponse } from 'next/server'

/**
 * Encodes special characters in HTML strings to prevent XSS attacks.
 */
export function encodeHtml(str: string): string {
  if (!str) return ''
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;')
}

/**
 * Recursively encodes string values in JSON objects before serving to public.
 */
export function encodeResponseData<T>(data: T): T {
  if (typeof data === 'string') {
    return encodeHtml(data) as unknown as T
  }
  if (Array.isArray(data)) {
    return data.map(encodeResponseData) as unknown as T
  }
  if (data !== null && typeof data === 'object') {
    const encodedObj: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(data)) {
      encodedObj[key] = encodeResponseData(value)
    }
    return encodedObj as T
  }
  return data
}

/**
 * Apply secure output security headers to Next.js responses.
 */
export function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('X-Frame-Options', 'DENY')
  res.headers.set('X-XSS-Protection', '1; mode=block')
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ws: wss:;"
  )
  return res
}
