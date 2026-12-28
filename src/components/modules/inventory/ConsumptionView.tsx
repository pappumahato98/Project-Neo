'use client'

/*
 * Consumption — the stock-out ledger with linked stock deduction.
 *
 *  • Unified list of every consumption event, grouped by reference:
 *      – Manual entries posted from this tab (CONS-… reference)
 *      – Auto posts from POS sales (recipe-linked deductions, POS-… reference)
 *      – Stock adjustments (issue / write-off / correction movements)
 *  • "Add Consumption" — a proper in-tab form page: department, date,
 *    reason and multi-line items; every line deducts stock in one
 *    transactional posting.
 */

import { toast } from 'sonner'
import React, { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatNPR, cn } from '@/lib/utils'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  Search, Plus, X, ArrowLeft, TrendingDown, Flame, ClipboardMinus, UtensilsCrossed,
  MinusCircle, CheckCircle2, Store, ChevronDown, ChevronRight,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface ConsumptionLine {
  itemName: string
  quantity: number
  unit: string | null
  unitCost: number
  value: number
}

interface ConsumptionEntry {
  reference: string
  date: string
  source: 'manual' | 'pos' | 'adjustment'
  type: string // issue, write-off, sale, adjustment, correction
  department: string
  notes: string
  lines: ConsumptionLine[]
  totalValue: number
  totalQty: number
}

interface InventoryItemRef {
  id: string
  name: string
  category: string
  unit: string
  currentStock: number
  unitCost: number
}

const DEPARTMENTS = ['Kitchen', 'Housekeeping', 'Front Desk', 'Engineering', 'F&B', 'Spa', 'Laundry']

const SOURCE_META: Record<string, { label: string; cls: string; icon: typeof Store }> = {
  manual: {
    label: 'Manual',
    cls: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300',
    icon: ClipboardMinus,
  },
  pos: {
    label: 'Auto · POS Sale',
    cls: 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300',
    icon: UtensilsCrossed,
  },
  adjustment: {
    label: 'Adjustment',
    cls: 'border-gray-300 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300',
    icon: Store,
  },
}

// ── Form state ───────────────────────────────────────────────
const EMPTY_LINE = { inventoryItemId: '', quantity: 1 }

const todayISO = () => new Date().toISOString().slice(0, 10)

const EMPTY_CONSUMPTION_FORM = {
  department: 'Kitchen',
  date: todayISO(),
  notes: '',
  lines: [{ ...EMPTY_LINE }],
}

type ConsumptionForm = typeof EMPTY_CONSUMPTION_FORM

