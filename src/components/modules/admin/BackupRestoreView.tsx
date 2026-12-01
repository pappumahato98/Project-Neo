'use client'

import { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  HardDrive, Clock, Play, RefreshCw, ShieldCheck, AlertTriangle,
  CheckCircle, Trash2, CalendarDays, Server, Database, FlaskConical,
} from 'lucide-react'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState } from '@/components/shared/states'

// ── API contract (api/admin/backup) ────────────────────────────────

interface Snapshot {
  id: string
  name: string
  createdAt: string
  sizeBytes: number
  sizeLabel: string
  sha256: string
  provider: string
  tables: Record<string, number>
  tableCount: number
  totalRows: number
  triggeredBy: string
  source: 'manual' | 'scheduled' | 'cli'
}

interface DrillResult {
  at: string
  snapshotName: string
  rtoMs: number
  verified: boolean
  tablesChecked: number
  mismatches: string[]
  runBy: string
}

interface GuardStatus {
  environment: 'dev' | 'staging' | 'production'
  provider: string
  writeMode: 'allowed' | 'denied' | 'override'
  guardArmed: boolean
  allowOverrideSet: boolean
  deniedAttempts: number
  lastDenialAt: string | null
  overrideWriteCount: number
  policy: string
  recentDenials: { at: string; model: string; operation: string }[]
}

interface BackupData {
  status: GuardStatus
  snapshots: Snapshot[]
  lastDrill: DrillResult | null
  config: { schedule: 'daily' | 'weekly' | 'off'; retentionDays: number; location: string }
  stats: { totalRecords: number; totalBackups: number; successfulBackups: number }
}

// ── helpers ────────────────────────────────────────────────────────

