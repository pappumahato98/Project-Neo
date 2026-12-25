'use client'
import { toast } from 'sonner'

import { useState } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet'
import { Progress } from '@/components/ui/progress'
import {
  Search, Filter, Users, Crown, Star, CalendarDays, DollarSign,
  Mail, Phone, Globe, Heart, BedDouble, Receipt, User,
  TrendingUp, Award, Plus, Pencil, Building2, MapPin, CreditCard,
  Smartphone, Link2,
} from 'lucide-react'
import { StatusBadge } from '@/components/shared/status-badge'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import { format, isValid } from 'date-fns'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import {
  GuestProfileFormDialog, type GuestProfileInput,
} from '@/components/shared/guest-profile-form'
import { Truck } from 'lucide-react'

// ── Types ────────────────────────────────────────────────────
interface Reservation {
  id: string
  confirmationNo: string
  status: string
  checkIn: string
  checkOut: string
}

export interface Guest extends GuestProfileInput {
  nationality: string | null
  vipLevel: string
  loyaltyPoints: number
  loyaltyTier: string
  preferences: string | null
  totalStays: number
  totalRevenue: number
  lastStayAt: string | null
  createdAt: string
  reservations: Reservation[]
}

// ── Helpers ──────────────────────────────────────────────────
function vipColor(level: string): string {
  switch (level) {
    case 'platinum':
      return 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-border'
    case 'gold':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-amber-300 dark:border-amber-700'
    case 'silver':
      return 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border-border'
    default:
      return 'bg-muted text-muted-foreground border-border'
  }
}

function tierThreshold(tier: string): { min: number; max: number } {
  switch (tier) {
    case 'platinum': return { min: 20000, max: 50000 }
    case 'gold': return { min: 5000, max: 20000 }
    case 'silver': return { min: 0, max: 5000 }
    default: return { min: 0, max: 0 }
  }
}

/** Safe date-fns format — invalid/missing values render as — instead of
 *  throwing "Invalid time value" (user-reported crash on the profile sheet). */
function fmt(d: string | null | undefined, pattern = 'MMM d, yyyy'): string {
  if (!d) return '—'
  const dt = new Date(d)
  return isValid(dt) ? format(dt, pattern) : '—'
}

// ── VIP Badge ────────────────────────────────────────────────
function VipBadge({ level }: { level?: string | null }) {
  if (!level || level === 'none') return null

  return (
    <Badge variant="outline" className={cn('gap-1 text-xs', vipColor(level))}>
      {level === 'platinum' && <Crown className="h-3 w-3 fill-current" />}
      {level === 'gold' && <Star className="h-3 w-3 fill-current" />}
      {level === 'silver' && <Award className="h-3 w-3" />}
      {level.charAt(0).toUpperCase() + level.slice(1)}
    </Badge>
  )
}

function CategoryBadge({ category }: { category?: string | null }) {
  if (!category) return <span className="text-xs text-muted-foreground">—</span>
  return (
    <Badge variant="secondary" className="text-[10px] font-semibold capitalize">
      {category}
    </Badge>
  )
}