// ═════════════════════════════════════════════════════════════
export function ConsumptionView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // list | form
  const [mode, setMode] = useState<'list' | 'form'>('list')

  // ── List state ──
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterSource, setFilterSource] = useState('')
  const [filterDept, setFilterDept] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [viewEntry, setViewEntry] = useState<ConsumptionEntry | null>(null)

  // ── Form state ──
  const [form, setForm] = useState<ConsumptionForm>(EMPTY_CONSUMPTION_FORM)
  const [touched, setTouched] = useState(false)

  // ── Queries ──
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['consumption', pid],
    queryFn: () => apiFetch<{ entries: ConsumptionEntry[] }>('/api/inventory/consumption?pageSize=200'),
  })

  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: InventoryItemRef[] }>('/api/inventory'),
  })

  const entries = useMemo(() => data?.entries ?? [], [data])
  const inventoryItems = useMemo(() => (inventoryData?.items ?? []).filter(i => i.active), [inventoryData])
  const itemById = useMemo(() => {
    const m = new Map<string, InventoryItemRef>()
    inventoryItems.forEach((i) => m.set(i.id, i))
    return m
  }, [inventoryItems])

  // ── List: filter → sort → paginate ──
  const filterKey = `${searchQuery}|${filterSource}|${filterDept}|${dateFrom}|${dateTo}`
  const filteredEntries = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return entries.filter((e) => {
      if (filterSource && e.source !== filterSource) return false
      if (filterDept && e.department !== filterDept) return false
      if (dateFrom && new Date(e.date) < new Date(`${dateFrom}T00:00:00`)) return false
      if (dateTo && new Date(e.date) > new Date(`${dateTo}T23:59:59`)) return false
      if (!q) return true
      return (
        e.reference.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q) ||
        e.lines.some((l) => l.itemName.toLowerCase().includes(q))
      )
    })
  }, [entries, searchQuery, filterSource, filterDept, dateFrom, dateTo])

  const sort = useTableSort('date', 'desc')
  const sortedEntries = useMemo(
    () => sortRows(filteredEntries, sort.sortKey, sort.sortDir, (e, k) => {
      switch (k) {
        case 'reference': return e.reference
        case 'date': return new Date(e.date).getTime()
        case 'source': return e.source
        case 'type': return e.type
        case 'department': return e.department
        case 'lines': return e.lines.length
        case 'totalQty': return e.totalQty
        case 'totalValue': return e.totalValue
        default: return (e as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredEntries, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedEntries.length, filterKey)

  const toggleExpand = (ref: string) =>
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(ref)) n.delete(ref)
      else n.add(ref)
      return n
    })

  // ── Summary ──
  const summary = useMemo(() => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const month = entries.filter((e) => new Date(e.date).getTime() >= monthStart)
    const itemTotals = new Map<string, number>()
    month.forEach((e) => e.lines.forEach((l) => {
      itemTotals.set(l.itemName, (itemTotals.get(l.itemName) ?? 0) + Math.abs(l.value))
    }))
    const top = [...itemTotals.entries()].sort((a, b) => b[1] - a[1])[0]
    return {
      monthValue: month.reduce((s, e) => s + e.totalValue, 0),
      monthEntries: month.length,
      topItem: top ? top[0] : '—',
      monthPos: month.filter((e) => e.source === 'pos').length,
    }
  }, [entries])

  // ── Mutation: manual consumption posting ──
  const saveMutation = useMutation({
    mutationFn: async (body: ConsumptionForm) =>
      apiFetch<{ entry: ConsumptionEntry }>('/api/inventory/consumption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: ({ entry }) => {
      void queryClient.invalidateQueries({ queryKey: ['consumption', pid] })
      void queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      void queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      toast.success(`Consumption ${entry.reference} posted — stock deducted`)
      setForm(EMPTY_CONSUMPTION_FORM)
      setTouched(false)
      setMode('list')
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to post consumption'),
  })

  // ── Form helpers ──
  const updateLine = (idx: number, patch: Partial<typeof EMPTY_LINE>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }))
  const addLine = () => setForm((f) => ({ ...f, lines: [...f.lines, { ...EMPTY_LINE }] }))
  const removeLine = (idx: number) =>
    setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, i) => i !== idx) : f.lines }))

  const estValue = useMemo(
    () => form.lines.reduce((s, l) => {
      const item = itemById.get(l.inventoryItemId)
      return s + (Number(l.quantity) || 0) * (item?.unitCost ?? 0)
    }, 0),
    [form.lines, itemById],
  )

  const linesInvalid = form.lines.length === 0 || form.lines.some((l) => {
    const item = itemById.get(l.inventoryItemId)
    const qty = Number(l.quantity) || 0
    return !l.inventoryItemId || qty <= 0 || (item ? qty > item.currentStock : false)
  })

  const submit = () => {
    setTouched(true)
    if (linesInvalid) {
      toast.error('Complete every line — quantity must be greater than 0 and within stock')
      return
    }
    saveMutation.mutate(form)
  }

  // ═════════════════════════════════════════════════════════
  // FORM — manual consumption posting
  // ═════════════════════════════════════════════════════════
  if (mode === 'form') {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setMode('list')}>
              <ArrowLeft className="size-3.5" /> Consumption
            </Button>
            <div>
              <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Add Consumption</h1>
              <p className="text-xs text-muted-foreground">Post stock issued to a department — every line deducts inventory</p>
            </div>
          </div>
          <Badge variant="outline" className="text-[11px] w-fit">Manual Posting</Badge>
        </div>

        <div className="grid gap-2 lg:grid-cols-3">
          <div className="space-y-2 lg:col-span-2">
            <Card className="p-2.5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Entry Details</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Department *</Label>
                  <Select value={form.department} onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}>
                    <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Department"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DEPARTMENTS.map((d) => (
                        <SelectItem key={d} value={d} className="text-xs">{d}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Date *</Label>
                  <Input
                    type="date" className="h-8 text-xs"
                    value={form.date}
                    onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Reason / Notes</Label>
                  <Textarea
                    placeholder="e.g., Daily kitchen issue for breakfast prep"
                    className="min-h-[52px] text-xs" rows={2}
                    value={form.notes}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  />
                </div>
              </div>
            </Card>

            <Card className="p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items Consumed</h3>
                <Badge variant="secondary" className="text-[11px]">{form.lines.length} line{form.lines.length !== 1 ? 's' : ''}</Badge>
              </div>

              <div className="hidden sm:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Inventory Item</TableHead>
                      <TableHead className="w-[110px] text-xs">Qty</TableHead>
                      <TableHead className="w-[110px] text-xs">Available</TableHead>
                      <TableHead className="w-[110px] text-right text-xs">Est. Value</TableHead>
                      <TableHead className="w-[40px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {form.lines.map((line, idx) => {
                      const item = itemById.get(line.inventoryItemId)
                      const qty = Number(line.quantity) || 0
                      const over = item ? qty > item.currentStock : false
                      const bad = touched && (!line.inventoryItemId || qty <= 0)
                      return (
                        <TableRow key={idx} className={cn((bad || (touched && over)) && 'bg-red-50/50 dark:bg-red-950/20')}>
                          <TableCell>
                            <Select value={line.inventoryItemId || undefined} onValueChange={(v) => updateLine(idx, { inventoryItemId: v })}>
                              <SelectTrigger size="sm" className="h-7 w-full min-w-[180px] text-xs" aria-label={`Item for line ${idx + 1}`}>
                                <SelectValue placeholder="Select item…" />
                              </SelectTrigger>
                              <SelectContent>
                                {inventoryItems.map((i) => (
                                  <SelectItem key={i.id} value={i.id} className="text-xs">
                                    {i.name} <span className="text-muted-foreground">· {i.currentStock} {i.unit} in stock</span>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number" min={0} step={0.01} className="h-7 text-xs"
                              value={line.quantity || ''}
                              onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                            />
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {item ? `${item.currentStock} ${item.unit}` : '—'}
                          </TableCell>
                          <TableCell className="text-right text-xs font-medium">
                            {formatNPR(qty * (item?.unitCost ?? 0))}
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost" size="icon" className="size-7 text-red-500 hover:text-red-600"
                              onClick={() => removeLine(idx)} disabled={form.lines.length <= 1} aria-label="Remove line"
                            >
                              <MinusCircle className="size-3.5" />
                            </Button>
                          </TableCell>
                          {touched && over && item && (
                            <TableCell colSpan={5} className="pt-0">
                              <FieldError>Only {item.currentStock} {item.unit} of {item.name} in stock</FieldError>
                            </TableCell>
                          )}
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile cards */}
              <div className="space-y-2 sm:hidden">
                {form.lines.map((line, idx) => {
                  const item = itemById.get(line.inventoryItemId)
                  const qty = Number(line.quantity) || 0
                  const over = item ? qty > item.currentStock : false
                  return (
                    <div key={idx} className="space-y-2 rounded-lg border border-border p-2.5">
                      <div className="flex items-center gap-2">
                        <Select value={line.inventoryItemId || undefined} onValueChange={(v) => updateLine(idx, { inventoryItemId: v })}>
                          <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label={`Item for line ${idx + 1}`}>
                            <SelectValue placeholder="Select item…" />
                          </SelectTrigger>
                          <SelectContent>
                            {inventoryItems.map((i) => (
                              <SelectItem key={i.id} value={i.id} className="text-xs">{i.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button variant="ghost" size="icon" className="size-7 shrink-0 text-red-500" onClick={() => removeLine(idx)} disabled={form.lines.length <= 1} aria-label="Remove line">
                          <MinusCircle className="size-3.5" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Qty</Label>
                          <Input type="number" min={0} step={0.01} className="h-7 text-xs" value={line.quantity || ''} onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })} />
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Available</Label>
                          <p className="pt-1.5 text-xs">{item ? `${item.currentStock} ${item.unit}` : '—'}</p>
                        </div>
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Est. Value</Label>
                          <p className="pt-1.5 text-xs font-semibold">{formatNPR(qty * (item?.unitCost ?? 0))}</p>
                        </div>
                      </div>
                      {touched && over && item && <FieldError>Only {item.currentStock} {item.unit} of {item.name} in stock</FieldError>}
                    </div>
                  )
                })}
              </div>

              <Button variant="outline" size="sm" className="mt-2 h-7 gap-1 text-xs" onClick={addLine}>
                <Plus className="size-3.5" /> Add Item Line
              </Button>
              {touched && linesInvalid && (
                <p className="mt-2"><FieldError>Every line needs an item, a quantity &gt; 0, and stock to cover it</FieldError></p>
              )}
            </Card>
          </div>

          {/* Summary + save */}
          <div className="space-y-2">
            <Card className="p-3 lg:sticky lg:top-2">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Entry Summary</h3>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Department</span>
                  <span className="font-medium">{form.department}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Lines</span>
                  <span className="font-medium">{form.lines.length}</span>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2.5">
                  <span className="text-xs font-semibold">Est. Consumption Value</span>
                  <span className="text-base font-bold text-orange-600">{formatNPR(estValue)}</span>
                </div>
                <p className="rounded-md bg-orange-50 p-2 text-[11px] leading-snug text-orange-800 dark:bg-orange-950/50 dark:text-orange-300">
                  On save, stock is deducted for every line and a consumption entry is posted to
                  the ledger. POS sales post here automatically.
                </p>
                <div className="flex flex-col gap-2">
                  <Button className="w-full gap-1" disabled={saveMutation.isPending} onClick={submit}>
                    {saveMutation.isPending ? 'Posting…' : (<><CheckCircle2 className="size-4" /> Post Consumption</>)}
                  </Button>
                  <Button variant="outline" className="w-full" onClick={() => setMode('list')} disabled={saveMutation.isPending}>
                    Cancel
                  </Button>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>
    )
  }

  // ═════════════════════════════════════════════════════════
  // LIST — unified consumption ledger
  // ═════════════════════════════════════════════════════════
  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Consumption</h1>
          <p className="text-xs text-muted-foreground">Stock consumed per department — manual postings plus auto posts from POS sales</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">{entries.length} entr{entries.length !== 1 ? 'ies' : 'y'}</Badge>
          <ExportButton
            filename="consumption"
            headers={['Reference', 'Date', 'Source', 'Type', 'Department', 'Lines', 'Total Qty', 'Total Value', 'Notes']}
            rows={sortedEntries.map((e) => [
              e.reference,
              new Date(e.date).toLocaleDateString('en-GB'),
              e.source, e.type, e.department,
              e.lines.length,
              e.lines.map((l) => `${l.itemName}: ${l.quantity}${l.unit ? ` ${l.unit}` : ''}`).join('; '),
              e.totalValue,
              e.notes,
            ])}
          />
          <Button className="gap-1" onClick={() => { setForm(EMPTY_CONSUMPTION_FORM); setTouched(false); setMode('form') }}>
            <Plus className="h-4 w-4" /> Add Consumption
          </Button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <TrendingDown className="h-5 w-5 text-orange-600" />
            <div>
              <p className="text-xs text-muted-foreground">This Month Value</p>
              <p className="text-lg font-bold">{formatNPR(summary.monthValue)}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <ClipboardMinus className="h-5 w-5 text-cyan-600" />
            <div>
              <p className="text-xs text-muted-foreground">This Month Entries</p>
              <p className="text-lg font-bold">{summary.monthEntries}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-red-600" />
            <div>
              <p className="text-xs text-muted-foreground">Top Item This Month</p>
              <p className="truncate text-sm font-bold" title={summary.topItem}>{summary.topItem}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="h-5 w-5 text-teal-600" />
            <div>
              <p className="text-xs text-muted-foreground">POS Auto Posts (Month)</p>
              <p className="text-lg font-bold">{summary.monthPos}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search reference, item, department…"
            className={cn('h-7 text-xs pl-9', searchInput && 'pr-7')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          {searchInput && (
            <button
              type="button"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <Select value={filterSource || 'all-src'} onValueChange={(v) => setFilterSource(v === 'all-src' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[150px] text-xs" aria-label="Filter by source">
            <SelectValue placeholder="All Sources" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-src" className="text-xs">All Sources</SelectItem>
            <SelectItem value="manual" className="text-xs">Manual</SelectItem>
            <SelectItem value="pos" className="text-xs">Auto · POS Sale</SelectItem>
            <SelectItem value="adjustment" className="text-xs">Adjustments</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterDept || 'all-dept'} onValueChange={(v) => setFilterDept(v === 'all-dept' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[130px] text-xs" aria-label="Filter by department">
            <SelectValue placeholder="All Departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-dept" className="text-xs">All Departments</SelectItem>
            {DEPARTMENTS.map((d) => (
              <SelectItem key={d} value={d} className="text-xs">{d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input type="date" className="h-7 w-[130px] text-xs" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
        <Input type="date" className="h-7 w-[130px] text-xs" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
      </div>

      {/* Active filter chips */}
      {(searchQuery || filterSource || filterDept || dateFrom || dateTo) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterSource && <FilterChip label={`Source: ${SOURCE_META[filterSource]?.label ?? filterSource}`} onClear={() => setFilterSource('')} />}
          {filterDept && <FilterChip label={`Dept: ${filterDept}`} onClear={() => setFilterDept('')} />}
          {(dateFrom || dateTo) && <FilterChip label={`${dateFrom || '…'} → ${dateTo || '…'}`} onClear={() => { setDateFrom(''); setDateTo('') }} />}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (filterSource ? 1 : 0) + (filterDept ? 1 : 0) + ((dateFrom || dateTo) ? 1 : 0)}
            onClear={() => { setSearchInput(''); setFilterSource(''); setFilterDept(''); setDateFrom(''); setDateTo('') }}
          />
        </div>
      ) : null}

      {/* Ledger table */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table scrollClassName="max-h-[500px] overflow-y-auto">
            <SortProvider value={sort}>
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <TableHead className="w-[36px]" />
                  <SortHeader k="reference">Reference</SortHeader>
                  <SortHeader k="date">Date</SortHeader>
                  <SortHeader k="source" className="hidden sm:table-cell">Source</SortHeader>
                  <SortHeader k="department" className="hidden md:table-cell">Department</SortHeader>
                  <SortHeader k="lines" align="center">Items</SortHeader>
                  <SortHeader k="totalValue" align="right">Value</SortHeader>
                  <TableHead className="w-[60px] text-center">Details</TableHead>
                </TableRow>
              </TableHeader>
            </SortProvider>
            <TableBody>
              {isError ? (
                <TableRow>
                  <TableCell colSpan={8}>
                    <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload consumption" />
                  </TableCell>
                </TableRow>
              ) : isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-4">
                    <LoadingState variant="table" rows={8} columns={6} />
                  </TableCell>
                </TableRow>
              ) : filteredEntries.length === 0 ? (
                (searchQuery || filterSource || filterDept || dateFrom || dateTo) ? (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <NoResultsState
                        query={searchQuery || undefined}
                        searchLabel="consumption entries"
                        onClear={() => { setSearchInput(''); setFilterSource(''); setFilterDept(''); setDateFrom(''); setDateTo('') }}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <EmptyState
                        icon={TrendingDown}
                        title="No consumption recorded yet"
                        description="Post a manual consumption entry, or sell recipe-linked POS items — deductions land here automatically."
                        action={
                          <Button size="sm" className="gap-1" onClick={() => setMode('form')}>
                            <Plus className="h-3.5 w-3.5" /> Add Consumption
                          </Button>
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              ) : (
                pg.slice(sortedEntries).map((entry) => {
                  const meta = SOURCE_META[entry.source] ?? SOURCE_META.adjustment
                  const SrcIcon = meta.icon
                  const isOpen = expanded.has(entry.reference)
                  return (
                    <React.Fragment key={entry.reference}>
                      <TableRow className="cursor-pointer hover:bg-muted/50" onClick={() => toggleExpand(entry.reference)}>
                        <TableCell className="text-muted-foreground">
                          {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                        </TableCell>
                        <TableCell>
                          <p className="font-medium">{entry.reference}</p>
                          <p className="text-[10px] capitalize text-muted-foreground">{entry.type.replace('-', ' ')}</p>
                        </TableCell>
                        <TableCell className="text-xs">
                          {new Date(entry.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <Badge variant="outline" className={cn('gap-1 text-[11px]', meta.cls)}>
                            <SrcIcon className="size-3" /> {meta.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-xs">{entry.department || '—'}</TableCell>
                        <TableCell className="text-center text-xs">{entry.lines.length}</TableCell>
                        <TableCell className="text-right text-xs font-semibold text-orange-600">{formatNPR(entry.totalValue)}</TableCell>
                        <TableCell className="text-center">
                          <Button
                            variant="ghost" size="icon" className="size-7"
                            onClick={(e) => { e.stopPropagation(); setViewEntry(entry) }}
                            aria-label={`View ${entry.reference}`}
                            title="View lines"
                          >
                            <Search className="size-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="bg-muted/30 hover:bg-muted/30">
                          <TableCell colSpan={8} className="p-0">
                            <div className="px-4 py-2">
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left text-muted-foreground">
                                      <th className="py-1 pr-3 font-medium">Item</th>
                                      <th className="py-1 pr-3 text-right font-medium">Qty</th>
                                      <th className="py-1 pr-3 text-right font-medium">Unit Cost</th>
                                      <th className="py-1 text-right font-medium">Value</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {entry.lines.map((l, i) => (
                                      <tr key={i} className="border-t border-border/60">
                                        <td className="py-1.5 pr-3">{l.itemName}</td>
                                        <td className="py-1.5 pr-3 text-right">{l.quantity} {l.unit ?? ''}</td>
                                        <td className="py-1.5 pr-3 text-right">{formatNPR(l.unitCost)}</td>
                                        <td className="py-1.5 text-right font-medium">{formatNPR(l.value)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              {entry.notes && (
                                <p className="mt-1.5 text-[11px] text-muted-foreground">Note: {entry.notes}</p>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </TableBody>
          </Table>
          {!isLoading && !isError && sortedEntries.length > 0 && (
            <PaginationBar
              page={pg.page} pageSize={pg.pageSize} total={sortedEntries.length}
              onPage={pg.onPage} onPageSize={pg.onPageSize} label="entries"
            />
          )}
        </CardContent>
      </Card>

      {/* View entry dialog */}
      <Dialog open={!!viewEntry} onOpenChange={(o) => !o && setViewEntry(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {viewEntry?.reference}
              {viewEntry && (
                <Badge variant="outline" className={cn('text-[11px]', (SOURCE_META[viewEntry.source] ?? SOURCE_META.adjustment).cls)}>
                  {(SOURCE_META[viewEntry.source] ?? SOURCE_META.adjustment).label}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {viewEntry && new Date(viewEntry.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
              {viewEntry?.department ? ` · ${viewEntry.department}` : ''}
            </DialogDescription>
          </DialogHeader>
          {viewEntry && (
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Item</TableHead>
                    <TableHead className="text-right text-xs">Qty</TableHead>
                    <TableHead className="text-right text-xs">Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {viewEntry.lines.map((l, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-xs">{l.itemName}</TableCell>
                      <TableCell className="text-right text-xs">{l.quantity} {l.unit ?? ''}</TableCell>
                      <TableCell className="text-right text-xs font-medium">{formatNPR(l.value)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="text-xs font-bold">Total</TableCell>
                    <TableCell />
                    <TableCell className="text-right text-xs font-bold text-orange-600">{formatNPR(viewEntry.totalValue)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
          {viewEntry?.notes && (
            <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">Note: {viewEntry.notes}</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
