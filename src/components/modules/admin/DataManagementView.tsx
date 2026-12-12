'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Database, HardDrive, LayoutGrid, TrendingUp, Sprout, Download, Trash2,
  Clock, RefreshCw, CheckCircle2, FileJson,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

// ── Types ─────────────────────────────────────────────────────

interface DomainTable { model: string; label: string; rows: number; recent: number }
interface Domain {
  id: string
  label: string
  tables: DomainTable[]
  totalRows: number
  recentRows: number
}
interface SeedAction {
  id: string
  label: string
  description: string
  kind: 'core' | 'script'
}
interface RetentionCount { days: number; activityLogs: number; securityEvents: number }
interface DataOverview {
  overview: {
    totalRecords: number
    totalTables: number
    domains: number
    dbSizeBytes: number
    dbSizeLabel: string
    generatedAt: string
  }
  domains: Domain[]
  seedActions: SeedAction[]
  retention: { olderThanOptions: number[]; counts: RetentionCount[] }
}

const DOMAIN_COLORS: Record<string, string> = {
  guests: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  stays: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  rooms: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300',
  pos: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  housekeeping: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  inventory: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300',
  hr: 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-300',
  accounting: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  audit: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
}

// ── Component ────────────────────────────────────────────────

export function DataManagementView() {
  const queryClient = useQueryClient()
  const [seedOutput, setSeedOutput] = useState<{ label: string; output: string } | null>(null)
  const [exportScope, setExportScope] = useState('all')
  const [cleanupScope, setCleanupScope] = useState('both')
  const [cleanupDays, setCleanupDays] = useState('90')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const { data, isLoading } = useQuery<DataOverview>({
    queryKey: ['admin', 'data-management'],
    queryFn: () => apiFetch<DataOverview>('/api/admin/data-management'),
    retry: 1,
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'data-management'] })
    queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] })
  }

  // Seeding — core demo data (delegates to /api/seed) and standalone seeders
  const seedCoreMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; message: string; result: unknown }>('/api/admin/data-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed-core' }),
      }),
    onSuccess: (res) => {
      toast.success('Core demo data seeded')
      setSeedOutput({ label: 'Core demo data', output: JSON.stringify(res.result, null, 2).slice(0, 800) })
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message || 'Core seeder failed'),
  })

  const seedScriptMutation = useMutation({
    mutationFn: (script: string) =>
      apiFetch<{ success: boolean; message: string; output: string }>('/api/admin/data-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed-script', script }),
      }),
    onSuccess: (res, script) => {
      toast.success(res.message || 'Seeder completed')
      setSeedOutput({ label: res.message ?? script, output: res.output || '(no output)' })
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message || 'Seeder failed'),
  })

  // Export — download the JSON the backend assembled
  const exportMutation = useMutation({
    mutationFn: async () => {
      const payload = await apiFetch<{
        scope: string
        exportedAt: string
        totalRows: number
        tables: number
        data: Record<string, { rows: unknown[]; truncated: boolean }>
      }>('/api/admin/data-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'export', scope: exportScope }),
      })
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `meridian-data-${payload.scope}-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      return payload
    },
    onSuccess: (payload) => {
      toast.success(`Data exported — ${payload.totalRows.toLocaleString()} rows across ${payload.tables} tables`)
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message || 'Export failed'),
  })

  // Cleanup — purge old logs (confirm dialog guards it)
  const cleanupMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; message: string }>('/api/admin/data-management', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cleanup-logs', scope: cleanupScope, olderThanDays: parseInt(cleanupDays, 10) }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || 'Cleanup completed')
      setConfirmOpen(false)
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message || 'Cleanup failed'),
  })

  const retentionMatch = data?.retention.counts.find((c) => String(c.days) === cleanupDays)
  const selectedDomain = data?.domains.find((d) => d.id === exportScope)

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30">
          <Database className="size-5 text-emerald-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Data Management</h1>
          <p className="text-sm text-muted-foreground">
            Live data footprint, demo-data seeding, exports and log retention — every action is audit-logged (user &amp; date-time)
          </p>
        </div>
      </div>

      {/* Overview KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Records', value: data ? data.overview.totalRecords.toLocaleString() : null, icon: Database, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
          { label: 'Tables Tracked', value: data ? String(data.overview.totalTables) : null, icon: LayoutGrid, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30' },
          { label: 'Data Domains', value: data ? String(data.overview.domains) : null, icon: TrendingUp, color: 'text-rose-600', bg: 'bg-rose-100 dark:bg-rose-900/30' },
          { label: 'Database Size', value: data?.overview.dbSizeLabel ?? null, icon: HardDrive, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30' },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', s.bg)}>
                  <s.icon className={cn('size-5', s.color)} />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  {isLoading || s.value === null ? <Skeleton className="mt-1 h-5 w-20" /> : <p className="text-sm font-semibold">{s.value}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Data by Domain */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <LayoutGrid className="size-4 text-emerald-600" />
            Data by Domain
            {!isLoading && data && (
              <Badge variant="outline" className="text-xs">
                +{data.domains.reduce((s, d) => s + d.recentRows, 0).toLocaleString()} new this week
              </Badge>
            )}
          </CardTitle>
          <CardDescription className="text-xs">
            Live row counts per operational domain — the same data the report centers read
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data?.domains.map((domain) => (
                <div key={domain.id} className="rounded-lg bg-muted/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={cn('rounded-md px-2 py-0.5 text-[11px] font-semibold', DOMAIN_COLORS[domain.id] ?? 'bg-muted text-muted-foreground')}>
                        {domain.label}
                      </span>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold tabular-nums">{domain.totalRows.toLocaleString()}</p>
                      {domain.recentRows > 0 && (
                        <p className="text-[10px] text-emerald-600 dark:text-emerald-400">+{domain.recentRows} this week</p>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {domain.tables.map((t) => (
                      <Badge key={t.model} variant="secondary" className="text-[10px] font-normal">
                        {t.label} · {t.rows.toLocaleString()}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Demo Data & Seeding */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sprout className="size-4 text-lime-600" />
              Demo Data &amp; Seeding
            </CardTitle>
            <CardDescription className="text-xs">
              The same idempotent seeders the dev chain uses — safe to re-run (each skips if its rows exist)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading
              ? <Skeleton className="h-40 w-full" />
              : data?.seedActions.map((seed) => {
                  const pending = seed.kind === 'core'
                    ? seedCoreMutation.isPending
                    : seedScriptMutation.isPending && seedScriptMutation.variables === seed.id
                  return (
                    <div key={seed.id} className="flex items-start justify-between gap-3 rounded-lg bg-muted/50 p-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{seed.label}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{seed.description}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0"
                        disabled={pending || seedCoreMutation.isPending || seedScriptMutation.isPending}
                        onClick={() =>
                          seed.kind === 'core'
                            ? seedCoreMutation.mutate()
                            : seedScriptMutation.mutate(seed.id)
                        }
                      >
                        {pending ? <RefreshCw className="mr-1.5 size-3 animate-spin" /> : <Sprout className="mr-1.5 size-3" />}
                        Run
                      </Button>
                    </div>
                  )
                })}
            {seedOutput && (
              <div className="rounded-md bg-muted/40 p-2">
                <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                  <CheckCircle2 className="size-3 text-emerald-500" />
                  {seedOutput.label} — output:
                </p>
                <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] leading-tight text-muted-foreground">
                  {seedOutput.output}
                </pre>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Export Data */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Download className="size-4 text-sky-600" />
              Export Data (JSON)
            </CardTitle>
            <CardDescription className="text-xs">
              Operational data only — auth, tokens and secrets are never exportable (whitelist enforced server-side)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Scope</Label>
              <Select value={exportScope} onValueChange={setExportScope}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select scope" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All domains (full operational export)</SelectItem>
                  {data?.domains.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.label} ({d.totalRows.toLocaleString()} rows)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedDomain && (
                <p className="text-[11px] text-muted-foreground">
                  {selectedDomain.tables.map((t) => t.label).join(' · ')}
                </p>
              )}
            </div>
            <Button
              className="w-full"
              disabled={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              {exportMutation.isPending ? (
                <>
                  <RefreshCw className="mr-2 size-4 animate-spin" /> Preparing export…
                </>
              ) : (
                <>
                  <FileJson className="mr-2 size-4" /> Download JSON export
                </>
              )}
            </Button>
            <p className="text-[11px] text-muted-foreground">
              Each table is capped at 5,000 rows in a single export; the download is stamped with the scope, time and your user name (audit-logged).
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Cleanup & Retention */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="size-4 text-amber-600" />
            Cleanup &amp; Log Retention
          </CardTitle>
          <CardDescription className="text-xs">
            Purge aged activity logs and security events — a fresh database snapshot is taken automatically
            before the purge (refused if it fails, Layer 5), and the purge itself is always recorded in the audit trail
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 max-w-xl">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Scope</Label>
                  <Select value={cleanupScope} onValueChange={setCleanupScope}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="both">Activity logs + security events</SelectItem>
                      <SelectItem value="activity">Activity logs only</SelectItem>
                      <SelectItem value="security">Security events only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Older than</Label>
                  <Select value={cleanupDays} onValueChange={setCleanupDays}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {data?.retention.olderThanOptions.map((d) => (
                        <SelectItem key={d} value={String(d)}>{d} days</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="max-w-xl rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs dark:border-amber-800 dark:bg-amber-900/20">
                <p className="font-medium text-amber-800 dark:text-amber-300">
                  {retentionMatch
                    ? `This will permanently delete ${retentionMatch.activityLogs.toLocaleString()} activity log(s) and ${retentionMatch.securityEvents.toLocaleString()} security event(s) older than ${retentionMatch.days} days.`
                    : 'No logs match the selected age bracket — nothing to delete.'}
                </p>
                <p className="mt-1 text-amber-700/80 dark:text-amber-400/80">This action cannot be undone.</p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                disabled={!retentionMatch || (retentionMatch.activityLogs + retentionMatch.securityEvents === 0) || cleanupMutation.isPending}
                onClick={() => setConfirmOpen(true)}
              >
                <Trash2 className="mr-1.5 size-3.5" />
                {cleanupMutation.isPending ? 'Purging…' : 'Purge old logs'}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {/* Retention preview table */}
      {!isLoading && data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Retention Preview — rows past each age bracket</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Older than</TableHead>
                  <TableHead className="text-xs text-right">Activity logs</TableHead>
                  <TableHead className="text-xs text-right">Security events</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.retention.counts.map((c) => (
                  <TableRow key={c.days}>
                    <TableCell className={cn('text-xs font-medium', String(c.days) === cleanupDays && 'text-amber-600 dark:text-amber-400')}>
                      {c.days} days
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{c.activityLogs.toLocaleString()}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{c.securityEvents.toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Cleanup confirm dialog */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Purge logs older than {cleanupDays} days?</AlertDialogTitle>
            <AlertDialogDescription>
              {retentionMatch
                ? `This permanently deletes ${retentionMatch.activityLogs.toLocaleString()} activity log(s) and ${retentionMatch.securityEvents.toLocaleString()} security event(s). The purge itself will be recorded in the audit trail with your user name and the current date & time.`
                : 'This action cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault()
                cleanupMutation.mutate()
              }}
            >
              {cleanupMutation.isPending ? 'Purging…' : 'Yes, purge'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
