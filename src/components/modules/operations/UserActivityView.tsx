'use client'

/**
 * UserActivityView — Operations → User Activity
 *
 * Shows USER-WISE work records for every logged-in user, across every
 * module (Front Desk, POS, Revenue, Housekeeping, …) — WITHOUT requiring
 * a cashier shift to be started. Whenever any user logs in and works,
 * the central mutation tracker records it automatically and this view
 * surfaces it per user:
 *
 *   - KPI row: active users, actions today, modules in use, Revenue sync
 *   - User-wise table: per-user action counts, last active, modules
 *     worked, online dot and informational open-shift flag
 *   - Live feed: recent recorded work, filterable by user
 *
 * Updates arrive three ways: 15s polling, window focus refetch, and the
 * `activity:changed` / `revenue:changed` realtime pushes (socket.io
 * mini-service) handled by useModuleSyncRealtime in the app shell.
 */

import { useState, Fragment } from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { usePropertyStore } from '@/lib/store'
import {
  Activity, Users, Zap, Layers, RefreshCw, User as UserIcon,
  ShieldCheck, Clock, CircleDot,
} from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { EmptyState, ErrorState, LoadingState, NoResultsState, PermissionDeniedState } from '@/components/shared/states'

// ─── Types ─────────────────────────────────────────────────────────

interface UserRecord {
  userId: string
  userName: string
  role: string
  email: string | null
  totalActions: number
  actionsToday: number
  lastActiveAt: string
  online: boolean
  modules: { module: string; count: number }[]
  openShift: { shiftType: string; since: string } | null
}

interface FeedEntry {
  id: string
  userId: string
  userName: string
  action: string
  module: string
  details: string | null
  createdAt: string
}

interface ActivityData {
  summary: {
    range: string
    activeUsers: number
    usersToday: number
    totalActions: number
    actionsToday: number
    modulesActive: number
    revenueSyncToday: number
    modules: { module: string; count: number }[]
    openShifts: number
  }
  users: UserRecord[]
  feed: FeedEntry[]
}

// ─── Module badge colors ───────────────────────────────────────────

const MODULE_COLORS: Record<string, string> = {
  Revenue: 'border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300',
  POS: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300',
  'Front Desk': 'border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300',
  Operations: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  Housekeeping: 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300',
  Maintenance: 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
  Accounting: 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  Inventory: 'border-lime-300 bg-lime-50 text-lime-700 dark:border-lime-800 dark:bg-lime-950/40 dark:text-lime-300',
  HR: 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700 dark:border-fuchsia-800 dark:bg-fuchsia-950/40 dark:text-fuchsia-300',
}

function moduleBadgeClass(module: string): string {
  return MODULE_COLORS[module]
    ?? 'border-border bg-gray-50 text-gray-600 dark:bg-gray-900 dark:text-gray-400'
}

function formatAgo(iso: string): string {
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true })
  } catch {
    return '—'
  }
}

function formatClock(iso: string): string {
  try {
    return format(new Date(iso), 'hh:mm a')
  } catch {
    return '—'
  }
}

function roleBadgeClass(role: string): string {
  switch (role) {
    case 'admin': return 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
    case 'gm': return 'border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-300'
    case 'manager': return 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
    case 'supervisor': return 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950/40 dark:text-green-300'
    default: return 'border-border bg-gray-50 text-gray-600 dark:bg-gray-900 dark:text-gray-400'
  }
}

// ─── Skeleton ──────────────────────────────────────────────────────

function ActivitySkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-20 w-full rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
      <Skeleton className="h-56 w-full rounded-lg" />
    </div>
  )
}

// ─── Main view ─────────────────────────────────────────────────────

