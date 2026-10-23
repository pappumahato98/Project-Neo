'use client'

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { AccountingError } from './AccountingErrorBoundary'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import {
  DollarSign, TrendingUp, TrendingDown, Wallet, FileText,
  AlertTriangle, Clock, ArrowUpRight, ArrowDownRight,
  BarChart3, Receipt, CreditCard, BookOpen, CheckCircle2,
} from 'lucide-react'
import { useMemo } from 'react'
import { formatNPR, cn } from '@/lib/utils'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { formatDateShort } from '@/lib/format'

// ── Types ────────────────────────────────────────────────────
interface AccountSummary {
  cashPosition: number
  totalRevenueMTD: number
  totalExpensesMTD: number
  netProfit: number
  accountsReceivable: number
  accountsPayable: number
  pendingInvoices: number
  overdueAmount: number
}

interface CashFlowMonth {
  month: string
  operating: number
  investing: number
  financing: number
  net: number
}

interface BudgetCategory {
  name: string
  budgeted: number
  actual: number
  variance: number
}

interface AgingBucket {
  current: number
  days31to60: number
  days61to90: number
  daysOver90: number
  total: number
}

interface JournalEntryLine {
  id: string
  accountId: string
  account: { code: string; name: string; type: string }
  debit: number
  credit: number
  narration?: string
}

interface JournalEntry {
  id: string
  date: string
  description: string
  reference?: string | null
  status: string
  sourceModule?: string | null
  lines: JournalEntryLine[]
  totalDebit?: number
  totalCredit?: number
}

interface AccountsData {
  summary: AccountSummary
}

interface BudgetData {
  categories: BudgetCategory[]
}

interface InvoicesData {
  arAging: AgingBucket
  apAging: AgingBucket
  pendingCount: number
  overdueCount: number
}

interface CashFlowData {
  months: CashFlowMonth[]
}

interface DashboardData {
  recentTransactions: JournalEntry[]
}

interface SyncStatus {
  chartOfAccountsInitialized: boolean
  accountCount: number
  syncStats: {
    front_desk: number
    pos: number
    payroll: number
    inventory: number
    events: number
    total: number
  }
  lastAutoPost: string | null
}

// ── Quick Actions Config ─────────────────────────────────────
const quickActions = [
  { id: 'create-invoice', label: 'Create Invoice', icon: Receipt, subModule: 'invoices', color: 'text-purple-600 dark:text-purple-400', bgColor: 'bg-purple-100 dark:bg-purple-900/30' },
  { id: 'record-payment', label: 'Record Payment', icon: CreditCard, subModule: 'cash-flow', color: 'text-emerald-600 dark:text-emerald-400', bgColor: 'bg-emerald-100 dark:bg-emerald-900/30' },
  { id: 'post-journal', label: 'Post Journal Entry', icon: BookOpen, subModule: 'journal', color: 'text-blue-600 dark:text-blue-400', bgColor: 'bg-blue-100 dark:bg-blue-900/30' },
  { id: 'run-reports', label: 'Run Reports', icon: BarChart3, subModule: 'reports', color: 'text-amber-600 dark:text-amber-400', bgColor: 'bg-amber-100 dark:bg-amber-900/30' },
] as const

// ── Aging Bucket Config ──────────────────────────────────────
const agingBuckets = [
  { key: 'current' as const, label: 'Current', color: 'text-green-600 dark:text-green-400', bgColor: 'bg-green-100 dark:bg-green-900/30' },
  { key: 'days31to60' as const, label: '31–60 days', color: 'text-amber-600 dark:text-amber-400', bgColor: 'bg-amber-100 dark:bg-amber-900/30' },
  { key: 'days61to90' as const, label: '61–90 days', color: 'text-orange-600 dark:text-orange-400', bgColor: 'bg-orange-100 dark:bg-orange-900/30' },
  { key: 'daysOver90' as const, label: '90+ days', color: 'text-red-600 dark:text-red-400', bgColor: 'bg-red-100 dark:bg-red-900/30' },
] as const

