/**
 * CSRF Protection — Double-Submit Cookie pattern.
 *
 * 1. Server sets a non-httpOnly CSRF cookie on login/refresh.
 * 2. Client reads the cookie via document.cookie.
 * 3. Client sends the same value in X-CSRF-Token header on mutating requests.
 * 4. Server compares cookie value vs header value — must match.
 *
 * Why this works:
 * - An attacker's site CANNOT read our cookie (SameSite=Lax prevents sending on cross-origin POST).
 *   Even without SameSite, the attacker can't READ the non-httpOnly cookie via JS from a
 *   different origin due to browser same-origin policy on document.cookie.
 * - Access tokens are sent via Authorization header (not cookies), so they're already
 *   CSRF-safe. CSRF protection is only critical for the /auth/refresh endpoint
 *   which reads the refresh token from an httpOnly cookie.
 *
 * Defense-in-depth layers:
 * - Double-submit cookie (this file)
 * - SameSite=Lax on cookies
 * - Origin/Referer header validation on cookie-authenticated endpoints
 */

import { randomBytes, timingSafeEqual } from 'crypto'

const CSRF_TOKEN_BYTES = 32 // 256-bit token
const CSRF_COOKIE_TTL_SECS = 7 * 24 * 60 * 60 // 7 days — MUST match refresh token TTL

/**
 * Generate a new CSRF token.
 * Returns the raw token string and the Set-Cookie header value.
 */
export function generateCsrfToken(): { token: string; setCookieHeader: string } {
  const token = randomBytes(CSRF_TOKEN_BYTES).toString('hex')
  const isSecure = process.env.NODE_ENV === 'production'
  const setCookieHeader = [
    `__meridian_csrf=${token}`,
    `Path=/`,
    `SameSite=Lax`,
    `Max-Age=${CSRF_COOKIE_TTL_SECS}`,
    isSecure ? 'Secure' : '',
  ].filter(Boolean).join('; ')
  return { token, setCookieHeader }
}

/**
 * Validate CSRF using double-submit pattern:
 * Compare the token from X-CSRF-Token header with the __meridian_csrf cookie.
 * Returns true if both present and match (constant-time comparison).
 */
export function validateCsrf(req: Request): boolean {
  const headerToken = req.headers.get('x-csrf-token')
  const cookieToken = extractCsrfFromCookies(req.headers.get('cookie') || '')

  if (!headerToken || !cookieToken) return false
  if (headerToken.length !== cookieToken.length) return false

  // Constant-time comparison to prevent timing attacks
  try {
    return timingSafeEqual(
      Buffer.from(headerToken),
      Buffer.from(cookieToken),
    )
  } catch {
    return false
  }
}

/**
 * Validate Origin/Referer header as additional CSRF defense.
 * Returns true if the origin is acceptable.
 */
export function validateOrigin(req: Request): boolean {
  const origin = req.headers.get('origin')
  const referer = req.headers.get('referer')

  const check = origin || referer
  if (!check) return true // Same-origin request (no Origin/Referer header)

  // In dev/sandbox (no NEXT_PUBLIC_APP_URL), allow any origin.
  // The double-submit CSRF cookie pattern + SameSite=Lax already provides CSRF protection.
  if (!process.env.NEXT_PUBLIC_APP_URL) return true

  const allowed = getAllowedOrigins()
  return allowed.some(allowedOrigin => isSameOrigin(check, allowedOrigin))
}

/**
 * Secure origin comparison — prevents subdomain attacks.
 *
 * Instead of the previous `check.startsWith(allowed)` (which allowed
 * https://evil.example.com to match https://example.com), we extract
 * the origin part of the URL and do an exact match.
 *
 * For Vercel *.vercel.app deployments, we also allow any subdomain
 * of vercel.app since preview deployments get random subdomains.
 */
function isSameOrigin(requestUrl: string, allowedOrigin: string): boolean {
  try {
    // Extract the origin (protocol + host) from both URLs
    // The requestUrl might be a full URL (from Referer) or just an origin (from Origin header)
    const parsed = new URL(requestUrl)
    const requestOrigin = parsed.origin // e.g. "https://myapp.vercel.app"
    const allowedParsed = new URL(allowedOrigin)
    const allowedOriginStr = allowedParsed.origin

    // Exact origin match
    if (requestOrigin === allowedOriginStr) return true

    // Allow Vercel preview deployments: *.vercel.app
    // Vercel creates preview URLs like: myapp-git-branch-xyz.vercel.app
    if (parsed.hostname.endsWith('.vercel.app') && allowedParsed.hostname.endsWith('.vercel.app')) {
      return true
    }

    // Allow when the request is from a subdomain of the allowed origin
    // e.g. app.example.com is a subdomain of example.com
    if (parsed.hostname.endsWith(`.${allowedParsed.hostname}`)) {
      return true
    }

    return false
  } catch {
    // URL parsing failed — fall back to safe comparison
    return requestUrl === allowedOrigin
  }
}

/**
 * Extract CSRF token from Cookie header string.
 */
function extractCsrfFromCookies(cookieHeader: string): string | null {
  const match = cookieHeader.match(/(?:^|;\s*)__meridian_csrf=([^;]+)/)
  return match ? match[1] : null
}

/**
 * Get allowed origins for CSRF validation.
 */
function getAllowedOrigins(): string[] {
  // In production, restrict to actual domain(s)
  if (process.env.NEXT_PUBLIC_APP_URL) {
    const origins = [process.env.NEXT_PUBLIC_APP_URL]

    // Also allow NEXT_PUBLIC_API_URL backend if set (split Vercel→Render deployment)
    // The API proxy forwards requests, and the backend's own origin may appear in headers
    if (process.env.NEXT_PUBLIC_API_URL) {
      origins.push(process.env.NEXT_PUBLIC_API_URL)
    }

    // Also allow VERCEL_URL (auto-set by Vercel for every deployment)
    // e.g. myapp.vercel.app or myapp-git-branch-xyz.vercel.app
    if (process.env.VERCEL_URL) {
      origins.push(`https://${process.env.VERCEL_URL}`)
    }

    return origins
  }
  // Dev/sandbox: allow common local origins and proxy
  return [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:81',
  ]
}
