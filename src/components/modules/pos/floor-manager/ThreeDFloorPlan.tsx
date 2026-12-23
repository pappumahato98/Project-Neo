'use client'

/**
 * ThreeDFloorPlan — the 3D floor view for the POS terminal's Table tab
 * (user request: the old 2D map is replaced by a "3D Floor Plan" that can
 * also add / modify / remove / block tables and DRAG them to arrange the
 * seating, plus any-feature editing right inside the terminal).
 *
 * ── 2D REVERSE TOGGLE (user request) ────────────────────────────────
 * A 2D/3D switch in the toolbar flips the SAME component to a flat
 * top-down canvas (FloorMap): the full edit toolbar (Add / Modify /
 * Block / Duplicate / Remove + drag) keeps working in 2D, with resize
 * and rotate handles on top of the 3D drag. The pick lives in
 * localStorage so the terminal reopens on the cashier's last view.
 *
 * ── RENDERING ──────────────────────────────────────────────────────
 * Pure CSS 3D — no WebGL/three.js: a tilted ground plane (rotateX) seen
 * through a CSS `perspective`, with extruded table tops (translateZ +
 * stacked side shadow), a chair ring around every table (the seating)
 * and a back + side wall that give the floor its room depth.
 *
 * ── POINTER MATH (drag-to-arrange) ─────────────────────────────────
 * Screen→plane un-projection uses three invisible probe dots planted at
 * plane (0,0) / (160,0) / (0,160). Their live getBoundingClientRect
 * centers give the CURRENT affine approximation of the full projection
 * (tilt + zoom + perspective + scroll) — inverting that 2×2 system maps
 * a pointer position back onto the floor plane, which makes dragging a
 * table feel exact even though the plane is rotated and foreshortened.
 *
 * ── DATA ────────────────────────────────────────────────────────────
 * Presentational for the parent (tables/floors/selection/clicks), but
 * self-sufficient for the edit features: every mutation goes through
 * POST /api/pos/tables (create / update / duplicate / layout / status /
 * delete) via the shared useTableAction hook, so the terminal's
 * useFloorPlan query refreshes (and the realtime socket broadcasts)
 * after every change.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Boxes, Pencil, Plus, Trash2, Copy, Ban, CheckCircle2, Loader2, AlertTriangle, Grid2x2,
  EllipsisVertical, ZoomIn, ZoomOut, Check, Maximize,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'
import { usePropertyStore } from '@/lib/store'
import {
  TABLE_STATUS_META, type PosFloorDTO, type PosTableDTO, type TableShape,
} from '@/lib/pos-admin-types'
import { TABLE_STATUS_STYLES, FloorMap, ZOOM_MIN, ZOOM_MAX, ZOOM_STEP } from './FloorMap'
import {
  SHAPE_OPTIONS, canvasSize, clampNum, elapsedMins, findFreeSpot, minsLabel,
  nextTableNumber, snapTo, tablesOfFloor, useTableAction,
} from './floor-manager-data'

/** Tilt of the floor plane — 55° reads clearly as 3D while keeping far tables legible. */
const TILT_DEG = 55
const TILT_RAD = (TILT_DEG * Math.PI) / 180
/** Height of the extruded table top (CSS px in plane space). */
const TABLE_Z = 14
const CHAIR_Z = 8
const CHAIR_SIZE = 24
const CHAIR_RING = 14
const WALL_H = 56
/** Base camera distance (px). The scene's perspective is pBase × zoom so
 *  zooming scales the view linearly instead of shoving the near edge into
 *  the camera (hyperbolic blow-up). */
const P_BASE = 1700
/** Far-edge offset — room for the back wall above the floor plane. */
const WORLD_TOP = 72

/** Magnification of the plane's NEAREST edge under the compensated
 *  perspective — drives the projected wrapper bounds (clamped so a huge
 *  floor can never explode the scroll extents). */
function nearFactor(h: number): number {
  const denom = P_BASE - h * Math.sin(TILT_RAD)
  if (denom <= P_BASE * 0.18) return 2.2
  return Math.min(2.2, P_BASE / denom)
}

const SHAPE_RADIUS: Record<TableShape, string> = {
  square: 'rounded-lg',
  round: 'rounded-full',
  rect: 'rounded-md',
}

// ─────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────

export interface ThreeDFloorPlanProps {
  tables: PosTableDTO[]
  floors: PosFloorDTO[]
  /** Floor to render; null renders the unassigned pool. */
  floorId: string | null
  selectedId?: string | null
  /** live mode — the terminal's ticket flow (1st click selects, 2nd opens). */
  onTableClick?: (t: PosTableDTO) => void
  onTableDoubleClick?: (t: PosTableDTO) => void
  /** live mode — tables NOT in the set render dimmed (quick-find search). */
  matchIds?: Set<string> | null
  /** Admin Display → Guest names on tables — when false, the occupied
   *  billboard shows just the seated timer (privacy on shared screens). */
  showGuestNames?: boolean
  zoom?: number
  /** live mode — floor switching moved INTO the ⋯ overflow menu (user
   *  request): the parent passes its floor select handler so the menu can
   *  list the outlet's floors + the unassigned pool. null = unassigned. */
  onFloorChange?: (floorId: string | null) => void
  /** live mode — zoom steps from the ⋯ menu (the old strip is gone). */
  onZoomChange?: (zoom: number) => void
  className?: string
}

