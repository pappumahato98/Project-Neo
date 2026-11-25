'use client'

import React, { useState } from 'react'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import { apiFetch } from '@/lib/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { StatusBadge } from '@/components/shared/status-badge'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  BedDouble,
  Building2,
  Eye,
  MapPin,
  Phone,
  Globe,
  Sparkles,
  Wrench,
  FileText,
  UserPlus,
  ArrowRightLeft,
  Ban,
  CalendarDays,
  Users,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ClipboardList,
  Pencil,
  Check,
  X,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useNavigationStore, usePropertyStore } from '@/lib/store'
import { invalidate } from '@/lib/queryKeys'
import { optimisticOptions } from '@/lib/optimistic'
import { FieldError, LoadingState, SuccessDialog } from '@/components/shared/states'

// ─── Types (same as RoomBoard) ───────────────────────────────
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

interface RoomType {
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

interface RoomData {
  id: string
  number: string
  floor: number
  wing: string | null
  view: string | null
  status: string
  typeId: string
  type: RoomType
  guest: RoomGuest | null
  reservation: RoomReservation | null
}

// ─── Workflow Task type ─────────────────────────────────────
interface WorkflowTask {
  id: string
  title: string
  description: string | null
  priority: string
  category: string
  status: string
  assignedByName: string | null
  requestedDate: string
  dueDate: string | null
  completedAt: string | null
}

const WF_STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  open: { label: 'Open', color: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' },
  in_progress: { label: 'In Progress', color: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' },
  completed: { label: 'Completed', color: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' },
}

// ─── Status Config ─────────────────────────────────────────────
const STATUS_CONFIG: Record<string, { label: string; dot: string }> = {
  vacant_clean: { label: 'Vacant Clean', dot: 'bg-green-500' },
  occupied: { label: 'Occupied', dot: 'bg-blue-500' },
  vacant_dirty: { label: 'Vacant Dirty', dot: 'bg-yellow-500' },
  cleaning: { label: 'Cleaning', dot: 'bg-amber-500' },
  inspected: { label: 'Inspected', dot: 'bg-purple-500' },
  out_of_order: { label: 'Out of Order', dot: 'bg-red-500' },
  on_change: { label: 'On Change', dot: 'bg-gray-400' },
}

// Next logical status transitions
const STATUS_TRANSITIONS: Record<string, Array<{ to: string; label: string; icon: React.ComponentType<{ className?: string }> }>> = {
  vacant_clean: [
    { to: 'occupied', label: 'Mark Occupied', icon: Users },
    { to: 'out_of_order', label: 'Out of Order', icon: Ban },
  ],
  occupied: [
    { to: 'on_change', label: 'Guest Departing', icon: ArrowRightLeft },
    { to: 'out_of_order', label: 'Out of Order', icon: Ban },
  ],
  vacant_dirty: [
    { to: 'cleaning', label: 'Send for Cleaning', icon: CheckCircle2 },
    { to: 'out_of_order', label: 'Out of Order', icon: Ban },
  ],
  cleaning: [
    { to: 'inspected', label: 'Ready for Inspection', icon: Eye },
    { to: 'vacant_clean', label: 'Mark Clean', icon: CheckCircle2 },
  ],
  inspected: [
    { to: 'vacant_clean', label: 'Mark Available', icon: CheckCircle2 },
    { to: 'occupied', label: 'Mark Occupied', icon: Users },
  ],
  out_of_order: [
    { to: 'vacant_dirty', label: 'Return to Service', icon: CheckCircle2 },
  ],
  on_change: [
    { to: 'vacant_dirty', label: 'Mark Dirty', icon: AlertTriangle },
    { to: 'cleaning', label: 'Send for Cleaning', icon: CheckCircle2 },
  ],
}

// ─── Helpers ──────────────────────────────────────────────────
function formatDate(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatTime(dateStr: string): string {
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

function nightsBetween(start: string, end: string): number {
  const s = new Date(start)
  const e = new Date(end)
  return Math.ceil((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24))
}

// ─── Props ─────────────────────────────────────────────────────
interface RoomDetailDrawerProps {
  room: RoomData
  open: boolean
  onOpenChange: (open: boolean) => void
}

// ─── Component ────────────────────────────────────────────────
export function RoomDetailDrawer({ room, open, onOpenChange }: RoomDetailDrawerProps) {
  const [oooOpen, setOooOpen] = useState(false)
  const [oooReason, setOooReason] = useState('')
  const [oooSubmitted, setOooSubmitted] = useState(false)
  const [woOpen, setWoOpen] = useState(false)
  const [woForm, setWoForm] = useState({
    title: '',
    description: '',
    category: 'general' as string,
    priority: 'normal' as string,
  })
  const [woSuccess, setWoSuccess] = useState<{
    title: string
    description?: string
    details?: { label: string; value: React.ReactNode }[]
  } | null>(null)

  // ── Edit mode state ──
  const [editMode, setEditMode] = useState(false)
  const [editSubmitted, setEditSubmitted] = useState(false)
  const [editForm, setEditForm] = useState({
    number: '',
    typeId: '',
    floor: 1,
    wing: '',
    view: '',
    notes: '',
  })
  const [saving, setSaving] = useState(false)

  // ── Inline validation ──
  const oooReasonError =
    oooSubmitted && !oooReason.trim() ? 'A reason is required to mark a room out of order' : undefined
  const editNumberError = editSubmitted && !editForm.number.trim() ? 'Room number is required' : undefined
  const editTypeError = editSubmitted && !editForm.typeId ? 'Room type is required' : undefined
  const editFloorError =
    editSubmitted && (!editForm.floor || editForm.floor < 1) ? 'Floor must be a positive number' : undefined

  const { navigateTo } = useNavigationStore()
  const queryClient = useQueryClient()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  // Fetch room types for edit form
  const { data: roomTypesData } = useQuery({
    queryKey: ['room-types', pid],
    queryFn: () => apiFetch<{ roomTypes: Array<{ id: string; name: string; code: string }> }>('/api/rooms'),
    enabled: editMode,
    select: (data) => data,
  })

  const createWorkOrder = useMutation({
    mutationFn: (data: typeof woForm) =>
      apiFetch('/api/work-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, roomId: room.id }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['work-orders', pid] })
      setWoSuccess({
        title: 'Work order created',
        description: `A maintenance request for Room ${room.number} has been logged.`,
        details: [
          { label: 'Room', value: room.number },
          { label: 'Title', value: woForm.title },
          { label: 'Category', value: woForm.category.charAt(0).toUpperCase() + woForm.category.slice(1) },
          { label: 'Priority', value: woForm.priority.charAt(0).toUpperCase() + woForm.priority.slice(1) },
        ],
      })
      setWoOpen(false)
      setWoForm({ title: '', description: '', category: 'general', priority: 'normal' })
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to create work order')
    },
  })

  const statusConfig = STATUS_CONFIG[room.status] || STATUS_CONFIG.vacant_clean
  const transitions = STATUS_TRANSITIONS[room.status] || []
  const amenities: string[] = room.type.amenities ? JSON.parse(room.type.amenities) : []

  // Fetch housekeeping workflow tasks for this room
  const { data: workflowData, isLoading: workflowLoading } = useQuery({
    queryKey: ['room-workflow', pid, room.id],
    queryFn: () => apiFetch<{ items: WorkflowTask[]; summary: Record<string, number> }>(`/api/housekeeping/workflow?roomId=${room.id}`),
    enabled: open,
  })
  const workflowTasks = workflowData?.items ?? []

  const updateRoomMutation = useMutation({
    mutationFn: ({ id, status, notes, previousStatus }: { id: string; status: string; notes?: string; previousStatus?: string }) =>
      apiFetch(`/api/rooms/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, notes, previousStatus }),
      }),
    // Optimistic: instantly update room status in room board
    ...optimisticOptions<{ rooms: typeof room[] }, { id: string; status: string }>({
      queryClient,
      queryKeys: [['rooms', 'board'], ['rooms']],
      updateFn: (oldData, variables) => {
        if (!oldData?.rooms) return oldData
        return {
          ...oldData,
          rooms: oldData.rooms.map((r) =>
            r.id === variables.id ? { ...r, status: variables.status } : r
          ),
        }
      },
    }),
    onSuccess: () => {
      invalidate.afterRoomStatusChange(queryClient, pid)
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to update room status')
    },
  })

  const handleStatusChange = (newStatus: string, label: string) => {
    updateRoomMutation.mutate(
      { id: room.id, status: newStatus },
      {
        onSuccess: () => {
          toast.success(`Room ${room.number} status changed to ${label}`)
          onOpenChange(false)
        },
      }
    )
  }

  const handleOOO = () => {
    setOooSubmitted(true)
    if (!oooReason.trim()) return
    updateRoomMutation.mutate(
      { id: room.id, status: 'out_of_order', notes: oooReason },
      {
        onSuccess: () => {
          toast.success(`Room ${room.number} marked as Out of Order: ${oooReason}`)
          setOooOpen(false)
          setOooReason('')
          setOooSubmitted(false)
          onOpenChange(false)
        },
      }
    )
  }

  const handleQuickAction = (action: string) => {
    switch (action) {
      case 'assign':
        onOpenChange(false)
        navigateTo('front-desk', 'reservations')
        break
      case 'work-order':
        setWoOpen(true)
        break
      case 'folio':
        onOpenChange(false)
        navigateTo('front-desk', 'folio')
        break
    }
  }

  // ── Edit handlers ──
  const handleEdit = () => {
    setEditForm({
      number: room.number,
      typeId: room.typeId,
      floor: room.floor,
      wing: room.wing || '',
      view: room.view || '',
      notes: '',
    })
    setEditMode(true)
  }

  const handleCancelEdit = () => {
    setEditMode(false)
    setEditSubmitted(false)
    setEditForm({ number: '', typeId: '', floor: 1, wing: '', view: '', notes: '' })
  }

  const handleSaveEdit = async () => {
    setEditSubmitted(true)
    if (!editForm.number.trim()) return
    if (!editForm.typeId) return
    if (!editForm.floor || editForm.floor < 1) return
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        number: editForm.number,
        typeId: editForm.typeId,
        floor: editForm.floor,
      }
      if (editForm.wing) payload.wing = editForm.wing
      if (editForm.view) payload.view = editForm.view
      if (editForm.notes) payload.notes = editForm.notes

      await apiFetch(`/api/rooms/${room.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      toast.success(`Room ${editForm.number} updated successfully`)
      setEditMode(false)
      // Refetch parent data
      invalidate.afterRoomStatusChange(queryClient, pid)
      queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update room')
    } finally {
      setSaving(false)
    }
  }

  // ── Delete handler ──
  const handleDeleteRoom = async () => {
    try {
      await apiFetch(`/api/rooms/${room.id}`, {
        method: 'DELETE',
      })
      toast.success(`Room ${room.number} deleted successfully`)
      onOpenChange(false)
      invalidate.afterRoomStatusChange(queryClient, pid)
      queryClient.invalidateQueries({ queryKey: ['rooms', pid, 'board'] })
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete room')
    }
  }

  // Get room types list from the fetched data
  const roomTypes = (roomTypesData as Record<string, unknown> | undefined)?.roomTypes as Array<{ id: string; name: string; code: string }> | undefined

  return (
    <>
      <Sheet open={open} onOpenChange={(v) => { if (!v) { setEditMode(false) } onOpenChange(v) }}>
        <SheetContent side="right" className="sm:max-w-md w-full p-0 overflow-hidden">
          <SheetHeader className="p-4 pb-0 shrink-0">
            {/* Room number header with status */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <SheetTitle className="text-2xl">Room {room.number}</SheetTitle>
                  <div className={cn('size-2.5 rounded-full mt-1.5', statusConfig.dot)} />
                </div>
                <SheetDescription className="mt-1">
                  {room.type.name} · Floor {room.floor}
                  {room.wing && ` · ${room.wing} Wing`}
                </SheetDescription>
              </div>
              {/* pr-8 keeps the edit button + status badge clear of the
                  sheet's absolute close (×) button which sits top-right —
                  they overlapped on phones. */}
              <div className="flex items-center gap-1.5 pr-8">
                {!editMode && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-foreground"
                    onClick={handleEdit}
                  >
                    <Pencil className="size-4" />
                  </Button>
                )}
                <StatusBadge status={room.status} />
              </div>
            </div>
          </SheetHeader>

          {/* flex-1 (not h-[calc(100vh-120px)]): the sheet is already
              inset-y-0 full-height, so flex-1 always fills exactly the
              remaining space — the 100vh math overflowed by the browser
              URL bar on phones and cut off the drawer’s bottom. */}
          <ScrollArea className="min-h-0 flex-1">
            <div className="p-4 pt-2 space-y-3">

              {/* ── Edit Mode ─────────────────────────── */}
              {editMode ? (
                <section>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                    Edit Room Details
                  </h3>
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <Label htmlFor="edit-number" className="text-xs">Room Number</Label>
                      <Input
                        id="edit-number"
                        className="h-9 text-xs"
                        value={editForm.number}
                        onChange={(e) => setEditForm(f => ({ ...f, number: e.target.value }))}
                        placeholder="e.g., 101"
                        aria-invalid={!!editNumberError || undefined}
                      />
                      <FieldError>{editNumberError}</FieldError>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-type" className="text-xs">Room Type</Label>
                      <Select value={editForm.typeId} onValueChange={(v) => setEditForm(f => ({ ...f, typeId: v }))}>
                        <SelectTrigger id="edit-type" className="h-9 text-xs" aria-invalid={!!editTypeError || undefined}>
                          <SelectValue placeholder="Select room type" />
                        </SelectTrigger>
                        <SelectContent>
                          {roomTypes?.map((rt) => (
                            <SelectItem key={rt.id} value={rt.id}>
                              {rt.name} ({rt.code})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError>{editTypeError}</FieldError>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor="edit-floor" className="text-xs">Floor</Label>
                        <Input
                          id="edit-floor"
                          type="number"
                          min={1}
                          className="h-9 text-xs"
                          value={editForm.floor}
                          onChange={(e) => setEditForm(f => ({ ...f, floor: parseInt(e.target.value) || 1 }))}
                          aria-invalid={!!editFloorError || undefined}
                        />
                        <FieldError>{editFloorError}</FieldError>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-wing" className="text-xs">Wing</Label>
                        <Input
                          id="edit-wing"
                          className="h-9 text-xs"
                          value={editForm.wing}
                          onChange={(e) => setEditForm(f => ({ ...f, wing: e.target.value }))}
                          placeholder="e.g., East"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-view" className="text-xs">View</Label>
                      <Input
                        id="edit-view"
                        className="h-9 text-xs"
                        value={editForm.view}
                        onChange={(e) => setEditForm(f => ({ ...f, view: e.target.value }))}
                        placeholder="e.g., Mountain, Garden"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-notes" className="text-xs">Notes</Label>
                      <Textarea
                        id="edit-notes"
                        className="text-xs"
                        value={editForm.notes}
                        onChange={(e) => setEditForm(f => ({ ...f, notes: e.target.value }))}
                        placeholder="Optional notes about this room…"
                        rows={3}
                      />
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        className="gap-1.5 bg-teal-600 hover:bg-teal-700 text-white h-8 text-xs"
                        onClick={handleSaveEdit}
                        disabled={saving || !editForm.number.trim() || !editForm.typeId}
                      >
                        {saving ? (
                          <span className="flex items-center gap-1.5">
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                            Saving…
                          </span>
                        ) : (
                          <>
                            <Check className="size-3.5" />
                            Save
                          </>
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1.5 h-8 text-xs"
                        onClick={handleCancelEdit}
                        disabled={saving}
                      >
                        <X className="size-3.5" />
                        Cancel
                      </Button>
                    </div>
                  </div>
                </section>
              ) : (
                <>
                  {/* ── Room Info ─────────────────────────────── */}
                  <section>
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                      Room Information
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { icon: BedDouble, label: 'Type', value: `${room.type.name} (${room.type.code})` },
                        { icon: Building2, label: 'Floor / Wing', value: `F${room.floor}${room.wing ? ` · ${room.wing}` : ''}` },
                        { icon: Users, label: 'Occupancy', value: `${room.type.baseOccupancy} – ${room.type.maxOccupancy} guests` },
                        { icon: BedDouble, label: 'Bed Config', value: room.type.bedConfig },
                        ...(room.type.areaSqFt ? [{ icon: MapPin, label: 'Area', value: `${room.type.areaSqFt} sq ft` }] : []),
                        ...(room.view ? [{ icon: Eye, label: 'View', value: room.view }] : []),
                      ].map((item) => {
                        const Icon = item.icon
                        return (
                          <div key={item.label} className="rounded-md border bg-muted/30 p-2">
                            <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground font-medium">
                              <Icon className="size-3" />
                              {item.label}
                            </div>
                            <p className="text-xs font-medium mt-0.5">{item.value}</p>
                          </div>
                        )
                      })}
                    </div>

                    {/* Amenities */}
                    {amenities.length > 0 && (
                      <div className="mt-3">
                        <p className="text-[10px] text-muted-foreground font-medium mb-1.5">Amenities</p>
                        <div className="flex flex-wrap gap-1">
                          {amenities.map((amenity) => (
                            <Badge key={amenity} variant="secondary" className="text-[10px] px-1.5 py-0">
                              {amenity}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  <Separator />

                  {/* ── Guest Info (if occupied) ─────────────── */}
                  {room.status === 'occupied' && room.guest && room.reservation && (
                    <section>
                      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                        Current Guest
                      </h3>
                      <div className="rounded-lg border bg-card p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary font-bold text-xs">
                              {room.guest.firstName.charAt(0)}{room.guest.lastName.charAt(0)}
                            </div>
                            <div>
                              <p className="text-sm font-semibold">
                                {room.guest.firstName} {room.guest.lastName}
                              </p>
                              {room.guest.vipLevel !== 'none' && (
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5 font-semibold bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800">
                                  <Sparkles className="size-2.5" />
                                  {room.guest.vipLevel.charAt(0).toUpperCase() + room.guest.vipLevel.slice(1)}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 text-xs">
                          {room.guest.nationality && (
                            <div className="flex items-center gap-2 text-muted-foreground">
                              <Globe className="size-3" />
                              <span>{room.guest.nationality}</span>
                            </div>
                          )}
                          {room.guest.phone && (
                            <div className="flex items-center gap-2 text-muted-foreground">
                              <Phone className="size-3" />
                              <span>{room.guest.phone}</span>
                            </div>
                          )}
                        </div>
                        <Separator className="my-1" />
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Confirmation</p>
                            <p className="font-medium">{room.reservation.confirmationNo}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Rate</p>
                            <p className="font-medium">{formatNPR(room.reservation.roomRate)}/night</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Check-in</p>
                            <p className="font-medium">{formatDate(room.reservation.checkIn)}</p>
                            <p className="text-[10px] text-muted-foreground">{formatTime(room.reservation.checkIn)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Check-out</p>
                            <p className="font-medium">{formatDate(room.reservation.checkOut)}</p>
                            <p className="text-[10px] text-muted-foreground">{formatTime(room.reservation.checkOut)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Guests</p>
                            <p className="font-medium">{room.reservation.adults} adults{room.reservation.children > 0 ? `, ${room.reservation.children} children` : ''}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground font-medium">Nights</p>
                            <p className="font-medium">{nightsBetween(room.reservation.checkIn, room.reservation.checkOut)}</p>
                          </div>
                          {room.reservation.source && (
                            <div className="col-span-2">
                              <p className="text-[10px] text-muted-foreground font-medium">Source</p>
                              <p className="font-medium capitalize">{room.reservation.source.replace('_', ' ')}</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </section>
                  )}

                  {room.status === 'occupied' && <Separator />}

                  {/* ── Status Timeline ───────────────────────── */}
                  <section>
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                      Status Timeline
                    </h3>
                    <div className="relative space-y-3 pl-4 border-l-2 border-muted">
                      {/* Current status */}
                      <div className="relative">
                        <div className={cn(
                          'absolute -left-[21px] top-0.5 size-3 rounded-full border-2 border-background',
                          statusConfig.dot
                        )} />
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-semibold">{statusConfig.label}</p>
                          <span className="text-[10px] text-muted-foreground">Current</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          {new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                        </p>
                      </div>
                      {/* Previous status (mock) */}
                      <div className="relative">
                        <div className="absolute -left-[21px] top-0.5 size-3 rounded-full border-2 border-background bg-muted" />
                        <p className="text-xs text-muted-foreground">
                          {room.status === 'occupied' ? 'Checked In' :
                           room.status === 'cleaning' ? 'Vacant Dirty' :
                           room.status === 'inspected' ? 'Cleaning Complete' :
                           room.status === 'vacant_dirty' ? 'Guest Checked Out' :
                           room.status === 'on_change' ? 'Guest Departed' :
                           room.status === 'out_of_order' ? 'Reported Issue' :
                           'Inspected'}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {new Date(Date.now() - 2 * 60 * 60 * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                        </p>
                      </div>
                      <div className="relative">
                        <div className="absolute -left-[21px] top-0.5 size-3 rounded-full border-2 border-background bg-muted" />
                        <p className="text-xs text-muted-foreground">
                          {room.status === 'occupied' ? 'Vacant Clean' : 'Inspected'}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Yesterday, 10:00 AM
                        </p>
                      </div>
                    </div>
                  </section>

                  <Separator />

                  {/* ── Quick Actions ────────────────────────── */}
                  <section>
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                      Quick Actions
                    </h3>

                    {/* Change Status */}
                    {transitions.length > 0 && (
                      <div className="space-y-2 mb-3">
                        <Label className="text-xs font-medium">Change Status</Label>
                        <Select onValueChange={(value) => {
                          const target = transitions.find(t => t.to === value)
                          if (target) handleStatusChange(target.to, target.label)
                        }}>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Select new status..." />
                          </SelectTrigger>
                          <SelectContent>
                            {transitions.map((t) => {
                              const Icon = t.icon
                              return (
                                <SelectItem key={t.to} value={t.to}>
                                  <div className="flex items-center gap-2">
                                    <Icon className="size-3.5" />
                                    {t.label}
                                  </div>
                                </SelectItem>
                              )
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => handleQuickAction('assign')}
                      >
                        <UserPlus className="size-3.5" />
                        Assign Reservation
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => handleQuickAction('work-order')}
                      >
                        <Wrench className="size-3.5" />
                        Work Order
                      </Button>
                      {room.status === 'occupied' && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 text-xs gap-1.5 col-span-2"
                          onClick={() => handleQuickAction('folio')}
                        >
                          <FileText className="size-3.5" />
                          View Guest Folio
                        </Button>
                      )}
                      {/* Work Order Dialog */}
                      <Dialog open={woOpen} onOpenChange={(open) => {
                        setWoOpen(open)
                        if (!open) setWoForm({ title: '', description: '', category: 'general', priority: 'normal' })
                      }}>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Create Work Order — Room {room.number}</DialogTitle>
                            <DialogDescription>
                              Submit a maintenance or repair request for this room.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-3 py-2">
                            <div className="space-y-2">
                              <Label htmlFor="wo-title">Title</Label>
                              <Input
                                id="wo-title"
                                className="h-9 text-xs"
                                placeholder="e.g., Fix leaking faucet"
                                value={woForm.title}
                                onChange={(e) => setWoForm(f => ({ ...f, title: e.target.value }))}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="wo-desc">Description</Label>
                              <Textarea
                                id="wo-desc"
                                placeholder="Describe the issue in detail…"
                                value={woForm.description}
                                onChange={(e) => setWoForm(f => ({ ...f, description: e.target.value }))}
                                rows={3}
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-2">
                                <Label>Category</Label>
                                <Select value={woForm.category} onValueChange={(v) => setWoForm(f => ({ ...f, category: v }))}>
                                  <SelectTrigger className="h-9 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="electrical">Electrical</SelectItem>
                                    <SelectItem value="plumbing">Plumbing</SelectItem>
                                    <SelectItem value="hvac">HVAC</SelectItem>
                                    <SelectItem value="furniture">Furniture</SelectItem>
                                    <SelectItem value="painting">Painting</SelectItem>
                                    <SelectItem value="general">General</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-2">
                                <Label>Priority</Label>
                                <Select value={woForm.priority} onValueChange={(v) => setWoForm(f => ({ ...f, priority: v }))}>
                                  <SelectTrigger className="h-9 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="low">Low</SelectItem>
                                    <SelectItem value="normal">Normal</SelectItem>
                                    <SelectItem value="high">High</SelectItem>
                                    <SelectItem value="emergency">Emergency</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                          </div>
                          <DialogFooter>
                            <Button variant="outline" onClick={() => setWoOpen(false)}>Cancel</Button>
                            <Button
                              disabled={!woForm.title.trim() || createWorkOrder.isPending}
                              onClick={() => createWorkOrder.mutate(woForm)}
                            >
                              {createWorkOrder.isPending ? 'Creating…' : 'Create Work Order'}
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>

                      <Dialog open={oooOpen} onOpenChange={setOooOpen}>
                        <DialogTrigger asChild>
                          <Button
                            variant="destructive"
                            size="sm"
                            className="h-9 text-xs gap-1.5 col-span-2"
                          >
                            <Ban className="size-3.5" />
                            Mark Out of Order
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Mark Room {room.number} Out of Order</DialogTitle>
                            <DialogDescription>
                              Please provide a reason for taking this room out of service.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-3 py-2">
                            <div className="space-y-2">
                              <Label htmlFor="ooo-reason">Reason</Label>
                              <Textarea
                                id="ooo-reason"
                                placeholder="Describe the issue (e.g., plumbing leak, AC broken, maintenance required)"
                                value={oooReason}
                                onChange={(e) => setOooReason(e.target.value)}
                                rows={3}
                                aria-invalid={!!oooReasonError || undefined}
                              />
                              <FieldError>{oooReasonError}</FieldError>
                            </div>
                          </div>
                          <DialogFooter>
                            <Button variant="outline" onClick={() => setOooOpen(false)}>Cancel</Button>
                            <Button variant="destructive" onClick={handleOOO} disabled={!oooReason.trim()}>
                              Confirm Out of Order
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </section>

                  {/* ── Housekeeping Workflow Tasks ────────── */}
                  {(workflowLoading || workflowTasks.length > 0) && (
                    <>
                      <Separator />
                      <section>
                        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                          <div className="flex items-center gap-1.5">
                            <ClipboardList className="size-3" />
                            Housekeeping Tasks
                          </div>
                        </h3>
                        {workflowLoading ? (
                          <LoadingState
                            variant="inline"
                            label="Loading housekeeping tasks…"
                            className="py-2"
                          />
                        ) : (
                          <div className="space-y-1.5">
                            {workflowTasks.map((task) => {
                              const wfStatus = WF_STATUS_CONFIG[task.status] || WF_STATUS_CONFIG.open
                              return (
                                <div key={task.id} className="flex items-start gap-2 rounded-md border bg-muted/30 p-2">
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs font-medium truncate">{task.title}</p>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                      <Badge variant="secondary" className={cn('text-[10px] px-1.5 py-0 h-4', wfStatus.color)}>
                                        {wfStatus.label}
                                      </Badge>
                                      {task.assignedByName && (
                                        <span className="text-[10px] text-muted-foreground truncate">
                                          {task.assignedByName}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {task.priority === 'high' && (
                                    <AlertTriangle className="size-3.5 text-amber-500 shrink-0 mt-0.5" />
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </section>
                    </>
                  )}
                </>
              )}

              {/* ── Delete Room (only if not occupied) ── */}
              {!editMode && room.status !== 'occupied' && (
                <>
                  <Separator />
                  <section>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 text-xs gap-1.5 w-full text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:border-red-800 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="size-3.5" />
                          Delete Room
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Delete Room {room.number}?</AlertDialogTitle>
                          <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the room
                            and remove it from the property. Any associated reservations or
                            housekeeping tasks may be affected.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={handleDeleteRoom}
                            className="bg-red-600 hover:bg-red-700 text-white"
                          >
                            Delete Room
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </section>
                </>
              )}

              {/* Bottom spacing */}
              <div className="h-4" />
            </div>
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* Work Order Success Dialog */}
      <SuccessDialog
        open={!!woSuccess}
        onOpenChange={(o) => !o && setWoSuccess(null)}
        title={woSuccess?.title ?? ''}
        description={woSuccess?.description}
        details={woSuccess?.details}
      />
    </>
  )
}
