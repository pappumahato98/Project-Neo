'use client'

import { useState, useMemo } from 'react'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { exportToExcel } from '@/lib/export-excel'
import { AccountingError } from './AccountingErrorBoundary'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  BarChart3, TrendingUp, TrendingDown, BedDouble, UtensilsCrossed,
  Sparkles, PartyPopper, Download, Eye, DollarSign, ArrowUpRight,
  ArrowDownRight, Building2, Car,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────

type PeriodFilter = 'this-month' | 'last-month' | 'this-quarter' | 'this-year'

interface CostBreakdown {
  labor: number
  materials: number
  overhead: number
}

interface MonthlyTrend {
  month: string
  revenue: number
  cost: number
  profit: number
}

interface TopRevenueAccount {
  accountCode: string
  accountName: string
  revenue: number
  pctOfCenter: number
}

interface ProfitCenter {
  id: string
  name: string
  icon: string
  revenue: number
  directCosts: number
  grossProfit: number
  marginPct: number
  pctOfTotal: number
  costBreakdown: CostBreakdown
  yoyGrowthPct: number
  monthlyTrend: MonthlyTrend[]
  topRevenueAccounts: TopRevenueAccount[]
}

interface ProfitCenterKPIs {
  totalRevenue: number
  mostProfitableCenter: string
  revpar: number
  yoyGrowthPct: number
}

interface ProfitCenterData {
  centers: ProfitCenter[]
  kpis: ProfitCenterKPIs
  period: string
  totalRooms: number
}

// ── Profit Center Icon Map ──────────────────────────────────

const centerIconMap: Record<string, React.ReactNode> = {
  'Rooms': <BedDouble className="size-4" />,
  'Food & Beverage': <UtensilsCrossed className="size-4" />,
  'Spa & Wellness': <Sparkles className="size-4" />,
  'Events & Banquet': <PartyPopper className="size-4" />,
  'Laundry': <Building2 className="size-4" />,
  'Business Center': <Building2 className="size-4" />,
  'Parking': <Car className="size-4" />,
  'Other Services': <BarChart3 className="size-4" />,
}

const centerColorMap: Record<string, string> = {
  'Rooms': 'bg-emerald-500',
  'Food & Beverage': 'bg-amber-500',
  'Spa & Wellness': 'bg-violet-500',
  'Events & Banquet': 'bg-rose-500',
  'Laundry': 'bg-sky-500',
  'Business Center': 'bg-orange-500',
  'Parking': 'bg-teal-500',
  'Other Services': 'bg-slate-400',
}

// ── Period Labels ────────────────────────────────────────────

const periodLabels: Record<PeriodFilter, string> = {
  'this-month': 'This Month',
  'last-month': 'Last Month',
  'this-quarter': 'This Quarter',
  'this-year': 'This Year',
}

// ── Margin Color Logic ──────────────────────────────────────

function marginColor(pct: number): string {

  if (pct >= 50) return 'text-green-600 dark:text-green-400'
  if (pct >= 30) return 'text-emerald-600 dark:text-emerald-400'
  if (pct >= 15) return 'text-amber-600 dark:text-amber-400'
  if (pct >= 0) return 'text-orange-600 dark:text-orange-400'
  return 'text-red-600 dark:text-red-400'
}

function marginBgColor(pct: number): string {
  if (pct >= 50) return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200 dark:border-green-800'
  if (pct >= 30) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
  if (pct >= 15) return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800'
  if (pct >= 0) return 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border-orange-200 dark:border-orange-800'
  return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800'
}

function yoyColor(pct: number): string {
  if (pct > 0) return 'text-green-600 dark:text-green-400'
  if (pct < 0) return 'text-red-600 dark:text-red-400'
  return 'text-muted-foreground'
}

// ── Component ────────────────────────────────────────────────

