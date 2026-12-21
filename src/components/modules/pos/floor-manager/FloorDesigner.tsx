'use client'

/**
 * FloorDesigner — Tab 1 of the Floor Plan module.
 *
 * A visual drag-and-drop floor plan editor built on FloorMap (mode="design").
 * The canvas gestures live inside FloorMap; THIS component owns the data:
 *   • local geometry overrides (drag / resize / rotate / place / nudge) marked
 *     dirty until "Save layout" bulk-posts them via action:'layout'
 *   • table CRUD (add / edit / duplicate / status / delete) via action-based
 *     mutations, each surfacing the server's error string in a toast
 *   • floor CRUD (add / rename / delete) on /api/pos/floors
 *
 * Unassigned tables (floorId null) render as chips below the canvas; "Place"
 * drops one at a free grid spot (still dirty until saved). Keyboard: arrows
 * nudge the selection (Shift = 1px, default 10px), Delete asks for
 * confirmation — active only while this tab is visible and no dialog is open.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Loader2, Plus, Pencil, Trash2, Save, LayoutGrid, Layers, MoreVertical,
  Copy, RotateCw, MousePointerClick, Info, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import { usePropertyStore } from '@/lib/store'
import { formatNPR } from '@/lib/nepal-standards'
import {
  TABLE_STATUS_META, type PosFloorDTO, type PosTableDTO, type TableShape, type TableStatus,
} from '@/lib/pos-admin-types'
import { FloorMap, StatusLegend, TABLE_STATUS_STYLES, ZoomControls } from './FloorMap'
import {
  MANUAL_TABLE_STATUSES, SHAPE_OPTIONS, autoArrangePositions, clampNum, deriveOutlets,
  elapsedMins, findFreeSpot, minsLabel, nextTableNumber, snapTo, tablesOfFloor,
  unassignedOfOutlet, useFloorAction, useFloorPlan, useTableAction,
} from './floor-manager-data'

/** Geometry fields the designer may override before a layout save. */
interface TableOverride {
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  floorId?: string | null
}

