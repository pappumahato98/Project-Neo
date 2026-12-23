'use client'

/**
 * floor-manager-data — data hooks + geometry helpers for the Floor Plan UI.
 *
 * Data fetching follows the module conventions (see pos-data.ts):
 *   • useQuery + apiFetch (auto Bearer + CSRF + property headers)
 *   • query keys are prefixed ['pos', pid, …] so the app-wide usePosRealtime
 *     `pos:changed` invalidation (key prefix ['pos', pid]) refreshes live
 *     statuses on every POS mutation from any terminal
 *   • adaptive polling: realtime socket available ? 30s : 8s
 *
 * Endpoints (tested — see agent-ctx/2-a-floor-table-apis.md):
 *   GET  /api/pos/floors?outletId=all → { floors, tables } (whole property;
 *       tables carry outlet info + live openOrder + healed statuses)
 *   POST /api/pos/tables { action: create|update|duplicate|layout|status|
 *       delete|assign_floor } → { table } | { ok[, saved] }
 *   POST /api/pos/floors · PATCH /api/pos/floors?id= · DELETE /api/pos/floors?id=
 *   GET  /api/pos/tables/reports?from&to&outletId&openHours → TableReportsResponse
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { usePropertyStore } from '@/lib/store'
import { useRealtimeStore } from '@/hooks/use-pos-realtime'
import type {
  PosFloorDTO, PosTableDTO, TableReportsResponse, TableShape, TableStatus,
} from '@/lib/pos-admin-types'

// ─────────────────────────────────────────────────────────────────
// Wire payloads
// ─────────────────────────────────────────────────────────────────

export interface FloorPlanPayload {
  floors: PosFloorDTO[]
  tables: PosTableDTO[]
  /** every active POS outlet — even ones with no tables/floors yet */
  outlets?: FloorOutlet[]
}

/** Outlet summary derived from the floor-plan payload (a property has ~4). */
export interface FloorOutlet {
  id: string
  name: string
  type: string
}

// ─────────────────────────────────────────────────────────────────
// Queries
// ─────────────────────────────────────────────────────────────────

/**
 * The whole property's floor plan in one query — floors + every table with
 * its live open ticket. Shared by the Designer, Live Floor and (for the
 * outlet list) the Reports tab.
 */
export function useFloorPlan(pid: string | undefined) {
  const realtimeAvailable = useRealtimeStore((s) => s.available)
  return useQuery<FloorPlanPayload>({
    queryKey: ['pos', pid, 'floor-plan'],
    queryFn: () => apiFetch<FloorPlanPayload>('/api/pos/floors?outletId=all'),
    enabled: !!pid,
    refetchInterval: realtimeAvailable ? 30000 : 8000,
    // PERF: no window-focus refetch — realtime pushes + the 30s poll keep
    // the plan fresh; the focus refetch stacked a fetch on every POS↔POS
    // window switch (cashiers hop windows constantly)
  })
}

/**
 * Table performance report for a window [from, to) + outlet scope.
 * Key shape: ['pos', pid, 'table-reports', from, to, outletId, openHours] —
 * openHours is appended (after the contract elements) because it changes the
 * utilization math and must bust the cache.
 */
export function useTableReports(
  pid: string | undefined,
  fromIso: string,
  toIso: string,
  outletId: string, // 'all' or an outlet id
  openHours: number,
  enabled: boolean,
) {
  return useQuery<TableReportsResponse>({
    queryKey: ['pos', pid, 'table-reports', fromIso, toIso, outletId, openHours],
    queryFn: () => {
      const params = new URLSearchParams({ from: fromIso, to: toIso, outletId, openHours: String(openHours) })
      return apiFetch<TableReportsResponse>(`/api/pos/tables/reports?${params.toString()}`)
    },
    enabled: !!pid && enabled,
    // PERF: reports refetch on mount/arg change — no focus refetch (the
    // global default off stays off; the old override refetched the heavy
    // report on every window switch)
  })
}

// ─────────────────────────────────────────────────────────────────
// Mutations
// ─────────────────────────────────────────────────────────────────

/**
 * Table mutation — POST /api/pos/tables with an `action` field. On success
 * the floor-plan + table-reports caches are invalidated (scoped enough to be
 * cheap, still caught by the ['pos', pid] realtime prefix used elsewhere).
 * apiFetch throws on non-2xx, so callers surface `e.message` (the server's
 * `error` string) in toasts via onError.
 */
export function useTableAction(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ table?: PosTableDTO; ok?: boolean; saved?: number }>('/api/pos/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'floor-plan'] })
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'table-reports'] })
    },
  })
}

/** Floor create / rename / delete — POST, PATCH ?id=, DELETE ?id= /api/pos/floors. */
export function useFloorAction(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: {
      method: 'POST' | 'PATCH' | 'DELETE'
      id?: string
      body?: Record<string, unknown>
    }) =>
      apiFetch<{ floor?: PosFloorDTO; ok?: boolean }>(
        payload.id ? `/api/pos/floors?id=${encodeURIComponent(payload.id)}` : '/api/pos/floors',
        {
          method: payload.method,
          headers: { 'Content-Type': 'application/json' },
          ...(payload.body ? { body: JSON.stringify(payload.body) } : {}),
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'floor-plan'] })
    },
  })
}

// ─────────────────────────────────────────────────────────────────
// Derived helpers
// ─────────────────────────────────────────────────────────────────

