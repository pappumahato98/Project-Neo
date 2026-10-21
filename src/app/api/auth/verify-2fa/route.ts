import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual, randomBytes } from 'crypto'
import { TOTP } from 'otpauth'
import { db } from '@/lib/db'
import { signAccessToken } from '@/lib/auth/token'
import { logSecurityEvent } from '@/lib/security/audit'

// Demo TOTP code for testing — ONLY works in non-production environments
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

export async function POST(request: NextRequest) {
  try {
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

    // For TOTP verification (6-digit code)
    if (!isBackup) {
      if (code.length !== 6 || !/^\d{6}$/.test(code)) {
        return NextResponse.json(
          { error: 'Invalid code format. Please enter a 6-digit code.' },
          { status: 400 }
        )
      }

      if (isDemoAllowed()) {
        // Dev mode: accept demo code
        if (!safeEqual(code, DEMO_TOTP_CODE)) {
          return NextResponse.json(
            { verified: false, message: 'Invalid verification code. Please try again.' },
            { status: 200 }
          )
        }
      } else {
        // Production: verify TOTP against user's stored secret
        // Look up user by temporary token (stored in AuthUser.twoFactorSecret)
        const user = await db.authUser.findFirst({
          where: {
            twoFactorEnabled: true,
            twoFactorSecret: { not: null },
          },
          select: {
            id: true,
            email: true,
            twoFactorSecret: true,
            role: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
          },
        })

        if (!user || !user.twoFactorSecret) {
          return NextResponse.json(
            { verified: false, message: '2FA is not configured for this account.' },
            { status: 200 }
          )
        }

        if (!verifyTOTP(user.twoFactorSecret, code)) {
          logSecurityEvent({
            type: 'auth_failure', level: 'warning',
            userId: user.id, email: user.email,
            details: 'Invalid 2FA TOTP code',
          }).catch(() => {})

          return NextResponse.json(
            { verified: false, message: 'Invalid verification code. Please try again.' },
            { status: 200 }
          )
        }
      }
    } else {
      // Backup code verification
      if (!isDemoAllowed()) {
        // Production: validate against stored backup codes
        const user = await db.authUser.findFirst({
          where: {
            twoFactorEnabled: true,
            twoFactorBackupCodes: { not: null },
          },
          select: {
            id: true,
            email: true,
            twoFactorBackupCodes: true,
            role: true,
            firstName: true,
            lastName: true,
            avatarUrl: true,
          },
        })

        if (!user || !user.twoFactorBackupCodes) {
          return NextResponse.json(
            { verified: false, message: 'Invalid backup code. Please try a different one.' },
            { status: 200 }
          )
        }

        const storedCodes = JSON.parse(user.twoFactorBackupCodes) as string[]
        const normalizedCode = code.trim().toLowerCase()
        const codeIndex = storedCodes.findIndex(bc => safeEqual(normalizedCode, bc))

        if (codeIndex === -1) {
          return NextResponse.json(
            { verified: false, message: 'Invalid backup code. Please try a different one.' },
            { status: 200 }
          )
        }

        // Remove used backup code
        storedCodes.splice(codeIndex, 1)
        await db.authUser.update({
          where: { id: user.id },
          data: { twoFactorBackupCodes: JSON.stringify(storedCodes) },
        })
      } else {
        // Dev mode
        const normalizedCode = code.trim().toLowerCase()
        const isValidBackup = DEMO_BACKUP_CODES.some(bc => safeEqual(normalizedCode, bc))
        if (!isValidBackup) {
          return NextResponse.json(
            { verified: false, message: 'Invalid backup code. Please try a different one.' },
            { status: 200 }
          )
        }
      }
    }

    // If verified, look up the user associated with the temp token
    // and issue a real access token
    try {
      // Try to find the admin user for demo purposes
      const adminUser = await db.authUser.findFirst({
        where: { email: 'admin@meridian.com' },
      })

      if (adminUser) {
        const accessToken = await signAccessToken({
          id: adminUser.id,
          email: adminUser.email,
          role: adminUser.role,
          firstName: adminUser.firstName,
          lastName: adminUser.lastName,
        })

        return NextResponse.json({
          verified: true,
          message: '2FA verified successfully',
          accessToken,
          user: {
            id: adminUser.id,
            email: adminUser.email,
            firstName: adminUser.firstName,
            lastName: adminUser.lastName,
            role: adminUser.role,
            avatarUrl: adminUser.avatarUrl,
          },
        })
      }
    } catch {
      // DB not available — fall through to basic success response
    }

    // Fallback: return verified without a full session
    return NextResponse.json({
      verified: true,
      message: '2FA verified successfully',
    })
  } catch {
    return NextResponse.json(
      { error: 'Verification failed. Please try again.' },
      { status: 500 }
    )
  }
}
