'use client'

import React, { useState, useMemo, useCallback, useEffect } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import { useRealtimeSubscription } from '@/hooks/use-realtime'
import { StatusBadge } from '@/components/shared/status-badge'
import { RoomDetailDrawer } from './RoomDetailDrawer'
import { BulkAddRoomsDialog } from './BulkAddRoomsDialog'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from 'sonner'
import { Separator } from '@/components/ui/separator'
import { usePropertyStore } from '@/lib/store'
import {
  BedDouble,
  Users,
  AlertTriangle,
  CheckCircle2,
  Home,
  Sparkles,
  Ban,
  RefreshCw,
  Eye,
  Filter,
  X,
  ChevronDown,
  ChevronUp,
  Plus,
  CheckSquare,
  Square,
  ListChecks,
  XCircle,
  Loader2,
  Layers,
  Search,
  Download,
} from 'lucide-react'
import { EmptyState, ErrorState, FieldError, NoResultsState, SuccessDialog } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ─── Types ─────────────────────────────────────────────────────
interface RoomGuest {
  id: string
  firstName: string
  lastName: string
  vipLevel: string
  phone: string | null
  nationality: string | null
}

interface RoomReservation {
  id: string
  confirmationNo: string
  checkIn: string
  checkOut: string
  roomRate: number
  adults: number
  children: number
  source: string | null
}

interface RoomData {
  id: string
  number: string
  floor: number
  wing: string | null
  view: string | null
  status: string
  typeId: string
  type: {
    id: string
    name: string
    code: string
    baseOccupancy: number
    maxOccupancy: number
    bedConfig: string
    areaSqFt: number | null
    view: string | null
    amenities: string | null
  }
  guest: RoomGuest | null
  reservation: RoomReservation | null
}

interface RoomsApiResponse {
  rooms: RoomData[]
  statusBreakdown: Record<string, number>
  floors: number[]
  wings: string[]
  roomTypes: Array<{
    id: string
    name: string
    code: string
    description: string | null
    baseOccupancy: number
    maxOccupancy: number
    bedConfig: string
    areaSqFt: number | null
    view: string | null
    amenities: string | null
    sortOrder: number
    roomCount: number
    ratePlans: Array<{ id: string; name: string; code: string; baseRate: number; channel: string | null }>
  }>
  restrictions: Array<unknown>
  summary: {
    totalRooms: number
    occupied: number
    available: number
    outOfOrder: number
    dirty: number
    vacantClean: number
    inspected: number
    occupancyRate: number
  }
}

// ─── Status Config ─────────────────────────────────────────────
const STATUS_CONFIG: Record<string, { label: string; bg: string; border: string; darkBg: string; dot: string; icon: React.ComponentType<{ className?: string }> }> = {
  vacant_clean: {
    label: 'Vacant Clean',
    bg: 'bg-green-50',
    border: 'border-l-green-500',
    darkBg: 'dark:bg-green-950/40',
    dot: 'bg-green-500',
    icon: CheckCircle2,
  },
  occupied: {
    label: 'Occupied',
    bg: 'bg-blue-50',
    border: 'border-l-blue-500',
    darkBg: 'dark:bg-blue-950/40',
    dot: 'bg-blue-500',
    icon: Users,
  },
  vacant_dirty: {
    label: 'Vacant Dirty',
    bg: 'bg-yellow-50',
    border: 'border-l-yellow-500',
    darkBg: 'dark:bg-yellow-950/40',
    dot: 'bg-yellow-500',
    icon: AlertTriangle,
  },
  cleaning: {
    label: 'Cleaning',
    bg: 'bg-amber-50',
    border: 'border-l-amber-500',
    darkBg: 'dark:bg-amber-950/40',
    dot: 'bg-amber-500',
    icon: RefreshCw,
  },
  inspected: {
    label: 'Inspected',
    bg: 'bg-purple-50',
    border: 'border-l-purple-500',
    darkBg: 'dark:bg-purple-950/40',
    dot: 'bg-purple-500',
    icon: Eye,
  },
  out_of_order: {
    label: 'Out of Order',
    bg: 'bg-red-50',
    border: 'border-l-red-500',
    darkBg: 'dark:bg-red-950/40',
    dot: 'bg-red-500',
    icon: Ban,
  },
  on_change: {
    label: 'On Change',
    bg: 'bg-gray-100',
    border: 'border-l-gray-400',
    darkBg: 'dark:bg-gray-800/40',
    dot: 'bg-gray-400',
    icon: RefreshCw,
  },
}

const ALL_STATUSES = ['vacant_clean', 'occupied', 'vacant_dirty', 'cleaning', 'inspected', 'out_of_order', 'on_change']

