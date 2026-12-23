'use client'

/**
 * FloorMap — the shared floor-plan canvas used by the Floor Designer, the
 * Live Floor view AND (future) the POS terminal table picker.
 *
 * ── ARCHITECTURE (read before extending) ─────────────────────────────────
 * FloorMap is a CONTROLLED presentational component: no data fetching, no
 * mutations, no query awareness. The parent owns the data and passes every
 * table (FloorMap filters by `floorId` itself — a string renders that
 * floor's tables, `null` renders the unassigned pool).
 *
 * Geometry gestures (drag-to-move, resize, rotate) live INSIDE FloorMap
 * because only it knows the canvas rect + zoom needed for pointer→canvas
 * math. The gesture is transient: while active, FloorMap renders an
 * override for the touched table; on release it calls
 * `onLayoutChange(changedTables)` with the committed geometry and the
 * PARENT merges that into its own state (e.g. marks the ids dirty for the
 * designer's "Save layout" button). ESC cancels an active gesture.
 *
 * Selection is fully controlled via `selectedId` / `onSelectionChange`.
 *
 * `mode='live'` is read-only: no drag handles, plain click / double-click
 * (`onTableClick` / `onTableDoubleClick`). The terminal should mount it as:
 *   <FloorMap mode="live" tables={tables} floors={floors} floorId={fid}
 *             selectedId={selected} onTableClick={(t) => openTicket(t)} />
 * plus `matchIds` to dim tables that do not match a search.
 *
 * `mode='design'` adds: drag anywhere on a table to move (10px snap),
 * bottom-right handle to resize (40–400, 10px snap), top handle to rotate
 * (15° snap), empty-space click clears selection, double-click opens the
 * edit dialog (`onTableDoubleClick`).
 *
 * ── DRAG-TO-PAN (user request: "mouse drag moving are not working in
 * floor plan map") — dragging the canvas with the MOUSE pans the map:
 * pointerdown anywhere the gesture isn't claimed (a design-mode table
 * claims it via stopPropagation) arms a pan; once the pointer moves past
 * a 4px threshold the scroller captures the pointer and follows the
 * cursor (scrollLeft/Top = start − delta). The threshold keeps a plain
 * CLICK intact — capture is only taken for real drags, so table taps
 * (live mode) and empty-space selection clears (design mode) still fire.
 * Touch is left to the native overflow scrolling (touch-action stays
 * auto), so only mouse pointers arm the pan.
 *
 * `onTablePointerDown` is a notification hook fired before the internal
 * gesture starts — parents can use it for e.g. analytics or custom focus.
 *
 * Keyboard: table nodes are focusable buttons; Enter/Space trigger the click
 * path. Arrow-nudge and Delete are handled by the DESIGNER (window level),
 * not here — FloorMap never mutates data so it has nothing to nudge.
 */

import * as React from 'react'
import { Armchair, RotateCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  TABLE_STATUS_META,
  type PosFloorDTO,
  type PosTableDTO,
  type TableShape,
  type TableStatus,
} from '@/lib/pos-admin-types'
import {
  canvasSize, clampNum, elapsedMins, minsLabel, snapTo, tablesOfFloor,
} from './floor-manager-data'

// ─────────────────────────────────────────────────────────────────
// Status → tailwind tokens (mirrors TABLE_STATUS_META colors)
// ─────────────────────────────────────────────────────────────────

