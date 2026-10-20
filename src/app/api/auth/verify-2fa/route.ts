import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { signAccessToken } from '@/lib/auth/token'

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

      // In production:
      // 1. Look up the user by the temporary token
      // 2. Get the user's TOTP secret from the database
      // 3. Verify the TOTP code using speakeasy.totp.verify()
      // 4. Check for replay attacks (code reuse within time window)
      //
      // SECURITY: Demo code is ONLY accepted in non-production environments
      if (isDemoAllowed()) {
        if (!safeEqual(code, DEMO_TOTP_CODE)) {
          return NextResponse.json(
            {
              verified: false,
              message: 'Invalid verification code. Please try again.',
            },
            { status: 200 }
          )
        }
      } else {
        // In production, TOTP verification must use a real TOTP library
        // For now, reject all codes since real TOTP is not implemented
        return NextResponse.json(
          {
            verified: false,
            message: '2FA verification is not fully configured on this server. Contact administrator.',
          },
          { status: 200 }
        )
      }
    } else {
      // Backup code verification
      if (!isDemoAllowed()) {
        // In production, backup codes must be validated against the database
        return NextResponse.json(
          {
            verified: false,
            message: 'Invalid backup code. Please try a different one.',
          },
          { status: 200 }
        )
      }
      const normalizedCode = code.trim().toLowerCase()
      const isValidBackup = DEMO_BACKUP_CODES.some(bc => safeEqual(normalizedCode, bc))
      if (!isValidBackup) {
        return NextResponse.json(
          {
            verified: false,
            message: 'Invalid backup code. Please try a different one.',
          },
          { status: 200 }
        )
      }

      // In production: mark the backup code as used in the database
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
