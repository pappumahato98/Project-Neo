'use client'

import { useState, useMemo, useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Shield, Search, ChevronDown, ChevronRight, Save, RotateCcw,
  AlertTriangle, Loader2, Users, UserCog, KeyRound,
  Settings, Lock, CheckCircle, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  DEFAULT_PERMISSIONS, ROLE_HIERARCHY, getEffectivePermissions,
} from '@/lib/permissions'
import type { PermissionLevel } from '@/lib/permissions'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, SuccessDialog } from '@/components/shared/states'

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
  counts: {
    active: number
    inactive: number
    roleBreakdown: Record<string, number>
  }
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

// ─── CRUD Permission Model ──────────────────────────────────────
interface CrudPermissions {
  create: boolean
  modify: boolean
  read: boolean
  delete: boolean
}

const FULL_CRUD: CrudPermissions = { create: true, modify: true, read: true, delete: true }
const VIEW_CRUD: CrudPermissions = { create: false, modify: false, read: true, delete: false }
const NONE_CRUD: CrudPermissions = { create: false, modify: false, read: false, delete: false }

function permissionLevelToCrud(level: PermissionLevel): CrudPermissions {

  switch (level) {
    case 'full': return FULL_CRUD
    case 'view': return VIEW_CRUD
    default: return NONE_CRUD
  }
}

function crudToPermissionLevel(crud: CrudPermissions): PermissionLevel {
  if (crud.create && crud.modify && crud.read && crud.delete) return 'full'
  if (!crud.create && !crud.modify && crud.read && !crud.delete) return 'view'
  if (!crud.create && !crud.modify && !crud.read && !crud.delete) return 'none'
  // Mixed: if read is on, treat as view; otherwise none
  return crud.read ? 'view' : 'none'
}

const CRUD_KEYS: (keyof CrudPermissions)[] = ['create', 'modify', 'read', 'delete']
const CRUD_LABELS: Record<keyof CrudPermissions, string> = {
  create: 'Create',
  modify: 'Modify',
  read: 'Read',
  delete: 'Delete',
}

// ─── Feature Categories ─────────────────────────────────────────
const FEATURE_CATEGORIES: { name: string; icon: string; features: string[] }[] = [
  {
    name: 'Front Desk',
    icon: '🏨',
    features: ['Reservations', 'Check-In/Out', 'Guest Folio', 'Room Assignment'],
  },
  {
    name: 'Rooms',
    icon: '🛏️',
    features: ['Room Board', 'Room Types', 'Restrictions'],
  },
  {
    name: 'Housekeeping',
    icon: '🧹',
    features: ['Task Board', 'Inspections', 'Lost & Found'],
  },
  {
    name: 'POS',
    icon: '🍽️',
    features: ['Restaurant', 'Bar & Lounge', 'Kitchen Display'],
  },
  {
    name: 'Accounting',
    icon: '💰',
    features: ['Chart of Accounts', 'Journal Entries', 'Invoices', 'Budgets'],
  },
  {
    name: 'HR & Payroll',
    icon: '👥',
    features: ['Staff Directory', 'Attendance', 'Payroll', 'Leave'],
  },
  {
    name: 'Reports',
    icon: '📊',
    features: ['Financial Reports', 'Occupancy Reports', 'Revenue Reports'],
  },
  {
    name: 'Admin',
    icon: '⚙️',
    features: ['User Management', 'System Config', 'Security', 'Audit Logs'],
  },
]

const ALL_FEATURES = FEATURE_CATEGORIES.flatMap((c) => c.features)

// ─── Role config ────────────────────────────────────────────────
const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400',
  gm: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-900/30 dark:text-purple-400',
  manager: 'bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-400',
  supervisor: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400',
  staff: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-900/30 dark:text-slate-400',
}

const ROLE_BADGE_COLORS: Record<string, string> = {
  admin: 'bg-red-500 text-white',
  gm: 'bg-purple-500 text-white',
  manager: 'bg-teal-500 text-white',
  supervisor: 'bg-amber-500 text-white',
  staff: 'bg-slate-500 text-white',
}

const ROLE_DISPLAY: Record<string, string> = {
  admin: 'Administrator',
  gm: 'General Manager',
  manager: 'Manager',
  supervisor: 'Supervisor',
  staff: 'Staff',
}

