/**
 * JWT Access Token + Refresh Token utilities.
 *
 * Access Token:  Short-lived (15 min), signed with HS256.
 *   Payload: { sub, email, role, firstName, lastName, jti }
 *   Sent via Authorization: Bearer header.
 *
 * Refresh Token: Opaque (64 random bytes), stored as SHA-256 hash in DB.
 *   Sent via httpOnly Secure SameSite=Lax cookie.
 *   TTL: 7 days.
 */

import { SignJWT, jwtVerify } from 'jose'
import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'fs'
import { dirname, join } from 'path'

// ─── Config ──────────────────────────────────────────────────────

// SECURITY FIX: no committed default secret.
//   production  → JWT_SECRET env var is REQUIRED (fail closed below).
//   development → if JWT_SECRET is unset, a strong random secret is generated
//                 once per installation and persisted to `db/.dev-jwt-secret`
//                 (gitignored). It is never committed and never guessable.
//                 Sessions survive restarts; removing the file re-keys dev.
function resolveJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET
  if (envSecret && envSecret.length >= 16 && envSecret !== 'change-me-to-a-long-random-secret-in-production') {
    return envSecret
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL: JWT_SECRET environment variable is not set. ' +
      'Refusing to start with an unset secret in production. ' +
      'Set JWT_SECRET to a cryptographically random string (≥32 chars).'
    )
  }
  // Dev-only persisted random secret (see .gitignore → db/.dev-jwt-secret)
  const secretPath = join(process.cwd(), 'db', '.dev-jwt-secret')
  try {
    if (existsSync(secretPath)) {
      const stored = readFileSync(secretPath, 'utf8').trim()
      if (stored.length >= 64) {
        if (!envSecret) {
          console.warn('[auth] ⚠️  JWT_SECRET not set — using per-installation dev secret (db/.dev-jwt-secret). Set JWT_SECRET for shared dev environments.')
        }
        return stored
      }
    }
    const generated = randomBytes(48).toString('hex')
    mkdirSync(dirname(secretPath), { recursive: true })
    writeFileSync(secretPath, generated + '\n', { mode: 0o600 })
    try { chmodSync(secretPath, 0o600) } catch { /* Windows */ }
    console.warn('[auth] ⚠️  JWT_SECRET not set — generated a per-installation dev secret at db/.dev-jwt-secret (gitignored).')
    return generated
  } catch {
    // Filesystem unavailable (edge runtime, read-only fs) → ephemeral random secret.
    // Tokens will not survive restarts, but never fall back to a committed default.
    console.warn('[auth] ⚠️  JWT_SECRET not set and dev secret file unavailable — using ephemeral random secret.')
    return randomBytes(48).toString('hex')
  }
}

const _jwtSecretRaw = resolveJwtSecret()

/**
 * The effective JWT signing secret (env JWT_SECRET, or the per-installation
 * dev secret file in development).
 *
 * Shared with the mini-service mesh callers (microservices platform,
 * notify-hub, realtime-broadcast) so the app and the services ALWAYS
 * converge on one secret: the services mirror this exact resolution chain
 * in mini-services/_shared/env.ts. When the two sides diverged (e.g. a
 * sandbox boot that regenerates .env), every internal service call was
 * rejected with 401 and the bus sealed itself — this export is the
 * single source of truth that prevents that.
 *
 * NOTE: for service-to-service calls prefer REALTIME_INTERNAL_SECRET when
 * it is set; callers do `process.env.REALTIME_INTERNAL_SECRET || getSigningSecret()`.
 */
export function getSigningSecret(): string {
  return _jwtSecretRaw
}

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error(
    'FATAL: JWT_SECRET environment variable is not set. ' +
    'Refusing to start with an unset secret in production. ' +
    'Set JWT_SECRET to a cryptographically random string (≥32 chars).'
  )
}
if (!process.env.JWT_SECRET) {
  console.warn('[auth] ⚠️  JWT_SECRET not set — using a generated per-installation dev secret. Set JWT_SECRET in production!')
}
const JWT_SECRET = new TextEncoder().encode(_jwtSecretRaw)

const ACCESS_TOKEN_TTL = '15m'       // Access token expires in 15 minutes
const REFRESH_TOKEN_BYTES = 64        // 512-bit random token
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export type JwtPayload = {
  sub: string        // userId
  email: string
  role: string
  firstName: string
  lastName: string
  jti: string        // JWT ID (unique per token)
}

// ─── Access Token ────────────────────────────────────────────────

