import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { signAccessToken } from '@/lib/auth/token'

// Demo TOTP code for testing
const DEMO_TOTP_CODE = '123456'

// Demo backup codes
const DEMO_BACKUP_CODES = ['aaaa-bbbb', 'cccc-dddd', 'eeee-ffff']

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
      // For demo: accept the DEMO_TOTP_CODE
      const isVerified = code === DEMO_TOTP_CODE

      if (!isVerified) {
        return NextResponse.json(
          {
            verified: false,
            message: 'Invalid verification code. Please try again.',
          },
          { status: 200 }
        )
      }
    } else {
      // Backup code verification
      const normalizedCode = code.trim().toLowerCase()
      if (!DEMO_BACKUP_CODES.includes(normalizedCode)) {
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