// ─── Component ──────────────────────────────────────────────────
export function RolesPermissionsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // ── Local state ──
  const [selectedUserId, setSelectedUserId] = useState<string>('')
  const [editingOverrides, setEditingOverrides] = useState<Record<string, PermissionLevel> | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(FEATURE_CATEGORIES.map((c) => c.name))
  )
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [staffSearch, setStaffSearch] = useState('')
  const [moduleSearch, setModuleSearch] = useState('')
  const [showAdminWarning, setShowAdminWarning] = useState(false)
  const [savedSuccess, setSavedSuccess] = useState<{ userId: string; count: number } | null>(null)

  // ── Queries ──
  const usersQuery = useQuery<UsersResponse>({
    queryKey: ['auth-users-for-permissions', pid],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?pageSize=100'),
    staleTime: 30_000,
  })

  const customOverridesQuery = useQuery<UserPermissionData[]>({
    queryKey: ['staff-permissions-all', pid],
    queryFn: () => apiFetch<UserPermissionData[]>('/api/admin/staff-permissions'),
    staleTime: 15_000,
  })

  const selectedUserPermsQuery = useQuery<UserPermissionData>({
    queryKey: ['staff-permissions-user', pid, selectedUserId],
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
    onSuccess: (_, { userId }) => {
      setSavedSuccess({
        userId,
        count: Object.keys(editingOverrides ?? {}).length,
      })
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-all', pid] })
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-user', pid] })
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
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-all', pid] })
      queryClient.invalidateQueries({ queryKey: ['staff-permissions-user', pid] })
      setHasUnsavedChanges(false)
      setEditingOverrides(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to reset permissions'),
  })

  // ── Derived data ──
  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data])
  const totalStaff = usersQuery.data?.total ?? 0

  const savedUser = savedSuccess ? users.find((u) => u.id === savedSuccess.userId) : null
  const savedUserName = savedUser ? `${savedUser.firstName} ${savedUser.lastName}`.trim() : 'Staff member'

  const filteredUsers = useMemo(() => {
    if (!staffSearch) return users.filter((u) => u.active)
    const q = staffSearch.toLowerCase()
    return users.filter((u) =>
      u.active &&
      (`${u.firstName} ${u.lastName}`.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q))
    )
  }, [users, staffSearch])

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId),
    [users, selectedUserId]
  )

  const isAdmin = selectedUser?.role === 'admin'

  // ── Effective permissions ──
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

  // ── Override diff ──
  const overrideDiff = useMemo(() => {
    if (!selectedUser) return new Set<string>()
    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const current = editingOverrides ?? selectedUserPermsQuery.data?.customPermissions ?? null
    if (!current) return new Set<string>()
    const diff = new Set<string>()
    for (const [feature, level] of Object.entries(current)) {
      if (basePerms[feature] !== level) diff.add(feature)
    }
    return diff
  }, [selectedUser, editingOverrides, selectedUserPermsQuery.data])

  // ── Filtered categories ──
  const filteredCategories = useMemo(() => {
    if (!moduleSearch) return FEATURE_CATEGORIES
    const q = moduleSearch.toLowerCase()
    return FEATURE_CATEGORIES
      .map((cat) => ({
        ...cat,
        features: cat.features.filter((f) => f.toLowerCase().includes(q)),
      }))
      .filter((cat) => cat.features.length > 0 || cat.name.toLowerCase().includes(q))
  }, [moduleSearch])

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
    setShowAdminWarning(false)
  }, [])

  const handleCrudToggle = useCallback((feature: string, key: keyof CrudPermissions) => {
    if (!selectedUser) return

    // Admin protection: warn if trying to reduce admin access
    if (isAdmin) {
      setShowAdminWarning(true)
      setTimeout(() => setShowAdminWarning(false), 3000)
      return
    }

    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const currentOverrides = editingOverrides ?? selectedUserPermsQuery.data?.customPermissions ?? {}
    const effective = getEffectivePermissions(role, currentOverrides)
    const currentLevel = effective[feature] ?? basePerms[feature] ?? 'none'
    const currentCrud = permissionLevelToCrud(currentLevel)

    // Toggle the specific CRUD key
    const newCrud = { ...currentCrud, [key]: !currentCrud[key] }
    const newLevel = crudToPermissionLevel(newCrud)

    setEditingOverrides((prev) => {
      const base = prev ?? selectedUserPermsQuery.data?.customPermissions ?? {}
      if (newLevel === basePerms[feature]) {
        const next = { ...base }
        delete next[feature]
        return Object.keys(next).length > 0 ? next : null
      }
      return { ...base, [feature]: newLevel }
    })
    setHasUnsavedChanges(true)
  }, [selectedUser, isAdmin, editingOverrides, selectedUserPermsQuery.data])

  const handleCategoryToggleAll = useCallback((categoryName: string, key: keyof CrudPermissions, enable: boolean) => {
    if (!selectedUser || isAdmin) {
      if (isAdmin) {
        setShowAdminWarning(true)
        setTimeout(() => setShowAdminWarning(false), 3000)
      }
      return
    }

    const category = FEATURE_CATEGORIES.find((c) => c.name === categoryName)
    if (!category) return

    const role = selectedUser.role
    const basePerms = DEFAULT_PERMISSIONS[role] ?? DEFAULT_PERMISSIONS.staff ?? {}
    const currentOverrides = editingOverrides ?? selectedUserPermsQuery.data?.customPermissions ?? {}

    setEditingOverrides((prev) => {
      const base = { ...(prev ?? selectedUserPermsQuery.data?.customPermissions ?? {}) }
      for (const feature of category.features) {
        const effective = getEffectivePermissions(role, base)
        const currentLevel = effective[feature] ?? basePerms[feature] ?? 'none'
        const currentCrud = permissionLevelToCrud(currentLevel)
        const newCrud = { ...currentCrud, [key]: enable }
        const newLevel = crudToPermissionLevel(newCrud)

        if (newLevel === basePerms[feature]) {
          delete base[feature]
        } else {
          base[feature] = newLevel
        }
      }
      return Object.keys(base).length > 0 ? base : null
    })
    setHasUnsavedChanges(true)
  }, [selectedUser, isAdmin, editingOverrides, selectedUserPermsQuery.data])

  const handleSave = useCallback(() => {
    if (!selectedUserId || !editingOverrides) return
    saveMutation.mutate({ userId: selectedUserId, permissions: editingOverrides })
  }, [selectedUserId, editingOverrides, saveMutation])

  const handleReset = useCallback(() => {
    if (!selectedUserId) return
    resetMutation.mutate(selectedUserId)
  }, [selectedUserId, resetMutation])

  const getInitials = (first: string, last: string) =>
    `${first.charAt(0)}${last.charAt(0)}`.toUpperCase()

  // ── Loading state ──
  if (usersQuery.isLoading) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <LoadingState variant="page" label="Loading staff permissions…" />
      </div>
    )
  }

  // ── Error state — users query failed ──
  if (usersQuery.isError) {
    return (
      <div className="p-4">
        <ErrorState
          message={(usersQuery.error as Error)?.message}
          onRetry={() => void usersQuery.refetch()}
          retryLabel="Reload staff"
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 p-4 md:p-5">
      {/* ── 1. Page Header ── */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
          <Shield className="size-5 text-amber-600 dark:text-amber-400" />
        </div>
        <div>
          <h2 className="text-lg font-semibold leading-tight">Staff Permissions</h2>
          <p className="text-sm text-muted-foreground">Manage Per Staff Role-Based Access Control (RBAC)</p>
        </div>
      </div>

      {/* ── 2. Staff Members Section ── */}
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex size-6 items-center justify-center rounded bg-blue-100 dark:bg-blue-900/30">
              <Users className="size-3.5 text-blue-600 dark:text-blue-400" />
            </div>
            <span className="text-sm font-semibold">Staff Members</span>
            <Badge variant="secondary" className="text-xs">
              {totalStaff} staff
            </Badge>
          </div>
          <div className="relative w-72">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search by Staff Name, Email, Role..."
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              className="border-blue-400 pl-9 focus-visible:border-blue-500 focus-visible:ring-blue-500/20 dark:border-blue-600"
            />
          </div>
        </div>

        {/* Staff member cards */}
        <ScrollArea className="max-h-40">
          {filteredUsers.length === 0 ? (
            staffSearch ? (
              <NoResultsState
                query={staffSearch}
                searchLabel="staff members"
                onClear={() => setStaffSearch('')}
                size="sm"
              />
            ) : (
              <EmptyState
                size="sm"
                icon={Users}
                title="No active staff members"
                description="Active staff will appear here once added in User Management."
              />
            )
          ) : (
            <div className="flex flex-wrap gap-2">
              {filteredUsers.map((user) => {
              const isSelected = user.id === selectedUserId
              const isUserAdmin = user.role === 'admin'
              const hasOverride = customOverridesQuery.data?.some((o) => o.userId === user.id)
              return (
                <button
                  key={user.id}
                  onClick={() => handleSelectUser(user.id)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-3 py-2 transition-all',
                    isSelected
                      ? 'border-primary/50 bg-primary/5 ring-1 ring-primary/20'
                      : 'border-border bg-background hover:bg-muted/50'
                  )}
                >
                  <Avatar className="size-7 ring-1 ring-border">
                    <AvatarFallback className="text-[9px] font-medium">
                      {getInitials(user.firstName, user.lastName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="text-left">
                    <p className="text-xs font-medium leading-tight">
                      {user.firstName} {user.lastName}
                    </p>
                    <p className="text-[10px] text-muted-foreground">{user.email}</p>
                  </div>
                  <Badge className={cn('text-[9px] px-1 py-0', ROLE_BADGE_COLORS[user.role] ?? ROLE_BADGE_COLORS.staff)}>
                    {user.role}
                  </Badge>
                  {isUserAdmin && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Shield className="size-3 text-amber-500" />
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">Full access — cannot be reduced</TooltipContent>
                    </Tooltip>
                  )}
                  {hasOverride && (
                    <span className="flex size-1.5 rounded-full bg-blue-500" />
                  )}
                </button>
              )
            })}
            </div>
          )}
        </ScrollArea>

        {selectedUser && (
          <div className="mt-2 flex items-center gap-2 border-t pt-2 text-xs text-muted-foreground">
            <span>Selected: <strong className="text-foreground">{selectedUser.firstName} {selectedUser.lastName}</strong></span>
            <Separator orientation="vertical" className="h-3" />
            <span>Role: <strong className="text-foreground">{ROLE_DISPLAY[selectedUser.role] ?? selectedUser.role}</strong></span>
            {overrideDiff.size > 0 && (
              <>
                <Separator orientation="vertical" className="h-3" />
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-blue-200 text-blue-600 bg-blue-50 dark:border-blue-800 dark:text-blue-400 dark:bg-blue-900/20">
                  {overrideDiff.size} override{overrideDiff.size !== 1 ? 's' : ''}
                </Badge>
              </>
            )}
            {isAdmin && (
              <>
                <Separator orientation="vertical" className="h-3" />
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-200 text-amber-600 bg-amber-50 dark:border-amber-800 dark:text-amber-400 dark:bg-amber-900/20">
                  <Shield className="mr-1 size-3" /> Full Access — Protected
                </Badge>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Admin Warning ── */}
      {showAdminWarning && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          <span>Admin users have full system access that cannot be reduced. This protects system integrity.</span>
          <button onClick={() => setShowAdminWarning(false)} className="ml-auto text-amber-500 hover:text-amber-700">
            ✕
          </button>
        </div>
      )}

      {/* ── 3. Permission Matrix Section ── */}
      {selectedUserId && selectedUser ? (
        selectedUserPermsQuery.isLoading ? (
          <div className="py-8">
            <LoadingState variant="table" rows={8} columns={5} label="Loading permissions…" />
          </div>
        ) : selectedUserPermsQuery.isError ? (
          <div className="py-8">
            <ErrorState
              message={(selectedUserPermsQuery.error as Error)?.message}
              onRetry={() => void selectedUserPermsQuery.refetch()}
              retryLabel="Reload permissions"
            />
          </div>
        ) : effectiveOverrides ? (
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              {/* Permission table toolbar */}
              <div className="flex items-center justify-between border-b px-4 py-3">
                <div className="flex items-center gap-3">
                  <UserCog className="size-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">Permission Matrix</span>
                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                    {ALL_FEATURES.length} features
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  {hasUnsavedChanges && (
                    <span className="text-xs text-amber-600 dark:text-amber-400">Unsaved changes</span>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleReset}
                    disabled={resetMutation.isPending || (!selectedUserPermsQuery.data?.customPermissions && !editingOverrides)}
                    className="h-7 text-xs gap-1.5"
                  >
                    {resetMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                    Reset
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSave}
                    disabled={saveMutation.isPending || !hasUnsavedChanges || !editingOverrides}
                    className="h-7 text-xs gap-1.5"
                  >
                    {saveMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
                    Save
                  </Button>
                </div>
              </div>

              {/* Search + CRUD toggle header row */}
              <div className="flex items-center justify-between border-b bg-slate-50/50 px-4 py-2 dark:bg-slate-900/30">
                <div className="relative w-64">
                  <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder="Filter by Modules or Pages..."
                    value={moduleSearch}
                    onChange={(e) => setModuleSearch(e.target.value)}
                    className="h-7 pl-8 text-xs"
                  />
                </div>
                <div className="flex items-center gap-3">
                  {CRUD_KEYS.map((key) => (
                    <span key={key} className="w-16 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {CRUD_LABELS[key]}
                    </span>
                  ))}
                </div>
              </div>

              {/* Permission table body */}
              <ScrollArea className="max-h-[420px]">
                <div className="divide-y divide-border">
                  {filteredCategories.length === 0 && moduleSearch ? (
                    <NoResultsState
                      query={moduleSearch}
                      searchLabel="modules or pages"
                      onClear={() => setModuleSearch('')}
                      size="sm"
                      className="py-8"
                    />
                  ) : (
                    filteredCategories.map((category) => {
                    const isExpanded = expandedCategories.has(category.name)
                    // Compute category-level CRUD state (plain computation, not a hook)
                    const categoryCrudState: Record<keyof CrudPermissions, { allOn: boolean; allOff: boolean }> = {
                      create: { allOn: true, allOff: true },
                      modify: { allOn: true, allOff: true },
                      read: { allOn: true, allOff: true },
                      delete: { allOn: true, allOff: true },
                    }
                    for (const feature of category.features) {
                      const level = effectiveOverrides[feature] ?? 'none'
                      const crud = permissionLevelToCrud(level)
                      for (const k of CRUD_KEYS) {
                        if (crud[k]) categoryCrudState[k].allOff = false
                        else categoryCrudState[k].allOn = false
                      }
                    }

                    return (
                      <div key={category.name}>
                        {/* Category header row */}
                        <div
                          className="flex items-center justify-between bg-slate-50/80 px-4 py-2 dark:bg-slate-900/40"
                        >
                          <button
                            type="button"
                            onClick={() => toggleCategory(category.name)}
                            className="flex items-center gap-2"
                          >
                            {isExpanded ? (
                              <ChevronDown className="size-3.5 text-muted-foreground" />
                            ) : (
                              <ChevronRight className="size-3.5 text-muted-foreground" />
                            )}
                            <span className="text-[10px]">{category.icon}</span>
                            <span className="text-xs font-semibold uppercase tracking-wide text-foreground">
                              {category.name}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              ({category.features.length})
                            </span>
                          </button>

                          {/* Category-level CRUD toggles */}
                          <div className="flex items-center gap-3">
                            {CRUD_KEYS.map((key) => {
                              const { allOn, allOff } = categoryCrudState[key]
                              const isIndeterminate = !allOn && !allOff
                              return (
                                <Tooltip key={key}>
                                  <TooltipTrigger asChild>
                                    <button
                                      type="button"
                                      onClick={() => handleCategoryToggleAll(category.name, key, allOff)}
                                      disabled={isAdmin}
                                      className={cn(
                                        'relative flex items-center justify-center w-16 h-6 rounded-md border transition-all',
                                        allOn && 'bg-emerald-500 border-emerald-500',
                                        allOff && 'bg-slate-100 border-slate-200 dark:bg-slate-800 dark:border-slate-700',
                                        isIndeterminate && 'bg-amber-100 border-amber-300 dark:bg-amber-900/30 dark:border-amber-700',
                                        isAdmin && 'cursor-not-allowed opacity-60',
                                        !isAdmin && 'cursor-pointer hover:opacity-80',
                                      )}
                                    >
                                      {allOn ? (
                                        <CheckCircle className="size-3.5 text-white" />
                                      ) : allOff ? (
                                        <XCircle className="size-3.5 text-slate-400" />
                                      ) : (
                                        <span className="text-[9px] font-medium text-amber-600 dark:text-amber-400">MIX</span>
                                      )}
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent className="text-xs">
                                    {allOn ? `All ${CRUD_LABELS[key]}` : allOff ? `None ${CRUD_LABELS[key]}` : `Mixed ${CRUD_LABELS[key]}`}
                                    {isAdmin && ' — Admin protected'}
                                  </TooltipContent>
                                </Tooltip>
                              )
                            })}
                          </div>
                        </div>

                        {/* Feature rows */}
                        {isExpanded && category.features.map((feature) => {
                          const level = effectiveOverrides[feature] ?? 'none'
                          const crud = permissionLevelToCrud(level)
                          const isOverridden = overrideDiff.has(feature)
                          const basePerms = DEFAULT_PERMISSIONS[selectedUser.role] ?? DEFAULT_PERMISSIONS.staff ?? {}
                          const defaultLevel = basePerms[feature] ?? 'none'

                          return (
                            <div
                              key={feature}
                              className={cn(
                                'flex items-center justify-between px-4 py-1.5 transition-colors',
                                'hover:bg-slate-50/50 dark:hover:bg-slate-900/20',
                                isOverridden && 'bg-blue-50/30 dark:bg-blue-900/10',
                              )}
                            >
                              <div className="flex items-center gap-2">
                                <span className="text-sm text-foreground">{feature}</span>
                                {isOverridden && (
                                  <Badge variant="outline" className="text-[9px] px-1 py-0 border-blue-200 text-blue-600 bg-blue-50 dark:border-blue-800 dark:text-blue-400 dark:bg-blue-900/20">
                                    Custom
                                  </Badge>
                                )}
                              </div>

                              {/* Per-feature CRUD toggles */}
                              <div className="flex items-center gap-3">
                                {CRUD_KEYS.map((key) => {
                                  const isOn = crud[key]
                                  return (
                                    <Tooltip key={key}>
                                      <TooltipTrigger asChild>
                                        <button
                                          type="button"
                                          onClick={() => handleCrudToggle(feature, key)}
                                          disabled={isAdmin}
                                          className={cn(
                                            'flex items-center justify-center w-16 h-7 rounded-md border transition-all duration-150',
                                            isOn
                                              ? 'bg-emerald-50 border-emerald-200 dark:bg-emerald-900/20 dark:border-emerald-700'
                                              : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700',
                                            isAdmin && 'cursor-not-allowed opacity-50',
                                            !isAdmin && 'cursor-pointer hover:scale-105',
                                          )}
                                        >
                                          {isOn ? (
                                            <CheckCircle className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                                          ) : (
                                            <XCircle className="size-3.5 text-slate-300 dark:text-slate-600" />
                                          )}
                                        </button>
                                      </TooltipTrigger>
                                      <TooltipContent className="text-xs">
                                        {CRUD_LABELS[key]}: {isOn ? 'Enabled' : 'Disabled'}
                                        {isAdmin && ' — Admin protected'}
                                      </TooltipContent>
                                    </Tooltip>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )
                  })
                  )}
                </div>
              </ScrollArea>

              {/* Legend */}
              <div className="flex items-center gap-4 border-t px-4 py-2 text-[11px] text-muted-foreground">
                <span className="font-medium">Legend:</span>
                <span className="flex items-center gap-1">
                  <span className="inline-flex items-center justify-center size-5 rounded bg-emerald-50 border border-emerald-200 dark:bg-emerald-900/20 dark:border-emerald-700">
                    <CheckCircle className="size-3 text-emerald-600 dark:text-emerald-400" />
                  </span>
                  Enabled
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-flex items-center justify-center size-5 rounded bg-slate-50 border border-slate-200 dark:bg-slate-800 dark:border-slate-700">
                    <XCircle className="size-3 text-slate-300 dark:text-slate-600" />
                  </span>
                  Disabled
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-flex items-center justify-center size-5 rounded bg-blue-50 border border-blue-200 dark:bg-blue-900/20 dark:border-blue-700">
                    <span className="flex size-1.5 rounded-full bg-blue-500" />
                  </span>
                  Custom Override
                </span>
              </div>
            </CardContent>
          </Card>
        ) : null
      ) : (
        /* No user selected */
        <div className="rounded-lg border border-dashed border-border bg-muted/10">
          <EmptyState
            icon={UserCog}
            title="Select a staff member to manage permissions"
            description="Choose a staff member above to view and edit their per-feature access controls."
          />
        </div>
      )}

      {/* ── Permissions saved success confirmation ── */}
      <SuccessDialog
        open={!!savedSuccess}
        onOpenChange={(o) => !o && setSavedSuccess(null)}
        title="Permissions saved"
        description={`${savedUserName}'s access rules are now in effect.`}
        details={[
          { label: 'Staff', value: savedUserName },
          { label: 'Email', value: savedUser?.email ?? '' },
          { label: 'Overrides', value: `${savedSuccess?.count ?? 0} module${savedSuccess?.count === 1 ? '' : 's'}` },
        ]}
      />
    </div>
  )
}
