'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingState, ErrorState } from '@/components/shared/states'
import { useNavigationStore } from '@/lib/store'
import {
  formatNPR,
  formatDateTime,
  getNepalFiscalYearShort,
} from '@/lib/nepal-standards'
import {
  Satellite,
  CalendarRange,
  Scale,
  ShieldCheck,
  PlugZap,
  BookOpenCheck,
  ScrollText,
} from 'lucide-react'

// ── Types ────────────────────────────────────────────────────

/** GET /api/nepal-compliance/cbms-status */
interface CbmsStatusResponse {
  configured: boolean
  missingFields: string[]
  enabled: boolean
  lastSyncAt: string | null
  status: 'ready' | 'not_configured'
}

/** Monthly VAT return breakdown (BS months, Shrawan → Ashadh) */
interface VatReturnMonth {
  bsMonth: number
  monthLabel: string
  salesVAT: number
  purchaseVAT: number
  netPayable: number
  salesInvoiceCount: number
  purchaseInvoiceCount: number
}

/** Annual VAT return totals for a fiscal year */
interface VatReturnTotals {
  salesVAT: number
  purchaseVAT: number
  salesReturnVAT: number
  purchaseReturnVAT: number
  payable: number
  refundable: boolean
  net: number
}

interface VatReturnReport {
  fiscalYear: string
  months: VatReturnMonth[]
  totals: VatReturnTotals
}

/** GET /api/nepal-compliance/vat-register?type=return&fiscalYear=… */
interface VatReturnResponse {
  type: 'return'
  fiscalYear: string
  report: VatReturnReport
}

// ── Component ────────────────────────────────────────────────