/**
 * Sign a new access token.
 * Returns the encoded JWT string.
 */
export async function signAccessToken(user: {
  id: string; email: string; role: string; firstName: string; lastName: string
}): Promise<string> {
  const jti = crypto.randomUUID()
  return new SignJWT({
    sub: user.id,
    email: user.email,
    role: user.role,
    firstName: user.firstName,
    lastName: user.lastName,
    jti,
  } as JwtPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .setIssuer('meridian-pms')
    .sign(JWT_SECRET)
}

/**
 * Verify and decode an access token.
 * Returns the payload if valid, or null if expired/invalid.
 */
export async function verifyAccessToken(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET, {
      issuer: 'meridian-pms',
    })
    // Defense-in-depth: access tokens must never carry the 2FA-pending purpose
    if ((payload as Record<string, unknown>).purpose === '2fa_pending') return null
    return payload as unknown as JwtPayload
  } catch {
    return null
  }
}

// ─── 2FA Pending Token ──────────────────────────────────────────
//
// SECURITY: After a successful password check on a 2FA-enabled account,
// the login route issues ONLY this short-lived pending token — never a
// real access token. The real session is minted exclusively by
// /api/auth/verify-2fa after the TOTP/backup code validates.
// Purpose-binding prevents a pending token from ever being accepted
// as an Authorization Bearer credential.

const TWO_FACTOR_PENDING_TTL = '5m'

export type TwoFactorPendingPayload = {
  sub: string // userId
  email: string
}

export async function signTwoFactorPendingToken(user: { id: string; email: string }): Promise<string> {
  return new SignJWT({
    sub: user.id,
    email: user.email,
    purpose: '2fa_pending',
  } as Record<string, unknown>)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(TWO_FACTOR_PENDING_TTL)
    .setIssuer('meridian-pms')
    .setJti(crypto.randomUUID())
    .sign(JWT_SECRET)
}

export async function verifyTwoFactorPendingToken(token: string): Promise<TwoFactorPendingPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET, { issuer: 'meridian-pms' })
    if ((payload as Record<string, unknown>).purpose !== '2fa_pending') return null
    if (typeof payload.sub !== 'string' || !payload.sub) return null
    return { sub: payload.sub, email: String(payload.email ?? '') }
  } catch {
    return null
  }
}

// ─── Refresh Token ───────────────────────────────────────────────

/**
 * Generate a new raw refresh token (opaque, 128 hex chars).
 * Returns { raw, hash } — store `hash` in DB, send `raw` in cookie.
 */
export function generateRefreshToken(): { raw: string; hash: string } {
  const raw = randomBytes(REFRESH_TOKEN_BYTES).toString('hex')
  const hash = createHash('sha256').update(raw).digest('hex')
  return { raw, hash }
}

/**
 * Hash a raw refresh token (for DB lookup).
 */
export function hashRefreshToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/**
 * Get the refresh token TTL in milliseconds.
 */
export function getRefreshTokenTtlMs(): number {
  return REFRESH_TOKEN_TTL_MS
}

/**
 * Get the refresh token expiry date.
 */
export function getRefreshTokenExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
}

// ─── Cookie Helpers ──────────────────────────────────────────────

export const REFRESH_COOKIE_NAME = '__meridian_rt'
export const CSRF_COOKIE_NAME = '__meridian_csrf'

/**
 * Parse a raw cookie string into a key→value map.
 * Shared utility to avoid duplication across route handlers.
 */
export function parseCookies(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>()
  if (!cookieHeader) return map
  for (const pair of cookieHeader.split(';')) {
    const trimmed = pair.trim()
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue
    const name = trimmed.substring(0, eqIdx).trim()
    const value = trimmed.substring(eqIdx + 1).trim()
    map.set(name, value)
  }
  return map
}

/**
 * Build the Set-Cookie options for the refresh token.
 */
export function getRefreshCookieOptions(): { httpOnly: boolean; secure: boolean; sameSite: 'strict' | 'lax' | 'none'; path: string; maxAge: number } {
  return {
    httpOnly: true,         // JS cannot read (XSS-safe)
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',        // CSRF protection (Sent on top-level nav, not cross-origin POST)
    path: '/',
    maxAge: Math.floor(REFRESH_TOKEN_TTL_MS / 1000),
  }
}

/**
 * Build Set-Cookie header string to clear the refresh token.
 */
export function getClearRefreshCookie(): string {
  return `${REFRESH_COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}
