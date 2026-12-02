'use client'

/**
 * SystemHealthView — Admin → System Health.
 *
 * The diagnostics cockpit of the microservice fault-isolation layer:
 *   · Overall health banner + platform checks (database, server, services)
 *   · Live module grid — every module's status, traffic, error rate and
 *     circuit-breaker state, straight from the runtime registry
 *   · Admin recovery actions: Probe (deep check), Restart (breaker reset),
 *     Isolate (manual trip) — one module at a time, others untouched
 *   · Incident stream with acknowledge / resolve lifecycle
 *   · Database schema card — audit vs the Prisma schema + one-click
 *     idempotent repair (admin only; the 42P01/42P07 drift fix)
 *   · "Run Full Diagnostics" — the deep, uncached report with per-module
 *     DB probes and frontend crash stats
 *
 * Data: the shared useSystemHealth() 30s poll (same cache the module
 * gates use — no duplicate traffic) + a dedicated incidents query.
 */

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Activity, AlertTriangle, Bell, BedDouble, Calculator, CalendarDays, CheckCircle2,
  ClipboardList, Clock, Database, Globe, KeyRound, LayoutDashboard, Package,
  RefreshCw, Server, Shield, ShieldOff, Stethoscope, TrendingUp, UserCheck,
  UserCog, Users, Utensils, Wrench, Zap,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { useAuthStore } from '@/lib/store'
import { SYSTEM_HEALTH_KEY, useSystemHealth } from '@/hooks/use-system-health'
import type { QuickHealthReport, DiagnosticsReport, ServiceProbe } from '@/lib/resilience/health'
import type { ModuleHealthSnapshot, ModuleStatus } from '@/lib/resilience/registry'
import type { IncidentRecord } from '@/lib/resilience/incidents'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ErrorState, LoadingState } from '@/components/shared/states'

// ─── Icon map (module catalog stores icon names as strings) ────────────
const MODULE_ICONS = {
  dashboard: LayoutDashboard, calendar: CalendarDays, bed: BedDouble, clock: Clock,
  utensils: Utensils, clipboard: ClipboardList, users: Users, 'user-cog': UserCog,
  'user-check': UserCheck, calculator: Calculator, package: Package, wrench: Wrench,
  trending: TrendingUp, globe: Globe, shield: Shield, database: Database,
  server: Server, key: KeyRound, bell: Bell,
} as const

