'use client'

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Shield, Users, Activity, Database, Lock, AlertTriangle,
  CheckCircle, Server, Clock, UserCheck, UserX, ArrowRight,
  HardDrive, Mail, Table2, Upload, ToggleLeft, Key, Globe,
  Database as CacheIcon, Terminal, CreditCard, ShieldCheck,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { EmptyState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface SystemHealth {
  status: string
  uptime: number
  uptimeFormatted: string
  db: {
    totalUsers: number
    activeUsers: number
    inactiveUsers: number
    totalRooms: number
    totalReservations: number
    totalActivityLogs: number
    totalSecurityEvents: number
  }
  activity: { last24h: number; last7d: number }
  security: { totalEvents: number; last24h: number }
  cache: { size: number; inflight: number }
  timestamp: string
}

interface SecurityStats {
  failedLogins: { last24h: number; last7d: number }
  sessions: { activeRefreshTokens: number }
  users: {
    total: number
    active: number
    inactive: number
    twoFactorEnabled: number
    twoFactorDisabled: number
  }
  events: { critical24h: number; warning24h: number }
  timestamp: string
}

interface UsersResponse {
  users: Array<{
    id: string; email: string; firstName: string; lastName: string
    role: string; department: string; active: boolean; lastLoginAt: string | null
  }>
  total: number
  counts: { active: number; inactive: number; roleBreakdown: Record<string, number> }
}

interface AuditLogsResponse {
  logs: Array<{
    id: string; userName: string; action: string; module: string
    details: string | null; createdAt: string; userId: string | null
  }>
  total: number
}

// ── Component ────────────────────────────────────────────────
export function AdminDashboardView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const { setActiveModule, setActiveSubModule } = useNavigationStore()

  // Fetch system health
  const { data: system, isLoading: systemLoading } = useQuery({
    queryKey: ['admin', pid, 'system'],
    queryFn: () => apiFetch<SystemHealth>('/api/admin/system'),
    retry: 1,
  })

  // Fetch security stats
  const { data: security, isLoading: securityLoading } = useQuery({
    queryKey: ['admin', pid, 'security'],
    queryFn: () => apiFetch<SecurityStats>('/api/admin/security'),
    retry: 1,
  })

  // Fetch users (first page, for counts)
  const { data: users, isLoading: usersLoading } = useQuery({
    queryKey: ['admin', pid, 'users-overview'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?pageSize=5'),
    retry: 1,
  })

  // Fetch recent audit logs
  const { data: auditLogs, isLoading: auditLoading } = useQuery({
    queryKey: ['admin', pid, 'audit-logs-recent'],
    queryFn: () => apiFetch<AuditLogsResponse>('/api/admin/audit-logs?pageSize=5'),
    retry: 1,
  })

  const navigateTo = (module: string, sub: string) => {
    setActiveModule(module)
    setActiveSubModule(sub)
  }

  const isLoading = systemLoading && securityLoading && usersLoading

  // ── ② Loading State — all primary dashboard queries in flight ──
  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col p-6">
        <LoadingState variant="page" label="Loading admin dashboard…" />
      </div>
    )
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30">
          <Shield className="size-5 text-red-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin Panel</h1>
          <p className="text-sm text-muted-foreground">System overview & management</p>
        </div>
      </div>

      {/* System Health Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30">
                <Server className="size-5 text-emerald-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">System Status</p>
                {systemLoading ? (
                  <Skeleton className="mt-1 h-5 w-20" />
                ) : (
                  <div className="flex items-center gap-1.5">
                    <CheckCircle className="size-4 text-emerald-500" />
                    <span className="text-sm font-semibold text-emerald-600">
                      {system?.status === 'ok' ? 'Healthy' : 'Degraded'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Clock className="size-5 text-blue-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Uptime</p>
                {systemLoading ? (
                  <Skeleton className="mt-1 h-5 w-24" />
                ) : (
                  <p className="text-sm font-semibold">{system?.uptimeFormatted ?? '—'}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 dark:bg-violet-900/30">
                <Database className="size-5 text-violet-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">DB Records</p>
                {systemLoading ? (
                  <Skeleton className="mt-1 h-5 w-20" />
                ) : (
                  <p className="text-sm font-semibold">
                    {system ? (system.db.totalUsers + system.db.totalRooms + system.db.totalReservations + system.db.totalActivityLogs).toLocaleString() : '—'}
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
                <Activity className="size-5 text-amber-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Activity (24h)</p>
                {systemLoading ? (
                  <Skeleton className="mt-1 h-5 w-16" />
                ) : (
                  <p className="text-sm font-semibold">{system?.activity.last24h.toLocaleString() ?? '—'}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* User Stats + Security Alerts */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* User Registration Stats */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-pink-600" />
              User Statistics
            </CardTitle>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => navigateTo('admin', 'user-management')}
            >
              View All <ArrowRight className="ml-1 size-3" />
            </Button>
          </CardHeader>
          <CardContent>
            {usersLoading ? (
              <LoadingState variant="table" rows={4} columns={2} />
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Total Users</span>
                  <span className="text-sm font-semibold">{users?.total ?? 0}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <UserCheck className="size-3.5 text-emerald-500" /> Active
                  </span>
                  <span className="text-sm font-semibold text-emerald-600">{users?.counts.active ?? 0}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <UserX className="size-3.5 text-red-500" /> Inactive
                  </span>
                  <span className="text-sm font-semibold text-red-600">{users?.counts.inactive ?? 0}</span>
                </div>
                {users?.counts.roleBreakdown && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {Object.entries(users.counts.roleBreakdown).map(([role, count]) => (
                      <Badge key={role} variant="outline" className="text-xs">
                        {role}: {count}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Security Alerts Summary */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="size-4 text-red-600" />
              Security Overview
            </CardTitle>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => navigateTo('admin', 'security')}
            >
              Details <ArrowRight className="ml-1 size-3" />
            </Button>
          </CardHeader>
          <CardContent>
            {securityLoading ? (
              <LoadingState variant="table" rows={4} columns={2} />
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <AlertTriangle className="size-3.5 text-amber-500" /> Failed Logins (24h)
                  </span>
                  <Badge variant={security?.failedLogins.last24h ? 'destructive' : 'secondary'} className="text-xs">
                    {security?.failedLogins.last24h ?? 0}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <Shield className="size-3.5 text-blue-500" /> Active Sessions
                  </span>
                  <span className="text-sm font-semibold">{security?.sessions.activeRefreshTokens ?? 0}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <CheckCircle className="size-3.5 text-emerald-500" /> 2FA Enabled
                  </span>
                  <span className="text-sm font-semibold text-emerald-600">
                    {security?.users.twoFactorEnabled ?? 0} / {security?.users.active ?? 0}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <AlertTriangle className="size-3.5 text-red-500" /> Critical Events (24h)
                  </span>
                  <Badge variant={security?.events.critical24h ? 'destructive' : 'secondary'} className="text-xs">
                    {security?.events.critical24h ?? 0}
                  </Badge>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Audit Logs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="size-4 text-amber-600" />
            Recent Activity
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => navigateTo('admin', 'audit-log')}
          >
            View All <ArrowRight className="ml-1 size-3" />
          </Button>
        </CardHeader>
        <CardContent>
          {auditLoading ? (
            <LoadingState variant="table" rows={5} columns={4} />
          ) : auditLogs?.logs.length ? (
            <ScrollArea className="max-h-64">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Time</TableHead>
                    <TableHead className="text-xs">User</TableHead>
                    <TableHead className="text-xs">Action</TableHead>
                    <TableHead className="text-xs">Module</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditLogs.logs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(log.createdAt).toLocaleString('en', {
                          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                        })}
                      </TableCell>
                      <TableCell className="text-xs font-medium">{log.userName}</TableCell>
                      <TableCell className="text-xs">
                        <Badge variant="outline" className="text-[10px]">{log.action}</Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{log.module}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          ) : (
            <EmptyState
              size="sm"
              icon={Activity}
              title="No recent activity"
              description="System events and user actions will appear here."
            />
          )}
        </CardContent>
      </Card>

      {/* Quick Actions */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { label: 'Manage Users', icon: Users, color: 'text-pink-600', bg: 'bg-pink-100 dark:bg-pink-900/30', sub: 'user-management' },
          { label: 'Roles & Permissions', icon: Shield, color: 'text-red-600', bg: 'bg-red-100 dark:bg-red-900/30', sub: 'roles-permissions' },
          { label: 'Audit Log', icon: Activity, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30', sub: 'audit-log' },
          { label: 'System Config', icon: Database, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30', sub: 'system-config' },
          { label: 'Security', icon: Lock, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30', sub: 'security' },
          { label: 'Backup & Restore', icon: HardDrive, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30', sub: 'backup-restore' },
          { label: 'Email & Notifications', icon: Mail, color: 'text-rose-600', bg: 'bg-rose-100 dark:bg-rose-900/30', sub: 'email-management' },
          { label: 'Database', icon: Table2, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30', sub: 'database-management' },
          { label: 'Import / Export', icon: Upload, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30', sub: 'import-export' },
          { label: 'Feature Flags', icon: ToggleLeft, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30', sub: 'feature-flags' },
          { label: 'API Keys', icon: Key, color: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', sub: 'api-keys' },
          { label: 'Secrets', icon: ShieldCheck, color: 'text-red-600', bg: 'bg-red-100 dark:bg-red-900/30', sub: 'secrets-management' },
          { label: 'Integrations', icon: Globe, color: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', sub: 'integrations' },
          { label: 'Cache Management', icon: CacheIcon, color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30', sub: 'cache-management' },
          { label: 'System Logs', icon: Terminal, color: 'text-slate-600', bg: 'bg-slate-100 dark:bg-slate-900/30', sub: 'system-logs' },
          { label: 'License', icon: CreditCard, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30', sub: 'license-management' },
        ].map((action) => (
          <Card
            key={action.sub}
            className="cursor-pointer transition-colors hover:bg-muted/50"
            onClick={() => navigateTo('admin', action.sub)}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', action.bg)}>
                <action.icon className={cn('size-5', action.color)} />
              </div>
              <div>
                <p className="text-sm font-semibold">{action.label}</p>
                <p className="text-xs text-muted-foreground">View & manage</p>
              </div>
              <ArrowRight className="ml-auto size-4 text-muted-foreground" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
