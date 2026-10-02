'use client'

import React, { useState, useMemo } from 'react'
import { apiFetch } from '@/lib/api'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { Plus, Layers, Loader2, CheckCircle2, XCircle } from 'lucide-react'

interface BulkAddRoomsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  roomTypes: { id: string; name: string; code: string }[]
  existingFloors: number[]
  onSuccess: () => void
}

interface CreationResult {
  number: string
  success: boolean
  error?: string
}

export function BulkAddRoomsDialog({
  open,
  onOpenChange,
  roomTypes,
  existingFloors,
  onSuccess,
}: BulkAddRoomsDialogProps) {
  const [startNumber, setStartNumber] = useState('')
  const [count, setCount] = useState(5)
  const [typeId, setTypeId] = useState('')
  const [floor, setFloor] = useState('')
  const [isNewFloor, setIsNewFloor] = useState(false)
  const [newFloorValue, setNewFloorValue] = useState('')
  const [wing, setWing] = useState('')
  const [status, setStatus] = useState('vacant_clean')

  // Progress state
  const [creating, setCreating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<CreationResult[]>([])
  const [completed, setCompleted] = useState(false)

  // Generate preview of room numbers
  const previewRooms = useMemo(() => {
    const start = parseInt(startNumber)
    if (isNaN(start) || start <= 0 || count <= 0) return []
    return Array.from({ length: count }, (_, i) => String(start + i))
  }, [startNumber, count])

  // Resolve the effective floor value
  const effectiveFloor = isNewFloor ? parseInt(newFloorValue) || 0 : parseInt(floor) || 0

  // All available floors (existing + new)
  const allFloorOptions = useMemo(() => {
    const sorted = [...existingFloors].sort((a, b) => a - b)
    return sorted
  }, [existingFloors])

  const handleReset = () => {
    setStartNumber('')
    setCount(5)
    setTypeId('')
    setFloor('')
    setIsNewFloor(false)
    setNewFloorValue('')
    setWing('')
    setStatus('vacant_clean')
    setProgress(0)
    setResults([])
    setCompleted(false)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) handleReset()
    onOpenChange(nextOpen)
  }

  const handleBulkCreate = async () => {
    if (previewRooms.length === 0 || !typeId || effectiveFloor <= 0) return

    setCreating(true)
    setProgress(0)
    setResults([])
    setCompleted(false)

    const creationResults: CreationResult[] = []

    for (let i = 0; i < previewRooms.length; i++) {
      const roomNumber = previewRooms[i]
      try {
        await apiFetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            number: roomNumber,
            typeId,
            floor: effectiveFloor,
            wing: wing || undefined,
            status,
          }),
        })
        creationResults.push({ number: roomNumber, success: true })
      } catch (err) {
        creationResults.push({
          number: roomNumber,
          success: false,
          error: err instanceof Error ? err.message : 'Failed',
        })
      }
      setProgress(i + 1)
      setResults([...creationResults])
    }

    setCompleted(true)
    setCreating(false)

    const successCount = creationResults.filter(r => r.success).length
    const failCount = creationResults.filter(r => !r.success).length

    if (failCount === 0) {
      toast.success(`Successfully created ${successCount} room(s)`)
    } else if (successCount === 0) {
      toast.error(`Failed to create all ${failCount} room(s)`)
    } else {
      toast.warning(`Created ${successCount} room(s), ${failCount} failed`)
    }

    if (successCount > 0) {
      onSuccess()
    }
  }

  const successCount = results.filter(r => r.success).length
  const failCount = results.filter(r => !r.success).length
  const isValid = previewRooms.length > 0 && typeId && effectiveFloor > 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="size-5 text-teal-600" />
            Bulk Add Rooms
          </DialogTitle>
          <DialogDescription>
            Create multiple rooms at once with auto-generated room numbers
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Starting room number + count */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Starting Room Number *</Label>
              <Input
                placeholder="e.g., 101"
                value={startNumber}
                onChange={(e) => setStartNumber(e.target.value)}
                disabled={creating}
              />
            </div>
            <div className="space-y-2">
              <Label>Number of Rooms *</Label>
              <Input
                type="number"
                min={1}
                max={50}
                value={count}
                onChange={(e) => setCount(Math.min(50, Math.max(1, parseInt(e.target.value) || 1)))}
                disabled={creating}
              />
            </div>
          </div>

          {/* Room Type */}
          <div className="space-y-2">
            <Label>Room Type *</Label>
            <Select value={typeId} onValueChange={setTypeId} disabled={creating}>
              <SelectTrigger>
                <SelectValue placeholder="Select room type" />
              </SelectTrigger>
              <SelectContent>
                {roomTypes.map((rt) => (
                  <SelectItem key={rt.id} value={rt.id}>
                    {rt.name} ({rt.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Floor selection */}
          <div className="space-y-2">
            <Label>Floor *</Label>
            {!isNewFloor ? (
              <Select
                value={floor}
                onValueChange={(v) => {
                  if (v === '__new__') {
                    setIsNewFloor(true)
                    setNewFloorValue('')
                  } else {
                    setFloor(v)
                  }
                }}
                disabled={creating}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select floor" />
                </SelectTrigger>
                <SelectContent>
                  {allFloorOptions.map((f) => (
                    <SelectItem key={f} value={String(f)}>
                      Floor {f}
                    </SelectItem>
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
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  placeholder="New floor number"
                  value={newFloorValue}
                  onChange={(e) => setNewFloorValue(e.target.value)}
                  disabled={creating}
                  className="flex-1"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => {
                    setIsNewFloor(false)
                    setNewFloorValue('')
                  }}
                  disabled={creating}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>

          {/* Wing + Status */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Wing</Label>
              <Input
                placeholder="e.g., East"
                value={wing}
                onChange={(e) => setWing(e.target.value)}
                disabled={creating}
              />
            </div>
            <div className="space-y-2">
              <Label>Initial Status</Label>
              <Select value={status} onValueChange={setStatus} disabled={creating}>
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
          </div>

          {/* Preview */}
          {previewRooms.length > 0 && (
            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">
                Preview — {previewRooms.length} room(s) will be created
              </Label>
              <ScrollArea className="h-20 rounded-md border bg-muted/30 p-2">
                <div className="flex flex-wrap gap-1.5">
                  {previewRooms.map((num) => {
                    const roomResult = results.find(r => r.number === num)
                    return (
                      <Badge
                        key={num}
                        variant={roomResult ? (roomResult.success ? 'default' : 'destructive') : 'secondary'}
                        className={cn(
                          'text-xs font-mono',
                          roomResult?.success && 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
                        )}
                      >
                        {roomResult?.success && <CheckCircle2 className="size-3 mr-0.5" />}
                        {roomResult && !roomResult.success && <XCircle className="size-3 mr-0.5" />}
                        {num}
                      </Badge>
                    )
                  })}
                </div>
              </ScrollArea>
            </div>
          )}

          {/* Progress bar */}
          {creating && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Creating rooms…</span>
                <span>{progress} / {previewRooms.length}</span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-teal-600 rounded-full transition-all duration-300"
                  style={{ width: `${(progress / previewRooms.length) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Results summary */}
          {completed && (
            <div className="flex items-center gap-3 text-sm">
              {successCount > 0 && (
                <span className="flex items-center gap-1 text-teal-600 dark:text-teal-400">
                  <CheckCircle2 className="size-4" />
                  {successCount} created
                </span>
              )}
              {failCount > 0 && (
                <span className="flex items-center gap-1 text-red-600 dark:text-red-400">
                  <XCircle className="size-4" />
                  {failCount} failed
                </span>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={creating}
          >
            {completed ? 'Close' : 'Cancel'}
          </Button>
          {!completed && (
            <Button
              onClick={handleBulkCreate}
              disabled={creating || !isValid}
              className="bg-teal-600 hover:bg-teal-700 text-white"
            >
              {creating ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin" />
                  Creating… ({progress}/{previewRooms.length})
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <Layers className="size-4" />
                  Create {previewRooms.length} Room(s)
                </span>
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
