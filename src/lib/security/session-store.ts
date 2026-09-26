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

const sessionCache = new Map<string, SessionData>()

setInterval(() => {
  const now = new Date()
  for (const [token, session] of sessionCache) {
    if (session.expiresAt < now) {
      sessionCache.delete(token)
    }
  }
}, 5 * 60 * 1000)

export async function createSession(user: {
  id: string; email: string; role: string; firstName: string; lastName: string
}, req?: { ipAddress?: string; userAgent?: string }): Promise<string> {
  const token = randomUUID()
  const tokenFamilyId = randomUUID()
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const ipAddress = req?.ipAddress
  const userAgent = req?.userAgent?.substring(0, 500)

  await db.refreshToken.create({
    data: {
      tokenHash: token,
      tokenFamilyId,
      userId: user.id,
      ipAddress,
      userAgent,
      expiresAt,
    },
  }).catch(() => {})

  const sessionData: SessionData = {
    token, userId: user.id, email: user.email, role: user.role,
    firstName: user.firstName, lastName: user.lastName,
    ipAddress, userAgent, expiresAt,
  }
  sessionCache.set(token, sessionData)

  return token
}

export async function validateSession(token: string): Promise<SessionData | null> {
  const cached = sessionCache.get(token)
  if (cached && cached.expiresAt > new Date()) {
    return cached
  }

  const session = await db.refreshToken.findFirst({
    where: { tokenHash: token },
  }).catch(() => null)

  if (!session) return null
  if (session.expiresAt < new Date() || session.revokedAt) {
    return null
  }

  const user = await db.authUser.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, role: true, firstName: true, lastName: true, active: true },
  }).catch(() => null)

  if (!user || !user.active) return null

  const sessionData: SessionData = {
    token: session.tokenHash,
    userId: user.id,
    email: user.email,
    role: user.role,
    firstName: user.firstName,
    lastName: user.lastName,
    ipAddress: session.ipAddress ?? undefined,
    userAgent: session.userAgent ?? undefined,
    expiresAt: session.expiresAt,
  }

  sessionCache.set(token, sessionData)
  return sessionData
}

export async function destroySession(token: string): Promise<void> {
  sessionCache.delete(token)
  await db.refreshToken.updateMany({
    where: { tokenHash: token },
    data: { revokedAt: new Date() },
  }).catch(() => {})
}

export async function destroyAllUserSessions(userId: string): Promise<void> {
  for (const [token, session] of sessionCache) {
    if (session.userId === userId) {
      sessionCache.delete(token)
    }
  }
  await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  }).catch(() => {})
}
