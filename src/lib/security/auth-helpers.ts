import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { verifyAccessToken } from '@/lib/auth/token'
import { logSecurityEvent } from './audit'
import { rateLimit, RATE_LIMITS } from './rate-limiter'
import { getStore, getStoreSync, authCacheKey, PUBSUB_CHANNELS, type StoreEvent, type SessionInvalidateEvent } from '@/lib/redis'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { trackUserMutation } from './mutation-tracker'
import {
  isSessionExpiredByInactivity,
  expireSessionForInactivity,
  markSessionExpiredByInactivity,
  touchSessionActivity,
  sessionExpiredResponse,
} from './session-timeout'

export type AuthUser = {
  userId: string
  email: string
  role: string
  firstName: string
  lastName: string
}

const ROLE_HIERARCHY: Record<string, number> = {
  admin: 5,
  gm: 4,
  manager: 3,
  supervisor: 2,
  staff: 1,
}

// ─── Pub/Sub listener for cross-instance session invalidation ───

let _pubsubInitialized = false

async function ensurePubSubListener(): Promise<void> {
  if (_pubsubInitialized) return
  _pubsubInitialized = true

  const store = await getStore()
  if (!store.isDistributed) return

  await store.subscribe(PUBSUB_CHANNELS.SESSION_INVALIDATE, (message: string) => {
    try {
      const event: SessionInvalidateEvent = JSON.parse(message)
      if (event.type === 'session:invalidate') {
        invalidateLocalAuthCache(event.userId)
      }
    } catch { /* ignore */ }
  })

  await store.subscribe(PUBSUB_CHANNELS.PERMISSION_CHANGE, (message: string) => {
    try {
      const event: StoreEvent = JSON.parse(message)
      if (event.type === 'permission:change') {
        invalidateLocalAuthCache(event.userId)
      }
    } catch { /* ignore */ }
  })

  await store.subscribe(PUBSUB_CHANNELS.CACHE_CLEAR, (message: string) => {
    try {
      const event: StoreEvent = JSON.parse(message)
      if (event.type === 'cache:clear') {
        invalidateAllLocalAuthCache()
      }
    } catch { /* ignore */ }
  })
}

// ─── Local auth cache (L1 — synchronous, ~1μs) ───────────────

interface CachedAuth {
  user: AuthUser
  expiresAt: number
}

const _localAuthCache = new Map<string, CachedAuth>()
const AUTH_TTL = 120_000 // 120 seconds

function invalidateLocalAuthCache(userId: string): void {
  for (const [key, cached] of _localAuthCache) {
    if (cached.user.userId === userId) {
      _localAuthCache.delete(key)
    }
  }
}

function invalidateAllLocalAuthCache(): void {
  _localAuthCache.clear()
}

export async function broadcastSessionInvalidation(userId: string, reason: string): Promise<void> {
  const store = await getStore()
  if (!store.isDistributed) {
    invalidateLocalAuthCache(userId)
    return
  }
  const event: SessionInvalidateEvent = {
    type: 'session:invalidate', userId, reason, timestamp: Date.now(),
  }
  await store.publish(PUBSUB_CHANNELS.SESSION_INVALIDATE, JSON.stringify(event))
  invalidateLocalAuthCache(userId)
}

// ─── Auth Session ─────────────────────────────────────────────

/**
 * SECURITY FIX (C-1): Auth cache key derived from the FULL token.
 *
 * Previously keyed on `token.substring(0, 32)`. Because every HS256 JWT
 * issued by this app shares the same ~31-char header+payload prefix, that
 * truncated key collapsed the entire user population into ~4 buckets —
 * allowing an attacker to send a garbage token whose prefix matched a
 * recently-authenticated victim and be served THEIR cached identity
 * (before signature verification ever ran). A SHA-256 over the complete
 * token makes collisions cryptographically implausible.
 */
function tokenCacheKey(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Synchronous L1 cache check — returns AuthUser if cached and fresh.
 * This is the HOT PATH: ~1μs, zero async, zero DB, zero network.
 */
function checkL1Cache(cacheKey: string): AuthUser | null {
  const cached = _localAuthCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user
  }
  if (cached) _localAuthCache.delete(cacheKey) // expired
  return null
}

// ─── System-wide session inactivity policy (server-enforced) ─────────────

/**
 * Apply the admin-configured inactivity policy to a user on the request
 * hot path: reject (and fully revoke) sessions idle past the timeout,
 * otherwise touch the user's activity clock. Runs on EVERY authenticated
 * request — L1 cache hit or not — so an idle session dies server-side even
 * while its access token is still cryptographically valid.
 */
async function enforceSessionActivity(
  req: NextRequest,
  user: AuthUser,
): Promise<NextResponse | null> {
  const verdict = await isSessionExpiredByInactivity(user.userId)
  if (verdict.expired) {
    // The FIRST expiry performs the full revocation + audit trail; while the
    // sticky marker is live every subsequent request is a cheap 401 (the
    // refresh tokens are already revoked — no need to re-audit each one).
    const firstExpiry = markSessionExpiredByInactivity(user.userId)
    if (firstExpiry) {
      await expireSessionForInactivity(user, req, verdict.minutes)
    }
    invalidateLocalAuthCache(user.userId)
    return sessionExpiredResponse(verdict.minutes)
  }
  touchSessionActivity(user.userId)
  return null
}

