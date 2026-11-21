import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * GL-derived Profit Center Analysis.
 *
 * Replaces the old manual-figure ProfitCenter rows with real accounting data:
 * posted journal lines are grouped by LedgerAccount.department into USALI-style
 * profit centers (Rooms, F&B, Events & Banquet, Spa, Laundry, …).
 *
 *   revenue        = Σ(credit − debit) on revenue accounts in the period
 *   materials      = direct departmental expenses (COGS etc. with a matching department)
 *   labor          = payroll expenses allocated by revenue share
 *   overhead       = undeparted expenses (utilities, marketing, admin) allocated by revenue share
 *   directCosts    = materials + labor + overhead
 *   grossProfit    = revenue − directCosts
 *
 * Also computes: YoY growth (same period last year), 6-month trend per center,
 * top revenue accounts per center, RevPAR (rooms revenue ÷ available room-nights).
 */

type PeriodFilter = 'this-month' | 'last-month' | 'this-quarter' | 'this-year'

const PERIOD_LABELS: Record<PeriodFilter, string> = {
  'this-month': 'This Month',
  'last-month': 'Last Month',
  'this-quarter': 'This Quarter',
  'this-year': 'This Year',
}

/** Map a LedgerAccount.department (or account code) to a profit center name */
function centerForAccount(department: string | null | undefined, code: string): string {
  switch (department) {
    case 'Front Office': return 'Rooms'
    case 'F&B': return 'Food & Beverage'
    case 'Events': return 'Events & Banquet'
    case 'Spa': return 'Spa & Wellness'
    case 'Laundry': return 'Laundry'
    case 'Business Center': return 'Business Center'
  }
  // Undeparted revenue accounts — classify by code
  if (code === '4080') return 'Business Center'
  return 'Other Services'
}

interface PeriodRange {
  start: Date
  end: Date
  days: number
}

function resolvePeriod(period: PeriodFilter): PeriodRange {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()

  const endOfDay = (d: Date) => {
    const e = new Date(d)
    e.setHours(23, 59, 59, 999)
    return e
  }

  switch (period) {
    case 'last-month': {
      const start = new Date(y, m - 1, 1)
      return { start, end: endOfDay(new Date(y, m, 0)), days: new Date(y, m, 0).getDate() }
    }
    case 'this-quarter': {
      const qStart = Math.floor(m / 3) * 3
      const start = new Date(y, qStart, 1)
      const end = endOfDay(new Date(y, qStart + 3, 0))
      const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
      return { start, end, days }
    }
    case 'this-year': {
      const start = new Date(y, 0, 1)
      const end = endOfDay(new Date(y, 11, 31))
      return { start, end, days: 365 }
    }
    default: { // this-month
      const start = new Date(y, m, 1)
      return { start, end: endOfDay(new Date(y, m + 1, 0)), days: new Date(y, m + 1, 0).getDate() }
    }
  }
}

