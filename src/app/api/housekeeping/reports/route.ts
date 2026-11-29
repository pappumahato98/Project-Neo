import { NextRequest, NextResponse } from 'next/server'
import NepaliDate from 'nepali-date-converter'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import type {
  HKReportMeta,
  HKOccupancyRow,
  HKMinibarRow,
  HKAttendantRow,
} from '@/components/modules/housekeeping/reports-data'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Housekeeping reports — GET /api/housekeeping/reports?type=…&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Uniform response (mirrors the POS / Front Desk report contract):
 *   { type, meta: { from, to, bsFrom, bsTo, generatedAt }, rows: […], totals: { … } }
 *
 * Report types:
 *   occupancy  — the housekeeping room census: one row per room with status,
 *                guest in house, last cleaned (by whom + when, BS date) and
 *                pending workload. The room/guest snapshot is current; the
 *                date range scopes the task activity (last clean window and
 *                the pending-workload cut-off).
 *   minibar    — every minibar folio posting in range: room, guest, quantity,
 *                amounts and WHO posted it (posted by + date & time)
 *   attendant  — attendant productivity: HkTasks grouped per assignedTo with
 *                completion %, on-time vs late, rooms covered, inspections
 *
 * Detail filters (optional):
 *   &status=…  occupancy only — exact room.status ('all' = no filter)
 *   &user=…    minibar (exact postedBy) / attendant (exact assignedTo;
 *              'Unassigned' selects the null attendant)
 *   meta.statuses / meta.users carry the distinct rosters scoped to the date
 *   range only (BEFORE the filters), so dropdown options never collapse.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

const REPORT_TYPES = ['occupancy', 'minibar', 'attendant']

/** room.status vocabulary — labels mirror HK_ROOM_STATUS_LABEL client-side */
const ROOM_STATUS_LABEL: Record<string, string> = {
  vacant_clean: 'Vacant Clean',
  vacant_dirty: 'Vacant Dirty',
  occupied: 'Occupied',
  cleaning: 'Cleaning',
  inspected: 'Inspected',
  out_of_order: 'Out of Order',
  out_of_inventory: 'Out of Inventory',
  on_change: 'On Change',
}

const OPEN_TASK_STATUSES = ['pending', 'assigned', 'in_progress']
const COMPLETED_TASK_STATUSES = ['cleaned', 'inspected']

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

