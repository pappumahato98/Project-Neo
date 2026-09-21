'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Shield, Users, Key, Settings, Eye, Lock,
  CheckCircle, XCircle, RefreshCw, Save,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// ── Types ────────────────────────────────────────────────────
interface UsersResponse {
  users: Array<{
    id: string; email: string; firstName: string; lastName: string
    role: string; department: string; active: boolean
  }>
  total: number
  counts: { active: number; inactive: number; roleBreakdown: Record<string, number> }
}

// ── Role Definitions ─────────────────────────────────────────
const ROLES = [
  {
    id: 'admin',
    label: 'Administrator',
    description: 'Full system access. Can manage all modules, users, and settings.',
    color: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    iconBg: 'bg-red-100 dark:bg-red-900/30',
    iconColor: 'text-red-600',
  },
  {
    id: 'gm',
    label: 'General Manager',
    description: 'Near-full access. Can view and manage most modules except system config.',
    color: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
    iconBg: 'bg-purple-100 dark:bg-purple-900/30',
    iconColor: 'text-purple-600',
  },
  {
    id: 'manager',
    label: 'Manager',
    description: 'Department-level management. Can manage staff and department operations.',
    color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
    iconBg: 'bg-blue-100 dark:bg-blue-900/30',
    iconColor: 'text-blue-600',
  },
  {
    id: 'supervisor',
    label: 'Supervisor',
    description: 'Shift-level access. Can manage tasks and view reports for their area.',
    color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
    iconBg: 'bg-amber-100 dark:bg-amber-900/30',
    iconColor: 'text-amber-600',
  },
  {
    id: 'staff',
    label: 'Staff',
    description: 'Basic access. Can perform daily tasks and view own schedule only.',
    color: 'bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-400',
    iconBg: 'bg-slate-100 dark:bg-slate-900/30',
    iconColor: 'text-slate-600',
  },
] as const

// ── Permission Matrix ────────────────────────────────────────
const FEATURES = [
  { category: 'Front Desk', items: ['Reservations', 'Check-In/Out', 'Guest Folio', 'Room Assignment'] },
  { category: 'Room Management', items: ['Room Board', 'Room Types', 'Restrictions'] },
  { category: 'Housekeeping', items: ['Task Board', 'Inspections', 'Lost & Found'] },
  { category: 'POS', items: ['Restaurant', 'Bar & Lounge', 'Kitchen Display'] },
  { category: 'Accounting', items: ['Chart of Accounts', 'Journal Entries', 'Invoices', 'Budgets'] },
  { category: 'HR & Payroll', items: ['Staff Directory', 'Attendance', 'Payroll', 'Leave'] },
  { category: 'Reports', items: ['Financial Reports', 'Occupancy Reports', 'Revenue Reports'] },
  { category: 'Admin', items: ['User Management', 'System Config', 'Security', 'Audit Logs'] },
] as const

// Permission level per role: 'full' | 'view' | 'none'
type PermLevel = 'full' | 'view' | 'none'

