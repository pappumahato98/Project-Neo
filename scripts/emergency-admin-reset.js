#!/usr/bin/env node
/**
 * emergency-admin-reset.js — ONE-TIME admin password recovery (2026-11-02).
 *
 * CONTEXT: admin@meridian.com (admin-001) on the Render production DB had
 * its password changed on 2026-11-01 14:51 UTC from an Android device
 * (Profile → Change Password) and the new password was forgotten. Email
 * reset is impossible (SMTP not configured on Render), no other admin
 * exists, and super-admin accounts were never seeded into that database.
 *
 * This script runs once as part of `npm start` on Render and resets the
 * admin-001 password back to the seed default. It is SELF-DISARMING:
 * after a successful run it writes a SecurityEvent marker, and every
 * subsequent boot (this script runs on each start) sees the marker and
 * skips — so a later user password change is never clobbered.
 *
 * Non-blocking: any failure is logged and swallowed so the app still boots.
 */

const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')

const MARKER_TYPE = 'emergency_admin_reset_20261102'
const ADMIN_ID = 'admin-001'
const NEW_PASSWORD = process.env.EMERGENCY_ADMIN_PASSWORD || 'admin123'

async function main() {
  const db = new PrismaClient()

  try {
    // ── Self-disarm: already ran? ──────────────────────────────
    const done = await db.securityEvent.findFirst({
      where: { type: MARKER_TYPE },
      select: { id: true },
    })
    if (done) {
      console.log('[emergency-reset] marker present — skipping')
      return
    }

    // ── Locate the admin account ───────────────────────────────
    const user = await db.authUser.findUnique({
      where: { id: ADMIN_ID },
      select: { id: true, email: true, active: true },
    })
    if (!user) {
      console.log('[emergency-reset] admin-001 not found — skipping')
      return
    }

    // ── Reset password to the seed default ─────────────────────
    const passwordHash = await bcrypt.hash(NEW_PASSWORD, 12)
    await db.authUser.update({
      where: { id: ADMIN_ID },
      data: { passwordHash, active: true },
    })

    // Revoke all refresh tokens (force fresh logins everywhere)
    await db.refreshToken
      .deleteMany({ where: { userId: ADMIN_ID } })
      .catch(() => {})

    // Invalidate any pending reset tokens for the account
    await db.passwordReset
      .deleteMany({ where: { userId: ADMIN_ID, usedAt: null } })
      .catch(() => {})

    // ── Write the disarm marker + audit trail ──────────────────
    await db.securityEvent.create({
      data: {
        type: MARKER_TYPE,
        level: 'critical',
        userId: ADMIN_ID,
        email: user.email,
        path: '/scripts/emergency-admin-reset',
        method: 'BOOT',
        details:
          'EMERGENCY RECOVERY: admin password reset to seed default. ' +
          'Background: password was changed 2026-11-01 14:51 UTC from an ' +
          'Android device and forgotten; SMTP not configured so email reset ' +
          'was impossible; no second admin existed on this database. ' +
          'One-time, self-disarming (this marker).',
      },
    })

    console.log(
      `[emergency-reset] ✅ ${user.email} password reset to the seed default ` +
        `(EMERGENCY_ADMIN_PASSWORD env override not set or ignored after first run). ` +
        'Change it immediately after logging in.',
    )
  } catch (err) {
    // NEVER block app startup
    console.error('[emergency-reset] non-blocking failure:', err && err.message ? err.message : err)
  } finally {
    await db.$disconnect().catch(() => {})
  }
}

main()
