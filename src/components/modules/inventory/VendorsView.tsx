'use client'

import { toast } from 'sonner'
import { useCallback, useMemo, useState } from 'react'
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
import { Search, Star, Truck, Plus, Pencil, Trash2, X, Power, Link2, UserRound } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import {
  SortProvider, SortHeader, useTableSort, sortRows,
  usePagination, PaginationBar, ExportButton, FilterChip, ClearFiltersButton, useDebounced,
} from './inventory-table'
import { GuestProfileFormDialog } from '@/components/shared/guest-profile-form'
import { GuestProfileSheet, type Guest } from '../crm/GuestProfilesView'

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
  crmGuestId?: string | null
}

// Minimal CRM guest shape used for linking + the profile sheet
interface CrmGuestRef {
  id: string
  firstName: string
  lastName: string
  title?: string | null
  category?: string | null
  companyName?: string | null
  phone?: string | null
  email?: string | null
  vatPanNumber?: string | null
  vipLevel?: string
  loyaltyPoints?: number
  loyaltyTier?: string
  totalStays?: number
  totalRevenue?: number
  createdAt: string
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

  // CRM link state — link dialog, profile search, view-profile sheet
  const [linkVendor, setLinkVendor] = useState<Vendor | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkSearch, setLinkSearch] = useState('')
  const [viewGuest, setViewGuest] = useState<Guest | null>(null)
  const [profileFormOpen, setProfileFormOpen] = useState(false)
  const [profileFormInitial, setProfileFormInitial] = useState<Guest | null>(null)

  // ── Query ──────────────────────────────────────────────────
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: fetchVendors,
  })

  // CRM guest/company profiles — powers the vendor ↔ CRM link
  const { data: guestsData } = useQuery({
    queryKey: ['guests', pid, 'vendor-link'],
    queryFn: () => apiFetch<{ guests: CrmGuestRef[] }>('/api/guests'),
  })
  const guests = useMemo(() => guestsData?.guests ?? [], [guestsData])
  const guestById = useMemo(() => {
    const m = new Map<string, CrmGuestRef>()
    guests.forEach((g) => m.set(g.id, g))
    return m
  }, [guests])

  const guestName = useCallback((id?: string | null) => {
    if (!id) return null
    const g = guestById.get(id)
    return g ? `${g.firstName} ${g.lastName}`.trim() : null
  }, [guestById])

  // Profiles shown in the link dialog (searchable client-side)
  const linkableGuests = useMemo(() => {
    const q = linkSearch.trim().toLowerCase()
    if (!q) return guests
    return guests.filter((g) =>
      `${g.firstName} ${g.lastName}`.toLowerCase().includes(q) ||
      (g.companyName ?? '').toLowerCase().includes(q) ||
      (g.phone ?? '').toLowerCase().includes(q) ||
      (g.category ?? '').toLowerCase().includes(q))
  }, [guests, linkSearch])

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
        case 'crm': return guestName(v.crmGuestId)
        default: return (v as unknown as Record<string, unknown>)[k]
      }
    }),
    [filteredVendors, sort.sortKey, sort.sortDir, guestName],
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

  // Link / unlink a vendor to a CRM Guest/Company profile
  const linkMutation = useMutation({
    mutationFn: async ({ id, crmGuestId }: { id: string; crmGuestId: string | null }) => {
      return apiFetch('/api/vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, crmGuestId }),
      })
    },
    onSuccess: (_d, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['vendors', pid] })
      toast.success(vars.crmGuestId ? 'Vendor linked to CRM profile' : 'CRM profile unlinked')
      if (!vars.crmGuestId) setLinkOpen(false)
    },
    onError: () => toast.error('Failed to update CRM link'),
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

  // ── CRM link helpers ─────────────────────────────────
  const openLink = (vendor: Vendor) => {
    setLinkVendor(vendor)
    setLinkSearch('')
    setLinkOpen(true)
  }

  const openViewGuest = (vendor: Vendor) => {
    const g = vendor.crmGuestId ? guestById.get(vendor.crmGuestId) : undefined
    if (!g) {
      toast.error('Linked profile not found — it may have been deleted')
      return
    }
    setViewGuest(g as unknown as Guest)
  }

  const editLinkedGuest = (guest: Guest) => {
    setViewGuest(null)
    setProfileFormInitial(guest)
    setProfileFormOpen(true)
  }

  return (
    <div className="space-y-1.5">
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
                  <SortHeader k="crm" className="hidden xl:table-cell">CRM Profile</SortHeader>
                  <SortHeader k="status">Status</SortHeader>
                  <TableHead className="w-[112px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              </SortProvider>
              <TableBody>
                {isError ? (
                  // ③ Error State — vendors query failed
                  <TableRow>
                    <TableCell colSpan={9}>
                      <ErrorState
                        message={(error as Error)?.message}
                        onRetry={() => void refetch()}
                        retryLabel="Reload vendors"
                      />
                    </TableCell>
                  </TableRow>
                ) : isLoading ? (
                  <TableRow>
                    <TableCell colSpan={9} className="py-4">
                      <LoadingState variant="table" rows={8} columns={6} />
                    </TableCell>
                  </TableRow>
                ) : filteredVendors.length === 0 ? (
                  (searchQuery || filterCategory) ? (
                    // ⑥ No Results — search/category filter matched nothing
                    <TableRow>
                      <TableCell colSpan={9}>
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
                      <TableCell colSpan={9}>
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
                      <TableCell className="hidden xl:table-cell">
                        {guestName(vendor.crmGuestId) ? (
                          <button
                            type="button"
                            onClick={() => openLink(vendor)}
                            title="Manage CRM profile link"
                            className="inline-flex max-w-[140px] items-center gap-1 rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-medium text-cyan-800 transition-colors hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 dark:hover:bg-cyan-900/60"
                          >
                            <UserRound className="size-3 shrink-0" />
                            <span className="truncate">{guestName(vendor.crmGuestId)}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openLink(vendor)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-cyan-700 dark:hover:text-cyan-400"
                            title="Link a CRM profile"
                          >
                            <Link2 className="size-3" /> Link
                          </button>
                        )}
                      </TableCell>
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
                          <Button
                            variant="ghost" size="icon" className="h-7 w-7 text-cyan-700 hover:text-cyan-800 dark:text-cyan-400"
                            onClick={() => openLink(vendor)}
                            title="CRM profile link"
                            aria-label={`CRM profile link for ${vendor.name}`}
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </Button>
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

      {/* ── CRM Profile Link Dialog ─────────────────────────────── */}
      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Link2 className="size-4 text-cyan-600" /> CRM Profile Link
            </DialogTitle>
            <DialogDescription>
              Link &ldquo;{linkVendor?.name}&rdquo; to a Guest/Company profile — purchase bills can then
              carry the profile&rsquo;s company details and VAT/PAN.
            </DialogDescription>
          </DialogHeader>

          {/* Currently linked profile */}
          {linkVendor?.crmGuestId && guestById.get(linkVendor.crmGuestId) && (() => {
            const g = guestById.get(linkVendor.crmGuestId)!
            return (
              <div className="rounded-lg border border-cyan-200 bg-cyan-50/60 p-3 dark:border-cyan-900 dark:bg-cyan-950/40">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-cyan-700 dark:text-cyan-400">Currently linked</p>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{`${g.firstName} ${g.lastName}`.trim()}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[g.companyName, g.category, g.phone].filter(Boolean).join(' · ') || 'No extra details'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="outline" size="sm" className="h-7 gap-1 text-xs"
                      onClick={() => { const v = linkVendor; setLinkOpen(false); if (v) openViewGuest(v) }}
                    >
                      <UserRound className="size-3.5" /> View
                    </Button>
                    <Button
                      variant="outline" size="sm" className="h-7 gap-1 text-xs text-red-600 hover:text-red-700"
                      disabled={linkMutation.isPending}
                      onClick={() => linkVendor && linkMutation.mutate({ id: linkVendor.id, crmGuestId: null })}
                    >
                      <X className="size-3.5" /> Unlink
                    </Button>
                  </div>
                </div>
              </div>
            )
          })()}

          {/* Search + pick a profile */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search profiles by name, company, phone…"
                className="h-8 pl-9 text-xs"
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
              />
            </div>
            <div className="max-h-64 overflow-y-auto rounded-lg border border-border divide-y divide-border">
              {linkableGuests.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">No profiles match — create a new one below.</p>
              ) : linkableGuests.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  disabled={linkMutation.isPending}
                  onClick={() => linkVendor && linkMutation.mutate({ id: linkVendor.id, crmGuestId: g.id })}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 p-2.5 text-left transition-colors hover:bg-cyan-50/60 dark:hover:bg-cyan-950/30',
                    linkVendor?.crmGuestId === g.id && 'bg-cyan-50 dark:bg-cyan-950/40',
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{`${g.firstName} ${g.lastName}`.trim()}</p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {[g.companyName || g.category, g.phone].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>
                  {linkVendor?.crmGuestId === g.id ? (
                    <Badge className="shrink-0 bg-cyan-600 text-[10px]">Linked</Badge>
                  ) : (
                    <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                </button>
              ))}
            </div>
          </div>

          <DialogFooter className="sm:justify-between">
            <Button
              variant="outline" size="sm" className="gap-1 text-xs"
              onClick={() => { setProfileFormInitial(null); setProfileFormOpen(true) }}
            >
              <Plus className="size-3.5" /> Create New Profile
            </Button>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Linked CRM profile sheet (full profile view) ───────── */}
      <GuestProfileSheet
        guest={viewGuest}
        open={!!viewGuest}
        onOpenChange={(o) => !o && setViewGuest(null)}
        onEdit={editLinkedGuest}
        linkedVendors={viewGuest && linkVendor
          ? (data?.vendors ?? []).filter((v: Vendor) => v.crmGuestId === viewGuest.id)
          : []}
      />

      {/* ── Create / edit CRM profile from the vendor link ────── */}
      <GuestProfileFormDialog
        open={profileFormOpen}
        onOpenChange={setProfileFormOpen}
        initial={profileFormInitial ?? undefined}
        presetName={profileFormInitial ? undefined : linkVendor?.name}
        presetCategory={profileFormInitial ? undefined : 'Company'}
        onSaved={(profile) => {
          void queryClient.invalidateQueries({ queryKey: ['guests', pid] })
          // creating a fresh profile from the vendor link → auto-link it
          if (!profileFormInitial && linkVendor && profile?.id) {
            linkMutation.mutate({ id: linkVendor.id, crmGuestId: profile.id })
          }
          setProfileFormInitial(null)
        }}
      />
    </div>
  )
}