export const TABLE_STATUS_STYLES: Record<TableStatus, { border: string; fill: string; dot: string; text: string }> = {
  available: {
    border: 'border-emerald-500 dark:border-emerald-400',
    fill: 'bg-emerald-500/10 dark:bg-emerald-500/15',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-300',
  },
  occupied: {
    border: 'border-amber-500 dark:border-amber-400',
    fill: 'bg-amber-500/10 dark:bg-amber-500/15',
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-300',
  },
  reserved: {
    border: 'border-violet-500 dark:border-violet-400',
    fill: 'bg-violet-500/10 dark:bg-violet-500/15',
    dot: 'bg-violet-500',
    text: 'text-violet-700 dark:text-violet-300',
  },
  blocked: {
    border: 'border-rose-500 dark:border-rose-400',
    fill: 'bg-rose-500/10 dark:bg-rose-500/15',
    dot: 'bg-rose-500',
    text: 'text-rose-700 dark:text-rose-300',
  },
  dirty: {
    border: 'border-slate-400 dark:border-slate-500',
    fill: 'bg-slate-400/10 dark:bg-slate-500/15',
    dot: 'bg-slate-400',
    text: 'text-slate-600 dark:text-slate-300',
  },
  out_of_order: {
    border: 'border-sky-500 dark:border-sky-400',
    fill: 'bg-sky-500/10 dark:bg-sky-500/15',
    dot: 'bg-sky-500',
    text: 'text-sky-700 dark:text-sky-300',
  },
}

export const STATUS_ORDER: TableStatus[] = ['available', 'occupied', 'reserved', 'blocked', 'dirty', 'out_of_order']

const SHAPE_CLASS: Record<TableShape, string> = {
  square: 'rounded-lg',
  round: 'rounded-full',
  rect: 'rounded-md',
}

/** Faint 20px grid, drawn with the theme border token (adapts to dark mode). */
const GRID_BG =
  'repeating-linear-gradient(0deg, var(--border) 0 1px, transparent 1px 20px), repeating-linear-gradient(90deg, var(--border) 0 1px, transparent 1px 20px)'

// ─────────────────────────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────────────────────────

export interface FloorMapProps {
  tables: PosTableDTO[]
  floors: PosFloorDTO[]
  /** Floor to render; null renders the unassigned pool. */
  floorId: string | null
  mode: 'design' | 'live'
  selectedId?: string | null
  onTableClick?: (t: PosTableDTO) => void
  onTableDoubleClick?: (t: PosTableDTO) => void
  onTablePointerDown?: (t: PosTableDTO, e: React.PointerEvent) => void
  onSelectionChange?: (id: string | null) => void
  /** design mode — committed drag / resize / rotate results. */
  onLayoutChange?: (changed: PosTableDTO[]) => void
  zoom?: number
  /** live mode — when set, tables NOT in the set render dimmed (search). */
  matchIds?: Set<string> | null
  /** pinned floor-label pill (top-left). The POS terminal's 2D branch hides
   *  it (user request: the strip is gone — the floor name lives in the
   *  plan's ⋯ menu); the designer / live views keep it. */
  showFloorLabel?: boolean
  className?: string
}

type Gesture =
  | { kind: 'move'; id: string; pointerId: number; startClientX: number; startClientY: number; origX: number; origY: number; x: number; y: number; moved: boolean }
  | { kind: 'resize'; id: string; pointerId: number; startClientX: number; startClientY: number; origW: number; origH: number; origRotation: number; width: number; height: number; moved: boolean }
  | { kind: 'rotate'; id: string; pointerId: number; centerX: number; centerY: number; startAngle: number; origRotation: number; rotation: number; moved: boolean }

