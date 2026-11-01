'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  HardDrive, Download, Clock, Play, RefreshCw, ShieldCheck, AlertTriangle,
  CheckCircle, Trash2, CalendarDays, Server,
} from 'lucide-react'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState, SuccessDialog } from '@/components/shared/states'

interface BackupRecord {
  id: string; timestamp: string; type: 'full' | 'incremental'
  size: string; status: 'success' | 'in_progress' | 'failed'
  triggeredBy: string; duration: number
}

interface BackupData {
  history: BackupRecord[]
  config: { schedule: 'daily' | 'weekly' | 'off'; retention: number; location: string }
  lastBackup: BackupRecord | null
  stats: { totalRecords: number; totalBackups: number; successfulBackups: number }
}

export function BackupRestoreView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [backupType, setBackupType] = useState<'full' | 'incremental'>('full')
  const [backupProgress, setBackupProgress] = useState(0)
  const [completedBackup, setCompletedBackup] = useState<BackupRecord | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['admin', pid, 'backup'],
    queryFn: () => apiFetch<BackupData>('/api/admin/backup'),
    retry: 1,
  })

  const triggerBackup = useMutation({
    mutationFn: (type: 'full' | 'incremental') => {
      setBackupProgress(0)
      const interval = setInterval(() => {
        setBackupProgress(p => { if (p >= 90) { clearInterval(interval); return 90 } return p + 10 })
      }, 300)
      return apiFetch<{ success: boolean; backup: BackupRecord }>('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      }).finally(() => { clearInterval(interval); setBackupProgress(100) })
    },
    onSuccess: (res) => {
      setCompletedBackup(res.backup)
      qc.invalidateQueries({ queryKey: ['admin', pid, 'backup'] })
      setTimeout(() => setBackupProgress(0), 2000)
    },
    onError: () => toast.error('Failed to trigger backup'),
  })

  const updateConfig = useMutation({
    mutationFn: (config: Partial<BackupData['config']>) =>
      apiFetch('/api/admin/backup', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      }),
    onSuccess: () => { toast.success('Backup config updated'); qc.invalidateQueries({ queryKey: ['admin', pid, 'backup'] }) },
    onError: () => toast.error('Failed to update config'),
  })

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-teal-100 dark:bg-teal-900/30">
          <HardDrive className="size-5 text-teal-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Backup & Restore</h1>
          <p className="text-sm text-muted-foreground">Manage database backups and recovery</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Backups', value: data?.stats.totalBackups ?? 0, icon: HardDrive, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30' },
          { label: 'Successful', value: data?.stats.successfulBackups ?? 0, icon: CheckCircle, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
          { label: 'DB Records', value: data?.stats.totalRecords.toLocaleString() ?? '—', icon: Server, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30' },
          { label: 'Last Backup', value: data?.lastBackup ? new Date(data.lastBackup.timestamp).toLocaleDateString() : 'Never', icon: Clock, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30' },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', s.bg)}>
                  <s.icon className={cn('size-5', s.color)} />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  {isLoading ? <Skeleton className="mt-1 h-5 w-16" /> : <p className="text-sm font-semibold">{s.value}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Trigger Backup */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Play className="size-4 text-teal-600" /> Manual Backup</CardTitle>
            <CardDescription>Trigger a backup of the database</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <Select value={backupType} onValueChange={(v) => setBackupType(v as 'full' | 'incremental')}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="full">Full Backup</SelectItem>
                  <SelectItem value="incremental">Incremental</SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={() => triggerBackup.mutate(backupType)} disabled={triggerBackup.isPending} className="bg-teal-600 hover:bg-teal-700">
                {triggerBackup.isPending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />}
                Start Backup
              </Button>
            </div>
            {backupProgress > 0 && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{backupProgress >= 100 ? 'Completed' : 'Running...'}</span>
                  <span>{backupProgress}%</span>
                </div>
                <Progress value={backupProgress} className="h-2" />
              </div>
            )}
            {data?.lastBackup && (
              <div className="rounded-lg border p-3 text-sm">
                <div className="flex items-center gap-2">
                  {data.lastBackup.status === 'success' ? <CheckCircle className="size-4 text-emerald-500" /> : <AlertTriangle className="size-4 text-red-500" />}
                  <span className="font-medium">Last backup: {data.lastBackup.status}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {new Date(data.lastBackup.timestamp).toLocaleString()} · {data.lastBackup.type} · {data.lastBackup.size} · {data.lastBackup.duration}s
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Backup Config */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="size-4 text-amber-600" /> Auto-Backup Schedule</CardTitle>
            <CardDescription>Configure automatic backup schedule</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">Schedule</label>
              <Select value={data?.config.schedule ?? 'daily'} onValueChange={(v) => updateConfig.mutate({ schedule: v as 'daily' | 'weekly' | 'off' })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="off">Off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">Retention (days)</label>
              <Select value={String(data?.config.retention ?? 7)} onValueChange={(v) => updateConfig.mutate({ retention: parseInt(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="7">7 days</SelectItem>
                  <SelectItem value="14">14 days</SelectItem>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="90">90 days</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Separator />
            <div className="text-xs text-muted-foreground">
              <p>Storage: <span className="font-mono">{data?.config.location ?? '/var/backups/meridian'}</span></p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Backup History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4 text-violet-600" /> Backup History</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={5} columns={7} />
          ) : data?.history.length ? (
            <div className="max-h-80 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Timestamp</TableHead>
                    <TableHead className="text-xs">Type</TableHead>
                    <TableHead className="text-xs">Size</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Duration</TableHead>
                    <TableHead className="text-xs">By</TableHead>
                    <TableHead className="text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.history.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="whitespace-nowrap text-xs">{new Date(b.timestamp).toLocaleString()}</TableCell>
                      <TableCell className="text-xs"><Badge variant="outline" className="text-[10px]">{b.type}</Badge></TableCell>
                      <TableCell className="text-xs">{b.size}</TableCell>
                      <TableCell className="text-xs">
                        <Badge variant={b.status === 'success' ? 'default' : b.status === 'failed' ? 'destructive' : 'secondary'} className="text-[10px]">
                          {b.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{b.duration}s</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{b.triggeredBy}</TableCell>
                      <TableCell className="text-xs">
                        <div className="flex gap-1">
                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0"><Download className="size-3" /></Button>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-red-600 hover:text-red-700"><Trash2 className="size-3" /></Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Restore from backup?</AlertDialogTitle>
                                <AlertDialogDescription>This will replace all current data with the backup from {new Date(b.timestamp).toLocaleString()}. This action cannot be undone.</AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction className="bg-red-600 hover:bg-red-700">Restore</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <EmptyState
              icon={HardDrive}
              title="No backups yet"
              description="Trigger your first backup from the Manual Backup panel above."
            />
          )}
        </CardContent>
      </Card>

      {/* ── Backup completed success confirmation ── */}
      <SuccessDialog
        open={!!completedBackup}
        onOpenChange={(o) => !o && setCompletedBackup(null)}
        title="Backup completed"
        description="A snapshot of your database was created and stored safely."
        details={completedBackup ? [
          { label: 'Type', value: completedBackup.type === 'full' ? 'Full backup' : 'Incremental' },
          { label: 'Size', value: completedBackup.size },
          { label: 'Duration', value: `${completedBackup.duration}s` },
          { label: 'Taken at', value: new Date(completedBackup.timestamp).toLocaleString() },
        ] : undefined}
      />
    </div>
  )
}

function cn(...classes: (string | undefined | false)[]) {
  return classes.filter(Boolean).join(' ')
}
