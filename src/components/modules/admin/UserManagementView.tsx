'use client'

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  Search, Users, Plus, Pencil, Key, KeyRound, MoreVertical,
  UserCheck, UserX, CheckCircle, XCircle, ChevronLeft, ChevronRight,
  Mail, Shield, Settings, Lock, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, SuccessDialog, FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ── Types ────────────────────────────────────────────────────
interface User {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  department: string
  position: string
  phone: string | null
  active: boolean
  twoFactorEnabled: boolean
  lastLoginAt: string | null
  createdAt: string
  avatarUrl: string | null
  _count: { activityLogs: number }
}

interface UsersResponse {
  users: User[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  counts: {
    active: number
    inactive: number
    roleBreakdown: Record<string, number>
  }
}

// ── Constants ────────────────────────────────────────────────
const ROLES = ['admin', 'gm', 'manager', 'supervisor', 'staff'] as const
const DEPARTMENTS = [
  'Management', 'Front Office', 'Housekeeping', 'Food & Beverage',
  'Accounting', 'Human Resources', 'Maintenance', 'Security',
  'Sales & Marketing', 'Revenue', 'Spa & Wellness', 'IT',
] as const

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
  gm: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  manager: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  supervisor: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  staff: 'bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-400',
}

const ROLE_BADGE_COLORS: Record<string, string> = {
  admin: 'bg-red-500 text-white dark:bg-red-600',
  gm: 'bg-purple-500 text-white dark:bg-purple-600',
  manager: 'bg-teal-500 text-white dark:bg-teal-600',
  supervisor: 'bg-amber-500 text-white dark:bg-amber-600',
  staff: 'bg-slate-500 text-white dark:bg-slate-600',
}

const ROLE_ICON_COLORS: Record<string, string> = {
  admin: 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400',
  gm: 'bg-purple-100 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400',
  manager: 'bg-teal-100 text-teal-600 dark:bg-teal-900/30 dark:text-teal-400',
  supervisor: 'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
  staff: 'bg-slate-100 text-slate-600 dark:bg-slate-900/30 dark:text-slate-400',
}

const ROLE_DISPLAY: Record<string, string> = {
  admin: 'Administrator',
  gm: 'General Manager',
  manager: 'Manager',
  supervisor: 'Supervisor',
  staff: 'Staff',
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  admin: 'Full system access',
  gm: 'Near-full access',
  manager: 'Department-level management',
  supervisor: 'Shift-level access',
  staff: 'Basic access',
}

