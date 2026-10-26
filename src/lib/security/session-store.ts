/**
 * @deprecated DO NOT USE — This module references a `Session` Prisma model
 * that does NOT exist in the schema. Every function will throw
 * `PrismaClientUnknownArgumentError` at runtime.
 *
 * The application uses JWT access tokens + opaque refresh tokens instead.
 * See:
 *   - `@/lib/auth/token` for JWT + refresh token utilities
 *   - `@/lib/security/auth-helpers` for `requireAuth()` / `requireRole()`
 *
 * TODO: Delete this file once all imports are removed.
 */

import { db } from '@/lib/db'
import { randomUUID } from 'crypto'

export interface SessionData {
  token: string
  userId: string
  email: string
  role: string
  firstName: string
  lastName: string
  ipAddress?: string
  userAgent?: string
  expiresAt: Date
}

// In-memory cache for fast lookups (fallback to DB if not in cache)
const sessionCache = new Map<string, SessionData>()

// Cleanup expired sessions every 5 minutes
setInterval(() => {
  const now = new Date()
  for (const [token, session] of sessionCache) {
    if (session.expiresAt < now) {
      sessionCache.delete(token)
    }
  }
}, 5 * 60 * 1000)

/** @deprecated — Use JWT auth from @/lib/security/auth-helpers instead */
export async function createSession(_user: {
  id: string; email: string; role: string; firstName: string; lastName: string
}, _req?: { ipAddress?: string; userAgent?: string }): Promise<string> {
  throw new Error(
    'session-store.createSession is DEPRECATED and non-functional. ' +
    'Use JWT auth from @/lib/security/auth-helpers instead.'
  )
}

/** @deprecated — Use JWT auth from @/lib/security/auth-helpers instead */
export async function validateSession(_token: string): Promise<SessionData | null> {
  throw new Error(
    'session-store.validateSession is DEPRECATED and non-functional. ' +
    'Use JWT auth from @/lib/security/auth-helpers instead.'
  )
}

/** @deprecated — Use JWT auth from @/lib/security/auth-helpers instead */
export async function destroySession(_token: string): Promise<void> {
  throw new Error(
    'session-store.destroySession is DEPRECATED and non-functional. ' +
    'Use JWT auth from @/lib/security/auth-helpers instead.'
  )
}

/** @deprecated — Use JWT auth from @/lib/security/auth-helpers instead */
export async function destroyAllUserSessions(_userId: string): Promise<void> {
  throw new Error(
    'session-store.destroyAllUserSessions is DEPRECATED and non-functional. ' +
    'Use JWT auth from @/lib/security/auth-helpers instead.'
  )
}