// ─── Status presentation ────────────────────────────────────────────────
const STATUS_META: Record<ModuleStatus, { label: string; badge: string; dot: string }> = {
  healthy: { label: 'Healthy', badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900', dot: 'bg-emerald-500' },
  degraded: { label: 'Degraded', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-900', dot: 'bg-amber-500' },
  isolated: { label: 'Isolated', badge: 'bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300 border-orange-200 dark:border-orange-900', dot: 'bg-orange-500' },
  down: { label: 'Down', badge: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300 border-red-200 dark:border-red-900', dot: 'bg-red-500' },
  idle: { label: 'Idle', badge: 'bg-slate-100 text-slate-600 dark:bg-slate-900/60 dark:text-slate-400 border-slate-200 dark:border-slate-800', dot: 'bg-slate-400' },
}

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300 border-red-200 dark:border-red-900',
  high: 'bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300 border-orange-200 dark:border-orange-900',
  medium: 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-900',
  low: 'bg-slate-100 text-slate-600 dark:bg-slate-900/60 dark:text-slate-400 border-slate-200 dark:border-slate-800',
}

function timeAgo(iso: string | number | null): string {
  if (iso === null) return '—'
  const then = typeof iso === 'number' ? iso : new Date(iso).getTime()
  if (!Number.isFinite(then)) return '—'
  const s = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

// ─── Platform strip (database / server / services) ─────────────────────
function PlatformStrip({ report, diagnostics }: { report: QuickHealthReport; diagnostics: DiagnosticsReport | null }) {
  const { database, server, services } = report
  const downServices = services.filter((s) => s.status === 'down')
  const servicesHealthy = services.length > 0 && downServices.length === 0

  const cards = [
    {
      key: 'db', icon: Database, label: 'Database',
      ok: database.status === 'healthy',
      value: database.status === 'healthy' ? `${database.provider} · ${database.latencyMs ?? '?'}ms` : database.provider,
      detail: database.status === 'healthy' ? database.detail : database.detail,
      fixPoints: database.fixPoints,
    },
    {
      key: 'server', icon: Server, label: 'Server Runtime',
      ok: server.status === 'healthy',
      value: `Node ${server.nodeVersion} · up ${Math.floor(server.uptimeSec / 3600)}h ${Math.floor((server.uptimeSec % 3600) / 60)}m`,
      detail: `heap ${server.memory.heapUsedMb}/${server.memory.heapTotalMb} MB · rss ${server.memory.rssMb} MB`,
      fixPoints: server.fixPoints,
    },
    {
      key: 'services', icon: Zap, label: 'Mini-Services',
      ok: servicesHealthy,
      value: services.length === 0 ? 'none registered' : `${services.length - downServices.length}/${services.length} healthy`,
      detail: downServices.length > 0
        ? `down: ${downServices.map((s) => s.name).join(', ')}`
        : 'notification · realtime · report services answering health probes',
      fixPoints: downServices.flatMap((s) => s.fixPoints).slice(0, 3),
    },
    ...(diagnostics ? [{
      key: 'frontend', icon: Activity, label: 'Frontend (24h)',
      ok: diagnostics.frontend.status === 'healthy',
      value: diagnostics.frontend.crashes24h === null ? 'no data' : `${diagnostics.frontend.crashes24h} module crashes`,
      detail: diagnostics.frontend.lastCrash
        ? `last: ${diagnostics.frontend.lastCrash.title} (${timeAgo(diagnostics.frontend.lastCrash.at)})`
        : 'no browser crashes recorded',
      fixPoints: diagnostics.frontend.fixPoints,
    }] : []),
  ]

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((c) => (
        <Card key={c.key} className={cn('gap-2 py-4', !c.ok && 'border-amber-300 dark:border-amber-900')}>
          <CardHeader className="px-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <c.icon className={cn('size-4 shrink-0', c.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')} aria-hidden />
                <CardTitle className="text-sm font-semibold truncate">{c.label}</CardTitle>
              </div>
              <Badge variant="outline" className={cn('shrink-0 text-[11px]', c.ok
                ? STATUS_META.healthy.badge
                : STATUS_META.degraded.badge)}>
                {c.ok ? 'OK' : 'ISSUE'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="px-4 space-y-1">
            <p className="text-xs font-medium truncate">{c.value}</p>
            <p className="text-xs text-muted-foreground truncate" title={c.detail}>{c.detail}</p>
            {!c.ok && c.fixPoints.length > 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 pt-1">
                Fix: {c.fixPoints[0]}
              </p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ─── One module card in the live grid ───────────────────────────────────
function ModuleCard({
  mod, isAdmin, onAction, busyAction,
}: {
  mod: ModuleHealthSnapshot
  isAdmin: boolean
  onAction: (key: string, action: 'probe' | 'restart' | 'isolate') => void
  busyAction: string | null
}) {
  const [expanded, setExpanded] = useState(false)
  const Icon = MODULE_ICONS[mod.icon as keyof typeof MODULE_ICONS] ?? Activity
  const meta = STATUS_META[mod.status]
  const busy = busyAction !== null
  const bad = mod.status === 'isolated' || mod.status === 'down' || mod.status === 'degraded'
  const breakerLabel = mod.breaker.state === 'closed' ? 'breaker closed'
    : mod.breaker.state === 'open'
      ? `breaker OPEN${mod.breaker.msUntilProbe > 0 ? ` · probe in ${Math.ceil(mod.breaker.msUntilProbe / 1000)}s` : ''}`
      : 'breaker half-open (probing)'

  return (
    <Card className={cn('gap-2 py-4', mod.status === 'isolated' && 'border-orange-300 dark:border-orange-900', mod.status === 'down' && 'border-red-300 dark:border-red-900')}>
      <CardHeader className="px-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70', mod.accent.icon)}>
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-sm font-semibold leading-tight truncate">{mod.name}</CardTitle>
              <p className="text-[11px] text-muted-foreground truncate">{mod.description}</p>
            </div>
          </div>
          <Badge variant="outline" className={cn('shrink-0 text-[11px] gap-1.5', meta.badge)}>
            <span className={cn('size-1.5 rounded-full', meta.dot)} aria-hidden />
            {meta.label}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-4 space-y-2.5">
        {/* traffic line */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span>{mod.runtime.requests} req</span>
          {mod.errorRate >= 0 && (
            <span className={mod.errorRate > 0 ? 'text-amber-600 dark:text-amber-400' : ''}>
              {mod.errorRate}% err
            </span>
          )}
          <span>{mod.runtime.avgLatencyMs}ms avg</span>
          {mod.runtime.shortCircuited > 0 && (
            <span className="text-orange-600 dark:text-orange-400">{mod.runtime.shortCircuited} blocked</span>
          )}
          <span className="ml-auto">{timeAgo(mod.runtime.lastRequestAt)}</span>
        </div>

        {/* breaker state */}
        <p className={cn('text-[11px] flex items-center gap-1.5', mod.breaker.state !== 'closed' ? 'text-orange-600 dark:text-orange-400' : 'text-muted-foreground')}>
          <ShieldOff className="size-3 shrink-0" aria-hidden />
          {mod.breakerProtected ? breakerLabel : 'not gated (recovery path)'}
        </p>

        {/* last error + expandable detail */}
        {bad && mod.runtime.lastError && (
          <p className="text-[11px] text-red-600 dark:text-red-400 truncate" title={mod.runtime.lastError.message}>
            {mod.runtime.lastError.code ? `[${mod.runtime.lastError.code}] ` : ''}{mod.runtime.lastError.message}
          </p>
        )}

        <div className="flex items-center gap-2 pt-0.5">
          <Button
            variant="ghost" size="sm" className="h-7 px-2 text-[11px]"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            {expanded ? 'Hide detail' : 'Detail'}
          </Button>
          {isAdmin && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11px] ml-auto" disabled={busy}>
                  <Wrench className="size-3 mr-1" aria-hidden />
                  Actions
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onAction(mod.key, 'probe')}>
                  <Stethoscope className="size-3.5 mr-2" aria-hidden /> Run probe
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onAction(mod.key, 'restart')}>
                  <RefreshCw className="size-3.5 mr-2" aria-hidden /> Restart module
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onAction(mod.key, 'isolate')}
                  disabled={!mod.breakerProtected}
                  className="text-orange-600 dark:text-orange-400 focus:text-orange-700"
                >
                  <ShieldOff className="size-3.5 mr-2" aria-hidden /> Isolate (trip breaker)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {expanded && (
          <div className="rounded-lg border bg-muted/40 p-2.5 space-y-2">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Total errors</dt><dd>{mod.runtime.errors}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Consecutive 5xx</dt><dd>{mod.runtime.consecutive5xx}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Breaker trips</dt><dd>{mod.breaker.totalTrips}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Last success</dt><dd>{timeAgo(mod.runtime.lastSuccessAt)}</dd></div>
            </dl>
            {mod.runtime.lastProbe && (
              <p className={cn('text-[11px]', mod.runtime.lastProbe.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>
                Probe {mod.runtime.lastProbe.ok ? 'OK' : 'FAILED'} · {mod.runtime.lastProbe.detail} · {mod.runtime.lastProbe.latencyMs}ms ({timeAgo(mod.runtime.lastProbe.at)})
              </p>
            )}
            {mod.runtime.lastError && (
              <p className="text-[11px] text-muted-foreground break-words">
                Last error: <span className="text-red-600 dark:text-red-400">{mod.runtime.lastError.message}</span>
                {mod.runtime.lastError.route ? ` · route ${mod.runtime.lastError.route}` : ''}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Incident row ───────────────────────────────────────────────────────
function IncidentRow({
  incident, isAdmin, onStatus,
}: {
  incident: IncidentRecord
  isAdmin: boolean
  onStatus: (id: string, status: 'acknowledged' | 'resolved' | 'open') => void
}) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className={cn('rounded-lg border p-3', incident.status === 'resolved'
      ? 'border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20'
      : incident.status === 'open'
        ? 'border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20'
        : 'border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className={cn('text-[10px] px-1.5', SEVERITY_BADGE[incident.severity])}>
              {incident.severity}
            </Badge>
            <p className="text-xs font-semibold truncate">{incident.title}</p>
            {incident.occurrences > 1 && (
              <Badge variant="secondary" className="text-[10px] px-1.5 h-4">×{incident.occurrences}</Badge>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {incident.moduleName} · {incident.component} · {incident.errorCode ?? 'ERR'} · {timeAgo(incident.occurredAt)}
            {incident.volatileOnly && ' · memory-only (DB was down)'}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isAdmin && incident.status === 'open' && (
            <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => onStatus(incident.id, 'acknowledged')}>
              Acknowledge
            </Button>
          )}
          {isAdmin && incident.status !== 'resolved' && (
            <Button size="sm" className="h-6 px-2 text-[10px]" onClick={() => onStatus(incident.id, 'resolved')}>
              Resolve
            </Button>
          )}
          {incident.status === 'resolved' && (
            <Badge variant="outline" className="text-[10px] px-1.5 gap-1">
              <CheckCircle2 className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden />
              resolved {timeAgo(incident.resolvedAt)}
            </Badge>
          )}
        </div>
      </div>
      <p className="text-[11px] mt-1.5 text-muted-foreground line-clamp-2">{incident.message}</p>
      {incident.suggestions.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-1 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors"
            aria-expanded={expanded}
          >
            {expanded ? '− hide fix checklist' : `+ ${incident.suggestions.length} fix suggestions`}
          </button>
          {expanded && (
            <ol className="mt-1.5 space-y-1 text-[11px] text-muted-foreground list-decimal list-inside">
              {incident.suggestions.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          )}
        </>
      )}
    </div>
  )
}

// ─── Database schema audit + repair (db-fix) ────────────────────────────
interface SchemaAuditResponse {
  provider: 'postgresql' | 'sqlite'
  expectedTables: number
  existingTables: number
  missingTables: string[]
  missingColumns: Array<{ table: string; columns: string[] }>
  migrationState: { applied: number; failed: number } | null
  ok: boolean
  summary: string
}

interface SchemaRepairResponse {
  status: string
  repaired: boolean
  /** L3 (Five-Layer Defense): the db-guard denied writes on a
   *  production-classified instance — nothing was attempted; the SQL was
   *  staged for the operator path instead. */
  deferred?: boolean
  preparedSqlPath?: string | null
  message?: string
  before: { missingTables: number; missingColumns: number }
  heal: { tablesCreated: number; columnsAdded: number; alreadyPresent: number; errors: number }
  migrationRowsCleared: number
  after: SchemaAuditResponse
}

/**
 * Admin-only card: audits the live database against the Prisma schema
 * (missing tables / columns, _prisma_migrations health) and offers a
 * one-click idempotent repair. This is the UI for the 42P01/42P07
 * production drift class: the repair creates only what is missing —
 * existing tables and data are never touched.
 */
function SchemaCard({ visible }: { visible: boolean }) {
  const queryClient = useQueryClient()

  const auditQuery = useQuery({
    queryKey: ['system', 'schema-audit'],
    queryFn: () => apiFetch<SchemaAuditResponse>('/api/admin/db-fix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    }),
    enabled: visible,
    staleTime: 60_000,
    retry: 1,
    meta: { silent: true },
  })

  const repair = useMutation({
    mutationFn: () => apiFetch<SchemaRepairResponse>('/api/admin/db-fix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'repair' }),
    }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['system', 'schema-audit'] })
      queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })
      if (data.deferred) {
        // Production-classified: the guard denied every write; the operator
        // path (prepared SQL / ALLOW_PROD_WRITES=1 window) owns the fix.
        toast.info('Schema repair deferred — production database', {
          description: data.message ??
            'Writes are blocked by the db-guard (Five-Layer Defense L1/L4). Apply the prepared SQL during a human-approved deployment window.',
        })
      } else if (data.after.ok) {
        toast.success(data.repaired ? 'Schema repaired' : 'Schema is in sync', {
          description: data.repaired
            ? `Created ${data.heal.tablesCreated} table(s), added ${data.heal.columnsAdded} column(s). ${data.after.summary}`
            : data.after.summary,
        })
      } else {
        toast.warning('Repair finished with issues', {
          description: `${data.after.summary}. ${data.heal.errors} statement(s) could not be applied — check the server log.`,
        })
      }
    },
    onError: (e) => toast.error('Schema repair failed', {
      description: e instanceof Error ? e.message : 'Please try again.',
    }),
  })

  if (!visible) return null

  const audit = auditQuery.data
  const missingColCount = audit?.missingColumns.reduce((n, t) => n + t.columns.length, 0) ?? 0
  const migrationFailed = audit?.migrationState?.failed ?? 0

  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Database className="size-4 text-muted-foreground" aria-hidden />
          Database schema
          {audit && (
            <>
              <Badge variant="secondary" className="text-[10px]">{audit.provider === 'postgresql' ? 'PostgreSQL' : 'SQLite'}</Badge>
              <Badge variant="outline" className={cn('gap-1 text-[10px]', audit.ok && migrationFailed === 0 ? STATUS_META.healthy.badge : STATUS_META.degraded.badge)}>
                <span className={cn('size-1.5 rounded-full', audit.ok && migrationFailed === 0 ? STATUS_META.healthy.dot : STATUS_META.degraded.dot)} aria-hidden />
                {audit.ok && migrationFailed === 0 ? 'In sync' : 'Needs attention'}
              </Badge>
            </>
          )}
          <span className="ml-auto flex items-center gap-1.5">
            <Button
              size="sm" variant="ghost"
              onClick={() => auditQuery.refetch()}
              disabled={auditQuery.isFetching}
              aria-label="Re-check schema"
            >
              <RefreshCw className={`size-3.5 ${auditQuery.isFetching ? 'animate-pulse' : ''}`} aria-hidden />
            </Button>
            <Button
              size="sm" variant="outline"
              onClick={() => repair.mutate()}
              disabled={repair.isPending || !audit}
            >
              <Wrench className={`size-3.5 mr-1.5 ${repair.isPending ? 'animate-pulse' : ''}`} aria-hidden />
              {repair.isPending ? 'Repairing…' : 'Repair schema'}
            </Button>
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        {auditQuery.isError ? (
          <p className="text-xs text-muted-foreground">
            Schema audit unavailable right now — the health endpoint still works and all modules keep running.
          </p>
        ) : !audit ? (
          <p className="text-xs text-muted-foreground">{auditQuery.isLoading ? 'Auditing schema…' : 'Audit unavailable.'}</p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              {audit.existingTables}/{audit.expectedTables} expected tables present
              {audit.migrationState && (
                <> · migrations: {audit.migrationState.applied} applied{migrationFailed > 0 ? `, ${migrationFailed} failed` : ''}</>
              )}
            </p>

            {audit.ok && migrationFailed === 0 ? (
              <p className="text-xs flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                Every table and column the application expects exists — queries like the incident log persist normally.
              </p>
            ) : (
              <div className="space-y-1.5">
                {audit.missingTables.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                      Missing tables ({audit.missingTables.length})
                    </p>
                    <div className="mt-1 max-h-24 overflow-y-auto rounded-md border bg-muted/40 px-2.5 py-1.5">
                      {audit.missingTables.map((t) => (
                        <p key={t} className="text-[11px] font-mono">{t}</p>
                      ))}
                    </div>
                  </div>
                )}
                {missingColCount > 0 && (
                  <div>
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                      Missing columns ({missingColCount})
                    </p>
                    <div className="mt-1 max-h-24 overflow-y-auto rounded-md border bg-muted/40 px-2.5 py-1.5 space-y-0.5">
                      {audit.missingColumns.map((t) => (
                        <p key={t.table} className="text-[11px] font-mono truncate">
                          {t.table}: {t.columns.join(', ')}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
                {migrationFailed > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    {migrationFailed} failed migration record(s) will be cleared by the repair.
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Repair applies only what is missing (idempotent IF NOT EXISTS statements) — existing tables and data are never touched.
                </p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── The view ───────────────────────────────────────────────────────────
export function SystemHealthView() {
  const queryClient = useQueryClient()
  const role = useAuthStore((s) => s.user?.role ?? 'staff')
  const isAdmin = role === 'admin' || role === 'gm'
  const canDiagnose = isAdmin || role === 'manager'

  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null)
  const [busyModule, setBusyModule] = useState<string | null>(null)
  const [incidentFilter, setIncidentFilter] = useState<'open' | 'all' | 'resolved'>('open')

  const { data: report, isLoading, isError, dataUpdatedAt } = useSystemHealth()

  // incident stream (own 30s poll)
  const incidentsQuery = useQuery({
    queryKey: ['system', 'incidents', 'admin'],
    queryFn: () => apiFetch<{ incidents: IncidentRecord[] }>('/api/system/incidents?status=all&limit=50'),
    refetchInterval: 30_000,
    staleTime: 15_000,
    retry: 1,
    meta: { silent: true },
  })

  // POST /api/system/health — deep diagnostics
  const diagnose = useMutation({
    mutationFn: () => apiFetch<DiagnosticsReport>('/api/system/health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
    onSuccess: (data) => {
      setDiagnostics(data)
      queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })
      toast.success('Full diagnostics complete', {
        description: `Overall: ${data.overall}. ${data.moduleProbes.filter((p) => !p.ok).length} module probe(s) failed.`,
      })
    },
    onError: (e) => toast.error('Diagnostics failed', {
      description: e instanceof Error ? e.message : 'Please try again.',
    }),
  })

  // POST /api/system/modules/[key] — probe / restart / isolate
  const moduleAction = useMutation({
    mutationFn: ({ key, action }: { key: string; action: 'probe' | 'restart' | 'isolate' }) =>
      apiFetch<{ ok: boolean; message: string }>(`/api/system/modules/${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }),
    onMutate: ({ key }) => setBusyModule(key),
    onSettled: () => setBusyModule(null),
    onSuccess: (data, { action }) => {
      queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })
      incidentsQuery.refetch()
      if (action === 'isolate') toast.warning(data.message)
      else if (data.ok) toast.success(data.message)
      else toast.error(data.message)
    },
    onError: (e) => toast.error('Action failed', {
      description: e instanceof Error ? e.message : 'Please try again.',
    }),
  })

  // PATCH /api/system/incidents/[id]
  const incidentStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'acknowledged' | 'resolved' | 'open' }) =>
      apiFetch<{ ok: boolean }>(`/api/system/incidents/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      incidentsQuery.refetch()
      toast.success('Incident updated')
    },
    onError: (e) => toast.error('Update failed', {
      description: e instanceof Error ? e.message : 'Please try again.',
    }),
  })

  if (isLoading) {
    return <LoadingState variant="page" label="Collecting system health…" />
  }

  if (isError || !report) {
    return (
      <div className="p-6">
        <ErrorState
          title="System health unavailable"
          message="The health endpoint did not answer. This is the monitoring layer only — all modules keep working."
          onRetry={() => queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })}
          className="w-full max-w-md mx-auto"
        />
      </div>
    )
  }

  const appModules = report.modules.filter((m) => m.kind === 'app')
  const platformModules = report.modules.filter((m) => m.kind === 'platform')
  const overallBadge = report.overall === 'healthy' ? STATUS_META.healthy
    : report.overall === 'degraded' ? STATUS_META.degraded
      : STATUS_META.down

  const incidents = (incidentsQuery.data?.incidents ?? []).filter((i) =>
    incidentFilter === 'all' ? true : incidentFilter === 'open' ? i.status !== 'resolved' : i.status === 'resolved',
  )

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* ── header ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <Activity className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            System Health
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Microservice fault-isolation status · updated {timeAgo(dataUpdatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={cn('gap-1.5', overallBadge.badge)}>
            <span className={cn('size-2 rounded-full', overallBadge.dot)} aria-hidden />
            Overall: {report.overall}
          </Badge>
          {report.openIncidents !== null && (
            <Badge variant="outline" className={cn('gap-1.5', report.openIncidents > 0 ? STATUS_META.degraded.badge : STATUS_META.healthy.badge)}>
              <AlertTriangle className="size-3" aria-hidden />
              {report.openIncidents} open incident{report.openIncidents === 1 ? '' : 's'}
            </Badge>
          )}
          {canDiagnose && (
            <Button size="sm" onClick={() => diagnose.mutate()} disabled={diagnose.isPending}>
              <Stethoscope className={`size-4 mr-1.5 ${diagnose.isPending ? 'animate-pulse' : ''}`} aria-hidden />
              {diagnose.isPending ? 'Running…' : 'Run Full Diagnostics'}
            </Button>
          )}
        </div>
      </div>

      {/* ── isolation promise strip ── */}
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30 px-4 py-3 flex items-start gap-3">
        <Shield className="size-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <p className="text-xs text-emerald-800 dark:text-emerald-300">
          Every module runs behind its own circuit breaker. When one crashes or returns repeated errors it is
          automatically <strong>isolated</strong> — users see a friendly module-down screen while all other modules
          keep working. Breakers auto-recover after ~30s; this page adds manual probe / restart / isolate controls.
        </p>
      </div>

      {/* ── platform checks ── */}
      <PlatformStrip report={report} diagnostics={diagnostics} />

      {/* ── database schema audit + repair (admin only) ── */}
      <SchemaCard visible={role === 'admin'} />

      {/* ── diagnostics deep results (after Run Full Diagnostics) ── */}
      {diagnostics && (
        <Card className="gap-2 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Stethoscope className="size-4 text-muted-foreground" aria-hidden />
              Full diagnostics — module data probes
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4">
            <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {diagnostics.moduleProbes.map((p) => (
                <div key={p.key} className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5">
                  <span className="text-xs truncate">{p.name}</span>
                  <span className={cn('text-[11px] font-medium shrink-0', p.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>
                    {p.ok ? `OK ${p.latencyMs}ms` : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
            {diagnostics.moduleProbes.some((p) => !p.ok) && (
              <>
                <Separator className="my-3" />
                <div className="space-y-2">
                  {diagnostics.moduleProbes.filter((p) => !p.ok).map((p) => (
                    <div key={p.key}>
                      <p className="text-xs font-medium text-red-600 dark:text-red-400">{p.name}: {p.detail}</p>
                      {p.fixPoints.length > 0 && (
                        <ol className="mt-0.5 space-y-0.5 text-[11px] text-muted-foreground list-decimal list-inside">
                          {p.fixPoints.slice(0, 3).map((f, i) => <li key={i}>{f}</li>)}
                        </ol>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── application modules grid ── */}
      <section aria-label="Application modules">
        <h2 className="text-sm font-semibold mb-3 flex items-center gap-2">
          Application modules
          <Badge variant="secondary" className="text-[10px]">{appModules.length}</Badge>
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {appModules.map((m) => (
            <ModuleCard
              key={m.key}
              mod={m}
              isAdmin={isAdmin}
              onAction={(key, action) => moduleAction.mutate({ key, action })}
              busyAction={busyModule === m.key ? 'busy' : null}
            />
          ))}
        </div>
      </section>

      {/* ── platform modules ── */}
      <section aria-label="Platform modules">
        <h2 className="text-sm font-semibold mb-3 flex items-center gap-2">
          Platform modules
          <Badge variant="secondary" className="text-[10px]">{platformModules.length}</Badge>
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {platformModules.map((m) => (
            <ModuleCard
              key={m.key}
              mod={m}
              isAdmin={isAdmin}
              onAction={(key, action) => moduleAction.mutate({ key, action })}
              busyAction={busyModule === m.key ? 'busy' : null}
            />
          ))}
        </div>
      </section>

      {/* ── incidents ── */}
      <section aria-label="Incidents">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            Incidents
            <Badge variant="secondary" className="text-[10px]">{incidentsQuery.data?.incidents.length ?? 0}</Badge>
          </h2>
          <div className="flex items-center gap-1 rounded-lg border p-0.5" role="tablist" aria-label="Incident filter">
            {(['open', 'all', 'resolved'] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={incidentFilter === f}
                onClick={() => setIncidentFilter(f)}
                className={cn('rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors',
                  incidentFilter === f ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        {incidents.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6">
            <p className="text-sm text-muted-foreground text-center">
              {incidentsFilterEmpty(incidentFilter)}
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {incidents.map((i) => (
              <IncidentRow
                key={i.id}
                incident={i}
                isAdmin={isAdmin}
                onStatus={(id, status) => incidentStatus.mutate({ id, status })}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function incidentsFilterEmpty(filter: 'open' | 'all' | 'resolved'): string {
  if (filter === 'open') return 'No open incidents — the system is clean.'
  if (filter === 'resolved') return 'No resolved incidents yet.'
  return 'No incidents recorded.'
}