// ─── Helpers ──────────────────────────────────────────────────
function formatTime(dateStr: string): string {

  const date = new Date(dateStr)
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr)
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function isToday(dateStr: string): boolean {
  const date = new Date(dateStr)
  const today = new Date()
  return date.toDateString() === today.toDateString()
}

// ─── VIP Badge ────────────────────────────────────────────────
function VipBadge({ level }: { level: string }) {
  if (level === 'none') return null

  const colors: Record<string, string> = {
    silver: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    gold: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
    platinum: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  }

  return (
    <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 gap-0.5 font-semibold', colors[level] || colors.silver)}>
      <Sparkles className="size-2.5" />
      {level.charAt(0).toUpperCase() + level.slice(1)}
    </Badge>
  )
}

// ─── Room Cell ────────────────────────────────────────────────
function RoomCell({
  room,
  onClick,
  selectMode,
  selected,
  onToggleSelect,
}: {
  room: RoomData
  onClick: () => void
  selectMode: boolean
  selected: boolean
  onToggleSelect: () => void
}) {
  const config = STATUS_CONFIG[room.status] || STATUS_CONFIG.vacant_clean
  const Icon = config.icon
  const isOccupied = room.status === 'occupied'
  const isTodayDeparture = room.reservation && isToday(room.reservation.checkOut)
  const isTodayArrival = room.reservation && isToday(room.reservation.checkIn)

  return (
    <button
      onClick={selectMode ? onToggleSelect : onClick}
      className={cn(
        'group relative flex flex-col rounded-lg border border-l-[3px] p-3 text-left transition-all duration-150 hover:shadow-md hover:scale-[1.02] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        config.bg,
        config.border,
        config.darkBg,
        selectMode && selected && 'ring-2 ring-teal-500 ring-offset-1',
      )}
    >
      {/* Checkbox overlay in select mode */}
      {selectMode && (
        <div className="absolute top-1.5 left-1.5 z-10">
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggleSelect()}
            className="size-4 data-[state=checked]:bg-teal-600 data-[state=checked]:border-teal-600"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Status dot */}
      <div className={cn('absolute top-2 right-2 size-2 rounded-full', config.dot)} />

      {/* Room number */}
      <span className={cn('text-lg font-bold tracking-tight leading-none', selectMode && 'pl-5')}>{room.number}</span>

      {/* Room type */}
      <span className={cn('text-[11px] text-muted-foreground font-medium mt-0.5 truncate', selectMode && 'pl-5')}>{room.type.code}</span>

      {/* Guest info */}
      {isOccupied && room.guest && (
        <div className="mt-2 space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-foreground truncate max-w-full">{room.guest.firstName}</span>
            {room.guest.vipLevel !== 'none' && <VipBadge level={room.guest.vipLevel} />}
          </div>
        </div>
      )}

      {/* Departure/Arrival indicator */}
      {isTodayDeparture && (
        <div className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-red-600 dark:text-red-400">
          <span className="size-1 rounded-full bg-red-500 animate-pulse" />
          Dep {formatTime(room.reservation!.checkOut)}
        </div>
      )}
      {isTodayArrival && !isOccupied && (
        <div className="mt-1.5 flex items-center gap-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
          <span className="size-1 rounded-full bg-emerald-500 animate-pulse" />
          Arr {formatTime(room.reservation!.checkIn)}
        </div>
      )}

      {/* Quick status label at bottom */}
      <div className="mt-auto pt-1.5 flex items-center gap-1 opacity-60 group-hover:opacity-100 transition-opacity">
        <Icon className="size-3" />
        <span className="text-[10px] font-medium">{config.label}</span>
      </div>
    </button>
  )
}

// ─── Legend Bar ────────────────────────────────────────────────
function LegendBar({ statusBreakdown, onStatusClick, activeStatus }: { statusBreakdown: Record<string, number>; onStatusClick?: (status: string) => void; activeStatus?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {ALL_STATUSES.map((status) => {
        const config = STATUS_CONFIG[status]
        if (!config) return null
        const count = statusBreakdown[status] || 0
        const isActive = activeStatus === status
        return (
          <button
            key={status}
            onClick={() => onStatusClick?.(status)}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors',
              onStatusClick && 'cursor-pointer hover:bg-accent',
              isActive && 'bg-accent ring-1 ring-ring'
            )}
          >
            <div className={cn('size-2.5 rounded-sm', config.dot)} />
            <span className="text-xs font-medium">{config.label}</span>
            <Badge variant="secondary" className={cn('text-[10px] px-1.5 py-0 h-4 font-bold', isActive && 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300')}>
              {count}
            </Badge>
          </button>
        )
      })}
    </div>
  )
}

