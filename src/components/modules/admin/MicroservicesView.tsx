'use client'

/**
 * MicroservicesView — Admin > Microservices dashboard.
 *
 * Live view over the service mesh that runs beside the Next.js app:
 *   · realtime-service      :3004 — socket.io event bus
 *   · notification-service  :3005 — domain notification hub
 *   · report-service        :3006 — async report job engine
 *
 * Everything the browser needs comes from the authenticated
 * /api/microservices proxy (status snapshot + actions); live events
 * arrive over the realtime bus via useServicesRealtime(). Browsers
 * never talk to the mini-services directly.
 */

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type { LucideIcon } from 'lucide-react'
import {
  Activity, AlertTriangle, ArrowRight, Bell, CheckCircle2, Clock, Download,
  FileBarChart, FileText, Gauge, ListChecks, Loader2, Network, Plus, Radio,
  RefreshCw, Satellite, Trash2, Wifi, WifiOff, X,
} from 'lucide-react'
import { toast } from 'sonner'

import { apiFetch } from '@/lib/api'
import { getAccessToken } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { formatRelativeTime } from '@/lib/realtime-notifications'
import { useServicesRealtime, type ServiceEvent } from '@/hooks/use-services-realtime'
import { EmptyState, LoadingState } from '@/components/shared/states'
import {
  Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

// ─── API contract types (GET/POST /api/microservices) ───────────────────

interface ServiceMetrics {
  uptimeText: string
  requests: number
  errors: number
  avgLatencyMs: number
  counters: Record<string, number>
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number }
  lastRequestAt: string | null
  pid: number | null
}

interface ServiceStatus {
  id: string
  name: string
  port: number
  version: string
  description: string
  relatedModules: string[]
  capabilities: string[]
  accent: { icon: string; chip: string; dot: string; ring: string }
  icon: 'radio' | 'bell' | 'file-chart'
  status: 'healthy' | 'down'
  latencyMs: number | null
  health: Record<string, unknown> | null
  metrics: ServiceMetrics | null
}

interface ReportJob {
  id: string
  type: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  stage: string
  createdAt: string
  finishedAt: string | null
  rows: number
  error: string | null
  requestedBy: string | null
  result: { filename: string; sizeBytes: number } | null
}

interface ReportQueueData {
  queue: { queued: number; running: number; done: number; failed: number }
  types: Array<{ id: string; label: string; params: string[] }>
  jobs: ReportJob[]
}

interface MicroservicesData {
  services: ServiceStatus[]
  reportQueue: ReportQueueData | null
  generatedAt: string
  /** 'development' (dev mesh — services auto-start with the dev server) or
   *  'production' (sidecars started by the deploy script) — drives the
   *  copy shown when a service is unreachable. */
  env?: 'development' | 'production'
  architecture: { gateway: string; eventBus: string; dataOwnership: string }
}

interface ServiceLog {
  ts: string
  level: 'info' | 'warn' | 'error'
  msg: string
}

interface ReportJobParams {
  date?: string
  from?: string
  to?: string
}

// ─── Local constants & helpers ──────────────────────────────────────────

const LOG_LIMIT = 100

const SERVICE_ICONS: Record<ServiceStatus['icon'], LucideIcon> = {
  radio: Radio,
  bell: Bell,
  'file-chart': FileBarChart,
}

const LOG_LEVEL_DOT: Record<ServiceLog['level'], string> = {
  info: 'bg-sky-500',
  warn: 'bg-amber-500',
  error: 'bg-red-500',
}

const SEVERITY_DOT: Record<ServiceEvent['severity'], string> = {
  info: 'bg-sky-500',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  error: 'bg-red-500',
}

const EVENT_BADGE_LABEL: Record<string, string> = {
  'service:heartbeat': 'heartbeat',
  'service:offline': 'offline',
  'report:progress': 'progress',
  'notification:new': 'notification',
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

function latencyTextClass(ms: number | null): string {
  if (ms == null) return 'text-muted-foreground'
  if (ms < 50) return 'text-emerald-600 dark:text-emerald-400'
  if (ms < 200) return 'text-amber-600 dark:text-amber-400'
  return 'text-red-600 dark:text-red-400'
}

// ─── Small presentational subcomponents ─────────────────────────────────

function MetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/40 px-2 py-1.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate text-xs font-semibold" title={value}>{value}</p>
    </div>
  )
}