export async function getAuthSession(req: NextRequest): Promise<AuthUser | NextResponse> {
  // Ensure pub/sub listener is set up (non-blocking)
  ensurePubSubListener().catch(() => {})

  const authHeader = req.headers.get('authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const token = authHeader.substring(7).trim()
  if (!token) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const cacheKey = tokenCacheKey(token)

  // L1: Local in-memory cache (SYNCHRONOUS, ~1μs)
  const l1Hit = checkL1Cache(cacheKey)
  if (l1Hit) {
    const activityErr = await enforceSessionActivity(req, l1Hit)
    if (activityErr) return activityErr
    return l1Hit
  }

  // L2: Redis / distributed cache (only if distributed store)
  const syncStore = getStoreSync()
  if (syncStore) {
    // In-memory mode — skip L2, go straight to JWT verify
   } else {
    // Redis mode — check distributed cache
    try {
      const store = await getStore()
      if (store.isDistributed) {
        const redisCached = await store.get(authCacheKey(cacheKey))
        if (redisCached) {
          const parsed: { user: AuthUser; expiresAt: number } = JSON.parse(redisCached)
          if (parsed.expiresAt > Date.now()) {
            _localAuthCache.set(cacheKey, parsed)
            const activityErr = await enforceSessionActivity(req, parsed.user)
            if (activityErr) return activityErr
            return parsed.user
          }
        }
      }
    } catch { /* Redis failure — continue with JWT */ }
  }

  // L3: Full JWT verification (crypto, ~0.5ms)
  const payload = await verifyAccessToken(token)
  if (!payload) {
    const ip = getClientIp(req)
    logSecurityEvent({
      type: 'invalid_token', level: 'warning',
      ipAddress: ip, path: req.nextUrl.pathname, method: req.method,
      details: 'Invalid or expired access token',
    })
    return NextResponse.json({ error: 'Session expired. Please log in again.' }, { status: 401 })
  }

  const user: AuthUser = {
    userId: payload.sub, email: payload.email, role: payload.role,
    firstName: payload.firstName, lastName: payload.lastName,
  }

  // System-wide inactivity policy — server-side source of truth.
  // Reject + revoke idle sessions before the token is cached as valid.
  const activityErr = await enforceSessionActivity(req, user)
  if (activityErr) return activityErr

  const cacheEntry = { user, expiresAt: Date.now() + AUTH_TTL }
  _localAuthCache.set(cacheKey, cacheEntry)

  // Only set Redis cache if distributed
  if (!syncStore) {
    getStore().then(store => {
      if (store.isDistributed) {
        store.set(authCacheKey(cacheKey), JSON.stringify(cacheEntry), Math.ceil(AUTH_TTL / 1000) + 1).catch(() => {})
      }
    }).catch(() => {})
  }

  return user
}

export function requireRole(...roles: string[]) {
  return async (req: NextRequest, user: AuthUser): Promise<NextResponse | null> => {
    // Super admin emails bypass all role checks (centralized config)
    if (user.email && isSuperAdmin(user.email)) {
      return null
    }
    const userLevel = ROLE_HIERARCHY[user.role] ?? 0
    const requiredLevel = Math.min(...roles.map(r => ROLE_HIERARCHY[r] ?? 0))
    if (userLevel < requiredLevel) {
      logSecurityEvent({
        type: 'privilege_escalation_attempt', level: 'warning',
        userId: user.userId, email: user.email,
        ipAddress: getClientIp(req), path: req.nextUrl.pathname, method: req.method,
        details: `User role '${user.role}' attempted to access ${roles.join('/')} endpoint`,
      })
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
    }
    return null
  }
}

// ─── Property access validation (SECURITY FIX H-1) ────────────────────
// The client-controlled `x-property-id` header was previously trusted
// verbatim by every property-scoped query (~330 call sites): ANY staff
// token could read/write guests, folios, payroll, POS and settings of
// EVERY property in the database (cross-tenant IDOR). Enforcement now
// happens centrally in requireAuth:
//   • super-admins and GM+ may target any property (matches the switcher UX)
//   • everyone else is pinned to the primary (first active) property

let _primaryPropertyCache: { id: string | null; expiresAt: number } | null = null

async function getPrimaryPropertyId(): Promise<string | null> {
  if (_primaryPropertyCache && _primaryPropertyCache.expiresAt > Date.now()) {
    return _primaryPropertyCache.id
  }
  try {
    const { db } = await import('@/lib/db')
    const prop = await db.property.findFirst({ where: { active: true }, select: { id: true } })
    _primaryPropertyCache = { id: prop?.id ?? null, expiresAt: Date.now() + 60_000 }
    return prop?.id ?? null
  } catch {
    return null
  }
}

async function validatePropertyAccess(req: NextRequest, user: AuthUser): Promise<NextResponse | null> {
  const headerProp = req.headers.get('x-property-id')
  if (!headerProp) return null // no explicit property → helpers fall back to primary
  if (isSuperAdmin(user.email)) return null
  const userLevel = ROLE_HIERARCHY[user.role] ?? 0
  if (userLevel >= 4) return null // GM+ may switch properties

  const primary = await getPrimaryPropertyId()
  if (!primary) return null // cannot determine yet (bootstrap) — don't lock out
  if (headerProp !== primary) {
    logSecurityEvent({
      type: 'privilege_escalation_attempt', level: 'warning',
      userId: user.userId, email: user.email,
      ipAddress: getClientIp(req), path: req.nextUrl.pathname, method: req.method,
      details: `Cross-property access denied: user of role '${user.role}' targeted property ${headerProp}`,
    })
    return NextResponse.json({ error: 'You do not have access to this property.' }, { status: 403 })
  }
  return null
}

export async function requireAuth(req: NextRequest, requiredRoles?: string[]): Promise<{ user: AuthUser } | NextResponse> {
  const sessionOrError = await getAuthSession(req)
  if (sessionOrError instanceof NextResponse) return sessionOrError

  // Per-user rate limiting — SYNCHRONOUS in in-memory mode
  const isWrite = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)
  const routeGroup = isWrite ? 'api:write' : 'api:read'
  const rateErr = await checkRateLimit(req, routeGroup, `${routeGroup}:${sessionOrError.userId}`)
  if (rateErr) return rateErr

  // SECURITY FIX (H-1): enforce tenant isolation on the x-property-id header
  const propErr = await validatePropertyAccess(req, sessionOrError)
  if (propErr) return propErr

  if (requiredRoles && requiredRoles.length > 0) {
    const roleCheck = await requireRole(...requiredRoles)(req, sessionOrError)
    if (roleCheck) return roleCheck
  }

  // ── User-wise work tracking (no cashier shift required) ──
  // Every authenticated WRITE by every user in every module is recorded
  // in the ActivityLog (fire-and-forget, deduped). Powers the Operations
  // module's per-user work records and cross-module sync visibility.
  if (isWrite) {
    trackUserMutation(req, sessionOrError)
  }

  return { user: sessionOrError }
}

