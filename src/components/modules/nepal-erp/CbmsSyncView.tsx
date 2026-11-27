'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { LoadingState, ErrorState } from '@/components/shared/states'
import { formatDateTime } from '@/lib/nepal-standards'
import { cn } from '@/lib/utils'
import { CheckCircle2, AlertTriangle, RefreshCw, Satellite } from 'lucide-react'

// ── Types ────────────────────────────────────────────────────

/** GET /api/nepal-compliance/cbms-status */
interface CbmsStatusResponse {
  configured: boolean
  missingFields: string[]
  enabled: boolean
  lastSyncAt: string | null
  status: 'ready' | 'not_configured'
}

/** POST /api/nepal-compliance/cbms-status — trigger manual sync of failed invoices */
interface CbmsManualSyncResponse {
  success: boolean
  message: string
  queuedCount: number
}

// ── IRD response codes (CBMS API specification) ──────────────

const IRD_RESPONSE_CODES: Array<{ code: string; meaning: string }> = [
  { code: '200', meaning: 'Success — invoice accepted by IRD' },
  { code: '100', meaning: 'API credentials do not match' },
  { code: '101', meaning: 'Invoice already exists' },
  { code: '102', meaning: 'Exception while saving invoice' },
  { code: '103', meaning: 'Unknown exception' },
  { code: '104', meaning: 'Invalid model or validation error' },
  { code: '105', meaning: 'Invoice does not exist (return case)' },
]

// ── Component ────────────────────────────────────────────────

export function CbmsSyncView() {
  const queryClient = useQueryClient()
  const [lastSyncResult, setLastSyncResult] = useState<CbmsManualSyncResponse | null>(null)

  // ── CBMS status ────────────────────────────────────────────
  const cbmsQuery = useQuery<CbmsStatusResponse>({
    queryKey: ['nepal-compliance', 'cbms-status'],
    queryFn: () => apiFetch<CbmsStatusResponse>('/api/nepal-compliance/cbms-status'),
  })

  // ── Manual sync mutation ───────────────────────────────────
  const syncMutation = useMutation({
    mutationFn: () =>
      apiFetch<CbmsManualSyncResponse>('/api/nepal-compliance/cbms-status', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(result.message)
      } else {
        toast.error(result.message)
      }
      setLastSyncResult(result)
      queryClient.invalidateQueries({ queryKey: ['nepal-compliance', 'cbms-status'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const cbms = cbmsQuery.data

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      {/* Header (module shell provides the sticky tab bar) */}
      <header>
        <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
          CBMS / IRD Sync
        </h1>
        <p className="text-xs text-muted-foreground">
          Central Billing Monitoring System — real-time invoice submission to Nepal&apos;s
          Inland Revenue Department
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Status card */}
        <Card className="gap-4 p-4 md:p-6">
          {cbmsQuery.isLoading ? (
            <LoadingState variant="inline" label="Checking CBMS status…" />
          ) : cbmsQuery.isError ? (
            <ErrorState
              message={cbmsQuery.error?.message}
              onRetry={() => cbmsQuery.refetch()}
              title="Failed to load CBMS status"
            />
          ) : (
            <>
              <div className="flex items-start gap-3">
                {cbms?.configured ? (
                  <CheckCircle2
                    className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className="mt-0.5 h-6 w-6 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                )}
                <div className="flex flex-col gap-1">
                  <h2 className="text-sm font-semibold">
                    {cbms?.configured ? 'Connected & Ready' : 'Not Configured'}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {cbms?.configured
                      ? 'CBMS credentials are configured. Invoices are submitted to IRD in real-time, as required by the Central Billing Monitoring System.'
                      : cbms && cbms.missingFields.length > 0
                        ? `The following CBMS credentials are missing: ${cbms.missingFields.join(', ')}.`
                        : 'Required CBMS credentials have not been provided yet.'}
                  </p>
                </div>
              </div>

              {!cbms?.configured && cbms && cbms.missingFields.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {cbms.missingFields.map((field) => (
                    <Badge key={field} variant="outline" className="text-xs font-normal">
                      {field}
                    </Badge>
                  ))}
                </div>
              )}

              <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                CBMS credentials are managed in Admin Panel → Integrations (settings keys
                prefixed cbms_).
              </p>

              <p className="text-xs text-muted-foreground">
                Last sync: {cbms?.lastSyncAt ? formatDateTime(cbms.lastSyncAt) : 'Never'}
              </p>
            </>
          )}
        </Card>

        {/* Manual sync card */}
        <Card className="gap-4 p-4 md:p-6">
          <div className="flex items-start gap-3">
            <Satellite
              className="mt-0.5 h-6 w-6 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1">
              <h2 className="text-sm font-semibold">Manual Sync</h2>
              <p className="text-xs text-muted-foreground">
                Re-queues failed invoices for submission to IRD. Use this after a
                connectivity outage or after updating CBMS credentials — queued invoices
                are re-submitted automatically.
              </p>
            </div>
          </div>
          <Button
            className="h-11 w-fit"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            aria-label="Sync failed invoices to IRD"
          >
            <RefreshCw
              className={cn('h-4 w-4', syncMutation.isPending && 'animate-spin')}
              aria-hidden="true"
            />
            {syncMutation.isPending ? 'Syncing…' : 'Sync Failed Invoices'}
          </Button>
          {lastSyncResult?.success && (
            <div
              className="flex items-center gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-950/30"
              role="status"
              aria-live="polite"
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <p className="text-xs">
                <span className="text-lg font-semibold tabular-nums">
                  {lastSyncResult.queuedCount}
                </span>{' '}
                <span className="text-muted-foreground">invoices queued for re-submission</span>
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* IRD response code reference */}
      <Card className="gap-4 p-4 md:p-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">IRD Response Codes</h2>
          <p className="text-xs text-muted-foreground">
            Reference of response codes returned by the IRD CBMS API when submitting
            invoices and returns.
          </p>
        </div>
        <div className="max-h-96 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableHead className="text-xs h-8 w-24">Code</TableHead>
                <TableHead className="text-xs h-8">Meaning</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {IRD_RESPONSE_CODES.map((entry) => (
                <TableRow key={entry.code} className="text-xs">
                  <TableCell className="py-1.5 font-mono font-medium">{entry.code}</TableCell>
                  <TableCell className="py-1.5">{entry.meaning}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  )
}
