'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Database, Settings, RefreshCw, Download, Activity, Server,
  HardDrive, Cpu, Clock, CheckCircle, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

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

interface FeatureFlag {
  id: string; key: string; name: string; description: string | null
  enabled: boolean; category: string; defaultValue: boolean; createdAt: string; updatedAt: string
}

interface FlagsData {
  flags: FeatureFlag[]; categories: string[]; total: number; enabled: number
}

// ── Component ────────────────────────────────────────────────
export function SystemConfigView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()

  // Fetch system health
  const { data: system, isLoading } = useQuery({
    queryKey: ['admin', pid, 'system'],
    queryFn: () => apiFetch<SystemHealth>('/api/admin/system'),
    retry: 1,
  })

  // Fetch feature flags from API (not local state)
  const { data: flagsData, isLoading: flagsLoading, isError: flagsIsError, error: flagsError, refetch: refetchFlags } = useQuery({
    queryKey: ['admin', pid, 'feature-flags'],
    queryFn: () => apiFetch<FlagsData>('/api/admin/feature-flags'),
    retry: 1,
  })

  // System action mutations — separate for each action
  const clearCacheMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message?: string }>('/api/admin/system', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-cache' }),
      }),
    onSuccess: (data) => {
      toast.success(data.message ?? 'Cache cleared')
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'system'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const backupMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message?: string }>('/api/admin/system', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'backup-db' }),
      }),
    onSuccess: (data) => {
      toast.success(data.message ?? 'Backup initiated')
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'system'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const optimizeMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message?: string }>('/api/admin/system', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'optimize-db' }),
      }),
    onSuccess: (data) => {
      toast.success(data.message ?? 'Optimization completed')
      queryClient.invalidateQueries({ queryKey: ['admin', pid, 'system'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Feature flag toggle mutation
  const toggleFlag = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiFetch('/api/admin/feature-flags', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, enabled }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', pid, 'feature-flags'] }),
    onError: () => toast.error('Failed to update feature flag'),
  })

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-violet-100 dark:bg-violet-900/30">
          <Database className="size-5 text-violet-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">System Configuration</h1>
          <p className="text-sm text-muted-foreground">Manage system health & settings</p>
        </div>
      </div>

      {/* System Health Info */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/30">
                <Server className="size-5 text-emerald-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Status</p>
                {isLoading ? (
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
                {isLoading ? (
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
                <HardDrive className="size-5 text-violet-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Cache Entries</p>
                {isLoading ? (
                  <Skeleton className="mt-1 h-5 w-16" />
                ) : (
                  <p className="text-sm font-semibold">{system?.cache.size ?? 0}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/30">
                <Cpu className="size-5 text-amber-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">In-flight Requests</p>
                {isLoading ? (
                  <Skeleton className="mt-1 h-5 w-16" />
                ) : (
                  <p className="text-sm font-semibold">{system?.cache.inflight ?? 0}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* System Info & Actions */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* DB Stats */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="size-4 text-violet-600" />
              Database Statistics
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <LoadingState variant="table" rows={5} columns={2} />
            ) : (
              <div className="space-y-2.5">
                {[
                  { label: 'Users', value: system?.db.totalUsers ?? 0, active: system?.db.activeUsers },
                  { label: 'Rooms', value: system?.db.totalRooms ?? 0 },
                  { label: 'Reservations', value: system?.db.totalReservations ?? 0 },
                  { label: 'Activity Logs', value: system?.db.totalActivityLogs ?? 0 },
                  { label: 'Security Events', value: system?.db.totalSecurityEvents ?? 0 },
                ].map((stat) => (
                  <div key={stat.label} className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{stat.label}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{stat.value.toLocaleString()}</span>
                      {stat.active !== undefined && (
                        <Badge variant="outline" className="text-[10px]">
                          {stat.active} active
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* System Actions — each with its own mutation */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Settings className="size-4 text-slate-600" />
              System Actions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <RefreshCw className="size-4 text-blue-500" />
                  <div>
                    <p className="text-sm font-medium">Clear Cache</p>
                    <p className="text-xs text-muted-foreground">Invalidate all cached data</p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => clearCacheMutation.mutate()}
                  disabled={clearCacheMutation.isPending}
                >
                  {clearCacheMutation.isPending ? 'Running...' : 'Clear'}
                </Button>
              </div>
              <Separator />
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Download className="size-4 text-emerald-500" />
                  <div>
                    <p className="text-sm font-medium">Backup Database</p>
                    <p className="text-xs text-muted-foreground">Create a database backup</p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => backupMutation.mutate()}
                  disabled={backupMutation.isPending}
                >
                  {backupMutation.isPending ? 'Running...' : 'Backup'}
                </Button>
              </div>
              <Separator />
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Zap className="size-4 text-amber-500" />
                  <div>
                    <p className="text-sm font-medium">Optimize Database</p>
                    <p className="text-xs text-muted-foreground">Run optimization routines</p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => optimizeMutation.mutate()}
                  disabled={optimizeMutation.isPending}
                >
                  {optimizeMutation.isPending ? 'Running...' : 'Optimize'}
                </Button>
              </div>
            </div>

            {/* Version Info */}
            <div className="mt-4 rounded-lg bg-muted/50 p-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Activity className="size-3.5" />
                <span>Meridian PMS v1.0.0 • SQLite • Next.js 16</span>
              </div>
              {system?.timestamp && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Last updated: {new Date(system.timestamp).toLocaleString()}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Feature Flags — fetched from API */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Zap className="size-4 text-amber-600" />
            Feature Flags
            {!flagsLoading && flagsData && (
              <Badge variant="outline" className="text-xs">
                {flagsData.enabled}/{flagsData.total} enabled
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {flagsLoading ? (
            <LoadingState variant="cards" count={4} />
          ) : flagsIsError ? (
            <div className="py-4">
              <ErrorState
                message={(flagsError as Error)?.message}
                onRetry={() => void refetchFlags()}
                retryLabel="Reload flags"
              />
            </div>
          ) : !flagsData?.flags.length ? (
            <EmptyState
              size="sm"
              icon={Zap}
              title="No feature flags configured"
              description="Feature flags will appear here once defined for this property."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {flagsData.flags.map((flag) => (
                <div
                  key={flag.id}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-lg border p-3 transition-colors',
                    flag.enabled
                      ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-900/10'
                      : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/10',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{flag.name}</p>
                    {flag.description && (
                      <p className="text-xs text-muted-foreground line-clamp-1">{flag.description}</p>
                    )}
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{flag.key}</p>
                  </div>
                  <Switch
                    checked={flag.enabled}
                    onCheckedChange={(enabled) => {
                      toggleFlag.mutate({ key: flag.key, enabled })
                      toast.info(`${flag.name} ${enabled ? 'enabling...' : 'disabling...'}`)
                    }}
                    disabled={toggleFlag.isPending}
                  />
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
