'use client'

/*
 * Contract (MOU) — vendor contracts with fixed supply rates per item.
 *
 *  • List of contracts with vendor, validity dates, rate count, status
 *    and a per-row action menu (View rates / Activate / Cancel / Delete).
 *  • "Add Contract" dialog: title, vendor, validity, notes and rate lines
 *    (inventory item + fixed rate). These rates auto-fill the unit cost
 *    in the purchase form when "With Contract" is enabled.
 */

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
import { cn, formatNPR } from '@/lib/utils'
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
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Search, Plus, X, MoreHorizontal, Eye, Trash2, FileSignature, PackagePlus, MinusCircle,
  CheckCircle2, Ban, CalendarRange,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState, FieldError } from '@/components/shared/states'
import { FilterChip, ClearFiltersButton, useDebounced, PaginationBar, usePagination } from './inventory-table'
import { usePropertyStore } from '@/lib/store'

interface VendorRef {
  id: string
  name: string
  category: string
  status: string
}

interface InventoryItemRef {
  id: string
  name: string
  category: string
  unit: string
  currentStock: number
  unitCost: number
  active?: boolean
}

interface ContractLine {
  id: string
  inventoryItemId: string
  itemName: string
  unit: string | null
  rate: number
}

interface VendorContract {
  id: string
  title: string
  vendorId: string
  vendorName: string
  startDate: string | null
  endDate: string | null
  status: string
  notes: string | null
  createdAt: string
  lines: ContractLine[]
}

const STATUS_BADGE: Record<string, string> = {
  active: 'border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300',
  expired: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  cancelled: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
}

const fmtDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