// ─── Summary Cards ───────────────────────────────────────────
function SummaryCards({ summary }: { summary: RoomsApiResponse['summary'] }) {
  const cards = [
    { label: 'Total Rooms', value: summary.totalRooms, icon: BedDouble, color: 'text-teal-600', bg: 'bg-teal-50 dark:bg-teal-950/30' },
    { label: 'Available', value: summary.available, icon: CheckCircle2, color: 'text-green-600', bg: 'bg-green-50 dark:bg-green-950/30' },
    { label: 'Occupied', value: summary.occupied, icon: Users, color: 'text-blue-600', bg: 'bg-blue-50 dark:bg-blue-950/30' },
    { label: 'Occupancy', value: `${summary.occupancyRate}%`, icon: Home, color: 'text-amber-600', bg: 'bg-amber-50 dark:bg-amber-950/30' },
    { label: 'Dirty / Cleaning', value: summary.dirty, icon: AlertTriangle, color: 'text-yellow-600', bg: 'bg-yellow-50 dark:bg-yellow-950/30' },
    { label: 'Out of Order', value: summary.outOfOrder, icon: Ban, color: 'text-red-600', bg: 'bg-red-50 dark:bg-red-950/30' },
  ]

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
      {cards.map((card) => {
        const Icon = card.icon
        return (
          <div key={card.label} className="rounded-lg bg-card shadow-sm p-2.5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-medium text-muted-foreground truncate">{card.label}</span>
              <div className={cn('size-6 rounded-md flex items-center justify-center shrink-0', card.bg)}>
                <Icon className={cn('size-3.5', card.color)} />
              </div>
            </div>
            <p className={cn('text-lg font-bold tracking-tight', card.color)}>{card.value}</p>
          </div>
        )
      })}
    </div>
  )
}

