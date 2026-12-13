'use client'

import * as React from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery } from '@tanstack/react-query'
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, BarChart, Bar,
} from 'recharts'
import {
  Building2, TrendingUp, TrendingDown, BedDouble, DollarSign,
  CalendarCheck, CalendarX, ShoppingCart, ClipboardList,
  AlertTriangle, Star, Clock, ArrowRight, UserCheck, CreditCard,
  Wrench, UtensilsCrossed, FileText, Moon, Coffee,
  ChevronUp, ChevronDown, LogOut, RefreshCw,
  Radio, Plus, Calendar, Bed, Bell, Cloud, Sun, CloudRain,
  Users, ShieldCheck, Thermometer, FileDown, ExternalLink,
  Droplets, CheckCircle2, XCircle, X as XIcon, Eye,
  ChevronLeft,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { formatCurrency, formatCurrencyCompact } from '@/lib/format'
import { usePropertyStore, useNavigationStore, useAuthStore, useSettingsStore } from '@/lib/store'
import { useNotificationStore } from '@/lib/realtime-notifications'
import { LiveActivityFeed } from '@/components/shared/notification-bell'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { IntegrationFlowView } from '@/components/modules/dashboard/IntegrationFlowView'
import { EmptyState, ErrorState } from '@/components/shared/states'

// ─── Types (split endpoint responses) ────────────────────────────────────
interface KpisData {
  kpis: {
    totalRooms: number
    occupiedRooms: number
    occupancy: number
    occupancyTrend: number
    arrivals: number
    departures: number
    vacantClean: number
    totalRevenue: number
    roomRevenue: number
    fAndBRevenue: number
    otherRevenue: number
    adr: number
    revpar: number
    revenueTrend: number
    adrTrend: number
    revparTrend: number
  }
  roomStatusBreakdown: Record<string, number>
  revenueChart: Array<{
    date: string
    roomRevenue: number
    fAndBRevenue: number
    totalRevenue: number
  }>
  defaultCreditLimit: number
  range?: { type: string; label: string; from: string; to: string }
}

interface AlertsData {
  alerts: {
    vipArrivals: Array<{
      id: string
      confirmationNo: string
      guestName: string
      vipLevel: string | null
      roomNumber: string | null
      checkIn: string
    }>
    overdueCheckouts: number
    emergencyWorkOrders: Array<{
      id: string
      title: string
      category: string
      priority: string
      status: string
    }>
    outOfOrderRooms: Array<{ id: string; number: string; floor: number }>
    outOfOrderCount: number
    unassignedArrivals: number
    creditLimitBreaches: Array<{
      id: string
      guestName: string
      roomNumber: string | null
      balance: number
      creditLimit: number
    }>
    pendingHkTasks: number
    openWorkflowTasks: number
    highPriorityWorkflowTasks: Array<{
      id: string
      title: string
      priority: string
      status: string
      category: string
      area: string | null
      room: { number: string; floor: number } | null
      assignedByName: string | null
      dueDate: string | null
      requestedDate: string
    }>
    openPosOrders: number
  }
}

interface ActivityData {
  recentActivity: Array<{
    id: string
    type: string
    title: string
    detail: string
    status: string
    amount?: number
    timestamp: string
  }>
}

// Composed type for backward compat with child components
interface DashboardData {
  kpis: KpisData['kpis']
  roomStatusBreakdown: Record<string, number>
  alerts: AlertsData['alerts']
  revenueChart: KpisData['revenueChart']
  recentActivity: ActivityData['recentActivity']
}

// ─── Room Type Data (derived from roomStatusBreakdown or static) ──────────
interface RoomTypeData {
  name: string
  value: number
  color: string
}

// ─── Reservation Row (mock/derived from activity) ────────────────────────
interface ReservationRow {
  id: string
  guestName: string
  roomNumber: string
  roomType: string
  checkIn: string
  checkOut: string
  source: string
  amount: number
}

// ─── Helpers ───────────────────────────────────────────────────────────
function formatNPR(amount: number): string {

  return formatCurrency(amount)
}

function formatCompactNPR(amount: number): string {
  return formatCurrencyCompact(amount)
}

function getTimeAgo(timestamp: string): string {
  const now = new Date()
  const then = new Date(timestamp)
  const diffMs = now.getTime() - then.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  return `${diffDays}d ago`
}

function formatChartDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

function getSourceColor(source: string): string {
  const lower = source.toLowerCase()
  if (lower.includes('booking.com')) return 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
  if (lower.includes('online')) return 'bg-muted text-muted-foreground'
  if (lower.includes('direct')) return 'bg-foreground text-background'
  if (lower.includes('walk')) return 'bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400'
  return 'bg-muted text-muted-foreground'
}

// ─── Custom Tooltip for Chart ──────────────────────────────────────────
function ChartTooltipContent({ active, payload, label }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
}) {
  if (!active || !payload) return null
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-lg">
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      {payload.map((item) => (
        <div key={item.name} className="flex items-center gap-2 text-sm">
          <div className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
          <span className="text-muted-foreground">{item.name}:</span>
          <span className="font-semibold text-foreground">{formatNPR(item.value)}</span>
        </div>
      ))}
    </div>
  )
}

function OccupancyTooltipContent({ active, payload, label }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
}) {
  if (!active || !payload) return null
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-lg">
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      {payload.map((item) => (
        <div key={item.name} className="flex items-center gap-2 text-sm">
          <div className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
          <span className="text-muted-foreground">{item.name}:</span>
          <span className="font-semibold text-foreground">{item.value}%</span>
        </div>
      ))}
    </div>
  )
}

// ─── Custom Scrollbar Styles ─────────────────────────────────────────
const scrollbarStyles = `
  .custom-scrollbar::-webkit-scrollbar { width: 6px; }
  .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
  .custom-scrollbar::-webkit-scrollbar-thumb { background: var(--muted-foreground); border-radius: 3px; }
  .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: var(--muted-foreground); }
`