export function ContractsView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterVendor, setFilterVendor] = useState('')
  const [filterStatus, setFilterStatus] = useState('')

  const [addOpen, setAddOpen] = useState(false)
  const [viewContract, setViewContract] = useState<VendorContract | null>(null)
  const [deleteContract, setDeleteContract] = useState<VendorContract | null>(null)

  // Add-contract form
  const [title, setTitle] = useState('')
  const [vendorId, setVendorId] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [notes, setNotes] = useState('')
  const [rateLines, setRateLines] = useState<{ inventoryItemId: string; rate: number }[]>([{ inventoryItemId: '', rate: 0 }])
  const [formTouched, setFormTouched] = useState(false)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['vendor-contracts', pid],
    queryFn: () => apiFetch<{ contracts: VendorContract[] }>('/api/vendors/contracts'),
  })

  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: () => apiFetch<{ vendors: VendorRef[] }>('/api/vendors'),
  })

  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: InventoryItemRef[] }>('/api/inventory'),
    enabled: addOpen,
  })

  const contracts = useMemo(() => data?.contracts ?? [], [data])
  const vendors = useMemo(() => (vendorsData?.vendors ?? []).filter((v) => v.status === 'active'), [vendorsData])
  const inventoryItems = useMemo(() => (inventoryData?.items ?? []).filter((i) => i.active), [inventoryData])

  const itemById = useMemo(() => {
    const m = new Map<string, InventoryItemRef>()
    inventoryItems.forEach((i) => m.set(i.id, i))
    return m
  }, [inventoryItems])

  // ── Filter → paginate ──
  const filterKey = `${searchQuery}|${filterVendor}|${filterStatus}`
  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase()
    return contracts.filter((c) => {
      if (filterVendor && c.vendorId !== filterVendor) return false
      if (filterStatus && c.status !== filterStatus) return false
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.vendorName.toLowerCase().includes(q) ||
        c.lines.some((l) => l.itemName.toLowerCase().includes(q))
      )
    })
  }, [contracts, searchQuery, filterVendor, filterStatus])
  const pg = usePagination(filtered.length, filterKey)

  // ── Mutations ──
  const createMutation = useMutation({
    mutationFn: async () => apiFetch('/api/vendors/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        vendorId,
        startDate: startDate || null,
        endDate: endDate || null,
        notes,
        lines: rateLines.filter((l) => l.inventoryItemId && l.rate > 0),
      }),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-contracts', pid] })
      toast.success('Contract (MOU) created')
      resetForm()
      setAddOpen(false)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create contract'),
  })

  const patchStatusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => apiFetch('/api/vendors/contracts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-contracts', pid] })
      toast.success('Contract status updated')
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update contract'),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/api/vendors/contracts?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vendor-contracts', pid] })
      toast.success('Contract deleted')
      setDeleteContract(null)
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to delete contract'),
  })

  const resetForm = () => {
    setTitle('')
    setVendorId('')
    setStartDate('')
    setEndDate('')
    setNotes('')
    setRateLines([{ inventoryItemId: '', rate: 0 }])
    setFormTouched(false)
  }

  const titleMissing = !title.trim()
  const vendorMissing = !vendorId
  const linesInvalid = rateLines.filter((l) => l.inventoryItemId).length === 0
    || rateLines.some((l) => l.inventoryItemId && !(l.rate > 0))
  const formValid = !titleMissing && !vendorMissing && !linesInvalid

  const submit = () => {
    setFormTouched(true)
    if (!formValid) {
      toast.error('Please add a title, vendor and at least one item rate')
      return
    }
    createMutation.mutate()
  }

  return (
    <div className="space-y-2">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Contract (MOU)</h1>
          <p className="text-xs text-muted-foreground">Fixed-rate supply agreements — enable &ldquo;With Contract&rdquo; in the purchase form to auto-fill item rates</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            {contracts.filter((c) => c.status === 'active').length} active
          </Badge>
          <Button className="gap-1" onClick={() => { resetForm(); setAddOpen(true) }}>
            <Plus className="h-4 w-4" /> Add Contract
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-sm min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search contract, vendor, item…"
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
        <Select value={filterVendor || 'all-v'} onValueChange={(v) => setFilterVendor(v === 'all-v' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[150px] text-xs" aria-label="Filter by vendor">
            <SelectValue placeholder="All Vendors" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-v" className="text-xs">All Vendors</SelectItem>
            {vendors.map((v) => (
              <SelectItem key={v.id} value={v.id} className="text-xs">{v.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterStatus || 'all-s'} onValueChange={(v) => setFilterStatus(v === 'all-s' ? '' : v)}>
          <SelectTrigger size="sm" className="h-7 w-[130px] text-xs" aria-label="Filter by status">
            <SelectValue placeholder="All Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all-s" className="text-xs">All Status</SelectItem>
            {['active', 'expired', 'cancelled'].map((s) => (
              <SelectItem key={s} value={s} className="text-xs capitalize">{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {(searchQuery || filterVendor || filterStatus) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {searchQuery && <FilterChip label={`Search: ${searchQuery}`} onClear={() => setSearchInput('')} />}
          {filterVendor && <FilterChip label={`Vendor: ${vendors.find((v) => v.id === filterVendor)?.name ?? ''}`} onClear={() => setFilterVendor('')} />}
          {filterStatus && <FilterChip label={`Status: ${filterStatus}`} onClear={() => setFilterStatus('')} />}
          <ClearFiltersButton
            count={(searchQuery ? 1 : 0) + (filterVendor ? 1 : 0) + (filterStatus ? 1 : 0)}
            onClear={() => { setSearchInput(''); setFilterVendor(''); setFilterStatus('') }}
          />
        </div>
      ) : null}

      {/* Contracts table */}
      <Card className="py-0">
        <CardContent className="p-0">
          <Table scrollClassName="max-h-[500px] overflow-y-auto">
            <TableHeader className="sticky top-0 z-10">
              <TableRow>
                <TableHead className="text-xs">Contract</TableHead>
                <TableHead className="hidden md:table-cell text-xs">Vendor</TableHead>
                <TableHead className="text-center text-xs">Fixed Rates</TableHead>
                <TableHead className="hidden lg:table-cell text-xs">Validity</TableHead>
                <TableHead className="text-xs">Status</TableHead>
                <TableHead className="w-[60px] text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isError ? (
                <TableRow>
                  <TableCell colSpan={6}>
                    <ErrorState message={(error as Error)?.message} onRetry={() => void refetch()} retryLabel="Reload contracts" />
                  </TableCell>
                </TableRow>
              ) : isLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-4">
                    <LoadingState variant="table" rows={6} columns={5} />
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                (searchQuery || filterVendor || filterStatus) ? (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <NoResultsState
                        query={searchQuery || undefined}
                        searchLabel="contracts"
                        onClear={() => { setSearchInput(''); setFilterVendor(''); setFilterStatus('') }}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <EmptyState
                        icon={FileSignature}
                        title="No contracts yet"
                        description="Add a contract (MOU) with fixed item rates — purchases can then pull rates automatically."
                        action={
                          <Button size="sm" className="gap-1" onClick={() => { resetForm(); setAddOpen(true) }}>
                            <Plus className="h-3.5 w-3.5" /> Add Contract
                          </Button>
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              ) : (
                pg.slice(filtered).map((c) => (
                  <TableRow key={c.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setViewContract(c)}>
                    <TableCell>
                      <p className="font-medium">{c.title}</p>
                      <p className="text-[10px] text-muted-foreground">created {fmtDay(c.createdAt)}</p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="text-xs font-medium">{c.vendorName}</p>
                    </TableCell>
                    <TableCell className="text-center text-xs">{c.lines.length}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <CalendarRange className="size-3" />
                        {fmtDay(c.startDate)} → {fmtDay(c.endDate)}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn('text-[11px] capitalize', STATUS_BADGE[c.status] ?? '')}>
                        {c.status}
                      </Badge>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for ${c.title}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem className="gap-2 text-xs" onClick={() => setViewContract(c)}>
                              <Eye className="size-3.5" /> View Rates
                            </DropdownMenuItem>
                            {c.status !== 'active' && (
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => patchStatusMutation.mutate({ id: c.id, status: 'active' })}>
                                <CheckCircle2 className="size-3.5" /> Set Active
                              </DropdownMenuItem>
                            )}
                            {c.status === 'active' && (
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => patchStatusMutation.mutate({ id: c.id, status: 'cancelled' })}>
                                <Ban className="size-3.5" /> Cancel Contract
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="gap-2 text-xs text-red-600 focus:text-red-600" onClick={() => setDeleteContract(c)}>
                              <Trash2 className="size-3.5" /> Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {!isLoading && !isError && filtered.length > 0 && (
            <PaginationBar
              page={pg.page} pageSize={pg.pageSize} total={filtered.length}
              onPage={pg.onPage} onPageSize={pg.onPageSize} label="contracts"
            />
          )}
        </CardContent>
      </Card>

      {/* ── Add contract dialog ── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSignature className="size-4" /> Add Contract (MOU)
            </DialogTitle>
            <DialogDescription>
              Fixed supply rates from this vendor — item costs auto-fill in the purchase form when this contract is used.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Contract Title *</Label>
              <Input
                placeholder="e.g., FY 2083/84 Fresh Vegetable Rates"
                className="h-8 text-xs"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              {formTouched && titleMissing && <FieldError>Title is required</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label>Vendor *</Label>
              <Select value={vendorId} onValueChange={setVendorId}>
                <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Select vendor">
                  <SelectValue placeholder="Select vendor" />
                </SelectTrigger>
                <SelectContent>
                  {vendors.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-muted-foreground">No active vendors</div>
                  ) : vendors.map((v) => (
                    <SelectItem key={v.id} value={v.id} className="text-xs">{v.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {formTouched && vendorMissing && <FieldError>Vendor is required</FieldError>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Valid From</Label>
                <Input type="date" className="h-8 text-xs" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Valid To</Label>
                <Input type="date" className="h-8 text-xs" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>

            {/* Rate lines */}
            <div className="space-y-2 sm:col-span-2">
              <div className="flex items-center justify-between">
                <Label>Fixed Item Rates *</Label>
                <Button
                  type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs"
                  onClick={() => setRateLines((ls) => [...ls, { inventoryItemId: '', rate: 0 }])}
                >
                  <Plus className="size-3.5" /> Add Rate
                </Button>
              </div>
              <div className="space-y-1.5">
                {rateLines.map((l, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <Select
                      value={l.inventoryItemId || undefined}
                      onValueChange={(v) => setRateLines((ls) => ls.map((x, i) => (i === idx ? { ...x, inventoryItemId: v } : x)))}
                    >
                      <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label={`Item for rate ${idx + 1}`}>
                        <SelectValue placeholder="Select inventory item…" />
                      </SelectTrigger>
                      <SelectContent>
                        {inventoryItems.map((i) => (
                          <SelectItem key={i.id} value={i.id} className="text-xs">
                            {i.name} <span className="text-muted-foreground">· {i.unit}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-muted-foreground">Rs</span>
                      <Input
                        type="number" min={0} step={0.01} className="h-8 w-28 text-xs"
                        value={l.rate || ''}
                        onChange={(e) => setRateLines((ls) => ls.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))}
                        aria-label={`Rate for line ${idx + 1}`}
                      />
                    </div>
                    {itemById.get(l.inventoryItemId) && (
                      <span className="hidden whitespace-nowrap text-[10px] text-muted-foreground lg:inline">
                        (stock cost {formatNPR(itemById.get(l.inventoryItemId)!.unitCost)})
                      </span>
                    )}
                    <Button
                      type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-red-500"
                      disabled={rateLines.length <= 1}
                      onClick={() => setRateLines((ls) => ls.length > 1 ? ls.filter((_, i) => i !== idx) : ls)}
                      aria-label="Remove rate line"
                    >
                      <MinusCircle className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
              {formTouched && linesInvalid && (
                <FieldError>Add at least one item with a rate greater than 0</FieldError>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label>Notes</Label>
              <Textarea
                placeholder="Payment terms, delivery schedule…"
                className="min-h-[52px] text-xs"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating…' : (<><PackagePlus className="size-4" /> Create Contract</>)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── View contract dialog ── */}
      <Dialog open={!!viewContract} onOpenChange={(o) => !o && setViewContract(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {viewContract?.title}
              {viewContract && (
                <Badge variant="outline" className={cn('text-[11px] capitalize', STATUS_BADGE[viewContract.status] ?? '')}>
                  {viewContract.status}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              Vendor: {viewContract?.vendorName}
              {viewContract?.startDate || viewContract?.endDate
                ? ` · Validity: ${fmtDay(viewContract.startDate)} → ${fmtDay(viewContract.endDate)}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {viewContract && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Item</TableHead>
                      <TableHead className="text-right text-xs">Unit</TableHead>
                      <TableHead className="text-right text-xs">Fixed Rate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {viewContract.lines.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="text-xs">{l.itemName}</TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground">{l.unit ?? '—'}</TableCell>
                        <TableCell className="text-right text-xs font-semibold">{formatNPR(l.rate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {viewContract.notes && (
                <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">Note: {viewContract.notes}</p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setViewContract(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete confirmation ── */}
      <Dialog open={!!deleteContract} onOpenChange={(o) => !o && setDeleteContract(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete contract?</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground">{deleteContract?.title}</span> and its{' '}
              {deleteContract?.lines.length ?? 0} fixed rate{deleteContract?.lines.length !== 1 ? 's' : ''} will be removed.
              Existing purchase bills that used it are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteContract(null)}>Cancel</Button>
            <Button
              className="bg-red-600 hover:bg-red-700"
              disabled={deleteMutation.isPending}
              onClick={() => deleteContract && deleteMutation.mutate(deleteContract.id)}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete Contract'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
