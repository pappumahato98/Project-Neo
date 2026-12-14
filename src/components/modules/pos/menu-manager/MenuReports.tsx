'use client'

/**
 * MenuReports — menu performance report (Menu Manager "Reports" mode).
 *
 * Date range + outlet filter → summary cards (Revenue, Food Cost, Gross
 * Profit, Avg Margin %, Items Sold), a sortable items table with
 * colour-coded margins (<30% rose, <50% amber, else emerald), a top
 * categories revenue bar chart (recharts) and the combo share list.
 */

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUpDown, Banknote, Boxes, ChefHat, Filter, Percent, PieChart, TrendingUp,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'
import { formatNPR } from '@/lib/nepal-standards'
import type { MenuReportsResponse } from '@/lib/pos-admin-types'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { EmptyState, ErrorState } from '@/components/shared/states'
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { OutletOption } from './menu-manager-lib'

type SortKey = 'name' | 'category' | 'qtySold' | 'revenue' | 'unitPrice' | 'foodCost' | 'grossProfit' | 'marginPct'

const CHART_COLORS = ['#d97706', '#e11d48', '#059669', '#0d9488', '#ea580c', '#9333ea', '#65a30d', '#f43f5e']

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().slice(0, 10)
}

function MarginChip({ pct }: { pct: number }) {
  return (
    <span
      className={cn(
        'inline-block rounded px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums',
        pct < 30
          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
          : pct < 50
            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
      )}
    >
      {pct.toFixed(0)}%
    </span>
  )
}

