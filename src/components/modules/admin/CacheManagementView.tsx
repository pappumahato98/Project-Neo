'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Database, Trash2, RefreshCw, Search, Zap, Activity, HardDrive,
  Clock, CheckCircle, AlertTriangle, Flame, Layers,
} from 'lucide-react'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState } from '@/components/shared/states'

interface CacheData {
  totalEntries: number; inflightRequests: number; entries: { key: string; estimatedSize: string }[]
  hitRate: number; memoryUsage: string
}

export function CacheManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const qc = useQueryClient()
  const [prefix, setPrefix] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin', pid, 'cache'],
    queryFn: () => apiFetch<CacheData>('/api/admin/cache'),
    retry: 1,
    refetchInterval: autoRefresh ? 10000 : false,
  })

  const clearAll = useMutation({
    mutationFn: () => apiFetch<{ message: string }>('/api/admin/cache?all=true', { method: 'DELETE' }),
    onSuccess: (res: { message: string }) => { toast.success(res.message); refetch() },
    onError: () => toast.error('Failed to clear cache'),
  })

  const clearByPrefix = useMutation({
    mutationFn: (p: string) => apiFetch<{ message: string }>(`/api/admin/cache?prefix=${encodeURIComponent(p)}`, { method: 'DELETE' }),
    onSuccess: (res: { message: string }) => { toast.success(res.message); refetch() },
    onError: () => toast.error('Failed to clear cache by prefix'),
  })

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-900/30">
            <Database className="size-5 text-orange-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Cache Management</h1>
            <p className="text-sm text-muted-foreground">Monitor and manage application cache</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-xs gap-1">
            {autoRefresh ? <Activity className="size-3 text-emerald-500" /> : <Clock className="size-3 text-muted-foreground" />}
            {autoRefresh ? 'Live' : 'Paused'}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => setAutoRefresh(!autoRefresh)}>
            {autoRefresh ? 'Pause' : 'Resume'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="mr-1 size-3" /> Refresh
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Entries', value: data?.totalEntries ?? 0, icon: Layers, color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30' },
          { label: 'Memory Usage', value: data?.memoryUsage ?? '—', icon: HardDrive, color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30' },
          { label: 'Hit Rate', value: `${data?.hitRate ?? 0}%`, icon: Zap, color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
          { label: 'In-flight', value: data?.inflightRequests ?? 0, icon: Flame, color: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30' },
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

      {/* Hit Rate Visualization */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Zap className="size-4 text-emerald-600" /> Cache Performance</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between text-sm">
            <span>Cache Hit Rate</span>
            <span className="font-semibold">{data?.hitRate ?? 0}%</span>
          </div>
          <Progress value={data?.hitRate ?? 0} className="h-3" />
          <div className="grid grid-cols-3 gap-3 text-center text-xs text-muted-foreground">
            <div><p className="text-lg font-semibold text-emerald-600">{data?.hitRate ?? 0}%</p>Hits</div>
            <div><p className="text-lg font-semibold text-amber-600">{100 - (data?.hitRate ?? 0)}%</p>Misses</div>
            <div><p className="text-lg font-semibold text-violet-600">{data?.totalEntries ?? 0}</p>Entries</div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Clear Cache */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Trash2 className="size-4 text-red-600" /> Clear Cache</CardTitle>
            <CardDescription>Remove cached data to force fresh queries</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" className="w-full" disabled={clearAll.isPending}>
                  <Trash2 className="mr-2 size-4" /> Clear All Cache
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear all cache?</AlertDialogTitle>
                  <AlertDialogDescription>This will remove all {data?.totalEntries ?? 0} cached entries. The next requests may be slower as cache rebuilds.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={() => clearAll.mutate()}>Clear All</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">Clear by Prefix</label>
              <div className="flex gap-2">
                <Input value={prefix} onChange={e => setPrefix(e.target.value)} placeholder="e.g., dashboard: or rooms:" className="flex-1" />
                <Button variant="outline" onClick={() => { if (prefix) clearByPrefix.mutate(prefix); else toast.error('Enter a prefix') }} disabled={clearByPrefix.isPending}>
                  Clear
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Cache Config */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><Activity className="size-4 text-sky-600" /> Cache Configuration</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm">Default TTL</span>
              <Badge variant="outline" className="text-xs">5 minutes</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Max Cache Size</span>
              <Badge variant="outline" className="text-xs">Unlimited</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Short Tier</span>
              <Badge variant="outline" className="text-xs">15s / 60s SWR</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Medium Tier</span>
              <Badge variant="outline" className="text-xs">30s / 120s SWR</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Long Tier</span>
              <Badge variant="outline" className="text-xs">60s / 300s SWR</Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Cache Keys */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Search className="size-4 text-violet-600" /> Cache Keys</CardTitle>
          <CardDescription>{data?.entries.length ?? 0} entries in cache</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <LoadingState variant="table" rows={5} columns={2} />
          ) : data?.entries.length ? (
            <ScrollArea className="max-h-64">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Key</TableHead>
                    <TableHead className="text-xs text-right">Size</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.entries.map((e, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-mono text-xs">{e.key}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">{e.estimatedSize}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          ) : (
            <EmptyState
              size="sm"
              icon={Database}
              title="Cache is empty"
              description="Cached entries will appear here as the application serves requests."
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
