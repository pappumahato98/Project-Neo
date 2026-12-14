/**
 * System-wide session inactivity timeout — SERVER-ENFORCED.
 *
 * The admin decides how many minutes of inactivity expire a session
 * (Admin Panel → Security → "Session Timeout (Inactivity)"). The policy is
 * stored in SystemSetting (`session.timeout_minutes`, category "security")
 * and applied to EVERY user on EVERY authenticated request:
 *
 *   1. `getAuthSession()` (src/lib/security/auth-helpers.ts) touches the
 *      user's last-activity clock on each authenticated API request and
 *      REJECTS the request (401 SESSION_EXPIRED_INACTIVITY) once the user
 *      has been idle longer than the policy — the user's refresh tokens are
 *      revoked, so the silent-refresh path cannot resurrect the session.
 *   2. `/api/auth/refresh` enforces the same idle window (without touching
 *      it — a token refresh is not user activity) and rejects expired
 *      sessions before rotating.
 *   3. `/api/auth/login` seeds the clock so the window starts at sign-in.
 *
 * The activity clock is an in-memory Map (single server process, microsecond
 * lookups — no DB write per request). A server restart simply grants every
 * signed-in user a fresh window, which is standard behavior.
 */

import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { logSecurityEvent } from './audit'

// ─── Policy storage ──────────────────────────────────────────────

/** SystemSetting key — minutes of inactivity before a session expires. */
export const SESSION_TIMEOUT_KEY = 'session.timeout_minutes'

/** Default policy when no setting exists yet. */
export const DEFAULT_SESSION_TIMEOUT_MINUTES = 30

/** Allowed range for the admin-configured value. 0 = "never expire". */
export const SESSION_TIMEOUT_MIN = 0
export const SESSION_TIMEOUT_MAX = 1440 // 24h

/**
 * MINIMUM non-zero idle timeout the policy accepts.
 *
 * Production incident (Dec 2025): the stored policy was set to 1 minute via
 * the admin panel. Any user idle for >60s — reading a screen, thinking,
 * switching tabs — had ALL their refresh tokens revoked server-side, so the
 * next page refresh's silent-refresh 401'd and auto-logged them out. It
 * looked exactly like "refreshing the page signs me out".
 *
 * Values 1-4 minutes are therefore treated as misconfiguration on READ
 * (fall back to the default) and REJECTED on WRITE. 0 (never expire) stays
 * a legitimate explicit choice.
 */
export const SESSION_TIMEOUT_FLOOR_MINUTES = 5

/** Legacy property id used by the original seeded databases. */
const LEGACY_PROPERTY_ID = 'prop-001'

export interface SessionTimeoutInfo {
  /** minutes of inactivity before expiry; 0 = never */
  minutes: number
  isDefault: boolean
  updatedAt: string | null
  updatedBy: string | null
}

// ─── Policy property resolution ────────────────────────────────
// SystemSetting.propertyId is a REQUIRED foreign key → Property.
// Hard-coding "prop-001" crashes every admin save on databases whose
// Property rows use other ids (observed in production: Postgres 23503 /
// Prisma P2003 — "Key (propertyId)=(prop-001) is not present in table
// \"Property\""). The policy is system-wide, so we anchor it to ONE
// deterministic property:
//   1. the legacy "prop-001" when it exists (seeded dev/demo databases
//      keep working, and previously saved policy rows stay where they
//      are — reads and writes resolve the same id),
//   2. else the first ACTIVE property (deterministic order),
//   3. else any first property,
//   4. else null — no property yet: reads fall back to the default,
//      writes fail with a clear message instead of an FK crash.
let _policyPropertyCache: { id: string | null; at: number } | null = null
const POLICY_PROPERTY_TTL = 30_000

