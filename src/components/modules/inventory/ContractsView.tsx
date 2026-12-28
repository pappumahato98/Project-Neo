'use client'

/*
 * Contract (MOU) — vendor contracts with fixed supply rates per item.
 *
 *  • List of contracts with vendor, validity dates, rate count, status
 *    (active / held / suspended / expired / cancelled — with the
 *    recorded hold/suspend reason shown under the badge) and a per-row
 *    action menu: View · Edit · Hold · Suspend · Resume.
 *  • Contracts are NEVER deleted — hold & suspend both demand a solid
 *    written reason (stored with the timestamp), so the full history
 *    always stays on record.
 *  • Add / Edit / Hold / Suspend / Resume share the dialogs in
 *    contract-dialogs.tsx with the purchase form's contract menu.
 */

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Search, X, MoreHorizontal, Eye, FileSignature, Pencil, PauseCircle, Ban, PlayCircle, CalendarRange,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import { FilterChip, ClearFiltersButton, useDebounced, PaginationBar, usePagination } from './inventory-table'
import { usePropertyStore } from '@/lib/store'
import {
  ContractFormDialog, ContractStatusDialog, CONTRACT_STATUS_BADGE,
  type ContractRef, type VendorRefLite, type ItemRefLite, type ContractStatusAction,
} from './contract-dialogs'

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

const ALL_STATUSES = ['active', 'held', 'suspended', 'expired', 'cancelled'] as const

const fmtDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null

