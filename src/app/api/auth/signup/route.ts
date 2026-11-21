import { NextRequest, NextResponse } from 'next/server'
import { db, awaitSchemaSync } from '@/lib/db'
import bcrypt from 'bcryptjs'
import { logSecurityEvent } from '@/lib/security/audit'
import { getClientIp, getClientUA, checkRateLimit } from '@/lib/security/auth-helpers'
import { isDatabaseError } from '@/lib/auth/fallback-users'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { withModuleResilience } from '@/lib/resilience/guard'

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  try {
    // Rate limit: 3 signups per minute per IP
    const rateErr = await checkRateLimit(req, 'auth:signup')
    if (rateErr) return rateErr

    const { email, password, firstName, lastName, avatarUrl, gender } = await req.json()

    if (!email || !password || !firstName || !lastName) {
      return NextResponse.json({ error: 'All fields are required' }, { status: 400 })
    }
    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return NextResponse.json({ error: 'Invalid email format' }, { status: 400 })
    }

    // SECURITY FIX (C-6): super-admin emails bypass ALL role checks app-wide
    // (see lib/auth/super-admins.ts). Allowing them to be claimed through
    // open signup would hand an attacker permanent, irrevocable admin access
    // that cannot even be deactivated. Reject unconditionally — super-admin
    // accounts can only be provisioned by an administrator in the database.
    if (isSuperAdmin(normalizedEmail)) {
      logSecurityEvent({
        type: 'privilege_escalation_attempt', level: 'critical',
        email: normalizedEmail,
        ipAddress: getClientIp(req), userAgent: getClientUA(req),
        path: '/api/auth/signup', method: 'POST',
        details: 'Signup attempt with reserved super-admin email blocked',
      })
      // Actionable message for the legitimate owner: these accounts are
      // pre-provisioned (never self-registered). The email list is already
      // public in the repo, so this leaks nothing to an attacker.
      return NextResponse.json(
        { error: 'This email is reserved and already provisioned — it cannot be self-registered. Use "Sign in" (not "Create account") with your existing password, or register with a different email.' },
        { status: 403 },
      )
    }

    // SECURITY FIX (M-8): password complexity — length plus character classes
    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })
    }
    if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      return NextResponse.json({ error: 'Password must contain at least one letter and one number' }, { status: 400 })
    }

    await awaitSchemaSync().catch(() => {})
    const existing = await db.authUser.findUnique({ where: { email: normalizedEmail } })
    if (existing) {
      return NextResponse.json({ error: 'An account with this email already exists' }, { status: 409 })
    }

    const passwordHash = await bcrypt.hash(password, 12)

    // Whitelist avatar URL — only allow default avatars or empty/null
    const safeAvatarUrl = (avatarUrl && typeof avatarUrl === 'string' && avatarUrl.startsWith('/avatars/'))
      ? avatarUrl
      : null

    // SECURITY FIX (C-6): in production, self-registered accounts start
    // INACTIVE and must be activated by an administrator (User Management).
    // Previously `active: true` — open signup granted immediate login plus
    // authenticated access to role-less endpoints. Non-production keeps
    // auto-activation for demo/preview continuity.
    const isActive = process.env.NODE_ENV !== 'production'

    await db.authUser.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        role: 'staff',
        active: isActive,
        ...(safeAvatarUrl ? { avatarUrl: safeAvatarUrl } : {}),
        ...(gender ? { gender: String(gender).trim() } : {}),
      },
    })

    logSecurityEvent({
      type: 'signup', level: 'info',
      email: normalizedEmail,
      ipAddress: getClientIp(req),
      userAgent: getClientUA(req),
      path: '/api/auth/signup', method: 'POST',
      details: isActive
        ? 'New account created (active — non-production auto-activation)'
        : 'New account created (pending administrator activation)',
    })

    return NextResponse.json(
      {
        message: isActive
          ? 'Account created successfully. You can now sign in.'
          : 'Account created. An administrator will activate your account.',
      },
      { status: 201 },
    )
  } catch (error: unknown) {
    if (isDatabaseError(error)) {
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please try again in a few seconds.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      )
    }
    console.error('Signup error:', error)
    return NextResponse.json({ error: 'Failed to create account' }, { status: 500 })
  }
}
