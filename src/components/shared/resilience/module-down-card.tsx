'use client'

/**
 * ModuleDownCard — the graceful-degradation screen for an isolated module.
 *
 * Shown by the app-shell gate when the health poll reports a module as
 * `isolated` (circuit breaker OPEN) or `down`. It communicates THREE
 * things in plain language:
 *   1. what is unavailable (module name),
 *   2. that everything else still works (the isolation promise),
 *   3. what to do (auto-recovery timing + retry + fix points).
 *
 * Admins also get a direct jump to Admin → System Health for the full
 * diagnostics and recovery actions.
 */

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, RefreshCw, ShieldCheck, ShieldOff, Stethoscope, Wrench,
} from 'lucide-react'
import { toast } from 'sonner'

import { useNavigationStore, useAuthStore } from '@/lib/store'
import { SYSTEM_HEALTH_KEY, useSystemHealth } from '@/hooks/use-system-health'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import type { ModuleHealthSnapshot } from '@/lib/resilience/registry'

interface ModuleDownCardProps {
  moduleId: string
  /** override the module telemetry (defaults to the polled snapshot) */
  snapshotOverride?: ModuleHealthSnapshot
}

export function ModuleDownCard({ moduleId, snapshotOverride }: ModuleDownCardProps) {
  const { data } = useSystemHealth()
  const queryClient = useQueryClient()
  const setActiveModule = useNavigationStore((s) => s.setActiveModule)
  const setActiveSubModule = useNavigationStore((s) => s.setActiveSubModule)
  const isAdminUser = useAuthStore((s) => ['admin', 'gm'].includes(s.user?.role ?? ''))
  const [checking, setChecking] = useState(false)

  const mod = snapshotOverride ?? data?.modules.find((m) => m.key === moduleId)
  const name = mod?.name ?? moduleId
  const status = mod?.status ?? 'isolated'
  const retryInSec = mod?.breaker.msUntilProbe ? Math.ceil(mod.breaker.msUntilProbe / 1000) : null

  const handleRetry = async () => {
    setChecking(true)
    try {
      await queryClient.invalidateQueries({ queryKey: SYSTEM_HEALTH_KEY })
      // give the refetch a beat, then report what we know
      await new Promise((r) => setTimeout(r, 600))
      const fresh = queryClient.getQueryData<ReturnType<typeof useSystemHealth>['data']>(SYSTEM_HEALTH_KEY)
      const freshMod = fresh?.modules.find((m) => m.key === moduleId)
      if (freshMod && freshMod.status !== 'isolated' && freshMod.status !== 'down') {
        toast.success(`${name} is back online`)
      } else {
        toast.info(`${name} is still recovering`, {
          description: retryInSec
            ? `The circuit breaker re-tests the module in ~${retryInSec}s.`
            : 'The circuit breaker will re-test the module automatically.',
        })
      }
    } finally {
      setChecking(false)
    }
  }

  const openDiagnostics = () => {
    setActiveModule('admin')
    setActiveSubModule('system-health')
  }

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-xl border border-amber-200 dark:border-amber-900/60">
        <CardHeader className="text-center pb-3">
          <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
            <ShieldOff className="size-7 text-amber-600 dark:text-amber-400" aria-hidden />
          </div>
          <div className="flex items-center justify-center gap-2">
            <h2 className="text-lg font-bold">{name} is temporarily unavailable</h2>
            <Badge variant={status === 'down' ? 'destructive' : 'secondary'} className="shrink-0">
              {status === 'down' ? 'DOWN' : 'ISOLATED'}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1.5 max-w-md mx-auto">
            {mod?.degradedMessage
              || `${name} hit repeated errors and was automatically isolated to protect the rest of the system. Other modules keep working.`}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* the isolation promise — front and center */}
          <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30 p-3">
            <ShieldCheck className="size-5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <p className="text-sm text-emerald-800 dark:text-emerald-300">
              All other modules — Front Desk, POS, Housekeeping, Accounting and the rest — are unaffected
              and fully operational. You can keep working in them from the sidebar.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <Button onClick={handleRetry} disabled={checking} className="flex-1">
              <RefreshCw className={`size-4 mr-2 ${checking ? 'animate-spin' : ''}`} aria-hidden />
              {checking ? 'Checking…' : 'Check again'}
            </Button>
            {isAdminUser && (
              <Button onClick={openDiagnostics} variant="outline" className="flex-1">
                <Stethoscope className="size-4 mr-2" aria-hidden />
                Open System Health
              </Button>
            )}
          </div>

          <p className="text-xs text-center text-muted-foreground">
            {retryInSec && retryInSec > 0
              ? `Automatic recovery test in ~${retryInSec}s — no action needed.`
              : 'Automatic recovery test runs within ~30s — no action needed.'}
          </p>

          {(mod?.fixPoints?.length ?? 0) > 0 && (
            <>
              <Separator />
              <div>
                <div className="flex items-center gap-2 mb-2.5">
                  <Wrench className="size-4 text-muted-foreground" aria-hidden />
                  <h3 className="text-sm font-semibold">How to fix (for administrators)</h3>
                </div>
                <ol className="space-y-1.5 text-sm text-muted-foreground list-decimal list-inside">
                  {mod!.fixPoints.slice(0, 4).map((fix: string, i: number) => (
                    <li key={i}>{fix}</li>
                  ))}
                </ol>
              </div>
            </>
          )}

          {mod?.runtime.lastError && (
            <>
              <Separator />
              <details className="group">
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground flex items-center gap-1.5 select-none">
                  <AlertTriangle className="size-3.5" aria-hidden />
                  Technical detail (last error)
                </summary>
                <pre className="mt-2 rounded-md bg-muted/60 p-2.5 text-xs overflow-auto max-h-28 whitespace-pre-wrap break-words text-destructive">
                  {`${mod.runtime.lastError.code ? `[${mod.runtime.lastError.code}] ` : ''}${mod.runtime.lastError.message}`}
                </pre>
              </details>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
