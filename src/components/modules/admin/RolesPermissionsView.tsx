'use client'

import { useState, useMemo, useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Shield, Check, Eye, X, Save, RotateCcw, Users,
  ChevronDown, ChevronUp, AlertCircle, Loader2, UserCog,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  DEFAULT_PERMISSIONS, ROLE_HIERARCHY, getEffectivePermissions,
} from '@/lib/permissions'
import type { PermissionLevel } from '@/lib/permissions'

// ─── Types ──────────────────────────────────────────────────────
interface AuthUser {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  active: boolean
}

interface UsersResponse {
  users: AuthUser[]
  total: number
}

interface UserPermissionData {
  userId: string
  name: string
  email: string
  roleId: string
  rolePermissions: Record<string, PermissionLevel>
  customPermissions: Record<string, PermissionLevel> | null
  effectivePermissions: Record<string, PermissionLevel>
}

// ─── Feature Categories ─────────────────────────────────────────
const FEATURE_CATEGORIES: { name: string; features: string[] }[] = [
  {
    name: 'Front Desk',
    features: ['Reservations', 'Check-In/Out', 'Guest Folio', 'Room Assignment'],
  },
  {
    name: 'Rooms',
    features: ['Room Board', 'Room Types', 'Restrictions'],
  },
  {
    name: 'Housekeeping',
    features: ['Task Board', 'Inspections', 'Lost & Found'],
  },
  {
    name: 'POS',
    features: ['Restaurant', 'Bar & Lounge', 'Kitchen Display'],
  },
  {
    name: 'Accounting',
    features: ['Chart of Accounts', 'Journal Entries', 'Invoices', 'Budgets'],
  },
  {
    name: 'HR & Payroll',
    features: ['Staff Directory', 'Attendance', 'Payroll', 'Leave'],
  },
  {
    name: 'Reports',
    features: ['Financial Reports', 'Occupancy Reports', 'Revenue Reports'],
  },
  {
    name: 'Admin',
    features: ['User Management', 'System Config', 'Security', 'Audit Logs'],
  },
]

const ALL_FEATURES = FEATURE_CATEGORIES.flatMap((c) => c.features)

const ROLES = ['admin', 'gm', 'manager', 'supervisor', 'staff'] as const

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  gm: 'GM',
  manager: 'Manager',
  supervisor: 'Supervisor',
  staff: 'Staff',
}

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-rose-100 text-rose-700 border-rose-200',
  gm: 'bg-violet-100 text-violet-700 border-violet-200',
  manager: 'bg-amber-100 text-amber-700 border-amber-200',
  supervisor: 'bg-teal-100 text-teal-700 border-teal-200',
  staff: 'bg-slate-100 text-slate-600 border-slate-200',
}

// ─── Permission Level Helpers ───────────────────────────────────
const CYCLE_ORDER: PermissionLevel[] = ['none', 'view', 'full']

function cyclePermission(current: PermissionLevel): PermissionLevel {
  const idx = CYCLE_ORDER.indexOf(current)
  return CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length]
}

