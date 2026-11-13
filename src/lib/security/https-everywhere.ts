/**
 * 06. HTTPS Everywhere
 * No plaintext on the wire.
 */

import { NextRequest, NextResponse } from 'next/server'

export interface HSTSConfig {
  maxAge: number // default 31536000 (1 year)
  includeSubDomains: boolean
  preload: boolean
}

const DEFAULT_HSTS_CONFIG: HSTSConfig = {
  maxAge: 31536000,
  includeSubDomains: true,
  preload: true,
}

/**
 * Ensures HTTP requests are redirected to HTTPS or carry Strict-Transport-Security headers.
 */
export function enforceHttps(
  req: NextRequest,
  config: HSTSConfig = DEFAULT_HSTS_CONFIG
): { isSecure: boolean; redirectResponse?: NextResponse; hstsHeader: string } {
  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '')
  const isSecure = proto === 'https' || process.env.NODE_ENV === 'development'

  let hstsHeader = `max-age=${config.maxAge}`
  if (config.includeSubDomains) hstsHeader += '; includeSubDomains'
  if (config.preload) hstsHeader += '; preload'

  if (!isSecure && process.env.NODE_ENV === 'production') {
    const httpsUrl = req.nextUrl.clone()
    httpsUrl.protocol = 'https:'
    return {
      isSecure: false,
      redirectResponse: NextResponse.redirect(httpsUrl, { status: 301 }),
      hstsHeader,
    }
  }

  return { isSecure: true, hstsHeader }
}

/**
 * Configure cookie attributes for secure transport.
 */
export function getSecureCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production'
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 60 * 60 * 24 * 7, // 7 days
  }
}
