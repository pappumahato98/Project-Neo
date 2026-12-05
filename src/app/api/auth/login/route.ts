import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { db, awaitSchemaSync } from '@/lib/db'
import {
  signAccessToken,
  signTwoFactorPendingToken,
  generateRefreshToken,
  hashRefreshToken,
  getRefreshTokenExpiry,
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from '@/lib/auth/token'
import { generateCsrfToken } from '@/lib/auth/csrf'
import { logSecurityEvent } from '@/lib/security/audit'
import { getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import { touchSessionActivity } from '@/lib/security/session-timeout'
import { findFallbackUser, isDatabaseError, errorSummary } from '@/lib/auth/fallback-users'

// ─── POST /api/auth/login ──────────────────────────────────────

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req)

  try {
    // Parse body first so we can check email-based rate limit
    let email: string | undefined
    let password: string | undefined
    try {
      const body = await req.json()
      email = body.email
      password = body.password
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    // Rate limit check (per-IP + per-email) using shared sliding-window limiter.
    // PARALLEL: both checks are independent — running them concurrently costs
    // one rate-limit roundtrip instead of two (each check is a single atomic
    // Redis EVAL; see lib/redis.ts rateWindow). On cross-region Redis this
    // halves the rate-limit latency of the login path.
    const [ipRateErr, emailRateErr] = await Promise.all([
      checkRateLimit(req, 'auth:login'),
      checkRateLimit(req, 'auth:login:email', `auth:login:email:${email.toLowerCase()}`),
    ])
    if (ipRateErr) {
      logSecurityEvent({
        type: 'rate_limit_exceeded', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: `Login IP rate limit exceeded. email=${email}`,
      })
      return ipRateErr
    }
    if (emailRateErr) {
      logSecurityEvent({
        type: 'auth_locked', level: 'warning',
        email: email.toLowerCase(),
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: `Account temporarily locked due to too many failed login attempts.`,
      })
      logSecurityEvent({
        type: 'rate_limit_exceeded', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: `Login email rate limit exceeded. email=${email}`,
      })
      return emailRateErr
    }

    // ── Try database first ──
    let user: {
      id: string; email: string; passwordHash: string | null; active: boolean
      firstName: string; lastName: string; role: string; department: string
      position: string; avatarUrl: string | null; phone: string | null; gender: string | null
      twoFactorEnabled: boolean
      failedLoginAttempts: number; lockedUntil: Date | null
    } | null = null
    let usedFallback = false
    let dbReachable = true

    // Wait for schema sync to complete BEFORE querying AuthUser.
    // Schema sync runs ALTER TABLE on "AuthUser" which takes an ACCESS
    // EXCLUSIVE lock. Without this, the findUnique() would block and
    // get canceled by PostgreSQL's statement_timeout (error 57014).
    await awaitSchemaSync().catch(() => {})

    // Helper: try DB query with exponential backoff retries on connection errors
    async function queryWithRetry<T>(fn: () => Promise<T>): Promise<T> {
      const MAX_RETRIES = 2 // Reduced from 3 to 2 — fall back to demo auth faster
      const BASE_DELAY = 300
      let lastErr: unknown
      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          return await fn()
        } catch (err) {
          lastErr = err
          if (isDatabaseError(err) && attempt < MAX_RETRIES) {
            const delay = BASE_DELAY * Math.pow(2, attempt - 1)
            console.warn(`[auth] DB connection error (attempt ${attempt}/${MAX_RETRIES}), retrying in ${delay}ms...`)
            await new Promise(r => setTimeout(r, delay))
          } else {
            throw err
          }
        }
      }
      throw lastErr
    }

    try {
      const dbUser = await queryWithRetry(() =>
        db.authUser.findUnique({ where: { email: email.toLowerCase() } })
      )
      if (dbUser) {
        user = dbUser
      }
      // NOTE: Removed db.authUser.count() — saves an extra DB round-trip.
      // If user not found, we just return 401 ("Invalid email or password")
      // which is the correct security response anyway. The DB_EMPTY hint
      // is only useful for first-time setup, which is a one-time event.
    } catch (dbErr: unknown) {
      const errSummary = errorSummary(dbErr)
      console.error('[auth] Database query error:', errSummary)

      if (isDatabaseError(dbErr)) {
        dbReachable = false
        console.warn('[auth] Database unreachable after all retries, trying fallback auth')
        const fallback = await findFallbackUser(email)
        if (fallback) {
          user = fallback
          usedFallback = true
        }
        // No fallback available — return a clear, actionable error
        if (!user) {
          return NextResponse.json(
            {
              error: 'Unable to connect to the database. Please try again in a moment.',
              code: 'DB_UNREACHABLE',
              detail: process.env.NODE_ENV === 'production'
                ? 'The database is temporarily unavailable. If this persists, contact the administrator.'
                : 'DATABASE_URL is not a PostgreSQL URL. Using SQLite for local development. Ensure your DB file exists.',
            },
            { status: 503, headers: { 'Retry-After': '10' } },
          )
        }
      } else {
        console.error('[auth] Database schema/query error (not a connection issue):', errorSummary(dbErr))
        return NextResponse.json(
          { error: 'Authentication service error. Please contact administrator.', detail: 'DB_SCHEMA_ERROR' },
          { status: 500 },
        )
      }
    }

    if (!user || !user.active) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 })
    }

    // ── PERSISTENT ACCOUNT LOCKOUT (brute-force protection) ──
    // Complements the in-memory rate limiter: survives server restarts and
    // distributed attackers rotating IPs. 5 consecutive failures → 15-min lock.
    const MAX_FAILED_ATTEMPTS = 5
    const LOCKOUT_DURATION_MS = 15 * 60_000

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000)
      const secondsLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000)
      logSecurityEvent({
        type: 'auth_locked', level: 'warning',
        userId: user.id, email: user.email,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: `Login blocked — account locked for ${minutesLeft} more minute(s)`,
      })
      return NextResponse.json(
        {
          error: `Account temporarily locked due to failed login attempts. Try again in ${minutesLeft} minute(s).`,
          retryAfter: secondsLeft,
        },
        { status: 423, headers: { 'Retry-After': String(secondsLeft) } },
      )
    }

    // Reset stale lockout (lock expired) — best effort, non-blocking
    if (user.lockedUntil && !usedFallback) {
      db.authUser.update({
        where: { id: user.id },
        data: { lockedUntil: null, failedLoginAttempts: 0 },
      }).catch(() => {})
    }

    if (!user.passwordHash) {
      // SECURITY (M-2): generic message — do not reveal account existence
      logSecurityEvent({
        type: 'auth_failure', level: 'warning',
        userId: user.id, email: user.email,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: 'Login attempt on passwordless account',
      })
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 })
    }

    // Verify password (supports both legacy SHA-256 and modern bcrypt)
    const { verifyPassword, isLegacyHash, hashPassword } = await import('@/lib/security/password')
    const valid = await verifyPassword(password, user.passwordHash)
    if (!valid) {
      // ── Increment failure counter; lock the account at the threshold ──
      if (!usedFallback) {
        try {
          const attempts = (user.failedLoginAttempts ?? 0) + 1
          const shouldLock = attempts >= MAX_FAILED_ATTEMPTS
          await db.authUser.update({
            where: { id: user.id },
            data: {
              failedLoginAttempts: attempts,
              ...(shouldLock ? { lockedUntil: new Date(Date.now() + LOCKOUT_DURATION_MS) } : {}),
            },
          })
          if (shouldLock) {
            logSecurityEvent({
              type: 'auth_locked', level: 'critical',
              userId: user.id, email: user.email,
              ipAddress: clientIp, userAgent: getClientUA(req),
              path: '/api/auth/login', method: 'POST',
              details: `Account LOCKED for 15 minutes after ${attempts} consecutive failed login attempts`,
            })
          }
        } catch { /* counter update is best-effort */ }
      }
      logSecurityEvent({
        type: 'auth_failure', level: 'warning',
        userId: user.id, email: user.email,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: 'Invalid password attempt',
      })
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 })
    }

    // ── 2FA GATE (SECURITY FIX C-2) ──
    // If the account has 2FA enabled, the password alone must NEVER be
    // sufficient: issue only a short-lived, purpose-bound pending token.
    // The real access/refresh tokens are minted exclusively by
    // /api/auth/verify-2fa after the TOTP / backup code validates.
    if (user.twoFactorEnabled) {
      const twoFactorToken = await signTwoFactorPendingToken({ id: user.id, email: user.email })
      logSecurityEvent({
        type: 'auth_2fa_pending', level: 'info',
        userId: user.id, email: user.email,
        ipAddress: clientIp, userAgent: getClientUA(req),
        path: '/api/auth/login', method: 'POST',
        details: 'Password verified — 2FA challenge issued',
      })
      return NextResponse.json({ requiresTwoFactor: true, twoFactorToken })
    }

    // ── Login successful ──
    // Reset the failed-attempt counter (persistent lockout state)
    if (!usedFallback && (user.failedLoginAttempts > 0 || user.lockedUntil)) {
      db.authUser.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      }).catch(() => {})
    }

    // Auto-upgrade legacy SHA-256 hashes to bcrypt on successful login
    if (isLegacyHash(user.passwordHash)) {
      try {
        const newHash = await hashPassword(password)
        await db.authUser.update({ where: { id: user.id }, data: { passwordHash: newHash } })
      } catch (rehashErr) {
        console.error('[auth] Failed to rehash legacy password:', rehashErr)
      }
    }

    const accessToken = await signAccessToken(user)
    const { raw: refreshTokenRaw, hash: refreshTokenHash } = generateRefreshToken()
    const csrf = generateCsrfToken()
    const tokenFamilyId = randomUUID()

    // Look up last property preference for this user + IP (for auto-select
    // on re-login). Runs IN PARALLEL with the refresh-token persist below —
    // it is independent of it, and cross-region DB roundtrips are the
    // dominant cost of the login path (Render ↔ Supabase Mumbai), so every
    // sequential query removed from the response path is ~1 RTT saved.
    const lastPrefPromise: Promise<string | null> = usedFallback
      ? Promise.resolve(null)
      : db.activityLog
          .findFirst({
            where: {
              userId: user.id,
              ipAddress: clientIp,
              action: 'PropertySelected',
            },
            orderBy: { createdAt: 'desc' },
            select: { propertyId: true },
          })
          .then(p => p?.propertyId ?? null)
          .catch(() => null)

    // Activity log entry for login — fire-and-forget. The audit trail must
    // never add its own DB roundtrips (property lookup + insert) to the
    // login response path; failures are logged, never surfaced to the user.
    if (!usedFallback) {
      db.property
        .findFirst({ where: { active: true }, select: { id: true } })
        .then(firstProperty => {
          const logData: Record<string, unknown> = {
            userId: user.id,
            userName: `${user.firstName} ${user.lastName}`.trim() || user.email,
            action: 'Login',
            module: 'Auth',
            details: 'User logged in successfully',
            ipAddress: clientIp,
          }
          if (firstProperty?.id) {
            logData.propertyId = firstProperty.id
          }
          return db.activityLog.create({ data: logData })
        })
        .catch(logErr => {
          console.error('Failed to create login activity log:', logErr)
        })
    }

    // Store refresh token + update lastLogin. Refresh token write MUST be
    // awaited to ensure the token is actually persisted before the response
    // is sent. Otherwise a failed DB write leads to a "valid" session that
    // can't be refreshed. lastLoginAt update can remain fire-and-forget.
    // The last-property lookup runs in the same await (independent query,
    // parallel — one roundtrip budget instead of two).
    let lastPropertyIdFromIp: string | null = null
    if (!usedFallback) {
      await Promise.all([
        db.refreshToken
          .create({
            data: {
              tokenHash: refreshTokenHash, userId: user.id, tokenFamilyId,
              userAgent: getClientUA(req), ipAddress: clientIp,
              expiresAt: getRefreshTokenExpiry(),
            },
          })
          .catch(tokenErr => {
            console.error('[auth] Failed to persist refresh token:', tokenErr)
            // Continue without refresh token — user can still use access token
          }),
        lastPrefPromise.then(v => {
          lastPropertyIdFromIp = v
          return v
        }),
      ])
      db.authUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => {})
      // Start the system-wide inactivity clock at sign-in — the admin's
      // session policy counts from the last login, not server boot.
      touchSessionActivity(user.id)
    } else {
      await lastPrefPromise.then(v => {
        lastPropertyIdFromIp = v
      })
    }

    // Audit log
    logSecurityEvent({
      type: 'auth_success', level: 'info',
      userId: user.id, email: user.email,
      ipAddress: clientIp, userAgent: getClientUA(req),
      path: '/api/auth/login', method: 'POST',
    })
    logSecurityEvent({
      type: 'session_created', level: 'info',
      userId: user.id, email: user.email,
      ipAddress: clientIp, userAgent: getClientUA(req),
      path: '/api/auth/login', method: 'POST',
      details: 'Login session created.',
    })

    // RFC 6265: HttpOnly/Secure are BOOLEAN attributes — present or absent,
    // never `HttpOnly=true`. The value form is an unknown extension the
    // browser silently DROPS, so the refresh cookie shipped without its
    // intended HttpOnly protection (XSS-exposed to document.cookie).
    const cookieOptions = getRefreshCookieOptions()
    const refreshCookie = [
      `${REFRESH_COOKIE_NAME}=${refreshTokenRaw}`,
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
          role: user.role, department: user.department,
          position: user.position, avatarUrl: user.avatarUrl, phone: user.phone,
          gender: user.gender,
        },
        lastPropertyIdFromIp,
      },
    )

    response.headers.append('Set-Cookie', refreshCookie)
    response.headers.append('Set-Cookie', csrf.setCookieHeader)

    return response
  } catch (error) {
    console.error('Login error:', error)
    return NextResponse.json(
      { error: 'An internal error occurred. Please try again later.' },
      { status: 500 },
    )
  }
}
