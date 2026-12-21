'use client'

import React, { useState, useMemo } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import { Building2, Trash2, Plus, BedDouble, Home, Sparkles, Ban, AlertTriangle, CheckCircle2, Users, LayoutGrid } from 'lucide-react'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, FieldError, LoadingState } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ─── Types ─────────────────────────────────────────────────────
interface RoomType {
  id: string
  name: string
  code: string
  baseOccupancy: number
  maxOccupancy: number
}

interface RoomData {
  id: string
  number: string
  floor: number
  wing: string | null
  status: string
  typeId: string
  type: RoomType
}

interface FloorsApiResponse {
  rooms: RoomData[]
  floors: number[]
  summary: {
    totalRooms: number
    occupied: number
    available: number
    outOfOrder: number
    dirty: number
    occupancyRate: number
  }
}

// ─── Status colors for mini grid ──────────────────────────────
const STATUS_COLORS: Record<string, string> = {
  vacant_clean: 'bg-green-500',
  occupied: 'bg-red-500',
  vacant_dirty: 'bg-yellow-500',
  out_of_order: 'bg-gray-400',
  cleaning: 'bg-amber-500',
  inspected: 'bg-purple-500',
  on_change: 'bg-gray-300',
  out_of_inventory: 'bg-gray-200',
}

const STATUS_LABELS: Record<string, string> = {
  vacant_clean: 'Vacant Clean',
  occupied: 'Occupied',
  vacant_dirty: 'Vacant Dirty',
  out_of_order: 'Out of Order',
  cleaning: 'Cleaning',
  inspected: 'Inspected',
  on_change: 'On Change',
  out_of_inventory: 'Out of Inventory',
}

const STATUS_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  vacant_clean: CheckCircle2,
  occupied: Users,
  vacant_dirty: AlertTriangle,
  out_of_order: Ban,
}

