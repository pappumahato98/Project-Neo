import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashRefreshToken, getClearRefreshCookie, REFRESH_COOKIE_NAME, parseCookies } from '@/lib/auth/token'
import { invalidateAllCache } from '@/lib/cache'

/**
 * Build a Set-Cookie header string to clear the CSRF cookie.
 */
function getClearCsrfCookie(): string {
  const isSecure = process.env.NODE_ENV === 'production'
  return `__meridian_csrf=; Path=/; Max-Age=0; SameSite=Lax${isSecure ? '; Secure' : ''}`
}

// ─── POST /api/auth/logout ────────────────────────────────────

export async function POST(req: NextRequest) {
  const cookies = parseCookies(req.headers.get('cookie') || '')
  const rawToken = cookies.get(REFRESH_COOKIE_NAME)

  if (rawToken) {
    const hash = hashRefreshToken(rawToken)
    await db.refreshToken.deleteMany({ where: { tokenHash: hash } }).catch(() => {})
  }

  // Clear all caches
  invalidateAllCache()

  const response = NextResponse.json({ message: 'Logged out' })

  // Each Set-Cookie must be a separate header (HTTP spec)
  response.headers.append('Set-Cookie', getClearRefreshCookie())
  response.headers.append('Set-Cookie', getClearCsrfCookie())

  return response
}
