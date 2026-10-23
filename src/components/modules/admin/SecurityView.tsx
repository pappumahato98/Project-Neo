'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Separator } from '@/components/ui/separator'
import {
  Lock, Shield, AlertTriangle, CheckCircle, XCircle,
  Users, Key, Activity, Eye, UserX, LogOut, RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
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

interface InactiveUser {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  department: string
  lastLoginAt: string | null
}

interface UsersResponse {
  users: InactiveUser[]
  total: number
}

// ── Component ────────────────────────────────────────────────
export function SecurityView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()

  // Fetch security stats
  const { data: security, isLoading: securityLoading } = useQuery({
    queryKey: ['admin', pid, 'security'],
    queryFn: () => apiFetch<SecurityStats>('/api/admin/security'),
    retry: 1,
  })

  // Fetch inactive users
  const { data: inactiveUsers, isLoading: inactiveLoading } = useQuery({
    queryKey: ['admin', pid, 'inactive-users'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?status=inactive&pageSize=20'),
    retry: 1,
  })

  // Fetch active users (for session management)
  const { data: activeUsers, isLoading: activeLoading } = useQuery({
    queryKey: ['admin', pid, 'active-users'],
    queryFn: () => apiFetch<UsersResponse>('/api/auth/users?status=active&pageSize=20'),
    retry: 1,
  })

  // Terminate sessions mutation
  const terminateMutation = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<{ message: string }>('/api/admin/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'terminate-sessions', userId }),
      }),
    onSuccess: (data) => {
      toast.success(data.message ?? 'Sessions terminated')
      qc.invalidateQueries({ queryKey: ['admin', pid, 'security'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // 2FA adoption rate
  const twoFaRate = security
    ? security.users.active > 0
      ? Math.round((security.users.twoFactorEnabled / security.users.active) * 100)
      : 0
    : 0

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30">
          <Lock className="size-5 text-emerald-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Security & Access</h1>
          <p className="text-sm text-muted-foreground">Monitor security events & manage access</p>
        </div>
      </div>

      {/* Security Stats Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Failed Logins */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-red-100 dark:bg-red-900/30">
                <AlertTriangle className="size-5 text-red-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Failed Logins (24h)</p>
                {securityLoading ? (
                  <Skeleton className="mt-1 h-5 w-12" />
                ) : (
                  <Badge
                    variant={security?.failedLogins.last24h ? 'destructive' : 'secondary'}
                    className="mt-1 text-xs"
                  >
                    {security?.failedLogins.last24h ?? 0}
                  </Badge>
                )}
              </div>
            </div>
            {!securityLoading && security && (
              <p className="mt-2 text-xs text-muted-foreground">
                {security.failedLogins.last7d} in last 7 days
              </p>
            )}
          </CardContent>
        </Card>

        {/* Active Sessions */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Users className="size-5 text-blue-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Active Sessions</p>
                {securityLoading ? (
                  <Skeleton className="mt-1 h-5 w-12" />
                ) : (
                  <p className="text-lg font-bold">{security?.sessions.activeRefreshTokens ?? 0}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 2FA Adoption */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30">
                <Shield className="size-5 text-emerald-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">2FA Adoption</p>
                {securityLoading ? (
                  <Skeleton className="mt-1 h-5 w-20" />
                ) : (
                  <p className="text-lg font-bold">{twoFaRate}%</p>
                )}
              </div>
            </div>
            {!securityLoading && security && (
              <div className="mt-2">
                <Progress value={twoFaRate} className="h-1.5" />
                <p className="mt-1 text-xs text-muted-foreground">
                  {security.users.twoFactorEnabled} of {security.users.active} active users
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Security Events */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
                <Activity className="size-5 text-amber-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Events (24h)</p>
                {securityLoading ? (
                  <Skeleton className="mt-1 h-5 w-16" />
                ) : (
                  <div className="flex items-center gap-2">
                    <Badge variant={security?.events.critical24h ? 'destructive' : 'secondary'} className="text-[10px]">
                      {security?.events.critical24h ?? 0} critical
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {security?.events.warning24h ?? 0} warning
                    </Badge>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Security Details + Inactive Users */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* 2FA & Password Policy */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Key className="size-4 text-violet-600" />
              Authentication Policy
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {/* Password Policy */}
              <div>
                <h3 className="text-sm font-semibold">Password Policy</h3>
                <div className="mt-2 space-y-2">
                  {[
                    { label: 'Minimum Length', value: '8 characters', ok: true },
                    { label: 'Uppercase Required', value: 'Yes', ok: true },
                    { label: 'Numbers Required', value: 'Yes', ok: true },
                    { label: 'Special Characters', value: 'Recommended', ok: false },
                    { label: 'Password Expiry', value: '90 days', ok: true },
                    { label: 'Reuse Prevention', value: 'Last 5 passwords', ok: true },
                  ].map((policy) => (
                    <div key={policy.label} className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{policy.label}</span>
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {policy.ok ? (
                          <CheckCircle className="size-3.5 text-emerald-500" />
                        ) : (
                          <AlertTriangle className="size-3.5 text-amber-500" />
                        )}
                        {policy.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <Separator />

              {/* Session Policy */}
              <div>
                <h3 className="text-sm font-semibold">Session Policy</h3>
                <div className="mt-2 space-y-2">
                  {[
                    { label: 'Session Timeout', value: '30 minutes' },
                    { label: 'Refresh Token Expiry', value: '7 days' },
                    { label: 'Max Concurrent Sessions', value: '5 per user' },
                    { label: 'Idle Lockout', value: '15 minutes' },
                  ].map((policy) => (
                    <div key={policy.label} className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{policy.label}</span>
                      <span className="text-sm font-medium">{policy.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Inactive Users */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <UserX className="size-4 text-red-600" />
              Inactive Users
            </CardTitle>
            <Badge variant="outline" className="text-xs">
              {inactiveUsers?.total ?? 0} total
            </Badge>
          </CardHeader>
          <CardContent>
            {inactiveLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-8 w-full" />
                ))}
              </div>
            ) : !inactiveUsers?.users.length ? (
              <div className="flex flex-col items-center justify-center gap-2 py-6 text-center">
                <CheckCircle className="size-8 text-emerald-500" />
                <p className="text-sm text-emerald-600">All users are active</p>
              </div>
            ) : (
              <ScrollArea className="max-h-80">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Name</TableHead>
                      <TableHead className="text-xs">Role</TableHead>
                      <TableHead className="hidden text-xs sm:table-cell">Last Login</TableHead>
                      <TableHead className="text-xs">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inactiveUsers.users.map((user) => (
                      <TableRow key={user.id}>
                        <TableCell>
                          <div>
                            <p className="text-sm font-medium">{user.firstName} {user.lastName}</p>
                            <p className="text-xs text-muted-foreground">{user.email}</p>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{user.role}</Badge>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">
                          {user.lastLoginAt
                            ? new Date(user.lastLoginAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
                            : 'Never'}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs text-red-600 hover:text-red-700"
                            onClick={() => terminateMutation.mutate(user.id)}
                            disabled={terminateMutation.isPending}
                          >
                            <LogOut className="mr-1 size-3" /> Terminate
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Security Recommendations */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Eye className="size-4 text-amber-600" />
            Security Recommendations
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {[
              {
                title: 'Enable 2FA for all admin accounts',
                description: 'Two-factor authentication adds an extra layer of security for privileged accounts.',
                severity: twoFaRate < 100 ? 'high' : 'info',
                resolved: twoFaRate >= 100,
              },
              {
                title: 'Review failed login attempts',
                description: 'Multiple failed logins may indicate a brute-force attack. Consider rate limiting.',
                severity: (security?.failedLogins.last24h ?? 0) > 5 ? 'high' : 'info',
                resolved: (security?.failedLogins.last24h ?? 0) <= 5,
              },
              {
                title: 'Deactivate unused accounts',
                description: 'Inactive user accounts should be deactivated to reduce the attack surface.',
                severity: (inactiveUsers?.total ?? 0) > 0 ? 'medium' : 'info',
                resolved: (inactiveUsers?.total ?? 0) === 0,
              },
              {
                title: 'Enforce password rotation policy',
                description: 'Regular password changes help maintain security hygiene.',
                severity: 'info',
                resolved: false,
              },
            ].map((rec, i) => (
              <div
                key={i}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3',
                  rec.resolved
                    ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-900/10'
                    : rec.severity === 'high'
                      ? 'border-red-200 bg-red-50/50 dark:border-red-800 dark:bg-red-900/10'
                      : rec.severity === 'medium'
                        ? 'border-amber-200 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-900/10'
                        : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/10',
                )}
              >
                {rec.resolved ? (
                  <CheckCircle className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                ) : rec.severity === 'high' ? (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-500" />
                ) : (
                  <Eye className="mt-0.5 size-4 shrink-0 text-amber-500" />
                )}
                <div>
                  <p className="text-sm font-medium">{rec.title}</p>
                  <p className="text-xs text-muted-foreground">{rec.description}</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