export function UserActivityView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const [range, setRange] = useState<'today' | '24h' | '7d' | '30d'>('7d')
  const [userFilter, setUserFilter] = useState<string>('all')

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<ActivityData>({
    queryKey: ['operations', pid, 'activity', range],
    queryFn: async () => {
      const json = await apiFetch<ActivityData>(`/api/operations/activity?range=${range}`)
      return json
    },
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })

  if (isLoading) return <ActivitySkeleton />

  const errorMsg = (error as Error)?.message ?? ''
  const isForbidden = /403|forbidden|permission/i.test(errorMsg)

  if (isError || !data) {
    return isForbidden ? (
      <PermissionDeniedState
        moduleLabel="User Activity"
        message="User-wise work records for the whole staff are restricted to supervisors and managers. Ask an administrator for access if you need to review who worked on what."
      />
    ) : (
      <ErrorState
        message="Failed to load user activity records."
        onRetry={() => void refetch()}
      />
    )
  }

  const { summary, users, feed } = data
  const filteredFeed = userFilter === 'all'
    ? feed
    : feed.filter((f) => f.userId === userFilter)

  return (
    <div className="flex flex-col gap-3">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-700 dark:text-gray-200">
            <Activity className="h-4 w-4 text-muted-foreground" />
            User Activity — work records without shifts
          </h2>
          <p className="text-xs text-muted-foreground">
            Every logged-in user&apos;s work is recorded automatically across Front Desk, POS, Revenue and all other modules — no cashier shift needed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={range} onValueChange={(v) => setRange(v as typeof range)}>
            <SelectTrigger className="h-8 w-[110px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="24h">Last 24h</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      {/* ── No-shift banner ── */}
      <div className="flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50/60 p-2.5 dark:border-teal-800 dark:bg-teal-950/30">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
        <p className="text-xs text-teal-800 dark:text-teal-300">
          Tracking is <span className="font-semibold">automatic and user-wise</span>: any user who logs in and works is recorded here even if they never start a cashier shift
          {summary.openShifts > 0 && <> (currently {summary.openShifts} shift{summary.openShifts !== 1 ? 's' : ''} open — shown for reference only)</>}.
        </p>
      </div>

      {/* ── KPI cards ── */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="py-0">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="rounded-lg bg-teal-50 p-2 dark:bg-teal-950/40">
              <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Users Active Today</p>
              <p className="text-lg font-bold leading-tight">{summary.usersToday}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="rounded-lg bg-amber-50 p-2 dark:bg-amber-950/40">
              <Zap className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Actions Today</p>
              <p className="text-lg font-bold leading-tight">{summary.actionsToday}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="rounded-lg bg-cyan-50 p-2 dark:bg-cyan-950/40">
              <Layers className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Modules in Use</p>
              <p className="text-lg font-bold leading-tight">{summary.modulesActive}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="py-0">
          <CardContent className="flex items-center gap-3 p-4">
            <div className="rounded-lg bg-violet-50 p-2 dark:bg-violet-950/40">
              <Activity className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            <div>
              <p className="text-[11px] text-muted-foreground">Revenue Syncs Today</p>
              <p className="text-lg font-bold leading-tight">{summary.revenueSyncToday}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── Module distribution ── */}
      {summary.modules.length > 0 && (
        <Card className="py-0">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-xs font-semibold">Module Distribution</CardTitle>
            <CardDescription className="text-[11px]">
              Where work happened in the selected range — cross-module sync at a glance
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-1.5 px-4 pb-4">
            {summary.modules.map((m) => (
              <Badge key={m.module} variant="outline" className={cn('gap-1', moduleBadgeClass(m.module))}>
                {m.module}
                <span className="font-mono font-semibold">{m.count}</span>
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      {/* ── User-wise records table ── */}
      <Card className="py-0">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <UserIcon className="h-4 w-4 text-muted-foreground" />
            User-wise Work Records
          </CardTitle>
          <CardDescription className="text-xs">
            Per-user work history — tracked automatically, no shift start required
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[420px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead className="text-center">Today</TableHead>
                  <TableHead className="hidden sm:table-cell text-center">Total</TableHead>
                  <TableHead className="hidden md:table-cell">Last Active</TableHead>
                  <TableHead>Modules Worked</TableHead>
                  <TableHead className="hidden lg:table-cell">Shift</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="p-0">
                      <EmptyState
                        size="sm"
                        icon={Users}
                        title="No user activity yet"
                        description="As soon as any logged-in user works in any module (Front Desk, POS, Revenue, …), their actions are recorded here automatically — no shift needed."
                      />
                    </TableCell>
                  </TableRow>
                ) : users.map((u) => (
                  <TableRow
                    key={u.userId}
                    className="cursor-pointer"
                    onClick={() => setUserFilter((prev) => (prev === u.userId ? 'all' : u.userId))}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'inline-block h-2 w-2 shrink-0 rounded-full',
                            u.online ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600',
                          )}
                          title={u.online ? 'Active now' : 'Offline'}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium">{u.userName}</p>
                          <Badge variant="outline" className={cn('mt-0.5 h-4 px-1.5 text-[10px] capitalize', roleBadgeClass(u.role))}>
                            {u.role}
                          </Badge>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-center">
                      <span className={cn(
                        'inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-xs font-semibold',
                        u.actionsToday > 0
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                          : 'bg-muted text-muted-foreground',
                      )}>
                        {u.actionsToday}
                      </span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-center font-mono text-xs">{u.totalActions}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="text-xs">{formatAgo(u.lastActiveAt)}</p>
                      <p className="text-[10px] text-muted-foreground">{formatClock(u.lastActiveAt)}</p>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {u.modules.slice(0, 3).map((m) => (
                          <Badge key={m.module} variant="outline" className={cn('h-5 px-1.5 text-[10px]', moduleBadgeClass(m.module))}>
                            {m.module} <span className="font-mono font-semibold">{m.count}</span>
                          </Badge>
                        ))}
                        {u.modules.length > 3 && (
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                            +{u.modules.length - 3}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {u.openShift ? (
                        <Badge variant="outline" className="border-green-300 bg-green-50 text-[10px] text-green-700 dark:border-green-800 dark:bg-green-950/40 dark:text-green-300">
                          {u.openShift.shiftType} shift open
                        </Badge>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <CircleDot className="h-3 w-3" />
                          None — still tracked
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Live feed ── */}
      <Card className="py-0">
        <CardHeader className="p-4 pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <Clock className="h-4 w-4 text-muted-foreground" />
                Recent Work Feed
              </CardTitle>
              <CardDescription className="text-xs">
                Automatically recorded actions — Front Desk, POS, Revenue and every other module
              </CardDescription>
            </div>
            <Select value={userFilter} onValueChange={setUserFilter}>
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <SelectValue placeholder="All users" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All users</SelectItem>
                {users.map((u) => (
                  <SelectItem key={u.userId} value={u.userId}>
                    {u.userName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[380px]">
            {filteredFeed.length === 0 ? (
              <div className="p-4">
                <NoResultsState
                  size="sm"
                  query={userFilter !== 'all' ? 'the selected user filter' : 'recent work'}
                  resultCount={0}
                />
              </div>
            ) : (
              <div>
                {filteredFeed.map((f, i) => (
                  <Fragment key={f.id}>
                    {i > 0 && <Separator className="ml-[38px]" />}
                    <div className="flex items-start gap-2.5 px-4 py-2.5">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold uppercase">
                      {f.userName.split(' ').map((p) => p[0]).slice(0, 2).join('') || '?'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium">{f.userName}</span>
                        <Badge variant="outline" className={cn('h-5 px-1.5 text-[10px]', moduleBadgeClass(f.module))}>
                          {f.module}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground">{formatAgo(f.createdAt)}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-foreground/90">{f.action}</p>
                      {f.details && (
                        <p className="truncate text-[11px] text-muted-foreground">{f.details}</p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {formatClock(f.createdAt)}
                    </span>
                    </div>
                  </Fragment>
                ))}
              </div>
            )}
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
