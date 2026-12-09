import { db } from '@/lib/db'
import { generateRefreshToken, getRefreshTokenExpiry } from './token'
import { logSecurityEvent } from '@/lib/security/audit'

export interface RotationResult {
  newRaw: string
  newHash: string
  userId: string
}

export interface ReplayDetectedResult {
  replayDetected: true
  userId: string
}

/**
 * How long after a token was replaced a re-presentation of the OLD token is
 * treated as a racing/aborted page load rather than a replay attack.
 *
 * WHY THIS EXISTS: the app silent-refreshes on every page load, and every
 * refresh ROTATES the cookie. When the user reloads while a rotation
 * response is still in flight (fast double-refresh, slow cold start), the
 * browser aborts the request — the server has already committed the
 * rotation, but the new cookie never reaches the browser. The next reload
 * presents the old cookie, which now has `replacedBy` set. Without a grace
 * window that read as REPLAY → the entire token family was revoked → the
 * user was automatically logged out after refreshing 2+ times.
 *
 * The grace check uses the IMMEDIATE successor's createdAt (the moment
 * this token was replaced), not the family head's — an active session
 * rotates on every page load, so the head is always seconds old and would
 * disable replay detection entirely. A stolen cookie replayed minutes or
 * hours later still trips the family revocation.
 */
const REPLAY_GRACE_MS = 60_000

/**
 * Rotate a refresh token with family-based replay detection.
 *
 * Algorithm:
 * 1. Find token record by hash
 * 2. If token.replacedBy is set:
 *    a. If it was replaced within REPLAY_GRACE_MS and the successor is
 *       still alive → benign rotation race (aborted reload): rotate the
 *       family HEAD and hand out a fresh token — the session survives.
 *    b. Otherwise → REPLAY ATTACK: revoke ALL tokens in the family,
 *       log a critical event, force re-login.
 * 3. If valid: mark old as replaced, create new with same familyId.
 */
export async function rotateRefreshToken(
  oldTokenHash: string,
  req: { headers: { get(name: string): string | null }; nextUrl: { pathname: string }; method: string },
): Promise<RotationResult | ReplayDetectedResult> {
  // 1. Find the old token
  const oldToken = await db.refreshToken.findUnique({
    where: { tokenHash: oldTokenHash },
  })

  if (!oldToken) {
    throw new Error('Refresh token not found')
  }

  // 2. Replay detection: if this token was already replaced, it's a reuse
  if (oldToken.replacedBy) {
    // ── Benign-race grace window ────────────────────────────────────────
    // Was THIS token replaced just now, and is its successor still alive?
    // That is the signature of a page reload that aborted the in-flight
    // rotation response — the browser kept the old cookie. Heal it by
    // rotating from the family head instead of revoking the family.
    const successor = await db.refreshToken.findUnique({
      where: { tokenHash: oldToken.replacedBy },
    })
    const successorAlive =
      successor && !successor.revokedAt && successor.expiresAt.getTime() > Date.now()
    const withinGrace =
      successor && Date.now() - successor.createdAt.getTime() < REPLAY_GRACE_MS

    if (successorAlive && withinGrace) {
      const healed = await rotateFamilyHead(oldToken, req, {
        reason: 'Rotation race healed (page reload aborted the in-flight refresh response)',
      })
      if (healed) return healed
      // No live head found (concurrent revocation?) → fall through to the
      // replay handling below.
    }

    // ── REPLAY ATTACK DETECTED — revoke entire token family ─────────────
    await db.refreshToken.updateMany({
      where: { tokenFamilyId: oldToken.tokenFamilyId },
      data: { revokedAt: new Date() },
    })

    logSecurityEvent({
      type: 'token_replay_detected',
      level: 'critical',
      userId: oldToken.userId,
      ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown',
      userAgent: req.headers.get('user-agent') ?? 'unknown',
      path: req.nextUrl.pathname,
      method: req.method,
      details: `Token reuse detected in family ${oldToken.tokenFamilyId}. Entire family revoked.`,
    })

    return { replayDetected: true, userId: oldToken.userId }
  }

  // 3. Generate new token
  const { raw: newRaw, hash: newHash } = generateRefreshToken()

  // 4. Mark old token as replaced
  await db.refreshToken.update({
    where: { tokenHash: oldTokenHash },
    data: { replacedBy: newHash },
  })

  // 5. Create new token in same family
  await db.refreshToken.create({
    data: {
      tokenHash: newHash,
      userId: oldToken.userId,
      tokenFamilyId: oldToken.tokenFamilyId,
      userAgent: req.headers.get('user-agent') ?? 'unknown',
      ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown',
      expiresAt: getRefreshTokenExpiry(),
    },
  })

  return { newRaw, newHash, userId: oldToken.userId }
}

/**
 * Rotate from the newest live token of the family (the head). Used by the
 * grace path: the presented token is stale, but the session itself is
 * alive — the user gets a fresh cookie and stays logged in.
 */
async function rotateFamilyHead(
  staleToken: { userId: string; tokenFamilyId: string },
  req: { headers: { get(name: string): string | null }; nextUrl: { pathname: string }; method: string },
  opts: { reason: string },
): Promise<RotationResult | null> {
  const head = await db.refreshToken.findFirst({
    where: {
      tokenFamilyId: staleToken.tokenFamilyId,
      revokedAt: null,
      replacedBy: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  })
  if (!head) return null

  const { raw: newRaw, hash: newHash } = generateRefreshToken()

  await db.refreshToken.update({
    where: { tokenHash: head.tokenHash },
    data: { replacedBy: newHash },
  })

  await db.refreshToken.create({
    data: {
      tokenHash: newHash,
      userId: head.userId,
      tokenFamilyId: head.tokenFamilyId,
      userAgent: req.headers.get('user-agent') ?? 'unknown',
      ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown',
      expiresAt: getRefreshTokenExpiry(),
    },
  })

  logSecurityEvent({
    type: 'token_race_healed',
    level: 'info',
    userId: head.userId,
    ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown',
    userAgent: req.headers.get('user-agent') ?? 'unknown',
    path: req.nextUrl.pathname,
    method: req.method,
    details: opts.reason + ` — family ${head.tokenFamilyId} rotated from its head instead of being revoked.`,
  })

  return { newRaw, newHash, userId: head.userId }
}