// ── Component ────────────────────────────────────────────────
export function FinancialDashboardView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const { setActiveSubModule } = useNavigationStore()

  // Fetch accounts summary
  const {
    data: accountsData,
    isLoading: accountsLoading,
    error: accountsError,
    refetch: refetchAccounts,
  } = useQuery<AccountsData>({
    queryKey: ['accounts-dashboard', pid],
    queryFn: () => apiFetch('/api/accounts?summary=true'),
    retry: 1,
  })

  // Fetch budget comparison
  const {
    data: budgetData,
    isLoading: budgetLoading,
    error: budgetError,
    refetch: refetchBudget,
  } = useQuery<BudgetData>({
    queryKey: ['budget-dashboard', pid],
    queryFn: () => apiFetch('/api/budget?summary=true'),
    retry: 1,
  })

  // Fetch invoices / AR/AP aging
  const {
    data: invoicesData,
    isLoading: invoicesLoading,
    error: invoicesError,
    refetch: refetchInvoices,
  } = useQuery<InvoicesData>({
    queryKey: ['invoices-dashboard', pid],
    queryFn: () => apiFetch('/api/invoices?dashboard=true'),
  })

  // Fetch cash flow trend
  const {
    data: cashFlowData,
    isLoading: cashFlowLoading,
    error: cashFlowError,
    refetch: refetchCashFlow,
  } = useQuery<CashFlowData>({
    queryKey: ['cash-flow-dashboard', pid],
    queryFn: () => apiFetch('/api/cash-flow?trend=6m'),
  })

  // Fetch recent transactions
  const {
    data: dashboardData,
    isLoading: dashboardLoading,
    error: dashboardError,
    refetch: refetchDashboard,
  } = useQuery<DashboardData>({
    queryKey: ['dashboard-transactions', pid],
    queryFn: () => apiFetch('/api/accounts?recent=true&limit=10'),
  })

  // Fetch sync status
  const {
    data: syncStatusData,
  } = useQuery<SyncStatus>({
    queryKey: ['accounting-sync-status', pid],
    queryFn: () => apiFetch('/api/accounting/sync-status'),
  })

  // Combined loading / error
  const isLoading = accountsLoading || budgetLoading || invoicesLoading || cashFlowLoading || dashboardLoading
  // Only show full-page error for critical accounts query; other queries fail gracefully
  const error = accountsError
  const refetch = () => {
    refetchAccounts()
    refetchBudget()
    refetchInvoices()
    refetchCashFlow()
    refetchDashboard()
  }

  const summary = accountsData?.summary || {
    cashPosition: 0,
    totalRevenueMTD: 0,
    totalExpensesMTD: 0,
    netProfit: 0,
    accountsReceivable: 0,
    accountsPayable: 0,
    pendingInvoices: 0,
    overdueAmount: 0,
  }

  // Compute max absolute cash flow for bar widths
  const maxCashFlowAbs = useMemo(() => {
    if (!cashFlowData?.months?.length) return 1
    const allValues = cashFlowData.months.flatMap(m => [m.operating, m.investing, m.financing, m.net])
    return Math.max(...allValues.map(Math.abs), 1)
  }, [cashFlowData])

  // Handle navigation
  const handleNavigate = (subModule: string) => {
    setActiveSubModule(subModule)
  }

  // ── KPI Card Row 1 ──────────────────────────────────────────
  const kpiRow1 = summary
    ? [
        { label: 'Cash Position', value: summary.cashPosition, icon: Wallet, positive: summary.cashPosition >= 0, color: 'text-purple-600 dark:text-purple-400', bgColor: 'bg-purple-100 dark:bg-purple-900/30' },
        { label: 'Total Revenue (MTD)', value: summary.totalRevenueMTD, icon: TrendingUp, positive: true, color: 'text-emerald-600 dark:text-emerald-400', bgColor: 'bg-emerald-100 dark:bg-emerald-900/30' },
        { label: 'Total Expenses (MTD)', value: summary.totalExpensesMTD, icon: TrendingDown, positive: false, color: 'text-red-600 dark:text-red-400', bgColor: 'bg-red-100 dark:bg-red-900/30' },
        { label: 'Net Profit', value: summary.netProfit, icon: DollarSign, positive: summary.netProfit >= 0, color: summary.netProfit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400', bgColor: summary.netProfit >= 0 ? 'bg-green-100 dark:bg-green-900/30' : 'bg-red-100 dark:bg-red-900/30' },
      ]
    : []

  // ── KPI Card Row 2 ──────────────────────────────────────────
  const kpiRow2 = summary
    ? [
        { label: 'Accounts Receivable', value: summary.accountsReceivable, icon: ArrowUpRight, positive: true, color: 'text-blue-600 dark:text-blue-400', bgColor: 'bg-blue-100 dark:bg-blue-900/30' },
        { label: 'Accounts Payable', value: summary.accountsPayable, icon: ArrowDownRight, positive: false, color: 'text-orange-600 dark:text-orange-400', bgColor: 'bg-orange-100 dark:bg-orange-900/30' },
        { label: 'Pending Invoices', value: summary.pendingInvoices, icon: Clock, positive: true, color: 'text-amber-600 dark:text-amber-400', bgColor: 'bg-amber-100 dark:bg-amber-900/30' },
        { label: 'Overdue Amount', value: summary.overdueAmount, icon: AlertTriangle, positive: false, color: 'text-red-600 dark:text-red-400', bgColor: 'bg-red-100 dark:bg-red-900/30' },
      ]
    : []

  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Financial Dashboard</h1>
          <p className="text-xs text-muted-foreground">Overview of financial position, cash flow, and key metrics</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => refetch()} disabled={isLoading}>
            <BarChart3 className={cn('h-3 w-3 mr-1', isLoading && 'animate-spin')} />Refresh
          </Button>
        </div>
      </div>

      {/* Error State */}
      {error && !isLoading && (
        <AccountingError error={error} onRetry={() => refetch()} title="Failed to load financial data" />
      )}

      {/* Sync Status Banner */}
      {syncStatusData && !syncStatusData.chartOfAccountsInitialized && !isLoading && (
        <Card className="p-3 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-amber-800 dark:text-amber-200">Chart of Accounts Not Initialized</p>
              <p className="text-[10px] text-amber-700 dark:text-amber-300">Cross-module sync (POS, Front Desk, Payroll, Inventory → Accounting) requires accounts. Click "Initialize" below or run the seed.</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] shrink-0 border-amber-400 dark:border-amber-600"
              onClick={async () => {
                try { await apiFetch('/api/accounting/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' } }) } catch {}
                refetch()
              }}
            >
              Initialize
            </Button>
          </div>
        </Card>
      )}

      {/* Sync Stats (when initialized) */}
      {syncStatusData?.chartOfAccountsInitialized && syncStatusData.syncStats && (
        <Card className="p-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 p-1">
              <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            </div>
            <span className="text-[10px] text-muted-foreground">Synced entries:</span>
            {Object.entries(syncStatusData.syncStats)
              .filter(([k]) => k !== 'total')
              .map(([module, count]) => (
                <Badge key={module} variant="outline" className="text-[10px]">
                  {module === 'front_desk' ? 'Front Desk' : module === 'pos' ? 'POS' : module.charAt(0).toUpperCase() + module.slice(1)}: {count as number}
                </Badge>
              ))}
            <Badge variant="secondary" className="text-[10px] ml-auto">
              Total: {syncStatusData.syncStats.total}
            </Badge>
          </div>
        </Card>
      )}

      {/* ── KPI Cards Row 1 ──────────────────────────────────── */}
      {isLoading ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-3"><Skeleton className="h-14 w-full" /></Card>
          ))}
        </div>
      ) : !error && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {kpiRow1.map((kpi) => {
            const Icon = kpi.icon
            return (
              <Card key={kpi.label} className="p-3">
                <div className="flex items-center gap-2">
                  <div className={cn('rounded-full p-1.5', kpi.bgColor)}>
                    <Icon className={cn('h-3.5 w-3.5', kpi.color)} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">{kpi.label}</p>
                    <p className={cn('text-sm font-semibold truncate', kpi.label === 'Net Profit' && (kpi.value >= 0 ? 'text-green-600' : 'text-red-600'))}>
                      {formatNPR(kpi.value)}
                    </p>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* ── KPI Cards Row 2 ──────────────────────────────────── */}
      {isLoading ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-3"><Skeleton className="h-14 w-full" /></Card>
          ))}
        </div>
      ) : !error && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {kpiRow2.map((kpi) => {
            const Icon = kpi.icon
            return (
              <Card key={kpi.label} className="p-3">
                <div className="flex items-center gap-2">
                  <div className={cn('rounded-full p-1.5', kpi.bgColor)}>
                    <Icon className={cn('h-3.5 w-3.5', kpi.color)} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">{kpi.label}</p>
                    <p className={cn('text-sm font-semibold truncate', kpi.label === 'Overdue Amount' && kpi.value > 0 ? 'text-red-600' : '')}>
                      {formatNPR(kpi.value)}
                    </p>
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* ── Cash Flow Trend ──────────────────────────────────── */}
      <Card className="p-3">
        <CardHeader className="p-0 pb-2">
          <CardTitle className="text-xs font-semibold flex items-center gap-2">
            <div className="rounded-full bg-purple-100 dark:bg-purple-900/30 p-1">
              <TrendingUp className="h-3 w-3 text-purple-600 dark:text-purple-400" />
            </div>
            Cash Flow Trend (Last 6 Months)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {cashFlowLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-6 w-full" />)}
            </div>
          ) : !cashFlowData?.months?.length ? (
            <div className="text-center py-6">
              <TrendingUp className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">No cash flow data available</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {/* Legend */}
              <div className="flex items-center gap-3 text-[10px] text-muted-foreground mb-1">
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />Operating</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-blue-500" />Investing</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-purple-500" />Financing</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-slate-400" />Net</span>
              </div>
              {cashFlowData.months.map((m) => {
                const operatingPct = Math.max((Math.abs(m.operating) / maxCashFlowAbs) * 100, m.operating !== 0 ? 2 : 0)
                const investingPct = Math.max((Math.abs(m.investing) / maxCashFlowAbs) * 100, m.investing !== 0 ? 2 : 0)
                const financingPct = Math.max((Math.abs(m.financing) / maxCashFlowAbs) * 100, m.financing !== 0 ? 2 : 0)
                return (
                  <div key={m.month} className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-foreground w-10 shrink-0 truncate">{m.month}</span>
                    <div className="flex-1 flex flex-col gap-0.5">
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full', m.operating >= 0 ? 'bg-emerald-500' : 'bg-emerald-300')}
                          style={{ width: `${operatingPct}%` }} />
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full', m.investing >= 0 ? 'bg-blue-500' : 'bg-blue-300')}
                          style={{ width: `${investingPct}%` }} />
                      </div>
                      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full', m.financing >= 0 ? 'bg-purple-500' : 'bg-purple-300')}
                          style={{ width: `${financingPct}%` }} />
                      </div>
                    </div>
                    <span className={cn('text-[10px] font-medium w-24 text-right shrink-0', m.net >= 0 ? 'text-green-600' : 'text-red-600')}>
                      {m.net >= 0 ? '+' : ''}{formatNPR(m.net)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Budget vs Actual ─────────────────────────────────── */}
      <Card className="p-3">
        <CardHeader className="p-0 pb-2">
          <CardTitle className="text-xs font-semibold flex items-center gap-2">
            <div className="rounded-full bg-amber-100 dark:bg-amber-900/30 p-1">
              <BarChart3 className="h-3 w-3 text-amber-600 dark:text-amber-400" />
            </div>
            Budget vs Actual
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {budgetLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)}
            </div>
          ) : !budgetData?.categories?.length ? (
            <div className="text-center py-6">
              <BarChart3 className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">No budget data available</p>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableHead className="text-xs h-7">Category</TableHead>
                    <TableHead className="text-xs h-7 text-right">Budgeted</TableHead>
                    <TableHead className="text-xs h-7 text-right">Actual</TableHead>
                    <TableHead className="text-xs h-7 text-right">Variance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {budgetData.categories.map((cat) => {
                    const isUnderBudget = cat.variance <= 0
                    return (
                      <TableRow key={cat.name} className="text-xs">
                        <TableCell className="font-medium py-1.5">{cat.name}</TableCell>
                        <TableCell className="py-1.5 text-right">{formatNPR(cat.budgeted)}</TableCell>
                        <TableCell className="py-1.5 text-right">{formatNPR(cat.actual)}</TableCell>
                        <TableCell className={cn('py-1.5 text-right font-medium', isUnderBudget ? 'text-green-600' : 'text-red-600')}>
                          {cat.variance >= 0 ? '+' : ''}{formatNPR(cat.variance)}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── AR & AP Aging ────────────────────────────────────── */}
      <div className="grid gap-2 sm:grid-cols-2">
        {/* AR Aging */}
        <Card className="p-3">
          <CardHeader className="p-0 pb-2">
            <CardTitle className="text-xs font-semibold flex items-center gap-2">
              <div className="rounded-full bg-blue-100 dark:bg-blue-900/30 p-1">
                <ArrowUpRight className="h-3 w-3 text-blue-600 dark:text-blue-400" />
              </div>
              AR Aging
              {invoicesData?.arAging && (
                <Badge variant="outline" className="text-[10px] ml-auto">{formatNPR(invoicesData.arAging.total)}</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {invoicesLoading ? (
              <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)}</div>
            ) : !invoicesData?.arAging ? (
              <p className="text-xs text-muted-foreground text-center py-4">No AR data</p>
            ) : (
              <div className="space-y-1.5">
                {agingBuckets.map((bucket) => {
                  const amount = invoicesData.arAging[bucket.key]
                  const pctOfTotal = invoicesData.arAging.total > 0 ? (amount / invoicesData.arAging.total) * 100 : 0
                  return (
                    <div key={bucket.key} className="flex items-center gap-2">
                      <span className={cn('text-[10px] w-16 shrink-0', bucket.color)}>{bucket.label}</span>
                      <div className="flex-1 h-3 bg-muted rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full', bucket.bgColor.replace('bg-', 'bg-').replace('dark:', ''))} style={{ width: `${Math.max(pctOfTotal, amount > 0 ? 2 : 0)}%` }} />
                      </div>
                      <span className="text-[10px] font-medium w-24 text-right shrink-0">{formatNPR(amount)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* AP Aging */}
        <Card className="p-3">
          <CardHeader className="p-0 pb-2">
            <CardTitle className="text-xs font-semibold flex items-center gap-2">
              <div className="rounded-full bg-orange-100 dark:bg-orange-900/30 p-1">
                <ArrowDownRight className="h-3 w-3 text-orange-600 dark:text-orange-400" />
              </div>
              AP Aging
              {invoicesData?.apAging && (
                <Badge variant="outline" className="text-[10px] ml-auto">{formatNPR(invoicesData.apAging.total)}</Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {invoicesLoading ? (
              <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)}</div>
            ) : !invoicesData?.apAging ? (
              <p className="text-xs text-muted-foreground text-center py-4">No AP data</p>
            ) : (
              <div className="space-y-1.5">
                {agingBuckets.map((bucket) => {
                  const amount = invoicesData.apAging[bucket.key]
                  const pctOfTotal = invoicesData.apAging.total > 0 ? (amount / invoicesData.apAging.total) * 100 : 0
                  return (
                    <div key={bucket.key} className="flex items-center gap-2">
                      <span className={cn('text-[10px] w-16 shrink-0', bucket.color)}>{bucket.label}</span>
                      <div className="flex-1 h-3 bg-muted rounded-full overflow-hidden">
                        <div className={cn('h-full rounded-full', bucket.bgColor.replace('bg-', 'bg-').replace('dark:', ''))} style={{ width: `${Math.max(pctOfTotal, amount > 0 ? 2 : 0)}%` }} />
                      </div>
                      <span className="text-[10px] font-medium w-24 text-right shrink-0">{formatNPR(amount)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Recent Transactions ──────────────────────────────── */}
      <Card className="p-3">
        <CardHeader className="p-0 pb-2">
          <CardTitle className="text-xs font-semibold flex items-center gap-2">
            <div className="rounded-full bg-slate-100 dark:bg-slate-800 p-1">
              <FileText className="h-3 w-3 text-slate-600 dark:text-slate-400" />
            </div>
            Recent Transactions
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {dashboardLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)}
            </div>
          ) : !dashboardData?.recentTransactions?.length ? (
            <div className="text-center py-6">
              <FileText className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs text-muted-foreground">No recent transactions</p>
              <p className="text-[10px] text-muted-foreground/70 mt-1">Transactions from POS, Front Desk, Payroll &amp; Inventory will appear here</p>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableHead className="text-xs h-7">Date</TableHead>
                    <TableHead className="text-xs h-7">Description</TableHead>
                    <TableHead className="text-xs h-7 text-right">Debit</TableHead>
                    <TableHead className="text-xs h-7 text-right">Credit</TableHead>
                    <TableHead className="text-xs h-7">Source</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboardData.recentTransactions.map((entry) => {
                    const totalDebit = entry.lines?.reduce((s, l) => s + (l.debit || 0), 0) ?? 0
                    const totalCredit = entry.lines?.reduce((s, l) => s + (l.credit || 0), 0) ?? 0
                    const sourceLabel = entry.sourceModule
                      ? entry.sourceModule === 'front_desk' ? 'Front Desk'
                        : entry.sourceModule === 'pos' ? 'POS'
                        : entry.sourceModule === 'payroll' ? 'Payroll'
                        : entry.sourceModule === 'inventory' ? 'Inventory'
                        : entry.sourceModule === 'events' ? 'Events'
                        : entry.sourceModule
                      : 'Manual'
                    return (
                      <TableRow key={entry.id} className="text-xs">
                        <TableCell className="py-1.5 text-muted-foreground whitespace-nowrap">{formatDateShort(entry.date)}</TableCell>
                        <TableCell className="py-1.5 font-medium truncate max-w-[200px]">{entry.description}</TableCell>
                        <TableCell className="py-1.5 text-right font-medium text-red-600">
                          {totalDebit > 0 ? formatNPR(totalDebit) : '—'}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium text-green-600">
                          {totalCredit > 0 ? formatNPR(totalCredit) : '—'}
                        </TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {sourceLabel}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Separator />

      {/* ── Quick Actions ────────────────────────────────────── */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground mb-2">Quick Actions</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {quickActions.map((action) => {
            const Icon = action.icon
            return (
              <Card
                key={action.id}
                className="p-3 cursor-pointer hover:border-purple-300 dark:hover:border-purple-700 transition-colors group"
                onClick={() => handleNavigate(action.subModule)}
              >
                <div className="flex items-center gap-2">
                  <div className={cn('rounded-full p-1.5', action.bgColor)}>
                    <Icon className={cn('h-3.5 w-3.5', action.color)} />
                  </div>
                  <span className="text-xs font-medium group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                    {action.label}
                  </span>
                </div>
              </Card>
            )
          })}
        </div>
      </div>
    </div>
  )
}