function JobStatusCell({ job }: { job: ReportJob }) {
  switch (job.status) {
    case 'queued':
      return <Badge variant="secondary" className="text-[10px]">queued</Badge>
    case 'running':
      return (
        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="border-sky-200 bg-sky-100 text-[10px] text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"
          >
            running
          </Badge>
          <Progress value={job.progress} className="h-1.5 w-14" aria-label={`Progress ${job.progress}%`} />
        </div>
      )
    case 'done':
      return (
        <Badge
          variant="outline"
          className="border-emerald-200 bg-emerald-100 text-[10px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          done
        </Badge>
      )
    case 'failed':
      return (
        <Badge
          variant="outline"
          title={job.error ?? undefined}
          className="border-red-200 bg-red-100 text-[10px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          failed
        </Badge>
      )
    case 'cancelled':
      return (
        <Badge
          variant="outline"
          className="border-amber-200 bg-amber-100 text-[10px] text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
        >
          cancelled
        </Badge>
      )
  }
}

interface ServiceCardProps {
  service: ServiceStatus
  pingPending: boolean
  restartPending: boolean
  /** deployment flavour — changes the unreachable guidance */
  env: 'development' | 'production'
  onPing: () => void
  onLogs: () => void
  onRestart: () => void
}

function ServiceCard({ service, pingPending, restartPending, env, onPing, onLogs, onRestart }: ServiceCardProps) {
  const Icon = SERVICE_ICONS[service.icon] ?? Radio
  const down = service.status === 'down'
  const isBus = service.id === 'realtime-service'
  const restartDisabled = down || isBus
  const restartTitle = isBus
    ? 'Restart disabled for the bus'
    : down
      ? 'Service is down'
      : `Restart ${service.name}`
  // health payload may still carry uptime when /metrics is sealed/unavailable
  const healthUptime =
    service.health && typeof service.health.uptimeText === 'string'
      ? service.health.uptimeText
      : null

  return (
    <Card className={cn('flex flex-col', down && 'border-red-300 dark:border-red-900')}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted ring-2', service.accent.ring)}>
              <Icon className={cn('size-5', service.accent.icon)} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <CardTitle className="text-base">{service.name}</CardTitle>
                <Badge variant="outline" className="px-1.5 text-[10px]">v{service.version}</Badge>
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs">
                {down ? (
                  <span className="size-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
                ) : (
                  <span className="relative flex size-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                    <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                  </span>
                )}
                <span
                  className={cn(
                    'font-medium',
                    down ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400',
                  )}
                >
                  {down ? 'down' : 'healthy'}
                </span>
                <span className="rounded border bg-muted/60 px-1 font-mono text-[10px] text-muted-foreground">
                  :{service.port}
                </span>
              </div>
            </div>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
              latencyTextClass(service.latencyMs),
            )}
            title="Last health probe latency"
          >
            {service.latencyMs == null ? '—' : `${service.latencyMs} ms`}
          </span>
        </div>
        <CardDescription className="mt-2 line-clamp-2 text-xs">{service.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {down && (
          <p className="rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {env === 'production'
              ? 'Service unreachable — on this host the mesh is started by the deploy script (scripts/render-start.sh). Check the deploy logs, then redeploy.'
              : 'Service unreachable — it auto-starts on the next dev-server boot, or use Restart once it is back up.'}
          </p>
        )}
        {service.metrics ? (
          <div className="grid grid-cols-3 gap-2">
            <MetricCell label="Uptime" value={service.metrics.uptimeText} />
            <MetricCell label="Requests" value={service.metrics.requests.toLocaleString()} />
            <MetricCell label="Errors" value={service.metrics.errors.toLocaleString()} />
            <MetricCell label="Avg latency" value={`${Math.round(service.metrics.avgLatencyMs)} ms`} />
            <MetricCell label="Memory (rss)" value={`${service.metrics.memory.rssMb.toFixed(1)} MB`} />
            <MetricCell label="PID" value={service.metrics.pid != null ? String(service.metrics.pid) : '—'} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {healthUptime ? `Up ${healthUptime} — detailed metrics unavailable.` : 'Metrics unavailable.'}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {service.relatedModules.map((m) => (
            <span
              key={m}
              className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', service.accent.chip)}
            >
              {m}
            </span>
          ))}
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          {service.capabilities.join(' · ')}
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onPing} disabled={pingPending}>
            {pingPending && <Loader2 className="mr-1 size-3 animate-spin" aria-hidden="true" />}
            Ping
          </Button>
          <Button variant="outline" size="sm" onClick={onLogs} disabled={down}>
            Logs
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700 dark:border-red-900 dark:hover:bg-red-950/40"
                disabled={restartDisabled || restartPending}
                title={restartTitle}
              >
                {restartPending && <Loader2 className="mr-1 size-3 animate-spin" aria-hidden="true" />}
                Restart
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Restart {service.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  The service on port {service.port} will shut down gracefully and start again.
                  In-flight work may be interrupted during the restart.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={onRestart}>
                  Restart service
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  )
}

function ServiceCardSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-xl" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
        <Skeleton className="mt-2 h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-11 rounded-md" />
          ))}
        </div>
        <div className="flex gap-1.5">
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-8 w-20" />
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Main view ──────────────────────────────────────────────────────────

export function MicroservicesView() {
  const propertyId = usePropertyStore(s => s.activeProperty?.id)
  const qc = useQueryClient()

  const [autoRefresh, setAutoRefresh] = useState(true)
  const [logsService, setLogsService] = useState<ServiceStatus | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportType, setReportType] = useState('')
  const [reportDate, setReportDate] = useState(todayIso)
  const [reportFrom, setReportFrom] = useState(todayIso)
  const [reportTo, setReportTo] = useState(todayIso)

  // Live bus events — refresh the snapshot when a report finishes/fails
  // or a service drops off the bus.
  const { events, connected, clear } = useServicesRealtime((e) => {
    if (
      e.event === 'service:offline' ||
      (e.event === 'report:progress' && (e.severity === 'success' || e.severity === 'error'))
    ) {
      qc.invalidateQueries({ queryKey: ['admin', 'microservices'] })
    }
  })

  const { data, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['admin', 'microservices'],
    queryFn: () => apiFetch<MicroservicesData>('/api/microservices'),
    retry: 1,
    refetchInterval: autoRefresh ? 15000 : false,
  })

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['admin', 'microservices'] })
  }

  // ── Actions (POST /api/microservices) ──

  const pingMutation = useMutation({
    mutationFn: (serviceId: string) =>
      apiFetch<{ service: ServiceStatus }>('/api/microservices', {
        method: 'POST',
        body: JSON.stringify({ action: 'ping', serviceId }),
      }),
    onSuccess: (res) => {
      const svc = res.service
      if (svc.status === 'healthy') toast.success(`${svc.name} is healthy (${svc.latencyMs ?? '—'} ms)`)
      else toast.warning(`${svc.name} is unreachable (${svc.latencyMs ?? '—'} ms) — nothing answered on :${svc.port}`)
      invalidate()
    },
    onError: (err: Error) => toast.error(`Ping failed — ${err.message}`),
  })

  const restartMutation = useMutation({
    mutationFn: (serviceId: string) =>
      apiFetch<{ ok: boolean; message: string; service?: ServiceStatus }>('/api/microservices', {
        method: 'POST',
        body: JSON.stringify({ action: 'restart', serviceId }),
      }),
    onSuccess: (res) => {
      toast.success(res.message)
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const logsMutation = useMutation({
    mutationFn: (serviceId: string) =>
      apiFetch<{ serviceId: string; logs: ServiceLog[] }>('/api/microservices', {
        method: 'POST',
        body: JSON.stringify({ action: 'service_logs', serviceId, limit: LOG_LIMIT }),
      }),
  })

  const openLogs = (service: ServiceStatus) => {
    setLogsService(service)
    logsMutation.reset()
    logsMutation.mutate(service.id)
  }

  const createJobMutation = useMutation({
    mutationFn: (input: { type: string; propertyId: string; params: ReportJobParams }) =>
      apiFetch<{ ok: boolean; job: ReportJob }>('/api/microservices', {
        method: 'POST',
        body: JSON.stringify({ action: 'create_report_job', ...input }),
      }),
    onSuccess: (res) => {
      toast.success(`Report job queued — ${typeLabel(res.job.type)}`)
      setReportOpen(false)
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const cancelJobMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiFetch<{ ok: boolean; job: ReportJob }>('/api/microservices', {
        method: 'POST',
        body: JSON.stringify({ action: 'cancel_report_job', jobId }),
      }),
    onSuccess: () => {
      toast.success('Report job cancelled')
      invalidate()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── CSV artifact download ──
  // apiFetch-style auth (Bearer from getAccessToken + CSRF cookie) is
  // required by the edge gate; the blob is then handed to the browser as
  // a local object-URL download (same pattern as exportToExcel — plain
  // anchors can't authenticate).
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const downloadArtifact = async (jobId: string, filename: string) => {
    setDownloadingId(jobId)
    try {
      const token = getAccessToken()
      const res = await fetch(`/api/microservices?download=${encodeURIComponent(jobId)}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) {
        toast.error(`Download failed (${res.status}) — the artifact may have expired`)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      toast.success(`Downloaded ${filename}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download failed')
    } finally {
      setDownloadingId(null)
    }
  }

  // ── Derived values ──

  const services = data?.services ?? []
  // Deployment flavour from the API (dev mesh vs production sidecars) —
  // drives the guidance shown on an unreachable service card.
  const env = data?.env ?? 'development'
  const healthyCount = services.filter(s => s.status === 'healthy').length
  const totalServices = data?.services.length ?? 3
  const totalRequests = services.reduce((sum, s) => sum + (s.metrics?.requests ?? 0), 0)
  const totalErrors = services.reduce((sum, s) => sum + (s.metrics?.errors ?? 0), 0)
  const latencySamples = services
    .map(s => s.metrics?.avgLatencyMs)
    .filter((v): v is number => typeof v === 'number')
  const avgLatency = latencySamples.length
    ? Math.round(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length)
    : null

  const reportQueue = data?.reportQueue ?? null
  const reportTypes = reportQueue?.types ?? []
  const selectedTypeId = reportTypes.some(t => t.id === reportType)
    ? reportType
    : (reportTypes[0]?.id ?? '')
  const selectedType = reportTypes.find(t => t.id === selectedTypeId)
  const needsDate = selectedType?.params.includes('date') ?? false
  const needsRange =
    (selectedType?.params.includes('from') ?? false) && (selectedType?.params.includes('to') ?? false)

  function typeLabel(id: string): string {
    return reportTypes.find(t => t.id === id)?.label ?? id
  }

  const submitReport = () => {
    if (!propertyId) {
      toast.error('No active property — select a property first')
      return
    }
    if (!selectedType) {
      toast.error('Pick a report type')
      return
    }
    const params: ReportJobParams = {}
    if (selectedType.params.includes('date')) params.date = reportDate
    if (selectedType.params.includes('from')) params.from = reportFrom
    if (selectedType.params.includes('to')) params.to = reportTo
    createJobMutation.mutate({ type: selectedType.id, propertyId, params })
  }

  const stats: Array<{ label: string; value: string | null; icon: LucideIcon; color: string; bg: string }> = [
    {
      label: 'Healthy services',
      value: isLoading ? null : `${healthyCount}/${totalServices}`,
      icon: CheckCircle2,
      color: 'text-emerald-600',
      bg: 'bg-emerald-100 dark:bg-emerald-900/30',
    },
    {
      label: 'Total requests',
      value: isLoading ? null : totalRequests.toLocaleString(),
      icon: Activity,
      color: 'text-teal-600',
      bg: 'bg-teal-100 dark:bg-teal-900/30',
    },
    {
      label: 'Total errors',
      value: isLoading ? null : totalErrors.toLocaleString(),
      icon: AlertTriangle,
      color: 'text-amber-600',
      bg: 'bg-amber-100 dark:bg-amber-900/30',
    },
    {
      label: 'Avg latency',
      value: isLoading ? null : avgLatency == null ? '—' : `${avgLatency} ms`,
      icon: Gauge,
      color: 'text-violet-600',
      bg: 'bg-violet-100 dark:bg-violet-900/30',
    },
  ]

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-100 dark:bg-teal-900/30">
            <Network className="size-5 text-teal-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Microservices</h1>
            <p className="text-sm text-muted-foreground">
              Service mesh — live health, metrics, report jobs and event stream
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="gap-1.5 text-xs"
            title={connected ? 'Realtime bus socket connected' : 'Realtime bus socket disconnected'}
          >
            {connected
              ? <Wifi className="size-3 text-emerald-500" aria-hidden="true" />
              : <WifiOff className="size-3 text-red-500" aria-hidden="true" />}
            {connected ? 'Bus connected' : 'Bus offline'}
          </Badge>
          <Badge variant="outline" className="gap-1 text-xs">
            {autoRefresh
              ? <Activity className="size-3 text-emerald-500" aria-hidden="true" />
              : <Clock className="size-3 text-muted-foreground" aria-hidden="true" />}
            {autoRefresh ? 'Live' : 'Paused'}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => setAutoRefresh(!autoRefresh)}>
            {autoRefresh ? 'Pause' : 'Resume'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isRefetching}>
            <RefreshCw className={cn('mr-1 size-3', isRefetching && 'animate-spin')} aria-hidden="true" /> Refresh
          </Button>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(s => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${s.bg}`}>
                  <s.icon className={`size-5 ${s.color}`} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  {s.value == null
                    ? <Skeleton className="mt-1 h-5 w-16" />
                    : <p className="text-sm font-semibold">{s.value}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Architecture strip */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
              <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]">Browser</span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]">App :3000 (JWT)</span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]">mini-services (X-Internal-Secret)</span>
              <span className="text-muted-foreground" aria-hidden="true">·</span>
              <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]">Event bus :3004</span>
              <span className="text-muted-foreground" aria-hidden="true">·</span>
              <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px]">
                DB owned by the app; services use API composition
              </span>
            </div>
            <p className="shrink-0 text-[11px] text-muted-foreground">
              Snapshot {data ? formatRelativeTime(data.generatedAt) : '—'}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Service cards */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {isLoading ? (
          [0, 1, 2].map(i => <ServiceCardSkeleton key={i} />)
        ) : isError ? (
          <Card className="md:col-span-2 xl:col-span-3">
            <CardContent className="p-4">
              <EmptyState
                size="sm"
                icon={AlertTriangle}
                title="Could not load service status"
                description="The microservices status endpoint did not respond. Verify the app is running and try again."
                action={
                  <Button variant="outline" size="sm" onClick={() => refetch()}>
                    <RefreshCw className="mr-1 size-3" aria-hidden="true" /> Retry
                  </Button>
                }
              />
            </CardContent>
          </Card>
        ) : (
          services.map(s => (
            <ServiceCard
              key={s.id}
              service={s}
              pingPending={pingMutation.isPending && pingMutation.variables === s.id}
              restartPending={restartMutation.isPending && restartMutation.variables === s.id}
              env={env}
              onPing={() => pingMutation.mutate(s.id)}
              onLogs={() => openLogs(s)}
              onRestart={() => restartMutation.mutate(s.id)}
            />
          ))
        )}
      </div>

      {/* Report jobs + live event stream */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Report Engine — async jobs */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileBarChart className="size-4 text-emerald-600" aria-hidden="true" />
                Report Engine — async jobs
              </CardTitle>
              <CardDescription>Queued CSV generation with live progress events on the bus</CardDescription>
            </div>
            <CardAction>
              <Button
                size="sm"
                onClick={() => setReportOpen(true)}
                disabled={isLoading || reportTypes.length === 0}
                title={reportQueue ? 'Queue a new report job' : 'Report Engine is offline'}
              >
                <Plus className="mr-1 size-3" aria-hidden="true" /> New Report
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <LoadingState variant="table" rows={4} columns={6} />
            ) : !reportQueue ? (
              <EmptyState
                size="sm"
                icon={FileBarChart}
                title="Report Engine is offline"
                description="The report service is unreachable — the job queue will appear here once it is back."
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="text-[10px]">Queued · {reportQueue.queue.queued}</Badge>
                  <Badge variant="outline" className="border-sky-200 bg-sky-50 text-[10px] text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300">
                    Running · {reportQueue.queue.running}
                  </Badge>
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
                    Done · {reportQueue.queue.done}
                  </Badge>
                  <Badge variant="outline" className="border-red-200 bg-red-50 text-[10px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                    Failed · {reportQueue.queue.failed}
                  </Badge>
                </div>
                {reportQueue.jobs.length === 0 ? (
                  <EmptyState
                    size="sm"
                    icon={ListChecks}
                    title="No report jobs yet"
                    description="Queue your first async report with the New Report button."
                  />
                ) : (
                  <ScrollArea className="max-h-96">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">Type</TableHead>
                          <TableHead className="text-xs">Status</TableHead>
                          <TableHead className="text-xs">Progress</TableHead>
                          <TableHead className="text-xs text-right">Rows</TableHead>
                          <TableHead className="text-xs">Requested by</TableHead>
                          <TableHead className="text-xs">Created</TableHead>
                          <TableHead className="text-right text-xs">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {reportQueue.jobs.map(job => (
                          <TableRow key={job.id}>
                            <TableCell className="text-xs font-medium">{typeLabel(job.type)}</TableCell>
                            <TableCell><JobStatusCell job={job} /></TableCell>
                            <TableCell className="max-w-40 truncate text-xs text-muted-foreground" title={job.stage}>
                              <span className="font-medium text-foreground">{job.progress}%</span>
                              {job.stage ? ` · ${job.stage}` : ''}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {job.rows ? job.rows.toLocaleString() : '—'}
                            </TableCell>
                            <TableCell className="max-w-28 truncate text-xs text-muted-foreground" title={job.requestedBy ?? undefined}>
                              {job.requestedBy ?? '—'}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                              {formatRelativeTime(job.createdAt)}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                {job.status === 'done' && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    title={job.result?.filename ?? 'Download CSV artifact'}
                                    onClick={() => downloadArtifact(job.id, job.result?.filename ?? `report-${job.id.slice(0, 8)}.csv`)}
                                    disabled={downloadingId === job.id}
                                  >
                                    <Download className="mr-1 size-3" aria-hidden="true" />
                                    {downloadingId === job.id ? 'Fetching…' : 'Download'}
                                  </Button>
                                )}
                                {(job.status === 'queued' || job.status === 'running') && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40"
                                    onClick={() => cancelJobMutation.mutate(job.id)}
                                    disabled={cancelJobMutation.isPending && cancelJobMutation.variables === job.id}
                                  >
                                    <X className="mr-1 size-3" aria-hidden="true" /> Cancel
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Live event stream */}
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Satellite className="size-4 text-teal-600" aria-hidden="true" />
                Live event stream
              </CardTitle>
              <CardDescription>Bus room &quot;services&quot; — heartbeats, progress, routed notifications</CardDescription>
            </div>
            <CardAction>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="gap-1.5 text-[10px]">
                  <span
                    className={cn('size-1.5 rounded-full', connected ? 'animate-pulse bg-emerald-500' : 'bg-red-500')}
                    aria-hidden="true"
                  />
                  {connected ? 'connected' : 'disconnected'}
                </Badge>
                <Button variant="outline" size="sm" onClick={clear} disabled={!events.length}>
                  <Trash2 className="mr-1 size-3" aria-hidden="true" /> Clear
                </Button>
              </div>
            </CardAction>
          </CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <EmptyState
                size="sm"
                icon={Satellite}
                title="Waiting for service events"
                description="Heartbeats arrive every 20s per service."
              />
            ) : (
              <ScrollArea className="max-h-96">
                <div className="space-y-1 pr-3">
                  {events.map(ev => (
                    <div key={ev.id} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
                      <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', SEVERITY_DOT[ev.severity])} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border bg-muted px-1 py-px font-mono text-[9px] uppercase text-muted-foreground">
                            {EVENT_BADGE_LABEL[ev.event] ?? ev.event}
                          </span>
                          <span className="truncate text-xs font-medium" title={ev.title}>{ev.title}</span>
                        </div>
                        {ev.detail && (
                          <p className="truncate text-[11px] text-muted-foreground" title={ev.detail}>{ev.detail}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(ev.at)}</span>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Service logs dialog */}
      <Dialog open={logsService !== null} onOpenChange={(open) => { if (!open) setLogsService(null) }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
              Service logs — {logsService?.name}
            </DialogTitle>
            <DialogDescription>
              Newest first · latest {LOG_LIMIT} entries from port {logsService ? `:${logsService.port}` : ''}
            </DialogDescription>
          </DialogHeader>
          {logsMutation.isPending ? (
            <LoadingState variant="inline" label="Fetching logs…" />
          ) : logsMutation.isError ? (
            <p className="text-sm text-red-600 dark:text-red-400">
              Failed to load logs — {logsMutation.error instanceof Error ? logsMutation.error.message : 'unknown error'}
            </p>
          ) : (logsMutation.data?.logs ?? []).length === 0 ? (
            <EmptyState
              size="sm"
              icon={FileText}
              title="No log entries"
              description="This service has not logged anything yet."
            />
          ) : (
            <ScrollArea className="max-h-96 rounded-md border">
              <div className="divide-y">
                {logsMutation.data?.logs.map((entry, i) => (
                  <div key={`${entry.ts}-${i}`} className="flex items-start gap-2 px-3 py-1.5 font-mono text-xs">
                    <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', LOG_LEVEL_DOT[entry.level] ?? 'bg-muted-foreground')} aria-hidden="true" />
                    <span className="shrink-0 text-muted-foreground">{new Date(entry.ts).toLocaleTimeString()}</span>
                    <span className="break-all">{entry.msg}</span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </DialogContent>
      </Dialog>

      {/* New report job dialog */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileBarChart className="size-4 text-emerald-600" aria-hidden="true" />
              New report job
            </DialogTitle>
            <DialogDescription>
              Queue an async report on the Report Engine — progress streams live on the event bus.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="report-type">Report type</Label>
              <Select value={selectedTypeId} onValueChange={setReportType}>
                <SelectTrigger id="report-type" className="w-full">
                  <SelectValue placeholder="Select a report" />
                </SelectTrigger>
                <SelectContent>
                  {reportTypes.map(t => (
                    <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {needsDate && (
              <div className="space-y-2">
                <Label htmlFor="report-date">Business date</Label>
                <Input
                  id="report-date"
                  type="date"
                  value={reportDate}
                  onChange={e => setReportDate(e.target.value)}
                />
              </div>
            )}
            {needsRange && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="report-from">From</Label>
                  <Input
                    id="report-from"
                    type="date"
                    value={reportFrom}
                    onChange={e => setReportFrom(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="report-to">To</Label>
                  <Input
                    id="report-to"
                    type="date"
                    value={reportTo}
                    onChange={e => setReportTo(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReportOpen(false)}>Cancel</Button>
            <Button onClick={submitReport} disabled={createJobMutation.isPending}>
              {createJobMutation.isPending && <Loader2 className="mr-1 size-3 animate-spin" aria-hidden="true" />}
              Queue report
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
