'use client'

import React, { useState } from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, BedDouble, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { usePropertyStore } from '@/lib/store'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { FieldError } from '@/components/shared/states/form-validation'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ─── Add Room Dialog ─────────────────────────────────────────
interface AddRoomDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AddRoomDialog({ open, onOpenChange }: AddRoomDialogProps) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const queryClient = useQueryClient()
  const [form, setForm] = useState({
    number: '',
    typeId: '',
    status: 'vacant_clean',
    floor: '1',
    wing: '',
    view: '',
    accessibility: false,
    notes: '',
  })
  const [errors, setErrors] = useState<{ number?: string; typeId?: string }>({})

  // Fetch room types for the select dropdown
  const { data: roomsData } = useQuery({
    queryKey: ['rooms', pid, 'board'],
    queryFn: () => apiFetch('/api/rooms'),
    enabled: open,
    staleTime: 60_000,
  })

  const roomTypes = roomsData?.roomTypes ?? []
  const floors = roomsData?.floors ?? [1, 2, 3, 4, 5]
  const wings = roomsData?.wings ?? []

  const createRoomMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      return apiFetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: data.number,
          typeId: data.typeId,
          status: data.status,
          floor: parseInt(data.floor),
          wing: data.wing || undefined,
          notes: data.notes || undefined,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
      toast.success(`Room ${form.number} created successfully`)
      setErrors({})
      setForm({
        number: '',
        typeId: '',
        status: 'vacant_clean',
        floor: '1',
        wing: '',
        view: '',
        accessibility: false,
        notes: '',
      })
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to create room')
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const next: typeof errors = {}
    if (!form.number.trim()) next.number = 'Room number is required'
    if (!form.typeId) next.typeId = 'Room type is required'
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    createRoomMutation.mutate(form)
  }

  const updateForm = (key: string, value: string | boolean) => {
    setForm(prev => ({ ...prev, [key]: value }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col gap-0 overflow-y-hidden p-0 sm:max-w-[500px] sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle className="flex items-center gap-2">
            <BedDouble className="h-5 w-5 text-teal-600" />
            Add New Room
          </DialogTitle>
          <DialogDescription>
            Create a new room in the property. Fill in the details below.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-4">
            {/* Room Number */}
            <div className="space-y-2">
              <Label htmlFor="roomNumber">Room Number *</Label>
              <Input
                id="roomNumber"
                value={form.number}
                onChange={(e) => {
                  updateForm('number', e.target.value)
                  if (errors.number) setErrors(prev => ({ ...prev, number: undefined }))
                }}
                placeholder="e.g., 101, 201A"
                aria-invalid={errors.number ? true : undefined}
                aria-describedby={errors.number ? 'roomNumber-field-error' : undefined}
                required
              />
              {errors.number && <FieldError id="roomNumber-field-error">{errors.number}</FieldError>}
            </div>

            {/* Floor */}
            <div className="space-y-2">
              <Label htmlFor="floor">Floor *</Label>
              <Select value={form.floor} onValueChange={(v) => updateForm('floor', v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select floor" />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(f => (
                    <SelectItem key={f} value={String(f)}>Floor {f}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Room Type */}
            <div className="space-y-2">
              <Label htmlFor="roomType">Room Type *</Label>
              <Select value={form.typeId} onValueChange={(v) => {
                updateForm('typeId', v)
                if (errors.typeId) setErrors(prev => ({ ...prev, typeId: undefined }))
              }}>
                <SelectTrigger
                  id="roomType"
                  aria-invalid={errors.typeId ? true : undefined}
                  aria-describedby={errors.typeId ? 'roomType-field-error' : undefined}
                >
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {roomTypes.map((rt: { id: string; name: string; code: string }) => (
                    <SelectItem key={rt.id} value={rt.id}>
                      {rt.name} ({rt.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.typeId && <FieldError id="roomType-field-error">{errors.typeId}</FieldError>}
            </div>

            {/* Status */}
            <div className="space-y-2">
              <Label htmlFor="status">Initial Status</Label>
              <Select value={form.status} onValueChange={(v) => updateForm('status', v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vacant_clean">Vacant Clean</SelectItem>
                  <SelectItem value="vacant_dirty">Vacant Dirty</SelectItem>
                  <SelectItem value="out_of_order">Out of Order</SelectItem>
                  <SelectItem value="inspected">Inspected</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Wing */}
            <div className="space-y-2">
              <Label htmlFor="wing">Wing</Label>
              <Select value={form.wing} onValueChange={(v) => updateForm('wing', v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select wing" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  {wings.map((w: string) => (
                    <SelectItem key={w} value={w}>{w}</SelectItem>
                  ))}
                  <SelectItem value="East">East</SelectItem>
                  <SelectItem value="West">West</SelectItem>
                  <SelectItem value="North">North</SelectItem>
                  <SelectItem value="South">South</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* View */}
            <div className="space-y-2">
              <Label htmlFor="view">View</Label>
              <Select value={form.view} onValueChange={(v) => updateForm('view', v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select view" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  <SelectItem value="City">City View</SelectItem>
                  <SelectItem value="Garden">Garden View</SelectItem>
                  <SelectItem value="Mountain">Mountain View</SelectItem>
                  <SelectItem value="Pool">Pool View</SelectItem>
                  <SelectItem value="Ocean">Ocean View</SelectItem>
                  <SelectItem value="Lake">Lake View</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Accessibility */}
          <div className="flex items-center justify-between rounded-lg bg-muted/50 p-3">
            <div className="space-y-0.5">
              <Label className="text-sm">Accessible Room</Label>
              <p className="text-xs text-muted-foreground">
                Mark as wheelchair-accessible
              </p>
            </div>
            <Switch
              checked={form.accessibility}
              onCheckedChange={(v) => updateForm('accessibility', v)}
            />
          </div>

          {/* Notes */}
          <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              value={form.notes}
              onChange={(e) => updateForm('notes', e.target.value)}
              placeholder="Optional notes about this room..."
              rows={2}
            />
          </div>
          </div>

          <DialogFooter className="shrink-0 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createRoomMutation.isPending}>
              {createRoomMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Add Room
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Add Room Type Dialog ────────────────────────────────────
interface AddRoomTypeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const COMMON_AMENITIES = [
  'WiFi', 'AC', 'TV', 'Coffee Machine', 'Minibar', 'Safe',
  'Bathrobe', 'Slippers', 'Jacuzzi', 'Butler Service',
  'Private Pool', 'Dining Room', 'Hair Dryer', 'Iron',
]

export function AddRoomTypeDialog({ open, onOpenChange }: AddRoomTypeDialogProps) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({
    name: '',
    code: '',
    description: '',
    baseOccupancy: '1',
    maxOccupancy: '2',
    bedConfig: '1 King Bed',
    areaSqFt: '',
    view: '',
    selectedAmenities: [] as string[],
  })
  const [errors, setErrors] = useState<{ name?: string; code?: string }>({})

  const createRoomTypeMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      return apiFetch('/api/room-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: data.name,
          code: data.code.toUpperCase(),
          description: data.description,
          baseOccupancy: parseInt(data.baseOccupancy),
          maxOccupancy: parseInt(data.maxOccupancy),
          bedConfig: data.bedConfig,
          areaSqFt: data.areaSqFt ? parseFloat(data.areaSqFt) : null,
          view: data.view || null,
          amenities: data.selectedAmenities.length > 0 ? data.selectedAmenities : null,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rooms', pid] })
      queryClient.invalidateQueries({ queryKey: ['room-types', pid] })
      toast.success(`Room type "${form.name}" created successfully`)
      setErrors({})
      setForm({
        name: '',
        code: '',
        description: '',
        baseOccupancy: '1',
        maxOccupancy: '2',
        bedConfig: '1 King Bed',
        areaSqFt: '',
        view: '',
        selectedAmenities: [],
      })
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to create room type')
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const next: typeof errors = {}
    if (!form.name.trim()) next.name = 'Type name is required'
    if (!form.code.trim()) next.code = 'Code is required'
    setErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    createRoomTypeMutation.mutate(form)
  }

  const updateForm = (key: string, value: string) => {
    setForm(prev => ({ ...prev, [key]: value }))
  }

  const toggleAmenity = (amenity: string) => {
    setForm(prev => ({
      ...prev,
      selectedAmenities: prev.selectedAmenities.includes(amenity)
        ? prev.selectedAmenities.filter(a => a !== amenity)
        : [...prev.selectedAmenities, amenity],
    }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col gap-0 overflow-y-hidden p-0 sm:max-w-[550px] sm:p-0">
        <DialogHeader className="shrink-0 p-4 pb-0 pr-12 sm:p-6 sm:pb-0 sm:pr-14">
          <DialogTitle className="flex items-center gap-2">
            <BedDouble className="h-5 w-5 text-teal-600" />
            Add New Room Type
          </DialogTitle>
          <DialogDescription>
            Define a new room type with configuration and amenities.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-4">
            {/* Name */}
            <div className="space-y-2">
              <Label htmlFor="rtName">Type Name *</Label>
              <Input
                id="rtName"
                value={form.name}
                onChange={(e) => {
                  updateForm('name', e.target.value)
                  if (errors.name) setErrors(prev => ({ ...prev, name: undefined }))
                }}
                placeholder="e.g., Deluxe Twin"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'rtName-field-error' : undefined}
                required
              />
              {errors.name && <FieldError id="rtName-field-error">{errors.name}</FieldError>}
            </div>

            {/* Code */}
            <div className="space-y-2">
              <Label htmlFor="rtCode">Code *</Label>
              <Input
                id="rtCode"
                value={form.code}
                onChange={(e) => {
                  updateForm('code', e.target.value.toUpperCase())
                  if (errors.code) setErrors(prev => ({ ...prev, code: undefined }))
                }}
                placeholder="e.g., DLT"
                aria-invalid={errors.code ? true : undefined}
                aria-describedby={errors.code ? 'rtCode-field-error' : undefined}
                required
                maxLength={5}
              />
              {errors.code && <FieldError id="rtCode-field-error">{errors.code}</FieldError>}
            </div>
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="rtDesc">Description</Label>
            <Textarea
              id="rtDesc"
              value={form.description}
              onChange={(e) => updateForm('description', e.target.value)}
              placeholder="Describe this room type..."
              rows={2}
            />
          </div>

          {/* stack occupancy/beds selects on phones */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Base Occupancy */}
            <div className="space-y-2">
              <Label htmlFor="baseOcc">Base Occupancy</Label>
              <Select value={form.baseOccupancy} onValueChange={(v) => updateForm('baseOccupancy', v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4].map(n => (
                    <SelectItem key={n} value={String(n)}>{n} {n === 1 ? 'Guest' : 'Guests'}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Max Occupancy */}
            <div className="space-y-2">
              <Label htmlFor="maxOcc">Max Occupancy</Label>
              <Select value={form.maxOccupancy} onValueChange={(v) => updateForm('maxOccupancy', v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5, 6].map(n => (
                    <SelectItem key={n} value={String(n)}>{n} {n === 1 ? 'Guest' : 'Guests'}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Bed Config */}
            <div className="space-y-2">
              <Label htmlFor="bedConfig">Bed Config</Label>
              <Select value={form.bedConfig} onValueChange={(v) => updateForm('bedConfig', v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1 King Bed">1 King Bed</SelectItem>
                  <SelectItem value="1 Queen Bed">1 Queen Bed</SelectItem>
                  <SelectItem value="2 Twin Beds">2 Twin Beds</SelectItem>
                  <SelectItem value="2 Queen Beds">2 Queen Beds</SelectItem>
                  <SelectItem value="1 King + 1 Sofa">1 King + Sofa</SelectItem>
                  <SelectItem value="2 Double Beds">2 Double Beds</SelectItem>
                  <SelectItem value="1 Single Bed">1 Single Bed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Area */}
            <div className="space-y-2">
              <Label htmlFor="areaSqFt">Area (sq ft)</Label>
              <Input
                id="areaSqFt"
                type="number"
                value={form.areaSqFt}
                onChange={(e) => updateForm('areaSqFt', e.target.value)}
                placeholder="e.g., 350"
                inputMode="numeric"
              />
            </div>

            {/* View */}
            <div className="space-y-2">
              <Label htmlFor="rtView">View</Label>
              <Select value={form.view} onValueChange={(v) => updateForm('view', v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select view" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  <SelectItem value="City">City View</SelectItem>
                  <SelectItem value="Garden">Garden View</SelectItem>
                  <SelectItem value="Mountain">Mountain View</SelectItem>
                  <SelectItem value="Pool">Pool View</SelectItem>
                  <SelectItem value="Ocean">Ocean View</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Amenities */}
          <div className="space-y-2">
            <Label>Amenities</Label>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_AMENITIES.map((amenity) => {
                const isSelected = form.selectedAmenities.includes(amenity)
                return (
                  <button
                    key={amenity}
                    type="button"
                    onClick={() => toggleAmenity(amenity)}
                    className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {amenity}
                  </button>
                )
              })}
            </div>
          </div>
          </div>

          <DialogFooter className="shrink-0 border-t border-border bg-background p-4 pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))] sm:p-6 sm:pb-[calc(0.75rem+max(0px,env(safe-area-inset-bottom)))]">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createRoomTypeMutation.isPending}>
              {createRoomTypeMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Add Room Type
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
