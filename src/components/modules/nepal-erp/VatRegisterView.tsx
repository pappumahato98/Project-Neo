'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  AlertTriangle,
  Ban,
  RefreshCw,
  Download,
  Receipt,
  ShoppingCart,
  Undo2,
  FileSpreadsheet,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  formatNPR,
  formatDateISO,
  getNepalFiscalYearShort,
  NEPAL_VAT_RATE,
} from '@/lib/nepal-standards'
import { useAuthStore } from '@/lib/store'
import { EmptyState, LoadingState, ErrorState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────

type RegisterType = 'sales' | 'purchase' | 'sales_return' | 'purchase_return'
type TabValue = 'sales' | 'purchase' | 'returns' | 'return'

/** One VAT register entry (sales / purchase / returns) */
interface VatRegisterEntry {
  invoiceId: string
  invoiceNumber: string
  date: string
  partyName: string | null
  partyPan: string | null
  taxableAmount: number
  vatRate: number
  vatAmount: number
  totalAmount: number
  status: string
}

/** GET /api/nepal-compliance/vat-register?type={sales|purchase|sales_return|purchase_return} */
interface VatRegisterResponse {
  type: string
  from: string | null
  to: string | null
  entries: VatRegisterEntry[]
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

// ── Helpers ──────────────────────────────────────────────────

/**
 * Current Nepal fiscal year AD range: Jul 16 (this year) → Jul 15 (next year).
 * Before Jul 16, the fiscal year started in the previous AD year.
 */
function getCurrentFiscalYearRange(): { from: string; to: string } {
  const now = new Date()
  const startYear =
    now.getMonth() > 6 || (now.getMonth() === 6 && now.getDate() >= 16)
      ? now.getFullYear()
      : now.getFullYear() - 1
  return {
    from: formatDateISO(new Date(startYear, 6, 16)),
    to: formatDateISO(new Date(startYear + 1, 6, 15)),
  }
}

/** Format a register entry date as DD Mon YYYY (e.g. 05 Aug 2025) */
function formatEntryDate(date: string): string {
  const d = new Date(date)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Status badge config for register entries */
const entryStatusConfig: Record<string, { label: string; className: string }> = {
  PAID: {
    label: 'Paid',
    className:
      'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800',
  },
  PENDING: {
    label: 'Pending',
    className:
      'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800',
  },
  CANCELLED: {
    label: 'Cancelled',
    className:
      'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-400 dark:border-rose-800',
  },
}

/** Escape a CSV cell value (quotes, commas, newlines) */
function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/** Build a CSV from rows and trigger a client-side download */
function downloadCsv(filename: string, rows: string[][]): void {
  const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

// ── Register section (shared by the Sales / Purchase / Returns tabs) ──

interface RegisterSectionProps {
  registerType: RegisterType
  emptyIcon: LucideIcon
  emptyDescription: string
  from: string
  to: string
  fromDraft: string
  toDraft: string
  onFromDraftChange: (value: string) => void
  onToDraftChange: (value: string) => void
  onApplyRange: () => void
  data: VatRegisterResponse | undefined
  isLoading: boolean
  isFetching: boolean
  error: Error | null
  onRetry: () => void
  extraFilters?: ReactNode
}

function RegisterSection({
  registerType,
  emptyIcon,
  emptyDescription,
  from,
  to,
  fromDraft,
  toDraft,
  onFromDraftChange,
  onToDraftChange,
  onApplyRange,
  data,
  isLoading,
  isFetching,
  error,
  onRetry,
  extraFilters,
}: RegisterSectionProps) {
  // ── Invoice cancellation (IRD rule: cancel with a reason, never delete) ──
  const queryClient = useQueryClient()
  const role = useAuthStore((s) => s.user?.role ?? 'staff')
  const canCancel = role === 'admin' || role === 'gm' || role === 'manager'

  const [cancelTarget, setCancelTarget] = useState<VatRegisterEntry | null>(null)
  const [cancelReason, setCancelReason] = useState('')

  const closeCancelDialog = () => {
    setCancelTarget(null)
    setCancelReason('')
  }

  const cancelMutation = useMutation({
    mutationFn: ({ invoiceId, reason }: { invoiceId: string; reason: string }) =>
      apiFetch<{ success: boolean; message: string }>('/api/nepal-compliance/invoice-cancel', {
        method: 'POST',
        body: JSON.stringify({ invoiceId, reason }),
      }),
    onSuccess: (result) => {
      toast.success(result.message)
      setCancelTarget(null)
      setCancelReason('')
      // Refetch — the register API excludes cancelled invoices, so the row
      // disappears from the table and totals.
      queryClient.invalidateQueries({ queryKey: ['nepal-compliance'] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const canSubmit = cancelReason.trim().length >= 3 && !cancelMutation.isPending

  const entries = data?.entries ?? []
  const totals = entries.reduce(
    (acc, entry) => ({
      taxable: acc.taxable + entry.taxableAmount,
      vat: acc.vat + entry.vatAmount,
      total: acc.total + entry.totalAmount,
    }),
    { taxable: 0, vat: 0, total: 0 },
  )

  const handleExportCsv = () => {
    const rows: string[][] = [
      [
        'Date',
        'Invoice No',
        'Party',
        'PAN',
        'Taxable Amount',
        `VAT (${NEPAL_VAT_RATE}%)`,
        'Total Amount',
        'Status',
      ],
      ...entries.map((entry) => [
        formatEntryDate(entry.date),
        entry.invoiceNumber,
        entry.partyName ?? '',
        entry.partyPan ?? '',
        String(entry.taxableAmount),
        String(entry.vatAmount),
        String(entry.totalAmount),
        entry.status,
      ]),
    ]
    downloadCsv(`${registerType}-vat-register_${from}_${to}.csv`, rows)
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Date range filter */}
      <div className="flex flex-wrap items-end gap-2 sm:gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={`vat-from-${registerType}`} className="text-xs">
            From
          </Label>
          <Input
            id={`vat-from-${registerType}`}
            type="date"
            className="h-9 w-40 text-xs"
            value={fromDraft}
            onChange={(e) => onFromDraftChange(e.target.value)}
            aria-label="Period start date"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`vat-to-${registerType}`} className="text-xs">
            To
          </Label>
          <Input
            id={`vat-to-${registerType}`}
            type="date"
            className="h-9 w-40 text-xs"
            value={toDraft}
            onChange={(e) => onToDraftChange(e.target.value)}
            aria-label="Period end date"
          />
        </div>
        {extraFilters}
        <Button
          variant="outline"
          className="h-9"
          onClick={onApplyRange}
          disabled={isFetching}
          aria-label="Refresh register with the selected date range"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} aria-hidden="true" />
          Refresh
        </Button>
        <Button
          variant="outline"
          className="h-9"
          onClick={handleExportCsv}
          disabled={!entries.length}
          aria-label="Export register as CSV"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Export CSV
        </Button>
      </div>

      {/* Register table */}
      <Card className="gap-0 p-3">
        {isLoading ? (
          <LoadingState variant="table" rows={6} columns={7} />
        ) : error ? (
          <ErrorState
            message={error.message}
            onRetry={onRetry}
            title="Failed to load VAT register"
          />
        ) : !entries.length ? (
          <EmptyState
            icon={emptyIcon}
            title="No invoices in this period"
            description={emptyDescription}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <Badge variant="outline" className="text-xs">
                {entries.length} invoices
              </Badge>
              <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                {from} – {to}
              </Badge>
            </div>
            <div className="max-h-96 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableHead className="text-xs h-8">Date</TableHead>
                    <TableHead className="text-xs h-8">Invoice No</TableHead>
                    <TableHead className="text-xs h-8">Party</TableHead>
                    <TableHead className="text-xs h-8">PAN</TableHead>
                    <TableHead className="text-xs h-8 text-right">Taxable</TableHead>
                    <TableHead className="text-xs h-8 text-right">
                      VAT @ {NEPAL_VAT_RATE}%
                    </TableHead>
                    <TableHead className="text-xs h-8 text-right font-medium">Total</TableHead>
                    <TableHead className="text-xs h-8">Status</TableHead>
                    {canCancel && (
                      <TableHead className="text-xs h-8 text-right">Actions</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((entry) => {
                    const normalizedStatus = entry.status.toUpperCase()
                    const status =
                      entryStatusConfig[normalizedStatus] ?? entryStatusConfig[entry.status]
                    return (
                      <TableRow key={entry.invoiceId} className="text-xs">
                        <TableCell className="py-1.5 text-muted-foreground">
                          {formatEntryDate(entry.date)}
                        </TableCell>
                        <TableCell className="py-1.5 font-mono font-medium">
                          {entry.invoiceNumber}
                        </TableCell>
                        <TableCell className="py-1.5 max-w-44 truncate">
                          {entry.partyName || '—'}
                        </TableCell>
                        <TableCell className="py-1.5 font-mono text-muted-foreground">
                          {entry.partyPan || '—'}
                        </TableCell>
                        <TableCell className="py-1.5 text-right">
                          {formatNPR(entry.taxableAmount, { noSuffix: true })}
                        </TableCell>
                        <TableCell className="py-1.5 text-right">
                          {formatNPR(entry.vatAmount, { noSuffix: true })}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium">
                          {formatNPR(entry.totalAmount, { noSuffix: true })}
                        </TableCell>
                        <TableCell className="py-1.5">
                          {status ? (
                            <Badge variant="outline" className={cn('text-xs', status.className)}>
                              {status.label}
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-xs">
                              {entry.status}
                            </Badge>
                          )}
                        </TableCell>
                        {canCancel && (
                          <TableCell className="py-1.5 text-right">
                            {normalizedStatus === 'CANCELLED' ? null : normalizedStatus ===
                            'PAID' ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 p-0 cursor-not-allowed opacity-40"
                                disabled
                                aria-label="Paid invoice — issue a credit note instead"
                                title="Paid invoice — issue a credit note instead"
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 p-0 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                aria-label={`Cancel invoice ${entry.invoiceNumber}`}
                                title="Cancel invoice (IRD-compliant)"
                                onClick={() => setCancelTarget(entry)}
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    )
                  })}
                </TableBody>
                <TableFooter>
                  <TableRow className="text-xs font-semibold">
                    <TableCell colSpan={4} className="py-2">
                      Totals — {entries.length} invoices
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      {formatNPR(totals.taxable, { noSuffix: true })}
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      {formatNPR(totals.vat, { noSuffix: true })}
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      {formatNPR(totals.total, { noSuffix: true })}
                    </TableCell>
                    <TableCell />
                    {canCancel && <TableCell />}
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
          </>
        )}
      </Card>

      {/* Cancel-invoice dialog (IRD: cancelled with a reason, never deleted) */}
      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) closeCancelDialog()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Invoice</DialogTitle>
            <DialogDescription>
              IRD-compliant cancellation — invoices are never deleted.
            </DialogDescription>
          </DialogHeader>
          {cancelTarget && (
            <>
              {/* Invoice summary */}
              <div className="grid gap-1.5 rounded-md bg-muted/50 p-3 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Invoice No</span>
                  <span className="font-mono font-medium">{cancelTarget.invoiceNumber}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Party</span>
                  <span className="max-w-56 truncate font-medium">
                    {cancelTarget.partyName || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Date</span>
                  <span>{formatEntryDate(cancelTarget.date)}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Total</span>
                  <span className="font-medium tabular-nums">
                    {formatNPR(cancelTarget.totalAmount, { noSuffix: true })}
                  </span>
                </div>
              </div>

              {/* IRD compliance notice */}
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <p>
                  Per IRD rules, invoices cannot be deleted. Cancellation is permanent, the
                  reason is mandatory, and the action is recorded in the compliance audit log.
                  The invoice will be removed from the VAT register and totals.
                </p>
              </div>

              {/* Mandatory cancellation reason */}
              <div className="grid gap-1.5">
                <Label htmlFor={`vat-cancel-reason-${registerType}`} className="text-xs">
                  Cancellation reason
                </Label>
                <Textarea
                  id={`vat-cancel-reason-${registerType}`}
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="e.g. Billing error — incorrect amount charged"
                />
                <p className="text-xs text-muted-foreground">
                  Mandatory per IRD compliance (min 3 characters).
                </p>
              </div>
            </>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              className="h-9"
              onClick={closeCancelDialog}
              disabled={cancelMutation.isPending}
            >
              Back
            </Button>
            <Button
              variant="destructive"
              className="h-9"
              disabled={!canSubmit}
              onClick={() => {
                if (!cancelTarget) return
                cancelMutation.mutate({
                  invoiceId: cancelTarget.invoiceId,
                  reason: cancelReason.trim(),
                })
              }}
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              {cancelMutation.isPending ? 'Cancelling…' : 'Cancel Invoice'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ── Main component ───────────────────────────────────────────

export function VatRegisterView() {
  // Default date range = current fiscal year (Jul 16 → Jul 15)
  const defaultRange = useMemo(() => getCurrentFiscalYearRange(), [])

  const [activeTab, setActiveTab] = useState<TabValue>('sales')
  const [fromDraft, setFromDraft] = useState(defaultRange.from)
  const [toDraft, setToDraft] = useState(defaultRange.to)
  const [appliedRange, setAppliedRange] = useState(defaultRange)
  const [returnSubType, setReturnSubType] = useState<'sales_return' | 'purchase_return'>(
    'sales_return',
  )

  // Fiscal year selector for the VAT return tab (current + two previous years)
  const currentFY = useMemo(() => getNepalFiscalYearShort(new Date()), [])
  const fyOptions = useMemo(() => {
    const startYear = parseInt(currentFY.split('/')[0] ?? '2082', 10)
    return [startYear, startYear - 1, startYear - 2].map(
      (year) => `${year}/${(year + 1) % 100}`,
    )
  }, [currentFY])
  const [fiscalYear, setFiscalYear] = useState(currentFY)

  // Active register type for tabs 1–3 (the Returns tab picks its subtype)
  const registerType: RegisterType =
    activeTab === 'sales'
      ? 'sales'
      : activeTab === 'purchase'
        ? 'purchase'
        : returnSubType

  // ── Register query (tabs 1–3) ──────────────────────────────
  const registerQuery = useQuery<VatRegisterResponse>({
    queryKey: ['nepal-compliance', 'vat-register', registerType, appliedRange.from, appliedRange.to],
    queryFn: () =>
      apiFetch<VatRegisterResponse>(
        `/api/nepal-compliance/vat-register?${new URLSearchParams({
          type: registerType,
          from: appliedRange.from,
          to: appliedRange.to,
        }).toString()}`,
      ),
    enabled: activeTab !== 'return',
  })

  // ── VAT return query (tab 4) ───────────────────────────────
  const vatReturnQuery = useQuery<VatReturnResponse>({
    queryKey: ['nepal-compliance', 'vat-return', fiscalYear],
    queryFn: () =>
      apiFetch<VatReturnResponse>(
        `/api/nepal-compliance/vat-register?type=return&fiscalYear=${encodeURIComponent(fiscalYear)}`,
      ),
    enabled: activeTab === 'return',
  })

  const handleApplyRange = () => {
    const from = fromDraft || defaultRange.from
    const to = toDraft || defaultRange.to
    if (from !== appliedRange.from || to !== appliedRange.to) {
      setAppliedRange({ from, to }) // query key changes → automatic refetch
    } else {
      registerQuery.refetch()
    }
  }

  const report = vatReturnQuery.data?.report
  const totalSalesInvoices = report?.months.reduce((sum, m) => sum + m.salesInvoiceCount, 0) ?? 0
  const totalPurchaseInvoices =
    report?.months.reduce((sum, m) => sum + m.purchaseInvoiceCount, 0) ?? 0

  const handleExportReturnCsv = () => {
    if (!report) return
    const rows: string[][] = [
      ['Month', 'Sales VAT', 'Purchase VAT', 'Net Payable', 'Sales Invoices', 'Purchase Invoices'],
      ...report.months.map((m) => [
        m.monthLabel,
        String(m.salesVAT),
        String(m.purchaseVAT),
        String(m.netPayable),
        String(m.salesInvoiceCount),
        String(m.purchaseInvoiceCount),
      ]),
      [
        'Total',
        String(report.totals.salesVAT),
        String(report.totals.purchaseVAT),
        String(report.totals.payable),
        String(totalSalesInvoices),
        String(totalPurchaseInvoices),
      ],
    ]
    downloadCsv(`vat-return_${fiscalYear.replace('/', '-')}.csv`, rows)
  }

  // Returns-tab subtype selector (sales returns vs purchase returns)
  const returnsSubTypeSelect = (
    <div className="grid gap-1.5">
      <Label htmlFor="vat-returns-type" className="text-xs">
        Type
      </Label>
      <Select
        value={returnSubType}
        onValueChange={(v) => setReturnSubType(v as 'sales_return' | 'purchase_return')}
      >
        <SelectTrigger id="vat-returns-type" className="h-9 w-44 text-xs">
          <SelectValue placeholder="Select return type" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="sales_return">Sales Returns</SelectItem>
          <SelectItem value="purchase_return">Purchase Returns</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      {/* Header (module shell provides the sticky tab bar) */}
      <header>
        <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
          VAT Registers &amp; Return
        </h1>
        <p className="text-xs text-muted-foreground">
          Sales &amp; purchase VAT registers, credit/debit returns and the fiscal-year VAT
          return — 13% VAT per Nepal IRD rules
        </p>
      </header>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as TabValue)}>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="sales" className="gap-1.5 text-xs shrink-0">
            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
            Sales Register
          </TabsTrigger>
          <TabsTrigger value="purchase" className="gap-1.5 text-xs shrink-0">
            <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
            Purchase Register
          </TabsTrigger>
          <TabsTrigger value="returns" className="gap-1.5 text-xs shrink-0">
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Returns
          </TabsTrigger>
          <TabsTrigger value="return" className="gap-1.5 text-xs shrink-0">
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            VAT Return
          </TabsTrigger>
        </TabsList>

        {/* ─── Sales Register ─────────────────────────────────── */}
        <TabsContent value="sales" className="mt-3">
          <RegisterSection
            registerType="sales"
            emptyIcon={Receipt}
            emptyDescription={`No sales invoices were recorded between ${appliedRange.from} and ${appliedRange.to}.`}
            from={appliedRange.from}
            to={appliedRange.to}
            fromDraft={fromDraft}
            toDraft={toDraft}
            onFromDraftChange={setFromDraft}
            onToDraftChange={setToDraft}
            onApplyRange={handleApplyRange}
            data={registerQuery.data}
            isLoading={registerQuery.isLoading}
            isFetching={registerQuery.isFetching}
            error={registerQuery.error}
            onRetry={() => registerQuery.refetch()}
          />
        </TabsContent>

        {/* ─── Purchase Register ──────────────────────────────── */}
        <TabsContent value="purchase" className="mt-3">
          <RegisterSection
            registerType="purchase"
            emptyIcon={ShoppingCart}
            emptyDescription={`No purchase invoices were recorded between ${appliedRange.from} and ${appliedRange.to}.`}
            from={appliedRange.from}
            to={appliedRange.to}
            fromDraft={fromDraft}
            toDraft={toDraft}
            onFromDraftChange={setFromDraft}
            onToDraftChange={setToDraft}
            onApplyRange={handleApplyRange}
            data={registerQuery.data}
            isLoading={registerQuery.isLoading}
            isFetching={registerQuery.isFetching}
            error={registerQuery.error}
            onRetry={() => registerQuery.refetch()}
          />
        </TabsContent>

        {/* ─── Returns (sales returns + purchase returns) ─────── */}
        <TabsContent value="returns" className="mt-3">
          <RegisterSection
            registerType={returnSubType}
            emptyIcon={Undo2}
            emptyDescription={`No ${
              returnSubType === 'sales_return' ? 'sales return' : 'purchase return'
            } invoices were recorded between ${appliedRange.from} and ${appliedRange.to}.`}
            from={appliedRange.from}
            to={appliedRange.to}
            fromDraft={fromDraft}
            toDraft={toDraft}
            onFromDraftChange={setFromDraft}
            onToDraftChange={setToDraft}
            onApplyRange={handleApplyRange}
            data={registerQuery.data}
            isLoading={registerQuery.isLoading}
            isFetching={registerQuery.isFetching}
            error={registerQuery.error}
            onRetry={() => registerQuery.refetch()}
            extraFilters={returnsSubTypeSelect}
          />
        </TabsContent>

        {/* ─── VAT Return ─────────────────────────────────────── */}
        <TabsContent value="return" className="mt-3">
          <div className="flex flex-col gap-4">
            {/* Fiscal year selector + export */}
            <div className="flex flex-wrap items-end gap-2 sm:gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="vat-return-fy" className="text-xs">
                  Fiscal Year
                </Label>
                <Select value={fiscalYear} onValueChange={setFiscalYear}>
                  <SelectTrigger id="vat-return-fy" className="h-9 w-40 text-xs">
                    <SelectValue placeholder="Select fiscal year" />
                  </SelectTrigger>
                  <SelectContent>
                    {fyOptions.map((fy) => (
                      <SelectItem key={fy} value={fy}>
                        {fy} BS
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                variant="outline"
                className="h-9"
                onClick={handleExportReturnCsv}
                disabled={!report?.months.length}
                aria-label="Export VAT return as CSV"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export CSV
              </Button>
            </div>

            {vatReturnQuery.isLoading ? (
              <LoadingState variant="table" rows={6} columns={5} />
            ) : vatReturnQuery.isError ? (
              <ErrorState
                message={vatReturnQuery.error?.message}
                onRetry={() => vatReturnQuery.refetch()}
                title="Failed to load VAT return"
              />
            ) : report ? (
              <>
                {/* Summary stat cards */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Card className="gap-2 p-4">
                    <p className="text-xs font-medium text-muted-foreground">Total Sales VAT</p>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatNPR(report.totals.salesVAT)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Output tax on sales invoices
                    </p>
                  </Card>
                  <Card className="gap-2 p-4">
                    <p className="text-xs font-medium text-muted-foreground">
                      Total Purchase VAT
                    </p>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatNPR(report.totals.purchaseVAT)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Input tax on purchase invoices
                    </p>
                  </Card>
                  <Card className="gap-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Net VAT — FY {fiscalYear}
                      </p>
                      {report.totals.refundable ? (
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
                          Payable to IRD
                        </Badge>
                      )}
                    </div>
                    <p className="text-lg font-semibold tabular-nums">
                      {formatNPR(report.totals.payable)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      After returns: sales −
                      {formatNPR(report.totals.salesReturnVAT, { noSuffix: true })}, purchases −
                      {formatNPR(report.totals.purchaseReturnVAT, { noSuffix: true })}
                    </p>
                  </Card>
                </div>

                {/* Monthly breakdown */}
                <Card className="gap-3 p-3">
                  {!report.months.length ? (
                    <EmptyState
                      icon={FileSpreadsheet}
                      title="No VAT data for this fiscal year"
                      description="Post sales and purchase invoices to build the monthly VAT return."
                    />
                  ) : (
                    <div className="max-h-96 overflow-y-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                            <TableHead className="text-xs h-8">Month</TableHead>
                            <TableHead className="text-xs h-8 text-right">Sales VAT</TableHead>
                            <TableHead className="text-xs h-8 text-right">
                              Purchase VAT
                            </TableHead>
                            <TableHead className="text-xs h-8 text-right font-medium">
                              Net Payable
                            </TableHead>
                            <TableHead className="text-xs h-8 text-right">
                              Invoices (S/P)
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.months.map((m) => {
                            const isEmptyMonth =
                              m.salesVAT === 0 &&
                              m.purchaseVAT === 0 &&
                              m.salesInvoiceCount === 0 &&
                              m.purchaseInvoiceCount === 0
                            return (
                              <TableRow
                                key={m.bsMonth}
                                className={cn('text-xs', isEmptyMonth && 'text-muted-foreground')}
                              >
                                <TableCell className="py-1.5 font-medium">{m.monthLabel}</TableCell>
                                <TableCell className="py-1.5 text-right">
                                  {formatNPR(m.salesVAT, { noSuffix: true })}
                                </TableCell>
                                <TableCell className="py-1.5 text-right">
                                  {formatNPR(m.purchaseVAT, { noSuffix: true })}
                                </TableCell>
                                <TableCell
                                  className={cn(
                                    'py-1.5 text-right font-medium',
                                    !isEmptyMonth &&
                                      m.netPayable > 0 &&
                                      'text-rose-600 dark:text-rose-400',
                                    !isEmptyMonth &&
                                      m.netPayable < 0 &&
                                      'text-emerald-600 dark:text-emerald-400',
                                  )}
                                >
                                  {formatNPR(m.netPayable, { noSuffix: true })}
                                </TableCell>
                                <TableCell className="py-1.5 text-right tabular-nums">
                                  <span aria-label={`${m.salesInvoiceCount} sales and ${m.purchaseInvoiceCount} purchase invoices`}>
                                    {m.salesInvoiceCount} / {m.purchaseInvoiceCount}
                                  </span>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                        <TableFooter>
                          <TableRow className="text-xs font-semibold">
                            <TableCell className="py-2">Total</TableCell>
                            <TableCell className="py-2 text-right">
                              {formatNPR(report.totals.salesVAT, { noSuffix: true })}
                            </TableCell>
                            <TableCell className="py-2 text-right">
                              {formatNPR(report.totals.purchaseVAT, { noSuffix: true })}
                            </TableCell>
                            <TableCell className="py-2 text-right">
                              {formatNPR(report.totals.payable, { noSuffix: true })}
                            </TableCell>
                            <TableCell className="py-2 text-right">
                              {totalSalesInvoices} / {totalPurchaseInvoices}
                            </TableCell>
                          </TableRow>
                        </TableFooter>
                      </Table>
                    </div>
                  )}
                </Card>
              </>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
