'use client'

import { useState, useMemo, useCallback, useEffect, useRef, Fragment } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Shield, Users, Key, Eye, Lock,
  CheckCircle, XCircle, Save, Search, RotateCcw,
  Zap, Webhook, UserCheck, AlertTriangle,
  ChevronDown, X, Wifi, WifiOff,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// ── Types ────────────────────────────────────────────────────
interface StaffUser {
  id: string; email: string; firstName: string; lastName: string
  role: string; department: string; position: string; active: boolean
  avatarUrl?: string
}

interface UsersResponse {
  users: StaffUser[]
  total: number
  counts: { active: number; inactive: number; roleBreakdown: Record<string, number> }
}

interface StaffPermissionsResponse {
  userId: string
  name: string
  email: string
  roleId: string
  rolePermissions: Record<string, PermLevel>
  customPermissions: Record<string, PermLevel> | null
  effectivePermissions: Record<string, PermLevel>
}

type PermLevel = 'full' | 'view' | 'none'

// ── SSE Event Type (matches server-side PermissionChangeEvent) ──
interface PermissionSSEEvent {
  id: string
  type: 'permission_update' | 'permission_reset' | 'role_change'
  userId: string
  userName: string
  userEmail: string
  userRole: string
  changedBy: string
  changedByName: string
  feature?: string
  oldLevel?: string
  newLevel?: string
  timestamp: string
}