// ─── Floor Card ────────────────────────────────────────────────
function FloorCard({
  floor,
  rooms,
  onDelete,
}: {
  floor: number
  rooms: RoomData[]
  onDelete: (floor: number) => void
}) {
  // Status breakdown
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const room of rooms) {
      counts[room.status] = (counts[room.status] || 0) + 1
    }
    return counts
  }, [rooms])

  // Type breakdown
  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const room of rooms) {
      counts[room.type.name] = (counts[room.type.name] || 0) + 1
    }
    return counts
  }, [rooms])

  const isEmpty = rooms.length === 0

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="size-8 rounded-lg bg-teal-50 dark:bg-teal-950/30 flex items-center justify-center">
              <Building2 className="size-4 text-teal-600" />
            </div>
            <div>
              <CardTitle className="text-base">Floor {floor}</CardTitle>
              <CardDescription className="text-xs">
                {rooms.length} room{rooms.length !== 1 ? 's' : ''}
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="text-xs font-semibold">
              {rooms.length}
            </Badge>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="size-7 p-0 text-muted-foreground hover:text-destructive"
                    disabled={!isEmpty}
                    onClick={() => onDelete(floor)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {isEmpty ? 'Delete empty floor' : 'Floor has rooms — cannot delete'}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Status breakdown */}
        <div>
          <p className="text-[11px] font-medium text-muted-foreground mb-1.5 uppercase tracking-wider">By Status</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(statusCounts).map(([status, count]) => {
              const Icon = STATUS_ICONS[status] || Home
              const color = STATUS_COLORS[status] || 'bg-gray-300'
              return (
                <div key={status} className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                  <div className={STATUS_COLORS[status] ? '' : ''}>
                    <div className={cn('size-2 rounded-sm', color)} />
                  </div>
                  <span className="text-[11px] font-medium">{STATUS_LABELS[status] || status}</span>
                  <Badge variant="secondary" className="text-[10px] px-1 py-0 h-3.5 font-bold ml-0.5">
                    {count}
                  </Badge>
                </div>
              )
            })}
          </div>
        </div>

        {/* Type breakdown */}
        <div>
          <p className="text-[11px] font-medium text-muted-foreground mb-1.5 uppercase tracking-wider">By Type</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(typeCounts).map(([typeName, count]) => (
              <div key={typeName} className="flex items-center gap-1 rounded-md bg-muted/50 px-2 py-1">
                <BedDouble className="size-3 text-teal-600" />
                <span className="text-[11px] font-medium">{typeName}</span>
                <Badge variant="secondary" className="text-[10px] px-1 py-0 h-3.5 font-bold ml-0.5">
                  {count}
                </Badge>
              </div>
            ))}
          </div>
        </div>

        <Separator />

        {/* Mini room grid */}
        <div>
          <p className="text-[11px] font-medium text-muted-foreground mb-1.5 uppercase tracking-wider">Room Grid</p>
          <div className="flex flex-wrap gap-1">
            {rooms.map((room) => (
              <TooltipProvider key={room.id}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div
                      className={cn(
                        'size-5 rounded-sm cursor-default transition-opacity hover:opacity-80',
                        STATUS_COLORS[room.status] || 'bg-gray-300'
                      )}
                    >
                      <span className="sr-only">{room.number}</span>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="text-xs">
                    <span className="font-semibold">{room.number}</span> — {room.type.name} — {STATUS_LABELS[room.status] || room.status}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// Helper cn function (inline to avoid extra import)
function cn(...classes: (string | boolean | undefined | null)[]) {
  return classes.filter(Boolean).join(' ')
}

// ─── Main Component ───────────────────────────────────────────
export function FloorsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [addFloorOpen, setAddFloorOpen] = useState(false)
  const [newFloorNumber, setNewFloorNumber] = useState('')
  const [adding, setAdding] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  const queryClient = useQueryClient()

  const { data, isLoading, isError, error, refetch } = useQuery<FloorsApiResponse>({
    queryKey: ['rooms', pid, 'floors'],
    queryFn: () => apiFetch('/api/rooms'),
    staleTime: 30_000,
  })

  // ── Add-floor dialog inline validation ──
  const parsedFloor = parseInt(newFloorNumber)
  const floorError = submitted
    ? (!newFloorNumber.trim()
        ? 'Floor number is required'
        : isNaN(parsedFloor) || parsedFloor < 1
          ? 'Floor number must be 1 or higher'
          : data?.floors.includes(parsedFloor)
            ? `Floor ${parsedFloor} already exists`
            : undefined)
    : undefined

  // Group rooms by floor
  const roomsByFloor = useMemo(() => {
    if (!data) return new Map<number, RoomData[]>()
    const map = new Map<number, RoomData[]>()
    for (const room of data.rooms) {
      if (!map.has(room.floor)) map.set(room.floor, [])
      map.get(room.floor)!.push(room)
    }
    return map
  }, [data])

  // Floor statistics summary
  const floorStats = useMemo(() => {
    if (!data) return { totalFloors: 0, totalRooms: 0, avgRoomsPerFloor: 0 }
    const totalFloors = data.floors.length
    const totalRooms = data.rooms.length
    return {
      totalFloors,
      totalRooms,
      avgRoomsPerFloor: totalFloors > 0 ? Math.round(totalRooms / totalFloors * 10) / 10 : 0,
    }
  }, [data])

  const handleDeleteFloor = async (floor: number) => {
    const floorRooms = roomsByFloor.get(floor)
    if (floorRooms && floorRooms.length > 0) {
      toast.error('Cannot delete floor with rooms')
      return
    }
    // Since floors are derived from rooms, an empty floor disappears automatically
    // We just need to invalidate the cache
    toast.success(`Floor ${floor} removed`)
    queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'floors'] })
    queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
  }

  const handleAddFloor = async () => {
    setSubmitted(true)
    const floorNum = parseInt(newFloorNumber)
    if (isNaN(floorNum) || floorNum < 1) {
      jumpToInvalidFields()
      return
    }
    if (data?.floors.includes(floorNum)) {
      jumpToInvalidFields()
      return
    }
    setAdding(true)
    try {
      // Create a placeholder room on the new floor so the floor appears
      // The user can then add more rooms to it
      const firstType = data?.rooms[0]?.type
      if (!firstType) {
        toast.error('No room types available — add a room type first')
        return
      }

      await apiFetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: `${floorNum}00`,
          typeId: firstType.id,
          floor: floorNum,
          status: 'out_of_inventory',
          notes: 'Auto-created for new floor — update or delete as needed',
        }),
      })

      toast.success(`Floor ${floorNum} created with placeholder room ${floorNum}00`)
      setAddFloorOpen(false)
      setNewFloorNumber('')
      refetch()
      queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create floor')
    } finally {
      setAdding(false)
    }
  }

  if (isLoading) {
    return (
      <div className="p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
        <LoadingState variant="cards" count={6} className="p-0" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <ErrorState
          message={(error as Error)?.message ?? 'Failed to load floor data'}
          onRetry={() => void refetch()}
        />
      </div>
    )
  }

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 sm:p-6 space-y-4">
        {/* Floor Statistics Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="rounded-lg bg-card shadow-sm p-3 flex items-center gap-3">
            <div className="size-9 rounded-lg bg-teal-50 dark:bg-teal-950/30 flex items-center justify-center shrink-0">
              <Building2 className="size-4 text-teal-600" />
            </div>
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Total Floors</p>
              <p className="text-xl font-bold text-teal-600">{floorStats.totalFloors}</p>
            </div>
          </div>
          <div className="rounded-lg bg-card shadow-sm p-3 flex items-center gap-3">
            <div className="size-9 rounded-lg bg-green-50 dark:bg-green-950/30 flex items-center justify-center shrink-0">
              <BedDouble className="size-4 text-green-600" />
            </div>
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Total Rooms</p>
              <p className="text-xl font-bold text-green-600">{floorStats.totalRooms}</p>
            </div>
          </div>
          <div className="rounded-lg bg-card shadow-sm p-3 flex items-center gap-3">
            <div className="size-9 rounded-lg bg-amber-50 dark:bg-amber-950/30 flex items-center justify-center shrink-0">
              <LayoutGrid className="size-4 text-amber-600" />
            </div>
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Avg Rooms / Floor</p>
              <p className="text-xl font-bold text-amber-600">{floorStats.avgRoomsPerFloor}</p>
            </div>
          </div>
        </div>

        {/* Header with Add button */}
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Floor Overview</h3>
          <Button
            size="sm"
            className="gap-1.5 text-xs bg-teal-600 hover:bg-teal-700 text-white"
            onClick={() => setAddFloorOpen(true)}
          >
            <Plus className="size-3.5" />
            Add Floor
          </Button>
        </div>

        <Separator />

        {/* Floor Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.floors.map((floor) => {
            const floorRooms = roomsByFloor.get(floor) || []
            return (
              <FloorCard
                key={floor}
                floor={floor}
                rooms={floorRooms}
                onDelete={handleDeleteFloor}
              />
            )
          })}
        </div>

        {data.floors.length === 0 && (
          <EmptyState
            icon={Building2}
            title="No floors configured yet"
            description="Floors appear here as soon as they have rooms. Add a floor to get started."
            action={
              <Button size="sm" onClick={() => setAddFloorOpen(true)}>
                <Plus className="size-3.5" aria-hidden="true" />
                Add your first floor
              </Button>
            }
          />
        )}
      </div>

      {/* Add Floor Dialog */}
      <Dialog open={addFloorOpen} onOpenChange={setAddFloorOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Add New Floor</DialogTitle>
            <DialogDescription>
              Enter a floor number to create a new floor. A placeholder room will be created to register the floor.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Floor Number *</Label>
              <Input
                type="number"
                min={1}
                inputMode="numeric"
                placeholder="e.g., 5"
                value={newFloorNumber}
                onChange={(e) => setNewFloorNumber(e.target.value)}
                aria-invalid={!!floorError || undefined}
              />
              <FieldError>{floorError}</FieldError>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddFloorOpen(false)} disabled={adding}>
              Cancel
            </Button>
            <Button
              onClick={handleAddFloor}
              disabled={adding || !newFloorNumber || data?.floors.includes(parseInt(newFloorNumber))}
              className="bg-teal-600 hover:bg-teal-700 text-white"
            >
              {adding ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Creating...
                </span>
              ) : (
                'Add Floor'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ScrollArea>
  )
}
