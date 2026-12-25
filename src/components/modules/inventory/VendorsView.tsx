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
import { Switch } from '@/components/ui/switch'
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
import { Search, Star, Truck, Plus, Pencil, Trash2, X, Power } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'

// ── Types ────────────────────────────────────────────────────
interface Vendor {
  id: string
  name: string
  contact: string
  phone: string
  email: string
  category: string
  rating: number
  status: string
  lastOrderDate: string
  totalOrders: number
  address?: string
  notes?: string
}

const VENDOR_CATEGORIES = [
  'F&B', 'Linen', 'Amenities', 'HK Supplies', 'Maintenance', 'Technology', 'Miscellaneous',
]

const EMPTY_VENDOR_FORM = {
  name: '',
  contact: '',
  phone: '',
  email: '',
  category: 'Miscellaneous',
  rating: 3,
  status: 'active' as string,
  address: '',
  notes: '',
}

type VendorForm = typeof EMPTY_VENDOR_FORM

// ── API helper ────────────────────────────────────────────────
function fetchVendors() {

  return apiFetch('/api/vendors')
}

// ── Rating Stars ──────────────────────────────────────────────
function RatingInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          onClick={() => onChange(star)}
          className="focus:outline-none"
        >
          <Star
            className={cn(
              'h-5 w-5 transition-colors',
              star <= value ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-gray-600'
            )}
          />
        </button>
      ))}
    </div>
  )
}

import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

function RatingStars({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-1">
      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
      <span className="text-xs font-medium">{rating.toFixed(1)}</span>
    </div>
  )
}

