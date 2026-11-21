import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual, randomBytes, randomUUID } from 'crypto'
import { TOTP } from 'otpauth'
import { db } from '@/lib/db'
import {
  signAccessToken,
  verifyTwoFactorPendingToken,
  generateRefreshToken,
  hashRefreshToken,
  getRefreshTokenExpiry,
  getRefreshCookieOptions,
  REFRESH_COOKIE_NAME,
} from '@/lib/auth/token'
import { generateCsrfToken } from '@/lib/auth/csrf'
import { logSecurityEvent } from '@/lib/security/audit'
import { getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// Demo TOTP code for testing — ONLY works in non-production environments
// AND only together with a valid, server-signed 2FA pending token (i.e. the
// caller must already have proven knowledge of the account password).
const DEMO_TOTP_CODE = '123456'

// Demo backup codes — ONLY works in non-production environments
const DEMO_BACKUP_CODES = ['aaaa-bbbb', 'cccc-dddd', 'eeee-ffff']

/**
 * Timing-safe string comparison to prevent timing attacks.
 * Both strings must be the same length; if not, the comparison fails.
 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a, 'utf-8'), Buffer.from(b, 'utf-8'))
}

/** Check if demo/codes are allowed (non-production only) */
function isDemoAllowed(): boolean {
  return process.env.NODE_ENV !== 'production'
}

/**
 * Verify a TOTP code against a user's stored secret.
 * Uses the `otpauth` library for RFC 6238 compliant TOTP verification.
 * Allows ±1 time window (30s drift) to account for clock skew.
 */
function verifyTOTP(secret: string, code: string): boolean {
  try {
    const totp = new TOTP({
      issuer: 'Meridian PMS',
      label: 'Meridian',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    })
    // Validate with a window of 1 (allows previous/next code for clock drift)
    const delta = totp.validate({ token: code, window: 1 })
    return delta !== null
  } catch {
    return false
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const clientIp = getClientIp(request)

  try {
    // ── SECURITY FIX (C-3): rate limits that actually exist ──
    // 'auth:2fa' was previously referenced but absent from RATE_LIMITS,
    // silently disabling all throttling. Now enforced per-IP…
    const ipRateErr = await checkRateLimit(request, 'auth:2fa')
    if (ipRateErr) {
      logSecurityEvent({
        type: 'rate_limit_exceeded', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(request),
        path: '/api/auth/verify-2fa', method: 'POST',
        details: '2FA verification IP rate limit exceeded',
      })
      return ipRateErr
    }

    const body = await request.json()
    const { token, code, isBackup } = body as {
      token?: string
      code?: string
      isBackup?: boolean
    }

    if (!token) {
      return NextResponse.json(
        { error: 'Missing verification token' },
        { status: 400 }
      )
    }

    if (!code) {
      return NextResponse.json(
        { error: 'Missing verification code' },
        { status: 400 }
      )
    }

    // ── SECURITY FIX (C-3): the pending token is now VALIDATED ──
    // Previously the client-supplied `userId` was trusted verbatim and the
    // `token` field was never checked — letting anyone verify "as" any user
    // (and, in non-production, the demo code 123456 minted a REAL access
    // token for arbitrary userIds). The userId now comes exclusively from
    // this server-signed, 5-minute, purpose-bound pending token issued by
    // /api/auth/login after the password check.
    const pending = await verifyTwoFactorPendingToken(token)
    if (!pending) {
      logSecurityEvent({
        type: 'auth_failure', level: 'warning',
        ipAddress: clientIp, userAgent: getClientUA(request),
        path: '/api/auth/verify-2fa', method: 'POST',
        details: 'Invalid, expired, or missing 2FA pending token',
      })
      return NextResponse.json(
        { error: 'Your verification session has expired. Please sign in again.' },
        { status: 401 }
      )
    }
    const userId = pending.sub

    // …and per-account (throttles targeted brute force on one account even
    // if the attacker rotates IPs; 5 attempts per 15 minutes).
    const userRateErr = await checkRateLimit(
      request,
      'auth:2fa:user',
      `auth:2fa:user:${userId}`,
    )
    if (userRateErr) {
      logSecurityEvent({
        type: 'auth_locked', level: 'warning',
        userId, email: pending.email,
        ipAddress: clientIp, userAgent: getClientUA(request),
        path: '/api/auth/verify-2fa', method: 'POST',
        details: '2FA verification locked — too many attempts for this account',
      })
      return userRateErr
    }

    // ── Load the user (fail-closed on DB errors) ──
    let user: {
      id: string; email: string; active: boolean; role: string
      firstName: string; lastName: string; department: string; position: string
      avatarUrl: string | null; phone: string | null; gender: string | null
      twoFactorEnabled: boolean; twoFactorSecret: string | null
      twoFactorBackupCodes: string | null
    } | null = null
    try {
      user = await db.authUser.findUnique({ where: { id: userId } })
    } catch (dbErr) {
      // SECURITY FIX (C-3): previously a DB failure fell through to
      // `{ verified: true }` — a fail-open. Now it fails closed.
      console.error('[2fa] Database error during verification:', dbErr)
      return NextResponse.json(
        { error: 'Verification service temporarily unavailable. Please try again.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      )
    }

    if (!user || !user.active) {
      return NextResponse.json(
        { error: 'Account not found or inactive.' },
        { status: 401 }
      )
    }

    if (!user.twoFactorEnabled) {
      logSecurityEvent({
        type: 'auth_failure', level: 'warning',
        userId: user.id, email: user.email,
        ipAddress: clientIp, userAgent: getClientUA(request),
        path: '/api/auth/verify-2fa', method: 'POST',
        details: '2FA verification attempted for account without 2FA configured',
      })
      return NextResponse.json(
        { verified: false, message: '2FA is not configured for this account.' },
        { status: 200 }
      )
    }

    // ── Verify the code ──
    if (!isBackup) {
      // TOTP verification (6-digit code)
      if (code.length !== 6 || !/^\d{6}$/.test(code)) {
        return NextResponse.json(
          { error: 'Invalid code format. Please enter a 6-digit code.' },
          { status: 400 }
        )
      }

      let codeValid = false
      if (isDemoAllowed()) {
        // Dev/preview mode: accept the documented demo code. This is safe
        // post-fix because reaching this point already required a valid
        // pending token — i.e. the correct account password.
        codeValid = safeEqual(code, DEMO_TOTP_CODE)
        if (!codeValid && user.twoFactorSecret) {
          // Also accept the user's real TOTP in dev, so real authenticators work
          codeValid = verifyTOTP(user.twoFactorSecret, code)
        }
      } else {
        // Production: verify TOTP against the user's stored secret
        codeValid = !!user.twoFactorSecret && verifyTOTP(user.twoFactorSecret, code)
      }

      if (!codeValid) {
        logSecurityEvent({
          type: 'auth_failure', level: 'warning',
          userId: user.id, email: user.email,
          ipAddress: clientIp, userAgent: getClientUA(request),
          path: '/api/auth/verify-2fa', method: 'POST',
          details: 'Invalid 2FA TOTP code',
        })
        return NextResponse.json(
          { verified: false, message: 'Invalid verification code. Please try again.' },
          { status: 200 }
        )
      }
    } else {
      // Backup code verification
      let codeValid = false
      if (isDemoAllowed()) {
        const normalizedCode = code.trim().toLowerCase()
        codeValid = DEMO_BACKUP_CODES.some(bc => safeEqual(normalizedCode, bc))
        if (!codeValid && user.twoFactorBackupCodes) {
          try {
            const stored = JSON.parse(user.twoFactorBackupCodes) as string[]
            codeValid = stored.some(bc => safeEqual(normalizedCode, bc))
          } catch { /* ignore malformed */ }
        }
        if (codeValid) {
          return NextResponse.json(
            { verified: false, message: 'Backup codes are not supported in demo mode. Use the 6-digit code.' },
            { status: 200 }
          )
        }
        return NextResponse.json(
          { verified: false, message: 'Invalid backup code. Please try a different one.' },
          { status: 200 }
        )
      }

      // Production: validate against the user's stored backup codes
      if (!user.twoFactorBackupCodes) {
        return NextResponse.json(
          { verified: false, message: 'Invalid backup code. Please try a different one.' },
          { status: 200 }
        )
      }

      let storedCodes: string[]
      try {
        storedCodes = JSON.parse(user.twoFactorBackupCodes) as string[]
      } catch {
        return NextResponse.json(
          { error: 'Verification failed. Please contact administrator.' },
          { status: 500 }
        )
      }

      const normalizedCode = code.trim().toLowerCase()
      const codeIndex = storedCodes.findIndex(bc => safeEqual(normalizedCode, bc))

      if (codeIndex === -1) {
        logSecurityEvent({
          type: 'auth_failure', level: 'warning',
          userId: user.id, email: user.email,
          ipAddress: clientIp, userAgent: getClientUA(request),
          path: '/api/auth/verify-2fa', method: 'POST',
          details: 'Invalid 2FA backup code',
        })
        return NextResponse.json(
          { verified: false, message: 'Invalid backup code. Please try a different one.' },
          { status: 200 }
        )
      }

      // Single-use: remove the consumed backup code
      storedCodes.splice(codeIndex, 1)
      try {
        await db.authUser.update({
          where: { id: user.id },
          data: { twoFactorBackupCodes: JSON.stringify(storedCodes) },
        })
      } catch (dbErr) {
        console.error('[2fa] Failed to consume backup code:', dbErr)
        return NextResponse.json(
          { error: 'Verification service temporarily unavailable. Please try again.' },
          { status: 503, headers: { 'Retry-After': '10' } },
        )
      }
    }

    // ── Verified: issue the full session (mirrors /api/auth/login) ──
    const accessToken = await signAccessToken(user)
    const { raw: refreshTokenRaw, hash: refreshTokenHash } = generateRefreshToken()
    const csrf = generateCsrfToken()
    const tokenFamilyId = randomUUID()

    try {
      await db.refreshToken.create({
        data: {
          tokenHash: refreshTokenHash, userId: user.id, tokenFamilyId,
          userAgent: getClientUA(request), ipAddress: clientIp,
          expiresAt: getRefreshTokenExpiry(),
        },
      })
      db.authUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => {})
    } catch (tokenErr) {
      console.error('[2fa] Failed to persist refresh token:', tokenErr)
      // Continue without refresh token — user can still use access token
    }

    logSecurityEvent({
      type: 'auth_success', level: 'info',
      userId: user.id, email: user.email,
      ipAddress: clientIp, userAgent: getClientUA(request),
      path: '/api/auth/verify-2fa', method: 'POST',
      details: '2FA verification successful — session issued',
    })

    try {
      const firstProperty = await db.property.findFirst({
        where: { active: true },
        select: { id: true },
      })
      const logData: Record<string, unknown> = {
        userId: user.id,
        userName: `${user.firstName} ${user.lastName}`.trim() || user.email,
        action: 'Login',
        module: 'Auth',
        details: 'User logged in successfully (2FA)',
        ipAddress: clientIp,
      }
      if (firstProperty?.id) logData.propertyId = firstProperty.id
      await db.activityLog.create({ data: logData })
    } catch (logErr) {
      console.error('[2fa] Failed to create login activity log:', logErr)
    }

    const cookieOptions = getRefreshCookieOptions()
    const refreshCookie = [
      `${REFRESH_COOKIE_NAME}=${refreshTokenRaw}`,
      `HttpOnly=${cookieOptions.httpOnly}`,
      cookieOptions.secure ? 'Secure' : '',
      `SameSite=${cookieOptions.sameSite.charAt(0).toUpperCase() + cookieOptions.sameSite.slice(1)}`,
      `Path=${cookieOptions.path}`,
      `Max-Age=${cookieOptions.maxAge}`,
    ].filter(Boolean).join('; ')

    const response = NextResponse.json({
      verified: true,
      message: '2FA verified successfully',
      accessToken,
      csrfToken: csrf.token,
      user: {
        id: user.id, email: user.email,
        firstName: user.firstName, lastName: user.lastName,
        role: user.role, department: user.department,
        position: user.position, avatarUrl: user.avatarUrl, phone: user.phone,
        gender: user.gender,
      },
    })

    response.headers.append('Set-Cookie', refreshCookie)
    response.headers.append('Set-Cookie', csrf.setCookieHeader)

    return response
  } catch {
    return NextResponse.json(
      { error: 'Verification failed. Please try again.' },
      { status: 500 }
    )
  }
}

// ─── Kept for compatibility: 2FA secret/backup generation helpers ───
// (Used by /api/auth/setup-2fa; duplicated there. Retained so any other
// import sites keep working.)

/**
 * Generate a new TOTP secret for a user (base32 encoded).
 * Returns both the secret and a otpauth:// URI for QR code generation.
 */
export function generateTOTPSecret(email: string): { secret: string; uri: string } {
  const secret = randomBytes(20).toString('base64url')
  const totp = new TOTP({
    issuer: 'Meridian PMS',
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  })
  return { secret, uri: totp.toString() }
}

/**
 * Generate backup/recovery codes (8 codes, 4-4 format).
 */
export function generateBackupCodes(): string[] {
  return Array.from({ length: 8 }, () => {
    const part1 = randomBytes(2).toString('hex')
    const part2 = randomBytes(2).toString('hex')
    return `${part1}-${part2}`
  })
}
