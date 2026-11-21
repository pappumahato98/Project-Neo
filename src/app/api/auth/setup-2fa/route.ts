import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { TOTP } from 'otpauth'
import { requireAuth } from '@/lib/security/auth-helpers'
import { db } from '@/lib/db'
import { withModuleResilience } from '@/lib/resilience/guard'

// Generate a new TOTP secret for a user
function generateTOTPSecretInner(email: string) {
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

function generateBackupCodesInner(): string[] {
  return Array.from({ length: 8 }, () => {
    const part1 = randomBytes(2).toString('hex')
    const part2 = randomBytes(2).toString('hex')
    return `${part1}-${part2}`
  })
}

/**
 * POST /api/auth/setup-2fa
 * Generates a new TOTP secret and backup codes for the authenticated user.
 * The secret is NOT enabled until verified via /api/auth/verify-2fa.
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const { secret, uri } = await generateTOTPSecretInner(auth.user.email)
    const backupCodes = generateBackupCodesInner()

    // Store secret and backup codes (not yet enabled — user must verify first)
    await db.authUser.update({
      where: { id: auth.user.id },
      data: {
        twoFactorSecret: secret,
        twoFactorBackupCodes: JSON.stringify(backupCodes),
      },
    })

    return NextResponse.json({
      secret,
      uri,
      backupCodes,
      message: 'Scan the QR code with your authenticator app, then verify with a code to enable 2FA.',
    })
  } catch (error) {
    console.error('2FA setup error:', error)
    return NextResponse.json(
      { error: 'Failed to set up 2FA' },
      { status: 500 }
    )
  }
}