/** Resolve the property the system-wide policy is stored under. */
export async function resolvePolicyPropertyId(fresh = false): Promise<string | null> {
  if (!fresh && _policyPropertyCache && Date.now() - _policyPropertyCache.at < POLICY_PROPERTY_TTL) {
    return _policyPropertyCache.id
  }
  let id: string | null = null
  try {
    id =
      (
        await db.property.findUnique({
          where: { id: LEGACY_PROPERTY_ID },
          select: { id: true },
        })
      )?.id ??
      (
        await db.property.findFirst({
          where: { active: true },
          select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      )?.id ??
      (
        await db.property.findFirst({
          select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      )?.id ??
      null
  } catch {
    id = null // DB unreachable — reads must never crash the request
  }
  _policyPropertyCache = { id, at: Date.now() }
  return id
}

// ─── Policy read (60s cache) ─────────────────────────────────

let _policyCache: { minutes: number; expiresAt: number } | null = null

/** Bust the policy cache after an admin updates the setting. */
export function resetSessionTimeoutCache(): void {
  _policyCache = null
  _policyPropertyCache = null
}

/**
 * Current system-wide session timeout in MINUTES (0 = never expire).
 * Reads SystemSetting with a 60-second cache — cheap enough for the
 * per-request hot path while picking up admin changes within a minute
 * (set-session-timeout busts the cache immediately for the same server).
 */
export async function getSessionTimeoutMinutes(): Promise<number> {
  if (_policyCache && _policyCache.expiresAt > Date.now()) {
    return _policyCache.minutes
  }
  try {
    const propertyId = await resolvePolicyPropertyId()
    const row = propertyId
      ? await db.systemSetting.findFirst({
          where: { key: SESSION_TIMEOUT_KEY, propertyId },
          select: { value: true },
        })
      : null
    const parsed = row ? parseInt(row.value, 10) : NaN
    let minutes: number
    if (!Number.isFinite(parsed)) {
      minutes = DEFAULT_SESSION_TIMEOUT_MINUTES
    } else if (parsed === 0) {
      minutes = 0 // "never expire" — legitimate explicit choice
    } else if (parsed < SESSION_TIMEOUT_FLOOR_MINUTES) {
      // Stored misconfiguration (e.g. 1 minute): a sub-floor idle window
      // logs users out mid-thought and masquerades as "refresh = logout".
      // Fall back to the default instead of enforcing it.
      warnSubFloorPolicy(parsed)
      minutes = DEFAULT_SESSION_TIMEOUT_MINUTES
    } else {
      minutes = Math.min(parsed, SESSION_TIMEOUT_MAX)
    }
    _policyCache = { minutes, expiresAt: Date.now() + 60_000 }
    return minutes
  } catch {
    return DEFAULT_SESSION_TIMEOUT_MINUTES
  }
}

let _subFloorPolicyWarned = false
function warnSubFloorPolicy(stored: number): void {
  if (_subFloorPolicyWarned) return
  _subFloorPolicyWarned = true
  console.warn(
    `[session-timeout] Stored policy is ${stored} minute(s) — below the ` +
    `${SESSION_TIMEOUT_FLOOR_MINUTES}-minute floor. Treating it as the default ` +
    `(${DEFAULT_SESSION_TIMEOUT_MINUTES} min). Re-set the policy in ` +
    `Admin → Security to a value of 0 (never) or ≥${SESSION_TIMEOUT_FLOOR_MINUTES} minutes.`,
  )
}

/** Full policy row for the admin UI (never cached). */
export async function getSessionTimeoutInfo(): Promise<SessionTimeoutInfo> {
  try {
    const propertyId = await resolvePolicyPropertyId()
    const row = propertyId
      ? await db.systemSetting.findFirst({
          where: { key: SESSION_TIMEOUT_KEY, propertyId },
          select: { value: true, updatedAt: true, description: true },
        })
      : null
    const parsed = row ? parseInt(row.value, 10) : NaN
    // "…Last set by NAME" is stored in the description on every save
    const who = row?.description?.match(/Last set by (.+)$/)?.[1] ?? null
    // Report the EFFECTIVE policy: a stored sub-floor value is treated as
    // the default on read (see getSessionTimeoutMinutes), so the admin UI
    // must never display "1 minute" while the server enforces 30.
    const effective =
      !Number.isFinite(parsed)
        ? DEFAULT_SESSION_TIMEOUT_MINUTES
        : parsed === 0
          ? 0
          : parsed < SESSION_TIMEOUT_FLOOR_MINUTES
            ? DEFAULT_SESSION_TIMEOUT_MINUTES
            : Math.min(parsed, SESSION_TIMEOUT_MAX)
    return {
      minutes: effective,
      isDefault: !row || !Number.isFinite(parsed) || parsed < SESSION_TIMEOUT_FLOOR_MINUTES,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
      updatedBy: who,
    }
  } catch {
    return {
      minutes: DEFAULT_SESSION_TIMEOUT_MINUTES,
      isDefault: true,
      updatedAt: null,
      updatedBy: null,
    }
  }
}

/** Admin action: persist a new timeout (minutes) + audit trail. */
export async function setSessionTimeoutMinutes(
  minutes: number,
  by: { userId: string; name: string },
): Promise<SessionTimeoutInfo> {
  if (
    !Number.isFinite(minutes) ||
    minutes < 0 ||
    minutes > SESSION_TIMEOUT_MAX ||
    (minutes !== 0 && minutes < SESSION_TIMEOUT_FLOOR_MINUTES)
  ) {
    throw new Error(
      `Session timeout must be 0 (never expire) or between ` +
      `${SESSION_TIMEOUT_FLOOR_MINUTES} and ${SESSION_TIMEOUT_MAX} minutes — ` +
      `values below ${SESSION_TIMEOUT_FLOOR_MINUTES} minutes log users out mid-screen-read ` +
      `and masquerade as a "refresh signs me out" bug.`,
    )
  }
  const clamped = Math.round(minutes)

  // Resolve FRESH (bypass the 30s property cache) so a save works
  // immediately after properties are provisioned/changed.
  const propertyId = await resolvePolicyPropertyId(true)
  if (!propertyId) {
    throw new Error(
      'No property exists yet — create a property before saving the session timeout policy.',
    )
  }

  const description = `Minutes of inactivity before a session expires system-wide. Last set by ${by.name}`

  // findFirst + update/create instead of upsert: avoids PostgreSQL
  // ON CONFLICT errors when the @@unique([key, propertyId]) index has
  // not been created in the database yet (same convention as
  // /api/settings and /api/admin/staff-permissions).
  const existing = await db.systemSetting.findFirst({
    where: { key: SESSION_TIMEOUT_KEY, propertyId },
    select: { id: true },
  })
  if (existing) {
    await db.systemSetting.update({
      where: { id: existing.id },
      data: { value: String(clamped), type: 'number', description },
    })
  } else {
    await db.systemSetting.create({
      data: {
        propertyId,
        category: 'security',
        key: SESSION_TIMEOUT_KEY,
        value: String(clamped),
        type: 'number',
        description,
      },
    })
  }

  resetSessionTimeoutCache()
  return getSessionTimeoutInfo()
}

// ─── Activity clock (in-memory) ─────────────────────────────────

// The clock lives on globalThis: in Next.js dev, each route handler module
// gets its OWN instance of this lib (per-route compilation contexts), so a
// module-local Map would fork the clock per route — a login that re-seeds
// the clock in /api/auth/login's context would never clear the sticky
// expiry marker living in /api/pos/menu's context, wedging that route's
// 401 SESSION_EXPIRED_INACTIVITY until a server restart. Hoisting to
// globalThis gives every compilation context the SAME clock + marker.
type SessionClockStore = {
  __posSessionClock?: {
    lastActivity: Map<string, number>
    inactivityExpiredAt: Map<string, number>
  }
}

function getClockStore() {
  const g = globalThis as typeof globalThis & SessionClockStore
  if (!g.__posSessionClock) {
    g.__posSessionClock = {
      lastActivity: new Map<string, number>(),
      inactivityExpiredAt: new Map<string, number>(),
    }
  }
  return g.__posSessionClock
}

/** userId → last activity timestamp (ms). Touched by authenticated requests. */
function _lastActivityMap(): Map<string, number> {
  return getClockStore().lastActivity
}

function _inactivityExpiredAtMap(): Map<string, number> {
  return getClockStore().inactivityExpiredAt
}

/**
 * userId → timestamp of the inactivity expiry (ms). STICKY until the user
 * signs in again.
 *
 * Why sticky: expiring a session revokes its refresh tokens, but the access
 * token is a self-contained JWT that stays cryptographically valid for the
 * rest of its TTL. Without this marker, the very NEXT request with that
 * access token finds no clock entry ("unknown clock — seed it"), re-seeds
 * the activity clock and sails through — resurrecting the revoked session
 * for up to ACCESS_TOKEN_TTL (observed in production verification: session
 * expired + revoked at T, module_view logged successfully at T+100ms).
 * With the marker, every request from an inactivity-expired session keeps
 * getting 401 SESSION_EXPIRED_INACTIVITY until the user logs in again
 * (login re-seeds the clock and clears the marker).
 */

/** How long an expiry marker stays authoritative. The access token is dead
 * long before this; the bound just keeps memory tidy across weeks. */
const EXPIRY_MARKER_TTL_MS = 24 * 60 * 60 * 1000

/** Idle-out users from the clock (logout, admin force-terminate…). */
export function clearSessionActivity(userId: string): void {
  _lastActivityMap().delete(userId)
  _inactivityExpiredAtMap().delete(userId)
}

/** Record user activity (an authenticated API request just happened). */
export function touchSessionActivity(userId: string): void {
  _lastActivityMap().set(userId, Date.now())
  // A live request clears any stale expiry marker — this only happens on
  // login (which re-seeds the clock) or after a not-expired verdict, so it
  // can never resurrect a session the policy just revoked.
  _inactivityExpiredAtMap().delete(userId)
}

/**
 * Mark the user as inactivity-expired. Returns TRUE the first time (the
 * caller performs the revocation + audit trail exactly once); FALSE on every
 * subsequent call while the marker is live (the session is already dead —
 * the caller just returns the 401 without re-auditing).
 */
export function markSessionExpiredByInactivity(userId: string): boolean {
  const existing = _inactivityExpiredAtMap().get(userId)
  const now = Date.now()
  if (existing !== undefined && now - existing < EXPIRY_MARKER_TTL_MS) {
    return false // already expired (and already audited)
  }
  _inactivityExpiredAtMap().set(userId, now)
  return true
}

/**
 * Milliseconds since the user's last recorded activity.
 * `null` when no activity is known (first request after a server restart) —
 * callers treat that as "cannot judge yet" and seed the clock.
 */
export function getSessionIdleMs(userId: string): number | null {
  const expiredAt = _inactivityExpiredAtMap().get(userId)
  if (expiredAt !== undefined) {
    if (Date.now() - expiredAt >= EXPIRY_MARKER_TTL_MS) {
      _inactivityExpiredAtMap().delete(userId) // stale bound — re-evaluate normally
    } else {
      return Number.MAX_SAFE_INTEGER // sticky: always past any timeout
    }
  }
  const last = _lastActivityMap().get(userId)
  if (last === undefined) return null
  return Date.now() - last
}

/**
 * Has this user been idle past the system-wide timeout?
 * (0-minute policy = never expire.)
 */
export async function isSessionExpiredByInactivity(userId: string): Promise<
  { expired: false } | { expired: true; minutes: number; idleMs: number }
> {
  const minutes = await getSessionTimeoutMinutes()
  if (minutes <= 0) return { expired: false }
  const idleMs = getSessionIdleMs(userId)
  if (idleMs === null) return { expired: false } // unknown clock — seed it via touch
  const timeoutMs = minutes * 60_000
  if (idleMs > timeoutMs) return { expired: true, minutes, idleMs }
  return { expired: false }
}

// ─── Expiry action (revoke + audit) ──────────────────────────────

export const SESSION_EXPIRED_CODE = 'SESSION_EXPIRED_INACTIVITY'

/**
 * Enforce expiry: revoke every refresh token for the user (the silent
 * refresh path dies with the session), drop the activity clock, and write
 * the full audit trail (who / when / why — security event + activity log).
 *
 * The CALLER invalidates its auth caches (kept out of this module to avoid
 * a circular import with auth-helpers).
 */
export async function expireSessionForInactivity(
  user: { userId: string; email: string; firstName: string; lastName: string },
  req: NextRequest,
  minutes: number,
): Promise<void> {
  // 0. Sticky marker FIRST — see the expiry marker above. The session must
  //    stay dead for the remaining life of its access token.
  markSessionExpiredByInactivity(user.userId)

  // 1. Revoke all live refresh tokens — the session cannot come back.
  try {
    await db.refreshToken.updateMany({
      where: { userId: user.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  } catch { /* DB unavailable — the 401 still stops this request */ }

  // 2. Drop the local activity clock (keep the sticky expiry marker —
  //    it is what keeps this session dead for the access token's
  //    remaining lifetime).
  _lastActivityMap().delete(user.userId)

  const name = `${user.firstName} ${user.lastName}`.trim() || user.email
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? req.headers.get('x-real-ip')
    ?? 'unknown'

  // 3. Security event (server-side audit).
  logSecurityEvent({
    type: 'session_expired', level: 'info',
    userId: user.userId, email: user.email,
    ipAddress: ip,
    userAgent: req.headers.get('user-agent') ?? 'unknown',
    path: req.nextUrl.pathname, method: req.method,
    details: `Session expired after ${minutes} minutes of inactivity (system policy)`,
  })

  // 4. Activity log entry (user + date & time — feeds the audit reports).
  try {
    const firstProperty = await db.property.findFirst({
      where: { active: true },
      select: { id: true },
    })
    await db.activityLog.create({
      data: {
        userId: user.userId,
        userName: name,
        action: 'session_expired_inactivity',
        module: 'Auth',
        details: `Session expired after ${minutes} minutes of inactivity (system policy)`,
        ipAddress: ip,
        ...(firstProperty?.id ? { propertyId: firstProperty.id } : {}),
      },
    })
  } catch { /* logging must never break the 401 */ }
}

/**
 * Standard 401 body for an inactivity-expired session.
 * `code` lets the client show the precise "expired due to inactivity"
 * message in the Session Expired dialog.
 */
export function sessionExpiredResponse(minutes: number): NextResponse {
  return NextResponse.json(
    {
      error: `Your session expired after ${minutes} minutes of inactivity. Please log in again.`,
      code: SESSION_EXPIRED_CODE,
    },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  )
}