export function getClientIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? req.headers.get('x-real-ip')
    ?? 'unknown'
}

// ─── Internal service auth (microservices platform) ────────────────────
//
// Server-to-server guard for the platform's mini-services. The report
// service (and any future service) calls whitelisted internal endpoints
// (e.g. POST /api/microservices/data) with the shared
// REALTIME_INTERNAL_SECRET (falling back to JWT_SECRET) — the SAME secret
// the realtime bus uses for /broadcast. Timing-safe comparison; requests
// from the internet without the secret are rejected with 401 and logged.

export function requireInternalSecret(req: NextRequest): NextResponse | null {
  const secret = process.env.REALTIME_INTERNAL_SECRET || process.env.JWT_SECRET || ''
  const provided = req.headers.get('x-internal-secret') || ''

  if (!secret || provided.length !== secret.length) {
    void logSecurityEvent({
      type: 'auth_failure',
      level: 'warning',
      ipAddress: getClientIp(req),
      path: req.nextUrl.pathname,
      method: req.method,
      details: 'Internal-secret guard rejected a request (missing/mismatched X-Internal-Secret)',
    })
    return NextResponse.json(
      { error: 'Internal service secret required' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  // timing-safe equality on equal-length strings
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(secret).digest()
  if (!a.equals(b)) {
    void logSecurityEvent({
      type: 'auth_failure',
      level: 'warning',
      ipAddress: getClientIp(req),
      path: req.nextUrl.pathname,
      method: req.method,
      details: 'Internal-secret guard rejected a request (invalid X-Internal-Secret)',
    })
    return NextResponse.json(
      { error: 'Internal service secret required' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  return null
}

export function getClientUA(req: NextRequest): string {
  return req.headers.get('user-agent') ?? 'unknown'
}

/**
 * Check rate limit — async to support both in-memory (sync) and Redis (async) modes.
 * Returns NextResponse(429) if rate limited, or null if allowed.
 *
 * IMPORTANT: This function MUST be awaited. Previously it returned null for
 * Redis results without awaiting, which completely bypassed Redis rate limiting.
 */
export async function checkRateLimit(
  req: NextRequest,
  routeGroup: string,
  key?: string,
): Promise<NextResponse | null> {
  const config = RATE_LIMITS[routeGroup]
  if (!config) return null

  const rateKey = key ?? `${routeGroup}:${getClientIp(req)}`
  const result = await rateLimit(rateKey, config)

  // Both in-memory and Redis results are now properly awaited
  if (!result.success) {
    const retryAfterSec = Math.ceil((result.retryAfterMs ?? 60_000) / 1000)
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.', retryAfter: retryAfterSec },
      {
        status: 429,
        headers: {
          'Retry-After': String(retryAfterSec),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
        },
      },
    )
  }

  return null
}
