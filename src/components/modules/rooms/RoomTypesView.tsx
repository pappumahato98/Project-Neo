'use client'

import React, { useState, useCallback } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { cn } from '@/lib/utils'
import { formatNPR } from '@/lib/nepal-standards'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog'
import { toast } from 'sonner'
import { usePropertyStore } from '@/lib/store'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import {
  BedDouble,
  Users,
  Maximize,
  Eye,
  Wifi,
  Wind,
  Tv,
  Coffee,
  Wine,
  ShieldCheck,
  Bath,
  Sparkles,
  Droplets,
  UtensilsCrossed,
  Bed,
  Sofa,
  Crown,
  Gem,
  Plus,
  Pencil,
  Trash2,
  Tags,
  Loader2,
} from 'lucide-react'

// ─── Types ─────────────────────────────────────────────────────
interface RoomTypeData {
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
}

interface RoomTypeFormData {
  name: string
  code: string
  baseOccupancy: number
  maxOccupancy: number
  bedConfig: string
  areaSqFt: string
  view: string
  amenities: string
}

const EMPTY_FORM: RoomTypeFormData = {
  name: '',
  code: '',
  baseOccupancy: 1,
  maxOccupancy: 2,
  bedConfig: '1 King Bed',
  areaSqFt: '',
  view: '',
  amenities: '',
}

// ─── Amenity Icons ─────────────────────────────────────────────
const AMENITY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  WiFi: Wifi,
  AC: Wind,
  TV: Tv,
  'Coffee Machine': Coffee,
  Minibar: Wine,
  Safe: ShieldCheck,
  Bathrobe: Bath,
  Slippers: Sparkles,
  Jacuzzi: Droplets,
  'Butler Service': Crown,
  'Private Pool': Droplets,
  'Dining Room': UtensilsCrossed,
}

// Special tier icons for premium room types
const TIER_BADGES: Record<string, { icon: React.ComponentType<{ className?: string }>; color: string }> = {
  'Presidential Suite': { icon: Gem, color: 'text-amber-500 bg-amber-50 border-amber-200 dark:bg-amber-950 dark:border-amber-800' },
  'Executive Suite': { icon: Crown, color: 'text-purple-600 bg-purple-50 border-purple-200 dark:bg-purple-950 dark:border-purple-800' },
  'Superior King': { icon: Sparkles, color: 'text-teal-600 bg-teal-50 border-teal-200 dark:bg-teal-950 dark:border-teal-800' },
}

// ─── Bed config options ────────────────────────────────────────
const BED_CONFIG_OPTIONS = [
  '1 King Bed',
  '1 Queen Bed',
  '2 Queen Beds',
  '2 Single Beds',
  '1 King + 1 Sofa Bed',
  '1 King + Sofa',
  '2 Double Beds',
  '1 Single Bed',
  'Twin',
  'Double',
]

// ─── Rate Tag ──────────────────────────────────────────────────
function RateTag({ name, rate, channel }: { name: string; rate: number; channel: string | null }) {
  return (
    <div className="flex items-center justify-between rounded-md bg-muted/30 px-2 py-1.5">
      <div className="min-w-0">
        <p className="text-[11px] font-medium truncate">{name}</p>
        {channel && (
          <p className="text-[10px] text-muted-foreground capitalize">{channel.replace('_', ' ')}</p>
        )}
      </div>
      <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 shrink-0 ml-2">
        {formatNPR(rate)}
      </p>
    </div>
  )
}

// ─── Bed Config Field ──────────────────────────────────────────
function BedConfigField({ bedConfig }: { bedConfig: string }) {
  const lower = bedConfig.toLowerCase()
  const isSofa = lower.includes('sofa')
  const isTwin = lower.includes('twin') || lower.includes('double')
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted/30 p-2">
      {isSofa ? <Sofa className="size-4 text-muted-foreground" /> : isTwin ? <Bed className="size-4 text-muted-foreground" /> : <BedDouble className="size-4 text-muted-foreground" />}
      <div className="min-w-0">
        <p className="text-[10px] text-muted-foreground font-medium">Bed Config</p>
        <p className="text-xs font-medium truncate">{bedConfig}</p>
      </div>
    </div>
  )
}

