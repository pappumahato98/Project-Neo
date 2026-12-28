'use client'

import { toast } from 'sonner'
import { useState, useMemo, type ReactNode } from 'react'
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
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from '@/components/ui/tabs'
import {
  FileText, Plus, Eye, Search, CheckCircle, XCircle, Truck,
  Clock, DollarSign, AlertCircle, Package, ThumbsUp, ThumbsDown,
  MinusCircle, PlusCircle, CalendarDays, ClipboardCheck, Archive, Trash2, X,
} from 'lucide-react'
import { cn, formatNPR } from '@/lib/utils'
import { formatDateShort, formatDateTime } from '@/lib/format'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, NoResultsInline, SuccessDialog } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'

// ── Types ────────────────────────────────────────────────────
interface Vendor {
  id: string
  name: string
}

interface InventoryItemRef {
  id: string
  name: string
  unit: string
  currentStock: number
}

interface POItem {
  name: string
  quantity: number
  unitPrice: number
  unit: string
}

interface PurchaseOrder {
  id: string
  poNumber: string
  vendor: string
  vendorId: string
  date: string
  items: POItem[]
  totalAmount: number
  priority: string
  status: string
  expectedDelivery: string
  notes?: string
  terms?: string
  approvedBy?: string
  approvedAt?: string
  createdAt: string
}

interface GRNLine {
  id: string
  inventoryItemId: string
  inventoryItem: { id: string; name: string; unit: string }
  orderedQty: number
  receivedQty: number
  acceptedQty: number
  rejectedQty: number
  rejectionReason?: string
  unitPrice: number
}

interface GRN {
  id: string
  grnNumber: string
  purchaseOrderId: string
  purchaseOrder: { id: string; poNumber: string; vendor: string }
  receivedDate: string
  receivedBy?: string
  notes?: string
  status: string
  createdAt: string
  lines: GRNLine[]
}

interface GRNFormItem {
  inventoryItemId: string
  itemName: string
  orderedQty: number
  receivedQty: number
  acceptedQty: number
  rejectedQty: number
  rejectionReason: string
  unitPrice: number
}

const PRIORITIES = ['High', 'Normal', 'Low']

const EMPTY_PO_ITEM: POItem = { name: '', quantity: 1, unitPrice: 0, unit: 'pcs' }

const EMPTY_PO_FORM = {
  vendorId: '',
  priority: 'Normal',
  expectedDelivery: '',
  notes: '',
  terms: '',
  items: [{ ...EMPTY_PO_ITEM }],
}

type POForm = typeof EMPTY_PO_FORM

// ── Status workflow ──────────────────────────────────────────
const STATUS_WORKFLOW: Record<string, string[]> = {
  draft: ['pending', 'cancelled'],
  pending: ['approved', 'cancelled'],
  approved: ['ordered', 'cancelled'],
  ordered: ['partial', 'delivered', 'cancelled'],
  partial: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
}

// ── Status / Priority badge colors ────────────────────────────
const STATUS_COLORS: Record<string, string> = {
  draft: 'border-border bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-400',
  pending: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  approved: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
  ordered: 'border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-300',
  partial: 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300',
  delivered: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  cancelled: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
}

const GRN_STATUS_COLORS: Record<string, string> = {
  draft: 'border-border bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-400',
  verified: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  approved: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
}

const PRIORITY_COLORS: Record<string, string> = {
  high: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  normal: 'border-border bg-gray-50 text-gray-600 dark:bg-gray-900 dark:text-gray-400',
  low: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
}

// ── API helpers ──────────────────────────────────────────────
function fetchPurchaseOrders() {

  return apiFetch<{ purchaseOrders: PurchaseOrder[] }>('/api/inventory/purchase-orders')
}

function fetchVendors() {
  return apiFetch('/api/vendors')
}

function fetchInventoryItems() {
  return apiFetch<{ items: InventoryItemRef[] }>('/api/inventory')
}

function fetchGRNs() {
  return apiFetch<{ grns: GRN[] }>('/api/inventory/grn')
}

