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
  ClipboardList, AlertTriangle, CheckCircle, Plus, Eye, Pencil,
  ThumbsUp, ThumbsDown, PackageCheck, Trash2, Search, X, MinusCircle, PlusCircle, FileText,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatDateShort, formatDateTime } from '@/lib/format'
import { usePropertyStore, useAuthStore, useNavigationStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import { AdDateField } from '@/components/shared/miti-date-picker'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'

// ── Types ────────────────────────────────────────────────────
interface RequisitionItem {
  name: string
  quantity: string
  unit: string
}

interface Requisition {
  id: string
  requestDate: string
  department: string
  requestor: string
  items: RequisitionItem[]
  status: string
  priority: string
  totalItems: number
  notes?: string
  approvedBy?: string
  approvedAt?: string
}

const DEPARTMENTS = [
  'Kitchen', 'Housekeeping', 'Front Desk', 'Engineering', 'F&B', 'Spa', 'Laundry',
]

const PRIORITIES = ['High', 'Normal', 'Low']

const EMPTY_REQ_ITEM = { name: '', quantity: '', unit: 'pcs' }

const EMPTY_REQ_FORM = {
  department: 'Kitchen',
  requestor: '',
  priority: 'Normal',
  notes: '',
  items: [{ ...EMPTY_REQ_ITEM }],
}

type ReqForm = typeof EMPTY_REQ_FORM

// ── API helpers ──────────────────────────────────────────────
function fetchRequisitions() {

  return apiFetch('/api/requisitions')
}

// ── Component ────────────────────────────────────────────────
export function RequisitionsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const authUser = useAuthStore(s => s.user)
  const navigateTo = useNavigationStore(s => s.navigateTo)
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [statusFilter, setStatusFilter] = useState('all')
  const [deptFilter, setDeptFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')

  // Generate-PO dialog state (approved requisition → purchase order)
  const [poOpen, setPoOpen] = useState(false)
  const [poVendorId, setPoVendorId] = useState('')
  const [poExpected, setPoExpected] = useState('')

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [viewOpen, setViewOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [selectedReq, setSelectedReq] = useState<Requisition | null>(null)
  const [form, setForm] = useState<ReqForm>(EMPTY_REQ_FORM)
  // ⑨ live form validation — requestor + at least one valid item line
  const [requestorTouched, setRequestorTouched] = useState(false)
  const [itemsTouched, setItemsTouched] = useState(false)

  // ── Query ──────────────────────────────────────────────────
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['requisitions', pid],
    queryFn: fetchRequisitions,
    // Defensive parse: ensure `items` is always an array, even if the API
    // returns it as a raw JSON string (e.g., from Prisma String column).
    select: (raw) => ({
      ...raw,
      requisitions: (raw.requisitions ?? []).map((req: Requisition) => ({
        ...req,
        items: Array.isArray(req.items)
          ? req.items
          : typeof req.items === 'string'
            ? (JSON.parse(req.items || '[]') as RequisitionItem[])
            : [],
      })),
    }),
  })

  // Vendors + inventory items — used by the Generate-PO flow
  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: () => apiFetch<{ vendors: { id: string; name: string; category: string; status: string }[] }>('/api/vendors'),
  })
  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: { id: string; name: string; unitCost: number }[] }>('/api/inventory'),
  })

  const filteredReqs = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return ((data as any)?.requisitions ?? []).filter((req: Requisition) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false
      if (deptFilter !== 'all' && req.department !== deptFilter) return false
      if (priorityFilter !== 'all' && req.priority !== priorityFilter) return false
      if (!q) return true
      return (
        req.requestor.toLowerCase().includes(q) ||
        req.department.toLowerCase().includes(q) ||
        req.id.toLowerCase().includes(q) ||
        req.items.some((i) => i.name.toLowerCase().includes(q))
      )
    })
  }, [data, searchQuery, statusFilter, deptFilter, priorityFilter])

  const filterKey = `${searchQuery}|${statusFilter}|${deptFilter}|${priorityFilter}`
  const sort = useTableSort('requestDate', 'desc')
  const sortedReqs = useMemo(
    () => sortRows(filteredReqs, sort.sortKey, sort.sortDir, (r, k) => {
      switch (k) {
        case 'requestDate': return new Date(r.requestDate).getTime()
        case 'department': return r.department
        case 'requestor': return r.requestor
        case 'totalItems': return r.totalItems
        case 'priority': return r.priority
        case 'status': return r.status
        default: return (r as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredReqs, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedReqs.length, filterKey)

  const liveDepartments = useMemo(() => {
    const set = new Set<string>(DEPARTMENTS)
    for (const r of (data as any)?.requisitions ?? []) if (r.department) set.add(r.department)
    return [...set].sort()
  }, [data])

  // ⑨ computed form errors for the requisition form
  const requestorError = !form.requestor.trim() ? 'Requestor is required' : undefined
  const hasValidItems = form.items.some((i) => i.name.trim() && Number(i.quantity) > 0)
  const itemsError = hasValidItems
    ? undefined
    : 'Add at least one item with a name and a positive quantity'
  const formHasErrors = !!requestorError || !!itemsError

  // ── Mutations ───────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: async (body: ReqForm) => {
      return apiFetch('/api/requisitions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          department: body.department,
          requestor: body.requestor,
          priority: body.priority.toLowerCase(),
          notes: body.notes,
          items: body.items.filter((i) => i.name && i.quantity),
          totalItems: body.items.filter((i) => i.name && i.quantity).length,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['requisitions', pid] })
      toast.success('Requisition created successfully')
      setCreateOpen(false)
      setForm(EMPTY_REQ_FORM)
    },
    onError: () => toast.error('Failed to create requisition'),
  })

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...body }: { id: string; [key: string]: unknown }) => {
      return apiFetch('/api/requisitions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...body }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['requisitions', pid] })
      toast.success('Requisition updated successfully')
      setEditOpen(false)
      setSelectedReq(null)
      setForm(EMPTY_REQ_FORM)
    },
    onError: () => toast.error('Failed to update requisition'),
  })

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const approver =
        authUser?.firstName || authUser?.lastName
          ? `${authUser.firstName ?? ''} ${authUser.lastName ?? ''}`.trim()
          : 'Manager'
      return apiFetch('/api/requisitions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          status === 'approved'
            ? { id, status, approvedBy: approver, approvedAt: new Date().toISOString() }
            : { id, status },
        ),
      })
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['requisitions', pid] })
      toast.success(`Requisition ${variables.status === 'approved' ? 'approved' : variables.status === 'rejected' ? 'rejected' : variables.status === 'received' ? 'marked as received' : 'updated'}`)
      setSelectedReq(null)
    },
    onError: () => toast.error('Failed to update requisition status'),
  })

  // Real delete — the dedicated [id] DELETE route (previously the delete
  // button faked it by setting status:'rejected').
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiFetch(`/api/requisitions/${id}`, { method: 'DELETE' })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['requisitions', pid] })
      toast.success('Requisition deleted')
      setDeleteOpen(false)
      setSelectedReq(null)
    },
    onError: () => toast.error('Failed to delete requisition'),
  })

  // ── Generate PO from an approved requisition ────────────────
  // Creates a draft purchase order pre-filled with the requisition's items
  // (unit costs matched from the inventory master by name) and marks the
  // requisition as "ordered" — closing the requisition → PO loop.
  const generatePOMutation = useMutation({
    mutationFn: async () => {
      if (!selectedReq) throw new Error('No requisition selected')
      const vendor = (vendorsData?.vendors ?? []).find((v) => v.id === poVendorId)
      if (!vendor) throw new Error('Select a vendor first')

      const invItems = inventoryData?.items ?? []
      const items = selectedReq.items.map((i) => {
        const match = invItems.find(
          (inv) => inv.name.toLowerCase().trim() === i.name.toLowerCase().trim(),
        )
        return {
          name: i.name,
          quantity: Number(i.quantity) || 0,
          unitPrice: match ? match.unitCost : 0,
          unit: i.unit,
        }
      })

      return apiFetch<{ poNumber: string }>('/api/inventory/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendor: vendor.name,
          vendorId: vendor.id,
          items,
          priority: selectedReq.priority,
          expectedDelivery: poExpected || undefined,
          notes: `From requisition #${selectedReq.id.slice(-8)} (${selectedReq.department} — ${selectedReq.requestor})${selectedReq.notes ? `: ${selectedReq.notes}` : ''}`,
        }),
      })
    },
    onSuccess: async (po) => {
      queryClient.invalidateQueries({ queryKey: ['purchase-orders', pid] })
      if (selectedReq) {
        await apiFetch('/api/requisitions', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedReq.id, status: 'ordered' }),
        })
      }
      queryClient.invalidateQueries({ queryKey: ['requisitions', pid] })
      toast.success(`Purchase order ${po?.poNumber ?? ''} created — requisition marked as ordered`)
      setPoOpen(false)
      setSelectedReq(null)
      setPoVendorId('')
      setPoExpected('')
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Failed to generate purchase order'),
  })

  const openGeneratePO = (req: Requisition) => {
    setSelectedReq(req)
    setPoVendorId('')
    setPoExpected('')
    setPoOpen(true)
  }

  // ── Helpers ─────────────────────────────────────────────────
  const openCreate = () => {
    setForm(EMPTY_REQ_FORM)
    setRequestorTouched(false)
    setItemsTouched(false)
    setCreateOpen(true)
  }

  const openEdit = (req: Requisition) => {
    setSelectedReq(req)
    setForm({
      department: req.department,
      requestor: req.requestor,
      priority: req.priority.charAt(0).toUpperCase() + req.priority.slice(1),
      notes: req.notes || '',
      items: req.items.length > 0 ? req.items : [{ ...EMPTY_REQ_ITEM }],
    })
    setEditOpen(true)
  }

  const openView = (req: Requisition) => {
    setSelectedReq(req)
    setViewOpen(true)
  }

  const openDelete = (req: Requisition) => {
    setSelectedReq(req)
    setDeleteOpen(true)
  }

  const updateFormItems = (newItems: RequisitionItem[]) => {
    setForm((f) => ({ ...f, items: newItems }))
  }

  // ── Colors ────────────────────────────────────────────────────
  const statusColors: Record<string, string> = {
    pending: 'border-yellow-300 bg-yellow-50 text-yellow-700 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-300',
    approved: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
    rejected: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
    received: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
    ordered: 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950 dark:text-cyan-300',
  }

  const priorityColors: Record<string, string> = {
    high: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
    normal: 'border-border bg-gray-50 text-gray-600 dark:bg-gray-900 dark:text-gray-400',
    low: 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
  }

  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Requisitions</h1>
          <p className="text-xs text-muted-foreground">Purchase requisitions and supply requests</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            {(data as any)?.total ?? 0} requisitions
          </Badge>
          <ExportButton
            filename="requisitions" label="Export"
            headers={['ID', 'Date', 'Department', 'Requestor', 'Items', 'Priority', 'Status', 'Approved By', 'Notes']}
            rows={sortedReqs.map((r: Requisition) => [
              r.id.slice(-8),
              new Date(r.requestDate).toLocaleDateString('en-GB'),
              r.department,
              r.requestor,
              r.items.map((i) => `${i.name} (${i.quantity} ${i.unit})`).join('; '),
              r.priority,
              r.status,
              r.approvedBy ?? '',
              r.notes ?? '',
            ])}
          />
          <Button className="gap-1" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New Requisition
          </Button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-2 sm:grid-cols-3">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-yellow-100 dark:bg-yellow-950">
              <AlertTriangle className="h-5 w-5 text-yellow-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Pending</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.pending ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <CheckCircle className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Approved</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.approved ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <ClipboardList className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Received</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.received ?? '—'}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters — search, status, department & priority are connected */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search requestor, department, item..."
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
        <div className="relative">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className={cn('w-[120px] h-7 text-xs', statusFilter !== 'all' && 'pr-8')}>
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="ordered">Ordered</SelectItem>
              <SelectItem value="received">Received</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger size="sm" className="h-7 w-[140px] text-xs" aria-label="Filter by department">
            <SelectValue placeholder="All Departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Departments</SelectItem>
            {liveDepartments.map((d: string) => (
              <SelectItem key={d} value={d}>{d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger size="sm" className="h-7 w-[110px] text-xs" aria-label="Filter by priority">
            <SelectValue placeholder="All Priority" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Priority</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="normal">Normal</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Active filter chips */}
      {(searchQuery || statusFilter !== 'all' || deptFilter !== 'all' || priorityFilter !== 'all') ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {statusFilter !== 'all' && <FilterChip label={`Status: ${statusFilter}`} onClear={() => setStatusFilter('all')} />}
          {deptFilter !== 'all' && <FilterChip label={`Dept: ${deptFilter}`} onClear={() => setDeptFilter('all')} />}
          {priorityFilter !== 'all' && <FilterChip label={`Priority: ${priorityFilter}`} onClear={() => setPriorityFilter('all')} />}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (deptFilter !== 'all' ? 1 : 0) + (priorityFilter !== 'all' ? 1 : 0)}
            onClear={() => { setSearchInput(''); setStatusFilter('all'); setDeptFilter('all'); setPriorityFilter('all') }}
          />
        </div>
      ) : null}

      {/* Requisitions Table */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table scrollClassName="max-h-[500px] overflow-y-auto">
              <SortProvider value={sort}>
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <TableHead>ID</TableHead>
                  <SortHeader k="requestDate">Date</SortHeader>
                  <SortHeader k="department">Department</SortHeader>
                  <SortHeader k="requestor">Requestor</SortHeader>
                  <SortHeader k="totalItems" align="right">Items</SortHeader>
                  <SortHeader k="priority">Priority</SortHeader>
                  <SortHeader k="status">Status</SortHeader>
                  <TableHead className="w-[170px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              </SortProvider>
              <TableBody>
                {isError ? (
                  // ③ Error State — requisitions query failed
                  <TableRow>
                    <TableCell colSpan={8}>
                      <ErrorState
                        message={(error as Error)?.message}
                        onRetry={() => void refetch()}
                        retryLabel="Reload requisitions"
                      />
                    </TableCell>
                  </TableRow>
                ) : isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-4">
                      <LoadingState variant="table" rows={6} columns={6} />
                    </TableCell>
                  </TableRow>
                ) : filteredReqs?.length === 0 ? (
                  (searchQuery || statusFilter !== 'all') ? (
                    // ⑥ No Results — search/status filter matched nothing
                    <TableRow>
                      <TableCell colSpan={8}>
                        <NoResultsState
                          query={searchQuery || undefined}
                          searchLabel="requisitions"
                          filterNote={statusFilter !== 'all' ? `Status: ${statusFilter}` : undefined}
                          onClear={() => { setSearchQuery(''); setStatusFilter('all') }}
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    // ① Empty — no requisitions at all
                    <TableRow>
                      <TableCell colSpan={8}>
                        <EmptyState
                          icon={ClipboardList}
                          title="No requisitions yet"
                          description="Departments raise requisitions here for supplies they need."
                          action={
                            <Button size="sm" className="gap-1" onClick={openCreate}>
                              <Plus className="h-3.5 w-3.5" />
                              New Requisition
                            </Button>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  )
                ) : (
                  pg.slice(sortedReqs).map((req: Requisition) => (
                    <TableRow key={req.id}>
                      <TableCell className="font-mono text-xs">{req.id.slice(-8)}</TableCell>
                      <TableCell className="text-xs">
                        {formatDateShort(req.requestDate)}
                      </TableCell>
                      <TableCell className="text-xs">{req.department}</TableCell>
                      <TableCell className="text-xs">{req.requestor}</TableCell>
                      <TableCell>
                        <div className="space-y-0.5">
                          {req.items.slice(0, 2).map((item, idx) => (
                            <p key={idx} className="text-xs text-muted-foreground">
                              {item.name} ({item.quantity} {item.unit})
                            </p>
                          ))}
                          {req.items.length > 2 && (
                            <p className="text-xs text-muted-foreground">+{req.items.length - 2} more</p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={priorityColors[req.priority] ?? ''}>
                          <span className="capitalize">{req.priority}</span>
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={statusColors[req.status] ?? ''}>
                          <span className="capitalize">{req.status}</span>
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openView(req)} title="View">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {req.status === 'pending' && (
                            <>
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(req)} title="Edit">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-green-600 hover:text-green-700" onClick={() => statusMutation.mutate({ id: req.id, status: 'approved' })} title="Approve">
                                <ThumbsUp className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => statusMutation.mutate({ id: req.id, status: 'rejected' })} title="Reject">
                                <ThumbsDown className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => openDelete(req)} title="Delete">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                          {req.status === 'approved' && (
                            <>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-cyan-600 hover:text-cyan-700" onClick={() => openGeneratePO(req)} title="Generate Purchase Order">
                                <FileText className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-blue-600 hover:text-blue-700" onClick={() => statusMutation.mutate({ id: req.id, status: 'received' })} title="Mark Received">
                                <PackageCheck className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
          </Table>
          {!isLoading && !isError && sortedReqs.length > 0 && (
            <PaginationBar
              page={pg.page}
              pageSize={pg.pageSize}
              total={sortedReqs.length}
              onPage={pg.onPage}
              onPageSize={pg.onPageSize}
              label="requisitions"
            />
          )}
        </CardContent>
      </Card>

      {/* ── Create Requisition Dialog ────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Requisition</DialogTitle>
            <DialogDescription>Create a new supply requisition.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Department *</Label>
                <Select value={form.department} onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Requestor *</Label>
                <Input
                  placeholder="e.g., Chef Raj"
                  value={form.requestor}
                  onChange={(e) => setForm((f) => ({ ...f, requestor: e.target.value }))}
                  onBlur={() => setRequestorTouched(true)}
                  aria-invalid={(requestorTouched && !!requestorError) || undefined}
                />
                {requestorTouched && <FieldError>{requestorError}</FieldError>}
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
            </div>

            {/* Items list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">Items *</Label>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => { setItemsTouched(true); updateFormItems([...form.items, { ...EMPTY_REQ_ITEM }]) }}>
                  <PlusCircle className="h-3 w-3" /> Add Item
                </Button>
              </div>
              {itemsTouched && <FieldError>{itemsError}</FieldError>}
              {form.items.map((item, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <div className="flex-1 space-y-2">
                    <div className="grid grid-cols-[1fr_70px_60px] gap-2">
                      <Input
                        placeholder="Item name"
                        value={item.name}
                        aria-invalid={(itemsTouched && !item.name.trim() && !!item.quantity.trim()) || undefined}
                        onChange={(e) => {
                          setItemsTouched(true)
                          const newItems = [...form.items]
                          newItems[idx] = { ...newItems[idx], name: e.target.value }
                          updateFormItems(newItems)
                        }}
                      />
                      <Input
                        placeholder="Qty"
                        inputMode="numeric"
                        value={item.quantity}
                        aria-invalid={(itemsTouched && !!item.name.trim() && !(Number(item.quantity) > 0)) || undefined}
                        onChange={(e) => {
                          setItemsTouched(true)
                          const newItems = [...form.items]
                          newItems[idx] = { ...newItems[idx], quantity: e.target.value }
                          updateFormItems(newItems)
                        }}
                      />
                      <Input placeholder="Unit" value={item.unit} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], unit: e.target.value }
                        updateFormItems(newItems)
                      }} />
                    </div>
                    {itemsTouched && !!item.name.trim() && !(Number(item.quantity) > 0) && (
                      <FieldError>Quantity must be a positive number</FieldError>
                    )}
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
            </div>

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea placeholder="Additional notes..." value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={() => createMutation.mutate(form)} disabled={formHasErrors || createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Submit Requisition'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit Requisition Dialog ────────────────────────────── */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Requisition</DialogTitle>
            <DialogDescription>Update items, priority, or notes for a pending requisition.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Department</Label>
                <Select value={form.department} onValueChange={(v) => setForm((f) => ({ ...f, department: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Select value={form.priority} onValueChange={(v) => setForm((f) => ({ ...f, priority: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Items list */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-medium">Items</Label>
                <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => updateFormItems([...form.items, { ...EMPTY_REQ_ITEM }])}>
                  <PlusCircle className="h-3 w-3" /> Add Item
                </Button>
              </div>
              {form.items.map((item, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <div className="flex-1 space-y-2">
                    <div className="grid grid-cols-[1fr_70px_60px] gap-2">
                      <Input placeholder="Item name" value={item.name} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], name: e.target.value }
                        updateFormItems(newItems)
                      }} />
                      <Input placeholder="Qty" value={item.quantity} onChange={(e) => {
                        const newItems = [...form.items]
                        newItems[idx] = { ...newItems[idx], quantity: e.target.value }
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
            </div>

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={() => {
              if (!selectedReq) return
              updateMutation.mutate({
                id: selectedReq.id,
                items: form.items.filter((i) => i.name && i.quantity),
                priority: form.priority.toLowerCase(),
                notes: form.notes,
                totalItems: form.items.filter((i) => i.name && i.quantity).length,
              })
            }} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── View Requisition Dialog ────────────────────────────── */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Requisition Details</DialogTitle>
            <DialogDescription>Full requisition information.</DialogDescription>
          </DialogHeader>
          {selectedReq && (
            <div className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div>
                  <span className="text-muted-foreground">ID:</span>{' '}
                  <span className="font-mono">{selectedReq.id.slice(-8)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Date:</span>{' '}
                  <span>{formatDateShort(selectedReq.requestDate)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Department:</span>{' '}
                  <span className="font-medium">{selectedReq.department}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Requestor:</span>{' '}
                  <span className="font-medium">{selectedReq.requestor}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Priority:</span>{' '}
                  <Badge variant="outline" className={priorityColors[selectedReq.priority] ?? ''}>
                    <span className="capitalize">{selectedReq.priority}</span>
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Status:</span>{' '}
                  <Badge variant="outline" className={statusColors[selectedReq.status] ?? ''}>
                    <span className="capitalize">{selectedReq.status}</span>
                  </Badge>
                </div>
              </div>

              <div>
                <h4 className="text-sm font-medium mb-2">Items ({selectedReq.items.length})</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-center">Quantity</TableHead>
                      <TableHead>Unit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedReq.items.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-sm">{item.name}</TableCell>
                        <TableCell className="text-center text-sm font-medium">{item.quantity}</TableCell>
                        <TableCell className="text-sm">{item.unit}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {selectedReq.notes && (
                <>
                  <div>
                    <h4 className="text-sm font-medium mb-1">Notes</h4>
                    <p className="text-sm text-muted-foreground">{selectedReq.notes}</p>
                  </div>
                </>
              )}

              {(selectedReq.approvedBy || selectedReq.approvedAt) && (
                <>
                  <div className="text-sm space-y-1">
                    <h4 className="font-medium">Approval History</h4>
                    {selectedReq.approvedBy && (
                      <p><span className="text-muted-foreground">Approved By:</span> {selectedReq.approvedBy}</p>
                    )}
                    {selectedReq.approvedAt && (
                      <p><span className="text-muted-foreground">Approved At:</span> {formatDateTime(selectedReq.approvedAt)}</p>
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

      {/* ── Delete Confirmation Dialog ─────────────────────────── */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Requisition</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this requisition from {selectedReq?.department}? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => selectedReq && deleteMutation.mutate(selectedReq.id)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Generate PO Dialog (approved requisition → purchase order) ── */}
      <Dialog open={poOpen} onOpenChange={setPoOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-cyan-600" />
              Generate Purchase Order
            </DialogTitle>
            <DialogDescription>
              Creates a draft PO pre-filled with the requisition&apos;s items and marks the requisition as ordered.
            </DialogDescription>
          </DialogHeader>
          {selectedReq && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/40 p-3 text-xs">
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span><span className="text-muted-foreground">Req:</span> <span className="font-mono">#{selectedReq.id.slice(-8)}</span></span>
                  <span><span className="text-muted-foreground">Dept:</span> {selectedReq.department}</span>
                  <span><span className="text-muted-foreground">Priority:</span> <span className="capitalize">{selectedReq.priority}</span></span>
                </div>
                <div className="mt-2 space-y-1">
                  {selectedReq.items.map((item, idx) => (
                    <p key={idx} className="flex justify-between">
                      <span className="font-medium">{item.name}</span>
                      <span className="text-muted-foreground">{item.quantity} {item.unit}</span>
                    </p>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Vendor *</Label>
                <Select value={poVendorId} onValueChange={setPoVendorId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select vendor for this order" />
                  </SelectTrigger>
                  <SelectContent>
                    {(vendorsData?.vendors ?? []).filter((v) => v.status !== 'inactive').map((v) => (
                      <SelectItem key={v.id} value={v.id}>{v.name} · {v.category}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Expected Delivery (optional)</Label>
                <AdDateField
  value={poExpected}
  onChange={(v) => setPoExpected(v)}
/>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPoOpen(false)}>Cancel</Button>
            <Button
              className="gap-1"
              onClick={() => generatePOMutation.mutate()}
              disabled={!poVendorId || generatePOMutation.isPending}
            >
              {generatePOMutation.isPending ? 'Creating PO...' : 'Create Purchase Order'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