export function ComplianceOverviewView() {
  const navigateTo = useNavigationStore((s) => s.navigateTo)

  // Current fiscal year — computed once for the view's lifetime
  const currentFY = useMemo(() => getNepalFiscalYearShort(new Date()), [])
  // BS start year minus 57 ≈ AD start year (FY begins Jul 16 AD)
  const fyStartAD = useMemo(() => parseInt(currentFY, 10) - 57, [currentFY])

  // ── CBMS status ────────────────────────────────────────────
  const cbmsQuery = useQuery<CbmsStatusResponse>({
    queryKey: ['nepal-compliance', 'cbms-status'],
    queryFn: () => apiFetch<CbmsStatusResponse>('/api/nepal-compliance/cbms-status'),
  })

  // ── VAT position for the current fiscal year ───────────────
  const vatReturnQuery = useQuery<VatReturnResponse>({
    queryKey: ['nepal-compliance', 'vat-return', currentFY],
    queryFn: () =>
      apiFetch<VatReturnResponse>(
        `/api/nepal-compliance/vat-register?type=return&fiscalYear=${encodeURIComponent(currentFY)}`,
      ),
  })

  const cbms = cbmsQuery.data
  const vatTotals = vatReturnQuery.data?.report.totals

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      {/* Header (module shell provides the sticky tab bar) */}
      <header>
        <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
          Compliance Overview
        </h1>
        <p className="text-xs text-muted-foreground">
          Nepal tax &amp; filing status — Inland Revenue Department (IRD) compliance at a glance
        </p>
      </header>

      {/* Stat cards — each card handles its own loading / error state */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1 — CBMS status */}
        <Card className="gap-3 p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">CBMS Status</p>
            <Satellite className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </div>
          {cbmsQuery.isLoading ? (
            <LoadingState variant="inline" label="Checking CBMS status…" />
          ) : cbmsQuery.isError ? (
            <ErrorState
              variant="inline"
              message={cbmsQuery.error?.message}
              onRetry={() => cbmsQuery.refetch()}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {cbms?.configured ? (
                <Badge
                  variant="outline"
                  className="w-fit bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800"
                >
                  Ready
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="w-fit bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800"
                >
                  Not configured
                </Badge>
              )}
              {!cbms?.configured && cbms && cbms.missingFields.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {cbms.missingFields.map((field) => (
                    <Badge key={field} variant="outline" className="text-xs font-normal">
                      {field}
                    </Badge>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">IRD real-time invoice sync</p>
              {cbms?.lastSyncAt && (
                <p className="text-xs text-muted-foreground">
                  Last sync: {formatDateTime(cbms.lastSyncAt)}
                </p>
              )}
            </div>
          )}
        </Card>

        {/* 2 — Current fiscal year */}
        <Card className="gap-3 p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Current Fiscal Year</p>
            <CalendarRange className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-2xl font-semibold tabular-nums">
              {currentFY} <span className="text-sm font-normal text-muted-foreground">BS</span>
            </p>
            <p className="text-xs text-muted-foreground">Shrawan–Ashadh fiscal year</p>
            <p className="text-xs text-muted-foreground">
              Jul 16, {fyStartAD} – Jul 15, {fyStartAD + 1} AD
            </p>
          </div>
        </Card>

        {/* 3 — VAT position for the current fiscal year */}
        <Card className="gap-3 p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">VAT Position (FY {currentFY})</p>
            <Scale className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </div>
          {vatReturnQuery.isLoading ? (
            <LoadingState variant="inline" label="Computing VAT position…" />
          ) : vatReturnQuery.isError ? (
            <ErrorState
              variant="inline"
              message={vatReturnQuery.error?.message}
              onRetry={() => vatReturnQuery.refetch()}
            />
          ) : vatTotals ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-semibold tabular-nums">{formatNPR(vatTotals.payable)}</p>
                {vatTotals.refundable ? (
                  <Badge
                    variant="outline"
                    className="bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800"
                  >
                    Refundable
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-400 dark:border-rose-800"
                  >
                    Payable
                  </Badge>
                )}
              </div>
              <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                <div className="flex items-center justify-between gap-2">
                  <span>Sales VAT</span>
                  <span className="tabular-nums">
                    {formatNPR(vatTotals.salesVAT, { noSuffix: true })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Purchase VAT</span>
                  <span className="tabular-nums">
                    {formatNPR(vatTotals.purchaseVAT, { noSuffix: true })}
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </Card>

        {/* 4 — Audit trail */}
        <Card className="gap-3 p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Audit Trail</p>
            <ShieldCheck
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">Immutable activity logging — IRD compliant</p>
            <p className="text-xs text-muted-foreground">
              Every compliance action — syncs, cancellations, filings — is recorded in an
              append-only audit log.
            </p>
          </div>
        </Card>
      </div>

      {/* Quick actions */}
      <section className="flex flex-col gap-3" aria-labelledby="compliance-quick-actions">
        <h2
          id="compliance-quick-actions"
          className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight"
        >
          Quick Actions
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card className="gap-2 p-4">
            <div className="flex items-center gap-2">
              <PlugZap
                className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <p className="text-sm font-medium">CBMS Integration</p>
            </div>
            <p className="text-xs text-muted-foreground">
              Check connection status and re-run failed invoice syncs to IRD.
            </p>
            <Button
              className="mt-1 h-11 w-fit"
              onClick={() => navigateTo('nepal-erp', 'cbms')}
              aria-label="Configure CBMS"
            >
              Configure CBMS
            </Button>
          </Card>

          <Card className="gap-2 p-4">
            <div className="flex items-center gap-2">
              <BookOpenCheck
                className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400"
                aria-hidden="true"
              />
              <p className="text-sm font-medium">VAT Registers</p>
            </div>
            <p className="text-xs text-muted-foreground">
              Sales &amp; purchase VAT registers, returns and the annual VAT return report.
            </p>
            <Button
              className="mt-1 h-11 w-fit"
              onClick={() => navigateTo('nepal-erp', 'vat')}
              aria-label="Open VAT registers and return"
            >
              VAT Registers &amp; Return
            </Button>
          </Card>

          <Card className="gap-2 p-4">
            <div className="flex items-center gap-2">
              <ScrollText
                className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <p className="text-sm font-medium">Compliance Audit Log</p>
            </div>
            <p className="text-xs text-muted-foreground">
              Review the immutable record of every compliance action taken in the system.
            </p>
            <Button
              className="mt-1 h-11 w-fit"
              onClick={() => navigateTo('nepal-erp', 'audit')}
              aria-label="Open compliance audit log"
            >
              Compliance Audit Log
            </Button>
          </Card>
        </div>
      </section>
    </div>
  )
}
