import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { afterMutation, getOrSet } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { emitPermissionEvent } from '@/lib/permission-event-bus'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Default Role-Based Permissions ─────────────────────────────
// Maps each role to a feature → permission-level grid.
// Levels: 'full' (read+write), 'view' (read-only), 'none' (hidden).
const DEFAULT_PERMISSIONS: Record<string, Record<string, 'full' | 'view' | 'none'>> = {
  admin: {
    Reservations: 'full',
    'Check-In/Out': 'full',
    'Guest Folio': 'full',
    'Room Assignment': 'full',
    'Room Board': 'full',
    'Room Types': 'full',
    Restrictions: 'full',
    'Task Board': 'full',
    Inspections: 'full',
    'Lost & Found': 'full',
    Restaurant: 'full',
    'Bar & Lounge': 'full',
    'Kitchen Display': 'full',
    'Chart of Accounts': 'full',
    'Journal Entries': 'full',
    Invoices: 'full',
    Budgets: 'full',
    'Staff Directory': 'full',
    Attendance: 'full',
    Payroll: 'full',
    Leave: 'full',
    'Financial Reports': 'full',
    'Occupancy Reports': 'full',
    'Revenue Reports': 'full',
    'User Management': 'full',
    'System Config': 'full',
    Security: 'full',
    'Audit Logs': 'full',
    'Secret Management': 'full',
  },
  gm: {
    Reservations: 'full',
    'Check-In/Out': 'full',
    'Guest Folio': 'full',
    'Room Assignment': 'full',
    'Room Board': 'full',
    'Room Types': 'full',
    Restrictions: 'full',
    'Task Board': 'full',
    Inspections: 'full',
    'Lost & Found': 'full',
    Restaurant: 'full',
    'Bar & Lounge': 'full',
    'Kitchen Display': 'full',
    'Chart of Accounts': 'full',
    'Journal Entries': 'full',
    Invoices: 'full',
    Budgets: 'full',
    'Staff Directory': 'full',
    Attendance: 'full',
    Payroll: 'full',
    Leave: 'full',
    'Financial Reports': 'full',
    'Occupancy Reports': 'full',
    'Revenue Reports': 'full',
    'User Management': 'view',
    'System Config': 'none',
    Security: 'view',
    'Audit Logs': 'view',
    'Secret Management': 'view',
  },
  manager: {
    Reservations: 'full',
    'Check-In/Out': 'full',
    'Guest Folio': 'full',
    'Room Assignment': 'view',
    'Room Board': 'full',
    'Room Types': 'view',
    Restrictions: 'view',
    'Task Board': 'full',
    Inspections: 'full',
    'Lost & Found': 'full',
    Restaurant: 'full',
    'Bar & Lounge': 'full',
    'Kitchen Display': 'view',
    'Chart of Accounts': 'view',
    'Journal Entries': 'view',
    Invoices: 'full',
    Budgets: 'view',
    'Staff Directory': 'full',
    Attendance: 'full',
    Payroll: 'view',
    Leave: 'full',
    'Financial Reports': 'view',
    'Occupancy Reports': 'full',
    'Revenue Reports': 'view',
    'User Management': 'none',
    'System Config': 'none',
    Security: 'none',
    'Audit Logs': 'none',
    'Secret Management': 'none',
  },
  supervisor: {
    Reservations: 'full',
    'Check-In/Out': 'full',
    'Guest Folio': 'view',
    'Room Assignment': 'none',
    'Room Board': 'view',
    'Room Types': 'none',
    Restrictions: 'none',
    'Task Board': 'full',
    Inspections: 'full',
    'Lost & Found': 'view',
    Restaurant: 'full',
    'Bar & Lounge': 'full',
    'Kitchen Display': 'none',
    'Chart of Accounts': 'none',
    'Journal Entries': 'none',
    Invoices: 'none',
    Budgets: 'none',
    'Staff Directory': 'view',
    Attendance: 'full',
    Payroll: 'none',
    Leave: 'view',
    'Financial Reports': 'none',
    'Occupancy Reports': 'view',
    'Revenue Reports': 'none',
    'User Management': 'none',
    'System Config': 'none',
    Security: 'none',
    'Audit Logs': 'none',
    'Secret Management': 'none',
  },
  staff: {
    Reservations: 'view',
    'Check-In/Out': 'none',
    'Guest Folio': 'none',
    'Room Assignment': 'none',
    'Room Board': 'none',
    'Room Types': 'none',
    Restrictions: 'none',
    'Task Board': 'view',
    Inspections: 'none',
    'Lost & Found': 'none',
    Restaurant: 'view',
    'Bar & Lounge': 'view',
    'Kitchen Display': 'none',
    'Chart of Accounts': 'none',
    'Journal Entries': 'none',
    Invoices: 'none',
    Budgets: 'none',
    'Staff Directory': 'none',
    Attendance: 'view',
    Payroll: 'none',
    Leave: 'view',
    'Financial Reports': 'none',
    'Occupancy Reports': 'none',
    'Revenue Reports': 'none',
    'User Management': 'none',
    'System Config': 'none',
    Security: 'none',
    'Audit Logs': 'none',
    'Secret Management': 'none',
  },
}

