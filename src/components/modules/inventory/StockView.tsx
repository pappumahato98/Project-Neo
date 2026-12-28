'use client'

import { toast } from 'sonner'
import { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Progress } from '@/components/ui/progress'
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
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Search, AlertTriangle, Package, DollarSign, Plus, Pencil, Trash2, X, History, ScanBarcode, Boxes } from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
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
  reorderPoint: number
  unitCost: number
  supplier?: string
  location?: string
  minStock: number
  maxStock: number
  barcode?: string | null
  active: boolean
}

interface StockMovement {
  id: string
  inventoryItemId: string
  type: string
  quantity: number
  reference?: string
  notes?: string
  createdAt: string
  inventoryItem?: {
    id: string
    name: string
    category: string
    unit: string
  }
}

const UNITS = ['pcs', 'kg', 'ltr', 'mtr', 'box', 'pack', 'set']

const EMPTY_FORM = {
  name: '',
  category: '',
  unit: 'pcs',
  currentStock: 0,
  reorderPoint: 0,
  minStock: 0,
  maxStock: 0,
  unitCost: 0,
  supplier: '',
  location: '',
  barcode: '',
  active: true,
}

type ItemForm = typeof EMPTY_FORM

// ── API helpers ──────────────────────────────────────────────
function fetchInventory() {
  return apiFetch('/api/inventory')
}

const stockStatusOf = (item: InventoryItem): 'low' | 'warning' | 'good' =>
  item.currentStock <= item.reorderPoint ? 'low' : item.currentStock <= item.minStock * 1.5 ? 'warning' : 'good'