// ── Role Definitions ─────────────────────────────────────────
const ROLES = [
  { id: 'admin', label: 'Administrator', color: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400', iconBg: 'bg-red-100 dark:bg-red-900/30', iconColor: 'text-red-600' },
  { id: 'gm', label: 'General Manager', color: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400', iconBg: 'bg-purple-100 dark:bg-purple-900/30', iconColor: 'text-purple-600' },
  { id: 'manager', label: 'Manager', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400', iconBg: 'bg-blue-100 dark:bg-blue-900/30', iconColor: 'text-blue-600' },
  { id: 'supervisor', label: 'Supervisor', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400', iconBg: 'bg-amber-100 dark:bg-amber-900/30', iconColor: 'text-amber-600' },
  { id: 'staff', label: 'Staff', color: 'bg-slate-100 text-slate-700 dark:bg-slate-900/30 dark:text-slate-400', iconBg: 'bg-slate-100 dark:bg-slate-900/30', iconColor: 'text-slate-600' },
] as const

const ROLE_MAP = Object.fromEntries(ROLES.map(r => [r.id, r]))

// ── Permission Matrix Features ────────────────────────────────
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

// ── Permission Icons & Cycling ────────────────────────────────
const PermIcon = ({ level, size = 'sm' }: { level: PermLevel; size?: 'sm' | 'lg' }) => {
  const cls = size === 'lg' ? 'size-5' : 'size-4'
  if (level === 'full') return <CheckCircle className={cn(cls, 'text-emerald-500')} />
  if (level === 'view') return <Eye className={cn(cls, 'text-amber-500')} />
  return <XCircle className={cn(cls, 'text-slate-300 dark:text-slate-600')} />
}

const NEXT_PERM: Record<PermLevel, PermLevel> = { full: 'view', view: 'none', none: 'full' }

// ── Webhook Event Log (from SSE) ──────────────────────────────
interface WebhookEvent {
  id: string
  timestamp: Date
  type: 'permission_update' | 'permission_reset' | 'role_change'
  userId: string
  userName: string
  changedByName: string
  status: 'sent' | 'pending' | 'failed'
}

// ── Component ────────────────────────────────────────────────
export function RolesPermissionsView() {
  const qc = useQueryClient()

  // Staff selector state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [showStaffDropdown, setShowStaffDropdown] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Permission editing state
  const [editedPermissions, setEditedPermissions] = useState<Record<string, PermLevel> | null>(null)
  const [hasChanges, setHasChanges] = useState(false)

  // Webhook events log (populated by SSE)
  const [webhookEvents, setWebhookEvents] = useState<WebhookEvent[]>([])
  const [webhookEnabled, setWebhookEnabled] = useState(true)

  // Real-time SSE connection state
  const [sseConnected, setSseConnected] = useState(false)
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null)
  const [isSyncing, setIsSyncing] = useState(false)
  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── Fetch all users ──────────────────────────────────────
  const { data: usersData, isLoading: usersLoading } = useQuery({
    queryKey: ['admin', 'users-roles'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?pageSize=100'),
    retry: 1,
  })

  const allUsers = useMemo(() => usersData?.users ?? [], [usersData?.users])
  const roleBreakdown = usersData?.counts.roleBreakdown ?? {}

  // ── Fetch selected staff's permissions ───────────────────
  const { data: permsData, isLoading: permsLoading } = useQuery({
    queryKey: ['staff-permissions', selectedUserId],
    queryFn: () => apiFetch<StaffPermissionsResponse>(`/api/admin/staff-permissions?userId=${selectedUserId}`),
    enabled: !!selectedUserId,
    retry: 1,
  })

  // When permsData loads, initialize editedPermissions
  useEffect(() => {
    if (permsData) {
      setEditedPermissions(permsData.effectivePermissions)
      setHasChanges(false)
    }
  }, [permsData])

  // ── Save permissions mutation ────────────────────────────
  const saveMutation = useMutation({
    mutationFn: async ({ userId, permissions }: { userId: string; permissions: Record<string, PermLevel> }) => {
      return apiFetch('/api/admin/staff-permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, permissions }),
      })
    },
    onSuccess: (_data, variables) => {
      toast.success('Permissions saved for staff member')
      setHasChanges(false)
      qc.invalidateQueries({ queryKey: ['staff-permissions', variables.userId] })
      qc.invalidateQueries({ queryKey: ['staff-permissions'] })
      setLastSyncTime(new Date())
    },
    onError: () => toast.error('Failed to save permissions'),
  })

  // ── Reset permissions mutation ───────────────────────────
  const resetMutation = useMutation({
    mutationFn: async (userId: string) => {
      return apiFetch('/api/admin/staff-permissions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      })
    },
    onSuccess: (_data, userId) => {
      toast.success('Permissions reset to role defaults')
      setHasChanges(false)
      qc.invalidateQueries({ queryKey: ['staff-permissions', userId] })
      qc.invalidateQueries({ queryKey: ['staff-permissions'] })
      setLastSyncTime(new Date())
    },
    onError: () => toast.error('Failed to reset permissions'),
  })

  // ── SSE Connection for Real-time Permission Events ──────
  const connectSSE = useCallback(() => {
    if (eventSourceRef.current) {
      // Already connected
      return
    }

    try {
      const es = new EventSource('/api/admin/staff-permissions/events')
      eventSourceRef.current = es

      es.addEventListener('connected', () => {
        setSseConnected(true)
        console.info('[StaffPermissions] SSE connected')
      })

      es.addEventListener('permission-change', (e) => {
        try {
          const event: PermissionSSEEvent = JSON.parse(e.data)

          // Add to webhook event log
          const webhookEvent: WebhookEvent = {
            id: event.id,
            timestamp: new Date(event.timestamp),
            type: event.type,
            userId: event.userId,
            userName: event.userName,
            changedByName: event.changedByName,
            status: 'sent',
          }

          setWebhookEvents(prev => [webhookEvent, ...prev].slice(0, 50))
          setIsSyncing(true)
          setLastSyncTime(new Date())
          setTimeout(() => setIsSyncing(false), 2000)

          // If the event is about the currently selected user, refresh their permissions
          if (selectedUserId === event.userId) {
            qc.invalidateQueries({ queryKey: ['staff-permissions', event.userId] })
            toast.info(`Permissions updated by ${event.changedByName}`, {
              description: event.type === 'permission_reset'
                ? `${event.userName}'s permissions were reset to role defaults`
                : `${event.userName}'s permissions were modified`,
              duration: 4000,
            })
          }

          console.info(`[StaffPermissions] Real-time event: ${event.type} for ${event.userName} by ${event.changedByName}`)
        } catch (err) {
          console.error('[StaffPermissions] SSE parse error:', err)
        }
      })

      es.onerror = () => {
        setSseConnected(false)
        es.close()
        eventSourceRef.current = null

        // Auto-reconnect after 5 seconds
        if (webhookEnabled) {
          reconnectTimeoutRef.current = setTimeout(() => {
            // Re-connect by triggering a state change
            setSseConnected(false)
          }, 5000)
        }
      }
    } catch (err) {
      console.error('[StaffPermissions] SSE connection error:', err)
      setSseConnected(false)
    }
  }, [selectedUserId, qc, webhookEnabled])

  // Connect to SSE on mount, disconnect on unmount
  useEffect(() => {
    if (webhookEnabled) {
      connectSSE()
    }

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
        eventSourceRef.current = null
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current)
        reconnectTimeoutRef.current = null
      }
      setSseConnected(false)
    }
  }, [webhookEnabled, connectSSE])

  // Auto-reconnect effect when SSE disconnects and webhookEnabled
  useEffect(() => {
    if (webhookEnabled && !sseConnected && !eventSourceRef.current) {
      const timer = setTimeout(() => connectSSE(), 5000)
      return () => clearTimeout(timer)
    }
  }, [webhookEnabled, sseConnected, connectSSE])

  // ── Permission cycling ───────────────────────────────────
  const cyclePermission = (feature: string) => {
    if (!editedPermissions) return
    const current = editedPermissions[feature] ?? 'none'
    const next = NEXT_PERM[current]
    setEditedPermissions(prev => prev ? { ...prev, [feature]: next } : null)
    setHasChanges(true)
  }

  // ── Bulk set all permissions ─────────────────────────────
  const setAllPermissions = (level: PermLevel) => {
    if (!editedPermissions) return
    const newPerms: Record<string, PermLevel> = {}
    for (const key of Object.keys(editedPermissions)) {
      newPerms[key] = level
    }
    setEditedPermissions(newPerms)
    setHasChanges(true)
  }

  // ── Filter users by search ───────────────────────────────
  const filteredUsers = useMemo(() => {
    if (!searchQuery.trim()) return allUsers
    const q = searchQuery.toLowerCase()
    return allUsers.filter(u =>
      `${u.firstName} ${u.lastName}`.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q) ||
      (u.department || '').toLowerCase().includes(q)
    )
  }, [allUsers, searchQuery])

  const selectedUser = allUsers.find(u => u.id === selectedUserId)
  const selectedRole = selectedUser ? ROLE_MAP[selectedUser.role as keyof typeof ROLE_MAP] : null

  // Count custom overrides vs role defaults
  const overrideCount = useMemo(() => {
    if (!permsData || !editedPermissions) return 0
    let count = 0
    for (const [feature, level] of Object.entries(editedPermissions)) {
      const roleLevel = permsData.rolePermissions[feature]
      if (level !== roleLevel) count++
    }
    return count
  }, [permsData, editedPermissions])

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowStaffDropdown(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Summary stats for the selected user
  const permStats = useMemo(() => {
    if (!editedPermissions) return { full: 0, view: 0, none: 0, total: 0 }
    let full = 0, view = 0, none = 0
    for (const level of Object.values(editedPermissions)) {
      if (level === 'full') full++
      else if (level === 'view') view++
      else none++
    }
    return { full, view, none, total: full + view + none }
  }, [editedPermissions])

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/30">
            <Shield className="size-5 text-amber-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Staff Permissions</h1>
            <p className="text-sm text-muted-foreground">Manage per-staff role-based access control</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* Real-time SSE connection indicator */}
          <div className={cn(
            'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border transition-all',
            sseConnected
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
              : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800',
          )}>
            {sseConnected ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
            <span className={cn(
              'size-1.5 rounded-full',
              sseConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400',
            )} />
            {sseConnected
              ? isSyncing ? 'Syncing...' : lastSyncTime ? `Live · ${Math.round((Date.now() - lastSyncTime.getTime()) / 1000)}s ago` : 'Live'
              : 'Offline'}
          </div>

          {/* Webhook toggle */}
          <Button
            variant={webhookEnabled ? 'default' : 'outline'}
            size="sm"
            className="gap-1.5 text-xs"
            onClick={() => {
              const newState = !webhookEnabled
              setWebhookEnabled(newState)
              if (!newState && eventSourceRef.current) {
                eventSourceRef.current.close()
                eventSourceRef.current = null
                setSseConnected(false)
              }
              toast.info(newState ? 'Real-time webhook notifications enabled' : 'Real-time webhook notifications disabled')
            }}
          >
            <Webhook className="size-3.5" />
            {webhookEnabled ? 'Webhooks ON' : 'Webhooks OFF'}
          </Button>
          {hasChanges && selectedUserId && (
            <Button
              onClick={() => saveMutation.mutate({ userId: selectedUserId, permissions: editedPermissions! })}
              disabled={saveMutation.isPending}
              className="gap-1.5"
            >
              {saveMutation.isPending ? <RotateCcw className="size-4 animate-spin" /> : <Save className="size-4" />}
              Save Changes
            </Button>
          )}
        </div>
      </div>

      {/* ── Staff Selector ──────────────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCheck className="size-4 text-sky-600" />
            Staff Selector
            <Badge variant="outline" className="text-xs">{allUsers.length} staff members</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="relative" ref={dropdownRef}>
            {/* Search input acting as selector trigger */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Search staff by name, email, role, or department..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setShowStaffDropdown(true) }}
                  onFocus={() => setShowStaffDropdown(true)}
                  className="pl-9"
                />
                {searchQuery && (
                  <button
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200"
                    onClick={() => { setSearchQuery(''); setShowStaffDropdown(false) }}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Dropdown list */}
            {showStaffDropdown && (
              <div className="absolute z-30 mt-1 w-full rounded-lg border bg-popover shadow-lg max-h-72 overflow-y-auto">
                {usersLoading ? (
                  <div className="p-4 space-y-2">
                    {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : filteredUsers.length === 0 ? (
                  <div className="p-4 text-center text-sm text-muted-foreground">No staff members found</div>
                ) : (
                  // Group by role
                  Object.entries(
                    filteredUsers.reduce<Record<string, StaffUser[]>>((acc, u) => {
                      const role = u.role || 'staff'
                      if (!acc[role]) acc[role] = []
                      acc[role].push(u)
                      return acc
                    }, {})
                  ).map(([roleId, users]) => {
                    const roleDef = ROLE_MAP[roleId as keyof typeof ROLE_MAP] ?? ROLE_MAP.staff
                    return (
                      <div key={roleId}>
                        <div className="sticky top-0 z-10 flex items-center gap-2 bg-muted/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          <Badge className={cn('text-[10px]', roleDef.color)}>{roleId}</Badge>
                          <span>{roleDef.label}</span>
                          <span className="ml-auto">{users.length}</span>
                        </div>
                        {users.map(u => (
                          <button
                            key={u.id}
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent transition-colors',
                              selectedUserId === u.id && 'bg-primary/5',
                            )}
                            onClick={() => {
                              setSelectedUserId(u.id)
                              setSearchQuery(`${u.firstName} ${u.lastName}`)
                              setShowStaffDropdown(false)
                            }}
                          >
                            <Avatar className="size-8 shrink-0">
                              <AvatarFallback className={cn(
                                'text-[10px] font-semibold',
                                u.active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300' : 'bg-slate-100 text-slate-500',
                              )}>
                                {u.firstName.charAt(0)}{u.lastName.charAt(0)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium truncate">{u.firstName} {u.lastName}</span>
                                <span className={cn('size-1.5 rounded-full shrink-0', u.active ? 'bg-emerald-500' : 'bg-slate-400')} />
                              </div>
                              <div className="text-xs text-muted-foreground truncate">{u.email} · {u.department || 'General'}</div>
                            </div>
                            <ChevronDown className="size-4 text-muted-foreground/50 shrink-0 -rotate-90" />
                          </button>
                        ))}
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </div>

          {/* Selected staff member info bar */}
          {selectedUser && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
              <Avatar className="size-10 shrink-0">
                <AvatarFallback className={cn(
                  'text-xs font-semibold',
                  selectedUser.active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300' : 'bg-slate-100 text-slate-500',
                )}>
                  {selectedUser.firstName.charAt(0)}{selectedUser.lastName.charAt(0)}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{selectedUser.firstName} {selectedUser.lastName}</span>
                  <Badge className={cn('text-[10px]', selectedRole?.color ?? 'bg-slate-100 text-slate-700')}>
                    {selectedUser.role}
                  </Badge>
                  {permsData?.customPermissions !== null && (
                    <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400">
                      <AlertTriangle className="size-2.5 mr-0.5" />
                      Custom Override
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {selectedUser.email} · {selectedUser.department || 'No dept'} · {selectedUser.position || 'No position'}
                </div>
              </div>
              {/* Permission summary stats */}
              {editedPermissions && (
                <div className="hidden sm:flex items-center gap-3 text-xs">
                  <span className="flex items-center gap-1">
                    <CheckCircle className="size-3 text-emerald-500" />
                    {permStats.full} full
                  </span>
                  <span className="flex items-center gap-1">
                    <Eye className="size-3 text-amber-500" />
                    {permStats.view} view
                  </span>
                  <span className="flex items-center gap-1">
                    <XCircle className="size-3 text-slate-400" />
                    {permStats.none} none
                  </span>
                </div>
              )}
              <div className="flex items-center gap-2">
                {overrideCount > 0 && (
                  <Badge variant="outline" className="text-xs border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400">
                    {overrideCount} override{overrideCount !== 1 ? 's' : ''}
                  </Badge>
                )}
                {permsData?.customPermissions !== null && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() => resetMutation.mutate(selectedUserId!)}
                    disabled={resetMutation.isPending}
                  >
                    <RotateCcw className={cn('size-3.5', resetMutation.isPending && 'animate-spin')} />
                    Reset to Role Default
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Role Overview Cards (compact, read-only) ────────── */}
      <div>
        <h3 className="text-sm font-semibold text-muted-foreground mb-2 uppercase tracking-wider">Role Overview</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {ROLES.map((role) => {
            const count = roleBreakdown[role.id] ?? 0
            return (
              <div
                key={role.id}
                className="flex items-center gap-2.5 rounded-lg border bg-card p-3"
              >
                <div className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', role.iconBg)}>
                  {role.id === 'admin' ? <Shield className={cn('size-4', role.iconColor)} /> :
                   role.id === 'gm' ? <Key className={cn('size-4', role.iconColor)} /> :
                   role.id === 'manager' ? <Users className={cn('size-4', role.iconColor)} /> :
                   <Lock className={cn('size-4', role.iconColor)} />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold truncate">{role.label}</p>
                  <p className="text-[10px] text-muted-foreground">{count} user{count !== 1 ? 's' : ''}</p>
                </div>
                <Badge className={cn('text-[9px] shrink-0', role.color)}>{role.id}</Badge>
              </div>
            )
          })}
        </div>
      </div>

      {/* ── Staff Permission Matrix ────────────────────────── */}
      {selectedUserId ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-base">
                <Key className="size-4 text-amber-600" />
                Permission Matrix
                <span className="text-xs font-normal text-muted-foreground">
                  (Click to cycle: full → view → none)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" className="text-xs h-7 gap-1" onClick={() => setAllPermissions('full')}>
                  <CheckCircle className="size-3 text-emerald-500" /> Grant All
                </Button>
                <Button variant="ghost" size="sm" className="text-xs h-7 gap-1" onClick={() => setAllPermissions('view')}>
                  <Eye className="size-3 text-amber-500" /> View All
                </Button>
                <Button variant="ghost" size="sm" className="text-xs h-7 gap-1" onClick={() => setAllPermissions('none')}>
                  <XCircle className="size-3 text-slate-400" /> Revoke All
                </Button>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {permsLoading ? (
              <div className="p-6 space-y-3">
                {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            ) : editedPermissions ? (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sticky left-0 z-10 min-w-[160px] bg-background text-xs">Feature</TableHead>
                      <TableHead className="min-w-[100px] text-center text-xs">Role Default</TableHead>
                      <TableHead className="min-w-[100px] text-center text-xs bg-primary/5">Effective</TableHead>
                      <TableHead className="min-w-[80px] text-center text-xs">Override?</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {FEATURES.map((group) => (
                      <Fragment key={group.category}>
                        {/* Category header row */}
                        <TableRow key={group.category} className="bg-muted/30">
                          <TableCell
                            colSpan={4}
                            className="sticky left-0 z-10 bg-muted/30 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                          >
                            {group.category}
                          </TableCell>
                        </TableRow>
                        {group.items.map((item) => {
                          const roleLevel: PermLevel = permsData?.rolePermissions?.[item] ?? 'none'
                          const effectiveLevel: PermLevel = editedPermissions?.[item] ?? 'none'
                          const isOverridden = effectiveLevel !== roleLevel
                          return (
                            <TableRow key={item} className={cn(isOverridden && 'bg-amber-50/50 dark:bg-amber-950/10')}>
                              <TableCell className="sticky left-0 z-10 bg-background text-sm font-medium">
                                {item}
                              </TableCell>
                              {/* Role Default (read-only) */}
                              <TableCell className="text-center">
                                <PermIcon level={roleLevel} />
                              </TableCell>
                              {/* Effective (clickable) */}
                              <TableCell
                                className="cursor-pointer text-center select-none bg-primary/5"
                                onClick={() => cyclePermission(item)}
                                title={`Click to change: ${effectiveLevel} → ${NEXT_PERM[effectiveLevel]}`}
                              >
                                <PermIcon level={effectiveLevel} size="lg" />
                              </TableCell>
                              {/* Override indicator */}
                              <TableCell className="text-center">
                                {isOverridden ? (
                                  <Badge variant="outline" className="text-[9px] border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400 px-1">
                                    Custom
                                  </Badge>
                                ) : (
                                  <span className="text-[10px] text-muted-foreground">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="p-6 text-center text-sm text-muted-foreground">
                No permission data available
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <Users className="size-12 text-muted-foreground/30 mb-3" />
            <h3 className="text-lg font-semibold text-muted-foreground">Select a Staff Member</h3>
            <p className="text-sm text-muted-foreground/70 mt-1">
              Use the staff selector above to choose a member and manage their individual permissions.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ── Legend ──────────────────────────────────────────── */}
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
        <Separator orientation="vertical" className="h-4" />
        <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-3.5" /> Custom Override
        </span>
      </div>

      {/* ── Webhook Event Log (Real-time from SSE) ─────────── */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Webhook className="size-4 text-violet-600" />
            Real-time Permission Events
            <Badge variant="outline" className="text-xs">{webhookEvents.length}</Badge>
            {sseConnected && (
              <Badge className="text-[9px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse mr-1" />
                SSE Live
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {webhookEvents.length === 0 ? (
            <div className="flex flex-col items-center py-8 text-center">
              <Zap className="size-8 text-muted-foreground/20 mb-2" />
              <p className="text-sm text-muted-foreground">
                {sseConnected
                  ? 'Connected. Permission change events will appear here in real-time.'
                  : 'Waiting for SSE connection...'}
              </p>
              <p className="text-xs text-muted-foreground/60 mt-1">
                When any admin updates staff permissions, the event will stream here instantly.
              </p>
            </div>
          ) : (
            <ScrollArea className="max-h-64">
              <div className="space-y-1.5">
                {webhookEvents.map((evt) => (
                  <div
                    key={evt.id}
                    className="flex items-center gap-3 rounded-md border bg-muted/20 px-3 py-2 text-xs"
                  >
                    <span className={cn(
                      'size-2 rounded-full shrink-0',
                      evt.status === 'sent' ? 'bg-emerald-500' : evt.status === 'pending' ? 'bg-amber-500 animate-pulse' : 'bg-red-500',
                    )} />
                    <span className="font-mono text-muted-foreground shrink-0">
                      {evt.timestamp.toLocaleTimeString()}
                    </span>
                    <Badge variant="outline" className="text-[9px] shrink-0">
                      {evt.type === 'permission_update' ? 'UPDATE' : evt.type === 'permission_reset' ? 'RESET' : 'CHANGE'}
                    </Badge>
                    <span className="truncate">
                      <span className="font-medium">{evt.userName}</span>
                      <span className="text-muted-foreground">
                        {evt.type === 'permission_update' ? ' — permissions updated' : ' — permissions reset to role defaults'}
                      </span>
                      <span className="text-muted-foreground"> by {evt.changedByName}</span>
                    </span>
                    <span className={cn(
                      'ml-auto shrink-0 font-medium',
                      evt.status === 'sent' ? 'text-emerald-600' : evt.status === 'pending' ? 'text-amber-600' : 'text-red-600',
                    )}>
                      {evt.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
