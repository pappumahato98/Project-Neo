'use client'

import { usePropertyStore, useAuthStore } from '@/lib/store'
import { useQuery } from '@tanstack/react-query'
import {
  canAccessModule,
  canAccessSubModule,
  getPermissionLevel,
  getPermissionLevelForSubModule,
  getEffectivePermissions,
  getRoleLevel,
  type PermissionLevel,
} from '@/lib/permissions'

/**
 * React hook that provides permission checks for the current user.
 *
 * Fetches custom permission overrides from the API for the current user
 * (admin-only endpoint — non-admin users gracefully fall back to role defaults).
 * All returned functions are pre-bound to the current user's role and overrides.
 */
export function usePermissions() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const { user, token } = useAuthStore()

  const { data: customOverrides } = useQuery({
    queryKey: ['staff-permissions', pid, user?.id],
    queryFn: async (): Promise<Record<string, PermissionLevel> | null> => {
      if (!user || !token) return null
      try {
        // Use fetch directly instead of apiFetch to avoid the 401 auto-logout
        // behavior. Non-admin users will get 403 on this admin-only endpoint,
        // and we just gracefully fall back to role defaults.
        const res = await fetch(`/api/admin/staff-permissions?userId=${user.id}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        })
        if (!res.ok) return null
        const data = await res.json()
        // The API returns { customPermissions: Record<string, level> | null }
        return (data.customPermissions as Record<string, PermissionLevel>) ?? null
      } catch {
        return null
      }
    },
    enabled: !!user && !!token,
    staleTime: 5 * 60 * 1000, // 5 min
    retry: false,
  })

  const role = user?.role ?? 'staff'
  const overrides = customOverrides ?? undefined

  return {
    role,
    roleLevel: getRoleLevel(role),
    canAccessModule: (moduleId: string) => canAccessModule(role, moduleId, overrides),
    canAccessSubModule: (moduleId: string, subModuleId: string) =>
      canAccessSubModule(role, moduleId, subModuleId, overrides),
    getPermissionLevel: (moduleId: string) => getPermissionLevel(role, moduleId, overrides),
    getPermissionLevelForSubModule: (moduleId: string, subModuleId: string) =>
      getPermissionLevelForSubModule(role, moduleId, subModuleId, overrides),
    effectivePermissions: getEffectivePermissions(role, overrides),
  }
}
