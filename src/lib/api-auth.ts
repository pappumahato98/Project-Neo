/**
 * @deprecated DO NOT USE — This module implements INSECURE header-based authentication.
 *
 * ⚠️ SECURITY RISK: The `x-user-id` header can be set by ANY client,
 * allowing trivial impersonation of any user. No token or signature is verified.
 *
 * Use `@/lib/security/auth-helpers` instead, which implements proper JWT-based
 * authentication with `requireAuth()` and `requireRole()`.
 *
 * This file is kept only for backward compatibility during migration.
 * All routes should be migrated to use auth-helpers.ts.
 *
 * TODO: Delete this file once all routes are migrated.
 */

import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { apiUnauthorized, apiForbidden } from '@/lib/api-response'

export type SessionUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  department: string
  position: string
  avatarUrl: string | null
  phone: string | null
  dateOfBirth: string | null
  gender: string | null
  address: string | null
  city: string | null
  country: string | null
  nationality: string | null
  idType: string | null
  idNumber: string | null
  twoFactorEnabled: boolean
  active: boolean
  lastLoginAt: Date | null
  createdAt: Date
  updatedAt: Date
}

function extractUserId(req: NextRequest): string | null {
  return req.headers.get('x-user-id')?.trim() || null
}

async function findUserById(id: string): Promise<SessionUser | null> {
  const user = await db.authUser.findUnique({ where: { id } })
  if (!user) return null
  const { passwordHash: _pw, ...safeUser } = user
  return safeUser as SessionUser
}

export async function authenticateRequest(
  req: NextRequest,
): Promise<SessionUser | null> {
  const userId = extractUserId(req)
  if (!userId) return null

  const user = await findUserById(userId)
  if (!user || !user.active) return null

  return user
}

export async function requireAuth(
  req: NextRequest,
): Promise<SessionUser | NextResponse> {
  const user = await authenticateRequest(req)
  if (!user) return apiUnauthorized()
  return user
}

export async function requireRole(
  req: NextRequest,
  ...roles: string[]
): Promise<SessionUser | NextResponse> {
  const userId = extractUserId(req)
  if (!userId) return apiUnauthorized()

  const user = await findUserById(userId)
  if (!user) return apiUnauthorized()
  if (!user.active) return apiUnauthorized('Account is deactivated')

  if (roles.length > 0 && !roles.includes(user.role)) {
    return apiForbidden(
      `Requires one of the following roles: ${roles.join(', ')}`,
    )
  }

  return user
}

export function isUser(
  value: SessionUser | NextResponse,
): value is SessionUser {
  return !(value instanceof NextResponse)
}
