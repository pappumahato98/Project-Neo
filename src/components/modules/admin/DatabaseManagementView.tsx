'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Database, Table2, Link, Clock, Wrench, ArrowUpCircle, Search, Activity,
  CheckCircle, AlertTriangle, RefreshCw, HardDrive,
} from 'lucide-react'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState } from '@/components/shared/states'

interface DbTable { name: string; rows: number; estimatedSize: string }
interface DbData {
  overview: { totalRecords: number; totalTables: number; estimatedSize: string; engine: string; status: string }
  tables: DbTable[]
  connectionPool: { max: number; active: number; idle: number; waiting: number }
  migrations: { status: string; lastApplied: string; pending: number }
}

export function DatabaseManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['admin', pid, 'database'],
    queryFn: () => apiFetch<DbData>('/api/admin/database'),
    retry: 1,
  })

  // Separate mutations for each maintenance action
  const vacuumMutation = useMutation({
    mutationFn: () => apiFetch<{ success: boolean; action: string; result: string; duration: string }>('/api/admin/database', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'vacuum' }),
    }),
    onSuccess: (res) => { toast.success(`VACUUM: ${res.result}`); qc.invalidateQueries({ queryKey: ['admin', pid, 'database'] }) },
    onError: () => toast.error('VACUUM failed'),
  })

  const reindexMutation = useMutation({
    mutationFn: () => apiFetch<{ success: boolean; action: string; result: string; duration: string }>('/api/admin/database', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reindex' }),
    }),
    onSuccess: (res) => { toast.success(`REINDEX: ${res.result}`); qc.invalidateQueries({ queryKey: ['admin', pid, 'database'] }) },
    onError: () => toast.error('REINDEX failed'),
  })

  const analyzeMutation = useMutation({
    mutationFn: () => apiFetch<{ success: boolean; action: string; result: string; duration: string }>('/api/admin/database', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'analyze' }),
    }),
    onSuccess: (res) => { toast.success(`ANALYZE: ${res.result}`); qc.invalidateQueries({ queryKey: ['admin', pid, 'database'] }) },
    onError: () => toast.error('ANALYZE failed'),
  })

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-violet-100 dark:bg-violet-900/30">
          <Database className="size-5 text-violet-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Database Management</h1>
          <p className="text-sm text-muted-foreground">Monitor and maintain your database</p>
        </div>
      </div>

      {/* Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Records', value: data?.overview.totalRecords.toLocaleString() ?? '—', icon: Database, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30' },
          { label: 'Tables', value: data?.overview.totalTables ?? '—', icon: Table2, color: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-900/30' },
          { label: 'DB Size', value: data?.overview.estimatedSize ?? '—', icon: HardDrive, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30' },
          { label: 'Status', value: data?.overview.status === 'connected' ? 'Connected' : 'Error', icon: data?.overview.status === 'connected' ? CheckCircle : AlertTriangle, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${s.bg}`}>
                  <s.icon className={`size-5 ${s.color}`} />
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
        {/* Connection Pool */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Link className="size-4 text-sky-600" /> Connection Pool</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <LoadingState variant="table" rows={4} columns={2} />
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Active Connections</span>
                  <span className="text-sm font-semibold">{data?.connectionPool.active} / {data?.connectionPool.max}</span>
                </div>
                <Progress value={((data?.connectionPool.active ?? 0) / (data?.connectionPool.max ?? 1)) * 100} className="h-2" />
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-lg bg-muted/50 p-2 text-center">
                    <p className="text-lg font-semibold text-emerald-600">{data?.connectionPool.idle}</p>
                    <p className="text-[10px] text-muted-foreground">Idle</p>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-2 text-center">
                    <p className="text-lg font-semibold text-amber-600">{data?.connectionPool.active}</p>
                    <p className="text-[10px] text-muted-foreground">Active</p>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-2 text-center">
                    <p className="text-lg font-semibold text-red-600">{data?.connectionPool.waiting}</p>
                    <p className="text-[10px] text-muted-foreground">Waiting</p>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Migrations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><ArrowUpCircle className="size-4 text-emerald-600" /> Schema Migrations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2">
              {data?.migrations.status === 'up_to_date' ? (
                <><CheckCircle className="size-4 text-emerald-500" /><span className="text-sm font-medium text-emerald-600">Up to date</span></>
              ) : (
                <><AlertTriangle className="size-4 text-amber-500" /><span className="text-sm font-medium text-amber-600">Pending migrations</span></>
              )}
            </div>
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Pending</span>
              <Badge variant={data?.migrations.pending ? 'destructive' : 'secondary'} className="text-[10px]">{data?.migrations.pending ?? 0}</Badge>
            </div>
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Last Applied</span>
              <span>{data?.migrations.lastApplied ? new Date(data.migrations.lastApplied).toLocaleString() : '—'}</span>
            </div>
            <Separator />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Engine</span>
              <span className="font-mono">{data?.overview.engine ?? 'SQLite'}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Table Statistics */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Table2 className="size-4 text-teal-600" /> Table Statistics</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={8} columns={3} />
          ) : (
            <div className="max-h-80 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Table</TableHead>
                    <TableHead className="text-xs text-right">Rows</TableHead>
                    <TableHead className="text-xs text-right">Est. Size</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!data?.tables.length ? (
                    <TableRow>
                      <TableCell colSpan={3}>
                        <EmptyState
                          size="sm"
                          icon={Table2}
                          title="No tables found"
                          description="Database table statistics will appear here."
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    data?.tables.sort((a, b) => b.rows - a.rows).map((t) => (
                      <TableRow key={t.name}>
                        <TableCell className="font-mono text-xs font-medium">{t.name}</TableCell>
                        <TableCell className="text-right text-xs">{t.rows.toLocaleString()}</TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground">{t.estimatedSize}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Maintenance */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Wrench className="size-4 text-amber-600" /> Maintenance Operations</CardTitle>
          <CardDescription>Optimize database performance</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="flex items-center gap-2">
                <HardDrive className="size-4 text-amber-600" />
                <span className="text-sm font-semibold">VACUUM</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Rebuild database file, reclaim space</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => vacuumMutation.mutate()} disabled={vacuumMutation.isPending}>
                {vacuumMutation.isPending ? <RefreshCw className="mr-2 size-3 animate-spin" /> : <Wrench className="mr-2 size-3" />}
                Run
              </Button>
            </div>
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="flex items-center gap-2">
                <Search className="size-4 text-amber-600" />
                <span className="text-sm font-semibold">REINDEX</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Rebuild all indexes for optimal queries</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => reindexMutation.mutate()} disabled={reindexMutation.isPending}>
                {reindexMutation.isPending ? <RefreshCw className="mr-2 size-3 animate-spin" /> : <Wrench className="mr-2 size-3" />}
                Run
              </Button>
            </div>
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-amber-600" />
                <span className="text-sm font-semibold">ANALYZE</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Update query planner statistics</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => analyzeMutation.mutate()} disabled={analyzeMutation.isPending}>
                {analyzeMutation.isPending ? <RefreshCw className="mr-2 size-3 animate-spin" /> : <Wrench className="mr-2 size-3" />}
                Run
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
