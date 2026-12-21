'use client'

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  BedDouble,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Layers,
  Loader2,
  Package,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { formatCurrency, formatDate, getTodayString, nightsBetween } from '@/lib/format'
import { useAuthStore, useNavigationStore, useSettingsStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { apiFetch } from '@/lib/api'

// ─── Types ───────────────────────────────────────────────────────────────

// /api/guests?search=… rows (subset we consume — the API returns more)
interface GuestOption {
  id: string
  firstName: string
  lastName: string
  phone: string | null
  email: string | null
  vipLevel: string | null
}

// /api/rooms?status=vacant_clean rows (subset we consume)
interface RoomOption {
  id: string
  number: string
  floor: number
  wing: string | null
  status: string
  type: { id: string; name: string; code: string }
}

// /api/rooms also returns the room-type catalogue with rate plans —
// the type itself has NO baseRate column, so the first active rate
// plan's baseRate is the "type base rate" we prefill from
interface RoomTypeInfo {
  id: string
  name: string
  code: string
  ratePlans?: Array<{ id: string; name: string; baseRate: number }>
}

interface RoomsResponse {
  rooms: RoomOption[]
  roomTypes: RoomTypeInfo[]
}

// One selected room + its editable pricing row
interface SelectedRoom {
  roomId: string
  number: string
  typeId: string
  typeName: string
  roomRate: string
  adults: string
  children: string
}

interface NewGuestDraft {
  firstName: string
  lastName: string
  phone: string
  email: string
  nationality: string
}

// POST /api/check-in/group success payload (the API returns every
// reservation scalar field — we consume the subset below)
interface GroupReservationResult {
  id: string
  confirmationNo: string
  roomRate: number
  guest: { id: string; firstName: string; lastName: string; phone: string | null } | null
  room: { number: string; type: { name: string } | null } | null
  folios: Array<{ id: string; balance: number; status: string }>
}

interface GroupCheckInResult {
  groupCode: string
  groupName: string | null
  packageName: string | null
  reservations: GroupReservationResult[]
}

// GET /api/check-in/group rows
interface InHouseGroupRoom {
  reservationId: string
  confirmationNo: string
  roomNumber: string
  roomType: string
  adults: number
  children: number
  roomRate: number
  folioBalance: number
}

interface InHouseGroup {
  groupCode: string
  groupName: string | null
  packageName: string | null
  checkIn: string
  checkOut: string
  guestName: string
  totalAmount: number
  paidAmount: number
  rooms: InHouseGroupRoom[]
}

// ─── Constants ──────────────────────────────────────────────────────────

const PACKAGE_PRESETS = ['Family Getaway', 'Honeymoon', 'Corporate Retreat', 'Wedding Block', 'MICE']

// Mirrors CheckInPage's advance-payment methods (valid FolioPayment values)
const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'voucher', label: 'Voucher' },
]

const EMPTY_NEW_GUEST: NewGuestDraft = {
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  nationality: '',
}

// ─── Helpers ────────────────────────────────────────────────────────────

// Add days to a YYYY-MM-DD string in LOCAL time — toISOString() would
// drift a day for timezones ahead of UTC when the clock passes midnight
function addDaysLocal(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + days)
  const mm = String(dt.getMonth() + 1).padStart(2, '0')
  const dd = String(dt.getDate()).padStart(2, '0')
  return `${dt.getFullYear()}-${mm}-${dd}`
}

// ─── Component ──────────────────────────────────────────────────────────

