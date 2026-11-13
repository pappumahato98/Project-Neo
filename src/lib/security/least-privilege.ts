/**
 * 08. Least Privilege
 * Each token gets only its scope.
 */

import { apiForbidden } from '@/lib/api-response'
import { NextResponse } from 'next/server'

export type SecurityScope =
  | 'reservations:read' | 'reservations:write'
  | 'guests:read' | 'guests:write'
  | 'billing:read' | 'billing:write'
  | 'pos:read' | 'pos:write'
  | 'inventory:read' | 'inventory:write'
  | 'admin:read' | 'admin:write'
  | 'reports:read'

const ROLE_DEFAULT_SCOPES: Record<string, SecurityScope[]> = {
  admin: [
    'reservations:read', 'reservations:write',
    'guests:read', 'guests:write',
    'billing:read', 'billing:write',
    'pos:read', 'pos:write',
    'inventory:read', 'inventory:write',
    'admin:read', 'admin:write',
    'reports:read',
  ],
  gm: [
    'reservations:read', 'reservations:write',
    'guests:read', 'guests:write',
    'billing:read', 'billing:write',
    'pos:read', 'pos:write',
    'inventory:read', 'inventory:write',
    'admin:read',
    'reports:read',
  ],
  manager: [
    'reservations:read', 'reservations:write',
    'guests:read', 'guests:write',
    'billing:read', 'billing:write',
    'pos:read', 'pos:write',
    'inventory:read', 'inventory:write',
    'reports:read',
  ],
  supervisor: [
    'reservations:read', 'reservations:write',
    'guests:read', 'guests:write',
    'pos:read', 'pos:write',
    'inventory:read',
  ],
  staff: [
    'reservations:read',
    'guests:read',
    'pos:read',
  ],
}

/**
 * Gets the standard scopes for a user role.
 */
export function getScopesForRole(role: string): SecurityScope[] {
  return ROLE_DEFAULT_SCOPES[role.toLowerCase()] || ['reservations:read']
}

/**
 * Check if given user scopes satisfy required scope.
 */
export function hasScope(
  userRole: string,
  requiredScope: SecurityScope,
  customScopes?: string[]
): boolean {
  if (userRole === 'admin') return true
  const roleScopes = getScopesForRole(userRole)
  if (roleScopes.includes(requiredScope)) return true
  if (customScopes && customScopes.includes(requiredScope)) return true
  return false
}

/**
 * Middleware helper to enforce least privilege scope.
 */
export function enforceLeastPrivilege(
  userRole: string,
  requiredScope: SecurityScope,
  customScopes?: string[]
): NextResponse | null {
  if (!hasScope(userRole, requiredScope, customScopes)) {
    return apiForbidden(`Missing required scope: ${requiredScope}`)
  }
  return null
}