interface Gesture {
  id: string
  pointerId: number
  startClientX: number
  startClientY: number
  origX: number
  origY: number
  x: number
  y: number
  moved: boolean
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export function ThreeDFloorPlan({
  tables,
  floors,
  floorId,
  selectedId = null,
  onTableClick,
  onTableDoubleClick,
  matchIds = null,
  showGuestNames = true,
  zoom = 0.8,
  onFloorChange,
  onZoomChange,
  className,
}: ThreeDFloorPlanProps) {
  const pid = usePropertyStore((s) => s.activeProperty?.id)
  const tableAction = useTableAction(pid)

  const visible = React.useMemo(() => tablesOfFloor(tables, floorId), [tables, floorId])
  const floor = floorId === null ? null : floors.find((f) => f.id === floorId) ?? null
  const { w, h } = React.useMemo(() => canvasSize(visible), [visible])

  // ── projected scene bounds (the perspective magnifies the near edge —
  //    the wrapper must contain the FULL projected floor or the scroller
  //    clips it). Computed BELOW with the auto-fit display zoom (dz). ──
  const nf = nearFactor(h)

  // ── 2D / 3D dimension (user request) — the reverse toggle. '3d' is the
  //    default; the pick persists in localStorage so the terminal reopens
  //    on the cashier's last floor view. In 2D the same toolbar drives the
  //    flat FloorMap canvas (design gestures: move / resize / rotate).
  //    Declared BEFORE the auto-fit math (denom reads it). ──
  const [dim2, setDim2] = React.useState(false)
  React.useEffect(() => {
    try {
      setDim2(window.localStorage.getItem('pos-floor-dim') === '2d')
    } catch { /* private mode — stay 3D */ }
  }, [])
  function pickDim(next: boolean) {
    setDim2(next)
    try {
      window.localStorage.setItem('pos-floor-dim', next ? '2d' : '3d')
    } catch { /* ignore */ }
  }

  // ── AUTO-FIT (user request: "mouse moving are not working" — the floor
  //    used to render at raw scale inside the narrow column, so tables
  //    sat off-screen and drags landed nowhere). The host width is watched
  //    with a ResizeObserver; the floor scales so that at user zoom 1 the
  //    TABLE CONTENT fits the width. The fit measures the tables' bounding
  //    box, NOT the canvas minimum (1200×800) — fitting that mostly-empty
  //    minimum would shrink every table to unreadable dots. `zoom` stays
  //    the user's relative zoom (⋯ menu steps) and multiplies the fit
  //    scale underneath. ──
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const [hostW, setHostW] = React.useState(0)
  React.useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const measure = (width: number) => setHostW((prev) => (Math.abs(prev - width) < 1 ? prev : width))
    measure(el.clientWidth)
    const ro = new ResizeObserver((entries) => {
      for (const en of entries) measure(en.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // content bounds — the tables' bbox (x/y ≥ 0 always) + a breathing margin
  const contentRight = visible.length > 0 ? Math.max(...visible.map((t) => t.x + t.width)) : w
  const contentLeft = visible.length > 0 ? Math.min(0, ...visible.map((t) => t.x)) : 0
  const contentTop = visible.length > 0 ? Math.min(...visible.map((t) => t.y)) : 0
  const contentBottom = visible.length > 0 ? Math.max(...visible.map((t) => t.y + t.height)) : h
  const contentW = Math.max(contentRight - contentLeft, 240) + 48
  const contentCX = (contentLeft + contentRight) / 2
  const contentCY = (contentTop + contentBottom) / 2
  // the 3D perspective magnifies the plane's near edge by ~nf — budget it
  const denom = dim2 ? contentW : contentW * nf
  const fit = hostW > 60 && denom > 0 ? Math.min(1.6, Math.max(0.12, (hostW - 8) / denom)) : 1
  const dz = Math.max(0.04, zoom * fit)
  const sceneW = Math.ceil(w * dz * nf) + 48
  const sceneH = Math.ceil(h * dz * Math.cos(TILT_RAD) * nf) + WORLD_TOP + 56
  // vertical content shift (3D) — the canvas minimum is 800 tall and mostly
  // empty below the tables; nudge the world down so the CONTENT band sits
  // at the scene's vertical middle (clamped: never below the far edge)
  const worldTopShift = Math.max(
    0,
    (WORLD_TOP + sceneH - 56) / 2 - WORLD_TOP - contentCY * dz * Math.cos(TILT_RAD),
  )

  // ── the 3D scroller — center the floor horizontally on mount + floor/zoom
  //    changes so the view opens on the middle of the room, not a corner ──
  const scrollerRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2)
  }, [floorId, dz, w, h])

  // ── drag-to-pan (user request: "mouse drag moving are not working in
  //    floor plan map") — a mouse drag on the 3D scroller pans the map:
  //    pointerdown arms the pan, the first 4px of movement captures the
  //    pointer and the scroller follows the cursor. Edit-mode tables claim
  //    the pointer themselves (stopPropagation in beginDrag), so their
  //    drag-to-move stays intact; live-mode table taps still click because
  //    capture is only taken for real drags. Touch keeps native scrolling. ──
  const panRef = React.useRef<{
    id: number; startX: number; startY: number; scrollLeft: number; scrollTop: number; captured: boolean
  } | null>(null)
  const [panning, setPanning] = React.useState(false)
  function onScrollerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    if (e.target instanceof Element && e.target.closest('[data-table-node]') && editing) return
    const sc = e.currentTarget
    if (sc.scrollWidth - sc.clientWidth < 2 && sc.scrollHeight - sc.clientHeight < 2) return
    panRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: sc.scrollLeft,
      scrollTop: sc.scrollTop,
      captured: false,
    }
  }
  function onScrollerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const pan = panRef.current
    if (!pan || pan.id !== e.pointerId) return
    if (!pan.captured) {
      if (Math.abs(e.clientX - pan.startX) + Math.abs(e.clientY - pan.startY) < 4) return
      e.currentTarget.setPointerCapture(e.pointerId)
      pan.captured = true
      setPanning(true)
    }
    const sc = e.currentTarget
    sc.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX)
    sc.scrollTop = pan.scrollTop - (e.clientY - pan.startY)
  }
  function endPan(e: React.PointerEvent) {
    const pan = panRef.current
    if (!pan || pan.id !== e.pointerId) return
    panRef.current = null
    if (pan.captured) setPanning(false)
  }

  // ── edit mode + selection ──
  const [editing, setEditing] = React.useState(false)
  const [editSelId, setEditSelId] = React.useState<string | null>(null)
  const editSel = editSelId ? visible.find((t) => t.id === editSelId) ?? null : null

  /** Enter/leave design mode. ENTERING always lands on the 2D flat
   *  canvas (user request: "mouse moving are not working" — the 3D
   *  perspective leaves hit-test gaps between the raised table tops and
   *  the floor footprints, so grabs miss; the 2D canvas gives every
   *  table a SOLID, full-coverage drag surface + resize/rotate handles).
   *  The cashier can still switch back to 3D from the ⋯ menu while
   *  editing. */
  function toggleEditing() {
    if (!editing && !dim2) pickDim(true)
    setEditing(!editing)
    if (editing) setEditSelId(null)
  }

  /** 2D design-mode commits (drag / resize / rotate) — saved instantly,
   *  same as the 3D drag: one POST /api/pos/tables { action: 'layout' }. */
  const commit2DLayout = React.useCallback((changed: PosTableDTO[]) => {
    if (changed.length === 0) return
    tableAction.mutate(
      {
        action: 'layout',
        updates: changed.map((t) => ({ id: t.id, x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation, floorId: t.floorId })),
      },
      {
        onSuccess: () => toast.success(`Table ${changed.map((t) => t.number).join(', ')} position saved`),
        onError: (e: Error) => toast.error(e.message || 'Could not save the layout'),
      },
    )
  }, [tableAction])

  // ── drag gesture state + probe refs ──
  const [gesture, setGesture] = React.useState<Gesture | null>(null)
  const probeO = React.useRef<HTMLDivElement>(null)
  const probeX = React.useRef<HTMLDivElement>(null)
  const probeY = React.useRef<HTMLDivElement>(null)

  // dialogs
  const [addOpen, setAddOpen] = React.useState(false)
  const [modifyOf, setModifyOf] = React.useState<PosTableDTO | null>(null)
  const [removeOf, setRemoveOf] = React.useState<PosTableDTO | null>(null)

  const busy = tableAction.isPending

  /** Live geometry override for the dragged table. */
  function effective(t: PosTableDTO): PosTableDTO {
    if (!gesture || gesture.id !== t.id) return t
    return { ...t, x: gesture.x, y: gesture.y }
  }

  // ── screen → plane un-projection (affine via the three probes) ──
  function screenToPlane(cx: number, cy: number): { x: number; y: number } {
    const o = probeO.current?.getBoundingClientRect()
    const px = probeX.current?.getBoundingClientRect()
    const py = probeY.current?.getBoundingClientRect()
    if (!o || !px || !py) return { x: 0, y: 0 }
    const ox = o.x + o.width / 2
    const oy = o.y + o.height / 2
    // screen delta per plane unit along the two plane axes
    const ax = (px.x + px.width / 2 - ox) / 160
    const ay = (px.y + px.height / 2 - oy) / 160
    const bx = (py.x + py.width / 2 - ox) / 160
    const by = (py.y + py.height / 2 - oy) / 160
    const det = ax * by - bx * ay
    if (Math.abs(det) < 1e-6) return { x: 0, y: 0 }
    const dx = cx - ox
    const dy = cy - oy
    return { x: (by * dx - bx * dy) / det, y: (-ay * dx + ax * dy) / det }
  }

  // ── drag plumbing (edit mode) ──
  function beginDrag(t: PosTableDTO, e: React.PointerEvent<HTMLDivElement>) {
    if (!editing || e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setEditSelId(t.id)
    setGesture({
      id: t.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: t.x,
      origY: t.y,
      x: t.x,
      y: t.y,
      moved: false,
    })
  }

  function moveDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || e.pointerId !== gesture.pointerId) return
    const p = screenToPlane(e.clientX, e.clientY)
    const start = screenToPlane(gesture.startClientX, gesture.startClientY)
    const nx = clampNum(snapTo(gesture.origX + (p.x - start.x)), 0, Math.max(0, w - 60))
    const ny = clampNum(snapTo(gesture.origY + (p.y - start.y)), 0, Math.max(0, h - 60))
    if (nx === gesture.x && ny === gesture.y && gesture.moved) return
    setGesture({ ...gesture, x: nx, y: ny, moved: true })
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || e.pointerId !== gesture.pointerId) return
    if (gesture.moved) {
      const t = tables.find((x) => x.id === gesture.id)
      // the layout bulk-save needs the FULL geometry of every moved row —
      // send the dragged table with its new x/y and untouched size/rotation
      if (t) {
        tableAction.mutate(
          {
            action: 'layout',
            updates: [{
              id: t.id,
              x: gesture.x,
              y: gesture.y,
              width: t.width,
              height: t.height,
              rotation: t.rotation,
              floorId: t.floorId ?? null,
            }],
          },
          {
            onSuccess: () => toast.success(`Table ${t.number} position saved`),
            onError: (err: Error) => toast.error(err.message || 'Could not save the layout'),
          },
        )
      }
    }
    setGesture(null)
  }

  // ESC cancels an active drag (nothing saved yet)
  React.useEffect(() => {
    if (!gesture) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setGesture(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [gesture])

  // ── mutations (add / modify / duplicate / block / remove) ──
  function setBlocked(t: PosTableDTO, block: boolean) {
    tableAction.mutate(
      { action: 'status', ids: [t.id], status: block ? 'blocked' : 'available' },
      {
        onSuccess: () => toast.success(block ? `Table ${t.number} blocked` : `Table ${t.number} open again`),
        onError: (err: Error) => toast.error(err.message || 'Could not change the table status'),
      },
    )
  }

  const selBlocked = editSel?.status === 'blocked' || editSel?.status === 'out_of_order'

  // ── the plan's ⋯ overflow menu (user request) — the always-on toolbar
  //    strip (floor breadcrumb pill · Edit Floor · 2D/3D buttons) is
  //    REMOVED; every feature lives in this ONE three-dot menu: floor
  //    switching (parent scope, when onFloorChange is passed), zoom steps
  //    (onZoomChange), the 2D/3D reverse toggle and the edit switch. In
  //    live mode it floats top-right (single 28px button — the 3D back
  //    wall keeps that corner table-free); while EDITING it rides at the
  //    end of the hands-on toolbar so the 2D resize handles stay clear. ──
  const stepZoom = (z: number) => clampNum(Math.round(z * 100) / 100, ZOOM_MIN, ZOOM_MAX)
  const unassignedCount = tables.filter((t) => t.floorId == null).length
  const planOverflowMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-7 shrink-0 rounded-lg bg-card/95 shadow-sm backdrop-blur-sm"
          aria-label="Floor plan options"
          title="Floor plan options — floors, zoom, 2D/3D, edit"
        >
          <EllipsisVertical className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-[11px] font-semibold text-muted-foreground">
          {floor ? `${floor.outletName} · ${floor.name}` : 'Unassigned'} · {visible.length} tables
        </DropdownMenuLabel>
        {onFloorChange && floors.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {floors.map((f) => (
              <DropdownMenuItem key={f.id} onClick={() => onFloorChange(f.id)}>
                <span className="flex-1 truncate">{f.name}</span>
                {floorId === f.id && <Check className="size-3.5 text-emerald-600" />}
              </DropdownMenuItem>
            ))}
            {unassignedCount > 0 && (
              <DropdownMenuItem onClick={() => onFloorChange(null)}>
                <span className="flex-1 truncate">Unassigned ({unassignedCount})</span>
                {floorId === null && <Check className="size-3.5 text-emerald-600" />}
              </DropdownMenuItem>
            )}
          </>
        )}
        {onZoomChange && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => onZoomChange(stepZoom(zoom + ZOOM_STEP))}
              disabled={zoom >= ZOOM_MAX}
            >
              <ZoomIn className="size-4" />
              <span className="flex-1">Zoom in</span>
              <span className="text-[10px] tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => onZoomChange(stepZoom(zoom - ZOOM_STEP))}
              disabled={zoom <= ZOOM_MIN}
            >
              <ZoomOut className="size-4" />
              <span className="flex-1">Zoom out</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onZoomChange(1)} disabled={zoom === 1}>
              <Maximize className="size-4" />
              <span className="flex-1">Reset zoom</span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => pickDim(false)}>
          <Boxes className="size-4" />
          <span className="flex-1">3D floor view</span>
          {!dim2 && <Check className="size-3.5 text-emerald-600" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pickDim(true)}>
          <Grid2x2 className="size-4" />
          <span className="flex-1">2D flat view</span>
          {dim2 && <Check className="size-3.5 text-emerald-600" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={toggleEditing}
        >
          {editing
            ? <CheckCircle2 className="size-4 text-emerald-600" />
            : <Pencil className="size-4" />}
          <span className="flex-1">{editing ? 'Finish editing' : 'Edit floor'}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div
      ref={hostRef}
      className={cn('relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm', className)}
      role="group"
      aria-label={floor ? `${floor.name} — ${dim2 ? '2D' : '3D'} floor plan` : `Unassigned tables — ${dim2 ? '2D' : '3D'} floor plan`}
    >
      {/* ── overflow ⋯ + edit toolbar (user request) — the old always-on
          strip (floor breadcrumb pill · Edit Floor · 2D/3D buttons, plus
          the parent's floor chips + zoom row) is GONE: floor switching,
          zoom, 2D/3D and Edit Floor all live in ONE compact three-dot
          menu so the canvas takes the full height. EDIT mode still gets a
          slim hands-on toolbar (Add / Modify / Block / Duplicate /
          Remove / Done) with the ⋯ at its end. ── */}
      {editing ? (
        <div className="relative z-30 flex max-w-full flex-wrap items-center gap-1.5 border-b bg-card/95 px-2 py-1.5 backdrop-blur-sm">
          <span className="mr-auto max-w-[55%] truncate rounded-full border bg-background/85 px-2.5 py-1 text-[10px] font-medium text-muted-foreground shadow-sm">
            {floor ? `${floor.outletName} · ${floor.name} · ${visible.length} tables` : `Unassigned · ${visible.length} tables`}
          </span>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 rounded-lg bg-card px-2 text-[11px] font-semibold shadow-sm"
            onClick={() => setAddOpen(true)}
            disabled={busy}
            title="Add a table to this floor"
          >
            {busy ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3.5" />} Add Table
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 rounded-lg bg-card px-2 text-[11px] font-semibold shadow-sm disabled:opacity-40"
            disabled={!editSel || busy}
            onClick={() => editSel && setModifyOf(editSel)}
            title="Modify the selected table"
          >
            <Pencil className="size-3.5" /> Modify
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 rounded-lg bg-card px-2 text-[11px] font-semibold shadow-sm disabled:opacity-40"
            disabled={!editSel || busy}
            onClick={() => editSel && setBlocked(editSel, !selBlocked)}
            title={selBlocked ? 'Open the selected table again' : 'Block the selected table'}
          >
            {selBlocked ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <Ban className="size-3.5 text-rose-600" />}
            {selBlocked ? 'Unblock' : 'Block'}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 rounded-lg bg-card px-2 text-[11px] font-semibold shadow-sm disabled:opacity-40"
            disabled={!editSel || busy}
            onClick={() =>
              editSel && tableAction.mutate(
                { action: 'duplicate', id: editSel.id },
                {
                  onSuccess: () => toast.success(`Table ${editSel.number} duplicated`),
                  onError: (err: Error) => toast.error(err.message || 'Could not duplicate'),
                },
              )
            }
            title="Duplicate the selected table"
          >
            <Copy className="size-3.5" /> Duplicate
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 rounded-lg bg-card px-2 text-[11px] font-semibold text-rose-600 shadow-sm disabled:opacity-40"
            disabled={!editSel || busy}
            onClick={() => editSel && setRemoveOf(editSel)}
            title="Remove the selected table"
          >
            <Trash2 className="size-3.5" /> Remove
          </Button>
          <Button
            type="button"
            size="sm"
            variant={editing ? 'default' : 'outline'}
            className={cn(
              'h-7 gap-1 rounded-lg px-2 text-[11px] font-semibold shadow-sm',
              editing && 'bg-violet-600 text-white hover:bg-violet-700',
            )}
            onClick={toggleEditing}
            aria-pressed={editing}
            title={editing ? 'Finish editing the floor' : 'Edit the floor — add, move, block or remove tables (switches to the 2D canvas)'}
          >
            {editing ? <><CheckCircle2 className="size-3.5" /> Done</> : <><Pencil className="size-3.5" /> Edit Floor</>}
          </Button>
          {planOverflowMenu}
        </div>
      ) : (
        <div className="absolute right-2 top-2 z-30">
          {planOverflowMenu}
        </div>
      )}

      {/* ── the floor canvas — 2D (FloorMap) or 3D (tilted scene) ──
          The 2D branch (user request: the reverse toggle) renders the flat
          top-down FloorMap: live mode keeps the terminal's click flow, and
          the SAME edit toolbar above drives design mode (drag / resize /
          rotate handles), committing instantly through action 'layout'. */}
      {dim2 ? (
        <FloorMap
          className="min-h-0 flex-1"
          tables={tables}
          floors={floors}
          floorId={floorId}
          mode={editing ? 'design' : 'live'}
          selectedId={editing ? editSelId : selectedId}
          onTableClick={onTableClick}
          onTableDoubleClick={editing ? undefined : onTableDoubleClick}
          onSelectionChange={setEditSelId}
          onLayoutChange={editing ? commit2DLayout : undefined}
          zoom={dz}
          matchIds={matchIds}
          showFloorLabel={false}
        />
      ) : (
      <>
      {/* ── the 3D scene ──
          Scroll container (NO perspective here) → scene wrapper carries the
          perspective and IS the parent of the transformed world (perspective
          only reaches DIRECT children — an intermediate div would flatten
          the plane back to 2D, which is exactly the bug it prevents). The
          wrapper is sized to the FULL projected bounds: the perspective
          magnifies the plane's near edge by up to nearFactor(h), so a plain
          w×h×zoom box would clip the front of the room. */}
      <div
        ref={scrollerRef}
        className={cn(
          'min-h-0 w-full flex-1 overflow-auto [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border',
          // drag-to-pan affordance — the map reads as draggable
          panning ? 'cursor-grabbing' : !editing && 'cursor-grab',
        )}
        style={{ display: 'grid', placeContent: 'safe center' }}
        onPointerDown={onScrollerPointerDown}
        onPointerMove={onScrollerPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div
          className="relative"
          style={{
            width: sceneW,
            height: sceneH,
            perspective: `${Math.round(P_BASE * dz)}px`,
            perspectiveOrigin: '50% 26%',
          }}
        >
          {/* world — the tilted floor plane: grid + walls + probes + tables.
              Pivots around its FAR edge (top) so the floor falls toward the
              camera; horizontally centered on the TABLE CONTENT (the canvas
              minimum is 1200 wide and mostly empty — centering the canvas
              would park the tables off to one side). The margin math is
              scale-aware: the scale(dz) pivot is the DIV's own center, so
              the content-center offset is converted to unscaled units. */}
          <div
            className="absolute"
            style={{
              width: w,
              height: h,
              left: '50%',
              top: WORLD_TOP + worldTopShift,
              marginLeft: -w / 2 - (contentCX - w / 2) * dz,
              transform: `scale(${dz}) rotateX(${TILT_DEG}deg)`,
              transformStyle: 'preserve-3d',
              transformOrigin: '50% 0%',
              backgroundImage:
                'repeating-linear-gradient(0deg, var(--border) 0 1px, transparent 1px 20px), repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px 20px)',
              backgroundColor: 'color-mix(in oklab, var(--muted) 35%, var(--card))',
              borderRadius: 10,
              boxShadow: '0 0 0 1px var(--border)',
            }}
          >
              {/* un-projection probes — 0×0 dots at three plane anchors */}
              <div ref={probeO} className="absolute" style={{ left: 0, top: 0, width: 1, height: 1 }} aria-hidden />
              <div ref={probeX} className="absolute" style={{ left: 160, top: 0, width: 1, height: 1 }} aria-hidden />
              <div ref={probeY} className="absolute" style={{ left: 0, top: 160, width: 1, height: 1 }} aria-hidden />

              {/* back wall — stands UP from the floor's top edge (toward the
                  camera): rotateX(+90) maps the strip's +Y onto +Z, giving
                  the room a horizon line above the grid */}
              <div
                className="absolute left-0 right-0 top-0"
                style={{
                  height: WALL_H,
                  transformOrigin: 'top',
                  transform: 'rotateX(90deg)',
                  background: 'linear-gradient(to bottom, color-mix(in oklab, var(--muted) 72%, var(--card)), color-mix(in oklab, var(--muted) 88%, var(--muted-foreground)))',
                  borderBottom: '2px solid var(--border)',
                }}
                aria-hidden
              />
              {/* side wall — stands up from the LEFT edge toward the camera
                  (rotateY(-90) maps +X onto +Z) */}
              <div
                className="absolute bottom-0 left-0 top-0"
                style={{
                  width: WALL_H,
                  transformOrigin: 'left',
                  transform: 'rotateY(-90deg)',
                  background: 'linear-gradient(to right, color-mix(in oklab, var(--muted-foreground) 20%, var(--muted)), color-mix(in oklab, var(--muted-foreground) 6%, transparent))',
                  borderRight: '1px solid var(--border)',
                }}
                aria-hidden
              />

              {visible.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="rounded-xl border border-dashed bg-background/70 px-6 py-4 text-center text-xs text-muted-foreground">
                    {floorId === null
                      ? 'No unassigned tables — every table has a floor'
                      : 'No tables on this floor yet. ⋯ menu → Edit floor → Add Table.'}
                  </p>
                </div>
              )}

              {visible.map((raw) => {
                const t = effective(raw)
                const st = TABLE_STATUS_STYLES[t.status]
                const sel = editing ? editSelId === t.id : selectedId === t.id
                const dimmed = matchIds != null && !matchIds.has(t.id)
                const dragging = gesture != null && gesture.id === t.id && gesture.moved
                const order = t.openOrder
                const compact = t.width < 80
                // chairs around the table — the seating ring
                const chairs = Math.min(t.seats, 12)
                const rx = t.width / 2 + CHAIR_RING
                const ry = t.height / 2 + CHAIR_RING
                return (
                  <div
                    key={t.id}
                    data-table-node
                    role="button"
                    tabIndex={0}
                    aria-label={
                      `Table ${t.number}${t.name ? ` ${t.name}` : ''}, ${TABLE_STATUS_META[t.status].label}, ${t.seats} seats`
                      + (t.zone ? `, zone ${t.zone}` : '')
                      + (order ? `, occupied ${minsLabel(elapsedMins(order.openedAt))}` : '')
                      + (editing ? '. Drag to move; double-tap to modify' : '')
                    }
                    className={cn(
                      'absolute select-none outline-none transition-opacity',
                      editing ? 'cursor-grab' : 'cursor-pointer',
                      dragging && 'cursor-grabbing',
                      dimmed && 'opacity-30',
                    )}
                    style={{
                      left: t.x,
                      top: t.y,
                      width: t.width,
                      height: t.height,
                      transformStyle: 'preserve-3d',
                      transform: `rotate(${t.rotation}deg)`,
                    }}
                    onPointerDown={(e) => beginDrag(t, e)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={() => setGesture(null)}
                    onClick={() => {
                      if (editing) { setEditSelId(t.id); return }
                      onTableClick?.(t)
                    }}
                    onDoubleClick={() => {
                      if (editing) { setModifyOf(t); return }
                      onTableDoubleClick?.(t)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (editing) setEditSelId(t.id)
                        else onTableClick?.(t)
                      }
                    }}
                  >
                    {/* ground shadow — soft ellipse under the whole set */}
                    <div
                      className={cn('absolute rounded-[50%] bg-black/25 blur-[3px]', SHAPE_RADIUS[t.shape] !== 'rounded-full' && 'rounded-lg')}
                      style={{ left: '4%', top: '16%', width: '92%', height: '86%' }}
                      aria-hidden
                    />
                    {/* the chairs — cubes on a ring around the top; each
                        carries its own side shadow so they read as stools */}
                    {Array.from({ length: chairs }).map((_, i) => {
                      const ang = (i / chairs) * Math.PI * 2 - Math.PI / 2
                      const cxp = t.width / 2 + Math.cos(ang) * rx - CHAIR_SIZE / 2
                      const cyp = t.height / 2 + Math.sin(ang) * ry - CHAIR_SIZE / 2
                      const occupiedSeat = order != null && order.guestCount > i
                      return (
                        <div
                          key={i}
                          className={cn(
                            'absolute rounded-[6px] border-2',
                            occupiedSeat
                              ? 'border-amber-600 bg-amber-400'
                              : 'border-muted-foreground/55 bg-muted-foreground/45',
                          )}
                          style={{
                            left: cxp,
                            top: cyp,
                            width: CHAIR_SIZE,
                            height: CHAIR_SIZE,
                            transform: `translateZ(${CHAIR_Z}px)`,
                            boxShadow: '0 4px 0 rgba(0,0,0,0.25)',
                          }}
                          aria-hidden
                        />
                      )
                    })}
                    {/* table TOP — the raised surface. A solid card base + a
                        status tint layer keeps the number readable at any zoom,
                        while the stacked box-shadow renders the table's
                        thickness + a ground shadow at the tilt angle. */}
                    <div
                      className={cn(
                        'absolute inset-0 overflow-hidden border-2',
                        SHAPE_RADIUS[t.shape],
                        st.border,
                        'bg-card',
                        t.status === 'occupied' && !editing && 'animate-pulse-slow',
                      )}
                      style={{
                        transform: `translateZ(${TABLE_Z + (sel ? 4 : 0)}px)`,
                        boxShadow: '0 5px 0 rgba(0,0,0,0.26), 0 16px 20px rgba(0,0,0,0.20)',
                        transition: 'transform .15s ease',
                      }}
                    >
                      <div className={cn('absolute inset-0', SHAPE_RADIUS[t.shape], st.fill)} aria-hidden />
                      {sel && <div className="absolute inset-0 ring-2 ring-primary ring-inset" aria-hidden />}
                      <div className="relative flex h-full w-full flex-col items-center justify-center gap-0.5 text-center">
                        <span className={cn('font-bold leading-none text-foreground', compact ? 'text-sm' : 'text-2xl')}>{t.number}</span>
                        {!compact && (
                          <span className={cn('flex items-center gap-1 text-[10px] font-semibold leading-none', st.text)}>
                            {t.seats} seats
                          </span>
                        )}
                      </div>
                    </div>
                    {/* billboard — status caption floating over non-open tables
                        (counter-rotated so it always faces the camera) */}
                    {(order != null || t.status === 'blocked' || t.status === 'reserved' || t.status === 'out_of_order') && (
                      <div
                        className="absolute left-1/2 top-0 whitespace-nowrap"
                        style={{
                          transform: `translateZ(${TABLE_Z + 26}px) translateX(-50%) rotateX(-${TILT_DEG}deg)`,
                        }}
                        aria-hidden
                      >
                        {order != null ? (
                          <span className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold shadow-sm',
                            'border-amber-300 bg-amber-50/95 text-amber-800 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-300',
                          )}>
                            {/* Admin Display → Guest names on tables — masked
                                on shared screens when the toggle is off */}
                            {showGuestNames ? (order.guestName ?? 'Guest') : 'Seated'} · {minsLabel(elapsedMins(order.openedAt))}
                          </span>
                        ) : t.status === 'blocked' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50/95 px-2 py-0.5 text-[9px] font-bold text-rose-700 shadow-sm dark:border-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
                            <Ban className="size-2.5" /> BLOCKED
                          </span>
                        ) : t.status === 'out_of_order' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50/95 px-2 py-0.5 text-[9px] font-bold text-sky-700 shadow-sm dark:border-sky-700 dark:bg-sky-950/80 dark:text-sky-300">
                            MAINTENANCE
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50/95 px-2 py-0.5 text-[9px] font-bold text-violet-700 shadow-sm dark:border-violet-700 dark:bg-violet-950/80 dark:text-violet-300">
                            RESERVED
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
          </div>
        </div>
      </div>
      </>
      )}

      {/* edit-mode hint */}
      {editing && (
        <span className="pointer-events-none absolute bottom-2 left-2 z-20 rounded-full border border-violet-300 bg-violet-50/90 px-2.5 py-1 text-[10px] font-semibold text-violet-700 shadow-sm backdrop-blur-sm dark:border-violet-700 dark:bg-violet-950/80 dark:text-violet-300">
          {dim2
            ? 'Drag a table to move it · corner handle resizes · top handle rotates · double-click modifies'
            : 'Grab a table card and drag it · double-tap to modify (2D view gives precise handles)'}
        </span>
      )}

      {/* ── Add Table dialog ── */}
      <AddTableDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        defaultNumber={nextTableNumber(tables, tables[0]?.outletId ?? floor?.outletId ?? '')}
        floorTables={visible}
        busy={busy}
        onSubmit={(payload) =>
          tableAction.mutate(
            {
              action: 'create',
              // outlet-wise (user request): new tables attach to the outlet
              // being viewed — taken from a sibling table, else the floor's
              // own outlet, so an EMPTY floor still lands in the right outlet
              outletId: tables[0]?.outletId ?? floor?.outletId,
              floorId: floorId ?? undefined,
              number: payload.number,
              seats: payload.seats,
              shape: payload.shape,
              zone: payload.zone || null,
              x: findFreeSpot(visible, 110, 110).x,
              y: findFreeSpot(visible, 110, 110).y,
            },
            {
              onSuccess: () => { toast.success(`Table ${payload.number} added`); setAddOpen(false) },
              onError: (err: Error) => toast.error(err.message || 'Could not add the table'),
            },
          )
        }
      />

      {/* ── Modify dialog ── */}
      <ModifyTableDialog
        open={modifyOf != null}
        onOpenChange={(v) => { if (!v) setModifyOf(null) }}
        table={modifyOf}
        busy={busy}
        onSubmit={(payload) => {
          if (!modifyOf) return
          tableAction.mutate(
            {
              action: 'update',
              id: modifyOf.id,
              number: payload.number,
              seats: payload.seats,
              shape: payload.shape,
              zone: payload.zone || null,
            },
            {
              onSuccess: () => { toast.success(`Table ${payload.number} updated`); setModifyOf(null) },
              onError: (err: Error) => toast.error(err.message || 'Could not update the table'),
            },
          )
        }}
      />

      {/* ── Remove confirm ── */}
      <AlertDialog open={removeOf != null} onOpenChange={(v) => { if (!v) setRemoveOf(null) }}>
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-rose-500" /> Remove Table {removeOf?.number}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              The table leaves this floor permanently. Tables with a running ticket cannot be removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="h-8 text-xs">Keep table</AlertDialogCancel>
            <AlertDialogAction
              className="h-8 gap-1.5 bg-rose-600 text-xs text-white hover:bg-rose-700"
              onClick={() => {
                if (!removeOf) return
                tableAction.mutate(
                  { action: 'delete', ids: [removeOf.id] },
                  {
                    onSuccess: () => { toast.success(`Table ${removeOf.number} removed`); setRemoveOf(null) },
                    onError: (err: Error) => toast.error(err.message || 'Could not remove the table'),
                  },
                )
              }}
            >
              <Trash2 className="size-3.5" /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Add / Modify dialogs
// ─────────────────────────────────────────────────────────────────

interface TableFormPayload {
  number: number
  seats: number
  shape: TableShape
  zone: string
}

function AddTableDialog({
  open, onOpenChange, defaultNumber, busy, onSubmit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  defaultNumber: number
  floorTables: PosTableDTO[]
  busy: boolean
  onSubmit: (p: TableFormPayload) => void
}) {
  const [number, setNumber] = React.useState(String(defaultNumber))
  const [seats, setSeats] = React.useState('4')
  const [shape, setShape] = React.useState<TableShape>('square')
  const [zone, setZone] = React.useState('')
  const [numErr, setNumErr] = React.useState<string>()

  React.useEffect(() => {
    if (open) {
      setNumber(String(defaultNumber))
      setSeats('4')
      setShape('square')
      setZone('')
      setNumErr(undefined)
    }
  }, [open, defaultNumber])

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const n = Number(number)
    if (!Number.isInteger(n) || n < 1) {
      setNumErr('Enter a table number (1 or higher)')
      jumpToInvalidFields()
      return
    }
    onSubmit({ number: n, seats: Math.max(1, Math.floor(Number(seats) || 4)), shape, zone: zone.trim() })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Plus className="size-4 text-violet-600" /> Add Table
          </DialogTitle>
          <DialogDescription className="text-xs">
            A new table is placed on this floor at a free spot.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="t3d-add-number" className="text-xs">Table number <span className="text-rose-500">*</span></Label>
              <Input
                id="t3d-add-number"
                value={number}
                onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); if (numErr) setNumErr(undefined) }}
                inputMode="numeric"
                aria-invalid={numErr ? true : undefined}
                aria-describedby={numErr ? 't3d-add-number-err' : undefined}
                placeholder="No."
                className="h-9 text-xs"
              />
              {numErr && <FieldError id="t3d-add-number-err">{numErr}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t3d-add-seats" className="text-xs">Seats</Label>
              <Input
                id="t3d-add-seats"
                value={seats}
                onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))}
                inputMode="numeric"
                placeholder="4"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Shape</Label>
              <Select value={shape} onValueChange={(v) => setShape(v as TableShape)}>
                <SelectTrigger className="h-9 text-xs" aria-label="Table shape"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHAPE_OPTIONS.map((s) => (
                    <SelectItem key={s.id} value={s.id} className="text-xs">{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t3d-add-zone" className="text-xs">Zone</Label>
              <Input
                id="t3d-add-zone"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="Terrace, VIP…"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" size="sm" className="gap-1.5 bg-violet-600 text-white hover:bg-violet-700" disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add Table
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ModifyTableDialog({
  open, onOpenChange, table, busy, onSubmit,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  table: PosTableDTO | null
  busy: boolean
  onSubmit: (p: TableFormPayload) => void
}) {
  const [number, setNumber] = React.useState('')
  const [seats, setSeats] = React.useState('4')
  const [shape, setShape] = React.useState<TableShape>('square')
  const [zone, setZone] = React.useState('')
  const [numErr, setNumErr] = React.useState<string>()

  React.useEffect(() => {
    if (open && table) {
      setNumber(String(table.number))
      setSeats(String(table.seats))
      setShape(table.shape)
      setZone(table.zone ?? '')
      setNumErr(undefined)
    }
  }, [open, table])

  if (!table) return null

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const n = Number(number)
    if (!Number.isInteger(n) || n < 1) {
      setNumErr('Enter a table number (1 or higher)')
      jumpToInvalidFields()
      return
    }
    onSubmit({ number: n, seats: Math.max(1, Math.floor(Number(seats) || table.seats)), shape, zone: zone.trim() })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Pencil className="size-4 text-violet-600" /> Modify Table {table.number}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {TABLE_STATUS_META[table.status].label} · {table.seats} seats{table.zone ? ` · ${table.zone}` : ''}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="t3d-mod-number" className="text-xs">Table number <span className="text-rose-500">*</span></Label>
              <Input
                id="t3d-mod-number"
                value={number}
                onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); if (numErr) setNumErr(undefined) }}
                inputMode="numeric"
                aria-invalid={numErr ? true : undefined}
                aria-describedby={numErr ? 't3d-mod-number-err' : undefined}
                placeholder="No."
                className="h-9 text-xs"
              />
              {numErr && <FieldError id="t3d-mod-number-err">{numErr}</FieldError>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t3d-mod-seats" className="text-xs">Seats</Label>
              <Input
                id="t3d-mod-seats"
                value={seats}
                onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))}
                inputMode="numeric"
                placeholder="4"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Shape</Label>
              <Select value={shape} onValueChange={(v) => setShape(v as TableShape)}>
                <SelectTrigger className="h-9 text-xs" aria-label="Table shape"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHAPE_OPTIONS.map((s) => (
                    <SelectItem key={s.id} value={s.id} className="text-xs">{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t3d-mod-zone" className="text-xs">Zone</Label>
              <Input
                id="t3d-mod-zone"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="Terrace, VIP…"
                className="h-9 text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" size="sm" className="gap-1.5 bg-violet-600 text-white hover:bg-violet-700" disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