export function GroupCheckInView() {
  const queryClient = useQueryClient()
  const { navigateTo } = useNavigationStore()
  const { user } = useAuthStore()
  const { settings } = useSettingsStore()

  // ── Guest state: pick an existing profile OR create a new one ──
  const [guestSearch, setGuestSearch] = useState('')
  const [guestResults, setGuestResults] = useState<GuestOption[]>([])
  const [isSearchingGuest, setIsSearchingGuest] = useState(false)
  const [selectedGuest, setSelectedGuest] = useState<GuestOption | null>(null)
  const [newGuest, setNewGuest] = useState<NewGuestDraft>(EMPTY_NEW_GUEST)

  // ── Stay / group state ──────────────────────────────────────────
  const [groupName, setGroupName] = useState('')
  const [packageName, setPackageName] = useState('')
  const [checkIn, setCheckIn] = useState(getTodayString())
  const [checkOut, setCheckOut] = useState(addDaysLocal(getTodayString(), 1))

  // ── Rooms state ─────────────────────────────────────────────────
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [selectedRooms, setSelectedRooms] = useState<SelectedRoom[]>([])

  // ── Advance payment state ──────────────────────────────────────
  const [advanceAmount, setAdvanceAmount] = useState('')
  const [advanceMethod, setAdvanceMethod] = useState('cash')
  const [advanceReference, setAdvanceReference] = useState('')

  // ── Success state — replaces the form once the group is in ─────
  const [result, setResult] = useState<GroupCheckInResult | null>(null)

  // ── In-house groups list expansion (one group open at a time) ──
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null)

  // ─── Debounced guest search (300ms) ────────────────────────────
  // The short-query clear also happens inside the timer callback —
  // calling setState synchronously in the effect body would trigger
  // a cascading render on every keystroke
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (selectedGuest || !guestSearch || guestSearch.trim().length < 2) {
        setGuestResults([])
        return
      }
      setIsSearchingGuest(true)
      try {
        // apiFetch carries the Bearer token / CSRF — plain fetch would 401
        const data = await apiFetch<{ guests: GuestOption[] }>(
          `/api/guests?search=${encodeURIComponent(guestSearch.trim())}&limit=6`,
        )
        setGuestResults(data.guests || [])
      } catch {
        // Best-effort search — typing more characters retries anyway
      } finally {
        setIsSearchingGuest(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [guestSearch, selectedGuest])

  // ─── Available rooms (vacant + clean only) ─────────────────────
  const { data: roomsData, isLoading: roomsLoading } = useQuery({
    queryKey: ['group-check-in', 'rooms'],
    queryFn: async (): Promise<RoomsResponse> => {
      // apiFetch attaches the session token — plain fetch 401s
      const data = await apiFetch<{ rooms?: RoomOption[]; roomTypes?: RoomTypeInfo[] }>(
        '/api/rooms?status=vacant_clean',
      )
      return {
        rooms: data.rooms || [],
        roomTypes: data.roomTypes || [],
      }
    },
    staleTime: 30_000,
  })

  // ─── Current in-house groups (auto-refresh every 30s) ──────────
  const { data: groupsData, isLoading: groupsLoading } = useQuery({
    queryKey: ['group-check-in', 'in-house-groups'],
    queryFn: async (): Promise<InHouseGroup[]> => {
      const data = await apiFetch<{ groups?: InHouseGroup[] }>('/api/check-in/group')
      return data.groups || []
    },
    refetchInterval: 30_000,
  })

  const availableRooms = useMemo(() => roomsData?.rooms ?? [], [roomsData])

  // Room-type chips: All + one per distinct type present in vacancies
  const roomTypes = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>()
    for (const room of availableRooms) {
      if (!map.has(room.type.id)) {
        map.set(room.type.id, { id: room.type.id, name: room.type.name })
      }
    }
    return Array.from(map.values())
  }, [availableRooms])

  const filteredRooms = useMemo(
    () => (typeFilter === 'all' ? availableRooms : availableRooms.filter((r) => r.type.id === typeFilter)),
    [availableRooms, typeFilter],
  )

  // Prefill source: the property's Best Available Rate plan (the rate
  // plans in this schema are property-wide — roomTypeId null — so ONE
  // default rate prefills every room and the clerk adjusts per room for
  // package discounts / negotiations). Fallback: the cheapest active plan.
  const { data: barRate } = useQuery({
    queryKey: ['group-check-in', 'bar-rate'],
    queryFn: async (): Promise<number> => {
      const data = await apiFetch<{ items?: Array<{ name: string; baseRate: number; active?: boolean }> }>(
        '/api/rate-plans?active=true',
      )
      const plans = data.items ?? []
      const bar = plans.find((p) => p.name.toLowerCase().includes('best available') && p.baseRate > 0)
        ?? plans.filter((p) => p.baseRate > 0).sort((a, b) => a.baseRate - b.baseRate)[0]
      return bar?.baseRate ?? 0
    },
    staleTime: 60_000,
  })

  const defaultRoomRate = barRate ?? 0

  // ─── Room selection ─────────────────────────────────────────────
  const toggleRoom = (room: RoomOption) => {
    setSelectedRooms((prev) => {
      // Toggle OFF when already selected
      if (prev.some((r) => r.roomId === room.id)) {
        return prev.filter((r) => r.roomId !== room.id)
      }
      // Prefill the rate from the Best Available Rate plan so the clerk
      // only adjusts for package discounts / negotiations
      return [
        ...prev,
        {
          roomId: room.id,
          number: room.number,
          typeId: room.type.id,
          typeName: room.type.name,
          roomRate: String(defaultRoomRate),
          adults: '2',
          children: '0',
        },
      ]
    })
  }

  const updateSelectedRoom = (roomId: string, field: 'roomRate' | 'adults' | 'children', value: string) => {
    setSelectedRooms((prev) => prev.map((r) => (r.roomId === roomId ? { ...r, [field]: value } : r)))
  }

  const removeSelectedRoom = (roomId: string) => {
    setSelectedRooms((prev) => prev.filter((r) => r.roomId !== roomId))
  }

  // ─── Totals ─────────────────────────────────────────────────────
  // Display tax comes from the settings store; the server recomputes
  // with getSettingsMap() so the stored totals are always authoritative
  const taxRate = settings.taxRate ?? 13
  const nights = checkIn && checkOut ? Math.max(1, nightsBetween(checkIn, checkOut)) : 1
  const subtotal = selectedRooms.reduce((sum, r) => sum + (Number(r.roomRate) || 0) * nights, 0)
  const taxAmount = subtotal * (taxRate / 100)
  const groupTotal = subtotal + taxAmount
  const advanceValue = Number(advanceAmount) || 0

  // ─── Submit readiness ──────────────────────────────────────────
  const hasGuest = Boolean(
    selectedGuest || (newGuest.firstName.trim() !== '' && newGuest.lastName.trim() !== ''),
  )
  const datesValid = Boolean(checkIn && checkOut && new Date(checkOut) > new Date(checkIn))
  const ratesValid =
    selectedRooms.length > 0 &&
    selectedRooms.every((r) => {
      const rate = Number(r.roomRate)
      return !isNaN(rate) && rate >= 0
    })
  const canSubmit = hasGuest && datesValid && ratesValid

  // ─── Group check-in mutation ────────────────────────────────────
  const submitMutation = useMutation({
    mutationFn: async (): Promise<GroupCheckInResult> => {
      const advance = advanceValue > 0 ? advanceValue : undefined
      // apiFetch carries the Bearer token / CSRF and throws the server's
      // error message on failure — no manual res.ok handling needed
      return apiFetch<GroupCheckInResult>('/api/check-in/group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guestId: selectedGuest?.id,
          guest: selectedGuest
            ? undefined
            : {
                firstName: newGuest.firstName.trim(),
                lastName: newGuest.lastName.trim(),
                phone: newGuest.phone.trim() || undefined,
                email: newGuest.email.trim() || undefined,
                nationality: newGuest.nationality.trim() || undefined,
              },
          checkIn,
          checkOut,
          groupName: groupName.trim() || undefined,
          packageName: packageName.trim() || undefined,
          rooms: selectedRooms.map((r) => ({
            roomId: r.roomId,
            roomTypeId: r.typeId,
            roomRate: Number(r.roomRate) || 0,
            adults: Math.max(1, Number(r.adults) || 1),
            children: Math.max(0, Number(r.children) || 0),
          })),
          advanceAmount: advance,
          advancePaymentMethod: advance ? advanceMethod : undefined,
          advanceReference: advance && advanceReference.trim() ? advanceReference.trim() : undefined,
          checkedInBy: user?.id,
        }),
      })
    },
    onSuccess: (data) => {
      toast.success(`Group ${data.groupCode} checked in — ${data.reservations.length} room(s)`)
      setResult(data)
      // Vacancies changed (rooms just turned occupied) + in-house data
      queryClient.invalidateQueries({ queryKey: ['group-check-in'] })
      queryClient.invalidateQueries({ queryKey: ['in-house'] })
      queryClient.invalidateQueries({ queryKey: ['vacant-rooms'] })
    },
    onError: (error: Error) => {
      toast.error(error.message || 'Group check-in failed')
    },
  })

  // ─── Reset for the next group ───────────────────────────────────
  const resetAll = () => {
    setGuestSearch('')
    setGuestResults([])
    setSelectedGuest(null)
    setNewGuest(EMPTY_NEW_GUEST)
    setGroupName('')
    setPackageName('')
    setCheckIn(getTodayString())
    setCheckOut(addDaysLocal(getTodayString(), 1))
    setTypeFilter('all')
    setSelectedRooms([])
    setAdvanceAmount('')
    setAdvanceMethod('cash')
    setAdvanceReference('')
    setResult(null)
  }

  const groups = groupsData ?? []

  // ─── Success card (replaces the form content) ───────────────────
  if (result) {
    return (
      <div className="max-w-6xl mx-auto space-y-6 pb-4">
        <Card className="border border-violet-200 dark:border-violet-900">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-full bg-violet-100 dark:bg-violet-950 shrink-0">
                <Check className="size-5 text-violet-600 dark:text-violet-300" />
              </div>
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">Group checked in</p>
                <p className="font-mono text-2xl font-bold tracking-tight truncate">{result.groupCode}</p>
              </div>
            </div>

            {(result.groupName || result.packageName) && (
              <div className="flex flex-wrap gap-2">
                {result.groupName && (
                  <Badge className="gap-1 bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                    <Users className="size-3" />
                    {result.groupName}
                  </Badge>
                )}
                {result.packageName && (
                  <Badge variant="outline" className="gap-1 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-800">
                    <Package className="size-3" />
                    {result.packageName}
                  </Badge>
                )}
              </div>
            )}

            <div className="rounded-lg overflow-hidden">
              <Table scrollClassName="overflow-y-auto">
                <TableHeader>
                  <TableRow>
                    <TableHead>Room</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Conf. No</TableHead>
                    <TableHead className="text-right">Rate / night</TableHead>
                    <TableHead className="text-right">Folio balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.reservations.map((res) => (
                    <TableRow key={res.id}>
                      <TableCell className="font-mono font-bold">{res.room?.number ?? '—'}</TableCell>
                      <TableCell>{res.room?.type?.name ?? '—'}</TableCell>
                      <TableCell className="font-mono text-xs">{res.confirmationNo}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCurrency(res.roomRate || 0)}
                      </TableCell>
                      <TableCell
                        className={cn(
                          'text-right tabular-nums font-medium',
                          res.folios.reduce((s, f) => s + (f.balance || 0), 0) > 0
                            ? 'text-red-600'
                            : 'text-green-600',
                        )}
                      >
                        {formatCurrency(res.folios.reduce((s, f) => s + (f.balance || 0), 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <Button type="button" onClick={resetAll} className="bg-violet-600 hover:bg-violet-700 text-white">
                <Layers className="size-4" />
                Start another group check-in
              </Button>
              <Button type="button" variant="outline" onClick={() => navigateTo('front-desk', 'in-house')}>
                Back to In-House
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* In-house groups stay visible below the success card */}
        <InHouseGroupsSection
          groups={groups}
          isLoading={groupsLoading}
          expandedGroup={expandedGroup}
          onToggle={(code) => setExpandedGroup((prev) => (prev === code ? null : code))}
        />
      </div>
    )
  }

  // ─── Form ──────────────────────────────────────────────────────
  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-4">
      {/* Page header */}
      <header className="flex items-start gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-violet-100 dark:bg-violet-950 shrink-0">
          <Layers className="size-5 text-violet-600 dark:text-violet-300" />
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Group / Package Check-In</h1>
          <p className="text-sm text-muted-foreground">
            Check in several rooms together under one group or stay package — the guest folio group shares one code.
          </p>
        </div>
      </header>

      {/* ── Guest section ──────────────────────────────────────── */}
      <section aria-label="Guest">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-violet-600" />
              Guest
            </CardTitle>
            <CardDescription>One master guest covers the whole group — pick an existing profile or create a new one.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {selectedGuest ? (
              // Selected-guest chip with X to clear
              <div className="flex items-center justify-between gap-2 rounded-lg border border-violet-200 dark:border-violet-900 bg-violet-50 dark:bg-violet-950/40 px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Check className="size-4 text-violet-600 shrink-0" />
                  <span className="font-medium truncate">
                    {selectedGuest.firstName} {selectedGuest.lastName}
                  </span>
                  <span className="text-xs text-muted-foreground truncate">
                    {selectedGuest.phone || selectedGuest.email || ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedGuest(null)}
                  className="rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors shrink-0"
                >
                  <X className="size-4" />
                  <span className="sr-only">Clear selected guest</span>
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="group-guest-search">Search existing guests</Label>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                    <Input
                      id="group-guest-search"
                      className="pl-8"
                      placeholder="Name, phone or email…"
                      value={guestSearch}
                      onChange={(e) => setGuestSearch(e.target.value)}
                    />
                    {isSearchingGuest && (
                      <Loader2 className="absolute right-2.5 top-2.5 size-4 animate-spin text-muted-foreground" />
                    )}
                  </div>
                </div>

                {guestResults.length > 0 && (
                  <div className="grid gap-1.5">
                    {guestResults.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setSelectedGuest(g)
                          setGuestResults([])
                          setGuestSearch('')
                        }}
                        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left hover:bg-muted/60 hover:border-violet-300 transition-colors"
                      >
                        <span className="font-medium truncate">
                          {g.firstName} {g.lastName}
                        </span>
                        <span className="text-xs text-muted-foreground truncate">
                          {g.phone || g.email || ''}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <Separator className="flex-1" />
                  <span className="text-xs text-muted-foreground whitespace-nowrap">or create a new guest</span>
                  <Separator className="flex-1" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ng-first-name">First name *</Label>
                    <Input
                      id="ng-first-name"
                      value={newGuest.firstName}
                      onChange={(e) => setNewGuest((p) => ({ ...p, firstName: e.target.value }))}
                      placeholder="Rahul"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ng-last-name">Last name *</Label>
                    <Input
                      id="ng-last-name"
                      value={newGuest.lastName}
                      onChange={(e) => setNewGuest((p) => ({ ...p, lastName: e.target.value }))}
                      placeholder="Sharma"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ng-phone">Phone</Label>
                    <Input
                      id="ng-phone"
                      value={newGuest.phone}
                      onChange={(e) => setNewGuest((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="+977 98…"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ng-email">Email</Label>
                    <Input inputMode="email"
                      id="ng-email"
                      type="email"
                      value={newGuest.email}
                      onChange={(e) => setNewGuest((p) => ({ ...p, email: e.target.value }))}
                      placeholder="guest@example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ng-nationality">Nationality</Label>
                    <Input
                      id="ng-nationality"
                      value={newGuest.nationality}
                      onChange={(e) => setNewGuest((p) => ({ ...p, nationality: e.target.value }))}
                      placeholder="Nepali"
                    />
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* ── Stay & package section ─────────────────────────────── */}
      <section aria-label="Stay and package">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="size-4 text-violet-600" />
              Stay &amp; Package
            </CardTitle>
            <CardDescription>The group label and stay package apply to every room below.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="group-name">Group name</Label>
                <Input
                  id="group-name"
                  placeholder="Sharma Wedding Block"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="package-name">Package</Label>
                <Input
                  id="package-name"
                  placeholder="Family Getaway"
                  value={packageName}
                  onChange={(e) => setPackageName(e.target.value)}
                />
              </div>
            </div>

            {/* Quick-pick chips fill the package input in one tap */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground flex items-center gap-1 mr-1">
                <Sparkles className="size-3" />
                Quick pick:
              </span>
              {PACKAGE_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPackageName(p)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    packageName === p
                      ? 'border-violet-500 bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                      : 'border-border hover:bg-muted/60 hover:border-violet-300',
                  )}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="group-check-in-date">Check-in date</Label>
                <Input
                  id="group-check-in-date"
                  type="date"
                  value={checkIn}
                  onChange={(e) => {
                    const next = e.target.value
                    setCheckIn(next)
                    // Keep check-out at least one night after check-in
                    if (next && checkOut && next >= checkOut) {
                      setCheckOut(addDaysLocal(next, 1))
                    }
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="group-check-out-date">Check-out date</Label>
                <Input
                  id="group-check-out-date"
                  type="date"
                  value={checkOut}
                  min={checkIn ? addDaysLocal(checkIn, 1) : undefined}
                  onChange={(e) => setCheckOut(e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* ── Rooms section ──────────────────────────────────────── */}
      <section aria-label="Rooms">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BedDouble className="size-4 text-violet-600" />
              Rooms
            </CardTitle>
            <CardDescription>
              Tap to toggle rooms for this group — rates prefill from the Best Available Rate plan.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {roomsLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="h-[74px] rounded-lg" />
                ))}
              </div>
            ) : filteredRooms.length === 0 ? (
              <p className="text-sm text-muted-foreground rounded-lg bg-muted/40 p-4 text-center">
                No vacant clean rooms{typeFilter !== 'all' ? ' for this room type' : ''} right now.
              </p>
            ) : (
              <>
                {/* Room-type filter chips */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTypeFilter('all')}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs transition-colors',
                      typeFilter === 'all'
                        ? 'border-violet-500 bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                        : 'border-border hover:bg-muted/60',
                    )}
                  >
                    All
                  </button>
                  {roomTypes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTypeFilter(t.id)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs transition-colors',
                        typeFilter === t.id
                          ? 'border-violet-500 bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                          : 'border-border hover:bg-muted/60',
                      )}
                    >
                      {t.name}
                    </button>
                  ))}
                </div>

                {/* Available room cards — click toggles selection (violet = selected) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-96 overflow-y-auto pr-1">
                  {filteredRooms.map((room) => {
                    const isSelected = selectedRooms.some((r) => r.roomId === room.id)
                    return (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => toggleRoom(room)}
                        aria-pressed={isSelected}
                        className={cn(
                          'relative flex flex-col items-start rounded-lg border p-2.5 text-left min-h-[74px] transition-colors',
                          isSelected
                            ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/40'
                            : 'border-border hover:border-violet-300 hover:bg-muted/40',
                        )}
                      >
                        <span className="font-mono font-bold text-sm">{room.number}</span>
                        <span className="text-xs text-muted-foreground truncate w-full">{room.type.name}</span>
                        <span className="text-[10px] text-muted-foreground">
                          Floor {room.floor}
                          {room.wing ? ` · ${room.wing}` : ''}
                        </span>
                        {isSelected && (
                          <span className="absolute right-2 top-2 flex size-4 items-center justify-center rounded-full bg-violet-600">
                            <Check className="size-3 text-white" />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </>
            )}

            {/* Per-room pricing rows for the selected rooms */}
            {selectedRooms.length > 0 && (
              <div className="space-y-2">
                <Separator />
                <p className="text-sm font-medium">Selected rooms ({selectedRooms.length})</p>
                {selectedRooms.map((r) => (
                  <div key={r.roomId} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end rounded-lg border p-2.5">
                    <div className="sm:col-span-4 col-span-2">
                      <p className="font-mono font-bold leading-tight">{r.number}</p>
                      <p className="text-xs text-muted-foreground truncate">{r.typeName}</p>
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label htmlFor={`rate-${r.roomId}`} className="text-xs">Rate / night</Label>
                      <Input inputMode="numeric"
                        id={`rate-${r.roomId}`}
                        type="number"
                        min={0}
                        value={r.roomRate}
                        onChange={(e) => updateSelectedRoom(r.roomId, 'roomRate', e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label htmlFor={`adults-${r.roomId}`} className="text-xs">Adults</Label>
                      <Input inputMode="numeric"
                        id={`adults-${r.roomId}`}
                        type="number"
                        min={1}
                        value={r.adults}
                        onChange={(e) => updateSelectedRoom(r.roomId, 'adults', e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label htmlFor={`children-${r.roomId}`} className="text-xs">Children</Label>
                      <Input inputMode="numeric"
                        id={`children-${r.roomId}`}
                        type="number"
                        min={0}
                        value={r.children}
                        onChange={(e) => updateSelectedRoom(r.roomId, 'children', e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-2 flex sm:justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => removeSelectedRoom(r.roomId)}
                      >
                        <Trash2 className="size-4 text-red-500" />
                        <span className="sr-only">Remove room {r.number}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* ── Summary + advance section ──────────────────────────── */}
      <section aria-label="Summary and advance payment">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="size-4 text-violet-600" />
              Summary &amp; Advance
            </CardTitle>
            <CardDescription>
              {selectedRooms.length} room{selectedRooms.length === 1 ? '' : 's'} × {nights} night{nights === 1 ? '' : 's'} — advance posts once to the first room folio.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5 text-sm">
              {selectedRooms.map((r) => (
                <div key={r.roomId} className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground truncate">
                    Room {r.number} × {nights} × {formatCurrency(Number(r.roomRate) || 0)}
                  </span>
                  <span className="tabular-nums shrink-0">
                    {formatCurrency((Number(r.roomRate) || 0) * nights)}
                  </span>
                </div>
              ))}
              <Separator />
              <div className="flex justify-between">
                <span className="text-muted-foreground">Group subtotal</span>
                <span className="tabular-nums">{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Tax ({taxRate}%)</span>
                <span className="tabular-nums">{formatCurrency(taxAmount)}</span>
              </div>
              <div className="flex justify-between font-bold">
                <span>Group total</span>
                <span className="tabular-nums">{formatCurrency(groupTotal)}</span>
              </div>
            </div>

            <Separator />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="advance-amount">Advance amount</Label>
                <Input inputMode="decimal"
                  id="advance-amount"
                  type="number"
                  min={0}
                  placeholder="0"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="advance-method">Method</Label>
                <Select value={advanceMethod} onValueChange={setAdvanceMethod}>
                  <SelectTrigger id="advance-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((pm) => (
                      <SelectItem key={pm.value} value={pm.value}>{pm.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="advance-reference">Reference</Label>
                <Input
                  id="advance-reference"
                  placeholder="Optional"
                  value={advanceReference}
                  onChange={(e) => setAdvanceReference(e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* ── Sticky submit bar ──────────────────────────────────── */}
      <div className="sticky bottom-0 z-20 -mx-4 md:-mx-6 px-4 md:px-6 py-3 bg-background/95 backdrop-blur border-t shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <p className="text-xs text-muted-foreground sm:flex-1">
            {selectedRooms.length} room{selectedRooms.length === 1 ? '' : 's'} · {nights} night{nights === 1 ? '' : 's'} ·{' '}
            {formatCurrency(groupTotal)}
            {advanceValue > 0 ? ` · advance ${formatCurrency(advanceValue)}` : ''}
          </p>
          <Button
            type="button"
            disabled={!canSubmit || submitMutation.isPending}
            onClick={() => submitMutation.mutate()}
            className="bg-violet-600 hover:bg-violet-700 text-white w-full sm:w-auto"
          >
            {submitMutation.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Layers className="size-4" />
            )}
            Check In Group ({selectedRooms.length} {selectedRooms.length === 1 ? 'room' : 'rooms'})
          </Button>
        </div>
      </div>

      {/* ── Current in-house groups ────────────────────────────── */}
      <InHouseGroupsSection
        groups={groups}
        isLoading={groupsLoading}
        expandedGroup={expandedGroup}
        onToggle={(code) => setExpandedGroup((prev) => (prev === code ? null : code))}
      />
    </div>
  )
}

// ─── In-house groups list (shared by form + success states) ──────────────

function InHouseGroupsSection({
  groups,
  isLoading,
  expandedGroup,
  onToggle,
}: {
  groups: InHouseGroup[]
  isLoading: boolean
  expandedGroup: string | null
  onToggle: (groupCode: string) => void
}) {
  return (
    <section aria-label="Current in-house groups" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Users className="size-4 text-violet-600" />
          Current In-House Groups
        </h2>
        <span className="text-xs text-muted-foreground">auto-refreshes every 30s</span>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-xl bg-muted/40 p-6 text-center text-sm text-muted-foreground">
          No group stays in house right now.
        </div>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => {
            const isOpen = expandedGroup === group.groupCode
            return (
              <Card key={group.groupCode}>
                <CardContent className="p-4 space-y-2">
                  <button
                    type="button"
                    className="w-full flex items-center justify-between gap-2 text-left"
                    onClick={() => onToggle(group.groupCode)}
                    aria-expanded={isOpen}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <Badge className="font-mono bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                        {group.groupCode}
                      </Badge>
                      {group.groupName && <span className="font-medium truncate">{group.groupName}</span>}
                      {group.packageName && (
                        <Badge
                          variant="outline"
                          className="gap-1 text-violet-700 dark:text-violet-300 border-violet-300 dark:border-violet-800"
                        >
                          <Package className="size-3" />
                          {group.packageName}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-muted-foreground">
                      <span className="hidden md:inline text-xs">{group.rooms.length} room(s)</span>
                      {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{group.guestName}</span>
                    <span>
                      {formatDate(group.checkIn)} → {formatDate(group.checkOut)}
                    </span>
                    <span>
                      {group.rooms.length} room{group.rooms.length === 1 ? '' : 's'}
                    </span>
                    <span>
                      {formatCurrency(group.paidAmount)} paid / {formatCurrency(group.totalAmount)}
                    </span>
                  </div>

                  {isOpen && (
                    <div className="rounded-lg overflow-hidden">
                      <Table scrollClassName="overflow-y-auto">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Room</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Conf. No</TableHead>
                            <TableHead>Guests</TableHead>
                            <TableHead className="text-right">Rate / night</TableHead>
                            <TableHead className="text-right">Folio balance</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {group.rooms.map((room) => (
                            <TableRow key={room.reservationId}>
                              <TableCell className="font-mono font-bold">{room.roomNumber}</TableCell>
                              <TableCell>{room.roomType}</TableCell>
                              <TableCell className="font-mono text-xs">{room.confirmationNo}</TableCell>
                              <TableCell>
                                {room.adults}A{room.children > 0 ? ` · ${room.children}C` : ''}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{formatCurrency(room.roomRate)}</TableCell>
                              <TableCell
                                className={cn(
                                  'text-right tabular-nums font-medium',
                                  room.folioBalance > 0 ? 'text-red-600' : 'text-green-600',
                                )}
                              >
                                {formatCurrency(room.folioBalance)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </section>
  )
}