// ── Component ────────────────────────────────────────────────
export function PurchaseOrdersView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [statusFilter, setStatusFilter] = useState('all')
  const [vendorFilter, setVendorFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [poDeleteOpen, setPoDeleteOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('orders')

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false)
  const [viewOpen, setViewOpen] = useState(false)
  const [approveOpen, setApproveOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [statusChangeOpen, setStatusChangeOpen] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [grnViewOpen, setGrnViewOpen] = useState(false)
  const [selectedPO, setSelectedPO] = useState<PurchaseOrder | null>(null)
  const [selectedGRN, setSelectedGRN] = useState<GRN | null>(null)
  const [statusSuccess, setStatusSuccess] = useState<{ title: string; description?: string; details?: { label: string; value: ReactNode }[] } | null>(null)
  const [nextStatus, setNextStatus] = useState('')
  const [form, setForm] = useState<POForm>(EMPTY_PO_FORM)

  // GRN form state
  const [grnLines, setGrnLines] = useState<GRNFormItem[]>([])
  const [grnReceivedBy, setGrnReceivedBy] = useState('')
  const [grnNotes, setGrnNotes] = useState('')

  // ── Queries ─────────────────────────────────────────────────
  const { data: poData, isLoading: poLoading, isError: poIsError, error: poError, refetch: refetchPOs } = useQuery({
    queryKey: ['purchase-orders', pid],
    queryFn: fetchPurchaseOrders,
  })

  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: fetchVendors,
  })

  const { data: inventoryData } = useQuery({
    queryKey: ['inventory-items', pid],
    queryFn: fetchInventoryItems,
  })

  const { data: grnData, isLoading: grnLoading, isError: grnIsError, error: grnError, refetch: refetchGRNs } = useQuery({
    queryKey: ['grns', pid],
    queryFn: fetchGRNs,
  })

  const purchaseOrders: PurchaseOrder[] = useMemo(
    () => poData?.purchaseOrders ?? [],
    [poData],
  )

  const vendors: Vendor[] = useMemo(() => {
    const apiVendors = vendorsData?.vendors?.map((v: { id: string; name: string }) => ({ id: v.id, name: v.name })) || []
    return apiVendors
  }, [vendorsData])

  const inventoryItems: InventoryItemRef[] = useMemo(
    () => inventoryData?.items ?? [],
    [inventoryData],
  )

  const grns: GRN[] = useMemo(
    () => grnData?.grns ?? [],
    [grnData],
  )

  // ── Mutations ───────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (payload: {
      vendor: string
      vendorId: string
      priority: string
      expectedDelivery: string
      items: POItem[]
      notes?: string
      terms?: string
    }) =>
      apiFetch<PurchaseOrder>('/api/inventory/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchase-orders', pid] })
      setCreateOpen(false)
      setForm(EMPTY_PO_FORM)
      toast.success('Purchase Order created successfully')
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to create purchase order')
    },
  })

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, status, approvedBy }: { id: string; status: string; approvedBy?: string }) =>
      apiFetch<PurchaseOrder>('/api/inventory/purchase-orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status, approvedBy }),
      }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['purchase-orders', pid] })
      if (variables.status === 'approved') {
        const po = purchaseOrders.find((p) => p.id === variables.id)
        setStatusSuccess({
          title: 'Purchase order approved',
          description: 'The purchase order is approved and ready for fulfillment.',
          details: po
            ? [
                { label: 'PO Number', value: po.poNumber },
                { label: 'Vendor', value: po.vendor },
                { label: 'Total', value: formatNPR(po.totalAmount) },
              ]
            : undefined,
        })
      } else {
        toast.success(`PO updated to ${variables.status.charAt(0).toUpperCase() + variables.status.slice(1)}`)
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to update purchase order')
    },
  })

  const createGRNMutation = useMutation({
    mutationFn: (payload: {
      purchaseOrderId: string
      receivedBy: string
      notes: string
      lines: {
        inventoryItemId: string
        orderedQty: number
        receivedQty: number
        acceptedQty: number
        rejectedQty: number
        rejectionReason?: string
        unitPrice: number
      }[]
    }) =>
      apiFetch('/api/inventory/grn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchase-orders', pid] })
      queryClient.invalidateQueries({ queryKey: ['grns', pid] })
      queryClient.invalidateQueries({ queryKey: ['inventory-items', pid] })
      setReceiveOpen(false)
      setSelectedPO(null)
      setGrnLines([])
      setGrnReceivedBy('')
      setGrnNotes('')
      toast.success('Goods Received Note created successfully')
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to create GRN')
    },
  })

  // ── Filtering ────────────────────────────────────────────────
  const filteredPOs = useMemo(() => {
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null
    const q = searchQuery.toLowerCase()
    return purchaseOrders.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false
      if (vendorFilter !== 'all' && po.vendorId !== vendorFilter && po.vendor !== vendorFilter) return false
      const ts = new Date(po.date).getTime()
      if (fromTs != null && ts < fromTs) return false
      if (toTs != null && ts > toTs) return false
      if (!q) return true
      return (
        po.poNumber.toLowerCase().includes(q) ||
        po.vendor.toLowerCase().includes(q) ||
        po.items.some((i) => i.name.toLowerCase().includes(q))
      )
    })
  }, [purchaseOrders, searchQuery, statusFilter, vendorFilter, dateFrom, dateTo])

  // ── Sorting + pagination (connected: filter changes reset to page 1) ──
  const poFilterKey = `${searchQuery}|${statusFilter}|${vendorFilter}|${dateFrom}|${dateTo}`
  const sort = useTableSort('date', 'desc')
  const sortedPOs = useMemo(
    () => sortRows(filteredPOs, sort.sortKey, sort.sortDir, (po, k) => {
      switch (k) {
        case 'poNumber': return po.poNumber
        case 'vendor': return po.vendor
        case 'date': return new Date(po.date).getTime()
        case 'items': return po.items.length
        case 'totalAmount': return po.totalAmount
        case 'priority': return po.priority
        case 'status': return po.status
        case 'expectedDelivery': return po.expectedDelivery ? new Date(po.expectedDelivery).getTime() : null
        default: return (po as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredPOs, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedPOs.length, poFilterKey)

  const poDeleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiFetch(`/api/inventory/purchase-orders?id=${id}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchase-orders', pid] })
      toast.success('Purchase order deleted')
      setPoDeleteOpen(false)
      setSelectedPO(null)
    },
    onError: () => toast.error('Failed to delete purchase order'),
  })

  // ── Summary stats ──────────────────────────────────────────
  const summaryStats = useMemo(() => {
    const totalPOs = purchaseOrders.length
    const pendingApproval = purchaseOrders.filter((po) => po.status === 'pending').length
    const inTransit = purchaseOrders.filter((po) => po.status === 'ordered' || po.status === 'partial').length
    const totalValue = purchaseOrders.reduce((sum, po) => sum + po.totalAmount, 0)
    return { totalPOs, pendingApproval, inTransit, totalValue }
  }, [purchaseOrders])

  // ── Helpers ─────────────────────────────────────────────────
  const openCreate = () => {
    setForm(EMPTY_PO_FORM)
    setCreateOpen(true)
  }

  const openView = (po: PurchaseOrder) => {
    setSelectedPO(po)
    setViewOpen(true)
  }

  const openApprove = (po: PurchaseOrder) => {
    setSelectedPO(po)
    setApproveOpen(true)
  }

  const openReject = (po: PurchaseOrder) => {
    setSelectedPO(po)
    setRejectOpen(true)
  }

  const openStatusChange = (po: PurchaseOrder, status: string) => {
    setSelectedPO(po)
    setNextStatus(status)
    setStatusChangeOpen(true)
  }

  const openReceive = (po: PurchaseOrder) => {
    setSelectedPO(po)
    const lines: GRNFormItem[] = po.items.map((item) => {
      const matchedItem = inventoryItems.find((inv) =>
        inv.name.toLowerCase() === item.name.toLowerCase()
      )
      return {
        inventoryItemId: matchedItem?.id || '',
        itemName: item.name,
        orderedQty: item.quantity,
        receivedQty: item.quantity,
        acceptedQty: item.quantity,
        rejectedQty: 0,
        rejectionReason: '',
        unitPrice: item.unitPrice,
      }
    })
    setGrnLines(lines)
    setGrnReceivedBy('')
    setGrnNotes('')
    setReceiveOpen(true)
  }

  const openGRNView = (grn: GRN) => {
    setSelectedGRN(grn)
    setGrnViewOpen(true)
  }

  const updateFormItems = (newItems: POItem[]) => {
    setForm((f) => ({ ...f, items: newItems }))
  }

  const getNextStatuses = (po: PurchaseOrder): string[] => {
    return STATUS_WORKFLOW[po.status] || []
  }

  // ── Handle Create ──────────────────────────────────────────
  const handleCreate = () => {
    const vendor = vendors.find((v) => v.id === form.vendorId)
    if (!vendor || form.items.every((i) => !i.name)) return

    createMutation.mutate({
      vendor: vendor.name,
      vendorId: vendor.id,
      priority: form.priority.toLowerCase(),
      expectedDelivery: form.expectedDelivery || '',
      items: form.items.filter((i) => i.name),
      notes: form.notes || undefined,
      terms: form.terms || undefined,
    })
  }

  const handleCreateGRN = () => {
    if (!selectedPO) return
    if (grnLines.some((l) => !l.inventoryItemId)) {
      toast.error('All items must be mapped to an inventory item')
      return
    }

    createGRNMutation.mutate({
      purchaseOrderId: selectedPO.id,
      receivedBy: grnReceivedBy,
      notes: grnNotes,
      lines: grnLines.map((l) => ({
        inventoryItemId: l.inventoryItemId,
        orderedQty: l.orderedQty,
        receivedQty: l.receivedQty,
        acceptedQty: l.acceptedQty,
        rejectedQty: l.rejectedQty,
        rejectionReason: l.rejectionReason || undefined,
        unitPrice: l.unitPrice,
      })),
    })
  }

  // ── Loading skeleton ───────────────────────────────────────
  if (poLoading) {
    return (
      <div className="space-y-1.5">
        <LoadingState variant="cards" count={4} className="gap-2 p-0 lg:grid-cols-4" />
        <Card className="py-0">
          <CardContent className="p-0">
            <LoadingState variant="table" rows={5} columns={7} />
          </CardContent>
        </Card>
      </div>
    )
  }

  // ③ Error State — purchase orders query failed
  if (poIsError) {
    return (
      <ErrorState
        message={(poError as Error)?.message}
        onRetry={() => void refetchPOs()}
        retryLabel="Reload purchase orders"
      />
    )
  }

  // ── Render ─────────────────────────────────────────────────
  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Purchase Orders</h1>
          <p className="text-xs text-muted-foreground">Manage purchase orders, receive goods, and track deliveries</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            {summaryStats.totalPOs} orders
          </Badge>
          <ExportButton
            filename="purchase-orders" label="Export"
            headers={['PO #', 'Vendor', 'Date', 'Items', 'Total', 'Priority', 'Status', 'Expected Delivery', 'Notes']}
            rows={sortedPOs.map((po) => [
              po.poNumber,
              po.vendor,
              new Date(po.date).toLocaleDateString('en-GB'),
              po.items.map((i) => `${i.name} x${i.quantity}`).join('; '),
              po.totalAmount,
              po.priority,
              po.status,
              po.expectedDelivery ? new Date(po.expectedDelivery).toLocaleDateString('en-GB') : '',
              po.notes ?? '',
            ])}
          />
          <Button className="gap-1" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Create New PO
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-7">
          <TabsTrigger value="orders" className="text-xs h-5 px-3">Purchase Orders</TabsTrigger>
          <TabsTrigger value="grns" className="text-xs h-5 px-3">
            <Archive className="h-3 w-3 mr-1" />
            GRNs ({grns.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1 — Purchase Orders */}
        <TabsContent value="orders" className="mt-2 space-y-2">
          {/* Summary Cards */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
                  <FileText className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total POs</p>
                  <p className="text-lg font-bold">{summaryStats.totalPOs}</p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
                  <Clock className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Pending Approval</p>
                  <p className="text-lg font-bold text-amber-600">{summaryStats.pendingApproval}</p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
                  <Truck className="h-5 w-5 text-purple-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">In Transit</p>
                  <p className="text-lg font-bold text-purple-600">{summaryStats.inTransit}</p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
                  <DollarSign className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total PO Value</p>
                  <p className="text-lg font-bold">{formatNPR(summaryStats.totalValue)}</p>
                </div>
              </div>
            </Card>
          </div>

          {/* Filters — search, status, vendor & date range are connected */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by PO #, vendor or item..."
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
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[130px] h-7 text-xs">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="ordered">Ordered</SelectItem>
                <SelectItem value="partial">Partial</SelectItem>
                <SelectItem value="delivered">Delivered</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <Select value={vendorFilter} onValueChange={setVendorFilter}>
              <SelectTrigger className="w-[160px] h-7 text-xs">
                <SelectValue placeholder="Vendor" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Vendors</SelectItem>
                {vendors.map((v) => (
                  <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}
              aria-label="From date" className="h-7 w-[135px] text-xs"
            />
            <span className="text-xs text-muted-foreground">→</span>
            <Input
              type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}
              aria-label="To date" className="h-7 w-[135px] text-xs"
            />
          </div>

          {/* Active filter chips */}
          {(searchQuery || statusFilter !== 'all' || vendorFilter !== 'all' || dateFrom || dateTo) ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
              {statusFilter !== 'all' && <FilterChip label={`Status: ${statusFilter}`} onClear={() => setStatusFilter('all')} />}
              {vendorFilter !== 'all' && (
                <FilterChip label={`Vendor: ${vendors.find((v) => v.id === vendorFilter)?.name ?? vendorFilter}`} onClear={() => setVendorFilter('all')} />
              )}
              {(dateFrom || dateTo) && (
                <FilterChip label={`${dateFrom || '…'} → ${dateTo || '…'}`} onClear={() => { setDateFrom(''); setDateTo('') }} />
              )}
              <ClearFiltersButton
                count={(searchQuery ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (vendorFilter !== 'all' ? 1 : 0) + ((dateFrom || dateTo) ? 1 : 0)}
                onClear={() => { setSearchInput(''); setStatusFilter('all'); setVendorFilter('all'); setDateFrom(''); setDateTo('') }}
              />
            </div>
          ) : null}

          {/* PO Table */}
          <Card className="py-0">
            <CardContent className="p-0">
              <Table scrollClassName="max-h-[500px] overflow-y-auto">
              <SortProvider value={sort}>
                  <TableHeader className="sticky top-0 z-10">
                    <TableRow>
                      <SortHeader k="poNumber">PO #</SortHeader>
                      <SortHeader k="vendor">Vendor</SortHeader>
                      <SortHeader k="date" className="hidden md:table-cell">Date</SortHeader>
                      <SortHeader k="items" align="right">Items</SortHeader>
                      <SortHeader k="totalAmount" align="right">Total</SortHeader>
                      <SortHeader k="priority" className="hidden sm:table-cell">Priority</SortHeader>
                      <SortHeader k="status">Status</SortHeader>
                      <SortHeader k="expectedDelivery" className="hidden lg:table-cell">Expected Delivery</SortHeader>
                      <TableHead className="w-[160px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
              </SortProvider>
                  <TableBody>
                    {filteredPOs.length === 0 ? (
                      (searchQuery || statusFilter !== 'all' || vendorFilter !== 'all') ? (
                        // ⑥ No Results — search/status/vendor filters matched nothing
                        <TableRow>
                          <TableCell colSpan={9}>
                            <NoResultsState
                              query={searchQuery || undefined}
                              searchLabel="purchase orders"
                              filterNote={[
                                statusFilter !== 'all' ? `Status: ${statusFilter}` : null,
                                vendorFilter !== 'all'
                                  ? `Vendor: ${vendors.find((v) => v.id === vendorFilter)?.name ?? vendorFilter}`
                                  : null,
                              ].filter(Boolean).join(' · ') || undefined}
                              onClear={() => { setSearchQuery(''); setStatusFilter('all'); setVendorFilter('all') }}
                            />
                          </TableCell>
                        </TableRow>
                      ) : (
                        // ① Empty — no purchase orders at all
                        <TableRow>
                          <TableCell colSpan={9}>
                            <EmptyState
                              icon={FileText}
                              title="No purchase orders yet"
                              description="Create a purchase order to order stock from your vendors."
                              action={
                                <Button size="sm" className="gap-1" onClick={openCreate}>
                                  <Plus className="h-3.5 w-3.5" />
                                  Create New PO
                                </Button>
                              }
                            />
                          </TableCell>
                        </TableRow>
                      )
                    ) : (
                      pg.slice(sortedPOs).map((po) => (
                        <TableRow key={po.id}>
                          <TableCell className="font-mono text-xs font-medium">{po.poNumber}</TableCell>
                          <TableCell className="text-xs font-medium">{po.vendor}</TableCell>
                          <TableCell className="hidden md:table-cell text-xs">
                            {formatDateShort(po.date)}
                          </TableCell>
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Package className="h-3 w-3 text-muted-foreground" />
                              <span className="text-sm font-medium">{po.items.length}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-medium text-xs">{formatNPR(po.totalAmount)}</TableCell>
                          <TableCell className="hidden sm:table-cell">
                            <Badge variant="outline" className={PRIORITY_COLORS[po.priority] ?? ''}>
                              <span className="capitalize">{po.priority}</span>
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={STATUS_COLORS[po.status] ?? ''}>
                              <span className="capitalize">{po.status}</span>
                            </Badge>
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-xs">
                            {po.expectedDelivery
                              ? formatDateShort(po.expectedDelivery)
                              : '\u2014'}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openView(po)} title="View Details">
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                              {['approved', 'ordered', 'partial'].includes(po.status) && (
                                <Button variant="ghost" size="icon" className="h-7 w-7 text-emerald-600 hover:text-emerald-700" onClick={() => openReceive(po)} title="Receive Goods">
                                  <ClipboardCheck className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              {po.status === 'pending' && (
                                <>
                                  <Button variant="ghost" size="icon" className="h-7 w-7 text-green-600 hover:text-green-700" onClick={() => openApprove(po)} title="Approve">
                                    <ThumbsUp className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => openReject(po)} title="Reject">
                                    <ThumbsDown className="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              )}
                              {getNextStatuses(po).length > 0 && po.status !== 'pending' && (
                                getNextStatuses(po).map((s) => (
                                  <Button
                                    key={s}
                                    variant="ghost"
                                    size="icon"
                                    className={cn(
                                      'h-7 w-7',
                                      s === 'delivered' && 'text-green-600 hover:text-green-700',
                                      s === 'cancelled' && 'text-red-500 hover:text-red-600',
                                      s === 'ordered' && 'text-purple-600 hover:text-purple-700',
                                      s === 'partial' && 'text-cyan-600 hover:text-cyan-700',
                                    )}
                                    onClick={() => openStatusChange(po, s)}
                                    title={`Mark as ${s.charAt(0).toUpperCase() + s.slice(1)}`}
                                  >
                                    {s === 'delivered' && <CheckCircle className="h-3.5 w-3.5" />}
                                    {s === 'cancelled' && <XCircle className="h-3.5 w-3.5" />}
                                    {s === 'ordered' && <Truck className="h-3.5 w-3.5" />}
                                    {s === 'partial' && <Package className="h-3.5 w-3.5" />}
                                    {s === 'pending' && <Clock className="h-3.5 w-3.5" />}
                                  </Button>
                                ))
                              )}
                              {['draft', 'cancelled'].includes(po.status) && (
                                <Button
                                  variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600"
                                  onClick={() => { setSelectedPO(po); setPoDeleteOpen(true) }}
                                  title="Delete PO"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
              </Table>
              {sortedPOs.length > 0 && (
                <PaginationBar
                  page={pg.page}
                  pageSize={pg.pageSize}
                  total={sortedPOs.length}
                  onPage={pg.onPage}
                  onPageSize={pg.onPageSize}
                  label="orders"
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2 — Goods Received Notes */}
        <TabsContent value="grns" className="mt-2 space-y-2">
          {grnLoading ? (
            <Card className="p-2.5">
              <LoadingState variant="table" rows={5} columns={5} />
            </Card>
          ) : grnIsError ? (
            // ③ Error State — GRN query failed
            <Card className="p-3">
              <ErrorState
                message={(grnError as Error)?.message}
                onRetry={() => void refetchGRNs()}
                retryLabel="Reload GRNs"
              />
            </Card>
          ) : grns.length === 0 ? (
            <Card className="p-6">
              <EmptyState
                size="sm"
                icon={Archive}
                title="No Goods Received Notes yet"
                description="Receive goods against a purchase order to create a GRN."
              />
            </Card>
          ) : (
            <Card className="py-0">
              <CardContent className="p-0">
                <Table scrollClassName="max-h-[500px] overflow-y-auto">
                    <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableRow>
                        <TableHead className="text-xs h-8">GRN #</TableHead>
                        <TableHead className="text-xs h-8">PO #</TableHead>
                        <TableHead className="text-xs h-8">Vendor</TableHead>
                        <TableHead className="text-xs h-8 hidden md:table-cell">Received Date</TableHead>
                        <TableHead className="text-xs h-8 hidden md:table-cell">Received By</TableHead>
                        <TableHead className="text-xs h-8 text-center">Lines</TableHead>
                        <TableHead className="text-xs h-8">Status</TableHead>
                        <TableHead className="text-xs h-8 w-16">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {grns.map((grn) => (
                        <TableRow key={grn.id} className="text-xs">
                          <TableCell className="font-mono font-medium">{grn.grnNumber}</TableCell>
                          <TableCell className="font-mono text-muted-foreground">{grn.purchaseOrder.poNumber}</TableCell>
                          <TableCell>{grn.purchaseOrder.vendor}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">{formatDateShort(grn.receivedDate)}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">{grn.receivedBy || '\u2014'}</TableCell>
                          <TableCell className="text-center">{grn.lines.length}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={GRN_STATUS_COLORS[grn.status] ?? ''}>
                              <span className="capitalize">{grn.status}</span>
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openGRNView(grn)} title="View GRN">
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* ── Create PO Dialog ──────────────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Purchase Order</DialogTitle>
            <DialogDescription>Add a new purchase order with item details.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Vendor *</Label>
                <Select value={form.vendorId} onValueChange={(v) => setForm((f) => ({ ...f, vendorId: v }))}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select vendor" />
                  </SelectTrigger>
                  <SelectContent>
                    {vendors.length === 0 ? (
                      <NoResultsInline searchLabel="vendors" />
                    ) : vendors.map((v) => (
                      <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority *</Label>
                <Select value={form.priority} onValueChange={(v) => setForm((f) => ({ ...f, priority: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Expected Delivery</Label>
                <Input
                  type="date"
                  value={form.expectedDelivery}
                  onChange={(e) => setForm((f) => ({ ...f, expectedDelivery: e.target.value }))}
                />
              </div>
            </div>

            {/* Items list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">Order Items *</Label>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => updateFormItems([...form.items, { ...EMPTY_PO_ITEM }])}>
                  <PlusCircle className="h-3 w-3" /> Add Item
                </Button>
              </div>
              {form.items.map((item, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <div className="flex-1 space-y-2">
                    <div className="grid grid-cols-[1fr_70px_90px_60px] gap-2">
                      <Input placeholder="Item name" value={item.name} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], name: e.target.value }
                        updateFormItems(newItems)
                      }} />
                      <Input inputMode="numeric" type="number" placeholder="Qty" min="1" value={item.quantity || ''} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], quantity: Math.max(1, Number(e.target.value)) }
                        updateFormItems(newItems)
                      }} />
                      <Input inputMode="decimal" type="number" placeholder="Price" step="0.01" value={item.unitPrice || ''} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], unitPrice: Math.max(0, Number(e.target.value)) }
                        updateFormItems(newItems)
                      }} />
                      <Input placeholder="Unit" value={item.unit} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], unit: e.target.value }
                        updateFormItems(newItems)
                      }} />
                    </div>
                  </div>
                  {form.items.length > 1 && (
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 shrink-0 mt-1" onClick={() => {
                      updateFormItems(form.items.filter((_, i) => i !== idx))
                    }}>
                      <MinusCircle className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
              {form.items.some((i) => i.name) && (
                <div className="flex justify-end pt-2 border-t border-border">
                  <div className="text-sm">
                    <span className="text-muted-foreground">Estimated Total: </span>
                    <span className="font-bold">{formatNPR(form.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0))}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Payment Terms</Label>
              <Input placeholder="e.g., Net 30, COD" value={form.terms} onChange={(e) => setForm((f) => ({ ...f, terms: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea placeholder="Additional notes or instructions..." value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!form.vendorId || !form.items.some((i) => i.name) || createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create PO'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── View PO Details Dialog ────────────────────────────── */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Purchase Order Details</DialogTitle>
            <DialogDescription>Full purchase order information.</DialogDescription>
          </DialogHeader>
          {selectedPO && (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div>
                  <span className="text-muted-foreground">PO #:</span>{' '}
                  <span className="font-mono font-medium">{selectedPO.poNumber}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Date:</span>{' '}
                  <span>{formatDateShort(selectedPO.date)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Vendor:</span>{' '}
                  <span className="font-medium">{selectedPO.vendor}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Priority:</span>{' '}
                  <Badge variant="outline" className={PRIORITY_COLORS[selectedPO.priority] ?? ''}>
                    <span className="capitalize">{selectedPO.priority}</span>
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Status:</span>{' '}
                  <Badge variant="outline" className={STATUS_COLORS[selectedPO.status] ?? ''}>
                    <span className="capitalize">{selectedPO.status}</span>
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Expected Delivery:</span>{' '}
                  <span className="flex items-center gap-1">
                    <CalendarDays className="h-3 w-3 text-muted-foreground" />
                    {selectedPO.expectedDelivery
                      ? formatDateShort(selectedPO.expectedDelivery)
                      : 'Not set'}
                  </span>
                </div>
                {selectedPO.terms && (
                  <div>
                    <span className="text-muted-foreground">Payment Terms:</span>{' '}
                    <span>{selectedPO.terms}</span>
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-sm font-medium mb-2">Items ({selectedPO.items.length})</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-center">Qty</TableHead>
                      <TableHead className="hidden sm:table-cell">Unit</TableHead>
                      <TableHead className="text-right">Unit Price</TableHead>
                      <TableHead className="text-right">Subtotal</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedPO.items.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-sm font-medium">{item.name}</TableCell>
                        <TableCell className="text-center text-sm">{item.quantity}</TableCell>
                        <TableCell className="hidden sm:table-cell text-sm text-muted-foreground">{item.unit}</TableCell>
                        <TableCell className="text-right text-sm">{formatNPR(item.unitPrice)}</TableCell>
                        <TableCell className="text-right text-sm font-medium">{formatNPR(item.quantity * item.unitPrice)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex justify-end mt-2 border-t border-border pt-2">
                  <div className="text-sm">
                    <span className="text-muted-foreground">Total: </span>
                    <span className="text-lg font-bold">{formatNPR(selectedPO.totalAmount)}</span>
                  </div>
                </div>
              </div>

              {selectedPO.notes && (
                <>
                  <div>
                    <h4 className="text-sm font-medium mb-1">Notes</h4>
                    <p className="text-sm text-muted-foreground">{selectedPO.notes}</p>
                  </div>
                </>
              )}

              {(selectedPO.approvedBy || selectedPO.approvedAt) && (
                <>
                  <div className="text-sm space-y-1">
                    <h4 className="font-medium">Approval History</h4>
                    {selectedPO.approvedBy && (
                      <p><span className="text-muted-foreground">Approved By:</span> {selectedPO.approvedBy}</p>
                    )}
                    {selectedPO.approvedAt && (
                      <p><span className="text-muted-foreground">Approved At:</span> {formatDateTime(selectedPO.approvedAt)}</p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Receive Goods (GRN) Dialog ────────────────────────── */}
      <Dialog open={receiveOpen} onOpenChange={setReceiveOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Receive Goods — Create GRN</DialogTitle>
            <DialogDescription>
              Record goods received against PO {selectedPO?.poNumber} from {selectedPO?.vendor}
            </DialogDescription>
          </DialogHeader>
          {selectedPO && (
            <div className="space-y-6">
              {/* PO Info */}
              <div className="grid gap-3 sm:grid-cols-3 text-sm bg-muted/30 rounded-lg p-3">
                <div>
                  <span className="text-muted-foreground">PO #:</span>{' '}
                  <span className="font-mono font-medium">{selectedPO.poNumber}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Vendor:</span>{' '}
                  <span className="font-medium">{selectedPO.vendor}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Date:</span>{' '}
                  <span>{formatDateShort(selectedPO.date)}</span>
                </div>
              </div>

              {/* GRN Lines Table */}
              <div className="space-y-2">
                <Label className="text-sm font-medium">Line Items</Label>
                <div className="rounded-lg overflow-hidden">
                  <Table scrollClassName="max-h-[300px] overflow-y-auto">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">Item</TableHead>
                          <TableHead className="text-xs text-center">Ordered</TableHead>
                          <TableHead className="text-xs text-center">Received</TableHead>
                          <TableHead className="text-xs text-center">Accepted</TableHead>
                          <TableHead className="text-xs text-center">Rejected</TableHead>
                          <TableHead className="text-xs">Rejection Reason</TableHead>
                          <TableHead className="text-xs text-right">Unit Price</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {grnLines.map((line, idx) => (
                          <TableRow key={idx}>
                            <TableCell className="text-xs">
                              <Select
                                value={line.inventoryItemId}
                                onValueChange={(v) => {
                                  const newLines = [...grnLines]
                                  const item = inventoryItems.find((i) => i.id === v)
                                  newLines[idx] = { ...newLines[idx], inventoryItemId: v, itemName: item?.name || '' }
                                  setGrnLines(newLines)
                                }}
                              >
                                <SelectTrigger className="h-7 text-xs w-[140px]">
                                  <SelectValue placeholder="Select item" />
                                </SelectTrigger>
                                <SelectContent>
                                  {inventoryItems.map((item) => (
                                    <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="text-center text-xs">{line.orderedQty}</TableCell>
                            <TableCell className="text-center">
                              <Input inputMode="numeric"
                                type="number"
                                min={0}
                                max={line.orderedQty}
                                value={line.receivedQty}
                                onChange={(e) => {
                                  const newLines = [...grnLines]
                                  const val = Math.max(0, Math.min(line.orderedQty, Number(e.target.value)))
                                  const rejected = line.orderedQty - val
                                  newLines[idx] = { ...newLines[idx], receivedQty: val, acceptedQty: val, rejectedQty: rejected }
                                  setGrnLines(newLines)
                                }}
                                className="h-7 w-16 text-xs text-center"
                              />
                            </TableCell>
                            <TableCell className="text-center">
                              <Input inputMode="numeric"
                                type="number"
                                min={0}
                                max={line.receivedQty}
                                value={line.acceptedQty}
                                onChange={(e) => {
                                  const newLines = [...grnLines]
                                  const val = Math.max(0, Math.min(line.receivedQty, Number(e.target.value)))
                                  newLines[idx] = { ...newLines[idx], acceptedQty: val, rejectedQty: line.receivedQty - val }
                                  setGrnLines(newLines)
                                }}
                                className="h-7 w-16 text-xs text-center"
                              />
                            </TableCell>
                            <TableCell className="text-center text-xs text-red-600">{line.rejectedQty}</TableCell>
                            <TableCell>
                              {line.rejectedQty > 0 ? (
                                <Input
                                  placeholder="Reason"
                                  value={line.rejectionReason}
                                  onChange={(e) => {
                                    const newLines = [...grnLines]
                                    newLines[idx] = { ...newLines[idx], rejectionReason: e.target.value }
                                    setGrnLines(newLines)
                                  }}
                                  className="h-7 text-xs w-[120px]"
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">{'\u2014'}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-xs">{formatNPR(line.unitPrice)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                  </Table>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Received By</Label>
                  <Input
                    placeholder="Employee name"
                    value={grnReceivedBy}
                    onChange={(e) => setGrnReceivedBy(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Notes</Label>
                  <Input
                    placeholder="GRN notes"
                    value={grnNotes}
                    onChange={(e) => setGrnNotes(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiveOpen(false)}>Cancel</Button>
            <Button
              onClick={handleCreateGRN}
              disabled={createGRNMutation.isPending || grnLines.length === 0 || grnLines.some((l) => !l.inventoryItemId)}
              className="gap-1"
            >
              <ClipboardCheck className="h-4 w-4" />
              {createGRNMutation.isPending ? 'Creating...' : 'Create GRN'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── View GRN Details Dialog ──────────────────────────── */}
      <Dialog open={grnViewOpen} onOpenChange={setGrnViewOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>GRN Details</DialogTitle>
            <DialogDescription>Goods Received Note information.</DialogDescription>
          </DialogHeader>
          {selectedGRN && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div>
                  <span className="text-muted-foreground">GRN #:</span>{' '}
                  <span className="font-mono font-medium">{selectedGRN.grnNumber}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">PO #:</span>{' '}
                  <span className="font-mono">{selectedGRN.purchaseOrder.poNumber}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Vendor:</span>{' '}
                  <span className="font-medium">{selectedGRN.purchaseOrder.vendor}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Received Date:</span>{' '}
                  <span>{formatDateShort(selectedGRN.receivedDate)}</span>
                </div>
                {selectedGRN.receivedBy && (
                  <div>
                    <span className="text-muted-foreground">Received By:</span>{' '}
                    <span>{selectedGRN.receivedBy}</span>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">Status:</span>{' '}
                  <Badge variant="outline" className={GRN_STATUS_COLORS[selectedGRN.status] ?? ''}>
                    <span className="capitalize">{selectedGRN.status}</span>
                  </Badge>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-medium mb-2">Received Items ({selectedGRN.lines.length})</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-center">Ordered</TableHead>
                      <TableHead className="text-center">Received</TableHead>
                      <TableHead className="text-center">Accepted</TableHead>
                      <TableHead className="text-center">Rejected</TableHead>
                      <TableHead className="text-right">Unit Price</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedGRN.lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="text-sm font-medium">{line.inventoryItem.name}</TableCell>
                        <TableCell className="text-center text-sm">{line.orderedQty}</TableCell>
                        <TableCell className="text-center text-sm">{line.receivedQty}</TableCell>
                        <TableCell className="text-center text-sm">{line.acceptedQty}</TableCell>
                        <TableCell className="text-center text-sm text-red-600">{line.rejectedQty}</TableCell>
                        <TableCell className="text-right text-sm">{formatNPR(line.unitPrice)}</TableCell>
                        <TableCell className="text-right text-sm font-medium">{formatNPR(line.acceptedQty * line.unitPrice)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex justify-end mt-2 border-t border-border pt-2">
                  <div className="text-sm">
                    <span className="text-muted-foreground">Total: </span>
                    <span className="text-lg font-bold">{formatNPR(selectedGRN.lines.reduce((sum, l) => sum + l.acceptedQty * l.unitPrice, 0))}</span>
                  </div>
                </div>
              </div>

              {selectedGRN.notes && (
                <>
                  <div>
                    <h4 className="text-sm font-medium mb-1">Notes</h4>
                    <p className="text-sm text-muted-foreground">{selectedGRN.notes}</p>
                  </div>
                </>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setGrnViewOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Approve Confirmation Dialog ────────────────────────── */}
      <AlertDialog open={approveOpen} onOpenChange={setApproveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve Purchase Order</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to approve PO {selectedPO?.poNumber} for {selectedPO?.vendor}? This will move the order to &ldquo;Approved&rdquo; status.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-green-600 hover:bg-green-700"
              disabled={updateStatusMutation.isPending}
              onClick={() => {
                if (selectedPO) updateStatusMutation.mutate({ id: selectedPO.id, status: 'approved', approvedBy: 'Admin' })
                setApproveOpen(false)
                setSelectedPO(null)
              }}
            >
              {updateStatusMutation.isPending ? 'Approving...' : 'Approve'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Reject Confirmation Dialog ────────────────────────── */}
      <AlertDialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reject Purchase Order</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to reject PO {selectedPO?.poNumber} for {selectedPO?.vendor}? This will cancel the purchase order.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={updateStatusMutation.isPending}
              onClick={() => {
                if (selectedPO) updateStatusMutation.mutate({ id: selectedPO.id, status: 'cancelled' })
                setRejectOpen(false)
                setSelectedPO(null)
              }}
            >
              {updateStatusMutation.isPending ? 'Rejecting...' : 'Reject'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Status Change Confirmation Dialog ──────────────────── */}
      <AlertDialog open={statusChangeOpen} onOpenChange={setStatusChangeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Update Purchase Order Status</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to update PO {selectedPO?.poNumber} to &ldquo;{nextStatus.charAt(0).toUpperCase() + nextStatus.slice(1)}&rdquo;?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                nextStatus === 'cancelled' && 'bg-red-600 hover:bg-red-700',
                nextStatus === 'delivered' && 'bg-green-600 hover:bg-green-700',
                nextStatus !== 'cancelled' && nextStatus !== 'delivered' && '',
              )}
              disabled={updateStatusMutation.isPending}
              onClick={() => {
                if (selectedPO) updateStatusMutation.mutate({ id: selectedPO.id, status: nextStatus })
                setStatusChangeOpen(false)
                setSelectedPO(null)
              }}
            >
              {updateStatusMutation.isPending ? 'Updating...' : 'Confirm'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Approval success confirmation */}
      <SuccessDialog
        open={!!statusSuccess}
        onOpenChange={(o) => !o && setStatusSuccess(null)}
        title={statusSuccess?.title ?? ''}
        description={statusSuccess?.description}
        details={statusSuccess?.details}
      />

      {/* ── Delete PO Confirmation (draft / cancelled only) ─────── */}
      <AlertDialog open={poDeleteOpen} onOpenChange={setPoDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Purchase Order</AlertDialogTitle>
            <AlertDialogDescription>
              Permanently delete PO <span className="font-mono">{selectedPO?.poNumber}</span> from{' '}
              {selectedPO?.vendor}? This cannot be undone. Only draft and cancelled orders can be deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              disabled={poDeleteMutation.isPending}
              onClick={() => selectedPO && poDeleteMutation.mutate(selectedPO.id)}
            >
              {poDeleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