// ─── Component ──────────────────────────────────────────────────
export function RolesPermissionsView() {
  const queryClient = useQueryClient()

  // ── Local state ──
  const [selectedUserId, setSelectedUserId] = useState<string>('')
  const [editingOverrides, setEditingOverrides] = useState<Record<string, PermissionLevel> | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(FEATURE_CATEGORIES.map((c) => c.name))
  )
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  // ── Queries ──
  const usersQuery = useQuery<UsersResponse>({
    queryKey: ['auth-users-for-permissions'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?pageSize=100'),
    staleTime: 30_000,
  })

  const customOverridesQuery = useQuery<UserPermissionData[]>({
    queryKey: ['staff-permissions-all'],
    queryFn: () => apiFetch<UserPermissionData[]>('/api/admin/staff-permissions'),
    staleTime: 15_000,
  })

  const selectedUserPermsQuery = useQuery<UserPermissionData>({
    queryKey: ['staff-permissions-user', selectedUserId],
    queryFn: () => apiFetch<UserPermissionData>(`/api/admin/staff-permissions?userId=${selectedUserId}`),
    enabled: !!selectedUserId,
    staleTime: 10_000,
  })

  // ── Mutations ──
  const saveMutation = useMutation({
    mutationFn: async ({ userId, permissions }: { userId: string; permissions: Record<string, PermissionLevel> }) => {
      return apiFetch('/api/admin/staff-permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, permissions }),
      })
    },
    onSuccess: () => {
      toast.success('Permissions saved successfully')
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-all'] })
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-user'] })
      setHasUnsavedChanges(false)
      setEditingOverrides(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save permissions'),
  })

  const resetMutation = useMutation({
    mutationFn: async (userId: string) => {
      return apiFetch('/api/admin/staff-permissions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      })
    },
    onSuccess: () => {
      toast.success('Permissions reset to role defaults')
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-all'] })
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-user'] })
      setHasUnsavedChanges(false)
      setEditingOverrides(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to reset permissions'),
  })

  // ── Derived data ──
  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data])
  const customOverridesList = useMemo(() => customOverridesQuery.data ?? [], [customOverridesQuery.data])

  const usersWithOverrides = useMemo(() => {
    const overrideUserIds = new Set(customOverridesList.map((o) => o.userId))
    return users.filter((u) => overrideUserIds.has(u.id))
  }, [users, customOverridesList])

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId),
    [users, selectedUserId]
  )

  // ── Effective permissions for the selected user's override editing ──
  const effectiveOverrides = useMemo(() => {
    if (!selectedUser) return null
    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}

    if (editingOverrides !== null) {
      return getEffectivePermissions(role, editingOverrides)
    }

    if (selectedUserPermsQuery.data?.customPermissions) {
      return getEffectivePermissions(role, selectedUserPermsQuery.data.customPermissions)
    }

    return { ...basePerms }
  }, [selectedUser, editingOverrides, selectedUserPermsQuery.data])

  // ── Which features have custom overrides for the selected user ──
  const overrideDiff = useMemo(() => {
    if (!selectedUser) return new Set<string>()
    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const current = editingOverrides ?? selectedUserPermsQuery.data?.customPermissions ?? null
    if (!current) return new Set<string>()
    const diff = new Set<string>()
    for (const [feature, level] of Object.entries(current)) {
      if (basePerms[feature] !== level) {
        diff.add(feature)
      }
    }
    return diff
  }, [selectedUser, editingOverrides, selectedUserPermsQuery.data])

  // ── Handlers ──
  const toggleCategory = useCallback((cat: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }, [])

  const handleSelectUser = useCallback((userId: string) => {
    setSelectedUserId(userId)
    setEditingOverrides(null)
    setHasUnsavedChanges(false)
  }, [])

  const handleOverrideCellClick = useCallback((feature: string) => {
    if (!selectedUser) return

    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const currentOverrides = editingOverrides ?? selectedUserPermsQuery.data?.customPermissions ?? {}
    const effective = getEffectivePermissions(role, currentOverrides)
    const currentLevel = effective[feature] ?? basePerms[feature] ?? 'none'
    const nextLevel = cyclePermission(currentLevel)

    setEditingOverrides((prev) => {
      const base = prev ?? selectedUserPermsQuery.data?.customPermissions ?? {}
      // If the next level matches the role default, remove the override
      if (nextLevel === basePerms[feature]) {
        const next = { ...base }
        delete next[feature]
        return Object.keys(next).length > 0 ? next : null
      }
      return { ...base, [feature]: nextLevel }
    })
    setHasUnsavedChanges(true)
  }, [selectedUser, editingOverrides, selectedUserPermsQuery.data])

  const handleSave = useCallback(() => {
    if (!selectedUserId || !editingOverrides) return
    saveMutation.mutate({ userId: selectedUserId, permissions: editingOverrides })
  }, [selectedUserId, editingOverrides, saveMutation])

  const handleReset = useCallback(() => {
    if (!selectedUserId) return
    resetMutation.mutate(selectedUserId)
  }, [selectedUserId, resetMutation])

  // ── Permission cell component ──
  const PermCell = ({
    level,
    isOverride,
    onClick,
  }: {
    level: PermissionLevel
    isOverride?: boolean
    onClick?: () => void
  }) => {
    const config = {
      full: {
        icon: <Check className="size-3.5" strokeWidth={2.5} />,
        bg: 'bg-emerald-50 hover:bg-emerald-100',
        border: 'border-emerald-200',
        text: 'text-emerald-600',
      },
      view: {
        icon: <Eye className="size-3.5" />,
        bg: 'bg-amber-50 hover:bg-amber-100',
        border: 'border-amber-200',
        text: 'text-amber-600',
      },
      none: {
        icon: <X className="size-3.5" />,
        bg: 'bg-slate-50 hover:bg-slate-100',
        border: 'border-slate-200',
        text: 'text-slate-400',
      },
    }[level]

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onClick}
            className={cn(
              'relative flex items-center justify-center w-full h-8 rounded-md border transition-all duration-150 cursor-pointer',
              config.bg,
              config.border,
              onClick && 'cursor-pointer',
              !onClick && 'cursor-default',
              isOverride && 'ring-2 ring-inset ring-blue-400/60',
            )}
          >
            <span className={cn('flex items-center justify-center', config.text)}>
              {config.icon}
            </span>
            {isOverride && (
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">
          {level === 'full' ? 'Full Access' : level === 'view' ? 'View Only' : 'No Access'}
          {isOverride && ' (custom override)'}
        </TooltipContent>
      </Tooltip>
    )
  }

  // ── Loading state ──
  if (usersQuery.isLoading) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* ── Toolbar ── */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <Shield className="size-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-700">Roles & Permissions</h2>
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
            {ALL_FEATURES.length} features × {ROLES.length} roles
          </Badge>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-500">
          {/* Legend */}
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-emerald-50 border border-emerald-200">
                <Check className="size-3 text-emerald-600" strokeWidth={2.5} />
              </span>
              Full
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-amber-50 border border-amber-200">
                <Eye className="size-3 text-amber-600" />
              </span>
              View
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-slate-50 border border-slate-200">
                <X className="size-3 text-slate-400" />
              </span>
              None
            </span>
            <span className="flex items-center gap-1 ml-2">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-white border-2 border-blue-400/60">
                <span className="flex h-1.5 w-1.5 rounded-full bg-blue-500" />
              </span>
              Custom
            </span>
          </div>
        </div>
      </div>

      {/* ── Permission Matrix ── */}
      <Card className="flex-1 min-h-0 overflow-hidden">
        <CardContent className="p-0 h-full">
          <ScrollArea className="h-full">
            <div className="min-w-[680px]">
              {/* Table header */}
              <div className="sticky top-0 z-10 bg-white border-b border-slate-200">
                <div className="flex">
                  <div className="w-48 shrink-0 px-3 py-2 text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Feature
                  </div>
                  {ROLES.map((role) => (
                    <div
                      key={role}
                      className="w-28 shrink-0 px-2 py-2 flex items-center justify-center"
                    >
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[11px] font-semibold px-2.5 py-0.5 border',
                          ROLE_COLORS[role],
                        )}
                      >
                        {ROLE_LABELS[role]}
                      </Badge>
                    </div>
                  ))}
                  <div className="flex-1" />
                </div>
              </div>

              {/* Table body */}
              <div className="divide-y divide-slate-100">
                {FEATURE_CATEGORIES.map((category) => {
                  const isExpanded = expandedCategories.has(category.name)
                  return (
                    <div key={category.name}>
                      {/* Category header row */}
                      <button
                        type="button"
                        onClick={() => toggleCategory(category.name)}
                        className="w-full flex items-center gap-2 px-3 py-2 bg-slate-50/80 hover:bg-slate-100/80 transition-colors cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="size-3.5 text-slate-400" />
                        ) : (
                          <ChevronUp className="size-3.5 text-slate-400" />
                        )}
                        <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                          {category.name}
                        </span>
                        <span className="text-[10px] text-slate-400 ml-1">
                          ({category.features.length})
                        </span>
                      </button>

                      {/* Feature rows */}
                      {isExpanded && category.features.map((feature) => (
                        <div
                          key={feature}
                          className="flex items-center hover:bg-slate-50/50 transition-colors"
                        >
                          <div className="w-48 shrink-0 px-3 py-1.5 text-sm text-slate-700 truncate">
                            {feature}
                          </div>
                          {ROLES.map((role) => {
                            const rolePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
                            const level = rolePerms[feature] ?? 'none'
                            return (
                              <div key={role} className="w-28 shrink-0 px-2 py-1">
                                <PermCell level={level} />
                              </div>
                            )
                          })}
                          <div className="flex-1" />
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── User-Specific Overrides Section ── */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center gap-3 mb-3">
            <UserCog className="size-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-700">User-Specific Overrides</h3>
            {usersWithOverrides.length > 0 && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                {usersWithOverrides.length} user{usersWithOverrides.length !== 1 ? 's' : ''} with custom permissions
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-3 mb-4">
            <Select value={selectedUserId} onValueChange={handleSelectUser}>
              <SelectTrigger className="w-72" size="sm">
                <SelectValue placeholder="Select a user to manage overrides…" />
              </SelectTrigger>
              <SelectContent>
                {users
                  .filter((u) => u.active)
                  .sort((a, b) => {
                    const levelDiff = (ROLE_HIERARCHY[b.role] ?? 1) - (ROLE_HIERARCHY[a.role] ?? 1)
                    if (levelDiff !== 0) return levelDiff
                    return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)
                  })
                  .map((u) => {
                    const hasOverride = customOverridesList.some((o) => o.userId === u.id)
                    return (
                      <SelectItem key={u.id} value={u.id}>
                        <span className="flex items-center gap-2">
                          <span>{u.firstName} {u.lastName}</span>
                          <Badge
                            variant="outline"
                            className={cn('text-[9px] px-1 py-0 border', ROLE_COLORS[u.role] || ROLE_COLORS.staff)}
                          >
                            {ROLE_LABELS[u.role] || u.role}
                          </Badge>
                          {hasOverride && (
                            <span className="flex h-2 w-2 rounded-full bg-blue-500" />
                          )}
                        </span>
                      </SelectItem>
                    )
                  })}
              </SelectContent>
            </Select>

            {selectedUser && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Role: <strong className="text-slate-700">{ROLE_LABELS[selectedUser.role] || selectedUser.role}</strong></span>
                <Separator orientation="vertical" className="h-4" />
                <span>Email: <strong className="text-slate-700">{selectedUser.email}</strong></span>
                {overrideDiff.size > 0 && (
                  <>
                    <Separator orientation="vertical" className="h-4" />
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-blue-200 text-blue-600 bg-blue-50">
                      {overrideDiff.size} override{overrideDiff.size !== 1 ? 's' : ''}
                    </Badge>
                  </>
                )}
              </div>
            )}

            <div className="ml-auto flex items-center gap-2">
              {selectedUserId && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleReset}
                    disabled={resetMutation.isPending || (!selectedUserPermsQuery.data?.customPermissions && !editingOverrides)}
                    className="h-7 text-xs gap-1.5"
                  >
                    {resetMutation.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="size-3.5" />
                    )}
                    Reset to Default
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSave}
                    disabled={saveMutation.isPending || !hasUnsavedChanges || !editingOverrides}
                    className="h-7 text-xs gap-1.5"
                  >
                    {saveMutation.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Save Overrides
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* User override matrix */}
          {selectedUserId && selectedUser ? (
            selectedUserPermsQuery.isLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-5 animate-spin text-slate-400" />
              </div>
            ) : effectiveOverrides ? (
              <ScrollArea className="max-h-72">
                <div className="min-w-[500px]">
                  {/* Override matrix header */}
                  <div className="flex border-b border-slate-200 bg-slate-50/50">
                    <div className="w-48 shrink-0 px-3 py-1.5 text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                      Feature
                    </div>
                    <div className="w-28 shrink-0 px-2 py-1.5 text-[11px] font-medium text-slate-500 uppercase tracking-wider text-center">
                      Role Default
                    </div>
                    <div className="w-28 shrink-0 px-2 py-1.5 text-[11px] font-medium text-slate-500 uppercase tracking-wider text-center">
                      Effective
                    </div>
                    <div className="flex-1" />
                  </div>

                  {/* Override matrix body */}
                  <div className="divide-y divide-slate-100">
                    {FEATURE_CATEGORIES.map((category) => (
                      <div key={category.name}>
                        {/* Mini category header */}
                        <div className="flex items-center px-3 py-1 bg-slate-50/40">
                          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                            {category.name}
                          </span>
                        </div>
                        {category.features.map((feature) => {
                          const role = selectedUser.role
                          const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
                          const defaultLevel = basePerms[feature] ?? 'none'
                          const currentLevel = effectiveOverrides[feature] ?? 'none'
                          const isOverridden = defaultLevel !== currentLevel

                          return (
                            <div
                              key={feature}
                              className={cn(
                                'flex items-center hover:bg-slate-50/50 transition-colors',
                                isOverridden && 'bg-blue-50/30',
                              )}
                            >
                              <div className="w-48 shrink-0 px-3 py-1.5 text-sm text-slate-700 truncate">
                                {feature}
                              </div>
                              <div className="w-28 shrink-0 px-2 py-1">
                                <PermCell level={defaultLevel} />
                              </div>
                              <div className="w-28 shrink-0 px-2 py-1">
                                <PermCell
                                  level={currentLevel}
                                  isOverride={isOverridden}
                                  onClick={() => handleOverrideCellClick(feature)}
                                />
                              </div>
                              <div className="flex-1" />
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </ScrollArea>
            ) : null
          ) : (
            /* No user selected — show users with overrides summary */
            <div className="space-y-2">
              {usersWithOverrides.length > 0 ? (
                <div className="rounded-md border border-slate-200 divide-y divide-slate-100">
                  {usersWithOverrides.map((u) => {
                    const overrideData = customOverridesList.find((o) => o.userId === u.id)
                    const diffCount = overrideData?.customPermissions
                      ? Object.entries(overrideData.customPermissions).filter(([feat, lvl]) => {
                          const base = DEFAULT_PERMISSIONS[u.role] ?? DEFAULT_PERMISSIONS.staff ?? {}
                          return base[feat] !== lvl
                        }).length
                      : 0
                    return (
                      <div
                        key={u.id}
                        className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer transition-colors"
                        onClick={() => handleSelectUser(u.id)}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-slate-700">{u.firstName} {u.lastName}</span>
                          <Badge
                            variant="outline"
                            className={cn('text-[9px] px-1 py-0 border', ROLE_COLORS[u.role] || ROLE_COLORS.staff)}
                          >
                            {ROLE_LABELS[u.role] || u.role}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-500">{diffCount} override{diffCount !== 1 ? 's' : ''}</span>
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-blue-200 text-blue-600 bg-blue-50">
                            Custom
                          </Badge>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 text-slate-400">
                  <Users className="size-8 mb-2 opacity-40" />
                  <p className="text-sm">No users have custom permission overrides</p>
                  <p className="text-xs mt-1">Select a user above to create custom overrides</p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