/** Bikram Sambat formatting — never let a calendar edge crash a report. */
function toBs(date: Date, format = 'YYYY MMMM DD'): string {
  try {
    return new NepaliDate(date).format(format)
  } catch {
    return ''
  }
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const DAY_MS = 24 * 60 * 60 * 1000

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703)
  await awaitSchemaSync()
  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') ?? ''
    if (!type) return bad('A report type is required')
    if (!REPORT_TYPES.includes(type)) return bad('Unknown report type')

    const today = ymd(new Date())
    const fromStr = searchParams.get('from') ?? today
    const toStr = searchParams.get('to') ?? today

    const fromDate = new Date(`${fromStr}T00:00:00`)
    const toDate = new Date(`${toStr}T00:00:00`)
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      return bad('Invalid from/to date (expected YYYY-MM-DD)')
    }
    if (fromDate.getTime() > toDate.getTime()) return bad('"from" must be on or before "to"')

    const fromStart = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())
    // "to" is inclusive — query up to (and excluding) the next midnight
    const toEnd = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1)
    const days = Math.max(1, Math.round((toEnd.getTime() - fromStart.getTime()) / DAY_MS))

    const meta: HKReportMeta = {
      from: fromStr,
      to: toStr,
      bsFrom: toBs(fromStart),
      bsTo: toBs(toDate),
      generatedAt: new Date().toISOString(),
    }

    // ── detail filters: room status (occupancy) and user (minibar poster /
    //    attendant). 'all' = no filter.
    const statusFilter = searchParams.get('status') ?? 'all'
    const userFilter = searchParams.get('user') ?? 'all'

    // ══════════════════════════════════════════════════════════════
    // OCCUPANCY — the housekeeping room census
    // ══════════════════════════════════════════════════════════════
    if (type === 'occupancy') {
      const now = new Date()
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())

      const [rooms, tasks, statusGroups] = await Promise.all([
        db.room.findMany({
          where: { propertyId, ...(statusFilter !== 'all' ? { status: statusFilter } : {}) },
          include: {
            type: { select: { name: true } },
            reservations: {
              where: { status: 'checked_in' },
              select: {
                checkIn: true,
                checkOut: true,
                guest: { select: { firstName: true, lastName: true, vipLevel: true } },
              },
              orderBy: { checkIn: 'desc' },
              take: 1,
            },
          },
          orderBy: [{ floor: 'asc' }, { number: 'asc' }],
          take: 1000,
        }),
        // the whole task book for the property — the range scopes the
        // last-clean window and the pending cut-off, while "cleaned today"
        // needs today's completions even when the range is historical
        db.hkTask.findMany({
          where: { propertyId },
          select: { roomId: true, status: true, assignedTo: true, scheduledTime: true, completedTime: true },
          take: 10000,
        }),
        db.room.groupBy({ by: ['status'], where: { propertyId } }),
      ])
      meta.statuses = statusGroups.map((g) => g.status).sort()

      const tasksByRoom = new Map<string, typeof tasks>()
      for (const t of tasks) {
        const list = tasksByRoom.get(t.roomId) ?? []
        list.push(t)
        tasksByRoom.set(t.roomId, list)
      }

      let cleanedToday = 0
      let pendingTasksTotal = 0
      const rows: HKOccupancyRow[] = rooms.map((room) => {
        const roomTasks = tasksByRoom.get(room.id) ?? []
        // last completed clean INSIDE the range (task activity is range-scoped)
        let lastClean: (typeof tasks)[number] | null = null
        for (const t of roomTasks) {
          if (!t.completedTime) continue
          if (t.completedTime < fromStart || t.completedTime >= toEnd) continue
          if (!lastClean || t.completedTime > (lastClean.completedTime as Date)) lastClean = t
        }
        // open workload as of the end of the range (overdue included,
        // future-scheduled beyond "to" excluded)
        const pendingTasks = roomTasks.filter(
          (t) => OPEN_TASK_STATUSES.includes(t.status) && t.scheduledTime < toEnd,
        ).length
        cleanedToday += roomTasks.filter(
          (t) => t.completedTime && t.completedTime >= todayStart && t.completedTime < now,
        ).length
        pendingTasksTotal += pendingTasks

        const res = room.reservations[0]
        const guest = res?.guest
        return {
          id: room.id,
          number: room.number,
          floor: room.floor,
          wing: room.wing,
          typeName: room.type.name,
          status: room.status,
          statusLabel: ROOM_STATUS_LABEL[room.status] ?? room.status,
          currentGuest: guest ? `${guest.firstName} ${guest.lastName}`.trim() : '—',
          nightsStayed: res ? Math.max(0, Math.floor((now.getTime() - res.checkIn.getTime()) / DAY_MS)) : null,
          departure: res ? res.checkOut.toISOString() : null,
          lastCleanedAt: lastClean?.completedTime ? (lastClean.completedTime as Date).toISOString() : null,
          lastCleanedBs: lastClean?.completedTime ? toBs(lastClean.completedTime as Date) : null,
          lastCleanedBy: lastClean?.assignedTo ?? null,
          pendingTasks,
          vip: guest?.vipLevel && guest.vipLevel !== 'none' ? guest.vipLevel : null,
        }
      })

      const byStatus: Record<string, number> = {}
      for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1
      const totalRooms = rows.length
      const occupied = byStatus.occupied ?? 0
      return NextResponse.json({
        type, meta, rows,
        totals: {
          totalRooms,
          byStatus,
          occupiedPct: totalRooms > 0 ? Math.round((occupied / totalRooms) * 100) : 0,
          cleanedToday,
          dirtyRooms: (byStatus.vacant_dirty ?? 0) + (byStatus.cleaning ?? 0),
          outOfOrder: byStatus.out_of_order ?? 0,
          guestsInHouse: occupied,
          pendingTasks: pendingTasksTotal,
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // MINIBAR — every minibar posting (who posted what and when)
    // ══════════════════════════════════════════════════════════════
    if (type === 'minibar') {
      const scope = {
        propertyId,
        transactionType: 'minibar' as const,
        createdAt: { gte: fromStart, lt: toEnd },
      }
      const [rosterTxns, txns] = await Promise.all([
        // posted-by roster BEFORE the user filter — dropdown never collapses
        db.folioTransaction.findMany({ where: scope, select: { postedBy: true }, take: 5000 }),
        db.folioTransaction.findMany({
          where: { ...scope, ...(userFilter !== 'all' ? { postedBy: userFilter } : {}) },
          include: {
            folio: {
              select: {
                guest: { select: { firstName: true, lastName: true } },
                reservation: { select: { room: { select: { number: true } } } },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
          take: 3000,
        }),
      ])
      meta.users = Array.from(new Set(
        rosterTxns.map((t) => t.postedBy).filter((u): u is string => !!u),
      )).sort((a, b) => a.localeCompare(b))

      const rows: HKMinibarRow[] = txns.map((t) => ({
        id: t.id,
        createdAt: t.createdAt.toISOString(),
        bsDate: toBs(t.createdAt),
        roomNumber: t.folio?.reservation?.room?.number ?? null,
        guestName: t.folio?.guest ? `${t.folio.guest.firstName} ${t.folio.guest.lastName}`.trim() : '—',
        description: t.description,
        quantity: t.quantity,
        amount: round2(t.amount),
        taxAmount: round2(t.taxAmount),
        totalAmount: round2(t.totalAmount),
        outlet: t.outlet,
        postedBy: t.postedBy,
        isVoided: t.isVoided,
      }))

      // financial roll-ups skip voided postings (rendered struck-through)
      const active = rows.filter((r) => !r.isVoided)
      const roomMap = new Map<string, number>()
      for (const r of active) {
        if (!r.roomNumber) continue
        roomMap.set(r.roomNumber, round2((roomMap.get(r.roomNumber) ?? 0) + r.totalAmount))
      }
      const posterMap = new Map<string, { entries: number; total: number }>()
      for (const r of active) {
        const key = r.postedBy ?? 'Unattributed'
        const e = posterMap.get(key) ?? { entries: 0, total: 0 }
        e.entries += 1
        e.total += r.totalAmount
        posterMap.set(key, e)
      }
      return NextResponse.json({
        type, meta, rows,
        totals: {
          entries: rows.length,
          unitsSold: active.reduce((s, r) => s + r.quantity, 0),
          amount: round2(active.reduce((s, r) => s + r.amount, 0)),
          tax: round2(active.reduce((s, r) => s + r.taxAmount, 0)),
          total: round2(active.reduce((s, r) => s + r.totalAmount, 0)),
          topRooms: Array.from(roomMap.entries())
            .map(([room, total]) => ({ room, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 5),
          byPostedBy: Array.from(posterMap.entries())
            .map(([postedBy, v]) => ({ postedBy, entries: v.entries, total: round2(v.total) }))
            .sort((a, b) => b.total - a.total),
        },
      }, { headers: NO_STORE })
    }

    // ══════════════════════════════════════════════════════════════
    // ATTENDANT — productivity grouped per HkTask.assignedTo
    // ══════════════════════════════════════════════════════════════
    if (type === 'attendant') {
      const scope = { propertyId, scheduledTime: { gte: fromStart, lt: toEnd } }
      const [rosterTasks, tasks] = await Promise.all([
        // attendant roster BEFORE the user filter — dropdown never collapses
        db.hkTask.findMany({ where: scope, select: { assignedTo: true }, take: 10000 }),
        db.hkTask.findMany({
          where: {
            ...scope,
            ...(userFilter !== 'all'
              ? userFilter === 'Unassigned'
                ? { assignedTo: null }
                : { assignedTo: userFilter }
              : {}),
          },
          select: {
            assignedTo: true, status: true, roomId: true,
            scheduledTime: true, completedTime: true, estimatedMinutes: true, updatedAt: true,
          },
          take: 10000,
        }),
      ])
      const hasUnassigned = rosterTasks.some((t) => !t.assignedTo)
      meta.users = Array.from(new Set(
        rosterTasks.map((t) => t.assignedTo).filter((u): u is string => !!u),
      )).sort((a, b) => a.localeCompare(b))
      if (hasUnassigned) meta.users.push('Unassigned')

      const groups = new Map<string, typeof tasks>()
      for (const t of tasks) {
        const key = t.assignedTo ?? 'Unassigned'
        const list = groups.get(key) ?? []
        list.push(t)
        groups.set(key, list)
      }

      const roomsAll = new Set<string>()
      const allDurations: number[] = []
      const rows: HKAttendantRow[] = []
      for (const [attendant, list] of groups) {
        const rooms = new Set<string>()
        const durations: number[] = []
        let completed = 0
        let inspections = 0
        let failed = 0
        let onTime = 0
        let late = 0
        let lastActivity: Date | null = null
        for (const t of list) {
          rooms.add(t.roomId)
          if (COMPLETED_TASK_STATUSES.includes(t.status)) completed += 1
          if (t.status === 'inspected') inspections += 1
          if (t.status === 'failed') failed += 1
          // turnaround minutes — only for tasks that actually completed
          if (t.completedTime && COMPLETED_TASK_STATUSES.includes(t.status)) {
            const mins = (t.completedTime.getTime() - t.scheduledTime.getTime()) / 60000
            durations.push(mins)
            if (mins <= t.estimatedMinutes) onTime += 1
            else late += 1
          }
          if (!lastActivity || t.updatedAt > lastActivity) lastActivity = t.updatedAt
        }
        for (const roomId of rooms) roomsAll.add(roomId)
        allDurations.push(...durations)
        rows.push({
          attendant,
          tasksTotal: list.length,
          completed,
          completionPct: list.length > 0 ? Math.round((completed / list.length) * 100) : 0,
          avgMinutes: durations.length > 0 ? round2(durations.reduce((s, d) => s + d, 0) / durations.length) : 0,
          onTime,
          late,
          failed,
          roomsCovered: rooms.size,
          inspections,
          avgPerDay: round2(list.length / days),
          lastActivityAt: lastActivity ? lastActivity.toISOString() : null,
          lastActivityBs: lastActivity ? toBs(lastActivity) : null,
        })
      }
      rows.sort((a, b) => b.tasksTotal - a.tasksTotal || a.attendant.localeCompare(b.attendant))

      const tasksAll = rows.reduce((s, r) => s + r.tasksTotal, 0)
      const completedAll = rows.reduce((s, r) => s + r.completed, 0)
      return NextResponse.json({
        type, meta, rows,
        totals: {
          attendants: rows.length,
          tasks: tasksAll,
          completed: completedAll,
          completionPct: tasksAll > 0 ? Math.round((completedAll / tasksAll) * 100) : 0,
          avgMinutes: allDurations.length > 0
            ? round2(allDurations.reduce((s, d) => s + d, 0) / allDurations.length)
            : 0,
          roomsCovered: roomsAll.size,
        },
      }, { headers: NO_STORE })
    }

    return bad('Unknown report type')
  } catch (error) {
    console.error('[housekeeping-reports:GET]', error)
    return bad('Could not generate report', 500)
  }
}