// ── Guest Profile Sheet ─────────────────────────────────────
export function GuestProfileSheet({
  guest,
  open,
  onOpenChange,
  onEdit,
  linkedVendors,
}: {
  guest: Guest | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (guest: Guest) => void
  linkedVendors?: { id: string; name: string; category: string; phone: string | null; status: string }[]
}) {
  const navigateTo = useNavigationStore((s) => s.navigateTo)
  if (!guest) return null

  const fullName = `${guest.title ? guest.title + ' ' : ''}${guest.firstName} ${guest.lastName}`
  const prefs: string[] = []
  try {
    if (guest.preferences) {
      const parsed = JSON.parse(guest.preferences)
      if (Array.isArray(parsed)) prefs.push(...parsed)
      else if (typeof parsed === 'object') Object.values(parsed).forEach((v) => { if (typeof v === 'string') prefs.push(v) })
    }
  } catch { /* ignore */ }

  const { min, max } = tierThreshold(guest.loyaltyTier ?? 'none')
  const points = guest.loyaltyPoints ?? 0
  const tierProgress = max > 0 ? Math.min(100, Math.round(((points - min) / (max - min)) * 100)) : 0

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            {fullName}
            <VipBadge level={guest.vipLevel} />
            <CategoryBadge category={guest.category} />
          </SheetTitle>
          <SheetDescription>Guest/Company Profile Details</SheetDescription>
        </SheetHeader>

        <div className="mt-2 space-y-6">
          {/* Profile Info */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <User className="h-4 w-4" />
              Profile Information
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {[
                { icon: Mail, label: 'Email', value: guest.email },
                { icon: Phone, label: 'Phone', value: guest.phone },
                { icon: Smartphone, label: 'Telephone', value: guest.telephone },
                { icon: Link2, label: 'Website', value: guest.website },
                { icon: Building2, label: 'Company', value: guest.companyName },
                { icon: CreditCard, label: 'VAT / PAN', value: guest.vatPanNumber },
                { icon: MapPin, label: 'Address', value: guest.address },
                { icon: Globe, label: 'Nationality', value: guest.nationality },
                { icon: CalendarDays, label: 'Member Since', value: fmt(guest.createdAt) },
              ].map((item) => (
                <div key={item.label} className="rounded-lg bg-muted/50 p-3">
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                    <item.icon className="h-3 w-3" />
                    {item.label}
                  </div>
                  <p className="text-sm font-medium truncate">{item.value || '—'}</p>
                </div>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-8 w-full gap-1.5 rounded-lg text-xs font-semibold"
              onClick={() => onEdit(guest)}
            >
              <Pencil className="size-3.5" /> Edit profile
            </Button>
          </section>

          {/* Linked Vendor Accounts (Inventory ↔ CRM link) */}
          {linkedVendors && linkedVendors.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Truck className="h-4 w-4" />
                Linked Vendor Accounts
              </h3>
              <div className="rounded-lg divide-y divide-border overflow-hidden">
                {linkedVendors.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => navigateTo('inventory', 'vendors')}
                    className="flex w-full items-center justify-between p-3 text-left transition-colors hover:bg-muted/50"
                  >
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium">{v.name}</p>
                      <p className="text-xs text-muted-foreground">{v.category}{v.phone ? ` · ${v.phone}` : ''}</p>
                    </div>
                    <Badge variant="outline" className="text-[10px] capitalize">{v.status}</Badge>
                  </button>
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-full gap-1.5 rounded-lg text-xs font-semibold"
                onClick={() => navigateTo('inventory', 'vendors')}
              >
                <Truck className="size-3.5" /> Open Vendor Directory
              </Button>
            </section>
          )}

          {/* Quick Stats */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <TrendingUp className="h-4 w-4" />
              Lifetime Value
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-muted/50 p-2.5 text-center">
                <p className="text-xs text-muted-foreground">Total Stays</p>
                <p className="text-xl font-bold">{guest.totalStays ?? 0}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-2.5 text-center">
                <p className="text-xs text-muted-foreground">Revenue</p>
                <p className="text-xl font-bold">{formatNPR(guest.totalRevenue ?? 0)}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-2.5 text-center">
                <p className="text-xs text-muted-foreground">Points</p>
                <p className="text-xl font-bold">{points.toLocaleString()}</p>
              </div>
            </div>
          </section>

          {/* Loyalty */}
          {guest.loyaltyTier && guest.loyaltyTier !== 'none' && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Heart className="h-4 w-4" />
                Loyalty Program
              </h3>
              <div className="rounded-lg bg-muted/50 p-2 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <VipBadge level={guest.loyaltyTier} />
                  </div>
                  <span className="text-sm text-muted-foreground">{points.toLocaleString()} pts</span>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{min.toLocaleString()} pts</span>
                    <span>{max.toLocaleString()} pts</span>
                  </div>
                  <Progress value={tierProgress} className="h-2" />
                </div>
              </div>
            </section>
          )}

          {prefs.length > 0 && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Heart className="h-4 w-4" />
                  Preferences
                </h3>
                <div className="flex flex-wrap gap-2">
                  {prefs.map((pref) => (
                    <Badge key={pref} variant="secondary" className="text-xs">
                      {pref}
                    </Badge>
                  ))}
                </div>
              </section>
            </>
          )}

          {/* Stay History */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <BedDouble className="h-4 w-4" />
              Stay History
            </h3>
            {!guest.reservations || guest.reservations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No stays recorded</p>
            ) : (
              <div className="rounded-lg divide-y divide-border overflow-hidden">
                {guest.reservations.map((res) => (
                  <div key={res.id} className="flex items-center justify-between p-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium">{res.confirmationNo}</p>
                      <p className="text-xs text-muted-foreground">
                        {fmt(res.checkIn, 'MMM d')} — {fmt(res.checkOut, 'MMM d, yyyy')}
                      </p>
                    </div>
                    <StatusBadge status={res.status} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {guest.lastStayAt && (
            <div className="text-xs text-muted-foreground text-right">
              Last stay: {fmt(guest.lastStayAt)}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

// ── Main Component ───────────────────────────────────────────
export function GuestProfilesView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [searchQuery, setSearchQuery] = useState('')
  const [vipFilter, setVipFilter] = useState<string>('all')
  const [selectedGuest, setSelectedGuest] = useState<Guest | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingGuest, setEditingGuest] = useState<Guest | null>(null)

  const { data, isLoading, isError, error, refetch } = useQuery<{ guests: Guest[]; total: number }>({
    queryKey: ['guests', pid, searchQuery, vipFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      if (searchQuery) params.set('search', searchQuery)
      if (vipFilter !== 'all') params.set('vipLevel', vipFilter)
      return apiFetch(`/api/guests?${params}`)
    },
  })

  // Vendor directory — feeds the "Linked Vendor Accounts" section of the
  // profile sheet (Inventory ↔ CRM link).
  const { data: vendorsData } = useQuery({
    queryKey: ['vendors', pid],
    queryFn: () => apiFetch<{ vendors: { id: string; name: string; category: string; phone: string | null; status: string; crmGuestId?: string | null }[] }>('/api/vendors'),
  })

  const guests = data?.guests || []
  const total = data?.total || 0

  // Quick stats
  const vipCount = guests.filter((g) => g.vipLevel && g.vipLevel !== 'none').length
  const totalRevenue = guests.reduce((sum, g) => sum + (g.totalRevenue ?? 0), 0)
  const avgSpend = total > 0 ? totalRevenue / total : 0
  const newThisMonth = guests.filter((g) => {
    const d = new Date(g.createdAt)
    const now = new Date()
    return isValid(d) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  }).length

  const handleRowClick = (guest: Guest) => {
    setSelectedGuest(guest)
    setSheetOpen(true)
  }

  if (isError) {
    return (
      <ErrorState
        message={(error as Error)?.message}
        onRetry={() => void refetch()}
      />
    )
  }

  // ② Loading State — guests query in flight (stats + guests table)
  if (isLoading) {
    return (
      <div className="space-y-2 p-2">
        <LoadingState variant="table" rows={8} columns={5} label="Loading profiles…" />
      </div>
    )
  }

  const hasActiveFilters = !!searchQuery.trim() || vipFilter !== 'all'

  return (
    <div className="space-y-2">
      {/* Quick Stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Total Profiles', value: total, icon: Users, color: 'text-foreground' },
          { label: 'VIP Profiles', value: vipCount, icon: Crown, color: 'text-amber-600' },
          { label: 'Avg. Spend', value: formatNPR(Math.round(avgSpend)), icon: DollarSign, color: 'text-green-600' },
          { label: 'New This Month', value: newThisMonth, icon: TrendingUp, color: 'text-teal-600' },
        ].map((stat) => (
          <Card key={stat.label} className="p-2.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{stat.label}</p>
                <p className="text-lg font-bold tracking-tight">{stat.value}</p>
              </div>
              <stat.icon className={cn('h-3.5 w-3.5 opacity-20', stat.color)} />
            </div>
          </Card>
        ))}
      </div>

      {/* Search & Filter */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search name, company, phone, VAT/PAN..."
              className="pl-8 h-7 text-xs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <Select value={vipFilter} onValueChange={setVipFilter}>
            <SelectTrigger className="sm:w-[130px] data-[size=default]:h-7 text-xs">
              <Filter className="h-3.5 w-3.5 mr-1.5" />
              <SelectValue placeholder="VIP Level" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Levels</SelectItem>
              <SelectItem value="none">Regular</SelectItem>
              <SelectItem value="silver">Silver</SelectItem>
              <SelectItem value="gold">Gold</SelectItem>
              <SelectItem value="platinum">Platinum</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="text-[11px]">
            {guests.length} profile{guests.length !== 1 ? 's' : ''}
          </Badge>
          <Button
            size="sm"
            className="h-7 gap-1 rounded-lg bg-orange-600 text-[11px] font-bold text-white hover:bg-orange-700"
            onClick={() => { setEditingGuest(null); setFormOpen(true) }}
          >
            <Plus className="size-3.5" /> New Profile
          </Button>
        </div>
      </div>

      {/* Guest/Company Table */}
      <Card className="py-0">
        <Table scrollClassName="max-h-[520px] overflow-y-auto">
            <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
              <TableRow>
                <TableHead>Profile</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="hidden md:table-cell">Company</TableHead>
                <TableHead className="hidden lg:table-cell">VAT / PAN</TableHead>
                <TableHead className="hidden sm:table-cell">Phone</TableHead>
                <TableHead className="hidden xl:table-cell">Email</TableHead>
                <TableHead>VIP</TableHead>
                <TableHead className="hidden sm:table-cell">Stays</TableHead>
                <TableHead className="hidden lg:table-cell">Revenue</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {guests.length === 0 ? (
                hasActiveFilters ? (
                  <TableRow>
                    <TableCell colSpan={10} className="p-0">
                      <NoResultsState
                        query={searchQuery}
                        searchLabel="profiles"
                        filterNote={vipFilter !== 'all' ? `VIP Level: ${vipFilter.charAt(0).toUpperCase() + vipFilter.slice(1)}` : undefined}
                        onClear={() => {
                          setSearchQuery('')
                          setVipFilter('all')
                        }}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableCell colSpan={10} className="p-0">
                      <EmptyState
                        icon={Users}
                        title="No guest/company profiles yet"
                        description="Create the first profile with New Profile — profiles are also created automatically from reservations and event organizers."
                      />
                    </TableCell>
                  </TableRow>
                )
              ) : (
                guests.map((guest) => (
                  <TableRow
                    key={guest.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => handleRowClick(guest)}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
                          {guest.firstName?.charAt(0)}{guest.lastName?.charAt(0)}
                        </div>
                        <div>
                          <p className="font-medium text-sm">
                            {guest.title ? <span className="text-muted-foreground">{guest.title} </span> : null}
                            {guest.firstName} {guest.lastName}
                          </p>
                          <p className="text-[10px] text-muted-foreground">{fmt(guest.createdAt)}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell><CategoryBadge category={guest.category} /></TableCell>
                    <TableCell className="hidden max-w-[140px] truncate text-xs md:table-cell">
                      {guest.companyName || '—'}
                    </TableCell>
                    <TableCell className="hidden text-xs lg:table-cell">
                      {guest.vatPanNumber || '—'}
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">
                      {guest.phone || '—'}
                    </TableCell>
                    <TableCell className="hidden max-w-[160px] truncate text-xs text-muted-foreground xl:table-cell">
                      {guest.email || '—'}
                    </TableCell>
                    <TableCell>
                      <VipBadge level={guest.vipLevel} />
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">
                      {guest.totalStays ?? 0}
                    </TableCell>
                    <TableCell className="hidden text-xs font-medium lg:table-cell">
                      {formatNPR(guest.totalRevenue ?? 0)}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 rounded-lg"
                        aria-label={`Edit ${guest.firstName} ${guest.lastName}`}
                        title="Edit profile"
                        onClick={() => { setEditingGuest(guest); setFormOpen(true) }}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
        </Table>
      </Card>

      {/* Profile Sheet */}
      <GuestProfileSheet
        guest={selectedGuest}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onEdit={(g) => { setSheetOpen(false); setEditingGuest(g); setFormOpen(true) }}
        linkedVendors={selectedGuest
          ? (vendorsData?.vendors ?? []).filter((v) => v.crmGuestId === selectedGuest.id)
          : []}
      />

      {/* Create / edit profile — the shared popup form (user request) */}
      <GuestProfileFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editingGuest}
        onSaved={() => void refetch()}
      />
    </div>
  )
}