// ─── Room Type Card ───────────────────────────────────────────
function RoomTypeCard({
  roomType,
  onEdit,
  onDelete,
}: {
  roomType: RoomTypeData
  onEdit: (rt: RoomTypeData) => void
  onDelete: (rt: RoomTypeData) => void
}) {
  const amenities: string[] = roomType.amenities ? JSON.parse(roomType.amenities) : []
  const tier = TIER_BADGES[roomType.name]
  const barRate = roomType.ratePlans.find(rp => rp.code === 'BAR')

  return (
    <Card className="overflow-hidden hover:shadow-lg transition-shadow duration-200 group">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CardTitle className="text-sm">{roomType.name}</CardTitle>
              {tier && (
                <Badge variant="outline" className={cn('text-[10px] gap-0.5 px-1.5 py-0', tier.color)}>
                  <tier.icon className="size-2.5" />
                  Premium
                </Badge>
              )}
            </div>
            <CardDescription className="mt-1">
              {roomType.description || 'No description available'}
            </CardDescription>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Badge variant="secondary" className="text-xs">
              {roomType.roomCount} room{roomType.roomCount !== 1 ? 's' : ''}
            </Badge>
            {/* Edit & Delete buttons — visible on hover */}
            <Button
              variant="ghost"
              size="icon"
              className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
              onClick={() => onEdit(roomType)}
              title="Edit room type"
            >
              <Pencil className="size-3.5" />
            </Button>
            {roomType.roomCount === 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 opacity-0 group-hover:opacity-100 transition-opacity text-destructive hover:text-destructive"
                onClick={() => onDelete(roomType)}
                title="Delete room type"
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-4">
        {/* Key specs */}
        <div className="grid grid-cols-2 gap-2">
          <BedConfigField bedConfig={roomType.bedConfig} />
          <div className="flex items-center gap-2 rounded-md bg-muted/30 p-2">
            <Users className="size-4 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-[10px] text-muted-foreground font-medium">Occupancy</p>
              <p className="text-xs font-medium">{roomType.baseOccupancy} – {roomType.maxOccupancy}</p>
            </div>
          </div>
          {roomType.areaSqFt && (
            <div className="flex items-center gap-2 rounded-md bg-muted/30 p-2">
              <Maximize className="size-4 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-[10px] text-muted-foreground font-medium">Area</p>
                <p className="text-xs font-medium">{roomType.areaSqFt} sq ft</p>
              </div>
            </div>
          )}
          {roomType.view && (
            <div className="flex items-center gap-2 rounded-md bg-muted/30 p-2">
              <Eye className="size-4 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-[10px] text-muted-foreground font-medium">View</p>
                <p className="text-xs font-medium">{roomType.view}</p>
              </div>
            </div>
          )}
        </div>

        {/* Amenities */}
        {amenities.length > 0 && (
          <div>
            <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider mb-2">
              Amenities
            </p>
            <div className="flex flex-wrap gap-1.5">
              {amenities.map((amenity) => {
                const Icon = AMENITY_ICONS[amenity]
                return (
                  <Badge
                    key={amenity}
                    variant="secondary"
                    className="text-[10px] px-1.5 py-0.5 gap-1"
                  >
                    {Icon && <Icon className="size-3" />}
                    {amenity}
                  </Badge>
                )
              })}
            </div>
          </div>
        )}

        {/* Rate information */}
        {roomType.ratePlans.length > 0 && (
          <div>
            <Separator className="mb-3" />
            <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider mb-2">
              Rate Plans
            </p>
            <div className="space-y-1.5">
              {barRate && (
                <div className="flex items-center justify-between rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 px-2.5 py-2">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    BAR Rate (Best Available)
                  </p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                    {formatNPR(barRate.baseRate)}<span className="text-[10px] font-normal">/night</span>
                  </p>
                </div>
              )}
              {roomType.ratePlans.filter(rp => rp.code !== 'BAR').slice(0, 3).map((rp) => (
                <RateTag key={rp.id} name={rp.name} rate={rp.baseRate} channel={rp.channel} />
              ))}
              {roomType.ratePlans.length > 4 && (
                <p className="text-[10px] text-muted-foreground text-center pt-0.5">
                  + {roomType.ratePlans.length - 4} more rate plans
                </p>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Room Type Form Dialog ────────────────────────────────────
function RoomTypeFormDialog({
  open,
  onOpenChange,
  editingRoomType,
  onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingRoomType: RoomTypeData | null
  onSuccess: () => void
}) {
  const isEdit = !!editingRoomType
  const [form, setForm] = useState<RoomTypeFormData>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<{ name?: string; code?: string; maxOccupancy?: string }>({})

  // Pre-fill form when editing
  React.useEffect(() => {
    setErrors({})
    if (open && editingRoomType) {
      const amenitiesStr = editingRoomType.amenities
        ? (Array.isArray(JSON.parse(editingRoomType.amenities)) ? JSON.parse(editingRoomType.amenities).join(', ') : editingRoomType.amenities)
        : ''
      setForm({
        name: editingRoomType.name,
        code: editingRoomType.code,
        baseOccupancy: editingRoomType.baseOccupancy,
        maxOccupancy: editingRoomType.maxOccupancy,
        bedConfig: editingRoomType.bedConfig,
        areaSqFt: editingRoomType.areaSqFt ? String(editingRoomType.areaSqFt) : '',
        view: editingRoomType.view || '',
        amenities: amenitiesStr,
      })
    } else if (open && !editingRoomType) {
      setForm(EMPTY_FORM)
    }
  }, [open, editingRoomType])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const next: typeof errors = {}
    if (!form.name.trim()) next.name = 'Name is required'
    if (!form.code.trim()) next.code = 'Code is required'
    if (form.baseOccupancy < 1 || form.maxOccupancy < form.baseOccupancy) {
      next.maxOccupancy = 'Max occupancy must be ≥ base occupancy (min 1)'
    }
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }

    setSaving(true)
    try {
      const amenitiesArray = form.amenities
        .split(',')
        .map(a => a.trim())
        .filter(Boolean)
      const payload = {
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        baseOccupancy: form.baseOccupancy,
        maxOccupancy: form.maxOccupancy,
        bedConfig: form.bedConfig,
        areaSqFt: form.areaSqFt ? parseFloat(form.areaSqFt) : null,
        view: form.view.trim() || null,
        amenities: amenitiesArray.length > 0 ? JSON.stringify(amenitiesArray) : null,
      }

      if (isEdit && editingRoomType) {
        await apiFetch(`/api/room-types/${editingRoomType.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        toast.success('Room type updated')
      } else {
        await apiFetch('/api/room-types', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        toast.success('Room type created')
      }
      onOpenChange(false)
      onSuccess()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save room type')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col gap-0 overflow-y-hidden p-0 sm:max-w-lg sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle className="flex items-center gap-2">
            <Tags className="size-5 text-teal-600" />
            {isEdit ? 'Edit Room Type' : 'Add Room Type'}
          </DialogTitle>
          <DialogDescription>
            {isEdit ? 'Update room type details below.' : 'Define a new room type for your property.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-3">
            {/* Name */}
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="rt-name">Name *</Label>
              <Input
                id="rt-name"
                placeholder="e.g. Deluxe King"
                value={form.name}
                onChange={e => {
                  setForm(f => ({ ...f, name: e.target.value }))
                  if (errors.name) setErrors(prev => ({ ...prev, name: undefined }))
                }}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'rt-name-field-error' : undefined}
                required
              />
              {errors.name && <FieldError id="rt-name-field-error">{errors.name}</FieldError>}
            </div>
            {/* Code */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-code">Code *</Label>
              <Input
                id="rt-code"
                placeholder="e.g. DLX-K"
                value={form.code}
                onChange={e => {
                  setForm(f => ({ ...f, code: e.target.value }))
                  if (errors.code) setErrors(prev => ({ ...prev, code: undefined }))
                }}
                aria-invalid={errors.code ? true : undefined}
                aria-describedby={errors.code ? 'rt-code-field-error' : undefined}
                required
                className="uppercase"
              />
              {errors.code && <FieldError id="rt-code-field-error">{errors.code}</FieldError>}
            </div>
            {/* Bed Config */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-bed">Bed Config</Label>
              <select
                id="rt-bed"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                value={form.bedConfig}
                onChange={e => setForm(f => ({ ...f, bedConfig: e.target.value }))}
              >
                {BED_CONFIG_OPTIONS.map(opt => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            {/* Base Occupancy */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-base-occ">Base Occupancy</Label>
              <Input
                id="rt-base-occ"
                type="number"
                min={1}
                inputMode="numeric"
                value={form.baseOccupancy}
                onChange={e => setForm(f => ({ ...f, baseOccupancy: Math.max(1, parseInt(e.target.value) || 1) }))}
              />
            </div>
            {/* Max Occupancy */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-max-occ">Max Occupancy</Label>
              <Input
                id="rt-max-occ"
                type="number"
                min={1}
                inputMode="numeric"
                value={form.maxOccupancy}
                onChange={e => {
                  setForm(f => ({ ...f, maxOccupancy: Math.max(1, parseInt(e.target.value) || 1) }))
                  if (errors.maxOccupancy) setErrors(prev => ({ ...prev, maxOccupancy: undefined }))
                }}
                aria-invalid={errors.maxOccupancy ? true : undefined}
                aria-describedby={errors.maxOccupancy ? 'rt-max-occ-field-error' : undefined}
              />
              {errors.maxOccupancy && <FieldError id="rt-max-occ-field-error">{errors.maxOccupancy}</FieldError>}
            </div>
            {/* Area (sq ft) */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-area">Area (sq ft)</Label>
              <Input
                id="rt-area"
                type="number"
                min={0}
                inputMode="numeric"
                placeholder="e.g. 350"
                value={form.areaSqFt}
                onChange={e => setForm(f => ({ ...f, areaSqFt: e.target.value }))}
              />
            </div>
            {/* View */}
            <div className="space-y-1.5">
              <Label htmlFor="rt-view">View</Label>
              <Input
                id="rt-view"
                placeholder="e.g. Mountain, Pool"
                value={form.view}
                onChange={e => setForm(f => ({ ...f, view: e.target.value }))}
              />
            </div>
          </div>
          {/* Amenities (full width) */}
          <div className="space-y-1.5">
            <Label htmlFor="rt-amenities">Amenities (comma-separated)</Label>
            <Input
              id="rt-amenities"
              placeholder="e.g. WiFi, AC, TV, Minibar, Safe"
              value={form.amenities}
              onChange={e => setForm(f => ({ ...f, amenities: e.target.value }))}
            />
            {form.amenities && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {form.amenities.split(',').map(a => a.trim()).filter(Boolean).map(a => (
                  <Badge key={a} variant="secondary" className="text-[10px] px-1.5 py-0.5">
                    {a}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          </div>
          <DialogFooter className="shrink-0 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-teal-600 hover:bg-teal-700 text-white">
              {saving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {isEdit ? 'Save Changes' : 'Create Room Type'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Delete Confirmation Dialog ───────────────────────────────
function DeleteRoomTypeDialog({
  open,
  onOpenChange,
  roomType,
  onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  roomType: RoomTypeData | null
  onSuccess: () => void
}) {
  const [deleting, setDeleting] = useState(false)

  const handleDelete = async () => {
    if (!roomType) return
    setDeleting(true)
    try {
      await apiFetch(`/api/room-types/${roomType.id}`, {
        method: 'DELETE',
      })
      toast.success(`Room type "${roomType.name}" deleted`)
      onOpenChange(false)
      onSuccess()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete room type')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Room Type?</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently remove <strong>{roomType?.name}</strong> ({roomType?.code}). This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleDelete}
            disabled={deleting}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting && <Loader2 className="size-4 animate-spin mr-1.5" />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// ─── Loading Skeleton ───────────────────────────────────────────
function RoomTypesSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading room types"
      className="flex flex-1 flex-col gap-2 p-4 sm:p-6 overflow-y-auto"
    >
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rounded-xl bg-card p-6 space-y-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <div className="grid grid-cols-2 gap-2">
              <Skeleton className="h-12 rounded-md" />
              <Skeleton className="h-12 rounded-md" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: 4 }).map((_, j) => (
                <Skeleton key={j} className="h-5 w-16 rounded-md" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Main Component ───────────────────────────────────────────
export function RoomTypesView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const { data: roomTypes, isLoading, error, refetch } = useQuery<RoomTypeData[]>({
    queryKey: ['rooms', pid, 'types'],
    queryFn: () => apiFetch('/api/room-types'),
    staleTime: 60_000,
  })

  // Dialog state
  const [formOpen, setFormOpen] = useState(false)
  const [editingRoomType, setEditingRoomType] = useState<RoomTypeData | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RoomTypeData | null>(null)

  const handleEdit = useCallback((rt: RoomTypeData) => {
    setEditingRoomType(rt)
    setFormOpen(true)
  }, [])

  const handleAdd = useCallback(() => {
    setEditingRoomType(null)
    setFormOpen(true)
  }, [])

  const handleDeleteClick = useCallback((rt: RoomTypeData) => {
    setDeleteTarget(rt)
  }, [])

  const handleSuccess = useCallback(() => {
    refetch()
    // Also invalidate the broader rooms query so other views refresh
    queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
  }, [refetch, queryClient, pid])

  if (isLoading) return <RoomTypesSkeleton />

  if (error || !roomTypes) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="text-center space-y-3">
          <p className="text-sm text-destructive">Failed to load room types</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      </div>
    )
  }

  const totalRooms = roomTypes.reduce((sum, rt) => sum + rt.roomCount, 0)

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ScrollArea className="flex-1">
        <div className="p-4 sm:p-6 space-y-2">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-gray-700 dark:text-gray-200">Room Types</h2>
              <p className="text-xs text-muted-foreground">
                {roomTypes.length} room type{roomTypes.length !== 1 ? 's' : ''} · {totalRooms} total rooms
              </p>
            </div>
            <Button
              size="sm"
              onClick={handleAdd}
              className="bg-teal-600 hover:bg-teal-700 text-white gap-1.5"
            >
              <Plus className="size-4" />
              Add Room Type
            </Button>
          </div>

          {/* Room Type Cards */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {roomTypes.map((roomType) => (
              <RoomTypeCard
                key={roomType.id}
                roomType={roomType}
                onEdit={handleEdit}
                onDelete={handleDeleteClick}
              />
            ))}
          </div>

          {/* Empty state */}
          {roomTypes.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Tags className="size-10 text-muted-foreground/40 mb-3" />
              <p className="text-sm font-medium text-muted-foreground">No room types yet</p>
              <p className="text-xs text-muted-foreground mt-1">Create your first room type to get started.</p>
              <Button
                size="sm"
                variant="outline"
                onClick={handleAdd}
                className="mt-4 gap-1.5 border-teal-300 text-teal-700 hover:bg-teal-50"
              >
                <Plus className="size-4" />
                Add Room Type
              </Button>
            </div>
          )}

          {/* Bottom padding */}
          <div className="h-4" />
        </div>
      </ScrollArea>

      {/* Create/Edit Dialog */}
      <RoomTypeFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editingRoomType={editingRoomType}
        onSuccess={handleSuccess}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteRoomTypeDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        roomType={deleteTarget}
        onSuccess={handleSuccess}
      />
    </div>
  )
}