// ─── Helpers ────────────────────────────────────────────────────

type PermissionLevel = 'full' | 'view' | 'none'

/** Merge custom overrides on top of role defaults. Custom takes precedence. */
function mergePermissions(
  rolePermissions: Record<string, PermissionLevel>,
  customPermissions: Record<string, PermissionLevel>,
): Record<string, PermissionLevel> {
  const merged: Record<string, PermissionLevel> = {}
  // Start with all role defaults
  for (const [feature, level] of Object.entries(rolePermissions)) {
    merged[feature] = level
  }
  // Apply custom overrides
  for (const [feature, level] of Object.entries(customPermissions)) {
    merged[feature] = level
  }
  return merged
}

/** Get the permission setting key for a user. */
function permissionKey(userId: string): string {
  return `staffPermissions_${userId}`
}

/** Parse custom permissions from a SystemSetting value string. */
function parseCustomPermissions(rawValue: string | null | undefined): Record<string, PermissionLevel> | null {
  if (!rawValue) return null
  try {
    const parsed = JSON.parse(rawValue)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, PermissionLevel>
    }
    return null
  } catch {
    return null
  }
}

/** Build the response payload for a single user. */
async function buildUserPermissions(
  user: { id: string; role: string; firstName: string; lastName: string; email: string },
) {
  const roleId = user.role
  const rolePermissions = DEFAULT_PERMISSIONS[roleId] ?? DEFAULT_PERMISSIONS.staff ?? {}

  // Look up custom overrides from SystemSetting
  const setting = await db.systemSetting.findUnique({
    where: { key: permissionKey(user.id) },
  })

  const customPermissions = parseCustomPermissions(setting?.value) ?? {}
  const hasCustom = setting !== null

  const effectivePermissions = mergePermissions(rolePermissions, customPermissions)

  return {
    userId: user.id,
    name: `${user.firstName} ${user.lastName}`.trim(),
    email: user.email,
    roleId,
    rolePermissions,
    customPermissions: hasCustom ? customPermissions : null,
    effectivePermissions,
  }
}

// ─── GET /api/admin/staff-permissions ───────────────────────────
// Fetch permissions for a specific staff member (?userId=xxx) or
// all staff members who have custom permission overrides.
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const userId = request.nextUrl.searchParams.get('userId')

    if (userId) {
      // ── Single user ──
      const cacheKey = `staff-permissions:${userId}`
      const data = await getOrSet(cacheKey, async () => {
        const user = await db.authUser.findUnique({
          where: { id: userId },
          select: { id: true, role: true, firstName: true, lastName: true, email: true },
        })
        if (!user) return null
        return buildUserPermissions(user)
      }, 60_000)

      if (!data) {
        return cachedError('User not found', 404)
      }

      return cachedJson(data, request, { tier: 'medium' })
    }

    // ── All users with custom permissions ──
    const cacheKey = 'staff-permissions:all'
    const data = await getOrSet(cacheKey, async () => {
      // Find all SystemSetting keys that start with "staffPermissions_"
      const settings = await db.systemSetting.findMany({
        where: {
          key: { startsWith: 'staffPermissions_' },
        },
      })

      // Also fetch all users so we can include their role info
      const users = await db.authUser.findMany({
        select: { id: true, role: true, firstName: true, lastName: true, email: true },
      })

      const userMap = new Map(users.map((u) => [u.id, u]))

      // Build permission objects for every user who has custom overrides
      const results = []
      for (const setting of settings) {
        const uid = setting.key.replace('staffPermissions_', '')
        const user = userMap.get(uid)
        if (!user) continue // orphaned setting — skip

        const roleId = user.role
        const rolePermissions = DEFAULT_PERMISSIONS[roleId] ?? DEFAULT_PERMISSIONS.staff ?? {}
        const customPermissions = parseCustomPermissions(setting.value) ?? {}
        const effectivePermissions = mergePermissions(rolePermissions, customPermissions)

        results.push({
          userId: user.id,
          name: `${user.firstName} ${user.lastName}`.trim(),
          email: user.email,
          roleId,
          rolePermissions,
          customPermissions,
          effectivePermissions,
        })
      }

      return results
    }, 60_000)

    return cachedJson(data, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Staff Permissions GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch staff permissions', 500, msg.substring(0, 300))
  }
}

// ─── PUT /api/admin/staff-permissions ───────────────────────────
// Save per-staff custom permission overrides.
// Body: { userId: string, permissions: Record<string, 'full'|'view'|'none'> }
export const PUT = withModuleResilience(PUTHandler)