export function FloorMap({
  tables,
  floors,
  floorId,
  mode,
  selectedId = null,
  onTableClick,
  onTableDoubleClick,
  onTablePointerDown,
  onSelectionChange,
  onLayoutChange,
  zoom = 1,
  matchIds = null,
  showFloorLabel = true,
  className,
}: FloorMapProps) {
  const [gesture, setGesture] = React.useState<Gesture | null>(null)
  // 30s tick keeps occupied timers fresh without waiting for a data refetch
  const [, setTick] = React.useState(0)

  // ── drag-to-pan state — see the header comment. `captured` flips once
  // the 4px threshold passes; before that the gesture is "armed" and a
  // release is a clean click (no pointer capture was taken, so the
  // browser still fires the click on the original target). ──
  const panRef = React.useRef<{
    id: number; startX: number; startY: number; scrollLeft: number; scrollTop: number; captured: boolean
  } | null>(null)
  const [panning, setPanning] = React.useState(false)

  const visible = React.useMemo(() => tablesOfFloor(tables, floorId), [tables, floorId])
  const floor = floorId === null ? null : floors.find((f) => f.id === floorId) ?? null
  const { w, h } = React.useMemo(() => canvasSize(visible), [visible])

  const hasOccupied = visible.some((t) => t.openOrder != null)
  React.useEffect(() => {
    if (!hasOccupied) return
    const t = setInterval(() => setTick((x) => x + 1), 30000)
    return () => clearInterval(t)
  }, [hasOccupied])

  // ESC cancels the active gesture (visual revert — nothing was committed)
  React.useEffect(() => {
    if (!gesture) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setGesture(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [gesture])

  /** Effective geometry for a table (gesture override while dragging it). */
  function effective(t: PosTableDTO): PosTableDTO {
    if (!gesture || gesture.id !== t.id) return t
    if (gesture.kind === 'move') return { ...t, x: gesture.x, y: gesture.y }
    if (gesture.kind === 'resize') return { ...t, width: gesture.width, height: gesture.height }
    return { ...t, rotation: gesture.rotation }
  }

  // ── gesture plumbing (design mode only) ──
  function beginMove(t: PosTableDTO, e: React.PointerEvent<HTMLDivElement>) {
    if (mode !== 'design' || e.button !== 0) return
    onTablePointerDown?.(t, e)
    onSelectionChange?.(t.id)
    e.currentTarget.setPointerCapture(e.pointerId)
    setGesture({
      kind: 'move', id: t.id, pointerId: e.pointerId,
      startClientX: e.clientX, startClientY: e.clientY,
      origX: t.x, origY: t.y, x: t.x, y: t.y, moved: false,
    })
  }

  function moveMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'move' || e.pointerId !== gesture.pointerId) return
    const dx = (e.clientX - gesture.startClientX) / zoom
    const dy = (e.clientY - gesture.startClientY) / zoom
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < 3 / zoom) return
    setGesture({
      ...gesture,
      x: clampNum(snapTo(gesture.origX + dx), 0, 10000),
      y: clampNum(snapTo(gesture.origY + dy), 0, 10000),
      moved: true,
    })
  }

  function endMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'move' || e.pointerId !== gesture.pointerId) return
    if (gesture.moved) {
      const t = tables.find((x) => x.id === gesture.id)
      if (t) onLayoutChange?.([{ ...t, x: gesture.x, y: gesture.y }])
    }
    setGesture(null)
  }

  function beginResize(t: PosTableDTO, e: React.PointerEvent<HTMLDivElement>) {
    if (mode !== 'design' || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    onSelectionChange?.(t.id)
    e.currentTarget.setPointerCapture(e.pointerId)
    setGesture({
      kind: 'resize', id: t.id, pointerId: e.pointerId,
      startClientX: e.clientX, startClientY: e.clientY,
      origW: t.width, origH: t.height, origRotation: t.rotation,
      width: t.width, height: t.height, moved: false,
    })
  }

  function moveResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'resize' || e.pointerId !== gesture.pointerId) return
    const dx = (e.clientX - gesture.startClientX) / zoom
    const dy = (e.clientY - gesture.startClientY) / zoom
    // handle deltas arrive in canvas space — rotate them into table space
    const rad = (gesture.origRotation * Math.PI) / 180
    const localDx = dx * Math.cos(rad) + dy * Math.sin(rad)
    const localDy = -dx * Math.sin(rad) + dy * Math.cos(rad)
    const width = clampNum(snapTo(gesture.origW + localDx), 40, 400)
    const height = clampNum(snapTo(gesture.origH + localDy), 40, 400)
    if (width === gesture.width && height === gesture.height) return
    setGesture({ ...gesture, width, height, moved: true })
  }

  function endResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'resize' || e.pointerId !== gesture.pointerId) return
    if (gesture.moved) {
      const t = tables.find((x) => x.id === gesture.id)
      if (t) onLayoutChange?.([{ ...t, width: gesture.width, height: gesture.height }])
    }
    setGesture(null)
  }

  function beginRotate(t: PosTableDTO, e: React.PointerEvent<HTMLDivElement>) {
    if (mode !== 'design' || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    onSelectionChange?.(t.id)
    const node = e.currentTarget.closest('[data-table-node]') as HTMLElement | null
    const rect = node?.getBoundingClientRect()
    // rotation pivot = table center (bbox center is rotation-invariant)
    const centerX = rect ? rect.left + rect.width / 2 : e.clientX
    const centerY = rect ? rect.top + rect.height / 2 : e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
    setGesture({
      kind: 'rotate', id: t.id, pointerId: e.pointerId,
      centerX, centerY,
      startAngle: (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI,
      origRotation: t.rotation, rotation: t.rotation, moved: false,
    })
  }

  function moveRotate(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'rotate' || e.pointerId !== gesture.pointerId) return
    const angle = (Math.atan2(e.clientY - gesture.centerY, e.clientX - gesture.centerX) * 180) / Math.PI
    let rotation = snapTo(gesture.origRotation + (angle - gesture.startAngle), 15)
    rotation = ((rotation % 360) + 360) % 360
    if (rotation === gesture.rotation) return
    setGesture({ ...gesture, rotation, moved: true })
  }

  function endRotate(e: React.PointerEvent<HTMLDivElement>) {
    if (!gesture || gesture.kind !== 'rotate' || e.pointerId !== gesture.pointerId) return
    if (gesture.moved) {
      const t = tables.find((x) => x.id === gesture.id)
      if (t) onLayoutChange?.([{ ...t, rotation: gesture.rotation }])
    }
    setGesture(null)
  }

  function cancelGesture(e: React.PointerEvent) {
    if (gesture && e.pointerId === gesture.pointerId) setGesture(null)
  }

  // ── drag-to-pan handlers (mouse only; see header) ──
  function onScrollerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // design-mode tables/handles claim the pointer themselves (their own
    // handlers stopPropagation) — this only fires on unclaimed ground:
    // live-mode tables, empty canvas, walls. Pan from anywhere is the
    // natural map behaviour; the threshold keeps clicks working.
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const sc = e.currentTarget
    // nothing to pan when the canvas fits the viewport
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
      // threshold gate — a click/ tap never becomes a pan
      if (Math.abs(e.clientX - pan.startX) + Math.abs(e.clientY - pan.startY) < 4) return
      // real drag: capture the pointer so the pan follows the cursor even
      // outside the canvas, and (side effect) the trailing click lands on
      // the scroller instead of a table — drag ≠ tap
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

  // empty-space click clears the selection (design mode)
  function onCanvasPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (mode !== 'design') return
    if (e.target instanceof Element && e.target.closest('[data-table-node],[data-table-handle]')) return
    onSelectionChange?.(null)
  }

  return (
    <div className={cn('relative overflow-hidden rounded-2xl border bg-card shadow-sm', className)}>
      <div
        className={cn(
          'absolute inset-0 overflow-auto [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent]',
          '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border',
          // drag-to-pan affordance — the canvas reads as a draggable map
          !panning && 'cursor-grab',
          panning && 'cursor-grabbing',
        )}
        style={{ display: 'grid', placeContent: 'safe center' }}
        onPointerDown={(e) => { onScrollerPointerDown(e); onCanvasPointerDown(e) }}
        onPointerMove={onScrollerPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div className="relative" style={{ width: w * zoom, height: h * zoom }}>
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{ width: w, height: h, transform: `scale(${zoom})`, backgroundImage: GRID_BG }}
            role="group"
            aria-label={floor ? `${floor.name} floor plan` : 'Unassigned tables'}
          >
            {visible.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center">
                <p className="rounded-xl border border-dashed bg-background/70 px-6 py-4 text-center text-xs text-muted-foreground">
                  {floorId === null
                    ? 'No unassigned tables — every table has a floor'
                    : 'No tables on this floor yet. Add a table or place one from the unassigned pool.'}
                </p>
              </div>
            )}

          {visible.map((raw) => {
            const t = effective(raw)
            const st = TABLE_STATUS_STYLES[t.status]
            const selected = selectedId === t.id
            const dimmed = matchIds != null && !matchIds.has(t.id)
            const compact = t.width < 70 || t.height < 60
            const showMeta = t.width >= 100 && t.height >= 80
            const order = t.openOrder
            const dragging = gesture != null && gesture.id === t.id && gesture.moved

            return (
              <div
                key={t.id}
                data-table-node
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={
                  `Table ${t.number}${t.name ? ` ${t.name}` : ''}, ${TABLE_STATUS_META[t.status].label}, ${t.seats} seats`
                  + (t.zone ? `, zone ${t.zone}` : '')
                  + (order ? `, occupied ${minsLabel(elapsedMins(order.openedAt))}` : '')
                }
                className={cn(
                  'absolute touch-none select-none border-2 transition-shadow',
                  SHAPE_CLASS[t.shape],
                  st.border, st.fill,
                  mode === 'design' ? 'cursor-grab focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary' : 'cursor-pointer hover:shadow-md',
                  selected && 'z-10 ring-2 ring-primary ring-offset-2 ring-offset-card',
                  dragging && 'cursor-grabbing shadow-lg',
                  dimmed && 'opacity-30',
                )}
                style={{ left: t.x, top: t.y, width: t.width, height: t.height, transform: `rotate(${t.rotation}deg)` }}
                onPointerDown={(e) => {
                  if (mode === 'design') {
                    e.stopPropagation()
                    beginMove(t, e)
                  }
                }}
                onPointerMove={moveMove}
                onPointerUp={endMove}
                onPointerCancel={cancelGesture}
                onClick={() => {
                  if (mode === 'live') onTableClick?.(t)
                }}
                onDoubleClick={() => onTableDoubleClick?.(t)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    if (mode === 'live') onTableClick?.(t)
                    else onTableDoubleClick?.(t)
                  }
                }}
              >
                {/* status dot */}
                <span
                  className={cn('absolute right-1.5 top-1.5 size-2 rounded-full', st.dot, t.status === 'occupied' && mode === 'live' && 'animate-pulse')}
                  aria-hidden
                />

                <div className="flex h-full w-full select-none flex-col items-center justify-center gap-0.5 overflow-hidden p-1 text-center">
                  <span className={cn('font-bold leading-none', compact ? 'text-xs' : 'text-lg')}>{t.number}</span>
                  {!compact && (
                    <span className={cn('flex items-center gap-0.5 leading-none', st.text, compact ? 'text-[8px]' : 'text-[10px]')}>
                      <Armchair className="size-2.5" aria-hidden />
                      {t.seats}
                    </span>
                  )}
                  {showMeta && (t.name || t.zone) && (
                    <span className="max-w-full truncate text-[9px] leading-tight text-muted-foreground">
                      {t.name ?? t.zone}
                    </span>
                  )}
                  {showMeta && order && (
                    <span className="flex min-w-0 flex-col items-center gap-0 leading-tight">
                      <span className="max-w-full truncate text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                        {order.guestName ?? 'Guest'}
                      </span>
                      <span className="text-[9px] tabular-nums text-amber-700/80 dark:text-amber-300/80">
                        {minsLabel(elapsedMins(order.openedAt))}
                      </span>
                    </span>
                  )}
                </div>

                {mode === 'design' && selected && (
                  <>
                    <div
                      data-table-handle
                      role="separator"
                      aria-label={`Resize table ${t.number}`}
                      className="absolute bottom-0 right-0 size-3 cursor-nwse-resize rounded-tl-md border-b-2 border-r-2 border-primary/70 bg-primary/60"
                      onPointerDown={(e) => beginResize(t, e)}
                      onPointerMove={moveResize}
                      onPointerUp={endResize}
                      onPointerCancel={cancelGesture}
                    />
                    <div
                      data-table-handle
                      role="separator"
                      aria-label={`Rotate table ${t.number}`}
                      className="absolute -top-3 left-1/2 flex size-5 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-primary/70 bg-primary text-primary-foreground shadow-sm"
                      onPointerDown={(e) => beginRotate(t, e)}
                      onPointerMove={moveRotate}
                      onPointerUp={endRotate}
                      onPointerCancel={cancelGesture}
                    >
                      <RotateCw className="size-3" aria-hidden />
                    </div>
                  </>
                )}
              </div>
            )
          })}
          </div>
        </div>
      </div>

      {/* pinned floor label (floats above the scrolled canvas) — optional:
          hidden where the parent carries the floor name in its own ⋯ menu */}
      {showFloorLabel && (
        <span className="pointer-events-none absolute left-2 top-2 z-20 max-w-[70%] truncate rounded-full border bg-background/85 px-2.5 py-1 text-[10px] font-medium text-muted-foreground shadow-sm backdrop-blur-sm">
          {floor ? `${floor.outletName} · ${floor.name} · ${visible.length} tables` : `Unassigned · ${visible.length} tables`}
        </span>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Shared status legend (designer + live view)
// ─────────────────────────────────────────────────────────────────

export function StatusLegend({
  counts,
  className,
}: {
  counts?: Partial<Record<TableStatus, number>>
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)} role="list" aria-label="Table status legend">
      {STATUS_ORDER.map((s) => (
        <span key={s} className="flex items-center gap-1.5 text-[11px] text-muted-foreground" role="listitem">
          <span className={cn('size-2 shrink-0 rounded-full', TABLE_STATUS_STYLES[s].dot)} aria-hidden />
          {TABLE_STATUS_META[s].label}
          {counts ? <span className="font-semibold tabular-nums text-foreground">{counts[s] ?? 0}</span> : null}
        </span>
      ))}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// Shared zoom controls (− / % / +, 40%–150%, click % to reset)
// ─────────────────────────────────────────────────────────────────

export const ZOOM_MIN = 0.4
export const ZOOM_MAX = 1.5
export const ZOOM_STEP = 0.1

export function ZoomControls({
  zoom,
  onChange,
  className,
}: {
  zoom: number
  onChange: (z: number) => void
  className?: string
}) {
  const clampZoom = (z: number) => clampNum(Math.round(z * 100) / 100, ZOOM_MIN, ZOOM_MAX)
  return (
    <div className={cn('inline-flex items-center overflow-hidden rounded-lg border', className)} role="group" aria-label="Canvas zoom">
      <button
        type="button"
        className="flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
        onClick={() => onChange(clampZoom(zoom - ZOOM_STEP))}
        disabled={zoom <= ZOOM_MIN}
        aria-label="Zoom out"
      >
        <span className="text-sm leading-none font-semibold" aria-hidden>−</span>
      </button>
      <button
        type="button"
        className="flex h-7 min-w-11 items-center justify-center border-x px-1.5 text-[11px] font-semibold tabular-nums text-foreground transition-colors hover:bg-muted"
        onClick={() => onChange(1)}
        aria-label="Reset zoom to 100 percent"
        title="Reset zoom"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        className="flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
        onClick={() => onChange(clampZoom(zoom + ZOOM_STEP))}
        disabled={zoom >= ZOOM_MAX}
        aria-label="Zoom in"
      >
        <span className="text-base leading-none font-semibold" aria-hidden>+</span>
      </button>
    </div>
  )
}