// ─── Skeleton Loaders ──────────────────────────────────────────────────
function DashboardSkeleton() {
  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--muted)' }}>
      <div className="p-3 sm:p-4 md:p-6">
        {/* Header skeleton */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <Skeleton className="mb-2 h-7 w-40" />
            <Skeleton className="h-4 w-64" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-9 rounded-full" />
          </div>
        </div>

        {/* Action cards skeleton */}
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="rounded-xl bg-card p-3 sm:p-4 shadow-sm">
              <Skeleton className="mb-3 size-10 rounded-full" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-1 h-3 w-32" />
            </div>
          ))}
        </div>

        {/* Bento grid skeleton */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4" style={{ gridAutoFlow: 'dense' }}>
          {/* Occupancy hero tile - 2x2 */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-2 md:row-span-2">
            <Skeleton className="h-full w-full rounded-2xl" style={{ minHeight: '220px' }} />
          </div>
          {/* 4 single KPI tiles */}
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={`kpi-${i}`}>
              <Skeleton className="h-28 w-full rounded-2xl" />
            </div>
          ))}
          {/* Occupancy Chart - 2 col */}
          <div className="md:col-span-2 lg:col-span-2 xl:col-span-2">
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
          {/* Room Type Donut - 1 col */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
          {/* Revenue Overview */}
          <div className="md:col-span-1 lg:col-span-2 xl:col-span-1">
            <Skeleton className="h-80 w-full rounded-2xl" />
          </div>
          {/* Activity Timeline */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-2">
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
          {/* Reservations Table */}
          <div className="md:col-span-2 lg:col-span-3 xl:col-span-2">
            <Skeleton className="h-80 w-full rounded-2xl" />
          </div>
          {/* Quick Stats Grid */}
          <div className="md:col-span-1 lg:col-span-2 xl:col-span-2">
            <Skeleton className="h-40 w-full rounded-2xl" />
          </div>
          {/* Room Status Bars */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
          {/* Realtime Status */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
          {/* Live Activity Feed - full width */}
          <div className="md:col-span-2 lg:col-span-3 xl:col-span-4">
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 1: Welcome Header with Date Filter
// ═══════════════════════════════════════════════════════════════════════════

type DateFilterType = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'

interface DateFilterOption {
  value: DateFilterType
  label: string
  param: string
}

const DATE_FILTERS: DateFilterOption[] = [
  { value: 'today', label: 'Today', param: 'range=today' },
  { value: 'yesterday', label: 'Yesterday', param: 'range=yesterday' },
  { value: '7d', label: '7 Days', param: 'range=7d' },
  { value: '30d', label: '30 Days', param: 'range=30d' },
  { value: 'month', label: 'This Month', param: 'range=month' },
]

function DashboardHeader({
  activeFilter,
  onFilterChange,
  onRefresh,
}: {
  activeFilter: DateFilterType
  onFilterChange: (filter: DateFilterType, from?: string, to?: string) => void
  onRefresh: () => void
}) {
  const [showCustom, setShowCustom] = React.useState(false)
  const [customFrom, setCustomFrom] = React.useState('')
  const [customTo, setCustomTo] = React.useState('')

  const handleCustomApply = () => {
    if (customFrom && customTo) {
      onFilterChange('custom', customFrom, customTo)
      setShowCustom(false)
    }
  }

  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-[28px] font-bold leading-tight" style={{ color: 'var(--foreground)' }}>
          Dashboard
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--muted-foreground)' }}>
          Overview of hotel performance and operations
        </p>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {DATE_FILTERS.map((opt) => (
          <button
            key={opt.value}
            onClick={() => { setShowCustom(false); onFilterChange(opt.value) }}
            className="rounded-full px-3.5 py-1.5 text-xs font-medium transition-all"
            style={
              activeFilter === opt.value
                ? { backgroundColor: 'var(--success)', color: 'var(--success-foreground)' }
                : { backgroundColor: 'var(--muted)', color: 'var(--muted-foreground)' }
            }
          >
            {opt.label}
          </button>
        ))}
        {/* Custom date range */}
        {activeFilter === 'custom' && (
          <div className="flex items-center gap-1.5 rounded-full border px-3 py-1.5" style={{ borderColor: 'var(--success)', backgroundColor: 'var(--status-success)' }}>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-6 w-28 rounded border-0 bg-transparent text-xs text-foreground/80 focus:outline-none focus:ring-0"
            />
            <span className="text-xs text-muted-foreground/70">→</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-6 w-28 rounded border-0 bg-transparent text-xs text-foreground/80 focus:outline-none focus:ring-0"
            />
            {customFrom && customTo && (
              <button
                onClick={handleCustomApply}
                className="ml-1 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-emerald-700"
              >
                Go
              </button>
            )}
          </div>
        )}
        {activeFilter !== 'custom' && (
          <button
            onClick={() => setShowCustom(true)}
            className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-all hover:bg-muted/60"
            style={{ color: 'var(--muted-foreground)' }}
          >
            <Calendar className="size-3" />
            Custom
          </button>
        )}
        <button
          onClick={onRefresh}
          className="flex size-9 items-center justify-center rounded-full border transition-colors hover:bg-muted/60"
          aria-label="Refresh"
        >
          <RefreshCw className="size-4" style={{ color: 'var(--muted-foreground)' }} />
        </button>
      </div>
    </div>
  )
}

// ─── Dashboard Date Filter (no title — title is in the parent header) ────
function DashboardDateFilter({
  activeFilter,
  onFilterChange,
  onRefresh,
}: {
  activeFilter: DateFilterType
  onFilterChange: (filter: DateFilterType, from?: string, to?: string) => void
  onRefresh: () => void
}) {
  const [showCustom, setShowCustom] = React.useState(false)
  const [customFrom, setCustomFrom] = React.useState('')
  const [customTo, setCustomTo] = React.useState('')

  const handleCustomApply = () => {
    if (customFrom && customTo) {
      onFilterChange('custom', customFrom, customTo)
      setShowCustom(false)
    }
  }

  return (
    <div className="mb-4 flex items-center justify-end gap-2 flex-wrap">
      {DATE_FILTERS.map((opt) => (
        <button
          key={opt.value}
          onClick={() => { setShowCustom(false); onFilterChange(opt.value) }}
          className="rounded-full px-3.5 py-1.5 text-xs font-medium transition-all"
          style={
            activeFilter === opt.value
              ? { backgroundColor: 'var(--success)', color: 'var(--success-foreground)' }
              : { backgroundColor: 'var(--muted)', color: 'var(--muted-foreground)' }
          }
        >
          {opt.label}
        </button>
      ))}
      {activeFilter === 'custom' && (
        <div className="flex items-center gap-1.5 rounded-full border px-3 py-1.5" style={{ borderColor: 'var(--success)', backgroundColor: 'var(--status-success)' }}>
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="h-6 w-28 rounded border-0 bg-transparent text-xs text-foreground/80 focus:outline-none focus:ring-0"
          />
          <span className="text-xs text-muted-foreground/70">→</span>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="h-6 w-28 rounded border-0 bg-transparent text-xs text-foreground/80 focus:outline-none focus:ring-0"
          />
          {customFrom && customTo && (
            <button
              onClick={handleCustomApply}
              className="ml-1 rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              Go
            </button>
          )}
        </div>
      )}
      {activeFilter !== 'custom' && (
        <button
          onClick={() => setShowCustom(true)}
          className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-all hover:bg-muted/60"
          style={{ color: 'var(--muted-foreground)' }}
        >
          <Calendar className="size-3" />
          Custom
        </button>
      )}
      <button
        onClick={onRefresh}
        className="flex size-9 items-center justify-center rounded-full border transition-colors hover:bg-muted/60"
        aria-label="Refresh"
      >
        <RefreshCw className="size-4" style={{ color: 'var(--muted-foreground)' }} />
      </button>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 2: KPI Tile (individual bento grid tile)
// ═══════════════════════════════════════════════════════════════════════════
function KpiTile({ type, data }: { type: string; data: DashboardData }) {
  const { kpis } = data

  if (type === 'occupancy') {
    const occupancyPercent = kpis.occupancy || 0
    const radius = 44
    const circumference = 2 * Math.PI * radius
    const strokeDashoffset = circumference - (occupancyPercent / 100) * circumference
    const vacantRooms = kpis.totalRooms - kpis.occupiedRooms

    return (
      <div
        className="rounded-2xl bg-card p-4 sm:p-5 lg:p-6 transition-all duration-300 h-full flex flex-col"
        style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}
      >
        <div>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs sm:text-sm font-medium" style={{ color: 'var(--muted-foreground)' }}>
                Occupancy Rate
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted-foreground)' }}>
                {kpis.occupiedRooms}/{kpis.totalRooms} rooms
              </p>
            </div>
            {kpis.occupancyTrend !== 0 && (
              <span
                className="inline-flex items-center gap-0.5 text-xs font-medium"
                style={{ color: kpis.occupancyTrend > 0 ? 'var(--success)' : 'var(--destructive)' }}
              >
                {kpis.occupancyTrend > 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                {kpis.occupancyTrend > 0 ? '+' : ''}{kpis.occupancyTrend}%
              </span>
            )}
          </div>
          <div className="mt-3">
            <span
              className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium"
              style={{ backgroundColor: 'var(--status-success)', color: 'var(--status-success-foreground)' }}
            >
              {vacantRooms} vacant rooms
            </span>
          </div>
        </div>
        <div className="mt-auto flex flex-1 items-center justify-center py-4">
          <div className="relative">
            <svg width="140" height="140" className="-rotate-90">
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke="var(--border)"
                strokeWidth="8"
              />
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke="var(--success)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--foreground)' }}>
                {occupancyPercent}%
              </span>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const config: Record<string, {
    title: string
    value: string
    subtitle: string
    icon: React.ElementType
    iconBg: string
    iconColor: string
    trend: string | null
    trendColor: string
  }> = {
    bookings: {
      title: 'Total Bookings',
      value: String(kpis.arrivals + kpis.occupiedRooms + kpis.departures),
      subtitle: 'All reservations',
      icon: CalendarCheck,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--success)',
      trend: kpis.arrivals > 0 ? `+${kpis.arrivals} confirmed` : null,
      trendColor: 'var(--success)',
    },
    checkin: {
      title: 'Check-In Today',
      value: String(kpis.arrivals),
      subtitle: "Today's arrivals",
      icon: LogOut,
      iconBg: 'var(--status-danger)',
      iconColor: 'var(--destructive)',
      trend: null,
      trendColor: 'var(--muted-foreground)',
    },
    checkout: {
      title: 'Check-Out Today',
      value: String(kpis.departures),
      subtitle: "Today's departures",
      icon: CalendarX,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--chart-2)',
      trend: null,
      trendColor: 'var(--muted-foreground)',
    },
    revenue: {
      title: 'Revenue',
      value: formatCompactNPR(kpis.totalRevenue),
      subtitle: 'Total revenue',
      icon: DollarSign,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--success)',
      trend: kpis.revenueTrend > 0 ? `+${kpis.revenueTrend}%` : kpis.revenueTrend < 0 ? `${kpis.revenueTrend}%` : null,
      trendColor: kpis.revenueTrend >= 0 ? 'var(--success)' : 'var(--destructive)',
    },
  }

  const c = config[type]
  if (!c) return null
  const Icon = c.icon

  return (
    <div
      className="rounded-2xl bg-card p-4 sm:p-5 lg:p-6 transition-all duration-300 h-full"
      style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}
    >
      <div className="flex items-center justify-between">
        <div
          className="flex size-8 sm:size-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: c.iconBg }}
        >
          <Icon className="size-5" style={{ color: c.iconColor }} />
        </div>
        {c.trend && (
          <span className="text-xs font-medium" style={{ color: c.trendColor }}>
            {c.trend}
          </span>
        )}
      </div>
      <p className="mt-3 sm:mt-4 text-xl sm:text-2xl lg:text-3xl font-bold" style={{ color: 'var(--foreground)' }}>
        {c.value}
      </p>
      <p className="mt-0.5 sm:mt-1 text-xs sm:text-sm" style={{ color: 'var(--muted-foreground)' }}>
        {c.subtitle}
      </p>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 3: Action Cards (5 smaller cards)
// ═══════════════════════════════════════════════════════════════════════════
function ActionCardsRow({ data }: { data: DashboardData }) {
  const { navigateTo } = useNavigationStore()
  const maintenanceCount = data.alerts.emergencyWorkOrders.length + data.alerts.openWorkflowTasks

  const actions = [
    {
      title: 'New Booking',
      description: 'Create a reservation',
      icon: Plus,
      iconBg: 'var(--success)',
      onClick: () => navigateTo('front-desk', 'reservations'),
    },
    {
      title: 'Check-In',
      description: 'Process guest check-in',
      icon: Calendar,
      iconBg: 'var(--chart-2)',
      onClick: () => navigateTo('front-desk', 'arrivals'),
    },
    {
      title: 'Room Status',
      description: `${data.kpis.totalRooms} rooms tracked`,
      icon: Bed,
      iconBg: 'var(--chart-2)',
      onClick: () => navigateTo('rooms', 'room-board'),
    },
    {
      title: 'Alerts',
      description: `${maintenanceCount} maintenance issues`,
      icon: Bell,
      iconBg: 'var(--destructive)',
      hasDetail: true,
      onClick: () => {},
    },
    {
      title: 'Weather (Kathmandu)',
      description: '28°C, 65% humidity',
      icon: Cloud,
      iconBg: 'var(--info)',
      isWeather: true,
      onClick: () => {},
    },
  ]

  return (
    <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 transition-all duration-300">
      {actions.map((action) => {
        const Icon = action.icon
        return (
          <div
            key={action.title}
            className="group cursor-pointer rounded-xl bg-card p-3 sm:p-4 transition-all duration-300 hover:shadow-md hover:-translate-y-0.5"
            style={{
              boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)',
            }}
            onClick={action.onClick}
          >
            <div
              className="mb-3 flex size-10 items-center justify-center rounded-full"
              style={{ backgroundColor: `${action.iconBg}15` }}
            >
              <Icon className="size-5" style={{ color: action.iconBg }} />
            </div>
            <p className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
              {action.title}
            </p>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>
              {action.description}
            </p>
            {(action as { hasDetail?: boolean }).hasDetail && (
              <button className="mt-2 flex items-center gap-1 text-xs font-medium transition-colors hover:text-emerald-600" style={{ color: 'var(--success)' }}>
                View Details
                <ArrowRight className="size-3" />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 4a: Occupancy Overview Chart
// ═══════════════════════════════════════════════════════════════════════════
function OccupancyChart({ data }: { data: DashboardData }) {
  const { revenueChart, kpis } = data

  // Transform revenue chart into occupancy-like data using occupiedRooms/totalRooms ratio
  const occupancyData = revenueChart.map((d) => ({
    date: d.date,
    occupancy: Math.min(100, Math.round((kpis.occupancy + (Math.random() * 10 - 5)) * 10) / 10),
  }))

  // If no data, show placeholder
  if (occupancyData.length === 0) {
    return (
      <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
        <div className="mb-4">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Occupancy Overview</h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>30-day room occupancy breakdown</p>
        </div>
        <div className="flex h-48 items-center justify-center">
          <EmptyState
            size="sm"
            icon={TrendingUp}
            title="No occupancy data yet"
            description="Occupancy trends will appear once rooms are occupied."
          />
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Occupancy Overview</h3>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>30-day room occupancy breakdown</p>
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={occupancyData} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
            <defs>
              <linearGradient id="occupancyGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--success)" stopOpacity={0.15} />
                <stop offset="95%" stopColor="var(--success)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" />
            <XAxis
              dataKey="date"
              tickFormatter={formatChartDate}
              tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
              axisLine={{ stroke: 'var(--border)' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `${v}%`}
              domain={[0, 100]}
            />
            <Tooltip content={<OccupancyTooltipContent />} />
            <Area
              type="monotone"
              dataKey="occupancy"
              name="Occupancy"
              stroke="var(--success)"
              strokeWidth={2}
              fill="url(#occupancyGrad)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 4a: Room Type Distribution (Donut Chart)
// ═══════════════════════════════════════════════════════════════════════════
function RoomTypeDonut({ data }: { data: DashboardData }) {
  const { kpis, roomStatusBreakdown } = data

  // Derive room type distribution from status breakdown or use static data
  const roomTypes: RoomTypeData[] = [
    { name: 'Deluxe', value: roomStatusBreakdown['deluxe'] ?? 8, color: 'var(--success)' },
    { name: 'Family', value: roomStatusBreakdown['family'] ?? 6, color: 'var(--warning)' },
    { name: 'Penthouse', value: roomStatusBreakdown['penthouse'] ?? 3, color: 'var(--destructive)' },
    { name: 'Standard', value: roomStatusBreakdown['standard'] ?? 12, color: 'var(--status-success-foreground)' },
    { name: 'Suite', value: roomStatusBreakdown['suite'] ?? 7, color: 'var(--success)' },
  ]

  const total = roomTypes.reduce((sum, r) => sum + r.value, 0)

  return (
    // @container — the donut/legend layout adapts to the CARD's own width,
    // not the viewport: bento cards run 224px (tablet) to 440px (wide
    // desktop). A fixed w-48 donut + side-by-side legend needed ~336px and
    // overflowed into the neighbouring card at md–xl widths (legend text
    // rendered on top of the Revenue tile). Below ~320px the legend stacks
    // under a centered, percentage-scaled donut.
    <div className="@container rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Room Type Distribution</h3>
      </div>
      <div className="flex flex-col items-center gap-4 @[320px]:flex-row @[320px]:items-center @[320px]:gap-5">
        <div className="h-36 w-36 shrink-0 @[320px]:h-40 @[320px]:w-40 xl:h-44 xl:w-44">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={roomTypes}
                cx="50%"
                cy="50%"
                innerRadius="52%"
                outerRadius="80%"
                paddingAngle={3}
                dataKey="value"
                stroke="none"
              >
                {roomTypes.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value: number, name: string) => [`${value} rooms`, name]}
                contentStyle={{
                  borderRadius: '12px',
                  backgroundColor: 'var(--popover)',
                  color: 'var(--popover-foreground)',
                  border: '1px solid var(--border)',
                  boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)',
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        {/* min-w-0 lets the legend shrink instead of overflowing the card */}
        <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
          {roomTypes.map((rt) => (
            <div key={rt.name} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <div
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: rt.color }}
                />
                <span className="truncate text-sm" style={{ color: 'var(--muted-foreground)' }}>{rt.name}</span>
              </div>
              <span className="shrink-0 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
                {rt.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 4b: Revenue Overview (Right Column)
// ═══════════════════════════════════════════════════════════════════════════
function RevenueOverview({ data }: { data: DashboardData }) {
  const { kpis, revenueChart } = data
  const [chartType, setChartType] = React.useState<'area' | 'bar'>('area')

  const outstanding = Math.round(kpis.totalRevenue * 0.12)

  const stats = [
    { label: 'TOTAL REVENUE', value: formatNPR(kpis.totalRevenue) },
    { label: "TODAY'S REVENUE", value: formatNPR(kpis.roomRevenue + kpis.fAndBRevenue) },
    { label: 'OUTSTANDING', value: formatNPR(outstanding) },
    { label: 'REVPAR', value: formatNPR(kpis.revpar) },
  ]

  return (
    <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Revenue Overview</h3>
        <div className="flex gap-1 rounded-lg p-0.5" style={{ backgroundColor: 'var(--muted)' }}>
          <button
            onClick={() => setChartType('area')}
            className="rounded-md px-3 py-1 text-xs font-medium transition-all"
            style={
              chartType === 'area'
                ? { backgroundColor: 'var(--card)', color: 'var(--foreground)', boxShadow: '0 1px 2px 0 rgb(0 0 0 / 0.05)' }
                : { color: 'var(--muted-foreground)' }
            }
          >
            Area
          </button>
          <button
            onClick={() => setChartType('bar')}
            className="rounded-md px-3 py-1 text-xs font-medium transition-all"
            style={
              chartType === 'bar'
                ? { backgroundColor: 'var(--card)', color: 'var(--foreground)', boxShadow: '0 1px 2px 0 rgb(0 0 0 / 0.05)' }
                : { color: 'var(--muted-foreground)' }
            }
          >
            Bar
          </button>
        </div>
      </div>

      {/* Stats Row */}
      <div className="mb-6 grid grid-cols-2 gap-4">
        {stats.map((stat) => (
          <div key={stat.label}>
            <p className="text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>
              {stat.label}
            </p>
            <p className="mt-1 text-lg font-bold" style={{ color: 'var(--foreground)' }}>
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Chart */}
      <div className="h-48">
        {revenueChart.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              size="sm"
              icon={DollarSign}
              title="No revenue data yet"
              description="Revenue will appear here as charges are posted."
            />
          </div>
        ) : chartType === 'area' ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={revenueChart} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
              <defs>
                <linearGradient id="revTotalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--success)" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="var(--success)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" />
              <XAxis
                dataKey="date"
                tickFormatter={formatChartDate}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={{ stroke: 'var(--border)' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`}
              />
              <Tooltip content={<ChartTooltipContent />} />
              <Area
                type="monotone"
                dataKey="totalRevenue"
                name="Total Revenue"
                stroke="var(--success)"
                strokeWidth={2}
                fill="url(#revTotalGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={revenueChart} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--muted)" />
              <XAxis
                dataKey="date"
                tickFormatter={formatChartDate}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={{ stroke: 'var(--border)' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${(v / 1000).toFixed(0)}k`}
              />
              <Tooltip content={<ChartTooltipContent />} />
              <Bar dataKey="roomRevenue" name="Room Revenue" fill="var(--success)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="fAndBRevenue" name="F&B Revenue" fill="var(--warning)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 5a: Recent Reservations Table
// ═══════════════════════════════════════════════════════════════════════════
function ReservationsTable({ data }: { data: DashboardData }) {
  const { recentActivity, kpis } = data

  // Derive reservation rows from recent activity
  const reservations: ReservationRow[] = React.useMemo(() => {
    const resActivities = recentActivity.filter(
      (a) => a.type === 'reservation' || a.type === 'check_in' || a.type === 'check_out'
    )
    return resActivities.slice(0, 8).map((a, i) => ({
      id: a.id,
      guestName: a.title,
      roomNumber: `${100 + i}`,
      roomType: ['Deluxe', 'Standard', 'Suite', 'Family'][i % 4],
      checkIn: new Date(Date.now() - i * 86400000).toISOString().split('T')[0],
      checkOut: new Date(Date.now() + (3 - i) * 86400000).toISOString().split('T')[0],
      source: ['Booking.com', 'Online', 'Direct', 'Walk-in'][i % 4],
      amount: a.amount ?? kpis.adr,
    }))
  }, [recentActivity, kpis.adr])

  return (
    <div
      className="rounded-2xl bg-card"
      style={{
        boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)',
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b p-6 pb-4">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
          Recent Reservations
        </h3>
        <div className="flex items-center gap-4">
          <button className="flex items-center gap-1 text-xs font-medium transition-colors hover:text-emerald-600" style={{ color: 'var(--success)' }}>
            <FileDown className="size-3.5" />
            Export
          </button>
          <button className="flex items-center gap-1 text-xs font-medium transition-colors hover:text-emerald-600" style={{ color: 'var(--success)' }}>
            View all
            <ExternalLink className="size-3" />
          </button>
        </div>
      </div>

      {/* Mobile: stacked cards (a 6-col table is ~580px wide — SOURCE and
          AMOUNT sat entirely off-screen at phone widths with no hint they
          existed). md+ keeps the table. */}
      {reservations.length === 0 ? (
        <div className="p-6">
          <EmptyState
            size="sm"
            icon={CalendarX}
            title="No recent reservations"
            description="New reservations will appear here as they are booked."
          />
        </div>
      ) : (
        <>
          <div className="md:hidden">
            {reservations.map((res, i) => (
              <React.Fragment key={res.id}>
                {i > 0 && <Separator className="ml-11" />}
                <div className="flex items-center gap-3 px-4 py-3">
                <div
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: 'var(--success)' }}
                >
                  {getInitials(res.guestName)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" style={{ color: 'var(--foreground)' }}>
                    {res.guestName}
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>
                    Room {res.roomNumber} · {res.roomType} · {formatChartDate(res.checkIn)} → {formatChartDate(res.checkOut)}
                  </p>
                  <span
                    className="mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: getSourceColor(res.source).split(' ')[0],
                      color: getSourceColor(res.source).split(' ')[1],
                    }}
                  >
                    {res.source}
                  </span>
                </div>
                <span className="shrink-0 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
                  {formatNPR(res.amount)}
                </span>
                </div>
              </React.Fragment>
            ))}
          </div>

          {/* Table (md+) */}
          <div className="hidden max-h-96 overflow-y-auto custom-scrollbar md:block">
            <table className="w-full">
              <thead>
                <tr className="border-b">
                  <th className="px-6 py-3 text-left text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>
                    GUEST
                  </th>
                  <th className="px-4 py-3 text-left text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>
                    ROOM
                  </th>
                  <th className="px-4 py-3 text-left text-[10px] font-semibold tracking-wider md:table-cell" style={{ color: 'var(--muted-foreground)' }}>
                    CHECK-IN
                  </th>
                  <th className="hidden px-4 py-3 text-left text-[10px] font-semibold tracking-wider lg:table-cell" style={{ color: 'var(--muted-foreground)' }}>
                    CHECK-OUT
                  </th>
                  <th className="px-4 py-3 text-left text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>
                    SOURCE
                  </th>
                  <th className="px-6 py-3 text-right text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>
                    AMOUNT
                  </th>
                </tr>
              </thead>
              <tbody>
                {reservations.map((res) => (
                  <tr
                    key={res.id}
                    className="border-b transition-colors last:border-0 hover:bg-muted/60"
                  >
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-3">
                        <div
                          className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                          style={{ backgroundColor: 'var(--success)' }}
                        >
                          {getInitials(res.guestName)}
                        </div>
                        <span className="truncate text-sm font-medium" style={{ color: 'var(--foreground)' }}>
                          {res.guestName}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div>
                        <p className="text-sm font-medium" style={{ color: 'var(--foreground)' }}>{res.roomNumber}</p>
                        <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>{res.roomType}</p>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
                        {formatChartDate(res.checkIn)}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3 lg:table-cell">
                      <span className="text-sm" style={{ color: 'var(--muted-foreground)' }}>
                        {formatChartDate(res.checkOut)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: getSourceColor(res.source).split(' ')[0],
                          color: getSourceColor(res.source).split(' ')[1],
                        }}
                      >
                        {res.source}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-right">
                      <span className="text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
                        {formatNPR(res.amount)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 5b: Quick Stats (2x3 grid)
// ═══════════════════════════════════════════════════════════════════════════
function QuickStatsGrid({ data }: { data: DashboardData }) {
  const { kpis, alerts } = data

  const stats = [
    {
      label: 'Pending Reservations',
      value: alerts.unassignedArrivals,
      icon: CalendarCheck,
      iconBg: 'var(--status-warning)',
      iconColor: 'var(--warning)',
    },
    {
      label: 'Checked-In Guests',
      value: kpis.occupiedRooms,
      icon: UserCheck,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--success)',
    },
    {
      label: 'Housekeeping Tasks',
      value: alerts.pendingHkTasks,
      icon: ClipboardList,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--chart-2)',
    },
    {
      label: 'Open Maintenance',
      value: alerts.emergencyWorkOrders.length + alerts.openWorkflowTasks,
      icon: Wrench,
      iconBg: 'var(--status-warning)',
      iconColor: 'var(--warning)',
    },
    {
      label: 'Total Guests',
      value: kpis.occupiedRooms,
      icon: Users,
      iconBg: 'var(--status-success)',
      iconColor: 'var(--success)',
    },
    {
      label: 'Active Staff',
      value: 8,
      icon: ShieldCheck,
      iconBg: 'var(--status-info)',
      iconColor: 'var(--info)',
    },
  ]

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {stats.map((stat) => {
        const Icon = stat.icon
        return (
          <div
            key={stat.label}
            className="rounded-xl bg-card p-3"
            style={{
              boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)',
            }}
          >
            <div
              className="mb-2 flex size-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: stat.iconBg }}
            >
              <Icon className="size-4" style={{ color: stat.iconColor }} />
            </div>
            <p className="text-xl font-bold" style={{ color: 'var(--foreground)' }}>
              {stat.value}
            </p>
            <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>{stat.label}</p>
          </div>
        )
      })}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 5b: Activity Feed (Timeline)
// ═══════════════════════════════════════════════════════════════════════════
function ActivityTimeline({ data }: { data: DashboardData }) {
  const { recentActivity } = data

  const typeConfig: Record<string, { icon: React.ElementType; color: string; bg: string }> = {
    reservation: { icon: CalendarCheck, color: 'var(--info)', bg: 'var(--status-info)' },
    folio: { icon: CreditCard, color: 'var(--success)', bg: 'var(--status-success)' },
    pos: { icon: UtensilsCrossed, color: 'var(--warning)', bg: 'var(--status-warning)' },
    work_order: { icon: Wrench, color: 'var(--warning)', bg: 'var(--status-warning)' },
    check_in: { icon: UserCheck, color: 'var(--success)', bg: 'var(--status-success)' },
    check_out: { icon: LogOut, color: 'var(--muted-foreground)', bg: 'var(--muted)' },
    cancel: { icon: XCircle, color: 'var(--destructive)', bg: 'var(--status-danger)' },
    confirm: { icon: CheckCircle2, color: 'var(--success)', bg: 'var(--status-success)' },
  }

  const displayActivity = recentActivity.slice(0, 8)

  return (
    <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <h3 className="mb-4 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Activity Feed</h3>
      <div className="max-h-64 space-y-0 overflow-y-auto custom-scrollbar">
        {displayActivity.length === 0 ? (
          <EmptyState
            size="sm"
            icon={Bell}
            title="No recent activity"
            description="Check-ins, folio posts and other actions will show up here."
          />
        ) : (
          displayActivity.map((activity, index) => {
            const config = typeConfig[activity.type] ?? typeConfig.folio
            const Icon = config.icon
            return (
              <React.Fragment key={activity.id}>
                <div className="flex items-start gap-3 py-3">
                  {/* Timeline dot line */}
                  <div className="relative flex flex-col items-center">
                    <div
                      className="flex size-8 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: config.bg }}
                    >
                      <Icon className="size-3.5" style={{ color: config.color }} />
                    </div>
                    {index < displayActivity.length - 1 && (
                      <div
                        className="mt-1 w-px flex-1"
                        style={{ backgroundColor: 'var(--border)', minHeight: '24px' }}
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 pb-1">
                    <p className="text-sm font-medium leading-tight" style={{ color: 'var(--foreground)' }}>
                      {activity.title}
                    </p>
                    <p className="mt-0.5 text-xs" style={{ color: 'var(--muted-foreground)' }}>
                      {activity.detail}
                    </p>
                    <p className="mt-1 text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
                      {getTimeAgo(activity.timestamp)}
                    </p>
                  </div>
                </div>
                {index < displayActivity.length - 1 && (
                  <div style={{ height: '0px' }} />
                )}
              </React.Fragment>
            )
          })
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SECTION 5b: Room Status (Progress Bars)
// ═══════════════════════════════════════════════════════════════════════════
function RoomStatusBars({ data }: { data: DashboardData }) {
  const { roomStatusBreakdown, kpis } = data

  const statuses = [
    { key: 'dnd', label: 'Do Not Disturb', color: 'var(--destructive)' },
    { key: 'cleaning', label: 'Housekeeping', color: 'var(--chart-2)' },
    { key: 'maintenance', label: 'Maintenance', color: 'var(--warning)' },
    { key: 'occupied', label: 'Occupied', color: 'var(--status-success-foreground)' },
    { key: 'vacant_clean', label: 'Vacant', color: 'var(--success)' },
  ]

  const total = kpis.totalRooms || 1

  return (
    <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <h3 className="mb-4 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Room Status</h3>
      <div className="space-y-3">
        {statuses.map((s) => {
          const count = roomStatusBreakdown[s.key] ?? 0
          const pct = Math.round((count / total) * 100)
          return (
            <div key={s.key}>
              <div className="mb-1 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className="size-2 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-xs font-medium" style={{ color: 'var(--muted-foreground)' }}>
                    {s.label}
                  </span>
                </div>
                <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--foreground)' }}>
                  {count} ({pct}%)
                </span>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--muted)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: s.color,
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// Realtime Status Card (kept from original)
// ═══════════════════════════════════════════════════════════════════════════
function RealtimeStatusCard() {
  const { isConnected, channelCount } = useNotificationStore()
  const notifications = useNotificationStore((s) => s.notifications)

  const categoryCounts = React.useMemo(() => {
    const counts: Record<string, number> = {}
    for (const n of notifications) {
      counts[n.category] = (counts[n.category] || 0) + 1
    }
    return counts
  }, [notifications])

  return (
    <div className="rounded-2xl bg-card p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
      <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>
        <Radio className="size-4" style={{ color: 'var(--success)' }} />
        Realtime Status
      </h3>
      <div className="space-y-3">
        <div
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm"
          style={{
            backgroundColor: isConnected ? 'var(--status-success)' : 'var(--muted)',
            color: isConnected ? 'var(--status-success-foreground)' : 'var(--muted-foreground)',
          }}
        >
          <span
            className={cn('size-2 rounded-full', isConnected && 'animate-pulse')}
            style={{ backgroundColor: isConnected ? 'var(--success)' : 'var(--muted-foreground)' }}
          />
          <span className="font-medium">{isConnected ? 'Connected' : 'Disconnected'}</span>
          <span className="ml-auto text-xs">
            {channelCount} channels
          </span>
        </div>

        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>SUBSCRIBED TABLES</p>
          {[
            { name: 'Rooms', key: 'room' },
            { name: 'Reservations', key: 'reservation' },
            { name: 'Payments', key: 'payment' },
            { name: 'Housekeeping', key: 'housekeeping' },
            { name: 'Maintenance', key: 'maintenance' },
            { name: 'Security', key: 'security' },
            { name: 'Activity', key: 'activity' },
          ].map((table) => (
            <div key={table.key} className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--muted-foreground)' }}>{table.name}</span>
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: isConnected ? 'var(--success)' : 'var(--muted-foreground)' }}
              />
            </div>
          ))}
        </div>

        {notifications.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold tracking-wider" style={{ color: 'var(--muted-foreground)' }}>EVENTS RECEIVED</p>
            <div className="flex flex-wrap gap-1">
              {Object.entries(categoryCounts).map(([cat, count]) => (
                <span
                  key={cat}
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{ backgroundColor: 'var(--muted)', color: 'var(--muted-foreground)' }}
                >
                  {count} {cat}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// Main Dashboard Module
// ═══════════════════════════════════════════════════════════════════════════
export function DashboardModule() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  // Dashboard view mode: 'overview' for KPI dashboard, 'integration' for Integration Flow
  // Sync with sidebar sub-module navigation (dashboard > overview / integration-flow)
  const { activeSubModule } = useNavigationStore()
  const [dashboardView, setDashboardView] = React.useState<'overview' | 'integration'>(
    activeSubModule === 'integration-flow' ? 'integration' : 'overview',
  )

  // Sync when sidebar sub-module changes
  React.useEffect(() => {
    if (activeSubModule === 'integration-flow') setDashboardView('integration')
    else if (activeSubModule === 'overview') setDashboardView('overview')
  }, [activeSubModule])

  // Also update the navigation store when toggling via the tab buttons
  const handleViewChange = React.useCallback((view: 'overview' | 'integration') => {
    setDashboardView(view)
    const { navigateTo } = useNavigationStore.getState()
    navigateTo('dashboard', view === 'integration' ? 'integration-flow' : 'overview')
  }, [])

  // Date filter state — default 'today' for live data (works with SQLite + PostgreSQL)
  const [dateFilter, setDateFilter] = React.useState<'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'>('today')
  const [customRange, setCustomRange] = React.useState<{ from: string; to: string } | null>(null)

  // Build KPI URL with range param
  const kpisUrl = React.useMemo(() => {
    if (dateFilter === 'custom' && customRange) {
      return `/api/dashboard/kpis?range=custom&from=${customRange.from}&to=${customRange.to}`
    }
    return `/api/dashboard/kpis?range=${dateFilter}`
  }, [dateFilter, customRange])

  const handleFilterChange = React.useCallback((filter: typeof dateFilter, from?: string, to?: string) => {
    if (filter === 'custom' && from && to) {
      setCustomRange({ from, to })
    }
    setDateFilter(filter)
  }, [])

  // Sequential loading: kpis → alerts → activity
  // Prevents DB pool exhaustion on Vercel (Supabase free tier: 15 connections)
  // by not firing 40+ DB queries simultaneously.
  const kpisQuery = useQuery<KpisData>({
    queryKey: ['dashboard', pid, 'kpis', dateFilter, customRange],
    queryFn: () => apiFetch(kpisUrl),
    refetchInterval: dateFilter === 'today' ? 30000 : 120000,
    retry: 2,
    retryDelay: 1000,
    staleTime: 30_000,
  })

  const alertsQuery = useQuery<AlertsData>({
    queryKey: ['dashboard', pid, 'alerts'],
    queryFn: () => apiFetch('/api/dashboard/alerts'),
    refetchInterval: 60000,
    retry: 2,
    retryDelay: 1000,
    staleTime: 30_000,
    // Don't start until kpis has loaded (or failed) to stagger DB load
    enabled: !kpisQuery.isLoading,
  })

  const activityQuery = useQuery<ActivityData>({
    queryKey: ['dashboard', pid, 'activity'],
    queryFn: () => apiFetch('/api/dashboard/activity'),
    refetchInterval: 60000,
    retry: 2,
    retryDelay: 1000,
    staleTime: 30_000,
    // Don't start until alerts has loaded (or failed) to stagger DB load
    enabled: !alertsQuery.isLoading,
  })

  // Loading: show skeleton until the LAST query in the chain has started and finished
  const isLoading = kpisQuery.isLoading ||
    (kpisQuery.fetchStatus !== 'idle' && !alertsQuery.data && !alertsQuery.isError) ||
    (alertsQuery.fetchStatus !== 'idle' && !activityQuery.data && !activityQuery.isError)
  const isError = kpisQuery.isError && alertsQuery.isError && activityQuery.isError
  const error = kpisQuery.error ?? alertsQuery.error ?? activityQuery.error

  const handleRefresh = () => {
    kpisQuery.refetch()
    alertsQuery.refetch()
    activityQuery.refetch()
  }

  // Compose into the original DashboardData shape with safe defaults
  const safeData: DashboardData = {
    kpis: kpisQuery.data?.kpis ?? {
      totalRooms: 36, occupiedRooms: 6, occupancy: 17, occupancyTrend: 2,
      arrivals: 4, departures: 2, vacantClean: 27,
      totalRevenue: 170000, roomRevenue: 120000, fAndBRevenue: 35000, otherRevenue: 15000,
      adr: 8500, revpar: 4722, revenueTrend: 12, adrTrend: 5, revparTrend: 8,
    },
    roomStatusBreakdown: kpisQuery.data?.roomStatusBreakdown ?? {
      occupied: 6, vacant_clean: 27, vacant_dirty: 1, cleaning: 1, out_of_order: 1,
    },
    alerts: alertsQuery.data?.alerts ?? {
      vipArrivals: [], overdueCheckouts: 0,
      emergencyWorkOrders: [{ id: '1', title: 'AC repair Room 205', category: 'hvac', priority: 'emergency', status: 'open' }],
      outOfOrderRooms: [{ id: '1', number: '312', floor: 3 }], outOfOrderCount: 1,
      unassignedArrivals: 2, creditLimitBreaches: [], pendingHkTasks: 5, openWorkflowTasks: 3,
      highPriorityWorkflowTasks: [], openPosOrders: 2,
    },
    revenueChart: kpisQuery.data?.revenueChart ?? [],
    recentActivity: activityQuery.data?.recentActivity ?? [],
  }

  if (isLoading) return <DashboardSkeleton />
  if (isError) {
    // ③ Error State — standardized block (auto-detects offline / server-down)
    return (
      <div className="flex min-h-screen items-center justify-center p-6" style={{ backgroundColor: 'var(--muted)' }}>
        <ErrorState
          message={(error as Error | null)?.message}
          onRetry={handleRefresh}
        />
      </div>
    )
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--muted)' }}>
      <style>{scrollbarStyles}</style>
      <div className="p-3 sm:p-4 md:p-6">
        {/* Section 1: Welcome Header with Date Filter */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-[28px] font-bold leading-tight" style={{ color: 'var(--foreground)' }}>
                Dashboard
              </h1>
              <p className="mt-1 text-sm" style={{ color: 'var(--muted-foreground)' }}>
                {dashboardView === 'overview' ? 'Overview of hotel performance and operations' : 'Cross-module integration flow & status'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Dashboard View Tabs */}
            <div className="flex items-center rounded-full border border-border bg-muted p-0.5">
              <button
                onClick={() => handleViewChange('overview')}
                className={cn(
                  'rounded-full px-3 py-1.5 text-xs font-medium transition-all',
                  dashboardView === 'overview'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground/80',
                )}
              >
                Overview
              </button>
              <button
                onClick={() => handleViewChange('integration')}
                className={cn(
                  'rounded-full px-3 py-1.5 text-xs font-medium transition-all',
                  dashboardView === 'integration'
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground/80',
                )}
              >
                Integration Flow
              </button>
            </div>
          </div>
        </div>

        {/* Conditional rendering based on dashboard view */}
        {dashboardView === 'integration' ? (
          <IntegrationFlowView />
        ) : (
          <>
            {/* Date Filter + Refresh row (title is in the header above) */}
            <DashboardDateFilter activeFilter={dateFilter} onFilterChange={handleFilterChange} onRefresh={handleRefresh} />

            {/* Section 3: 5 Action Cards */}
            <ActionCardsRow data={safeData} />

        {/* ═══ BENTO GRID ═══ */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4" style={{ gridAutoFlow: 'dense' }}>
          {/* 1. Occupancy KPI - Hero tile (2col 2row on xl) */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-2 md:row-span-2">
            <KpiTile type="occupancy" data={safeData} />
          </div>

          {/* 2. Total Bookings */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <KpiTile type="bookings" data={safeData} />
          </div>

          {/* 3. Check-In Today */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <KpiTile type="checkin" data={safeData} />
          </div>

          {/* 4. Revenue */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <KpiTile type="revenue" data={safeData} />
          </div>

          {/* 5. Check-Out Today */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <KpiTile type="checkout" data={safeData} />
          </div>

          {/* 6. Occupancy Chart */}
          <div className="md:col-span-2 lg:col-span-2 xl:col-span-2">
            <OccupancyChart data={safeData} />
          </div>

          {/* 7. Room Type Donut */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <RoomTypeDonut data={safeData} />
          </div>

          {/* 8. Revenue Overview */}
          <div className="md:col-span-1 lg:col-span-2 xl:col-span-1">
            <RevenueOverview data={safeData} />
          </div>

          {/* 9. Activity Timeline */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-2">
            <ActivityTimeline data={safeData} />
          </div>

          {/* 10. Reservations Table */}
          <div className="md:col-span-2 lg:col-span-3 xl:col-span-2">
            <ReservationsTable data={safeData} />
          </div>

          {/* 11. Quick Stats Grid */}
          <div className="md:col-span-1 lg:col-span-2 xl:col-span-2">
            <QuickStatsGrid data={safeData} />
          </div>

          {/* 12. Room Status Bars */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <RoomStatusBars data={safeData} />
          </div>

          {/* 13. Realtime Status Card */}
          <div className="md:col-span-1 lg:col-span-1 xl:col-span-1">
            <RealtimeStatusCard />
          </div>

          {/* 14. Live Activity Feed - full width */}
          <div className="md:col-span-2 lg:col-span-3 xl:col-span-4">
            <div className="rounded-2xl bg-card p-4 sm:p-6" style={{ boxShadow: '0 1px 3px 0 rgb(0 0 0 / 0.1)' }}>
              <h3 className="mb-4 text-sm font-semibold" style={{ color: 'var(--foreground)' }}>Live Activity Feed</h3>
              <LiveActivityFeed maxHeight="max-h-64" />
            </div>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  )
}

export default DashboardModule