const DEFAULT_PERMISSIONS: Record<string, Record<string, PermLevel>> = {
  admin:  { Reservations: 'full', 'Check-In/Out': 'full', 'Guest Folio': 'full', 'Room Assignment': 'full', 'Room Board': 'full', 'Room Types': 'full', Restrictions: 'full', 'Task Board': 'full', Inspections: 'full', 'Lost & Found': 'full', Restaurant: 'full', 'Bar & Lounge': 'full', 'Kitchen Display': 'full', 'Chart of Accounts': 'full', 'Journal Entries': 'full', Invoices: 'full', Budgets: 'full', 'Staff Directory': 'full', Attendance: 'full', Payroll: 'full', Leave: 'full', 'Financial Reports': 'full', 'Occupancy Reports': 'full', 'Revenue Reports': 'full', 'User Management': 'full', 'System Config': 'full', Security: 'full', 'Audit Logs': 'full' },
  gm:     { Reservations: 'full', 'Check-In/Out': 'full', 'Guest Folio': 'full', 'Room Assignment': 'full', 'Room Board': 'full', 'Room Types': 'full', Restrictions: 'full', 'Task Board': 'full', Inspections: 'full', 'Lost & Found': 'full', Restaurant: 'full', 'Bar & Lounge': 'full', 'Kitchen Display': 'full', 'Chart of Accounts': 'full', 'Journal Entries': 'full', Invoices: 'full', Budgets: 'full', 'Staff Directory': 'full', Attendance: 'full', Payroll: 'full', Leave: 'full', 'Financial Reports': 'full', 'Occupancy Reports': 'full', 'Revenue Reports': 'full', 'User Management': 'view', 'System Config': 'none', Security: 'view', 'Audit Logs': 'view' },
  manager: { Reservations: 'full', 'Check-In/Out': 'full', 'Guest Folio': 'full', 'Room Assignment': 'view', 'Room Board': 'full', 'Room Types': 'view', Restrictions: 'view', 'Task Board': 'full', Inspections: 'full', 'Lost & Found': 'full', Restaurant: 'full', 'Bar & Lounge': 'full', 'Kitchen Display': 'view', 'Chart of Accounts': 'view', 'Journal Entries': 'view', Invoices: 'full', Budgets: 'view', 'Staff Directory': 'full', Attendance: 'full', Payroll: 'view', Leave: 'full', 'Financial Reports': 'view', 'Occupancy Reports': 'full', 'Revenue Reports': 'view', 'User Management': 'none', 'System Config': 'none', Security: 'none', 'Audit Logs': 'none' },
  supervisor: { Reservations: 'full', 'Check-In/Out': 'full', 'Guest Folio': 'view', 'Room Assignment': 'none', 'Room Board': 'view', 'Room Types': 'none', Restrictions: 'none', 'Task Board': 'full', Inspections: 'full', 'Lost & Found': 'view', Restaurant: 'full', 'Bar & Lounge': 'full', 'Kitchen Display': 'none', 'Chart of Accounts': 'none', 'Journal Entries': 'none', Invoices: 'none', Budgets: 'none', 'Staff Directory': 'view', Attendance: 'full', Payroll: 'none', Leave: 'view', 'Financial Reports': 'none', 'Occupancy Reports': 'view', 'Revenue Reports': 'none', 'User Management': 'none', 'System Config': 'none', Security: 'none', 'Audit Logs': 'none' },
  staff:  { Reservations: 'view', 'Check-In/Out': 'none', 'Guest Folio': 'none', 'Room Assignment': 'none', 'Room Board': 'none', 'Room Types': 'none', Restrictions: 'none', 'Task Board': 'view', Inspections: 'none', 'Lost & Found': 'none', Restaurant: 'view', 'Bar & Lounge': 'view', 'Kitchen Display': 'none', 'Chart of Accounts': 'none', 'Journal Entries': 'none', Invoices: 'none', Budgets: 'none', 'Staff Directory': 'none', Attendance: 'view', Payroll: 'none', Leave: 'view', 'Financial Reports': 'none', 'Occupancy Reports': 'none', 'Revenue Reports': 'none', 'User Management': 'none', 'System Config': 'none', Security: 'none', 'Audit Logs': 'none' },
}

const PermIcon = ({ level }: { level: PermLevel }) => {
  if (level === 'full') return <CheckCircle className="size-4 text-emerald-500" />
  if (level === 'view') return <Eye className="size-4 text-amber-500" />
  return <XCircle className="size-4 text-slate-300 dark:text-slate-600" />
}

const NEXT_PERM: Record<PermLevel, PermLevel> = { full: 'view', view: 'none', none: 'full' }