// ── Component ────────────────────────────────────────────────
export function UserManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()

  // Filters & pagination state
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [page, setPage] = useState(1)
  const pageSize = 50

  // Dialog state
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [showEditDialog, setShowEditDialog] = useState(false)
  const [showResetDialog, setShowResetDialog] = useState(false)
  const [selectedUser, setSelectedUser] = useState<User | null>(null)

  // Add form state
  const [addForm, setAddForm] = useState({
    firstName: '', lastName: '', email: '', password: '',
    role: 'staff', department: 'Management', position: 'Staff', phone: '',
  })

  // Edit form state
  const [editForm, setEditForm] = useState({
    firstName: '', lastName: '', role: '', department: '', position: '', phone: '',
  })

  // Reset password state
  const [newPassword, setNewPassword] = useState('')
  // Show inline validation for the reset-password dialog only after a failed submit
  const [showResetErrors, setShowResetErrors] = useState(false)

  // Success dialog state (user created)
  const [createdUser, setCreatedUser] = useState<{ name: string; email: string; role: string } | null>(null)

  // Inline validation for Add User dialog (shown after a failed submit)
  const [showAddErrors, setShowAddErrors] = useState(false)
  const addErrors = useMemo(() => ({
    firstName: !addForm.firstName.trim() ? 'First name is required' : '',
    lastName: !addForm.lastName.trim() ? 'Last name is required' : '',
    email: !addForm.email.trim()
      ? 'Email is required'
      : !/\S+@\S+\.\S+/.test(addForm.email)
        ? 'Enter a valid email address'
        : '',
    password: !addForm.password
      ? 'Password is required'
      : addForm.password.length < 8
        ? 'Password must be at least 8 characters'
        : '',
  }), [addForm])

  // Inline validation for Reset Password dialog (shown after a failed submit)
  const resetErrors = useMemo(() => ({
    password: !newPassword
      ? 'New password is required'
      : newPassword.length < 8
        ? 'Password must be at least 8 characters'
        : '',
  }), [newPassword])

  // Build query params
  const queryParams = useMemo(() => {
    const params = new URLSearchParams()
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))
    if (search) params.set('search', search)
    if (roleFilter) params.set('role', roleFilter)
    if (statusFilter) params.set('status', statusFilter)
    return params.toString()
  }, [page, search, roleFilter, statusFilter])

  // Fetch users
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin', pid, 'users', queryParams],
    queryFn: () => apiFetch<UsersResponse>(`/api/auth/users?${queryParams}`),
    retry: 2,
    staleTime: 15_000,
  })

  // Create user mutation
  const createMutation = useMutation({
    mutationFn: (body: Record<string, string>) =>
      apiFetch('/api/auth/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: (_, body) => {
      setCreatedUser({
        name: `${body.firstName} ${body.lastName}`.trim(),
        email: body.email,
        role: body.role,
      })
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'users'] })
      setShowAddDialog(false)
      setAddForm({ firstName: '', lastName: '', email: '', password: '', role: 'staff', department: 'Management', position: 'Staff', phone: '' })
      setShowAddErrors(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Update user mutation
  const updateMutation = useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, string | boolean>) =>
      apiFetch(`/api/auth/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('User updated successfully')
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'users'] })
      setShowEditDialog(false)
      setSelectedUser(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Toggle active/inactive mutation
  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiFetch(`/api/auth/users/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      }),
    onSuccess: (_, { active }) => {
      toast.success(`User ${active ? 'activated' : 'deactivated'} successfully`)
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'users'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Reset password mutation – uses the dedicated REST endpoint
  const resetPasswordMutation = useMutation({
    mutationFn: ({ userId, newPassword: pw }: { userId: string; newPassword: string }) =>
      apiFetch(`/api/auth/users/${userId}/reset-password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: pw }),
      }),
    onSuccess: () => {
      toast.success('Password reset successfully')
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'users'] })
      setShowResetDialog(false)
      setSelectedUser(null)
      setNewPassword('')
      setShowResetErrors(false)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Handle edit user click
  const handleEdit = (user: User) => {
    setSelectedUser(user)
    setEditForm({
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      department: user.department,
      position: user.position,
      phone: user.phone ?? '',
    })
    setShowEditDialog(true)
  }

  // Handle reset password click
  const handleResetPassword = (user: User) => {
    setSelectedUser(user)
    setNewPassword('')
    setShowResetErrors(false)
    setShowResetDialog(true)
  }

  // Get initials for avatar
  const getInitials = (first: string, last: string) =>
    `${first.charAt(0)}${last.charAt(0)}`.toUpperCase()

  // Role icon renderer
  const getRoleIcon = (role: string, className?: string) => {
    const iconClass = className ?? 'size-4'
    switch (role) {
      case 'admin': return <Shield className={iconClass} />
      case 'gm': return <KeyRound className={iconClass} />
      case 'manager': return <Users className={iconClass} />
      case 'supervisor': return <Settings className={iconClass} />
      case 'staff': return <Lock className={iconClass} />
      default: return <Users className={iconClass} />
    }
  }

  // Role breakdown from API data
  const roleBreakdown = data?.counts.roleBreakdown ?? {}
  const activeCount = data?.counts.active ?? 0
  const inactiveCount = data?.counts.inactive ?? 0

  // Total staff count
  const totalStaff = data?.total ?? 0

  return (
    <div className="space-y-3 p-4 md:p-5">
      {/* ── Page Header ── */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
            <Shield className="size-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold leading-tight">Staff Permissions</h2>
            <p className="text-sm text-muted-foreground">Manage per-staff role-based access control</p>
          </div>
        </div>
        <Button onClick={() => setShowAddDialog(true)} size="sm" className="gap-1.5 whitespace-nowrap">
          <Plus className="size-3.5" /> Add User
        </Button>
      </div>

      {/* ── User Staffs Card ── */}
      <div className="rounded-xl bg-card shadow-sm p-4">
        <div className="mb-3 flex items-center gap-2">
          <div className="flex size-6 items-center justify-center rounded bg-blue-100 dark:bg-blue-900/30">
            <Users className="size-3.5 text-blue-600 dark:text-blue-400" />
          </div>
          <span className="text-sm font-semibold">User Staffs</span>
          <Badge variant="secondary" className="text-xs">
            {totalStaff} staff
          </Badge>
        </div>

        {/* Search row with status pills on right */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search staff by name, email, role..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              className="border-blue-400 pl-9 pr-16 focus-visible:border-blue-500 focus-visible:ring-blue-500/20 dark:border-blue-600"
            />
            {/* X Clear button — always visible, dim when empty, glows red when typed */}
            <button
              onClick={() => { if (search) { setSearch(''); setPage(1) } }}
              className={cn(
                'absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-0.5 text-xs font-medium transition-all duration-200',
                search
                  ? 'text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 scale-100'
                  : 'text-muted-foreground/40 cursor-default scale-95'
              )}
            >
              <X className="size-3" /> Clear
            </button>
          </div>

          {/* Status filter pills (All / Active / Inactive with counts) */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => { setStatusFilter(''); setPage(1) }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                !statusFilter
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              )}
            >
              All <span className="ml-0.5 rounded bg-white/20 px-1 text-[10px]">{totalStaff}</span>
            </button>
            <button
              onClick={() => { setStatusFilter('active'); setPage(1) }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                statusFilter === 'active'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              )}
            >
              Active <span className="ml-0.5 rounded bg-white/20 px-1 text-[10px]">{activeCount}</span>
            </button>
            <button
              onClick={() => { setStatusFilter('inactive'); setPage(1) }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                statusFilter === 'inactive'
                  ? 'bg-red-600 text-white'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              )}
            >
              Inactive <span className="ml-0.5 rounded bg-white/20 px-1 text-[10px]">{inactiveCount}</span>
            </button>
          </div>
        </div>

        {/* ── Role Overview — compact inline pills inside User Staffs ── */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mr-1">
            Roles:
          </span>
          {ROLES.map((role) => {
            const count = roleBreakdown[role] ?? 0
            const isSelected = roleFilter === role
            return (
              <button
                key={role}
                onClick={() => {
                  setRoleFilter(isSelected ? '' : role)
                  setPage(1)
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                  isSelected
                    ? 'ring-2 ring-primary/40 bg-primary/10 text-primary'
                    : 'bg-muted/60 text-muted-foreground hover:bg-muted'
                )}
              >
                <div className={cn('flex size-4 items-center justify-center rounded-full', ROLE_ICON_COLORS[role])}>
                  {getRoleIcon(role, 'size-2.5')}
                </div>
                <span>{ROLE_DISPLAY[role]}</span>
                <span className={cn(
                  'rounded px-1 text-[10px] font-semibold',
                  isSelected ? 'bg-primary/20 text-primary' : 'bg-background text-muted-foreground'
                )}>{count}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Data Table ── */}
      <Card className="overflow-hidden py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <LoadingState variant="table" rows={8} columns={7} label="Loading users…" />
          ) : isError ? (
            <div className="p-8">
              <ErrorState
                message="Failed to load users. Please try again."
                onRetry={() => void refetch()}
                retryLabel="Retry"
              />
            </div>
          ) : !data?.users.length ? (
            (search || roleFilter || statusFilter) ? (
              <div className="p-8">
                <NoResultsState
                  query={search || undefined}
                  searchLabel="users"
                  filterNote={[
                    roleFilter ? `Role: ${roleFilter}` : null,
                    statusFilter ? `Status: ${statusFilter}` : null,
                  ].filter(Boolean).join(' · ') || undefined}
                  onClear={() => {
                    setSearch('')
                    setRoleFilter('')
                    setStatusFilter('')
                    setPage(1)
                  }}
                />
              </div>
            ) : (
              <div className="p-8">
                <EmptyState
                  icon={Users}
                  title="No users yet"
                  description="Add your first staff member to start assigning roles and permissions."
                  action={
                    <Button size="sm" onClick={() => setShowAddDialog(true)}>
                      <Plus className="size-3.5" /> Add User
                    </Button>
                  }
                />
              </div>
            )
          ) : (
            <Table scrollClassName="max-h-[500px] overflow-y-auto">
                <TableHeader>
                  <TableRow className="bg-sky-500/90 hover:bg-sky-500/90 dark:bg-sky-600/80 dark:hover:bg-sky-600/80 sticky top-0 z-10">
                    <TableHead className="w-10 text-xs font-semibold text-white">Sn</TableHead>
                    <TableHead className="text-xs font-semibold text-white">User</TableHead>
                    <TableHead className="hidden text-xs font-semibold text-white md:table-cell">Email</TableHead>
                    <TableHead className="text-xs font-semibold text-white">Role</TableHead>
                    <TableHead className="hidden text-xs font-semibold text-white lg:table-cell">Department</TableHead>
                    <TableHead className="text-xs font-semibold text-white">Status</TableHead>
                    <TableHead className="hidden text-xs font-semibold text-white lg:table-cell">Last Login</TableHead>
                    <TableHead className="w-10 text-xs font-semibold text-white">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.users.map((user, idx) => (
                    <TableRow key={user.id} className="group">
                      <TableCell className="text-xs text-muted-foreground font-medium">
                        {(page - 1) * pageSize + idx + 1}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar className="size-9 ring-1 ring-border">
                            <AvatarImage src={user.avatarUrl ?? undefined} />
                            <AvatarFallback className="text-[10px] font-medium">
                              {getInitials(user.firstName, user.lastName)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {user.firstName} {user.lastName}
                            </p>
                            <p className="truncate text-xs text-muted-foreground md:hidden">
                              {user.email}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                          <Mail className="size-3 text-muted-foreground/60" /> {user.email}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <div className={cn(
                            'flex size-5 items-center justify-center rounded',
                            ROLE_ICON_COLORS[user.role] ?? ROLE_ICON_COLORS.staff
                          )}>
                            {getRoleIcon(user.role, 'size-3')}
                          </div>
                          <Badge className={cn('text-[10px]', ROLE_COLORS[user.role] ?? ROLE_COLORS.staff)}>
                            {user.role}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                        {user.department}
                      </TableCell>
                      <TableCell>
                        {user.active ? (
                          <Badge variant="outline" className="gap-1 border-emerald-300 text-[10px] text-emerald-600 dark:border-emerald-700 dark:text-emerald-400">
                            <CheckCircle className="size-3" /> Active
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="gap-1 border-red-300 text-[10px] text-red-600 dark:border-red-700 dark:text-red-400">
                            <XCircle className="size-3" /> Inactive
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">
                        {user.lastLoginAt
                          ? new Date(user.lastLoginAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
                          : 'Never'}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-7 opacity-0 group-hover:opacity-100 transition-opacity">
                              <MoreVertical className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => handleEdit(user)}>
                              <Pencil className="mr-2 size-3.5" /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => toggleActiveMutation.mutate({ id: user.id, active: !user.active })}>
                              {user.active ? (
                                <><UserX className="mr-2 size-3.5" /> Deactivate</>
                              ) : (
                                <><UserCheck className="mr-2 size-3.5" /> Activate</>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => handleResetPassword(user)}>
                              <Key className="mr-2 size-3.5" /> Reset Password
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* ── Pagination ── */}
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data.total)} of {data.total}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-sm font-medium">{page} / {data.totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* ── Add User Dialog ── */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add New User</DialogTitle>
            <DialogDescription>Create a new user account with login credentials.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="add-first-name" className="text-xs">First Name *</Label>
                <Input
                  id="add-first-name"
                  value={addForm.firstName}
                  onChange={(e) => setAddForm((f) => ({ ...f, firstName: e.target.value }))}
                  placeholder="John"
                  aria-invalid={(showAddErrors && !!addErrors.firstName) || undefined}
                  aria-describedby={(showAddErrors && !!addErrors.firstName) ? 'add-first-name-field-error' : undefined}
                />
                {showAddErrors && <FieldError id="add-first-name-field-error">{addErrors.firstName}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="add-last-name" className="text-xs">Last Name *</Label>
                <Input
                  id="add-last-name"
                  value={addForm.lastName}
                  onChange={(e) => setAddForm((f) => ({ ...f, lastName: e.target.value }))}
                  placeholder="Doe"
                  aria-invalid={(showAddErrors && !!addErrors.lastName) || undefined}
                  aria-describedby={(showAddErrors && !!addErrors.lastName) ? 'add-last-name-field-error' : undefined}
                />
                {showAddErrors && <FieldError id="add-last-name-field-error">{addErrors.lastName}</FieldError>}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="add-email" className="text-xs">Email *</Label>
              <Input
                id="add-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={addForm.email}
                onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="john.doe@hotel.com"
                aria-invalid={(showAddErrors && !!addErrors.email) || undefined}
                aria-describedby={(showAddErrors && !!addErrors.email) ? 'add-email-field-error' : undefined}
              />
              {showAddErrors && <FieldError id="add-email-field-error">{addErrors.email}</FieldError>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="add-password" className="text-xs">Password *</Label>
              <Input
                id="add-password"
                type="password"
                autoComplete="new-password"
                value={addForm.password}
                onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                placeholder="Min 8 characters"
                aria-invalid={(showAddErrors && !!addErrors.password) || undefined}
                aria-describedby={(showAddErrors && !!addErrors.password) ? 'add-password-field-error' : undefined}
              />
              {showAddErrors && <FieldError id="add-password-field-error">{addErrors.password}</FieldError>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">Role</Label>
                <Select value={addForm.role} onValueChange={(v) => setAddForm((f) => ({ ...f, role: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Department</Label>
                <Select value={addForm.department} onValueChange={(v) => setAddForm((f) => ({ ...f, department: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">Position</Label>
                <Input
                  value={addForm.position}
                  onChange={(e) => setAddForm((f) => ({ ...f, position: e.target.value }))}
                  placeholder="Staff"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="add-phone" className="text-xs">Phone</Label>
                <Input
                  id="add-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={addForm.phone}
                  onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="+977-9800000000"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddDialog(false)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!addForm.firstName || !addForm.lastName || !addForm.email || !addForm.password) {
                  setShowAddErrors(true)
                  jumpToInvalidFields()
                  return
                }
                if (addForm.password.length < 8) {
                  setShowAddErrors(true)
                  jumpToInvalidFields()
                  return
                }
                const body: Record<string, string> = {
                  firstName: addForm.firstName,
                  lastName: addForm.lastName,
                  email: addForm.email,
                  password: addForm.password,
                  role: addForm.role,
                  department: addForm.department,
                  position: addForm.position,
                }
                if (addForm.phone) body.phone = addForm.phone
                createMutation.mutate(body)
              }}
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? 'Creating...' : 'Create User'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit User Dialog ── */}
      <Dialog open={showEditDialog} onOpenChange={setShowEditDialog}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit User</DialogTitle>
            <DialogDescription>Update user details for {selectedUser?.email}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">First Name</Label>
                <Input
                  value={editForm.firstName}
                  onChange={(e) => setEditForm((f) => ({ ...f, firstName: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Last Name</Label>
                <Input
                  value={editForm.lastName}
                  onChange={(e) => setEditForm((f) => ({ ...f, lastName: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">Role</Label>
                <Select value={editForm.role} onValueChange={(v) => setEditForm((f) => ({ ...f, role: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ROLES.map((r) => (
                      <SelectItem key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Department</Label>
                <Select value={editForm.department} onValueChange={(v) => setEditForm((f) => ({ ...f, department: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-xs">Position</Label>
                <Input
                  value={editForm.position}
                  onChange={(e) => setEditForm((f) => ({ ...f, position: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-phone" className="text-xs">Phone</Label>
                <Input
                  id="edit-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={editForm.phone}
                  onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowEditDialog(false)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!selectedUser) return
                updateMutation.mutate({
                  id: selectedUser.id,
                  firstName: editForm.firstName,
                  lastName: editForm.lastName,
                  role: editForm.role,
                  department: editForm.department,
                  position: editForm.position,
                  ...(editForm.phone ? { phone: editForm.phone } : {}),
                })
              }}
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reset Password Dialog ── */}
      <Dialog open={showResetDialog} onOpenChange={setShowResetDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reset Password</DialogTitle>
            <DialogDescription>
              Reset password for <span className="font-medium">{selectedUser?.email}</span>.
              This will invalidate all active sessions.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="reset-new-password" className="text-xs">New Password</Label>
              <Input
                id="reset-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 characters"
                aria-invalid={(showResetErrors && !!resetErrors.password) || undefined}
                aria-describedby={(showResetErrors && !!resetErrors.password) ? 'reset-new-password-field-error' : undefined}
              />
              {showResetErrors && <FieldError id="reset-new-password-field-error">{resetErrors.password}</FieldError>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowResetDialog(false)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!selectedUser) return
                if (!newPassword || newPassword.length < 8) {
                  setShowResetErrors(true)
                  jumpToInvalidFields()
                  return
                }
                resetPasswordMutation.mutate({ userId: selectedUser.id, newPassword })
              }}
              disabled={resetPasswordMutation.isPending}
            >
              {resetPasswordMutation.isPending ? 'Resetting...' : 'Reset Password'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* ── User created success confirmation ── */}
      <SuccessDialog
        open={!!createdUser}
        onOpenChange={(o) => !o && setCreatedUser(null)}
        title="User created"
        description={`${createdUser?.email} can now sign in with the credentials you set.`}
        details={[
          { label: 'Name', value: createdUser?.name ?? '' },
          { label: 'Email', value: createdUser?.email ?? '' },
          { label: 'Role', value: createdUser?.role ?? '' },
        ]}
      />
    </div>
  )
}