// ─── Filter Bar ───────────────────────────────────────────────
function FilterBar({
  floors,
  wings,
  roomTypes,
  filters,
  onFilterChange,
  onReset,
}: {
  floors: number[]
  wings: string[]
  roomTypes: Array<{ id: string; name: string; code: string }>
  filters: { floor: string; wing: string; roomType: string; status: string }
  onFilterChange: (key: string, value: string) => void
  onReset: () => void
}) {
  const hasFilters = filters.floor !== 'all' || filters.wing !== 'all' || filters.roomType !== 'all' || filters.status !== 'all'

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Filter className="size-3" />
        Filters:
      </div>

      <Select value={filters.floor} onValueChange={(v) => onFilterChange('floor', v)}>
        <SelectTrigger size="sm" className="w-[110px] h-7 text-xs">
          <SelectValue placeholder="Floor" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Floors</SelectItem>
          {floors.map((f) => (
            <SelectItem key={f} value={String(f)}>Floor {f}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={filters.wing} onValueChange={(v) => onFilterChange('wing', v)}>
        <SelectTrigger size="sm" className="w-[110px] h-7 text-xs">
          <SelectValue placeholder="Wing" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Wings</SelectItem>
          {wings.map((w) => (
            <SelectItem key={w} value={w}>Wing {w}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={filters.roomType} onValueChange={(v) => onFilterChange('roomType', v)}>
        <SelectTrigger size="sm" className="w-[120px] h-7 text-xs">
          <SelectValue placeholder="Room Type" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Types</SelectItem>
          {roomTypes.map((rt) => (
            <SelectItem key={rt.id} value={rt.code}>{rt.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={filters.status} onValueChange={(v) => onFilterChange('status', v)}>
        <SelectTrigger size="sm" className="w-[120px] h-7 text-xs">
          <SelectValue placeholder="Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Statuses</SelectItem>
          {ALL_STATUSES.map((s) => {
            const config = STATUS_CONFIG[s]
            return (
              <SelectItem key={s} value={s}>
                <div className="flex items-center gap-2">
                  <div className={cn('size-2 rounded-sm', config.dot)} />
                  {config.label}
                </div>
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>

      {hasFilters && (
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center justify-center size-7 rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
          title="Clear all filters"
        >
          <X className="size-3.5" strokeWidth={2.5} />
        </button>
      )}
    </div>
  )
}

// ─── Floor Section ────────────────────────────────────────────
function FloorSection({
  floor,
  rooms,
  expandedFloors,
  toggleFloor,
  onRoomClick,
  selectMode,
  selectedRoomIds,
  onToggleSelect,
}: {
  floor: number
  rooms: RoomData[]
  expandedFloors: Set<number>
  toggleFloor: (f: number) => void
  onRoomClick: (room: RoomData) => void
  selectMode: boolean
  selectedRoomIds: Set<string>
  onToggleSelect: (roomId: string) => void
}) {
  const isExpanded = expandedFloors.has(floor)

  // Group rooms by wing
  const wings = [...new Set(rooms.map(r => r.wing || 'Main'))].sort()
  const roomsByWing = wings.reduce<Record<string, RoomData[]>>((acc, wing) => {
    acc[wing] = rooms.filter(r => (r.wing || 'Main') === wing)
    return acc
  }, {})

  // Status count per floor
  const floorStatusCounts = rooms.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1
    return acc
  }, {})

  return (
    <div className="space-y-2">
      {/* Floor header */}
      <button
        onClick={() => toggleFloor(floor)}
        className="flex items-center gap-3 w-full group"
      >
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 flex-1 hover:bg-accent/50 transition-colors">
          <span className="text-sm font-bold text-muted-foreground">F{floor}</span>
          <span className="text-sm font-semibold">Floor {floor}</span>
          <span className="text-xs text-muted-foreground">
            {rooms.length} room{rooms.length !== 1 ? 's' : ''}
          </span>
          <div className="hidden sm:flex items-center gap-1 ml-2">
            {Object.entries(floorStatusCounts).map(([status, count]) => {
              const config = STATUS_CONFIG[status]
              return config ? (
                <div key={status} className="flex items-center gap-0.5">
                  <div className={cn('size-1.5 rounded-full', config.dot)} />
                  <span className="text-[10px] text-muted-foreground">{count}</span>
                </div>
              ) : null
            })}
          </div>
          <div className="ml-auto">
            {isExpanded ? <ChevronUp className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
          </div>
        </div>
      </button>

      {/* Room grid */}
      {isExpanded && (
        <div className="space-y-3 pl-0 sm:pl-2">
          {Object.entries(roomsByWing).map(([wing, wingRooms]) => (
            <div key={wing}>
              {wings.length > 1 && (
                <p className="text-[11px] font-medium text-muted-foreground mb-2 ml-1 uppercase tracking-wider">
                  {wing} Wing
                </p>
              )}
              {/* Desktop: Grid, Mobile: Scroll */}
              <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                {wingRooms.map((room) => (
                  <RoomCell
                    key={room.id}
                    room={room}
                    onClick={() => onRoomClick(room)}
                    selectMode={selectMode}
                    selected={selectedRoomIds.has(room.id)}
                    onToggleSelect={() => onToggleSelect(room.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Loading Skeleton ──────────────────────────────────────────
function RoomBoardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading room board"
      className="flex flex-1 flex-col gap-2 p-4 sm:p-6 overflow-y-auto"
    >
      <Skeleton className="h-16 w-full rounded-lg" />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-20 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-10 w-full rounded-lg" />
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-10 w-full rounded-lg" />
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
              {Array.from({ length: 6 }).map((_, j) => (
                <Skeleton key={j} className="h-24 rounded-lg" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Main Component ───────────────────────────────────────────
export function RoomBoard() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [selectedRoom, setSelectedRoom] = useState<RoomData | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [expandedFloors, setExpandedFloors] = useState<Set<number>>(new Set())
  const [filters, setFilters] = useState({
    floor: 'all',
    wing: 'all',
    roomType: 'all',
    status: 'all',
  })

  // Search state
  const [searchTerm, setSearchTerm] = useState('')

  // Create room dialog state
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createSubmitted, setCreateSubmitted] = useState(false)
  const [createSuccess, setCreateSuccess] = useState<{
    title: string
    description?: string
    details?: { label: string; value: React.ReactNode }[]
  } | null>(null)
  const [newRoom, setNewRoom] = useState({
    number: '',
    typeId: '',
    floor: 1,
    wing: '',
    status: 'vacant_clean',
    notes: '',
    view: '',
    maxOccupancy: 2,
    extraBed: '0',
  })

  // Floor selection state for create dialog
  const [isNewFloor, setIsNewFloor] = useState(false)
  const [newFloorValue, setNewFloorValue] = useState('')

  // Bulk add dialog state
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false)

  // ── Bulk select state ──
  const [selectMode, setSelectMode] = useState(false)
  const [selectedRoomIds, setSelectedRoomIds] = useState<Set<string>>(new Set())
  const [bulkStatus, setBulkStatus] = useState('')
  const [bulkUpdating, setBulkUpdating] = useState(false)

  const queryClient = useQueryClient()

  // Fetch rooms data
  const { data, isLoading, error, refetch } = useQuery<RoomsApiResponse>({
    queryKey: ['rooms', pid, 'board'],
    queryFn: () => apiFetch('/api/rooms'),
    staleTime: 30_000, // 30s stale time for near-real-time
    refetchInterval: 120_000, // Auto refresh every 2 minutes
  })

  // Subscribe to realtime room status changes — auto-refetch on update
  useRealtimeSubscription('Room', {
    onUpdate: () => { refetch() },
    onInsert: () => { refetch() },
  })

  // Filter rooms
  const filteredRooms = useMemo(() => {
    if (!data) return []
    let rooms = data.rooms
    if (filters.floor !== 'all') rooms = rooms.filter(r => String(r.floor) === filters.floor)
    if (filters.wing !== 'all') rooms = rooms.filter(r => r.wing === filters.wing)
    if (filters.roomType !== 'all') rooms = rooms.filter(r => r.type.code === filters.roomType)
    if (filters.status !== 'all') rooms = rooms.filter(r => r.status === filters.status)
    if (searchTerm) rooms = rooms.filter(r => r.number.toLowerCase().includes(searchTerm.toLowerCase()) || r.type.name.toLowerCase().includes(searchTerm.toLowerCase()))
    return rooms
  }, [data, filters, searchTerm])

  // Group rooms by floor
  const roomsByFloor = useMemo(() => {
    const map = new Map<number, RoomData[]>()
    for (const room of filteredRooms) {
      if (!map.has(room.floor)) map.set(room.floor, [])
      map.get(room.floor)!.push(room)
    }
    return map
  }, [filteredRooms])

  // Expand all floors by default (first data load only — manual collapses are respected)
  const floorsInitialized = React.useRef(false)
  React.useEffect(() => {
    if (data && !floorsInitialized.current) {
      floorsInitialized.current = true
      setExpandedFloors(new Set(data.floors))
    }
  }, [data])

  // Listen for custom event from RoomManagementModule header "Add Room" button
  useEffect(() => {
    const handler = () => setCreateDialogOpen(true)
    window.addEventListener('room:create', handler)
    return () => window.removeEventListener('room:create', handler)
  }, [])

  // Listen for custom event from RoomManagementModule header "Bulk Add" button
  useEffect(() => {
    const handler = () => setBulkDialogOpen(true)
    window.addEventListener('room:bulk-create', handler)
    return () => window.removeEventListener('room:bulk-create', handler)
  }, [])

  // Listen for search event
  useEffect(() => {
    const handler = (e: Event) => {
      const term = (e as CustomEvent).detail || ''
      setSearchTerm(term)
    }
    window.addEventListener('room:search', handler)
    return () => window.removeEventListener('room:search', handler)
  }, [])

  // Listen for refresh event
  useEffect(() => {
    const handler = () => refetch()
    window.addEventListener('room:refresh', handler)
    return () => window.removeEventListener('room:refresh', handler)
  }, [refetch])

  // Listen for export event
  useEffect(() => {
    const handler = () => {
      if (!data) return
      const headers = ['Number', 'Type', 'Floor', 'Wing', 'Status', 'MaxOccupancy', 'Notes']
      const rows = data.rooms.map(r => [
        r.number,
        r.type.name,
        r.floor,
        r.wing || '',
        r.status,
        r.type.maxOccupancy,
        '',
      ])
      const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `rooms_export_${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`Exported ${data.rooms.length} rooms`)
    }
    window.addEventListener('room:export', handler)
    return () => window.removeEventListener('room:export', handler)
  }, [data])

  const toggleFloor = (floor: number) => {
    setExpandedFloors(prev => {
      const next = new Set(prev)
      if (next.has(floor)) next.delete(floor)
      else next.add(floor)
      return next
    })
  }

  const handleFilterChange = (key: string, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }))
  }

  const resetFilters = () => {
    setFilters({ floor: 'all', wing: 'all', roomType: 'all', status: 'all' })
  }

  // ── Create-room dialog inline validation ──
  const newNumberError = createSubmitted && !newRoom.number.trim() ? 'Room number is required' : undefined
  const newTypeError = createSubmitted && !newRoom.typeId ? 'Room type is required' : undefined
  const newFloorError =
    createSubmitted && newRoom.floor < 1 ? 'Floor must be a positive number' : undefined

  const handleRoomClick = (room: RoomData) => {
    setSelectedRoom(room)
    setDrawerOpen(true)
  }

  const handleCreateRoom = useCallback(async () => {
    setCreateSubmitted(true)
    if (!newRoom.number.trim() || !newRoom.typeId) {
      jumpToInvalidFields()
      return
    }
    setCreating(true)
    try {
      await apiFetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: newRoom.number,
          typeId: newRoom.typeId,
          floor: newRoom.floor,
          wing: newRoom.wing || undefined,
          status: newRoom.status,
          notes: newRoom.notes || undefined,
          view: newRoom.view || undefined,
          maxOccupancy: newRoom.maxOccupancy || undefined,
          extraBed: newRoom.extraBed !== '0' ? parseInt(newRoom.extraBed) : undefined,
        }),
      })
      setCreateSuccess({
        title: 'Room created',
        description: `Room ${newRoom.number} has been added to the board.`,
        details: [
          { label: 'Room', value: newRoom.number },
          { label: 'Floor', value: newRoom.floor },
          { label: 'Type', value: data?.roomTypes.find(rt => rt.id === newRoom.typeId)?.name ?? '—' },
          { label: 'Status', value: STATUS_CONFIG[newRoom.status]?.label ?? newRoom.status },
        ],
      })
      setCreateDialogOpen(false)
      setCreateSubmitted(false)
      setNewRoom({ number: '', typeId: '', floor: 1, wing: '', status: 'vacant_clean', notes: '', view: '', maxOccupancy: 2, extraBed: '0' })
      setIsNewFloor(false)
      setNewFloorValue('')
      refetch()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create room')
    } finally {
      setCreating(false)
    }
  }, [newRoom, data, refetch])

  // ── Bulk select handlers ──
  const toggleSelectMode = () => {
    if (selectMode) {
      setSelectMode(false)
      setSelectedRoomIds(new Set())
      setBulkStatus('')
    } else {
      setSelectMode(true)
      setSelectedRoomIds(new Set())
      setBulkStatus('')
    }
  }

  const toggleRoomSelect = (roomId: string) => {
    setSelectedRoomIds(prev => {
      const next = new Set(prev)
      if (next.has(roomId)) next.delete(roomId)
      else next.add(roomId)
      return next
    })
  }

  const selectAllFiltered = () => {
    setSelectedRoomIds(new Set(filteredRooms.map(r => r.id)))
  }

  const clearSelection = () => {
    setSelectedRoomIds(new Set())
    setBulkStatus('')
  }

  const handleBulkStatusUpdate = async () => {
    if (!bulkStatus || selectedRoomIds.size === 0) return
    setBulkUpdating(true)
    try {
      // Use bulk API endpoint
      const rooms = Array.from(selectedRoomIds).map(roomId => ({
        roomId,
        status: bulkStatus,
      }))

      const result = await apiFetch<{ results: Array<{ roomId: string; success: boolean; error?: string }> }>(
        '/api/rooms/status',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rooms }),
        }
      )

      const successes = result.results?.filter((r: { success: boolean }) => r.success).length ?? 0
      const failures = result.results?.filter((r: { success: boolean }) => !r.success).length ?? 0

      if (failures > 0) {
        toast.warning(`Updated ${successes} room(s). ${failures} failed — check individual room constraints.`)
      } else {
        toast.success(`Successfully updated ${successes} room(s) to ${STATUS_CONFIG[bulkStatus]?.label || bulkStatus}`)
      }

      // Refresh and exit select mode
      await refetch()
      queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
      setSelectMode(false)
      setSelectedRoomIds(new Set())
      setBulkStatus('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update room statuses')
    } finally {
      setBulkUpdating(false)
    }
  }

  if (isLoading) return <RoomBoardSkeleton />

  if (error || !data) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <ErrorState
          message={(error as Error)?.message ?? 'Failed to load room data'}
          onRetry={() => void refetch()}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ScrollArea className="flex-1">
        <div className="p-4 sm:p-6 space-y-2">
          {/* Summary Stats */}
          <SummaryCards summary={data.summary} />

          {/* Legend Bar + Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="rounded-lg border bg-card p-2.5 flex-1 min-w-0">
              <LegendBar statusBreakdown={data.statusBreakdown} onStatusClick={(status) => {
                setFilters(prev => ({ ...prev, status: prev.status === status ? 'all' : status }))
              }} activeStatus={filters.status !== 'all' ? filters.status : undefined} />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant={selectMode ? 'default' : 'outline'}
                size="sm"
                className={cn(
                  'gap-1.5',
                  selectMode
                    ? 'bg-teal-600 hover:bg-teal-700 text-white'
                    : 'text-muted-foreground'
                )}
                onClick={toggleSelectMode}
              >
                <ListChecks className="size-3.5" />
                <span className="hidden sm:inline">{selectMode ? 'Exit Select' : 'Select Mode'}</span>
              </Button>
              {!selectMode && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-muted-foreground"
                    onClick={() => setBulkDialogOpen(true)}
                  >
                    <Layers className="size-3.5" />
                    <span className="hidden sm:inline">Bulk Add</span>
                  </Button>
                  <Button
                    size="sm"
                    className="gap-1.5 bg-teal-600 hover:bg-teal-700 text-white"
                    onClick={() => setCreateDialogOpen(true)}
                  >
                    <Plus className="size-3.5" />
                    <span className="hidden sm:inline">Add Room</span>
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Select mode actions bar */}
          {selectMode && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={selectAllFiltered}
              >
                <CheckSquare className="size-3" />
                Select All ({filteredRooms.length})
              </Button>
              {selectedRoomIds.size > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1 text-muted-foreground"
                  onClick={clearSelection}
                >
                  <XCircle className="size-3" />
                  Clear Selection
                </Button>
              )}
            </div>
          )}

          {/* Filter Bar */}
          <FilterBar
            floors={data.floors}
            wings={data.wings}
            roomTypes={data.roomTypes}
            filters={filters}
            onFilterChange={handleFilterChange}
            onReset={resetFilters}
          />

          <Separator />

          {/* Floor Sections */}
          <div className="space-y-2">
            {data.floors.map((floor) => {
              const floorRooms = roomsByFloor.get(floor)
              if (!floorRooms || floorRooms.length === 0) return null
              return (
                <FloorSection
                  key={floor}
                  floor={floor}
                  rooms={floorRooms}
                  expandedFloors={expandedFloors}
                  toggleFloor={toggleFloor}
                  onRoomClick={handleRoomClick}
                  selectMode={selectMode}
                  selectedRoomIds={selectedRoomIds}
                  onToggleSelect={toggleRoomSelect}
                />
              )
            })}
          </div>

          {/* Empty vs no-results */}
          {data.rooms.length === 0 ? (
            <EmptyState
              icon={BedDouble}
              title="No rooms yet"
              description="Create your first room to start managing availability, status and assignments on the board."
              action={
                <Button size="sm" onClick={() => setCreateDialogOpen(true)}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add Room
                </Button>
              }
            />
          ) : (
            filteredRooms.length === 0 && (
              <NoResultsState
                query={searchTerm}
                searchLabel="rooms"
                filterNote={
                  [
                    filters.floor !== 'all' ? `Floor: ${filters.floor}` : null,
                    filters.wing !== 'all' ? `Wing: ${filters.wing}` : null,
                    filters.roomType !== 'all' ? `Type: ${data.roomTypes.find(rt => rt.code === filters.roomType)?.name ?? filters.roomType}` : null,
                    filters.status !== 'all' ? `Status: ${STATUS_CONFIG[filters.status]?.label ?? filters.status}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined
                }
                onClear={() => {
                  resetFilters()
                  setSearchTerm('')
                }}
              />
            )
          )}

          {/* Bottom padding — extra space when select mode is active for floating bar */}
          <div className={cn(selectMode && selectedRoomIds.size > 0 ? 'h-24' : 'h-4')} />
        </div>
      </ScrollArea>

      {/* ── Floating Action Bar for Bulk Status Update ── */}
      {selectMode && selectedRoomIds.size > 0 && (
        <div className="absolute bottom-0 left-0 right-0 z-50 border-t bg-background/95 backdrop-blur-sm p-3 shadow-lg">
          <div className="flex items-center justify-between gap-3 max-w-4xl mx-auto">
            <div className="flex items-center gap-3">
              <Badge variant="secondary" className="text-xs font-semibold px-2.5 py-1">
                {selectedRoomIds.size} room{selectedRoomIds.size !== 1 ? 's' : ''} selected
              </Badge>
              <Select value={bulkStatus} onValueChange={setBulkStatus}>
                <SelectTrigger className="w-[180px] h-8 text-xs">
                  <SelectValue placeholder="Update status to…" />
                </SelectTrigger>
                <SelectContent>
                  {ALL_STATUSES.map((s) => {
                    const config = STATUS_CONFIG[s]
                    return (
                      <SelectItem key={s} value={s}>
                        <div className="flex items-center gap-2">
                          <div className={cn('size-2 rounded-sm', config.dot)} />
                          {config.label}
                        </div>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={clearSelection}
              >
                <X className="size-3.5" />
                Clear
              </Button>
              <Button
                size="sm"
                className="h-8 text-xs gap-1.5 bg-teal-600 hover:bg-teal-700 text-white"
                disabled={!bulkStatus || bulkUpdating}
                onClick={handleBulkStatusUpdate}
              >
                {bulkUpdating ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="size-3.5 animate-spin" />
                    Updating…
                  </span>
                ) : (
                  <>
                    <CheckCircle2 className="size-3.5" />
                    Apply Status
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Room Detail Drawer */}
      {selectedRoom && (
        <RoomDetailDrawer
          room={selectedRoom}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        />
      )}

      {/* Bulk Add Rooms Dialog */}
      <BulkAddRoomsDialog
        open={bulkDialogOpen}
        onOpenChange={setBulkDialogOpen}
        roomTypes={data.roomTypes}
        existingFloors={data.floors}
        onSuccess={() => {
          refetch()
          queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
          queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
        }}
      />

      {/* Create Room Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={(open) => {
        if (!open) {
          setIsNewFloor(false)
          setNewFloorValue('')
          setCreateSubmitted(false)
        }
        setCreateDialogOpen(open)
      }}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Add New Room</DialogTitle>
            <DialogDescription>Create a new room for this property</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="new-room-number">Room Number *</Label>
              <Input
                id="new-room-number"
                placeholder="e.g., 101"
                inputMode="numeric"
                value={newRoom.number}
                onChange={(e) => setNewRoom(prev => ({ ...prev, number: e.target.value }))}
                aria-invalid={!!newNumberError || undefined}
                aria-describedby={newNumberError ? 'new-room-number-error' : undefined}
              />
              <FieldError id="new-room-number-error">{newNumberError}</FieldError>
            </div>
            <div className="space-y-2">
              <Label>Room Type *</Label>
              <Select value={newRoom.typeId} onValueChange={(v) => {
                const selectedType = data?.roomTypes.find(rt => rt.id === v)
                setNewRoom(prev => ({
                  ...prev,
                  typeId: v,
                  maxOccupancy: selectedType?.maxOccupancy || prev.maxOccupancy,
                }))
              }}>
                <SelectTrigger aria-invalid={!!newTypeError || undefined}>
                  <SelectValue placeholder="Select room type" />
                </SelectTrigger>
                <SelectContent>
                  {data.roomTypes.map((rt) => (
                    <SelectItem key={rt.id} value={rt.id}>{rt.name} ({rt.code})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError>{newTypeError}</FieldError>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Floor *</Label>
                {!isNewFloor ? (
                  <Select
                    value={String(newRoom.floor)}
                    onValueChange={(v) => {
                      if (v === '__new__') {
                        setIsNewFloor(true)
                        setNewFloorValue('')
                      } else {
                        setNewRoom(prev => ({ ...prev, floor: parseInt(v) || 1 }))
                      }
                    }}
                  >
                    <SelectTrigger aria-invalid={!!newFloorError || undefined}>
                      <SelectValue placeholder="Select floor" />
                    </SelectTrigger>
                    <SelectContent>
                      {data.floors.map((f) => (
                        <SelectItem key={f} value={String(f)}>Floor {f}</SelectItem>
                      ))}
                      <Separator className="my-1" />
                      <SelectItem value="__new__">
                        <span className="flex items-center gap-1.5 text-teal-600">
                          <Plus className="size-3" />
                          Add New Floor
                        </span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      placeholder="New floor #"
                      value={newFloorValue}
                      onChange={(e) => {
                        setNewFloorValue(e.target.value)
                        setNewRoom(prev => ({ ...prev, floor: parseInt(e.target.value) || 1 }))
                      }}
                      className="flex-1"
                      aria-invalid={!!newFloorError || undefined}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground h-8 w-8 p-0"
                      onClick={() => {
                        setIsNewFloor(false)
                        setNewFloorValue('')
                      }}
                    >
                      <X className="size-3.5" />
                    </Button>
                    </div>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label>Wing</Label>
                <Input
                  placeholder="e.g., East"
                  value={newRoom.wing}
                  onChange={(e) => setNewRoom(prev => ({ ...prev, wing: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Initial Status</Label>
              <Select value={newRoom.status} onValueChange={(v) => setNewRoom(prev => ({ ...prev, status: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vacant_clean">Vacant Clean</SelectItem>
                  <SelectItem value="vacant_dirty">Vacant Dirty</SelectItem>
                  <SelectItem value="out_of_order">Out of Order</SelectItem>
                  <SelectItem value="out_of_inventory">Out of Inventory</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Room View</Label>
              <Select value={newRoom.view} onValueChange={(v) => setNewRoom(prev => ({ ...prev, view: v }))}>
                <SelectTrigger>
                  <SelectValue placeholder="Select view" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  <SelectItem value="ocean">Ocean</SelectItem>
                  <SelectItem value="garden">Garden</SelectItem>
                  <SelectItem value="city">City</SelectItem>
                  <SelectItem value="pool">Pool</SelectItem>
                  <SelectItem value="mountain">Mountain</SelectItem>
                  <SelectItem value="courtyard">Courtyard</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Max Occupancy</Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  inputMode="numeric"
                  value={newRoom.maxOccupancy}
                  onChange={(e) => setNewRoom(prev => ({ ...prev, maxOccupancy: parseInt(e.target.value) || 1 }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Extra Bed</Label>
                <Select value={newRoom.extraBed} onValueChange={(v) => setNewRoom(prev => ({ ...prev, extraBed: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">None</SelectItem>
                    <SelectItem value="1">1</SelectItem>
                    <SelectItem value="2">2</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Input
                placeholder="Optional notes..."
                value={newRoom.notes}
                onChange={(e) => setNewRoom(prev => ({ ...prev, notes: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button
              onClick={handleCreateRoom}
              disabled={creating}
              className="bg-teal-600 hover:bg-teal-700 text-white"
            >
              {creating ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Creating...
                </span>
              ) : (
                'Create Room'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Room Success Dialog */}
      <SuccessDialog
        open={!!createSuccess}
        onOpenChange={(o) => !o && setCreateSuccess(null)}
        title={createSuccess?.title ?? ''}
        description={createSuccess?.description}
        details={createSuccess?.details}
      />
    </div>
  )
}