// ── Component ────────────────────────────────────────────────
export function StockView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [filterCategory, setFilterCategory] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterStatus, setFilterStatus] = useState('')
  const [filterActive, setFilterActive] = useState('')
  const [barcodeScan, setBarcodeScan] = useState('')
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null)

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyItemId, setHistoryItemId] = useState<string | null>(null)
  const [historyItemName, setHistoryItemName] = useState<string>('')
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null)
  const [form, setForm] = useState<ItemForm>(EMPTY_FORM)
  // ⑨ live form validation — track touched required fields (create/edit dialogs)
  const [touchedFields, setTouchedFields] = useState<{ name?: boolean; category?: boolean }>({})

  // ── Queries ─────────────────────────────────────────────────
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => fetchInventory(),
  })

  const allItems: InventoryItem[] = useMemo(() => (data as any)?.items ?? [], [data])

  // ── Filter → sort → paginate (all filters are connected: search,
  // category, status, active — any change resets to page 1) ──
  const filterKey = `${searchQuery}|${filterCategory}|${filterStatus}|${filterActive}`
  const filteredItems = useMemo(() =>
    allItems.filter((item) => {
      if (filterStatus && stockStatusOf(item) !== filterStatus) return false
      if (filterActive === 'active' && !item.active) return false
      if (filterActive === 'inactive' && item.active) return false
      if (!filterCategory || item.category === filterCategory) {
        if (!searchQuery) return true
        const q = searchQuery.toLowerCase()
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (item.supplier ?? '').toLowerCase().includes(q) ||
          (item.location ?? '').toLowerCase().includes(q)
        )
      }
      return false
    }), [allItems, searchQuery, filterCategory, filterStatus, filterActive])

  const sort = useTableSort('name')
  const sortedItems = useMemo(
    () => sortRows(filteredItems, sort.sortKey, sort.sortDir, (item, k) => {
      switch (k) {
        case 'name': return item.name
        case 'category': return item.category
        case 'currentStock': return item.currentStock
        case 'reorderPoint': return item.reorderPoint
        case 'unitCost': return item.unitCost
        case 'status': return stockStatusOf(item)
        case 'supplier': return item.supplier ?? ''
        case 'location': return item.location ?? ''
        case 'barcode': return item.barcode ?? ''
        default: return (item as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredItems, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedItems.length, filterKey)

  // ── Mutations ───────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: async (body: ItemForm) => {
      return apiFetch('/api/inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success('Item created successfully')
      setCreateOpen(false)
      setForm(EMPTY_FORM)
    },
    onError: () => toast.error('Failed to create item'),
  })

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...body }: InventoryItem & { id: string }) => {
      return apiFetch(`/api/inventory/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success('Item updated successfully')
      setEditOpen(false)
      setSelectedItem(null)
      setForm(EMPTY_FORM)
    },
    onError: () => toast.error('Failed to update item'),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiFetch(`/api/inventory/${id}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory', pid] })
      toast.success('Item deleted successfully')
      setDeleteOpen(false)
      setSelectedItem(null)
    },
    onError: () => toast.error('Failed to delete item'),
  })

  // ── Helpers ─────────────────────────────────────────────────
  const openCreate = () => {
    setForm(EMPTY_FORM)
    setTouchedFields({})
    setCreateOpen(true)
  }

  const openEdit = (item: InventoryItem) => {
    setSelectedItem(item)
    setForm({
      name: item.name,
      category: item.category,
      unit: item.unit,
      currentStock: item.currentStock,
      reorderPoint: item.reorderPoint,
      minStock: item.minStock,
      maxStock: item.maxStock,
      unitCost: item.unitCost,
      supplier: item.supplier || '',
      location: item.location || '',
      barcode: item.barcode || '',
      active: item.active,
    })
    setEditOpen(true)
  }

  const openDelete = (item: InventoryItem) => {
    setSelectedItem(item)
    setDeleteOpen(true)
  }

  const openHistory = (item: InventoryItem) => {
    setHistoryItemId(item.id)
    setHistoryItemName(item.name)
    setHistoryOpen(true)
  }

  // ── Stock Movement History Query ─────────────────────────────
  const { data: historyData, isLoading: historyLoading, isError: historyIsError, error: historyError, refetch: refetchHistory } = useQuery({
    queryKey: ['stock-movements', pid, historyItemId],
    queryFn: () => apiFetch<{ movements: StockMovement[]; total: number }>(`/api/inventory/movements?itemId=${historyItemId}&pageSize=50`),
    enabled: !!historyItemId && historyOpen,
  })

  // ⑨ computed per-field errors for the item form (shown once touched)
  const nameError = !form.name.trim() ? 'Item name is required' : undefined
  const categoryError = !form.category.trim() ? 'Category is required' : undefined
  const formHasErrors = !!nameError || !!categoryError

  const getStockPercentage = (item: InventoryItem) => {
    if (item.maxStock <= 0) return 0
    return Math.min(100, Math.round((item.currentStock / item.maxStock) * 100))
  }

  // ── Render ───────────────────────────────────────────────────
  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Stock Levels</h1>
          <p className="text-xs text-muted-foreground">Current inventory status and stock levels</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            {sortedItems.length}/{(data as any)?.total ?? 0} items
          </Badge>
          <ExportButton
            filename="stock-levels" label="Export"
            headers={['Item', 'Category', 'Barcode', 'Current Stock', 'Unit', 'Reorder Point', 'Min Stock', 'Unit Cost', 'Stock Value', 'Supplier', 'Location', 'Status', 'Active']}
            rows={sortedItems.map((item) => [
              item.name, item.category, item.barcode ?? '', item.currentStock, item.unit,
              item.reorderPoint, item.minStock, item.unitCost,
              (item.currentStock * item.unitCost).toFixed(2), item.supplier ?? '', item.location ?? '',
              stockStatusOf(item), item.active ? 'Yes' : 'No',
            ])}
          />
          <Button className="gap-1" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Item
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Package className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Items</p>
              <p className="text-lg font-bold">{(data as any)?.total ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
              <AlertTriangle className="h-5 w-5 text-red-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Low Stock</p>
              <p className="text-lg font-bold text-red-600">{(data as any)?.lowStockItems?.length ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <DollarSign className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Value</p>
              <p className="text-lg font-bold">{data ? formatNPR(data.totalValue) : '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <Package className="h-5 w-5 text-purple-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Categories</p>
              <p className="text-lg font-bold">{(data as any)?.categories?.length ?? '—'}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Low Stock Alert */}
      {(data as any)?.lowStockItems?.length > 0 && (
        <Card className="border border-red-200 dark:border-red-900">
          <CardContent className="p-2">
            <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
              <AlertTriangle className="h-4 w-4" />
              <span className="text-sm font-medium">
                {data.lowStockItems.length} items are at or below reorder point
              </span>
            </div>
            <div className="flex flex-wrap gap-2 mt-2">
              {data.lowStockItems.slice(0, 5).map((item: InventoryItem) => (
                <Badge key={item.id} variant="outline" className="border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
                  {item.name}: {item.currentStock} {item.unit}
                </Badge>
              ))}
              {data.lowStockItems.length > 5 && (
                <Badge variant="outline">+{data.lowStockItems.length - 5} more</Badge>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filters — search, category, stock status & active state are all
          connected: every change re-filters, re-sorts and resets to page 1 */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Barcode Scan Input */}
        <div className="relative min-w-[200px] max-w-xs">
          <ScanBarcode className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emerald-600" />
          <Input
            placeholder="Scan or enter barcode..."
            value={barcodeScan}
            onChange={(e) => setBarcodeScan(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && barcodeScan.trim()) {
                try {
                  const result = await apiFetch<{ item: InventoryItem | null; found: boolean }>(`/api/inventory?scan=${encodeURIComponent(barcodeScan.trim())}`)
                  if (result.found && result.item) {
                    setHighlightedItemId(result.item.id)
                    toast.success(`Found: ${result.item.name}`)
                    // Clear highlight after 3s
                    setTimeout(() => setHighlightedItemId(null), 3000)
                  } else {
                    toast.error('Item not found')
                    setHighlightedItemId(null)
                  }
                  setBarcodeScan('')
                } catch {
                  toast.error('Barcode lookup failed')
                  setHighlightedItemId(null)
                }
              }
            }}
            className="h-7 text-xs pl-9 border-emerald-300 dark:border-emerald-700 focus:border-emerald-500"
          />
        </div>
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search items, supplier, location..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={cn('h-7 text-xs pl-9', searchInput && 'pr-7')}
          />
          {searchInput && (
            <button
              type="button"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchInput('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
        <Select value={filterCategory || 'all-cats'} onValueChange={(v) => setFilterCategory(v === 'all-cats' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[150px] text-xs" aria-label="Filter by category">
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-cats" className="text-xs">All Categories</SelectItem>
            {(data as any)?.categories?.map((cat: string) => (
              <SelectItem key={cat} value={cat} className="text-xs">{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterStatus || 'all-status'} onValueChange={(v) => setFilterStatus(v === 'all-status' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[115px] text-xs" aria-label="Filter by stock status">
            <SelectValue placeholder="All Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-status" className="text-xs">All Status</SelectItem>
            <SelectItem value="good" className="text-xs">Good</SelectItem>
            <SelectItem value="warning" className="text-xs">Warning</SelectItem>
            <SelectItem value="low" className="text-xs">Low Stock</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterActive || 'all-active'} onValueChange={(v) => setFilterActive(v === 'all-active' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[110px] text-xs" aria-label="Filter by active state">
            <SelectValue placeholder="Active" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-active" className="text-xs">All Items</SelectItem>
            <SelectItem value="active" className="text-xs">Active</SelectItem>
            <SelectItem value="inactive" className="text-xs">Inactive</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Active filter chips */}
      {(searchQuery || filterCategory || filterStatus || filterActive) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterCategory && <FilterChip label={`Category: ${filterCategory}`} onClear={() => setFilterCategory('')} />}
          {filterStatus && (
            <FilterChip
              label={`Status: ${filterStatus === 'low' ? 'Low Stock' : filterStatus === 'warning' ? 'Warning' : 'Good'}`}
              onClear={() => setFilterStatus('')}
            />
          )}
          {filterActive && (
            <FilterChip label={filterActive === 'active' ? 'Active items only' : 'Inactive items only'} onClear={() => setFilterActive('')} />
          )}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (filterCategory ? 1 : 0) + (filterStatus ? 1 : 0) + (filterActive ? 1 : 0)}
            onClear={() => { setSearchInput(''); setFilterCategory(''); setFilterStatus(''); setFilterActive('') }}
          />
        </div>
      ) : null}

      {/* Stock Table — empty / no-results states render OUTSIDE the
          horizontally scrollable table: inside a TableCell the message
          stretched to the 8-column table width and was clipped at the
          screen edge on phones. */}
      {!isLoading && !isError && sortedItems.length === 0 ? (
        <Card className="py-0">
          <CardContent className="p-6">
            {(searchQuery || filterCategory || filterStatus || filterActive) ? (
              <NoResultsState
                query={searchQuery || undefined}
                searchLabel="items"
                filterNote={[
                  filterCategory && `Category: ${filterCategory}`,
                  filterStatus && `Status: ${filterStatus}`,
                  filterActive && `Active: ${filterActive}`,
                ].filter(Boolean).join(' · ') || undefined}
                onClear={() => { setSearchInput(''); setFilterCategory(''); setFilterStatus(''); setFilterActive('') }}
              />
            ) : (
              <EmptyState
                icon={Boxes}
                title="No stock items yet"
                description="Add your first inventory item to start tracking stock levels and reorder points."
                action={
                  <Button size="sm" className="gap-1" onClick={openCreate}>
                    <Plus className="h-3.5 w-3.5" />
                    Add Item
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
                  <SortHeader k="name">Item</SortHeader>
                  <SortHeader k="category">Category</SortHeader>
                  <SortHeader k="barcode" className="hidden lg:table-cell">Barcode</SortHeader>
                  <SortHeader k="currentStock" align="right">Current Stock</SortHeader>
                  <SortHeader k="reorderPoint" align="right" className="hidden md:table-cell">Reorder Point</SortHeader>
                  <SortHeader k="unitCost" align="right" className="hidden lg:table-cell">Unit Cost</SortHeader>
                  <TableHead className="hidden md:table-cell">Stock Level</TableHead>
                  <SortHeader k="status">Status</SortHeader>
                  <TableHead className="w-[80px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              </SortProvider>
              <TableBody>
                {isError ? (
                  // ③ Error State — inventory query failed
                  <TableRow>
                    <TableCell colSpan={8}>
                      <ErrorState
                        message={(error as Error)?.message}
                        onRetry={() => void refetch()}
                        retryLabel="Reload stock"
                      />
                    </TableCell>
                  </TableRow>
                ) : isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-4">
                      <LoadingState variant="table" rows={10} columns={6} />
                    </TableCell>
                  </TableRow>
                ) : (
                  pg.slice(sortedItems).map((item: InventoryItem) => (
                    <TableRow key={item.id} className={cn(
                      item.currentStock <= item.reorderPoint && 'bg-red-50/50 dark:bg-red-950/20',
                      highlightedItemId === item.id && 'ring-2 ring-emerald-400 ring-inset bg-emerald-50/50 dark:bg-emerald-950/20'
                    )}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {item.currentStock <= item.reorderPoint && (
                            <AlertTriangle className="h-3 w-3 text-red-500 shrink-0" />
                          )}
                          {item.name}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{item.category}</TableCell>
                      <TableCell className="hidden lg:table-cell text-xs font-mono">
                        {item.barcode || '—'}
                      </TableCell>
                      <TableCell className="text-center font-medium">
                        <span className={cn(item.currentStock <= item.reorderPoint && 'text-red-600')}>
                          {item.currentStock}
                        </span>
                        <span className="text-muted-foreground ml-1 text-xs">{item.unit}</span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-xs text-center">
                        {item.reorderPoint} {item.unit}
                      </TableCell>
                      <TableCell className="text-right hidden lg:table-cell">{formatNPR(item.unitCost)}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <Progress
                          value={getStockPercentage(item)}
                          className="h-2 w-24"
                        />
                        <span className="text-xs text-muted-foreground ml-1">
                          {getStockPercentage(item)}%
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn(
                          item.currentStock <= item.reorderPoint
                            ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300'
                            : item.currentStock <= item.minStock * 1.5
                              ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              : 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300'
                        )}>
                          {item.currentStock <= item.reorderPoint ? 'Low' : item.currentStock <= item.minStock * 1.5 ? 'Warning' : 'Good'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openHistory(item)} title="Movement History">
                            <History className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(item)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => openDelete(item)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
          </Table>
          {!isLoading && !isError && sortedItems.length > 0 && (
            <PaginationBar
              page={pg.page}
              pageSize={pg.pageSize}
              total={sortedItems.length}
              onPage={pg.onPage}
              onPageSize={pg.onPageSize}
              label="items"
            />
          )}
        </CardContent>
      </Card>
      )}

      {/* ── Create Item Dialog ─────────────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Inventory Item</DialogTitle>
            <DialogDescription>Create a new item in the inventory.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Item Name *</Label>
                <Input
                  placeholder="e.g., Bath Towel"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  onBlur={() => setTouchedFields((t) => ({ ...t, name: true }))}
                  aria-invalid={(touchedFields.name && !!nameError) || undefined}
                />
                {(touchedFields.name || createMutation.isError) && <FieldError>{nameError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Category *</Label>
                <Input
                  placeholder="e.g., Linen"
                  value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  onBlur={() => setTouchedFields((t) => ({ ...t, category: true }))}
                  aria-invalid={(touchedFields.category && !!categoryError) || undefined}
                />
               {(touchedFields.category || createMutation.isError) && <FieldError>{categoryError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Unit *</Label>
                <Select value={form.unit} onValueChange={(v) => setForm((f) => ({ ...f, unit: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {UNITS.map((u) => (
                      <SelectItem key={u} value={u}>{u.toUpperCase()}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Current Stock</Label>
                <Input inputMode="numeric" type="number" value={form.currentStock} onChange={(e) => setForm((f) => ({ ...f, currentStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Reorder Point</Label>
                <Input inputMode="numeric" type="number" value={form.reorderPoint} onChange={(e) => setForm((f) => ({ ...f, reorderPoint: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Min Stock</Label>
                <Input inputMode="numeric" type="number" value={form.minStock} onChange={(e) => setForm((f) => ({ ...f, minStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Max Stock</Label>
                <Input inputMode="numeric" type="number" value={form.maxStock} onChange={(e) => setForm((f) => ({ ...f, maxStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Unit Cost</Label>
                <Input inputMode="numeric" type="number" step="0.01" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Supplier</Label>
                <Input placeholder="e.g., ABC Supplies" value={form.supplier} onChange={(e) => setForm((f) => ({ ...f, supplier: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Location</Label>
                <Input placeholder="e.g., Store Room A" value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Barcode</Label>
                <Input placeholder="e.g., 8901234567890" value={form.barcode} onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))} />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={form.active} onCheckedChange={(checked) => setForm((f) => ({ ...f, active: checked }))} />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={() => createMutation.mutate(form)} disabled={formHasErrors || createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create Item'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit Item Dialog ──────────────────────────────────── */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Inventory Item</DialogTitle>
            <DialogDescription>Update item details.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Item Name *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  onBlur={() => setTouchedFields((t) => ({ ...t, name: true }))}
                  aria-invalid={(touchedFields.name && !!nameError) || undefined}
                />
                {touchedFields.name && <FieldError>{nameError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Category *</Label>
                <Input
                  value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  onBlur={() => setTouchedFields((t) => ({ ...t, category: true }))}
                  aria-invalid={(touchedFields.category && !!categoryError) || undefined}
                />
                {touchedFields.category && <FieldError>{categoryError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Unit *</Label>
                <Select value={form.unit} onValueChange={(v) => setForm((f) => ({ ...f, unit: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {UNITS.map((u) => (
                      <SelectItem key={u} value={u}>{u.toUpperCase()}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Current Stock</Label>
                <Input inputMode="numeric" type="number" value={form.currentStock} onChange={(e) => setForm((f) => ({ ...f, currentStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Reorder Point</Label>
                <Input inputMode="numeric" type="number" value={form.reorderPoint} onChange={(e) => setForm((f) => ({ ...f, reorderPoint: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Min Stock</Label>
                <Input inputMode="numeric" type="number" value={form.minStock} onChange={(e) => setForm((f) => ({ ...f, minStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Max Stock</Label>
                <Input inputMode="numeric" type="number" value={form.maxStock} onChange={(e) => setForm((f) => ({ ...f, maxStock: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Unit Cost</Label>
                <Input inputMode="numeric" type="number" step="0.01" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: Number(e.target.value) }))} />
              </div>
              <div className="space-y-2">
                <Label>Supplier</Label>
                <Input value={form.supplier} onChange={(e) => setForm((f) => ({ ...f, supplier: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Location</Label>
                <Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Barcode</Label>
                <Input placeholder="e.g., 8901234567890" value={form.barcode} onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))} />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={form.active} onCheckedChange={(checked) => setForm((f) => ({ ...f, active: checked }))} />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={() => selectedItem && updateMutation.mutate({ id: selectedItem.id, ...form })} disabled={formHasErrors || updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirmation Dialog ─────────────────────────── */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Item</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &ldquo;{selectedItem?.name}&rdquo;? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => selectedItem && deleteMutation.mutate(selectedItem.id)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Stock Movement History Dialog ──────────────────────── */}
      <Dialog open={historyOpen} onOpenChange={(v) => { setHistoryOpen(v); if (!v) { setHistoryItemId(null); setHistoryItemName('') } }}>
        <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-4 w-4" />
              Stock Movement History
            </DialogTitle>
            <DialogDescription>
              Recent movements for {historyItemName}
            </DialogDescription>
          </DialogHeader>
          {historyLoading ? (
            <LoadingState variant="table" rows={5} columns={3} />
          ) : historyIsError ? (
            // ③ Error State — movements query failed
            <ErrorState
              message={(historyError as Error)?.message}
              onRetry={() => void refetchHistory()}
              retryLabel="Reload history"
            />
          ) : (
            <div className="space-y-2">
              {(!historyData?.movements || historyData.movements.length === 0) ? (
                <EmptyState
                  size="sm"
                  icon={History}
                  title="No stock movements recorded"
                  description="Movements will appear here as stock is received, sold or adjusted."
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Qty Change</TableHead>
                      <TableHead>Reference</TableHead>
                      <TableHead className="hidden sm:table-cell">Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyData.movements.map((m: StockMovement) => {
                      const typeColors: Record<string, string> = {
                        sale: 'text-red-600 bg-red-50 dark:bg-red-950/30',
                        purchase: 'text-green-600 bg-green-50 dark:bg-green-950/30',
                        adjustment: 'text-amber-600 bg-amber-50 dark:bg-amber-950/30',
                        return: 'text-teal-600 bg-teal-50 dark:bg-teal-950/30',
                        void: 'text-purple-600 bg-purple-50 dark:bg-purple-950/30',
                      }
                      return (
                        <TableRow key={m.id}>
                          <TableCell className="text-xs whitespace-nowrap">
                            {new Date(m.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                            <span className="text-muted-foreground ml-1">
                              {new Date(m.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={cn('text-[10px] capitalize', typeColors[m.type] || '')}>
                              {m.type}
                            </Badge>
                          </TableCell>
                          <TableCell className={cn('text-right font-medium', m.quantity >= 0 ? 'text-green-600' : 'text-red-600')}>
                            {m.quantity >= 0 ? '+' : ''}{m.quantity}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {m.reference ? `#${m.reference.slice(-8)}` : '—'}
                          </TableCell>
                          <TableCell className="hidden sm:table-cell text-xs text-muted-foreground max-w-[200px] truncate">
                            {m.notes || '—'}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
              {historyData?.total > 50 && (
                <p className="text-xs text-muted-foreground text-center pt-2">
                  Showing 50 of {historyData.total} movements
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