// ── Component ────────────────────────────────────────────────
export function RolesPermissionsView() {
  const qc = useQueryClient()
  const [permissions, setPermissions] = useState(DEFAULT_PERMISSIONS)
  const [selectedRole, setSelectedRole] = useState<string | null>(null)
  const [hasChanges, setHasChanges] = useState(false)

  // Fetch real user counts
  const { data: usersData, isLoading: usersLoading } = useQuery({
    queryKey: ['admin', 'users-roles'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?pageSize=100'),
    retry: 1,
  })

  const roleBreakdown = usersData?.counts.roleBreakdown ?? {}
  const totalUsers = usersData?.total ?? 0

  // Save permissions mutation
  const saveMutation = useMutation({
    mutationFn: async (perms: Record<string, Record<string, PermLevel>>) => {
      // Store permissions in settings API
      return apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rolePermissions: JSON.stringify(perms) }),
      })
    },
    onSuccess: () => {
      toast.success('Permissions saved successfully')
      setHasChanges(false)
      qc.invalidateQueries({ queryKey: ['settings'] })
    },
    onError: () => toast.error('Failed to save permissions'),
  })

  const cyclePermission = (roleId: string, feature: string) => {
    setPermissions(prev => {
      const current = prev[roleId]?.[feature] ?? 'none'
      const next = NEXT_PERM[current]
      const newPerms = {
        ...prev,
        [roleId]: { ...prev[roleId], [feature]: next },
      }
      setHasChanges(true)
      return newPerms
    })
  }

  // Users for the selected role
  const roleUsers = selectedRole
    ? usersData?.users.filter(u => u.role === selectedRole) ?? []
    : []

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
            <Shield className="size-5 text-red-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Roles & Permissions</h1>
            <p className="text-sm text-muted-foreground">Manage role-based access control</p>
          </div>
        </div>
        {hasChanges && (
          <Button
            onClick={() => saveMutation.mutate(permissions)}
            disabled={saveMutation.isPending}
            className="gap-1.5"
          >
            {saveMutation.isPending ? <RefreshCw className="size-4 animate-spin" /> : <Save className="size-4" />}
            Save Changes
          </Button>
        )}
      </div>

      {/* Role Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {ROLES.map((role) => {
          const count = roleBreakdown[role.id] ?? 0
          return (
            <Card
              key={role.id}
              className={cn(
                'relative cursor-pointer overflow-hidden transition-all hover:shadow-md',
                selectedRole === role.id && 'ring-2 ring-offset-1 ring-red-400',
              )}
              onClick={() => setSelectedRole(selectedRole === role.id ? null : role.id)}
            >
              <div className={cn('absolute inset-x-0 top-0 h-1', role.iconBg)} />
              <CardContent className="p-4 pt-5">
                <div className="flex items-center gap-3">
                  <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', role.iconBg)}>
                    {role.id === 'admin' ? <Shield className={cn('size-5', role.iconColor)} /> :
                     role.id === 'gm' ? <Key className={cn('size-5', role.iconColor)} /> :
                     role.id === 'manager' ? <Users className={cn('size-5', role.iconColor)} /> :
                     role.id === 'supervisor' ? <Settings className={cn('size-5', role.iconColor)} /> :
                     <Lock className={cn('size-5', role.iconColor)} />}
                  </div>
                  <div className="min-w-0">
                    <Badge className={cn('text-[10px]', role.color)}>{role.id}</Badge>
                    <p className="mt-1 text-sm font-semibold">{role.label}</p>
                  </div>
                </div>
                <p className="mt-3 line-clamp-2 text-xs text-muted-foreground">
                  {role.description}
                </p>
                <Separator className="my-3" />
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Users</span>
                  {usersLoading ? (
                    <Skeleton className="h-4 w-6" />
                  ) : (
                    <span className="font-semibold">{count}</span>
                  )}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Selected Role Users */}
      {selectedRole && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-sky-600" />
              Users with &ldquo;{ROLES.find(r => r.id === selectedRole)?.label}&rdquo; role
              <Badge variant="outline" className="text-xs">{roleUsers.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {usersLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            ) : roleUsers.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">No users with this role</p>
            ) : (
              <ScrollArea className="max-h-48">
                <div className="flex flex-wrap gap-2">
                  {roleUsers.map(u => (
                    <Badge key={u.id} variant="outline" className="gap-1.5 text-xs">
                      <span className={cn('size-2 rounded-full', u.active ? 'bg-emerald-500' : 'bg-slate-400')} />
                      {u.firstName} {u.lastName}
                      <span className="text-muted-foreground">({u.email})</span>
                    </Badge>
                  ))}
                </div>
              </ScrollArea>
            )}
          </CardContent>
        </Card>
      )}

      {/* Permission Matrix */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Key className="size-4 text-amber-600" />
            Permission Matrix
            <span className="text-xs font-normal text-muted-foreground">(Click a cell to cycle: full → view → none)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky left-0 z-10 min-w-[140px] bg-background text-xs">Feature</TableHead>
                  {ROLES.map((role) => (
                    <TableHead key={role.id} className="min-w-[80px] text-center text-xs">
                      <Badge className={cn('text-[10px]', role.color)}>{role.id}</Badge>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {FEATURES.map((group) => (
                  <>
                    {/* Category header row */}
                    <TableRow key={group.category} className="bg-muted/30">
                      <TableCell
                        colSpan={ROLES.length + 1}
                        className="sticky left-0 z-10 bg-muted/30 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                      >
                        {group.category}
                      </TableCell>
                    </TableRow>
                    {group.items.map((item) => (
                      <TableRow key={item}>
                        <TableCell className="sticky left-0 z-10 bg-background text-sm">
                          {item}
                        </TableCell>
                        {ROLES.map((role) => {
                          const perm: PermLevel = permissions[role.id]?.[item] ?? 'none'
                          return (
                            <TableCell
                              key={role.id}
                              className="cursor-pointer text-center select-none"
                              onClick={() => cyclePermission(role.id, item)}
                              title={`Click to change: ${perm} → ${NEXT_PERM[perm]}`}
                            >
                              <PermIcon level={perm} />
                            </TableCell>
                          )
                        })}
                      </TableRow>
                    ))}
                  </>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span className="text-muted-foreground">Legend:</span>
        <span className="flex items-center gap-1.5">
          <CheckCircle className="size-4 text-emerald-500" /> Full Access
        </span>
        <span className="flex items-center gap-1.5">
          <Eye className="size-4 text-amber-500" /> View Only
        </span>
        <span className="flex items-center gap-1.5">
          <XCircle className="size-4 text-slate-300 dark:text-slate-600" /> No Access
        </span>
      </div>
    </div>
  )
}