// ── Component ────────────────────────────────────────────────
export function VendorsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterCategory, setFilterCategory] = useState('')
  const [filterStatus, setFilterStatus] = useState('')

  // Dialog states
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [selectedVendor, setSelectedVendor] = useState<Vendor | null>(null)
  const [form, setForm] = useState<VendorForm>(EMPTY_VENDOR_FORM)
  // ⑨ live form validation — vendor name is the only required field
  const [nameTouched, setNameTouched] = useState(false)

  // ── Query ──────────────────────────────────────────────────
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: fetchVendors,
  })

  const filteredVendors = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return (data?.vendors ?? []).filter((v: Vendor) => {
      if (filterCategory && v.category !== filterCategory) return false
      if (filterStatus && v.status !== filterStatus) return false
      if (!q) return true
      return (
        v.name.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.contact ?? '').toLowerCase().includes(q) ||
        (v.phone ?? '').toLowerCase().includes(q) ||
        (v.email ?? '').toLowerCase().includes(q)
      )
    })
  }, [data, searchQuery, filterCategory, filterStatus])

  // Live category list — the constant base set UNIONED with categories that
  // actually exist in the data (never drifts from what the API returns).
  const allCategories = useMemo(() => {
    const live = new Set<string>(VENDOR_CATEGORIES)
    for (const v of data?.vendors ?? []) if (v.category) live.add(v.category)
    return [...live].sort()
  }, [data])

  const filterKey = `${searchQuery}|${filterCategory}|${filterStatus}`
  const sort = useTableSort('name')
  const sortedVendors = useMemo(
    () => sortRows(filteredVendors, sort.sortKey, sort.sortDir, (v, k) => {
      switch (k) {
        case 'name': return v.name
        case 'contact': return v.contact
        case 'category': return v.category
        case 'rating': return v.rating
        case 'lastOrderDate': return v.lastOrderDate ? new Date(v.lastOrderDate).getTime() : null
        case 'totalOrders': return v.totalOrders
        case 'status': return v.status
        default: return (v as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredVendors, sort.sortKey, sort.sortDir],
  )
  const pg = usePagination(sortedVendors.length, filterKey)

  // ⑨ computed field error for the vendor form
  const vendorNameError = !form.name.trim() ? 'Vendor name is required' : undefined

  // ── Mutations ───────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: async (body: VendorForm) => {
      return apiFetch('/api/vendors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success('Vendor created successfully')
      setCreateOpen(false)
      setForm(EMPTY_VENDOR_FORM)
    },
    onError: () => toast.error('Failed to create vendor'),
  })

  const updateMutation = useMutation({
    mutationFn: async (body: VendorForm & { id: string }) => {
      const { id, ...data } = body
      return apiFetch('/api/vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...data }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success('Vendor updated successfully')
      setEditOpen(false)
      setSelectedVendor(null)
      setForm(EMPTY_VENDOR_FORM)
    },
    onError: () => toast.error('Failed to update vendor'),
  })

  const deactivateMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'active' | 'inactive' }) => {
      return apiFetch('/api/vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      })
    },
    onSuccess: (_d, { status }) => {
      queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success(status === 'inactive' ? 'Vendor deactivated' : 'Vendor re-activated')
      setDeleteOpen(false)
      setSelectedVendor(null)
    },
    onError: () => toast.error('Failed to update vendor status'),
  })

  // ── Helpers ─────────────────────────────────────────────────
  const openCreate = () => {
    setForm(EMPTY_VENDOR_FORM)
    setNameTouched(false)
    setCreateOpen(true)
  }

  const openEdit = (vendor: Vendor) => {
    setSelectedVendor(vendor)
    setForm({
      name: vendor.name,
      contact: vendor.contact || '',
      phone: vendor.phone || '',
      email: vendor.email || '',
      category: vendor.category,
      rating: vendor.rating,
      status: vendor.status,
      address: vendor.address || '',
      notes: vendor.notes || '',
    })
    setEditOpen(true)
  }

  const openDelete = (vendor: Vendor) => {
    setSelectedVendor(vendor)
    setDeleteOpen(true)
  }

  return (
    <div className="space-y-2">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Vendor Directory</h1>
          <p className="text-xs text-muted-foreground">Suppliers and vendor management</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            {data?.active ?? 0} active
          </Badge>
          <ExportButton
            filename="vendors" label="Export"
            headers={['Vendor', 'Phone', 'Contact', 'Email', 'Category', 'Rating', 'Status', 'Last Order', 'Total Orders', 'Address']}
            rows={sortedVendors.map((v: Vendor) => [
              v.name, v.phone ?? '', v.contact ?? '', v.email ?? '', v.category,
              v.rating, v.status,
              v.lastOrderDate ? new Date(v.lastOrderDate).toLocaleDateString('en-GB') : '',
              v.totalOrders, v.address ?? '',
            ])}
          />
          <Button className="gap-1" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Vendor
          </Button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid gap-2 sm:grid-cols-3">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <Truck className="h-5 w-5 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">Total Vendors</p>
              <p className="text-lg font-bold">{data?.total ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <Star className="h-5 w-5 text-amber-400" />
            <div>
              <p className="text-xs text-muted-foreground">Avg Rating</p>
              <p className="text-lg font-bold">
                {data?.vendors
                  ? (data.vendors.reduce((s: number, v: Vendor) => s + v.rating, 0) / data.vendors.length).toFixed(1)
                  : '—'}
              </p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <Truck className="h-5 w-5 text-green-600" />
            <div>
              <p className="text-xs text-muted-foreground">Total Orders</p>
              <p className="text-lg font-bold">
                {data?.vendors?.reduce((s: number, v: Vendor) => s + v.totalOrders, 0) ?? '—'}
              </p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters — search, category & status are connected (reset to page 1) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search vendors..."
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
            {allCategories.map((cat) => (
              <SelectItem key={cat} value={cat} className="text-xs">{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterStatus || 'all-status'} onValueChange={(v) => setFilterStatus(v === 'all-status' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[110px] text-xs" aria-label="Filter by status">
            <SelectValue placeholder="All Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-status" className="text-xs">All Status</SelectItem>
            <SelectItem value="active" className="text-xs">Active</SelectItem>
            <SelectItem value="inactive" className="text-xs">Inactive</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Active filter chips */}
      {(searchQuery || filterCategory || filterStatus) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterCategory && <FilterChip label={`Category: ${filterCategory}`} onClear={() => setFilterCategory('')} />}
          {filterStatus && <FilterChip label={`Status: ${filterStatus}`} onClear={() => setFilterStatus('')} />}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (filterCategory ? 1 : 0) + (filterStatus ? 1 : 0)}
            onClear={() => { setSearchInput(''); setFilterCategory(''); setFilterStatus('') }}
          />
        </div>
      ) : null}

      {/* Vendor Table */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table scrollClassName="max-h-[500px] overflow-y-auto">
              <SortProvider value={sort}>
              <TableHeader className="sticky top-0 z-10">
                <TableRow>
                  <SortHeader k="name">Vendor</SortHeader>
                  <SortHeader k="contact">Contact</SortHeader>
                  <SortHeader k="category" className="hidden md:table-cell">Category</SortHeader>
                  <SortHeader k="rating" className="hidden md:table-cell">Rating</SortHeader>
                  <SortHeader k="lastOrderDate" className="hidden lg:table-cell">Last Order</SortHeader>
                  <SortHeader k="totalOrders" align="right">Orders</SortHeader>
                  <SortHeader k="status">Status</SortHeader>
                  <TableHead className="w-[90px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              </SortProvider>
              <TableBody>
                {isError ? (
                  // ③ Error State — vendors query failed
                  <TableRow>
                    <TableCell colSpan={8}>
                      <ErrorState
                        message={(error as Error)?.message}
                        onRetry={() => void refetch()}
                        retryLabel="Reload vendors"
                      />
                    </TableCell>
                  </TableRow>
                ) : isLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-4">
                      <LoadingState variant="table" rows={8} columns={6} />
                    </TableCell>
                  </TableRow>
                ) : filteredVendors.length === 0 ? (
                  (searchQuery || filterCategory) ? (
                    // ⑥ No Results — search/category filter matched nothing
                    <TableRow>
                      <TableCell colSpan={8}>
                        <NoResultsState
                          query={searchQuery || undefined}
                          searchLabel="vendors"
                          filterNote={filterCategory ? `Category: ${filterCategory}` : undefined}
                          onClear={() => { setSearchQuery(''); setFilterCategory('') }}
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    // ① Empty — no vendors at all
                    <TableRow>
                      <TableCell colSpan={8}>
                        <EmptyState
                          icon={Truck}
                          title="No vendors yet"
                          description="Add suppliers to the directory to start raising purchase orders."
                          action={
                            <Button size="sm" className="gap-1" onClick={openCreate}>
                              <Plus className="h-3.5 w-3.5" />
                              Add Vendor
                            </Button>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  )
                ) : (
                  pg.slice(sortedVendors).map((vendor: Vendor) => (
                    <TableRow key={vendor.id}>
                      <TableCell>
                        <div>
                          <p className="font-medium">{vendor.name}</p>
                          <p className="text-xs text-muted-foreground">{vendor.phone || '—'}</p>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{vendor.contact || '—'}</TableCell>
                      <TableCell className="hidden md:table-cell text-xs">{vendor.category}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <RatingStars rating={vendor.rating} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-xs">
                        {vendor.lastOrderDate
                          ? new Date(vendor.lastOrderDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                          : '—'}
                      </TableCell>
                      <TableCell className="text-center font-medium">{vendor.totalOrders}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={
                          vendor.status === 'active'
                            ? 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300'
                            : 'border-border bg-gray-50 text-gray-500 dark:bg-gray-900 dark:text-gray-400'
                        }>
                          {vendor.status === 'active' ? 'Active' : 'Inactive'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(vendor)} title="Edit vendor">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          {vendor.status === 'active' ? (
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => openDelete(vendor)} title="Deactivate vendor">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-green-600 hover:text-green-700" onClick={() => deactivateMutation.mutate({ id: vendor.id, status: 'active' })} title="Re-activate vendor">
                              <Power className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
          </Table>
          {!isLoading && !isError && sortedVendors.length > 0 && (
            <PaginationBar
              page={pg.page}
              pageSize={pg.pageSize}
              total={sortedVendors.length}
              onPage={pg.onPage}
              onPageSize={pg.onPageSize}
              label="vendors"
            />
          )}
        </CardContent>
      </Card>

      {/* ── Create Vendor Dialog ─────────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Vendor</DialogTitle>
            <DialogDescription>Add a new vendor to the directory.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Vendor Name *</Label>
                <Input
                  placeholder="e.g., ABC Supplies"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={(nameTouched && !!vendorNameError) || undefined}
                />
                {nameTouched && <FieldError>{vendorNameError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Contact Person</Label>
                <Input placeholder="e.g., John Doe" value={form.contact} onChange={(e) => setForm((f) => ({ ...f, contact: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Phone</Label>
                <Input placeholder="e.g., +977-1234567890" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Email</Label>
                <Input inputMode="email" type="email" placeholder="e.g., vendor@example.com" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Category *</Label>
                <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {VENDOR_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Address</Label>
                <Input placeholder="Vendor address" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Rating</Label>
                <RatingInput value={form.rating} onChange={(v) => setForm((f) => ({ ...f, rating: v }))} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Notes</Label>
                <Textarea placeholder="Additional notes..." value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={form.status === 'active'} onCheckedChange={(checked) => setForm((f) => ({ ...f, status: checked ? 'active' : 'inactive' }))} />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={() => createMutation.mutate(form)} disabled={!form.name.trim() || createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Add Vendor'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit Vendor Dialog ───────────────────────────────── */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Vendor</DialogTitle>
            <DialogDescription>Update vendor details.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Vendor Name *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={(nameTouched && !!vendorNameError) || undefined}
                />
                {nameTouched && <FieldError>{vendorNameError}</FieldError>}
              </div>
              <div className="space-y-2">
                <Label>Contact Person</Label>
                <Input value={form.contact} onChange={(e) => setForm((f) => ({ ...f, contact: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Phone</Label>
                <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Email</Label>
                <Input inputMode="email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Category *</Label>
                <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {VENDOR_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Address</Label>
                <Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Rating</Label>
                <RatingInput value={form.rating} onChange={(v) => setForm((f) => ({ ...f, rating: v }))} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Notes</Label>
                <Textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={form.status === 'active'} onCheckedChange={(checked) => setForm((f) => ({ ...f, status: checked ? 'active' : 'inactive' }))} />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={() => selectedVendor && updateMutation.mutate({ id: selectedVendor.id, ...form })} disabled={!form.name.trim() || updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Deactivate Confirmation Dialog ────────────────────── */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate Vendor</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to deactivate &ldquo;{selectedVendor?.name}&rdquo;? The vendor will be marked as inactive but can be reactivated later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => selectedVendor && deactivateMutation.mutate({ id: selectedVendor.id, status: 'inactive' })}
              disabled={deactivateMutation.isPending}
            >
              {deactivateMutation.isPending ? 'Deactivating...' : 'Deactivate'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