function fmtAgo(iso: string | null): string {
  if (!iso) return 'Never'
  const ms = Date.now() - new Date(iso).getTime()
  const min = Math.floor(ms / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function fmtBytes(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const ENV_BADGE: Record<GuardStatus['environment'], string> = {
  dev: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  staging: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  production: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
}

// ── component ──────────────────────────────────────────────────────

export function BackupRestoreView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [deleteTarget, setDeleteTarget] = useState<Snapshot | null>(null)
  const [confirmName, setConfirmName] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['admin', pid, 'backup'],
    queryFn: () => apiFetch<BackupData>('/api/admin/backup'),
    retry: 1,
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin', pid, 'backup'] })

  const takeSnapshot = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; message: string; snapshot: Snapshot }>('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'snapshot' }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || 'Snapshot created', {
        description: res.snapshot ? `${res.snapshot.sizeLabel} · ${res.snapshot.tableCount} tables · ${res.snapshot.totalRows} rows` : undefined,
      })
      invalidate()
    },
    onError: (e: Error) => toast.error('Snapshot failed', { description: e.message }),
  })

  const runDrill = useMutation({
    mutationFn: () =>
      apiFetch<{ success: boolean; message: string; drill: DrillResult }>('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-drill' }),
      }),
    onSuccess: (res) => {
      if (res.drill?.verified) {
        toast.success('Restore drill passed', {
          description: `Restored ${res.drill.snapshotName} in ${res.drill.rtoMs}ms — ${res.drill.tablesChecked} tables verified`,
        })
      } else {
        toast.error('Restore drill FAILED', {
          description: res.drill?.mismatches?.join('; ').slice(0, 160) || 'Verification mismatch — see details',
        })
      }
      invalidate()
    },
    onError: (e: Error) => toast.error('Restore drill failed', { description: e.message }),
  })

  const deleteSnapshot = useMutation({
    mutationFn: (s: Snapshot) =>
      apiFetch<{ success: boolean; message: string }>('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-snapshot', name: s.name, confirmName }),
      }),
    onSuccess: (res) => {
      toast.success(res.message || 'Snapshot deleted')
      setDeleteTarget(null)
      setConfirmName('')
      invalidate()
    },
    onError: (e: Error) => toast.error('Delete failed', { description: e.message }),
  })

  const updateConfig = useMutation({
    mutationFn: (config: Partial<BackupData['config']>) =>
      apiFetch<{ success: boolean; config: BackupData['config'] }>('/api/admin/backup', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      }),
    onSuccess: () => {
      toast.success('Backup config updated')
      invalidate()
    },
    onError: () => toast.error('Failed to update config'),
  })

  const status = data?.status
  const snapshots = data?.snapshots ?? []
  const lastDrill = data?.lastDrill ?? null
  const lastSnapshot = snapshots[0] ?? null

  // Stale snapshot warning: schedule daily → older than 25h means the daily job missed
  const snapshotStale =
    !!lastSnapshot && data?.config.schedule === 'daily' &&
    Date.now() - new Date(lastSnapshot.createdAt).getTime() > 25 * 3600_000
  const drillStale = !lastDrill || Date.now() - new Date(lastDrill.at).getTime() > 32 * 86400_000

  const kpis = useMemo(() => [
    {
      label: 'Guard Status',
      value: status ? status.environment.toUpperCase() : '—',
      sub: status ? (status.guardArmed ? 'write guard ARMED' : `writes ${status.writeMode}`) : '',
      icon: ShieldCheck,
      color: status?.guardArmed ? 'text-red-600' : 'text-emerald-600',
      bg: status?.guardArmed ? 'bg-red-100 dark:bg-red-900/30' : 'bg-emerald-100 dark:bg-emerald-900/30',
      warn: status?.guardArmed,
    },
    {
      label: 'Snapshots',
      value: data?.stats.totalBackups ?? 0,
      sub: `${data?.stats.successfulBackups ?? 0} within retention`,
      icon: HardDrive,
      color: 'text-teal-600',
      bg: 'bg-teal-100 dark:bg-teal-900/30',
      warn: false,
    },
    {
      label: 'Last Snapshot',
      value: fmtAgo(lastSnapshot?.createdAt ?? null),
      sub: lastSnapshot ? `${lastSnapshot.sizeLabel} · ${lastSnapshot.totalRows} rows` : 'no snapshots yet',
      icon: Clock,
      color: snapshotStale ? 'text-amber-600' : 'text-amber-600',
      bg: 'bg-amber-100 dark:bg-amber-900/30',
      warn: snapshotStale,
    },
    {
      label: 'Last Restore Drill',
      value: lastDrill ? `${lastDrill.rtoMs}ms` : 'Never',
      sub: lastDrill
        ? `${lastDrill.verified ? 'verified' : 'MISMATCH'} · ${fmtAgo(lastDrill.at)}`
        : 'run the first drill',
      icon: FlaskConical,
      color: drillStale ? 'text-violet-600' : 'text-emerald-600',
      bg: 'bg-violet-100 dark:bg-violet-900/30',
      warn: drillStale,
    },
  ], [status, data, lastSnapshot, lastDrill, snapshotStale, drillStale])

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-teal-100 dark:bg-teal-900/30">
          <HardDrive className="size-5 text-teal-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Backup &amp; Restore</h1>
          <p className="text-sm text-muted-foreground">
            Five-Layer Defense — real snapshots, tested rollback, and the production write guard
          </p>
        </div>
      </div>

      {/* KPI row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${s.bg}`}>
                  <s.icon className={`size-5 ${s.color}`} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  {isLoading ? (
                    <Skeleton className="mt-1 h-5 w-20" />
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-semibold">{s.value}</p>
                      {s.warn && <AlertTriangle className="size-3.5 text-amber-500" aria-label="warning" />}
                    </div>
                  )}
                  <p className="truncate text-xs text-muted-foreground">{s.sub}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Defense status — Layers 1 & 4 */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-red-600" /> Database Defense Status
            </CardTitle>
            <CardDescription>
              Enforced in the permission layer — not in prompts (Layers 1 &amp; 4)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading || !status ? (
              <LoadingState variant="detail" rows={5} />
            ) : (
              <>
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Environment</span>
                    <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${ENV_BADGE[status.environment]}`}>
                      {status.environment}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Write mode</span>
                    <Badge variant={status.writeMode === 'allowed' ? 'secondary' : status.writeMode === 'denied' ? 'destructive' : 'outline'} className="text-[10px]">
                      {status.writeMode}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Guard armed</span>
                    <Badge variant={status.guardArmed ? 'destructive' : 'default'} className="text-[10px]">
                      {status.guardArmed ? 'YES — writes denied' : 'no (non-prod)'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Provider</span>
                    <span className="text-xs font-medium">{status.provider}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Denied writes</span>
                    <span className="text-xs font-semibold">
                      {status.deniedAttempts}
                      {status.lastDenialAt ? (
                        <span className="ml-1 font-normal text-muted-foreground">· last {fmtAgo(status.lastDenialAt)}</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border p-2.5">
                    <span className="text-xs text-muted-foreground">Prod override</span>
                    <Badge variant={status.allowOverrideSet ? 'outline' : 'secondary'} className="text-[10px]">
                      {status.allowOverrideSet ? `ALLOW_PROD_WRITES=1 (${status.overrideWriteCount} writes)` : 'not set'}
                    </Badge>
                  </div>
                </div>
                <p className="rounded-lg bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
                  {status.policy}
                </p>
                {status.recentDenials.length > 0 && (
                  <div className="rounded-lg border border-red-200 p-2.5 dark:border-red-900/40">
                    <p className="mb-1.5 text-xs font-semibold text-red-600">Recent denied write attempts</p>
                    <ul className="max-h-28 space-y-1 overflow-y-auto text-xs">
                      {status.recentDenials.slice(0, 5).map((d, i) => (
                        <li key={i} className="flex items-center justify-between gap-2 font-mono">
                          <span className="truncate">{d.operation} · {d.model}</span>
                          <span className="shrink-0 text-muted-foreground">{fmtAgo(d.at)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Config — schedule + retention */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="size-4 text-amber-600" /> Snapshot Policy
            </CardTitle>
            <CardDescription>Daily snapshots with a 7-day window (Layer 5)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="backup-schedule">Schedule</label>
              <Select value={data?.config.schedule ?? 'daily'} onValueChange={(v) => updateConfig.mutate({ schedule: v as 'daily' | 'weekly' | 'off' })}>
                <SelectTrigger id="backup-schedule"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="off">Off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="backup-retention">Retention window</label>
              <Select value={String(data?.config.retentionDays ?? 7)} onValueChange={(v) => updateConfig.mutate({ retentionDays: parseInt(v) })}>
                <SelectTrigger id="backup-retention"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="14">14 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Separator />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>Storage: <span className="font-mono">{data?.config.location ?? 'backups/'}</span></p>
              <p>
                Scheduled runs: <span className="font-mono">0 2 * * * bun scripts/snapshot-db.mjs</span> (crontab on the host)
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Snapshots */}
      <Card>
        <CardHeader className="flex-row items-start justify-between space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="size-4 text-teal-600" /> Snapshots
            </CardTitle>
            <CardDescription>Real database snapshots with checksums and row counts</CardDescription>
          </div>
          <Button
            onClick={() => takeSnapshot.mutate()}
            disabled={takeSnapshot.isPending}
            className="bg-teal-600 hover:bg-teal-700"
          >
            {takeSnapshot.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />}
            Take Snapshot
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={4} columns={6} />
          ) : snapshots.length ? (
            <div className="max-h-80 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Created</TableHead>
                    <TableHead className="text-xs">Name</TableHead>
                    <TableHead className="text-xs">Size</TableHead>
                    <TableHead className="text-xs">Tables</TableHead>
                    <TableHead className="text-xs">Rows</TableHead>
                    <TableHead className="text-xs">SHA-256</TableHead>
                    <TableHead className="text-xs">By</TableHead>
                    <TableHead className="text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshots.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(s.createdAt).toLocaleString()}</TableCell>
                      <TableCell className="max-w-40 truncate font-mono text-xs" title={s.name}>{s.name}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{s.sizeLabel}</TableCell>
                      <TableCell className="text-xs">{s.tableCount}</TableCell>
                      <TableCell className="text-xs">{s.totalRows.toLocaleString()}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground" title={s.sha256}>{s.sha256.slice(0, 10)}…</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{s.triggeredBy}</TableCell>
                      <TableCell className="text-xs">
                        <AlertDialog open={deleteTarget?.id === s.id} onOpenChange={(o) => { if (!o) { setDeleteTarget(null); setConfirmName('') } }}>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 w-6 p-0 text-red-600 hover:text-red-700"
                              aria-label={`Delete snapshot ${s.name}`}
                              onClick={() => { setDeleteTarget(s); setConfirmName('') }}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete snapshot?</AlertDialogTitle>
                              <AlertDialogDescription className="leading-relaxed">
                                Destructive action (Layer 3) — type the exact snapshot name to confirm.
                                The deleted snapshot <span className="font-mono">{s.name}</span> ({s.sizeLabel}) cannot be recovered.
                                A fresh safety snapshot of the database is taken automatically before the deletion — if that
                                fails, the deletion is refused (Layer 5, fail closed).
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <Input
                              value={confirmName}
                              onChange={(e) => setConfirmName(e.target.value)}
                              placeholder={s.name}
                              className="font-mono text-xs"
                              aria-label="Type snapshot name to confirm deletion"
                            />
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                className="bg-red-600 hover:bg-red-700"
                                disabled={confirmName !== s.name || deleteSnapshot.isPending}
                                onClick={(e) => {
                                  e.preventDefault()
                                  deleteSnapshot.mutate(s)
                                }}
                              >
                                {deleteSnapshot.isPending ? 'Deleting…' : 'Delete Snapshot'}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <EmptyState
              icon={HardDrive}
              title="No snapshots yet"
              description="Take the first snapshot — it becomes the tested restore point for the drill below."
            />
          )}
        </CardContent>
      </Card>

      {/* Restore readiness — Layer 5 */}
      <Card>
        <CardHeader className="flex-row items-start justify-between space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <FlaskConical className="size-4 text-violet-600" /> Restore Readiness — Tested Rollback (Layer 5)
            </CardTitle>
            <CardDescription>
              Trust the restore, not the agent: restore a snapshot into a scratch database and verify every table count
            </CardDescription>
          </div>
          <Button
            onClick={() => runDrill.mutate()}
            disabled={runDrill.isPending || snapshots.length === 0}
            variant="outline"
          >
            {runDrill.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />}
            Run Restore Drill
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="detail" rows={3} />
          ) : lastDrill ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
                {lastDrill.verified ? (
                  <CheckCircle className="size-4 text-emerald-500" />
                ) : (
                  <AlertTriangle className="size-4 text-red-500" />
                )}
                <span className="text-sm font-medium">
                  {lastDrill.verified ? 'Restore verified' : 'Restore FAILED verification'}
                </span>
                <span className="text-xs text-muted-foreground">
                  {new Date(lastDrill.at).toLocaleString()} · by {lastDrill.runBy}
                </span>
              </div>
              <div className="grid gap-2 text-sm sm:grid-cols-4">
                {[
                  { label: 'Restore + verify (RTO)', value: `${lastDrill.rtoMs}ms` },
                  { label: 'Tables checked', value: String(lastDrill.tablesChecked) },
                  { label: 'Snapshot', value: lastDrill.snapshotName },
                  { label: 'Cadence target', value: 'monthly' },
                ].map((row) => (
                  <div key={row.label} className="rounded-lg border p-2.5">
                    <p className="text-xs text-muted-foreground">{row.label}</p>
                    <p className="truncate font-mono text-xs font-semibold" title={row.value}>{row.value}</p>
                  </div>
                ))}
              </div>
              {lastDrill.mismatches.length > 0 && (
                <div className="rounded-lg border border-red-200 p-2.5 dark:border-red-900/40">
                  <p className="mb-1 text-xs font-semibold text-red-600">Row-count mismatches</p>
                  <ul className="space-y-0.5 font-mono text-xs">
                    {lastDrill.mismatches.slice(0, 10).map((m, i) => <li key={i}>{m}</li>)}
                  </ul>
                </div>
              )}
              <p className="rounded-lg bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
                Restoring <strong>over the live database</strong> is a human-only runbook (docs/FIVE_LAYER_DEFENSE.md, Layer 3)
                — it is deliberately not automatable from this console. The drill restores into an isolated scratch copy,
                so it can never touch live data. The runbook's step 0 is mandatory: take a fresh snapshot of the live
                database before restoring over it.
              </p>
            </div>
          ) : (
            <EmptyState
              icon={FlaskConical}
              title="No restore drill run yet"
              description={
                snapshots.length === 0
                  ? 'Take a snapshot first, then run the drill to prove it restores.'
                  : 'A snapshot exists but has never been restore-tested. Run the drill now.'
              }
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