/** Same calendar window one year earlier (for YoY) */
function yearAgo(range: PeriodRange): PeriodRange {
  return {
    start: new Date(range.start.getFullYear() - 1, range.start.getMonth(), range.start.getDate()),
    end: new Date(range.end.getFullYear() - 1, range.end.getMonth(), range.end.getDate()),
    days: range.days,
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const rawPeriod = searchParams.get('period') ?? 'this-month'
    const period = (rawPeriod in PERIOD_LABELS ? rawPeriod : 'this-month') as PeriodFilter

    const cacheKey = propertyCacheKey(`profit-centers:analysis:${period}`, propertyId)
    const data = await getOrSet(cacheKey, async () => {
      const range = resolvePeriod(period)
      const yoyRange = yearAgo(range)

      // One query covering YoY window → current period end (max 13 months).
      // Lines are bucketed in JS — no repeated DB round-trips.
      const fetchStart = yoyRange.start < range.start ? yoyRange.start : range.start
      const lines = await db.journalEntryLine.findMany({
        where: {
          propertyId,
          entry: { status: 'posted', date: { gte: fetchStart, lte: range.end } },
        },
        select: {
          debit: true,
          credit: true,
          account: {
            select: { code: true, name: true, type: true, subtype: true, department: true },
          },
          entry: { select: { date: true } },
        },
        take: 50_000,
      })

      const totalRooms = await db.room.count({ where: { propertyId } })

      // ── Bucket helper ────────────────────────────────────────────
      interface CenterAcc {
        revenue: number
        yoyRevenue: number
        materials: number
        payrollPool: number        // department-matched payroll (labor)
        trend: Map<string, { revenue: number; cost: number }>
        accounts: Map<string, number>
        accountNames: Map<string, string>
      }
      const centers = new Map<string, CenterAcc>()
      const acc = (name: string): CenterAcc => {
        let c = centers.get(name)
        if (!c) {
          c = {
            revenue: 0, yoyRevenue: 0, materials: 0, payrollPool: 0,
            trend: new Map(), accounts: new Map(), accountNames: new Map(),
          }
          centers.set(name, c)
        }
        return c
      }

      let totalPayroll = 0
      let totalOverhead = 0

      for (const line of lines) {
        const a = line.account
        const d = line.entry.date
        const center = centerForAccount(a.department, a.code)

        if (a.type === 'revenue') {
          const net = line.credit - line.debit
          if (net === 0) continue
          const c = acc(center)
          if (d >= range.start && d <= range.end) {
            c.revenue += net
            c.accounts.set(a.code, (c.accounts.get(a.code) ?? 0) + net)
            if (!c.accountNames.has(a.code)) c.accountNames.set(a.code, a.name)
          } else if (d >= yoyRange.start && d <= yoyRange.end) {
            c.yoyRevenue += net
          }
          // 6-month trend bucket (last 6 calendar months incl. current)
          const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
          const sixMonthsAgo = new Date(range.start.getFullYear(), range.start.getMonth() - 5, 1)
          if (d >= sixMonthsAgo && d <= range.end) {
            const t = c.trend.get(monthKey) ?? { revenue: 0, cost: 0 }
            t.revenue += net
            c.trend.set(monthKey, t)
          }
        } else if (a.type === 'expense') {
          const net = line.debit - line.credit
          if (net === 0) continue
          const inPeriod = d >= range.start && d <= range.end
          const isPayroll = a.subtype === 'payroll'

          // Does this expense belong to a revenue-generating department?
          const deptMatch = a.department
            && ['Front Office', 'F&B', 'Events', 'Spa', 'Laundry', 'Business Center'].includes(a.department)

          if (inPeriod) {
            if (deptMatch) {
              // Direct departmental cost (COGS, laundry supplies, …) or
              // department-attributed payroll
              acc(center).materials += isPayroll ? 0 : net
              if (isPayroll) acc(center).payrollPool += net
            } else if (isPayroll) {
              totalPayroll += net
            } else {
              totalOverhead += net
            }
            // Trend cost bucket (any expense for the center's trend line)
            const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            const sixMonthsAgo = new Date(range.start.getFullYear(), range.start.getMonth() - 5, 1)
            if (d >= sixMonthsAgo && d <= range.end) {
              const c = acc(center)
              const t = c.trend.get(monthKey) ?? { revenue: 0, cost: 0 }
              // attribute full line to its department center; undeparted costs
              // are allocated below so trend cost stays approximate here
              if (deptMatch) t.cost += net
              c.trend.set(monthKey, t)
            }
          }
        }
      }

      // ── Allocate undeparted payroll + overhead by revenue share ──
      const totalRevenue = [...centers.values()].reduce((s, c) => s + c.revenue, 0)
      const alloc = (pool: number) => totalRevenue > 0 ? pool / totalRevenue : 0
      const laborPerRevenue = alloc(totalPayroll)
      const overheadPerRevenue = alloc(totalOverhead)

      // ── Build the response ───────────────────────────────────────
      const centerList = [...centers.entries()]
        .filter(([, c]) => c.revenue > 0 || c.yoyRevenue > 0)
        .map(([name, c]) => {
          const labor = c.payrollPool + c.revenue * laborPerRevenue
          const overhead = c.revenue * overheadPerRevenue
          const directCosts = c.materials + labor + overhead
          const grossProfit = c.revenue - directCosts
          const marginPct = c.revenue > 0 ? (grossProfit / c.revenue) * 100 : 0
          const yoyGrowthPct = c.yoyRevenue > 0
            ? ((c.revenue - c.yoyRevenue) / c.yoyRevenue) * 100
            : (c.revenue > 0 ? 100 : 0)
          const pctOfTotal = totalRevenue > 0 ? (c.revenue / totalRevenue) * 100 : 0

          const topRevenueAccounts = [...c.accounts.entries()]
            .sort((x, y2) => y2[1] - x[1])
            .slice(0, 4)
            .map(([code, rev]) => ({
              accountCode: code,
              accountName: c.accountNames.get(code) ?? code,
              revenue: r2(rev),
              pctOfCenter: c.revenue > 0 ? r2((rev / c.revenue) * 100) : 0,
            }))

          const monthlyTrend = [...c.trend.entries()]
            .sort((x, y2) => x[0].localeCompare(y2[0]))
            .slice(-6)
            .map(([monthKey, t]) => ({
              month: monthLabel(monthKey),
              revenue: r2(t.revenue),
              cost: r2(t.cost),
              profit: r2(t.revenue - t.cost),
            }))

          return {
            id: `pc-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`,
            name,
            icon: name,
            revenue: r2(c.revenue),
            directCosts: r2(directCosts),
            grossProfit: r2(grossProfit),
            marginPct: r2(marginPct),
            pctOfTotal: r2(pctOfTotal),
            costBreakdown: {
              labor: r2(labor),
              materials: r2(c.materials),
              overhead: r2(overhead),
            },
            yoyGrowthPct: r2(yoyGrowthPct),
            monthlyTrend,
            topRevenueAccounts,
          }
        })
        .sort((a, b) => b.revenue - a.revenue)

      const roomsCenter = centerList.find((c) => c.name === 'Rooms')
      const revpar = roomsCenter && totalRooms > 0
        ? roomsCenter.revenue / (totalRooms * range.days)
        : 0

      const totalYoyRevenue = [...centers.values()].reduce((s, c) => s + c.yoyRevenue, 0)
      const totalYoyGrowthPct = totalYoyRevenue > 0
        ? ((totalRevenue - totalYoyRevenue) / totalYoyRevenue) * 100
        : (totalRevenue > 0 ? 100 : 0)

      const mostProfitable = centerList.length
        ? centerList.reduce((best, c) => (c.grossProfit > best.grossProfit ? c : best)).name
        : '—'

      return {
        centers: centerList,
        kpis: {
          totalRevenue: r2(totalRevenue),
          mostProfitableCenter: mostProfitable,
          revpar: r2(revpar),
          yoyGrowthPct: r2(totalYoyGrowthPct),
        },
        period: PERIOD_LABELS[period],
        totalRooms,
      }
    }, 120000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Profit center analysis API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('column')) {
      return cachedError('Database schema is out of date. A column or table is missing.', 503, msg.substring(0, 300))
    }
    return cachedError('Failed to compute profit center analysis', 500, msg.substring(0, 300))
  }
}

/** '2026-11' → 'Nov' */
function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short' })
}