async function PUTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { userId, permissions } = body as {
      userId?: string
      permissions?: Record<string, PermissionLevel>
    }

    if (!userId || typeof userId !== 'string') {
      return cachedError('userId is required', 400)
    }

    if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
      return cachedError('permissions object is required', 400)
    }

    // Validate every permission level
    const validLevels: PermissionLevel[] = ['full', 'view', 'none']
    for (const [feature, level] of Object.entries(permissions)) {
      if (!validLevels.includes(level as PermissionLevel)) {
        return cachedError(
          `Invalid permission level "${level}" for feature "${feature}". Must be one of: full, view, none`,
          400,
        )
      }
    }

    // Verify user exists
    const user = await db.authUser.findUnique({
      where: { id: userId },
      select: { id: true, role: true, firstName: true, lastName: true, email: true },
    })
    if (!user) {
      return cachedError('User not found', 404)
    }

    // Upsert custom permissions into SystemSetting
    // Use findFirst + update/create instead of upsert to avoid
    // PostgreSQL ON CONFLICT errors when the @@unique constraint
    // hasn't been created in the database yet.
    const propertyId = await resolvePropertyId(request)
    const serializedValue = JSON.stringify(permissions)
    const permKey = permissionKey(userId)
    const existingPerm = await db.systemSetting.findFirst({
      where: { key: permKey, propertyId },
    })
    if (existingPerm) {
      await db.systemSetting.update({
        where: { id: existingPerm.id },
        data: {
          value: serializedValue,
          type: 'json',
          updatedAt: new Date(),
        },
      })
    } else {
      await db.systemSetting.create({
        data: {
          propertyId,
          category: 'security',
          key: permKey,
          value: serializedValue,
          type: 'json',
          description: `Custom permission overrides for user ${user.email}`,
        },
      })
    }

    afterMutation('settings')

    // Log the change
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'staff_permissions_update',
        module: 'Admin',
        details: `Updated custom permissions for user ${user.email} (${user.role})`,
      },
    }).catch(() => {})

    // Emit real-time event to all connected SSE clients
    const changedByName = `${auth.user.firstName} ${auth.user.lastName}`.trim()
    emitPermissionEvent({
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type: 'permission_update',
      userId: user.id,
      userName: `${user.firstName} ${user.lastName}`.trim(),
      userEmail: user.email,
      userRole: user.role,
      changedBy: auth.user.userId,
      changedByName,
      timestamp: new Date().toISOString(),
    })

    // Build the full response with effective permissions
    const roleId = user.role
    const rolePermissions = DEFAULT_PERMISSIONS[roleId] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const effectivePermissions = mergePermissions(rolePermissions, permissions)

    const result = {
      userId: user.id,
      name: `${user.firstName} ${user.lastName}`.trim(),
      email: user.email,
      roleId,
      rolePermissions,
      customPermissions: permissions,
      effectivePermissions,
    }

    return NextResponse.json(
      { success: true, ...result },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Staff Permissions PUT error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to save staff permissions', 500, msg.substring(0, 300))
  }
}

// ─── DELETE /api/admin/staff-permissions ────────────────────────
// Reset a staff member's permissions back to role defaults by
// removing their custom overrides.
// Body: { userId: string }
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const { userId } = body as { userId?: string }

    if (!userId || typeof userId !== 'string') {
      return cachedError('userId is required', 400)
    }

    // Verify user exists
    const user = await db.authUser.findUnique({
      where: { id: userId },
      select: { id: true, role: true, firstName: true, lastName: true, email: true },
    })
    if (!user) {
      return cachedError('User not found', 404)
    }

    // Delete the custom permissions override
    const deleted = await db.systemSetting.deleteMany({
      where: { key: permissionKey(userId) },
    })

    afterMutation('settings')

    // Log the change
    await db.activityLog.create({
      data: {
        userId: auth.user.userId,
        userName: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
        action: 'staff_permissions_reset',
        module: 'Admin',
        details: `Reset custom permissions for user ${user.email} (${user.role}) back to role defaults. Removed ${deleted.count} override(s).`,
      },
    }).catch(() => {})

    // Emit real-time event to all connected SSE clients
    const resetChangedByName = `${auth.user.firstName} ${auth.user.lastName}`.trim()
    emitPermissionEvent({
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      type: 'permission_reset',
      userId: user.id,
      userName: `${user.firstName} ${user.lastName}`.trim(),
      userEmail: user.email,
      userRole: user.role,
      changedBy: auth.user.userId,
      changedByName: resetChangedByName,
      timestamp: new Date().toISOString(),
    })

    // Return the user's role-default permissions (no more overrides)
    const roleId = user.role
    const rolePermissions = DEFAULT_PERMISSIONS[roleId] ?? DEFAULT_PERMISSIONS.staff ?? {}

    const result = {
      userId: user.id,
      name: `${user.firstName} ${user.lastName}`.trim(),
      email: user.email,
      roleId,
      rolePermissions,
      customPermissions: null,
      effectivePermissions: rolePermissions,
    }

    return NextResponse.json(
      { success: true, message: 'Custom permissions reset to role defaults', ...result },
      { headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Staff Permissions DELETE error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to reset staff permissions', 500, msg.substring(0, 300))
  }
}