export function ProfitCenterView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [period, setPeriod] = useState<PeriodFilter>('this-month')
  const [selectedCenter, setSelectedCenter] = useState<ProfitCenter | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  // ── Data Fetching ─────────────────────────────────────────

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<ProfitCenterData>({
    queryKey: ['profit-centers', pid, period],
    queryFn: () =>
      apiFetch<ProfitCenterData>(`/api/accounts?type=profit-centers&period=${period}`),
    staleTime: 60_000,
  })

  // ── Derived Data ──────────────────────────────────────────

  const kpis = data?.kpis
  const totalRevenue = kpis?.totalRevenue ?? 0

  const centers = useMemo(
    () => data?.centers ?? [],
    [data],
  )

  const profitabilityRanking = useMemo(
    () => [...centers].sort((a, b) => b.marginPct - a.marginPct),
    [centers],
  )

  const maxRevenue = useMemo(
    () => Math.max(...centers.map((c) => c.revenue), 1),
    [centers],
  )

  // ── Handlers ──────────────────────────────────────────────

  function handleRowClick(center: ProfitCenter) {
    setSelectedCenter(center)
    setDialogOpen(true)
  }

  async function handleExport() {
    if (!centers.length) return
    try {
      const headers = [
        'Center Name', 'Revenue (NPR)', '% of Total',
        'Direct Costs (NPR)', 'Gross Profit (NPR)', 'Margin %',
        'YoY Growth %',
      ]
      const rows = centers.map((c) => [
        c.name,
        c.revenue,
        c.pctOfTotal.toFixed(1),
        c.directCosts,
        c.grossProfit,
        c.marginPct.toFixed(1),
        c.yoyGrowthPct.toFixed(1),
      ])
      const footerRows = [[
        'TOTAL',
        totalRevenue,
        '100.0',
        centers.reduce((s, c) => s + c.directCosts, 0),
        centers.reduce((s, c) => s + c.grossProfit, 0),
        (centers.reduce((s, c) => s + c.grossProfit, 0) / totalRevenue * 100).toFixed(1),
        '',
      ]]

      await exportToExcel(headers, rows, `profit-center-analysis-${period}`, {
        sheetName: 'Profit Centers',
        footerRows,
        title: `Profit Center Analysis — ${periodLabels[period]}`,
        columnWidths: [22, 16, 12, 16, 16, 12, 14],
      })
      toast.success('Exported to Excel')
    } catch (err) {
      toast.error('Export failed: ' + (err instanceof Error ? err.message : 'Unknown error'))
    }
  }

  // ── Loading Skeleton ──────────────────────────────────────

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-7 w-36" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}><CardContent className="p-6"><Skeleton className="h-20 w-full" /></CardContent></Card>
          ))}
        </div>
        <Card>
          <CardHeader><Skeleton className="h-6 w-40" /></CardHeader>
          <CardContent className="p-6">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full mb-2" />
            ))}
          </CardContent>
        </Card>
      </div>
    )
  }

  // ── Error State ───────────────────────────────────────────

  if (isError) {
    return (
      <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
        <AccountingError error={error} onRetry={() => refetch()} title="Failed to load profit center data" />
      </div>
    )
  }

  // ── Render ────────────────────────────────────────────────

  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">

      {/* ── Header ────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-5 text-purple-600 dark:text-purple-400" />
          <h2 className="text-lg font-semibold text-foreground">Profit Center Analysis</h2>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as PeriodFilter)}>
            <SelectTrigger className="h-7 w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(periodLabels).map(([value, label]) => (
                <SelectItem key={value} value={value} className="text-xs">
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={handleExport}
            disabled={!centers.length}
          >
            <Download className="size-3.5 mr-1" />
            Export
          </Button>
        </div>
      </div>

      {/* ── KPI Cards ─────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Revenue */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground">Total Revenue</span>
              <DollarSign className="size-4 text-purple-500" />
            </div>
            <p className="text-xl font-bold text-foreground">{formatNPR(totalRevenue)}</p>
            <p className="text-xs text-muted-foreground mt-1">{periodLabels[period]}</p>
          </CardContent>
        </Card>

        {/* Most Profitable Center */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground">Most Profitable</span>
              <TrendingUp className="size-4 text-green-500" />
            </div>
            <p className="text-xl font-bold text-foreground truncate">
              {kpis?.mostProfitableCenter ?? '—'}
            </p>
            {profitabilityRanking[0] && (
              <p className="text-xs text-green-600 dark:text-green-400 mt-1">
                {profitabilityRanking[0].marginPct.toFixed(1)}% margin
              </p>
            )}
          </CardContent>
        </Card>

        {/* RevPAR */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground">RevPAR</span>
              <BedDouble className="size-4 text-purple-500" />
            </div>
            <p className="text-xl font-bold text-foreground">
              {formatNPR(kpis?.revpar ?? 0)}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {data?.totalRooms ?? 0} available rooms
            </p>
          </CardContent>
        </Card>

        {/* YoY Growth */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground">YoY Growth</span>
              {(kpis?.yoyGrowthPct ?? 0) >= 0
                ? <ArrowUpRight className="size-4 text-green-500" />
                : <ArrowDownRight className="size-4 text-red-500" />}
            </div>
            <p className={cn('text-xl font-bold', yoyColor(kpis?.yoyGrowthPct ?? 0))}>
              {(kpis?.yoyGrowthPct ?? 0) >= 0 ? '+' : ''}
              {(kpis?.yoyGrowthPct ?? 0).toFixed(1)}%
            </p>
            <p className="text-xs text-muted-foreground mt-1">Year over year</p>
          </CardContent>
        </Card>
      </div>

      {/* ── Revenue Breakdown Table ────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <BarChart3 className="size-4 text-purple-500" />
            Revenue Breakdown by Profit Center
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-96">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Center</TableHead>
                  <TableHead className="text-xs text-right">Revenue</TableHead>
                  <TableHead className="text-xs text-right">% of Total</TableHead>
                  <TableHead className="text-xs text-right">Direct Costs</TableHead>
                  <TableHead className="text-xs text-right">Gross Profit</TableHead>
                  <TableHead className="text-xs text-right">Margin %</TableHead>
                  <TableHead className="text-xs text-right">YoY</TableHead>
                  <TableHead className="text-xs w-8" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {centers.map((center) => (
                  <TableRow
                    key={center.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => handleRowClick(center)}
                  >
                    <TableCell className="text-xs font-medium">
                      <div className="flex items-center gap-2">
                        <span className="text-purple-500">
                          {centerIconMap[center.name] ?? <BarChart3 className="size-4" />}
                        </span>
                        {center.name}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-right font-mono">
                      {formatNPR(center.revenue)}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {center.pctOfTotal.toFixed(1)}%
                    </TableCell>
                    <TableCell className="text-xs text-right font-mono text-red-600 dark:text-red-400">
                      {formatNPR(center.directCosts)}
                    </TableCell>
                    <TableCell className="text-xs text-right font-mono">
                      {formatNPR(center.grossProfit)}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      <Badge variant="outline" className={cn('text-xs px-1.5 py-0', marginBgColor(center.marginPct))}>
                        {center.marginPct.toFixed(1)}%
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      <span className={cn('flex items-center justify-end gap-0.5', yoyColor(center.yoyGrowthPct))}>
                        {center.yoyGrowthPct > 0 ? <ArrowUpRight className="size-3" /> : center.yoyGrowthPct < 0 ? <ArrowDownRight className="size-3" /> : null}
                        {center.yoyGrowthPct >= 0 ? '+' : ''}{center.yoyGrowthPct.toFixed(1)}%
                      </span>
                    </TableCell>
                    <TableCell className="text-xs">
                      <Eye className="size-3.5 text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                ))}
                {/* Totals row */}
                <TableRow className="bg-muted/30 font-semibold">
                  <TableCell className="text-xs">Total</TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {formatNPR(totalRevenue)}
                  </TableCell>
                  <TableCell className="text-xs text-right">100.0%</TableCell>
                  <TableCell className="text-xs text-right font-mono text-red-600 dark:text-red-400">
                    {formatNPR(centers.reduce((s, c) => s + c.directCosts, 0))}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {formatNPR(centers.reduce((s, c) => s + c.grossProfit, 0))}
                  </TableCell>
                  <TableCell className="text-xs text-right">
                    {totalRevenue > 0
                      ? (centers.reduce((s, c) => s + c.grossProfit, 0) / totalRevenue * 100).toFixed(1)
                      : '0.0'}%
                  </TableCell>
                  <TableCell className="text-xs text-right">
                    <span className={yoyColor(kpis?.yoyGrowthPct ?? 0)}>
                      {(kpis?.yoyGrowthPct ?? 0) >= 0 ? '+' : ''}{(kpis?.yoyGrowthPct ?? 0).toFixed(1)}%
                    </span>
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Visual Bar Chart ───────────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <BarChart3 className="size-4 text-purple-500" />
            Revenue Contribution
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 space-y-3">
          {centers.map((center) => {
            const barWidth = maxRevenue > 0 ? (center.revenue / maxRevenue) * 100 : 0
            return (
              <div key={center.id} className="flex items-center gap-3">
                <span className="text-xs w-28 shrink-0 text-right text-muted-foreground truncate">
                  {center.name}
                </span>
                <div className="flex-1 h-6 bg-muted rounded-sm overflow-hidden relative">
                  <div
                    className={cn('h-full rounded-sm transition-all duration-500', centerColorMap[center.name] ?? 'bg-slate-400')}
                    style={{ width: `${barWidth}%` }}
                  />
                  <span className="absolute inset-0 flex items-center justify-end pr-2 text-xs font-medium text-foreground">
                    {formatNPR(center.revenue)}
                  </span>
                </div>
                <span className="text-xs w-12 text-right text-muted-foreground">
                  {center.pctOfTotal.toFixed(1)}%
                </span>
              </div>
            )
          })}
        </CardContent>
      </Card>

      {/* ── Cost Analysis ──────────────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <DollarSign className="size-4 text-purple-500" />
            Cost Analysis by Profit Center
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-80">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Center</TableHead>
                  <TableHead className="text-xs text-right">Labor</TableHead>
                  <TableHead className="text-xs text-right">Materials</TableHead>
                  <TableHead className="text-xs text-right">Overhead</TableHead>
                  <TableHead className="text-xs text-right">Total Costs</TableHead>
                  <TableHead className="text-xs text-right">Cost Ratio</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {centers.map((center) => {
                  const totalCost = center.costBreakdown.labor + center.costBreakdown.materials + center.costBreakdown.overhead
                  const costRatio = center.revenue > 0 ? (totalCost / center.revenue * 100) : 0
                  return (
                    <TableRow key={center.id}>
                      <TableCell className="text-xs font-medium">
                        <div className="flex items-center gap-2">
                          <span className="text-purple-500">
                            {centerIconMap[center.name] ?? <BarChart3 className="size-4" />}
                          </span>
                          {center.name}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-right font-mono">
                        {formatNPR(center.costBreakdown.labor)}
                      </TableCell>
                      <TableCell className="text-xs text-right font-mono">
                        {formatNPR(center.costBreakdown.materials)}
                      </TableCell>
                      <TableCell className="text-xs text-right font-mono">
                        {formatNPR(center.costBreakdown.overhead)}
                      </TableCell>
                      <TableCell className="text-xs text-right font-mono font-semibold">
                        {formatNPR(totalCost)}
                      </TableCell>
                      <TableCell className="text-xs text-right">
                        <Badge
                          variant="outline"
                          className={cn(
                            'text-xs px-1.5 py-0',
                            costRatio > 80
                              ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800'
                              : costRatio > 60
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                                : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200 dark:border-green-800',
                          )}
                        >
                          {costRatio.toFixed(1)}%
                        </Badge>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Profitability Ranking ──────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <TrendingUp className="size-4 text-purple-500" />
            Profitability Ranking
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <div className="space-y-2">
            {profitabilityRanking.map((center, idx) => (
              <div
                key={center.id}
                className={cn(
                  'flex items-center gap-3 p-3 rounded-lg border transition-colors cursor-pointer hover:bg-muted/50',
                  idx === 0 && 'border-green-300 dark:border-green-700 bg-green-50/50 dark:bg-green-950/20',
                )}
                onClick={() => handleRowClick(center)}
              >
                {/* Rank */}
                <span className={cn(
                  'flex items-center justify-center size-7 rounded-full text-xs font-bold shrink-0',
                  idx === 0
                    ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                    : idx === 1
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                      : idx === 2
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                        : 'bg-muted text-muted-foreground',
                )}>
                  {idx + 1}
                </span>

                {/* Icon */}
                <span className="text-purple-500 shrink-0">
                  {centerIconMap[center.name] ?? <BarChart3 className="size-4" />}
                </span>

                {/* Name */}
                <span className="text-xs font-medium flex-1 truncate">{center.name}</span>

                {/* Margin */}
                <Badge variant="outline" className={cn('text-xs px-2 py-0', marginBgColor(center.marginPct))}>
                  {center.marginPct.toFixed(1)}%
                </Badge>

                {/* Gross Profit */}
                <span className="text-xs font-mono w-24 text-right shrink-0">
                  {formatNPR(center.grossProfit)}
                </span>

                {/* YoY Trend */}
                <span className={cn('flex items-center gap-0.5 text-xs w-16 justify-end shrink-0', yoyColor(center.yoyGrowthPct))}>
                  {center.yoyGrowthPct > 0
                    ? <TrendingUp className="size-3" />
                    : center.yoyGrowthPct < 0
                      ? <TrendingDown className="size-3" />
                      : null}
                  {center.yoyGrowthPct >= 0 ? '+' : ''}{center.yoyGrowthPct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Center Detail Dialog ──────────────────────────── */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {selectedCenter && (
                <>
                  <span className="text-purple-500">
                    {centerIconMap[selectedCenter.name] ?? <BarChart3 className="size-5" />}
                  </span>
                  {selectedCenter.name} — Detail
                </>
              )}
            </DialogTitle>
            <DialogDescription className="sr-only">Profit center performance details</DialogDescription>
          </DialogHeader>

          {selectedCenter && (
            <ScrollArea className="max-h-[70vh]">
              <div className="space-y-6 pr-4">

                {/* KPI Summary */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="text-center p-3 rounded-lg bg-muted/50">
                    <p className="text-xs text-muted-foreground">Revenue</p>
                    <p className="text-sm font-bold mt-1">{formatNPR(selectedCenter.revenue)}</p>
                  </div>
                  <div className="text-center p-3 rounded-lg bg-muted/50">
                    <p className="text-xs text-muted-foreground">Gross Profit</p>
                    <p className={cn('text-sm font-bold mt-1', marginColor(selectedCenter.marginPct))}>
                      {formatNPR(selectedCenter.grossProfit)}
                    </p>
                  </div>
                  <div className="text-center p-3 rounded-lg bg-muted/50">
                    <p className="text-xs text-muted-foreground">Margin</p>
                    <p className={cn('text-sm font-bold mt-1', marginColor(selectedCenter.marginPct))}>
                      {selectedCenter.marginPct.toFixed(1)}%
                    </p>
                  </div>
                </div>

                {/* Monthly Trend */}
                <div>
                  <h4 className="text-xs font-semibold text-muted-foreground mb-3 uppercase tracking-wider">
                    Monthly Trend
                  </h4>
                  <div className="space-y-1.5">
                    {selectedCenter.monthlyTrend.map((m) => {
                      const maxMonthRevenue = Math.max(...selectedCenter.monthlyTrend.map((t) => t.revenue), 1)
                      const barW = (m.revenue / maxMonthRevenue) * 100
                      return (
                        <div key={m.month} className="flex items-center gap-2 text-xs">
                          <span className="w-10 shrink-0 text-muted-foreground">{m.month}</span>
                          <div className="flex-1 h-4 bg-muted rounded-sm overflow-hidden relative">
                            <div
                              className={cn('h-full rounded-sm', centerColorMap[selectedCenter.name] ?? 'bg-slate-400')}
                              style={{ width: `${barW}%` }}
                            />
                          </div>
                          <span className="w-20 text-right font-mono">{formatNPR(m.revenue)}</span>
                          <span className={cn('w-20 text-right font-mono', m.profit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400')}>
                            {formatNPR(m.profit)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Top Revenue Accounts */}
                <div>
                  <h4 className="text-xs font-semibold text-muted-foreground mb-3 uppercase tracking-wider">
                    Top Revenue Accounts
                  </h4>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">Code</TableHead>
                        <TableHead className="text-xs">Account</TableHead>
                        <TableHead className="text-xs text-right">Revenue</TableHead>
                        <TableHead className="text-xs text-right">% of Center</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedCenter.topRevenueAccounts.map((acc) => (
                        <TableRow key={acc.accountCode}>
                          <TableCell className="text-xs font-mono">{acc.accountCode}</TableCell>
                          <TableCell className="text-xs">{acc.accountName}</TableCell>
                          <TableCell className="text-xs text-right font-mono">{formatNPR(acc.revenue)}</TableCell>
                          <TableCell className="text-xs text-right">{acc.pctOfCenter.toFixed(1)}%</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {/* Cost Breakdown */}
                <div>
                  <h4 className="text-xs font-semibold text-muted-foreground mb-3 uppercase tracking-wider">
                    Cost Breakdown
                  </h4>
                  <div className="grid grid-cols-3 gap-3">
                    {([
                      { label: 'Labor', value: selectedCenter.costBreakdown.labor, color: 'bg-amber-500' },
                      { label: 'Materials', value: selectedCenter.costBreakdown.materials, color: 'bg-orange-500' },
                      { label: 'Overhead', value: selectedCenter.costBreakdown.overhead, color: 'bg-rose-500' },
                    ] as const).map((item) => {
                      const totalCost = selectedCenter.costBreakdown.labor + selectedCenter.costBreakdown.materials + selectedCenter.costBreakdown.overhead
                      const pct = totalCost > 0 ? (item.value / totalCost * 100) : 0
                      return (
                        <div key={item.label} className="p-3 rounded-lg border">
                          <p className="text-xs text-muted-foreground">{item.label}</p>
                          <p className="text-sm font-bold mt-1">{formatNPR(item.value)}</p>
                          <div className="mt-2 h-1.5 bg-muted rounded-full overflow-hidden">
                            <div className={cn('h-full rounded-full', item.color)} style={{ width: `${pct}%` }} />
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{pct.toFixed(1)}% of costs</p>
                        </div>
                      )
                    })}
                  </div>
                </div>

              </div>
            </ScrollArea>
          )}
        </DialogContent>
      </Dialog>

    </div>
  )
}
