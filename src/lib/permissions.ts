/**
 * Frontend permission system for Meridian Hotel PMS.
 *
 * Mirrors the backend DEFAULT_PERMISSIONS grid and ROLE_HIERARCHY so the
 * sidebar and module loader can filter navigation items before any API call.
 * Custom per-user overrides (stored in SystemSetting) are layered on top
 * via the usePermissions hook at runtime.
 */

import type { NavItem } from '@/lib/navigation'

// ─── Types ──────────────────────────────────────────────────────
export type PermissionLevel = 'full' | 'view' | 'none'

// ─── Role Hierarchy ─────────────────────────────────────────────
export const ROLE_HIERARCHY: Record<string, number> = {
  admin: 5,
  gm: 4,
  manager: 3,
  supervisor: 2,
  staff: 1,
}

/** Get numeric level for a role (falls back to 1 for unknown roles). */
export function getRoleLevel(role: string): number {
  return ROLE_HIERARCHY[role] ?? 1
}

// ─── Default Permission Grid ────────────────────────────────────
// Must stay in sync with backend DEFAULT_PERMISSIONS in
// /src/app/api/admin/staff-permissions/route.ts
export const DEFAULT_PERMISSIONS: Record<string, Record<string, PermissionLevel>> = {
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

// ─── Module → Feature Permission Mapping ────────────────────────
// Maps each NAV_ITEMS id and their children ids to the permission
// feature key used in DEFAULT_PERMISSIONS.
// '__always_visible' is a sentinel meaning the module is always shown.

const MODULE_PERMISSION_MAP: Record<string, Record<string, string>> = {
  dashboard: { _self: 'Reservations' }, // dashboard always visible
  admin: {
    _self: 'User Management',
    'admin-dashboard': 'User Management',
    'user-management': 'User Management',
    'roles-permissions': 'User Management',
    'audit-log': 'Audit Logs',
    'system-config': 'System Config',
    security: 'Security',
    'backup-restore': 'System Config',
    'email-management': 'System Config',
    'database-management': 'System Config',
    'import-export': 'System Config',
    'feature-flags': 'System Config',
    'api-keys': 'System Config',
    'secrets-management': 'Secret Management',
    integrations: 'System Config',
    microservices: 'Audit Logs',
    'system-health': 'Audit Logs',
    'cache-management': 'System Config',
    'system-logs': 'Audit Logs',
    'license-management': 'System Config',
  },
  'front-desk': {
    _self: 'Reservations',
    dashboard: 'Reservations',
    'new-reservation': 'Reservations',
    reservations: 'Reservations',
    'check-in': 'Check-In/Out',
    arrivals: 'Reservations',
    'in-house': 'Check-In/Out',
    departures: 'Check-In/Out',
    folio: 'Guest Folio',
    calendar: 'Reservations',
    reports: 'Occupancy Reports',
    // Extra sub-modules (not in NAV_ITEMS but used internally)
    'check-in-process': 'Check-In/Out',
    'guest-ledger': 'Guest Folio',
    'rate-posting': 'Guest Folio',
    settlement: 'Guest Folio',
  },
  rooms: {
    _self: 'Room Board',
    'room-board': 'Room Board',
    'room-types': 'Room Types',
    restrictions: 'Restrictions',
  },
  operations: {
    _self: 'Reservations',
    'night-audit': 'Reservations',
    'day-close': 'Reservations',
    cashier: 'Reservations',
    'shift-handover': 'Reservations',
    'user-activity': 'Reservations',
  },
  pos: {
    _self: 'Restaurant',
    terminal: 'Restaurant',
    banquet: 'Restaurant',
    kitchen: 'Kitchen Display',
    orders: 'Restaurant',
    settlement: 'Revenue Reports',
    payments: 'Revenue Reports',
    reports: 'Revenue Reports',
    settings: 'Restaurant',
  },
  housekeeping: {
    _self: 'Task Board',
    tasks: 'Task Board',
    workflow: 'Task Board',
    inspection: 'Inspections',
    'lost-found': 'Lost & Found',
  },
  crm: {
    _self: 'Reservations',
    profiles: 'Reservations',
    loyalty: 'Reservations',
    campaigns: 'Reservations',
  },
  hr: {
    _self: 'Staff Directory',
    'hr-dashboard': 'Staff Directory',
    employees: 'Staff Directory',
    departments: 'Staff Directory',
    'org-chart': 'Staff Directory',
    onboarding: 'Staff Directory',
    attendance: 'Attendance',
    overtime: 'Attendance',
    payroll: 'Payroll',
    payslip: 'Payroll',
    compensation: 'Payroll',
    schedules: 'Staff Directory',
    performance: 'Staff Directory',
    leave: 'Leave',
    training: 'Staff Directory',
    'shift-exchange': 'Attendance',
    recruitment: 'Staff Directory',
    documents: 'Staff Directory',
    grievances: 'Staff Directory',
  },
  staff: {
    _self: 'Staff Directory',
    'staff-dashboard': 'Staff Directory',
    'staff-directory': 'Staff Directory',
    'staff-scheduling': 'Staff Directory',
    'staff-attendance': 'Attendance',
    'staff-shifts': 'Attendance',
    'staff-communication': 'Staff Directory',
    'staff-documents': 'Staff Directory',
    'staff-performance': 'Staff Directory',
  },
  accounting: {
    _self: 'Chart of Accounts',
    'fin-dashboard': 'Financial Reports',
    ledger: 'Chart of Accounts',
    journal: 'Journal Entries',
    reports: 'Financial Reports',
    invoices: 'Invoices',
    budget: 'Budgets',
    'trial-balance': 'Financial Reports',
    'cash-flow': 'Financial Reports',
    'accounts-receivable': 'Invoices',
    'accounts-payable': 'Invoices',
    'profit-centers': 'Financial Reports',
    reconciliation: 'Journal Entries',
    'period-close': 'Journal Entries',
    'tax-management': 'Chart of Accounts',
    'fixed-assets': 'Chart of Accounts',
    'bank-accounts': 'Chart of Accounts',
    'cost-centers': 'Chart of Accounts',
    'audit-trail': 'Audit Logs',
  },
  'nepal-erp': {
    // Module gate: finance-facing (admin/gm/manager see it; supervisor/staff don't)
    _self: 'Financial Reports',
    overview: 'Financial Reports',
    vat: 'Financial Reports',
    // CBMS status GET is admin/gm-only server-side (requireAuth ['admin','gm'])
    cbms: 'Audit Logs',
    tax: 'Payroll',
    leave: 'Leave',
    // Audit log GET is admin/gm-only server-side (requireAuth ['admin','gm'])
    audit: 'Audit Logs',
  },
  inventory: {
    _self: 'Restaurant',
    stock: 'Restaurant',
    vendors: 'Restaurant',
    requisitions: 'Restaurant',
    adjustments: 'Restaurant',
    'purchase-orders': 'Restaurant',
    recipes: 'Kitchen Display',
  },
  maintenance: {
    _self: 'Task Board',
    'work-orders': 'Task Board',
    assets: 'Task Board',
  },
  revenue: {
    _self: 'Revenue Reports',
    'demand-calendar': 'Revenue Reports',
    pricing: 'Revenue Reports',
    'rate-intelligence': 'Revenue Reports',
  },
  'channel-manager': {
    _self: 'Reservations',
    channels: 'Reservations',
    bookings: 'Reservations',
  },
  help: { _self: '__always_visible' },
  profile: { _self: '__always_visible' },
  settings: { _self: '__always_visible' },
}

// ─── Helper: Merge custom overrides onto role defaults ──────────
function mergePermissions(
  rolePermissions: Record<string, PermissionLevel>,
  customOverrides?: Record<string, PermissionLevel>,
): Record<string, PermissionLevel> {
  if (!customOverrides) return { ...rolePermissions }
  const merged: Record<string, PermissionLevel> = { ...rolePermissions }
  for (const [feature, level] of Object.entries(customOverrides)) {
    merged[feature] = level
  }
  return merged
}

// ─── Exported Functions ─────────────────────────────────────────

/** Get the effective permissions for a role, with optional custom overrides. */
export function getEffectivePermissions(
  role: string,
  customOverrides?: Record<string, PermissionLevel>,
): Record<string, PermissionLevel> {
  const rolePermissions = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
  return mergePermissions(rolePermissions, customOverrides)
}

/**
 * Look up the permission feature key for a module (and optionally a sub-module).
 * Returns '__always_visible' if the module should always be shown.
 * Returns undefined if the module/sub-module is not in the map.
 */
function getFeatureKey(moduleId: string, subModuleId?: string): string | undefined {
  const moduleMap = MODULE_PERMISSION_MAP[moduleId]
  if (!moduleMap) return undefined

  if (subModuleId) {
    return moduleMap[subModuleId] ?? moduleMap._self
  }
  return moduleMap._self
}

/**
 * Get the permission level for a specific feature given effective permissions.
 * Falls back to 'none' if the feature is not found.
 */
function getLevelForFeature(
  effectivePerms: Record<string, PermissionLevel>,
  feature: string | undefined,
): PermissionLevel {
  if (!feature || feature === '__always_visible') return 'full'
  return effectivePerms[feature] ?? 'none'
}

/** Check if a user with the given role can access a top-level module. */
export function canAccessModule(
  role: string,
  moduleId: string,
  customOverrides?: Record<string, PermissionLevel>,
): boolean {
  const feature = getFeatureKey(moduleId)
  // If module not in map, deny by default
  if (feature === undefined) return false
  const effectivePerms = getEffectivePermissions(role, customOverrides)
  const level = getLevelForFeature(effectivePerms, feature)
  return level !== 'none'
}

/** Check if a user can access a specific sub-module within a module. */
export function canAccessSubModule(
  role: string,
  moduleId: string,
  subModuleId: string,
  customOverrides?: Record<string, PermissionLevel>,
): boolean {
  const feature = getFeatureKey(moduleId, subModuleId)
  if (feature === undefined) return false
  const effectivePerms = getEffectivePermissions(role, customOverrides)
  const level = getLevelForFeature(effectivePerms, feature)
  return level !== 'none'
}

/** Get the permission level for a top-level module. */
export function getPermissionLevel(
  role: string,
  moduleId: string,
  customOverrides?: Record<string, PermissionLevel>,
): PermissionLevel {
  const feature = getFeatureKey(moduleId)
  const effectivePerms = getEffectivePermissions(role, customOverrides)
  return getLevelForFeature(effectivePerms, feature)
}

/** Get the permission level for a specific sub-module. */
export function getPermissionLevelForSubModule(
  role: string,
  moduleId: string,
  subModuleId: string,
  customOverrides?: Record<string, PermissionLevel>,
): PermissionLevel {
  const feature = getFeatureKey(moduleId, subModuleId)
  const effectivePerms = getEffectivePermissions(role, customOverrides)
  return getLevelForFeature(effectivePerms, feature)
}

/**
 * Filter NAV_ITEMS based on a user's role and optional custom overrides.
 * Removes top-level modules with 'none' permission and filters children
 * of remaining modules.
 */
export function filterNavItemsByRole(
  items: NavItem[],
  role: string,
  customOverrides?: Record<string, PermissionLevel>,
): NavItem[] {
  return items
    .filter((item) => canAccessModule(role, item.id, customOverrides))
    .map((item) => {
      // Modules without children — return as-is
      if (!item.children || item.children.length === 0) return item

      // Filter children by permission
      const filteredChildren = item.children.filter((child) =>
        canAccessSubModule(role, item.id, child.id, customOverrides),
      )

      // If all children are filtered out, hide the parent module too
      if (filteredChildren.length === 0) return null

      // If children unchanged, return original item (reference equality)
      if (filteredChildren.length === item.children.length) return item

      return { ...item, children: filteredChildren }
    })
    .filter((item): item is NavItem => item !== null)
}