/**
 * Unique outlet list for the outlet pickers. The payload's active-outlet
 * list comes FIRST (so outlets with no tables yet still show up — the
 * designer/live/reports views are no dead ends on a fresh property);
 * table-derived outlets are merged in afterwards as a fallback for older
 * payloads that do not carry the `outlets` field.
 */
export function deriveOutlets(tables: PosTableDTO[], payloadOutlets?: FloorOutlet[]): FloorOutlet[] {
  const seen = new Map<string, FloorOutlet>()
  for (const o of payloadOutlets ?? []) {
    if (!seen.has(o.id)) seen.set(o.id, { id: o.id, name: o.name, type: o.type })
  }
  for (const t of tables) {
    if (!seen.has(t.outletId)) seen.set(t.outletId, { id: t.outletId, name: t.outletName, type: t.outletType })
  }
  return Array.from(seen.values())
}

/** A floor's tables (or the unassigned pool when floorId is null). */
export function tablesOfFloor(tables: PosTableDTO[], floorId: string | null): PosTableDTO[] {
  return floorId === null ? tables.filter((t) => t.floorId === null) : tables.filter((t) => t.floorId === floorId)
}

/** Tables of an outlet that have no floor yet (the unassigned pool). */
export function unassignedOfOutlet(tables: PosTableDTO[], outletId: string): PosTableDTO[] {
  return tables.filter((t) => t.outletId === outletId && t.floorId === null).sort((a, b) => a.number - b.number)
}

/** Statuses an admin may set directly — `occupied` is projected from tickets. */
export const MANUAL_TABLE_STATUSES: { id: TableStatus; label: string; hint: string }[] = [
  { id: 'available', label: 'Open', hint: 'Free and clean' },
  { id: 'reserved', label: 'Reserved', hint: 'Booked tonight' },
  { id: 'blocked', label: 'Blocked', hint: 'Held for event / VIP' },
  { id: 'dirty', label: 'Dirty', hint: 'Needs cleaning' },
  { id: 'out_of_order', label: 'Maintenance', hint: 'Under repair' },
]

// ─────────────────────────────────────────────────────────────────
// Geometry helpers (shared by FloorMap, the designer and placement)
// ─────────────────────────────────────────────────────────────────

export const GRID_STEP = 10
export const CANVAS_MIN_W = 1200
export const CANVAS_MIN_H = 800
export const CANVAS_PAD = 80

export function snapTo(v: number, step = GRID_STEP): number {
  return Math.round(v / step) * step
}

export function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** Canvas size: at least 1200×800, grown to fit every table + padding. */
export function canvasSize(tables: PosTableDTO[]): { w: number; h: number } {
  let maxR = 0
  let maxB = 0
  for (const t of tables) {
    maxR = Math.max(maxR, t.x + t.width)
    maxB = Math.max(maxB, t.y + t.height)
  }
  return { w: Math.max(CANVAS_MIN_W, maxR + CANVAS_PAD), h: Math.max(CANVAS_MIN_H, maxB + CANVAS_PAD) }
}

/** Rect-overlap test in canvas space (rotation ignored — good enough for placement). */
function overlaps(x: number, y: number, w: number, h: number, t: PosTableDTO): boolean {
  return x < t.x + t.width && x + w > t.x && y < t.y + t.height && y + h > t.y
}

/**
 * First free 20px-grid spot for a w×h table on the given floor — scans
 * top-to-bottom, left-to-right, falls back to below all tables.
 */
export function findFreeSpot(floorTables: PosTableDTO[], w: number, h: number): { x: number; y: number } {
  for (let y = 20; y + h <= CANVAS_MIN_H - 20; y += 20) {
    for (let x = 20; x + w <= CANVAS_MIN_W - 20; x += 20) {
      if (!floorTables.some((t) => overlaps(x, y, w, h, t))) return { x, y }
    }
  }
  // Canvas full — stack below the lowest table
  const bottom = floorTables.reduce((m, t) => Math.max(m, t.y + t.height), 0)
  return { x: 40, y: snapTo(bottom + 40) }
}

/** Re-grid a floor's tables into tidy rows/columns (Auto Arrange). */
export function autoArrangePositions(tables: PosTableDTO[]): { id: string; x: number; y: number }[] {
  const sorted = [...tables].sort((a, b) => a.number - b.number)
  if (sorted.length === 0) return []
  const cellW = Math.max(...sorted.map((t) => t.width)) + 30
  const cellH = Math.max(...sorted.map((t) => t.height)) + 30
  const perRow = Math.max(1, Math.floor((CANVAS_MIN_W - 80) / cellW))
  return sorted.map((t, i) => ({
    id: t.id,
    x: 40 + (i % perRow) * cellW,
    y: 40 + Math.floor(i / perRow) * cellH,
  }))
}

/** Suggested next table number for an outlet (max + 1). */
export function nextTableNumber(tables: PosTableDTO[], outletId: string): number {
  return tables.filter((t) => t.outletId === outletId).reduce((m, t) => Math.max(m, t.number), 0) + 1
}

/** Minutes elapsed since an ISO timestamp (never negative). */
export function elapsedMins(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
}

/** mm for <60, else h:mm — used for occupied timers. */
export function minsLabel(mins: number): string {
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  return `${h}h ${String(mins % 60).padStart(2, '0')}m`
}

export const SHAPE_OPTIONS: { id: TableShape; label: string }[] = [
  { id: 'square', label: 'Square' },
  { id: 'round', label: 'Round' },
  { id: 'rect', label: 'Rectangle' },
]
