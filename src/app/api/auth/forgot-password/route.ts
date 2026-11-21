import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomBytes } from 'crypto'
import { db, awaitSchemaSync } from '@/lib/db'
import { logSecurityEvent } from '@/lib/security/audit'
import { getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import { isDatabaseError } from '@/lib/auth/fallback-users'
import { sendPasswordResetEmail } from '@/lib/email/smtp'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── POST /api/auth/forgot-password ─────────────────────────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  try {
    // Rate limit: 3 requests per 15 minutes per IP
    const rateErr = await checkRateLimit(req, 'auth:forgot-password')
    if (rateErr) return rateErr

    // Parse body
    let email: string | undefined
    try {
      const body = await req.json()
      email = body.email
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    if (!email || typeof email !== 'string') {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 })
    }

    const normalizedEmail = email.trim().toLowerCase()
    const clientIp = getClientIp(req)

    // SECURITY FIX (H-4): base URL for the reset link is NO LONGER derived
    // from request-supplied Origin / X-Forwarded-Host headers — an attacker
    // could set `Origin: https://evil.com` and the victim's emailed link
    // would leak the real reset token to evil.com. Trusted sources only:
    //   1. APP_ORIGIN / NEXT_PUBLIC_APP_URL (server config — canonical)
    //   2. Request origin — DEV ONLY (sandbox previews, no real users)
    //   3. Production with no configured origin → FAIL CLOSED: no link is
    //      emailed (operator must set APP_ORIGIN) rather than risk a
    //      Host-header-poisoned reset link.
    const configuredOrigin = (process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || '')
      .trim()
      .replace(/\/+$/, '')
    const isDevEnv = process.env.NODE_ENV === 'development'
    let baseUrl = configuredOrigin
    if (!baseUrl) {
      if (isDevEnv) {
        baseUrl = req.nextUrl.origin || 'http://localhost:3000'
      } else {
        logSecurityEvent({
          type: 'password_change_failure',
          level: 'warning',
          email: normalizedEmail,
          ipAddress: clientIp,
          path: '/api/auth/forgot-password',
          method: 'POST',
          details: 'APP_ORIGIN not configured — reset email suppressed to prevent Host-header link poisoning',
        })
        return NextResponse.json({
          message: 'If an account with that email exists, a reset link has been sent.',
        })
      }
    }

    await awaitSchemaSync().catch(() => {})
    const user = await db.authUser.findUnique({
      where: { email: normalizedEmail },
    })

    // Always return the same generic response regardless of whether user exists
    if (!user || !user.active) {
      logSecurityEvent({
        type: 'password_change_failure',
        level: 'info',
        email: normalizedEmail,
        ipAddress: clientIp,
        userAgent: getClientUA(req),
        path: '/api/auth/forgot-password',
        method: 'POST',
        details: 'Password reset requested for non-existent or inactive account',
      })
      return NextResponse.json({
        message: 'If an account with that email exists, a reset link has been sent.',
      })
    }

    const rawToken = randomBytes(48).toString('hex')
    const tokenHash = createHash('sha256').update(rawToken).digest('hex')

    // Delete any existing unused reset tokens for this user
    await db.passwordReset.deleteMany({
      where: { userId: user.id, usedAt: null },
    })

    // Create new reset token (expires in 1 hour)
    await db.passwordReset.create({
      data: {
        tokenHash,
        userId: user.id,
        ipAddress: clientIp,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    })

    // Build the reset link that the user will click
    const resetLink = `${baseUrl}/?resetToken=${rawToken}`

    // Attempt to send email via SMTP
    let emailSent = false
    let emailError: string | undefined

    try {
      // Get hotel name from settings if possible
      let hotelName = 'Hotel PMS'
      try {
        const setting = await db.systemSetting.findFirst({
          where: { key: 'hotelName' },
          select: { value: true },
        })
        if (setting?.value) hotelName = setting.value
      } catch {}

      const result = await sendPasswordResetEmail(normalizedEmail, resetLink, hotelName)
      emailSent = result.sent
      emailError = result.error
    } catch (err) {
      emailError = err instanceof Error ? err.message : String(err)
    }

    logSecurityEvent({
      type: 'password_change',
      level: 'info',
      userId: user.id,
      email: user.email,
      ipAddress: clientIp,
      userAgent: getClientUA(req),
      path: '/api/auth/forgot-password',
      method: 'POST',
      details: emailSent
        ? 'Password reset token generated and email sent'
        : `Password reset token generated; email failed: ${emailError || 'unknown'}`,
    })

    // In production: always return generic message (don't leak token)
    // In development (SMTP not configured): return token so frontend can use it directly
    if (emailSent) {
      // Email was sent successfully
      return NextResponse.json({
        message: 'If an account with that email exists, a reset link has been sent.',
      })
    }

    // SMTP failed or not configured
    if (isDevEnv) {
      // Development fallback: return the token so the frontend can switch to reset view
      return NextResponse.json({
        message: 'SMTP not configured. Reset token generated for development.',
        token: rawToken,
      })
    }

    // Production: still don't expose the token, but tell user to check email
    // (even though we couldn't send it — they'll need admin help)
    return NextResponse.json({
      message: 'If an account with that email exists, a reset link has been sent.',
    })
  } catch (error: unknown) {
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please try again in a few seconds.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      )
    }
    console.error('Forgot password error:', error)
    return NextResponse.json(
      { error: 'Failed to process password reset request' },
      { status: 500 },
    )
  }
}