export function FloorDesigner({ active }: { active: boolean }) {
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const planQ = useFloorPlan(pid)
  const tableAction = useTableAction(pid)
  const floorAction = useFloorAction(pid)

  const allTables = React.useMemo(() => planQ.data?.tables ?? [], [planQ.data])
  const floors = React.useMemo(
    () => [...(planQ.data?.floors ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [planQ.data],
  )
  const outlets = React.useMemo(() => deriveOutlets(allTables, planQ.data?.outlets), [allTables, planQ.data])

  // ── scope: outlet + floor selection ──
  // Derived defaults (no effects): an empty/healed raw value falls back to
  // the first outlet / floor, so property switches and deleted floors heal.
  const [outletIdRaw, setOutletIdRaw] = React.useState('')
  const outletId = outlets.some((o) => o.id === outletIdRaw)
    ? outletIdRaw
    : outlets[0]?.id ?? ''
  const outletFloors = React.useMemo(
    () => floors.filter((f) => f.outletId === outletId),
    [floors, outletId],
  )
  const [floorIdRaw, setFloorIdRaw] = React.useState('')
  const floorId = outletFloors.some((f) => f.id === floorIdRaw)
    ? floorIdRaw
    : outletFloors[0]?.id ?? ''
  const currentFloor = outletFloors.find((f) => f.id === floorId) ?? null
  const outlet = outlets.find((o) => o.id === outletId) ?? null

  // ── dirty geometry overrides (unsaved layout) ──
  // Overrides for tables deleted elsewhere are simply ignored (dirtyIds
  // filters them out); the map is cleared on every save.
  const [overrides, setOverrides] = React.useState<Record<string, TableOverride>>({})

  /** Effective tables = server truth merged with unsaved overrides. */
  const tables = React.useMemo(
    () => allTables.map((t) => (overrides[t.id] ? { ...t, ...overrides[t.id] } : t)),
    [allTables, overrides],
  )
  const dirtyIds = React.useMemo(
    () => Object.keys(overrides).filter((id) => allTables.some((t) => t.id === id)),
    [overrides, allTables],
  )

  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const selected = selectedId ? tables.find((t) => t.id === selectedId) ?? null : null
  const [zoom, setZoom] = React.useState(1)

  const unassigned = React.useMemo(() => unassignedOfOutlet(tables, outletId), [tables, outletId])

  // ── dialog state + forms (initialized in the open handlers, not effects) ──
  const [addTableOpen, setAddTableOpen] = React.useState(false)
  const [editTable, setEditTable] = React.useState<PosTableDTO | null>(null)
  const [addFloorOpen, setAddFloorOpen] = React.useState(false)
  const [renameFloor, setRenameFloor] = React.useState<PosFloorDTO | null>(null)
  const [deleteFloor, setDeleteFloor] = React.useState<PosFloorDTO | null>(null)
  const [confirmDelete, setConfirmDelete] = React.useState<PosTableDTO | null>(null)

  const anyDialogOpen =
    addTableOpen || !!editTable || addFloorOpen || !!renameFloor || !!deleteFloor || !!confirmDelete

  // ── add-table form ──
  const [addForm, setAddForm] = React.useState({
    number: '', name: '', seats: '4', shape: 'square' as TableShape, zone: '', floor: 'none',
  })
  const [addErr, setAddErr] = React.useState<{ number?: string; seats?: string }>({})

  function openAddTable() {
    setAddErr({})
    setAddForm({
      number: '', name: '', seats: '4', shape: 'square', zone: '',
      floor: floorId || 'none',
    })
    setAddTableOpen(true)
  }

  // ── edit-table form ──
  const [editForm, setEditForm] = React.useState({
    number: '', name: '', seats: '4', shape: 'square' as TableShape, zone: '', features: '', notes: '',
  })
  const [editErr, setEditErr] = React.useState<{ number?: string; seats?: string }>({})

  function openEditTable(t: PosTableDTO) {
    setEditErr({})
    setEditForm({
      number: String(t.number), name: t.name ?? '', seats: String(t.seats),
      shape: t.shape, zone: t.zone ?? '', features: t.features ?? '', notes: t.notes ?? '',
    })
    setEditTable(t)
  }

  // ── add / rename floor form ──
  const [floorName, setFloorName] = React.useState('')
  const [floorNameErr, setFloorNameErr] = React.useState<string | undefined>(undefined)

  // ── keyboard: Delete + arrow nudge (this tab visible, no dialog, no input focus) ──
  React.useEffect(() => {
    if (!active) return
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return
      if (anyDialogOpen) return
      if (!selectedId) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const t = tables.find((x) => x.id === selectedId)
        if (t) {
          e.preventDefault()
          setConfirmDelete(t)
        }
      } else if (e.key.startsWith('Arrow')) {
        const t = tables.find((x) => x.id === selectedId)
        if (!t) return
        e.preventDefault()
        const step = e.shiftKey ? 1 : 10
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        setOverrides((prev) => ({
          ...prev,
          [t.id]: {
            ...prev[t.id],
            x: clampNum(snapTo(t.x + dx), 0, 10000),
            y: clampNum(snapTo(t.y + dy), 0, 10000),
          },
        }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, anyDialogOpen, selectedId, tables])

  // ── warn before leaving with unsaved layout ──
  React.useEffect(() => {
    if (dirtyIds.length === 0) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirtyIds.length])

  // ── actions ──
  function handleLayoutChange(changed: PosTableDTO[]) {
    setOverrides((prev) => {
      const next = { ...prev }
      for (const t of changed) {
        next[t.id] = { ...next[t.id], x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation }
      }
      return next
    })
  }

  function saveLayout() {
    const updates = dirtyIds
      .map((id) => {
        const t = tables.find((x) => x.id === id)
        if (!t) return null
        return { id, x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation, floorId: t.floorId }
      })
      .filter((u): u is NonNullable<typeof u> => u !== null)
    if (updates.length === 0) return
    tableAction.mutate(
      { action: 'layout', updates },
      {
        onSuccess: (d) => {
          toast.success(`Layout saved — ${d.saved ?? updates.length} table${(d.saved ?? updates.length) === 1 ? '' : 's'} updated`)
          setOverrides({})
        },
        onError: (e: Error) => toast.error(e.message || 'Could not save layout'),
      },
    )
  }

  function autoArrange() {
    if (!floorId) return
    const positions = autoArrangePositions(tablesOfFloor(tables, floorId))
    if (positions.length === 0) return
    const updates = positions.flatMap((p) => {
      const t = tables.find((x) => x.id === p.id)
      if (!t) return []
      return [{ id: p.id, x: p.x, y: p.y, width: t.width, height: t.height, rotation: t.rotation, floorId: t.floorId }]
    })
    tableAction.mutate(
      { action: 'layout', updates },
      {
        onSuccess: (d) => {
          toast.success(`Floor re-gridded — ${d.saved ?? updates.length} tables arranged`)
          setOverrides({})
        },
        onError: (e: Error) => toast.error(e.message || 'Could not arrange tables'),
      },
    )
  }

  function placeOnFloor(t: PosTableDTO) {
    if (!floorId) {
      toast.error('Select or create a floor first')
      return
    }
    const spot = findFreeSpot(tablesOfFloor(tables, floorId), t.width, t.height)
    setOverrides((prev) => ({ ...prev, [t.id]: { ...prev[t.id], floorId, x: spot.x, y: spot.y } }))
    toast.success(`Table ${t.number} placed — Save layout to keep it`)
  }

  function rotateSelected90() {
    if (!selected) return
    const rotation = (snapTo(selected.rotation, 15) + 90) % 360
    setOverrides((prev) => ({ ...prev, [selected.id]: { ...prev[selected.id], rotation } }))
  }

  function moveSelectedToFloor(v: string) {
    if (!selected) return
    if (v === 'none') {
      setOverrides((prev) => ({ ...prev, [selected.id]: { ...prev[selected.id], floorId: null } }))
      toast.success(`Table ${selected.number} moved to the unassigned pool — Save layout to keep`)
      return
    }
    const spot = findFreeSpot(tablesOfFloor(tables, v), selected.width, selected.height)
    setOverrides((prev) => ({ ...prev, [selected.id]: { ...prev[selected.id], floorId: v, x: spot.x, y: spot.y } }))
    toast.success(`Table ${selected.number} moved — Save layout to keep`)
  }

  function setSelectedStatus(status: TableStatus) {
    if (!selected) return
    const t = selected
    tableAction.mutate(
      { action: 'status', ids: [t.id], status },
      {
        onSuccess: () => toast.success(`Table ${t.number} marked ${TABLE_STATUS_META[status].label}`),
        onError: (e: Error) => toast.error(e.message || 'Could not update status'),
      },
    )
  }

  function submitAddTable() {
    if (!outletId) {
      // No outlet field lives inside this dialog (outlet is chosen in the
      // toolbar) — keep the toast for this one client-side precondition.
      toast.error('Select an outlet first')
      return
    }
    const next: typeof addErr = {}
    const n = addForm.number.trim() === '' ? null : Number(addForm.number)
    if (n != null && (!Number.isInteger(n) || n < 1)) {
      next.number = 'Table number must be a positive whole number'
    }
    const seats = Number(addForm.seats) || 0
    if (seats < 1 || seats > 50) {
      next.seats = 'Seats must be between 1 and 50'
    }
    setAddErr(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    const targetFloorId = addForm.floor === 'none' ? null : addForm.floor
    const spot = targetFloorId ? findFreeSpot(tablesOfFloor(tables, targetFloorId), 90, 90) : { x: 40, y: 60 }
    tableAction.mutate(
      {
        action: 'create',
        outletId,
        ...(n != null ? { number: n } : {}),
        name: addForm.name.trim() || null,
        seats,
        shape: addForm.shape,
        zone: addForm.zone.trim() || null,
        ...(targetFloorId ? { floorId: targetFloorId } : {}),
        x: spot.x,
        y: spot.y,
        width: 90,
        height: 90,
        rotation: 0,
      },
      {
        onSuccess: (d) => {
          toast.success(`Table T${d.table?.number ?? n ?? ''} added to ${outlet?.name ?? 'outlet'}`)
          setAddTableOpen(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not add table'),
      },
    )
  }

  function submitEditTable() {
    if (!editTable) return
    const next: typeof editErr = {}
    const n = Number(editForm.number)
    if (!Number.isInteger(n) || n < 1) {
      next.number = 'Table number must be a positive whole number'
    }
    const seats = Number(editForm.seats) || 0
    if (seats < 1 || seats > 50) {
      next.seats = 'Seats must be between 1 and 50'
    }
    setEditErr(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }
    tableAction.mutate(
      {
        action: 'update',
        id: editTable.id,
        number: n,
        name: editForm.name.trim() || null,
        seats,
        shape: editForm.shape,
        zone: editForm.zone.trim() || null,
        features: editForm.features.trim() || null,
        notes: editForm.notes.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(`Table T${n} updated`)
          setEditTable(null)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not update table'),
      },
    )
  }

  function confirmDeleteTable() {
    if (!confirmDelete) return
    const t = confirmDelete
    tableAction.mutate(
      { action: 'delete', ids: [t.id] },
      {
        onSuccess: () => {
          toast.success(`Table T${t.number} deleted`)
          setConfirmDelete(null)
          if (selectedId === t.id) setSelectedId(null)
        },
        onError: (e: Error) => {
          // 409 while the table has an open ticket — the server message explains
          toast.error(e.message || 'Could not delete table')
          setConfirmDelete(null)
        },
      },
    )
  }

  function duplicateSelected() {
    if (!selected) return
    tableAction.mutate(
      { action: 'duplicate', id: selected.id },
      {
        onSuccess: (d) => toast.success(`Duplicated as T${d.table?.number ?? ''} — drag it into place`),
        onError: (e: Error) => toast.error(e.message || 'Could not duplicate'),
      },
    )
  }

  function submitAddFloor() {
    const name = floorName.trim()
    if (!name) {
      setFloorNameErr('Floor name is required')
      jumpToInvalidFields()
      return
    }
    if (!outletId) {
      toast.error('Select an outlet first')
      return
    }
    floorAction.mutate(
      { method: 'POST', body: { outletId, name } },
      {
        onSuccess: () => {
          toast.success(`Floor "${name}" created`)
          setAddFloorOpen(false)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not create floor'),
      },
    )
  }

  function submitRenameFloor() {
    if (!renameFloor) return
    const name = floorName.trim()
    if (!name) {
      setFloorNameErr('Floor name is required')
      jumpToInvalidFields()
      return
    }
    floorAction.mutate(
      { method: 'PATCH', id: renameFloor.id, body: { name } },
      {
        onSuccess: () => {
          toast.success(`Floor renamed to "${name}"`)
          setRenameFloor(null)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not rename floor'),
      },
    )
  }

  function submitDeleteFloor() {
    if (!deleteFloor) return
    const f = deleteFloor
    floorAction.mutate(
      { method: 'DELETE', id: f.id },
      {
        onSuccess: () => {
          toast.success(`Floor "${f.name}" deleted — its tables moved to the unassigned pool`)
          setDeleteFloor(null)
        },
        onError: (e: Error) => toast.error(e.message || 'Could not delete floor'),
      },
    )
  }

  // ── states (follow KitchenView / SettingsView patterns) ──
  if (planQ.isError) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <ErrorState
          message={planQ.error instanceof Error ? planQ.error.message : undefined}
          onRetry={() => void planQ.refetch()}
          retryLabel="Reload floor plan"
          className="w-full max-w-md"
        />
      </div>
    )
  }

  if (planQ.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-[420px] w-full rounded-2xl lg:h-[calc(100%-6.5rem)]" />
        <Skeleton className="h-8 w-2/3 rounded-xl" />
      </div>
    )
  }

  if (outlets.length === 0) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <EmptyState
          icon={Layers}
          title="No POS outlets yet"
          description="Floors and tables are designed per outlet. Create outlets in Settings, then come back to add floors and tables here."
          className="w-full max-w-md"
        />
      </div>
    )
  }

  const busy = tableAction.isPending || floorAction.isPending

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── toolbar ── */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={outletId} onValueChange={setOutletIdRaw}>
          <SelectTrigger className="h-9 w-44 text-xs" aria-label="Outlet">
            <SelectValue placeholder="Outlet" />
          </SelectTrigger>
          <SelectContent>
            {outlets.map((o) => (
              <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1">
          <Select value={floorId || 'none'} onValueChange={(v) => setFloorIdRaw(v === 'none' ? '' : v)}>
            <SelectTrigger className="h-9 w-44 text-xs" aria-label="Floor" disabled={outletFloors.length === 0}>
              <SelectValue placeholder="No floors yet" />
            </SelectTrigger>
            <SelectContent>
              {outletFloors.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">No floors — add one</div>
              ) : (
                outletFloors.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name} · {f.tableCount}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-9" disabled={!currentFloor} aria-label="Floor options">
                <MoreVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onClick={() => {
                  if (!currentFloor) return
                  setFloorName(currentFloor.name)
                  setFloorNameErr(undefined)
                  setRenameFloor(currentFloor)
                }}
              >
                <Pencil className="size-3.5" /> Rename floor
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => currentFloor && setDeleteFloor(currentFloor)}>
                <Trash2 className="size-3.5" /> Delete floor
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={openAddTable}>
          <Plus className="size-3.5" /> Add table
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 text-xs"
          onClick={() => {
            setFloorName('')
            setFloorNameErr(undefined)
            setAddFloorOpen(true)
          }}
        >
          <Layers className="size-3.5" /> Add floor
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 text-xs"
          onClick={autoArrange}
          disabled={!floorId || tablesOfFloor(tables, floorId).length === 0 || busy}
        >
          <LayoutGrid className="size-3.5" /> Auto arrange
        </Button>
        <Button
          size="sm"
          variant={dirtyIds.length > 0 ? 'default' : 'outline'}
          className="h-9 gap-1.5 text-xs"
          onClick={saveLayout}
          disabled={dirtyIds.length === 0 || busy}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
          Save layout{dirtyIds.length > 0 ? ` (${dirtyIds.length})` : ''}
        </Button>

        <div className="ml-auto flex items-center gap-2">
          <ZoomControls zoom={zoom} onChange={setZoom} />
        </div>
      </div>

      {/* legend + hint */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusLegend />
        <p className="hidden text-[10px] text-muted-foreground md:block">
          Drag tables to move · handles resize / rotate · double-click edits · arrow keys nudge · Delete removes
        </p>
      </div>

      {/* ── canvas + selection panel ── */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        {outletFloors.length === 0 ? (
          <EmptyState
            icon={Layers}
            title={`${outlet?.name ?? 'This outlet'} has no floors yet`}
            description="Floors hold the visual floor plan. Add one, then place tables on it."
            action={
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 text-xs"
                onClick={() => {
                  setFloorName('')
                  setFloorNameErr(undefined)
                  setAddFloorOpen(true)
                }}
              >
                <Layers className="size-3.5" /> Add floor
              </Button>
            }
            className="min-h-64 flex-1 rounded-2xl border border-dashed"
          />
        ) : (
          <FloorMap
            className={cn('min-h-[380px] lg:min-h-0', 'flex-1')}
            tables={tables}
            floors={floors}
            floorId={floorId || outletFloors[0].id}
            mode="design"
            selectedId={selectedId}
            onSelectionChange={setSelectedId}
            onLayoutChange={handleLayoutChange}
            onTableDoubleClick={openEditTable}
            zoom={zoom}
          />
        )}

        {/* selection panel */}
        {selected ? (
          <aside className="max-h-72 shrink-0 space-y-3 overflow-y-auto rounded-2xl border bg-card p-3 lg:max-h-none lg:w-64" aria-label="Selected table">
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-bold">Table {selected.number}</p>
                <Badge variant="outline" className="gap-1.5 text-[10px]">
                  <span className={cn('size-1.5 rounded-full', TABLE_STATUS_STYLES[selected.status].dot)} aria-hidden />
                  {TABLE_STATUS_META[selected.status].label}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {selected.name ?? 'No name'} · {selected.seats} seats · {selected.zone ? `Zone ${selected.zone}` : 'No zone'}
              </p>
              {selected.openOrder && (
                <p className="mt-1 rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  Occupied · {selected.openOrder.guestName ?? 'Guest'} · {formatNPR(selected.openOrder.totalAmount, { noSuffix: true })} · {minsLabel(elapsedMins(selected.openOrder.openedAt))}
                </p>
              )}
            </div>

            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Set status</p>
              {selected.openOrder ? (
                <p className="text-[11px] text-muted-foreground">Occupied is driven by the open ticket — close or transfer it at the terminal.</p>
              ) : (
                <div className="grid grid-cols-2 gap-1">
                  {MANUAL_TABLE_STATUSES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      title={s.hint}
                      onClick={() => setSelectedStatus(s.id)}
                      disabled={busy}
                      className={cn(
                        'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors hover:bg-muted disabled:opacity-50',
                        selected.status === s.id && 'border-transparent bg-primary text-primary-foreground hover:bg-primary',
                      )}
                    >
                      <span className={cn('size-1.5 rounded-full', TABLE_STATUS_STYLES[s.id].dot)} aria-hidden />
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Actions</p>
              <div className="grid grid-cols-3 gap-1">
                <PanelAction icon={Pencil} label="Edit" onClick={() => openEditTable(selected)} />
                <PanelAction icon={Copy} label="Duplicate" onClick={duplicateSelected} busy={busy} />
                <PanelAction icon={RotateCw} label="Rotate 90" onClick={rotateSelected90} />
              </div>
              <div className="mt-2 space-y-1.5">
                <div className="space-y-1">
                  <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Move to floor</Label>
                  <Select
                    value={selected.floorId ?? 'none'}
                    onValueChange={(v) => moveSelectedToFloor(v === 'none' ? 'none' : v)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Unassigned pool</SelectItem>
                      {outletFloors.map((f) => (
                        <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full gap-1.5 border-destructive/40 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setConfirmDelete(selected)}
                  disabled={busy}
                >
                  <Trash2 className="size-3.5" /> Delete table
                </Button>
              </div>
            </div>

            <p className="rounded-lg bg-muted/60 px-2 py-1.5 text-[10px] tabular-nums text-muted-foreground">
              x {selected.x} · y {selected.y} · w {selected.width} · h {selected.height} · {selected.rotation}°
            </p>
          </aside>
        ) : (
          <aside className="hidden shrink-0 space-y-2 rounded-2xl border bg-card p-3 lg:block lg:w-64" aria-label="Designer tips">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <MousePointerClick className="size-3.5 text-muted-foreground" /> Designer tips
            </p>
            <ul className="space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <li className="flex gap-1.5"><span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />Click a table to select it, then drag anywhere on it to move.</li>
              <li className="flex gap-1.5"><span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />Use the bottom-right handle to resize and the top handle to rotate (15° steps).</li>
              <li className="flex gap-1.5"><span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />Double-click a table to edit its details, or select it and press Delete.</li>
              <li className="flex gap-1.5"><span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />Arrow keys nudge the selection — hold Shift for 1px moves.</li>
              <li className="flex gap-1.5"><span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />Changes are saved only when you press Save layout.</li>
            </ul>
          </aside>
        )}
      </div>

      {/* ── unassigned pool strip ── */}
      {unassigned.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-muted/30 px-2 py-1.5" aria-label="Unassigned tables">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Unassigned pool ({unassigned.length})
          </span>
          {unassigned.slice(0, 24).map((t) => (
            <span
              key={t.id}
              className="inline-flex max-w-56 items-center gap-1 rounded-full border bg-card py-0.5 pl-2 pr-1 text-[11px]"
            >
              <span className="truncate">
                T{t.number}{t.name ? ` · ${t.name}` : ''}
              </span>
              <button
                type="button"
                onClick={() => placeOnFloor(t)}
                disabled={outletFloors.length === 0}
                className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                title="Place on the current floor at a free grid spot"
              >
                Place
              </button>
            </span>
          ))}
          {unassigned.length > 24 && (
            <span className="text-[10px] text-muted-foreground">+{unassigned.length - 24} more</span>
          )}
        </div>
      )}

      {/* ── add table dialog ── */}
      <Dialog open={addTableOpen} onOpenChange={setAddTableOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Plus className="size-4 text-muted-foreground" /> Add table — {outlet?.name ?? 'Outlet'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Tables are numbered per outlet. Leave the number empty to auto-assign the next free one.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="add-table-number" className="text-xs">Number</Label>
              <Input
                id="add-table-number"
                value={addForm.number}
                onChange={(e) => {
                  setAddForm({ ...addForm, number: e.target.value })
                  if (addErr.number) setAddErr(prev => ({ ...prev, number: undefined }))
                }}
                placeholder={`Auto (T${nextTableNumber(tables, outletId)})`}
                className="h-9 text-xs"
                inputMode="numeric"
                aria-invalid={addErr.number ? true : undefined}
                aria-describedby={addErr.number ? 'add-table-number-field-error' : undefined}
              />
              {addErr.number && <FieldError id="add-table-number-field-error">{addErr.number}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-table-seats" className="text-xs">Seats</Label>
              <Input
                id="add-table-seats"
                type="number" min={1} max={50}
                value={addForm.seats}
                onChange={(e) => {
                  setAddForm({ ...addForm, seats: e.target.value })
                  if (addErr.seats) setAddErr(prev => ({ ...prev, seats: undefined }))
                }}
                className="h-9 text-xs"
                inputMode="numeric"
                aria-invalid={addErr.seats ? true : undefined}
                aria-describedby={addErr.seats ? 'add-table-seats-field-error' : undefined}
              />
              {addErr.seats && <FieldError id="add-table-seats-field-error">{addErr.seats}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Name</Label>
              <Input
                value={addForm.name}
                onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                placeholder="Window seat"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Shape</Label>
              <Select value={addForm.shape} onValueChange={(v) => setAddForm({ ...addForm, shape: v as TableShape })}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHAPE_OPTIONS.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Zone</Label>
              <Input
                value={addForm.zone}
                onChange={(e) => setAddForm({ ...addForm, zone: e.target.value })}
                placeholder="Terrace"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Floor</Label>
              <Select value={addForm.floor} onValueChange={(v) => setAddForm({ ...addForm, floor: v })}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned pool</SelectItem>
                  {outletFloors.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setAddTableOpen(false)}>Cancel</Button>
            <Button size="sm" className="gap-1.5 text-xs" onClick={submitAddTable} disabled={tableAction.isPending}>
              {tableAction.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Add table
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── edit table dialog ── */}
      <Dialog open={!!editTable} onOpenChange={(o) => !o && setEditTable(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Pencil className="size-4 text-muted-foreground" />
              Edit table{editTable ? ` T${editTable.number}` : ''}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {editTable ? `${editTable.outletName}${editTable.floorName ? ` · ${editTable.floorName}` : ' · unassigned'}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-table-number" className="text-xs">Number</Label>
              <Input
                id="edit-table-number"
                value={editForm.number}
                onChange={(e) => {
                  setEditForm({ ...editForm, number: e.target.value })
                  if (editErr.number) setEditErr(prev => ({ ...prev, number: undefined }))
                }}
                className="h-9 text-xs"
                inputMode="numeric"
                aria-invalid={editErr.number ? true : undefined}
                aria-describedby={editErr.number ? 'edit-table-number-field-error' : undefined}
              />
              {editErr.number && <FieldError id="edit-table-number-field-error">{editErr.number}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-table-seats" className="text-xs">Seats</Label>
              <Input
                id="edit-table-seats"
                type="number" min={1} max={50}
                value={editForm.seats}
                onChange={(e) => {
                  setEditForm({ ...editForm, seats: e.target.value })
                  if (editErr.seats) setEditErr(prev => ({ ...prev, seats: undefined }))
                }}
                className="h-9 text-xs"
                inputMode="numeric"
                aria-invalid={editErr.seats ? true : undefined}
                aria-describedby={editErr.seats ? 'edit-table-seats-field-error' : undefined}
              />
              {editErr.seats && <FieldError id="edit-table-seats-field-error">{editErr.seats}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Name</Label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Shape</Label>
              <Select value={editForm.shape} onValueChange={(v) => setEditForm({ ...editForm, shape: v as TableShape })}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHAPE_OPTIONS.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Zone</Label>
              <Input
                value={editForm.zone}
                onChange={(e) => setEditForm({ ...editForm, zone: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Features</Label>
              <Textarea
                value={editForm.features}
                onChange={(e) => setEditForm({ ...editForm, features: e.target.value })}
                placeholder="Sofa, power outlet, view"
                className="min-h-16 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Notes</Label>
              <Textarea
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                placeholder="Internal notes"
                className="min-h-16 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setEditTable(null)}>Cancel</Button>
            <Button size="sm" className="gap-1.5 text-xs" onClick={submitEditTable} disabled={tableAction.isPending}>
              {tableAction.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── add / rename floor dialogs ── */}
      <Dialog open={addFloorOpen} onOpenChange={setAddFloorOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Layers className="size-4 text-muted-foreground" /> Add floor — {outlet?.name ?? 'Outlet'}
            </DialogTitle>
            <DialogDescription className="text-xs">Floors hold the visual floor plan for one outlet.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="add-floor-name" className="text-xs">Floor name</Label>
            <Input
              id="add-floor-name"
              value={floorName}
              onChange={(e) => {
                setFloorName(e.target.value)
                if (floorNameErr) setFloorNameErr(undefined)
              }}
              placeholder="Ground floor"
              className="h-9 text-xs"
              aria-invalid={floorNameErr ? true : undefined}
              aria-describedby={floorNameErr ? 'add-floor-name-field-error' : undefined}
              onKeyDown={(e) => e.key === 'Enter' && submitAddFloor()}
            />
            {floorNameErr && <FieldError id="add-floor-name-field-error">{floorNameErr}</FieldError>}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setAddFloorOpen(false)}>Cancel</Button>
            <Button size="sm" className="gap-1.5 text-xs" onClick={submitAddFloor} disabled={floorAction.isPending}>
              {floorAction.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Create floor
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!renameFloor} onOpenChange={(o) => !o && setRenameFloor(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Pencil className="size-4 text-muted-foreground" /> Rename floor
            </DialogTitle>
            <DialogDescription className="text-xs">{renameFloor ? `${renameFloor.outletName} · ${renameFloor.tableCount} tables` : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="rename-floor-name" className="text-xs">Floor name</Label>
            <Input
              id="rename-floor-name"
              value={floorName}
              onChange={(e) => {
                setFloorName(e.target.value)
                if (floorNameErr) setFloorNameErr(undefined)
              }}
              placeholder={renameFloor?.name ?? 'Floor name'}
              className="h-9 text-xs"
              aria-invalid={floorNameErr ? true : undefined}
              aria-describedby={floorNameErr ? 'rename-floor-name-field-error' : undefined}
              onKeyDown={(e) => e.key === 'Enter' && submitRenameFloor()}
            />
            {floorNameErr && <FieldError id="rename-floor-name-field-error">{floorNameErr}</FieldError>}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="text-xs" onClick={() => setRenameFloor(null)}>Cancel</Button>
            <Button size="sm" className="gap-1.5 text-xs" onClick={submitRenameFloor} disabled={floorAction.isPending}>
              {floorAction.isPending && <Loader2 className="size-3.5 animate-spin" />}
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── confirmations ── */}
      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete table T{confirmDelete?.number ?? ''}?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.openOrder
                ? 'This table has an open ticket — the server will refuse until the ticket is closed or transferred.'
                : 'The table is removed from its floor. Order history keeps reporting its past tickets by number.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault()
                confirmDeleteTable()
              }}
            >
              Delete table
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteFloor} onOpenChange={(o) => !o && setDeleteFloor(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete floor "{deleteFloor?.name ?? ''}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Its {deleteFloor?.tableCount ?? 0} tables move to the outlet&apos;s unassigned pool — nothing is deleted
              with them. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault()
                submitDeleteFloor()
              }}
            >
              Delete floor
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {dirtyIds.length > 0 && (
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300" role="status">
          <Info className="size-3.5 shrink-0" aria-hidden />
          {dirtyIds.length} unsaved layout change{dirtyIds.length === 1 ? '' : 's'} — press Save layout to keep them
        </p>
      )}
    </div>
  )
}

function PanelAction({
  icon: Icon, label, onClick, busy,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  busy?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" aria-hidden />}
      {label}
    </button>
  )
}