function SortHead({
  label,
  k,
  right,
  active,
  onToggle,
}: {
  label: string
  k: SortKey
  right?: boolean
  active: boolean
  onToggle: (k: SortKey) => void
}) {
  return (
    <TableHead className={cn('h-8 px-2 text-[10.5px]', right && 'text-right')}>
      <button
        type="button"
        onClick={() => onToggle(k)}
        className={cn(
          'inline-flex items-center gap-1 font-semibold transition-colors hover:text-foreground',
          active && 'text-amber-700 dark:text-amber-400',
        )}
        aria-label={`Sort by ${label}`}
      >
        {label}
        <ArrowUpDown className="size-2.5" />
      </button>
    </TableHead>
  )
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  hint,
  accent,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  hint?: string
  accent: string
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
      <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className={cn('size-3.5', accent)} aria-hidden /> {label}
      </p>
      <p className="mt-1 text-lg font-bold tabular-nums leading-tight">{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function MenuReports({ outlets, pid }: { outlets: OutletOption[]; pid: string | undefined }) {
  const [from, setFrom] = React.useState(() => isoDaysAgo(29))
  const [to, setTo] = React.useState(() => isoDaysAgo(0))
  const [outletId, setOutletId] = React.useState('all')
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'revenue', dir: -1 })

  const query = useQuery({
    queryKey: ['pos', pid, 'menu-manager', 'reports', from, to, outletId],
    queryFn: () => {
      const params = new URLSearchParams({ from, to })
      if (outletId !== 'all') params.set('outletId', outletId)
      return apiFetch<MenuReportsResponse>(`/api/pos/menu/reports?${params.toString()}`)
    },
    enabled: !!pid,
    staleTime: 30_000,
    retry: false,
  })

  const data = query.data

  const sortedItems = React.useMemo(() => {
    const items = [...(data?.items ?? [])]
    items.sort((a, b) => {
      const av = a[sort.key]
      const bv = b[sort.key]
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * sort.dir
      return ((av as number) - (bv as number)) * sort.dir
    })
    return items
  }, [data, sort])

  const categoriesData = React.useMemo(
    () =>
      (data?.categories ?? []).slice(0, 8).map((c) => ({
        name: c.category.length > 14 ? `${c.category.slice(0, 13)}…` : c.category,
        revenue: c.revenue,
        qtySold: c.qtySold,
      })),
    [data],
  )

  const maxCombo = Math.max(1, ...(data?.comboShare ?? []).map((c) => c.qtySold))

  function toggleSort(key: SortKey) {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === 1 ? -1 : 1 } : { key, dir: -1 }))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-2" aria-label="Menu performance report">
      {/* filters */}
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm">
        <p className="mr-1 flex items-center gap-1.5 text-xs font-semibold">
          <Filter className="size-3.5 text-amber-600" /> Menu report
        </p>
        <div className="space-y-1">
          <Label htmlFor="mm-r-from" className="text-[10px] text-muted-foreground">From</Label>
          <Input
            id="mm-r-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-8 w-[136px] text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="mm-r-to" className="text-[10px] text-muted-foreground">To</Label>
          <Input
            id="mm-r-to"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-8 w-[136px] text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] text-muted-foreground">Outlet</Label>
          <Select value={outletId} onValueChange={setOutletId}>
            <SelectTrigger className="h-8 w-[168px] text-xs" aria-label="Outlet filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All outlets</SelectItem>
              {outlets.map((o) => (
                <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {query.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-[74px] rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : query.isError ? (
        <ErrorState
          message={(query.error as Error)?.message}
          onRetry={() => void query.refetch()}
          retryLabel="Reload report"
        />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={PieChart}
          title="No sales in this range"
          description="Nothing was sold for these filters — widen the dates or pick another outlet."
          action={
            <Button variant="outline" size="sm" onClick={() => { setFrom(isoDaysAgo(89)); setTo(isoDaysAgo(0)) }}>
              Last 90 days
            </Button>
          }
        />
      ) : (
        <>
          {/* summary */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <SummaryCard icon={Banknote} label="Revenue" value={formatNPR(data.summary.revenue, { noSuffix: true })} accent="text-amber-600" />
            <SummaryCard icon={ChefHat} label="Food cost" value={formatNPR(data.summary.foodCost, { noSuffix: true })} accent="text-rose-600" />
            <SummaryCard icon={TrendingUp} label="Gross profit" value={formatNPR(data.summary.grossProfit, { noSuffix: true })} accent="text-emerald-600" />
            <SummaryCard
              icon={Percent}
              label="Avg margin"
              value={`${data.summary.avgMarginPct.toFixed(1)}%`}
              accent={data.summary.avgMarginPct < 50 ? 'text-amber-600' : 'text-emerald-600'}
            />
            <SummaryCard
              icon={Boxes}
              label="Items sold"
              value={String(data.summary.itemsSold)}
              hint={`${data.summary.itemCount} distinct item${data.summary.itemCount === 1 ? '' : 's'}`}
              accent="text-teal-600"
            />
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
            {/* items table */}
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <p className="text-xs font-semibold">Item performance</p>
                <p className="text-[10px] text-muted-foreground">tap a header to sort</p>
              </div>
              <div className="max-h-[420px] overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow className="hover:bg-transparent">
                      <SortHead label="Item" k="name" active={sort.key === 'name'} onToggle={toggleSort} />
                      <SortHead label="Category" k="category" active={sort.key === 'category'} onToggle={toggleSort} />
                      <SortHead label="Sold" k="qtySold" right active={sort.key === 'qtySold'} onToggle={toggleSort} />
                      <SortHead label="Revenue" k="revenue" right active={sort.key === 'revenue'} onToggle={toggleSort} />
                      <SortHead label="Cost" k="foodCost" right active={sort.key === 'foodCost'} onToggle={toggleSort} />
                      <SortHead label="Profit" k="grossProfit" right active={sort.key === 'grossProfit'} onToggle={toggleSort} />
                      <SortHead label="Margin" k="marginPct" right active={sort.key === 'marginPct'} onToggle={toggleSort} />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedItems.map((it) => (
                      <TableRow key={it.id} className="text-xs">
                        <TableCell className="max-w-[180px] truncate px-2 font-medium">{it.name}</TableCell>
                        <TableCell className="max-w-[120px] truncate px-2 text-muted-foreground">
                          {it.category}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums">{it.qtySold}</TableCell>
                        <TableCell className="px-2 text-right font-semibold tabular-nums">
                          {formatNPR(it.revenue, { noSuffix: true })}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums text-muted-foreground">
                          {it.foodCost > 0 ? formatNPR(it.foodCost, { noSuffix: true }) : '—'}
                        </TableCell>
                        <TableCell className="px-2 text-right tabular-nums">
                          {formatNPR(it.grossProfit, { noSuffix: true })}
                        </TableCell>
                        <TableCell className="px-2 text-right">
                          <MarginChip pct={it.marginPct} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* right column: chart + combos */}
            <div className="space-y-3">
              <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
                <p className="mb-2 text-xs font-semibold">Top categories by revenue</p>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={categoriesData} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                        angle={-18}
                        dy={8}
                        height={38}
                      />
                      <YAxis
                        tick={{ fontSize: 10 }}
                        tickLine={false}
                        axisLine={false}
                        width={52}
                        tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                      />
                      <Tooltip
                        formatter={(value: number | string) => [formatNPR(Number(value), { noSuffix: true }), 'Revenue']}
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: 'var(--border)' }}
                      />
                      <Bar dataKey="revenue" radius={[6, 6, 0, 0]}>
                        {categoriesData.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
                <p className="mb-2 text-xs font-semibold">Combo share</p>
                {data.comboShare.length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-muted-foreground">
                    No combo items sold in this range.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.comboShare.map((c) => (
                      <div key={c.name}>
                        <div className="flex items-baseline justify-between gap-2 text-[11px]">
                          <span className="min-w-0 truncate font-medium">{c.name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {c.qtySold}× · {formatNPR(c.revenue, { noSuffix: true })}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${c.name}: ${c.qtySold} sold`}>
                          <div
                            className="h-full rounded-full bg-amber-500"
                            style={{ width: `${Math.max(4, (c.qtySold / maxCombo) * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
