import { NextRequest, NextResponse } from 'next/server'
import { db, awaitSchemaSync, isPoolTimeoutError } from '@/lib/db'
import {
  signAccessToken,
  hashRefreshToken,
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
  getClearRefreshCookie,
  parseCookies,
} from '@/lib/auth/token'
import { generateCsrfToken, validateCsrf, validateOrigin, getCurrentCsrfToken } from '@/lib/auth/csrf'
import { rotateRefreshToken } from '@/lib/auth/rotation'
import { logSecurityEvent } from '@/lib/security/audit'
import { getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import {
  isSessionExpiredByInactivity,
  expireSessionForInactivity,
  markSessionExpiredByInactivity,
  SESSION_EXPIRED_CODE,
} from '@/lib/security/session-timeout'
import { isDatabaseError, errorSummary } from '@/lib/auth/fallback-users'

// ─── POST /api/auth/refresh ─────────────────────────

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req)

  try {
    // 1. Validate Origin
    if (!validateOrigin(req)) {
      logSecurityEvent({
        type: 'suspicious_request', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/refresh', method: 'POST',
        details: 'Origin/Referer validation failed',
      })
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // 2. Validate CSRF
    if (!validateCsrf(req)) {
      logSecurityEvent({
        type: 'suspicious_request', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/refresh', method: 'POST',
        details: 'CSRF token validation failed',
      })
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // 3. Rate limit
    const rateErr = await checkRateLimit(req, 'auth:refresh')
    if (rateErr) return rateErr

    // 4. Read refresh token from cookie
    const cookies = parseCookies(req.headers.get('cookie') || '')
    const rawToken = cookies.get(REFRESH_COOKIE_NAME)
    if (!rawToken) {
      return NextResponse.json(
        { error: 'Refresh token not found' },
        { status: 401, headers: { 'Set-Cookie': getClearRefreshCookie() } },
      )
    }

    // 5. Hash and look up in DB
    // Wait for schema sync — it ALTERs AuthUser which could lock the relation query
    await awaitSchemaSync().catch(() => {})
    const tokenHash = hashRefreshToken(rawToken)

    const tokenRecord = await db.refreshToken.findFirst({
      where: {
        tokenHash,
        expiresAt: { gt: new Date() },
        revokedAt: null,
      },
      include: {
        user: {
          select: {
            id: true, email: true, role: true,
            firstName: true, lastName: true, active: true,
            department: true, position: true,
            avatarUrl: true, phone: true, gender: true,
          },
        },
      },
    })

    if (!tokenRecord || !tokenRecord.user || !tokenRecord.user.active) {
      if (tokenRecord) {
        await db.refreshToken.deleteMany({ where: { tokenHash } }).catch(() => {})
        // Emit session_expired if token was found but expired
        if (tokenRecord.expiresAt <= new Date()) {
          logSecurityEvent({
            type: 'session_expired', level: 'info',
            userId: tokenRecord.userId, email: tokenRecord.user?.email,
            ipAddress: clientIp, userAgent: getClientUA(req),
            path: '/api/auth/refresh', method: 'POST',
            details: 'Refresh token expired',
          })
        }
      }
      logSecurityEvent({
        type: 'auth_failure', level: 'warning',
        userId: tokenRecord?.userId, email: tokenRecord?.user?.email,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/refresh', method: 'POST',
        details: tokenRecord ? (tokenRecord.user ? 'Inactive user attempted token refresh' : 'Orphaned refresh token (user deleted)') : 'Invalid or expired refresh token',
      })
      return NextResponse.json(
        { error: 'Invalid or expired session' },
        { status: 401, headers: { 'Set-Cookie': getClearRefreshCookie() } },
      )
    }

    // ── System-wide inactivity policy (server-enforced) ──────────────
    // A token refresh is NOT user activity — it must never extend an
    // idle session. If the user has been quiet past the admin-configured
    // timeout, the whole session dies here: refresh tokens revoked, the
    // silent-refresh path in lib/api.ts gets a hard 401 and the global
    // Session Expired dialog takes over.
    const idleVerdict = await isSessionExpiredByInactivity(tokenRecord.userId)
    if (idleVerdict.expired) {
      // Full revocation + audit on the FIRST expiry only; a live sticky
      // marker (session already expired milliseconds ago on another
      // request) is a plain 401 — the refresh token is already revoked.
      if (markSessionExpiredByInactivity(tokenRecord.userId)) {
        await expireSessionForInactivity(
          {
            userId: tokenRecord.userId,
            email: tokenRecord.user.email,
            firstName: tokenRecord.user.firstName,
            lastName: tokenRecord.user.lastName,
          },
          req,
          idleVerdict.minutes,
        )
      }
      return NextResponse.json(
        {
          error: `Your session expired after ${idleVerdict.minutes} minutes of inactivity. Please log in again.`,
          code: SESSION_EXPIRED_CODE,
        },
        { status: 401, headers: { 'Set-Cookie': getClearRefreshCookie() } },
      )
    }

    // 6. Rotate with replay detection
    const rotationResult = await rotateRefreshToken(tokenHash, req)

    if ('replayDetected' in rotationResult) {
      // Replay attack! Clear cookie, force re-login
      logSecurityEvent({
        type: 'token_family_revoked', level: 'critical',
        userId: rotationResult.userId,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/refresh', method: 'POST',
        details: 'Token family revoked due to replay attack. User must re-login.',
      })
      return NextResponse.json(
        { error: 'Session compromised. Please log in again.' },
        { status: 401, headers: { 'Set-Cookie': getClearRefreshCookie() } },
      )
    }

    // 7. Generate new access token + CSRF (rotating the CSRF cookie —
    //    the previous token stays valid for a short grace window via
    //    __meridian_csrf_prev so racing in-flight refreshes heal instead
    //    of false-403ing this live session)
    const user = tokenRecord.user
    const accessToken = await signAccessToken(user)
    const csrf = generateCsrfToken(getCurrentCsrfToken(req))

    // Build response with cookies. RFC 6265: HttpOnly/Secure are BOOLEAN
    // attributes — present or absent, never `HttpOnly=true` (the value form
    // is an unknown extension the browser drops, silently removing the
    // HttpOnly protection from the refresh cookie).
    const cookieOptions = getRefreshCookieOptions()
    const refreshCookie = [
      `${REFRESH_COOKIE_NAME}=${rotationResult.newRaw}`,
      cookieOptions.httpOnly ? 'HttpOnly' : '',
      cookieOptions.secure ? 'Secure' : '',
      `SameSite=${cookieOptions.sameSite.charAt(0).toUpperCase() + cookieOptions.sameSite.slice(1)}`,
      `Path=${cookieOptions.path}`,
      `Max-Age=${cookieOptions.maxAge}`,
    ].filter(Boolean).join('; ')

    const response = NextResponse.json(
      {
        accessToken,
        csrfToken: csrf.token,
        user: {
          id: user.id, email: user.email,
          firstName: user.firstName, lastName: user.lastName,
          role: user.role,
          department: user.department,
          position: user.position,
          avatarUrl: user.avatarUrl,
          phone: user.phone,
          gender: user.gender,
        },
      },
    )

    response.headers.append('Set-Cookie', refreshCookie)
    response.headers.append('Set-Cookie', csrf.setCookieHeader)
    if (csrf.prevCookieHeader) {
      response.headers.append('Set-Cookie', csrf.prevCookieHeader)
    }

    return response
  } catch (error: unknown) {
    // Pool exhaustion — return 503 in auth error format
    if (isPoolTimeoutError(error)) {
      console.error('[auth] Token refresh pool timeout:', error)
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please try again in a few seconds.' },
        { status: 503, headers: { 'Retry-After': '5' } },
      )
    }
    // Graceful degradation for DB-unreachable in production
    if (isDatabaseError(error)) {
      console.error('[auth] Token refresh DB error:', errorSummary(error))
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please try again in a few seconds.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      )
    }
    console.error('Token refresh error:', errorSummary(error))
    return NextResponse.json(
      { error: 'Session refresh failed' },
      { status: 500 },
    )
  }
}