export function ContractsView() {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  const pid = activeProperty?.id

  const [searchInput, setSearchInput] = useState('')
  const searchQuery = useDebounced(searchInput, 200)
  const [filterVendor, setFilterVendor] = useState('')
  const [filterStatus, setFilterStatus] = useState('')

  // dialogs — add / edit / hold / suspend / resume (view uses its own)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ContractRef | null>(null)
  const [statusAction, setStatusAction] = useState<{ contract: ContractRef; action: ContractStatusAction } | null>(null)
  const [viewContract, setViewContract] = useState<ContractRef | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['vendor-contracts', pid],
    queryFn: () => apiFetch<{ contracts: ContractRef[] }>('/api/vendors/contracts'),
  })

  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: () => apiFetch<{ vendors: VendorRef[] }>('/api/vendors'),
  })

  const { data: inventoryData } = useQuery({
    queryKey: ['inventory', pid],
    queryFn: () => apiFetch<{ items: InventoryItemRef[] }>('/api/inventory'),
    enabled: formOpen,
  })

  const contracts = useMemo(() => data?.contracts ?? [], [data])
  const vendors: VendorRefLite[] = useMemo(
    () => (vendorsData?.vendors ?? []).filter((v) => v.status === 'active'),
    [vendorsData],
  )
  const inventoryItems: ItemRefLite[] = useMemo(
    () => (inventoryData?.items ?? []).filter((i) => i.active !== false),
    [inventoryData],
  )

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

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of contracts) m.set(c.status, (m.get(c.status) ?? 0) + 1)
    return m
  }, [contracts])

  return (
    <div className="space-y-1.5">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Contract (MOU)</h1>
          <p className="text-xs text-muted-foreground">Fixed-rate supply agreements — hold / suspend need a solid reason; contracts are never deleted</p>
        </div>
        <div className="flex items-center gap-2">
          {(['active', 'held', 'suspended'] as const).map((s) => (
            <Badge key={s} variant="outline" className={cn('text-[11px] capitalize', CONTRACT_STATUS_BADGE[s])}>
              {statusCounts.get(s) ?? 0} {s}
            </Badge>
          ))}
          <Button className="gap-1" onClick={() => { setEditing(null); setFormOpen(true) }}>
            <FileSignature className="h-4 w-4" /> Add Contract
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
            {ALL_STATUSES.map((s) => (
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
                          <Button size="sm" className="gap-1" onClick={() => { setEditing(null); setFormOpen(true) }}>
                            <FileSignature className="h-3.5 w-3.5" /> Add Contract
                          </Button>
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              ) : (
                pg.slice(filtered).map((c) => {
                  const reasonAt = fmtDateTime(c.statusUpdatedAt)
                  return (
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
                        <Badge variant="outline" className={cn('text-[11px] capitalize', CONTRACT_STATUS_BADGE[c.status] ?? '')}>
                          {c.status}
                        </Badge>
                        {c.statusReason && (
                          <p
                            className="mt-0.5 max-w-[180px] truncate text-[10px] italic text-muted-foreground"
                            title={reasonAt ? `"${c.statusReason}" · ${reasonAt}` : c.statusReason}
                          >
                            &ldquo;{c.statusReason}&rdquo;
                          </p>
                        )}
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
                              <DropdownMenuItem className="gap-2 text-xs" onClick={() => { setEditing(c); setFormOpen(true) }}>
                                <Pencil className="size-3.5" /> Edit
                              </DropdownMenuItem>
                              {c.status === 'active' && (
                                <DropdownMenuItem className="gap-2 text-xs" onClick={() => setStatusAction({ contract: c, action: 'hold' })}>
                                  <PauseCircle className="size-3.5 text-amber-500" /> Hold…
                                </DropdownMenuItem>
                              )}
                              {c.status !== 'suspended' && c.status !== 'held' && (
                                <DropdownMenuItem className="gap-2 text-xs" onClick={() => setStatusAction({ contract: c, action: 'suspend' })}>
                                  <Ban className="size-3.5 text-violet-500" /> Suspend…
                                </DropdownMenuItem>
                              )}
                              {(c.status === 'held' || c.status === 'suspended') && (
                                <DropdownMenuItem className="gap-2 text-xs" onClick={() => setStatusAction({ contract: c, action: 'resume' })}>
                                  <PlayCircle className="size-3.5 text-green-600" /> Resume
                                </DropdownMenuItem>
                              )}
                              {/* NOTE: no Delete — contracts are never deleted;
                                  hold / suspend with a recorded reason instead */}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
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

      {/* ── Add / Edit contract dialog (shared component) ── */}
      <ContractFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        vendors={vendors}
        inventoryItems={inventoryItems}
        pid={pid}
      />

      {/* ── Hold / Suspend (reason) / Resume dialog ── */}
      {statusAction && (
        <ContractStatusDialog
          open
          onOpenChange={(o) => { if (!o) setStatusAction(null) }}
          contract={statusAction.contract}
          action={statusAction.action}
          pid={pid}
        />
      )}

      {/* ── View contract dialog ── */}
      <Dialog open={!!viewContract} onOpenChange={(o) => !o && setViewContract(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {viewContract?.title}
              {viewContract && (
                <Badge variant="outline" className={cn('text-[11px] capitalize', CONTRACT_STATUS_BADGE[viewContract.status] ?? '')}>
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
              {viewContract.statusReason && (
                <div className="rounded-md border border-amber-300/60 bg-amber-50/60 p-2.5 text-xs dark:border-amber-800/60 dark:bg-amber-950/30">
                  <p className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
                    {viewContract.status === 'held' ? 'On hold' : viewContract.status === 'suspended' ? 'Suspended' : 'Status note'}
                    {fmtDateTime(viewContract.statusUpdatedAt) ? ` · ${fmtDateTime(viewContract.statusUpdatedAt)}` : ''}
                  </p>
                  <p className="italic text-foreground">&ldquo;{viewContract.statusReason}&rdquo;</p>
                </div>
              )}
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
                        <TableCell className="text-right text-xs font-semibold">Rs {l.rate.toLocaleString('en-IN')}</TableCell>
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
          <DialogFooter className="gap-2 sm:gap-0">
            {viewContract && viewContract.status === 'active' && (
              <Button
                type="button" variant="outline" className="gap-1 text-xs"
                onClick={() => { setStatusAction({ contract: viewContract, action: 'hold' }); setViewContract(null) }}
              >
                <PauseCircle className="size-3.5 text-amber-500" /> Hold…
              </Button>
            )}
            {viewContract && (viewContract.status === 'held' || viewContract.status === 'suspended') && (
              <Button
                type="button" variant="outline" className="gap-1 text-xs"
                onClick={() => { setStatusAction({ contract: viewContract, action: 'resume' }); setViewContract(null) }}
              >
                <PlayCircle className="size-3.5 text-green-600" /> Resume
              </Button>
            )}
            <Button variant="outline" onClick={() => setViewContract(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
