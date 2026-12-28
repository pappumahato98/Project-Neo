'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, AlertCircle, Plus, Search, X,
  Package, Undo2, Ban, History,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'

// ── Types ────────────────────────────────────────────────────
interface InventoryItem {
  id: string
  name: string
  category: string
  unit: string
  currentStock: number
  location?: string | null
}

interface StockMovement {
  id: string
  inventoryItemId: string
  type: string
  quantity: number
  reference?: string | null
  notes?: string | null
  createdAt: string
  inventoryItem?: {
    id: string
    name: string
    category: string
    unit: string
  }
}

/** Adjustment-family movement types — the ones written by this view. */
const ADJ_FAMILY = ['receive', 'issue', 'write-off', 'correction', 'transfer', 'adjustment']

const TYPE_META: Record<string, { label: string; icon: typeof ArrowDown; badge: string }> = {
  receive: { label: 'Receive', icon: ArrowDown, badge: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300' },
  purchase: { label: 'Purchase', icon: Package, badge: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300' },
  issue: { label: 'Issue', icon: ArrowUp, badge: 'border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300' },
  'write-off': { label: 'Write-Off', icon: AlertCircle, badge: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300' },
  correction: { label: 'Correction', icon: ArrowUpDown, badge: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  adjustment: { label: 'Adjustment', icon: ArrowUpDown, badge: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  transfer: { label: 'Transfer', icon: ArrowRight, badge: 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' },
  sale: { label: 'Sale', icon: Package, badge: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300' },
  return: { label: 'Return', icon: Undo2, badge: 'border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-300' },
  void: { label: 'Void', icon: Ban, badge: 'border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-300' },
}

const TYPE_FILTER_OPTIONS = [
  { value: 'adjustments', label: 'All Adjustments' },
  { value: '', label: 'All Activity' },
  ...Object.keys(TYPE_META).map((t) => ({ value: t, label: TYPE_META[t].label })),
]

const NEW_ADJ_TYPES = [
  { value: 'receive', label: 'Receive Stock', hint: 'Stock IN without a purchase order' },
  { value: 'issue', label: 'Issue Stock', hint: 'Stock OUT to a department / outlet' },
  { value: 'write-off', label: 'Write-Off', hint: 'Damaged, expired or lost stock' },
  { value: 'correction', label: 'Correction', hint: 'Set stock to the counted level' },
  { value: 'transfer', label: 'Transfer', hint: 'Move stock to another location' },
] as const

type NewAdjType = (typeof NEW_ADJ_TYPES)[number]['value']

const EMPTY_FORM = {
  itemId: '',
  type: 'receive' as NewAdjType,
  quantity: 0,
  destination: '',
  reason: '',
}

type AdjForm = typeof EMPTY_FORM

const dayKey = (iso: string) => new Date(iso).toDateString()

// ── Component ────────────────────────────────────────────────
export function StockAdjustmentsView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // ── Toolbar state (search is debounced) ──────────────────────
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterType, setFilterType] = useState('adjustments')
  const [filterItem, setFilterItem] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  // ── Dialog state ──────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<AdjForm>(EMPTY_FORM)
  const [touched, setTouched] = useState(false)

  // ── Queries ─────────────────────────────────────────────────
  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: InventoryItem[] }>('/api/inventory'),
  })
  const inventoryItems = inventoryData?.items || []

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['stock-movements', pid],
    queryFn: () => apiFetch<{ movements: StockMovement[]; total: number }>(
      '/api/inventory/movements?pageSize=500',
    ),
  })

  const allMovements = useMemo(() => data?.movements ?? [], [data])

  // ── Filter / sort / paginate (client-side, like the module's other views) ──
  const selectedItemObj = inventoryItems.find((i) => i.id === filterItem)
  const filterKey = `${searchQuery}|${filterType}|${filterItem}|${dateFrom}|${dateTo}`

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null
    return allMovements.filter((m) => {
      if (filterType === 'adjustments' && !ADJ_FAMILY.includes(m.type)) return false
      if (filterType && filterType !== 'adjustments' && m.type !== filterType) return false
      if (filterItem && m.inventoryItemId !== filterItem) return false
      const ts = new Date(m.createdAt).getTime()
      if (fromTs != null && ts < fromTs) return false
      if (toTs != null && ts > toTs) return false
      if (!q) return true
      const hay = [
        m.inventoryItem?.name ?? '',
        m.inventoryItem?.category ?? '',
        m.type,
        m.notes ?? '',
        m.reference ?? '',
      ].join(' ').toLowerCase()
      return hay.includes(q)
    })
  }, [allMovements, searchQuery, filterType, filterItem, dateFrom, dateTo])

  const sort = useTableSort('createdAt', 'desc')
  const sorted = useMemo(
    () =>
      sortRows(filtered, sort.sortKey, sort.sortDir, (m, k) => {
        switch (k) {
          case 'item': return m.inventoryItem?.name
          case 'type': return m.type
          case 'quantity': return m.quantity
          case 'reference': return m.reference
          case 'createdAt': return new Date(m.createdAt).getTime()
          default: return (m as unknown as Record<string, unknown>)[k]
        }
      }),
    [filtered, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sorted.length, filterKey)

  // ── Summary stats (real data — adjustment family, last 7 days) ──
  const stats = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400000
    const family = allMovements.filter(
      (m) => ADJ_FAMILY.includes(m.type) && new Date(m.createdAt).getTime() >= weekAgo,
    )
    const todayStr = new Date().toDateString()
    return {
      today: allMovements.filter((m) => ADJ_FAMILY.includes(m.type) && dayKey(m.createdAt) === todayStr).length,
      netAdjusted: family.reduce((s, m) => s + m.quantity, 0),
      received: family.filter((m) => m.type === 'receive' || m.type === 'adjustment').reduce((s, m) => s + Math.max(0, m.quantity), 0),
      writtenOff: family.filter((m) => m.type === 'write-off').reduce((s, m) => s + Math.abs(Math.min(0, m.quantity)), 0),
    }
  }, [allMovements])

  // ── Mutations ───────────────────────────────────────────────
  const adjustmentMutation = useMutation({
    mutationFn: async (f: AdjForm) => {
      const item = inventoryItems.find((i) => i.id === f.itemId)
      if (!item) throw new Error('Item not found')

      let qty = 0
      let notes = f.reason.trim()
      if (f.type === 'receive') qty = Math.abs(f.quantity)
      else if (f.type === 'issue' || f.type === 'write-off') qty = -Math.abs(f.quantity)
      else if (f.type === 'correction') qty = Math.abs(f.quantity) - item.currentStock
      // transfer → qty 0 (location move, recorded in notes)

      if (f.type === 'transfer') {
        // Move the item's storage location first
        await apiFetch(`/api/inventory/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ location: f.destination.trim() }),
        })
        notes = `${f.reason.trim()} — moved from ${item.location || '—'} to ${f.destination.trim()} (${Math.abs(f.quantity)} ${item.unit})`
      }

      return apiFetch('/api/inventory/movements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inventoryItemId: f.itemId,
          type: f.type,
          quantity: qty,
          notes,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stock-movements', pid] })
      queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success('Stock adjustment recorded')
      setCreateOpen(false)
      setForm(EMPTY_FORM)
      setTouched(false)
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Failed to adjust stock'),
  })

  // ── Dialog helpers ──────────────────────────────────────────
  const formItem = inventoryItems.find((i) => i.id === form.itemId)
  const qty = Math.abs(form.quantity)
  let delta = 0
  if (form.type === 'receive') delta = qty
  else if (form.type === 'issue' || form.type === 'write-off') delta = -qty
  else if (form.type === 'correction') delta = formItem ? qty - formItem.currentStock : 0

  const itemError = !form.itemId ? 'Select an inventory item' : ''
  const qtyError =
    !form.quantity || form.quantity < 0
      ? 'Enter a quantity'
      : (form.type === 'issue' || form.type === 'write-off') && formItem && qty > formItem.currentStock
        ? `Only ${formItem.currentStock} ${formItem.unit} in stock`
        : ''
  const destError = form.type === 'transfer' && !form.destination.trim() ? 'Destination location is required' : ''
  const reasonError = !form.reason.trim() ? 'A reason is required for the audit trail' : ''
  const formHasErrors = !!(itemError || qtyError || destError || reasonError)

  const existingLocations = [...new Set(inventoryItems.map((i) => i.location).filter(Boolean))] as string[]
  const activeFilterCount =
    (searchQuery ? 1 : 0) +
    (filterType ? 1 : 0) +
    (filterItem ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0)

  const clearAllFilters = () => {
    setSearchInput('')
    setFilterType('adjustments')
    setFilterItem('')
    setDateFrom('')
    setDateTo('')
  }

  const typeOf = (m: StockMovement) => TYPE_META[m.type] ?? {
    label: m.type, icon: ArrowUpDown,
    badge: 'border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300',
  }

  const csvRows = sorted.map((m) => [
    new Date(m.createdAt).toLocaleString('en-GB'),
    m.inventoryItem?.name ?? '',
    m.inventoryItem?.category ?? '',
    m.inventoryItem?.unit ?? '',
    typeOf(m).label,
    m.quantity,
    m.reference ?? '',
    m.notes ?? '',
  ])

  // ── Render ──────────────────────────────────────────────────
  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Stock Adjustments</h1>
          <p className="text-xs text-muted-foreground">Every stock movement — adjustments, receipts, issues, write-offs &amp; transfers</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">{data?.total ?? 0} movements</Badge>
          <Button className="gap-1" onClick={() => { setForm(EMPTY_FORM); setTouched(false); setCreateOpen(true) }}>
            <Plus className="h-4 w-4" />
            New Adjustment
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-100 dark:bg-cyan-950">
              <ArrowUpDown className="h-5 w-5 text-cyan-700 dark:text-cyan-400" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Adjustments Today</p>
              <p className="text-lg font-bold">{stats.today}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <History className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Net Adjusted (7d)</p>
              <p className={cn('text-lg font-bold', stats.netAdjusted < 0 ? 'text-red-600' : 'text-green-600')}>
                {stats.netAdjusted > 0 ? '+' : ''}{stats.netAdjusted}
              </p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <ArrowDown className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Received (7d)</p>
              <p className="text-lg font-bold text-green-600">+{stats.received}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
              <AlertCircle className="h-5 w-5 text-red-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Written Off (7d)</p>
              <p className="text-lg font-bold text-red-600">−{stats.writtenOff}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Toolbar: search + type + item + date range + export */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search item, reason, reference..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={cn('h-7 text-xs pl-9', searchInput && 'pr-7')}
          />
          {searchInput && (
            <button
              type="button" aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchInput('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>

        <Select value={filterType || 'all-activity'} onValueChange={(v) => setFilterType(v === 'all-activity' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[150px] text-xs" aria-label="Filter by type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPE_FILTER_OPTIONS.map((t) => (
              <SelectItem key={t.value || 'all-activity'} value={t.value || 'all-activity'} className="text-xs">
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={filterItem || 'all-items'} onValueChange={(v) => setFilterItem(v === 'all-items' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[160px] text-xs" aria-label="Filter by item">
            <SelectValue placeholder={filterItem ? undefined : 'All Items'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-items" className="text-xs">All Items</SelectItem>
            {inventoryItems.slice(0, 200).map((i) => (
              <SelectItem key={i.id} value={i.id} className="text-xs">{i.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          className="h-7 w-[135px] text-xs"
        />
        <span className="text-xs text-muted-foreground">→</span>
        <Input
          type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          className="h-7 w-[135px] text-xs"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => { setDateFrom(new Date().toISOString().slice(0, 10)); setDateTo(new Date().toISOString().slice(0, 10)) }}
          >
            Today
          </Button>
          <Button
            variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => { setDateFrom(new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)); setDateTo('') }}
          >
            Last 7d
          </Button>
          <ExportButton
            filename="stock-adjustments" label="Export CSV"
            headers={['Date', 'Item', 'Category', 'Unit', 'Type', 'Quantity', 'Reference', 'Notes']}
            rows={csvRows}
          />
        </div>
      </div>

      {/* Active filter chips */}
      {(activeFilterCount > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterType && (
            <FilterChip
              label={`Type: ${TYPE_FILTER_OPTIONS.find((t) => t.value === filterType)?.label ?? filterType}`}
              onClear={() => setFilterType('adjustments')}
            />
          )}
          {selectedItemObj && <FilterChip label={`Item: ${selectedItemObj.name}`} onClear={() => setFilterItem('')} />}
          {(dateFrom || dateTo) && (
            <FilterChip
              label={`${dateFrom || '…'} → ${dateTo || '…'}`}
              onClear={() => { setDateFrom(''); setDateTo('') }}
            />
          )}
          <ClearFiltersButton count={activeFilterCount} onClear={clearAllFilters} />
        </div>
      )}

      {/* Movement ledger table */}
      {!isLoading && !isError && filtered.length === 0 ? (
        <Card className="py-0">
          <CardContent className="p-6">
            {activeFilterCount > 0 ? (
              <NoResultsState
                query={searchQuery || undefined}
                searchLabel="movements"
                filterNote="Try widening the type, item or date filters"
                onClear={clearAllFilters}
              />
            ) : (
              <EmptyState
                size="sm"
                icon={ArrowUpDown}
                title="No stock movements yet"
                description="Adjustments, receipts and write-offs will appear here as you record them."
                action={
                  <Button size="sm" className="gap-1" onClick={() => setCreateOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    New Adjustment
                  </Button>
                }
              />
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="p-0">
            <Table scrollClassName="max-h-[500px] overflow-y-auto">
              <SortProvider value={sort}>
                <TableHeader className="sticky top-0 z-10">
                  <TableRow>
                    <SortHeader k="createdAt">Date</SortHeader>
                    <SortHeader k="item">Item</SortHeader>
                    <TableHead className="hidden md:table-cell">Category</TableHead>
                    <SortHeader k="type">Type</SortHeader>
                    <SortHeader k="quantity" align="right">Quantity</SortHeader>
                    <TableHead className="hidden lg:table-cell">Reference</TableHead>
                    <TableHead className="hidden md:table-cell">Notes</TableHead>
                  </TableRow>
                </TableHeader>
              </SortProvider>
              <TableBody>
                {isError ? (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <ErrorState
                        message={(error as Error)?.message}
                        onRetry={() => void refetch()}
                        retryLabel="Reload movements"
                      />
                    </TableCell>
                  </TableRow>
                ) : isLoading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-4">
                      <LoadingState variant="table" rows={8} columns={5} />
                    </TableCell>
                  </TableRow>
                ) : (
                  pg.slice(sorted).map((m) => {
                    const meta = typeOf(m)
                    const TypeIcon = meta.icon
                    return (
                      <TableRow key={m.id}>
                        <TableCell className="text-xs whitespace-nowrap">
                          {new Date(m.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                          <span className="text-muted-foreground ml-1">
                            {new Date(m.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </TableCell>
                        <TableCell className="font-medium text-xs">
                          {m.inventoryItem?.name ?? 'Unknown item'}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-xs">{m.inventoryItem?.category ?? '—'}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn('gap-1', meta.badge)}>
                            <TypeIcon className="h-3 w-3" />
                            <span className="text-xs">{meta.label}</span>
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          <span className={cn(m.quantity > 0 && 'text-green-600', m.quantity < 0 && 'text-red-600')}>
                            {m.quantity > 0 ? '+' : ''}{m.quantity}
                          </span>
                          {m.inventoryItem?.unit && (
                            <span className="text-muted-foreground ml-1 text-xs">{m.inventoryItem.unit}</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-xs font-mono max-w-[120px] truncate">
                          {m.reference ? (m.reference.startsWith('GRN') || m.reference.startsWith('PO') ? m.reference : `#${m.reference.slice(-8)}`) : '—'}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-xs text-muted-foreground max-w-[220px] truncate" title={m.notes ?? undefined}>
                          {m.notes || '—'}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
            {!isLoading && !isError && filtered.length > 0 && (
              <PaginationBar
                page={pg.page}
                pageSize={pg.pageSize}
                total={sorted.length}
                onPage={pg.onPage}
                onPageSize={pg.onPageSize}
                label="movements"
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Create Adjustment Dialog ──────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Stock Adjustment</DialogTitle>
            <DialogDescription>
              Records a movement in the stock ledger and updates the item&apos;s stock level.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Item *</Label>
              <Select value={form.itemId} onValueChange={(v) => setForm((f) => ({ ...f, itemId: v }))}>
                <SelectTrigger>
                  <SelectValue placeholder="Select inventory item" />
                </SelectTrigger>
                <SelectContent>
                  {inventoryItems.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name} · {item.currentStock} {item.unit}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {touched && <FieldError>{itemError}</FieldError>}
            </div>

            <div className="space-y-2">
              <Label>Adjustment Type *</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v as NewAdjType }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NEW_ADJ_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {NEW_ADJ_TYPES.find((t) => t.value === form.type)?.hint}
              </p>
            </div>

            {form.type === 'transfer' ? (
              <div className="space-y-2">
                <Label>Quantity *</Label>
                <Input
                  inputMode="numeric" type="number" min="1"
                  value={form.quantity || ''}
                  onChange={(e) => setForm((f) => ({ ...f, quantity: Math.abs(Number(e.target.value)) }))}
                  placeholder="Quantity moved"
                />
                {touched && <FieldError>{qtyError}</FieldError>}
                <div className="space-y-2">
                  <Label>Destination Location *</Label>
                  <Input
                    placeholder="e.g., Main Store → Kitchen Store"
                    list="adj-locations"
                    value={form.destination}
                    onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))}
                  />
                  <datalist id="adj-locations">
                    {existingLocations.map((l) => <option key={l} value={l} />)}
                  </datalist>
                  {touched && <FieldError>{destError}</FieldError>}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Label>{form.type === 'correction' ? 'Counted Stock Level *' : 'Quantity *'}</Label>
                <Input
                  inputMode="numeric" type="number" min="0"
                  value={form.quantity || ''}
                  onChange={(e) => setForm((f) => ({ ...f, quantity: Math.abs(Number(e.target.value)) }))}
                  placeholder={form.type === 'correction' ? 'New stock level after counting' : 'Enter quantity'}
                />
                {touched && <FieldError>{qtyError}</FieldError>}
              </div>
            )}

            {/* Live before/after preview — shows exactly what will happen */}
            {formItem && form.quantity > 0 && (
              <div className="rounded-lg border border-cyan-200 bg-cyan-50/60 p-3 text-xs dark:border-cyan-900 dark:bg-cyan-950/40">
                {form.type === 'transfer' ? (
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{formItem.name}</span>
                    <span className="text-muted-foreground">moves</span>
                    <span className="font-semibold">{qty} {formItem.unit}</span>
                    <span className="text-muted-foreground">from</span>
                    <span className="font-medium">{formItem.location || '—'}</span>
                    <ArrowRight className="size-3" />
                    <span className="font-semibold">{form.destination || '?'}</span>
                  </p>
                ) : (
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{formItem.name}:</span>
                    <span>{formItem.currentStock} {formItem.unit}</span>
                    <ArrowRight className="size-3" />
                    <span className="font-semibold">{formItem.currentStock + delta} {formItem.unit}</span>
                    <Badge variant="outline" className={cn('h-5', delta > 0 ? 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300' : delta < 0 ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300' : '')}>
                      {delta > 0 ? `+${delta}` : delta}
                    </Badge>
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label>Reason *</Label>
              <Textarea
                placeholder="Reason for this adjustment (audit trail)..."
                value={form.reason}
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                rows={3}
              />
              {touched && <FieldError>{reasonError}</FieldError>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setTouched(true)
                if (!formHasErrors) adjustmentMutation.mutate(form)
              }}
              disabled={adjustmentMutation.isPending}
            >
              {adjustmentMutation.isPending ? 'Recording...' : 'Apply Adjustment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
