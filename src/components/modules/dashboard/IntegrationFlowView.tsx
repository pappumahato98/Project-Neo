'use client'

import * as React from 'react'
import { apiFetch } from '@/lib/api'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, ArrowDownRight, ArrowUpRight, Building2, UtensilsCrossed,
  BedDouble, Calculator, Moon, AlertTriangle, CheckCircle2, Clock,
  XCircle, CreditCard, Receipt, DoorOpen, Repeat2, Activity,
  RefreshCw, Loader2, ChevronRight, Zap, FileText, ShoppingBag,
  LogOut, UserCheck, DollarSign,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/format'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'

// ─── Types ────────────────────────────────────────────────────────────────

interface RoomStatusData {
  totalRooms: number
  occupiedByReservations: number
  discrepancies: Array<{ id: string; number: string; currentStatus: string; expectedStatus: string }>
}

interface PendingRatePost {
  id: string
  roomNumber: string
  guestName: string
  rate: number
  date: string
}

interface UnsettledFolio {
  id: string
  guestName: string
  roomNumber: string
  balance: number
  checkedOutAt: string
}

interface PosRoomCharge {
  id: string
  outletName: string
  amount: number
  roomNumber: string
  guestName: string
  createdAt: string
}

interface VoidedTransaction {
  id: string
  originalType: string
  amount: number
  voidedAt: string
  hasReversal: boolean
  module: string
}

interface ExpectedDeparture {
  id: string
  guestName: string
  roomNumber: string
  expectedCheckout: string
}

interface CrossModuleActivity {
  id: string
  type: 'check_in_room_status' | 'pos_room_charge' | 'folio_settlement' | 'void_reversal' | 'check_out_hk' | 'rate_posting'
  description: string
  sourceModule: string
  targetModule: string
  timestamp: string
  metadata?: Record<string, unknown>
}

interface IntegrationStatusData {
  pendingRatePostings: PendingRatePost[]
  unsettledFolios: UnsettledFolio[]
  posRoomCharges: PosRoomCharge[]
  voidedTransactions: VoidedTransaction[]
  expectedDepartures: ExpectedDeparture[]
  recentActivity: CrossModuleActivity[]
}

// ─── Module Color Constants ───────────────────────────────────────────────

const MODULE_COLORS = {
  frontDesk: {
    bg: 'bg-emerald-50',
    border: 'border-emerald-300',
    text: 'text-emerald-700',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    dot: 'bg-emerald-500',
    icon: 'text-emerald-600',
    gradient: 'from-emerald-500 to-teal-500',
    ring: 'ring-emerald-200',
  },
  pos: {
    bg: 'bg-orange-50',
    border: 'border-orange-300',
    text: 'text-orange-700',
    badge: 'bg-orange-100 text-orange-800 border-orange-200',
    dot: 'bg-orange-500',
    icon: 'text-orange-600',
    gradient: 'from-orange-500 to-amber-500',
    ring: 'ring-orange-200',
  },
  roomMgmt: {
    bg: 'bg-purple-50',
    border: 'border-purple-300',
    text: 'text-purple-700',
    badge: 'bg-purple-100 text-purple-800 border-purple-200',
    dot: 'bg-purple-500',
    icon: 'text-purple-600',
    gradient: 'from-purple-500 to-violet-500',
    ring: 'ring-purple-200',
  },
  accounting: {
    bg: 'bg-sky-50',
    border: 'border-sky-300',
    text: 'text-sky-700',
    badge: 'bg-sky-100 text-sky-800 border-sky-200',
    dot: 'bg-sky-500',
    icon: 'text-sky-600',
    gradient: 'from-sky-500 to-blue-500',
    ring: 'ring-sky-200',
  },
  nightAudit: {
    bg: 'bg-slate-50',
    border: 'border-slate-300',
    text: 'text-slate-700',
    badge: 'bg-slate-100 text-slate-800 border-slate-200',
    dot: 'bg-slate-500',
    icon: 'text-slate-600',
    gradient: 'from-slate-600 to-slate-800',
    ring: 'ring-slate-200',
  },
} as const

// ─── Flow Data Definitions ────────────────────────────────────────────────

interface FlowConnection {
  id: string
  from: 'frontDesk' | 'pos' | 'roomMgmt' | 'accounting' | 'nightAudit'
  to: 'frontDesk' | 'pos' | 'roomMgmt' | 'accounting' | 'nightAudit'
  label: string
  detail: string
  direction: 'forward' | 'reverse' | 'bidirectional'
}

const FLOW_CONNECTIONS: FlowConnection[] = [
  {
    id: 'fd-rm-checkin',
    from: 'frontDesk',
    to: 'roomMgmt',
    label: 'Check-In',
    detail: 'check-in → room occupied',
    direction: 'forward',
  },
  {
    id: 'fd-rm-checkout',
    from: 'frontDesk',
    to: 'roomMgmt',
    label: 'Check-Out',
    detail: 'check-out → vacant_dirty + HK task',
    direction: 'forward',
  },
  {
    id: 'fd-ac-folio',
    from: 'frontDesk',
    to: 'accounting',
    label: 'Folio Charges',
    detail: 'folio charges → journal entries',
    direction: 'forward',
  },
  {
    id: 'fd-ac-payment',
    from: 'frontDesk',
    to: 'accounting',
    label: 'Payments',
    detail: 'payments → settlements',
    direction: 'forward',
  },
  {
    id: 'pos-fd-charge',
    from: 'pos',
    to: 'frontDesk',
    label: 'Charge to Room',
    detail: 'charge_to_room → folio transaction',
    direction: 'forward',
  },
  {
    id: 'pos-ac-cash',
    from: 'pos',
    to: 'accounting',
    label: 'Cash Sales',
    detail: 'DR Cash / CR Revenue',
    direction: 'forward',
  },
  {
    id: 'pos-ac-room',
    from: 'pos',
    to: 'accounting',
    label: 'Room Charges',
    detail: 'DR AR / CR Revenue',
    direction: 'forward',
  },
  {
    id: 'rm-ac-rate',
    from: 'roomMgmt',
    to: 'accounting',
    label: 'Rate Posting',
    detail: 'room rate posting → journal entries',
    direction: 'forward',
  },
  {
    id: 'na-all',
    from: 'nightAudit',
    to: 'accounting',
    label: 'Night Audit',
    detail: 'auto-post room rates, auto check-out',
    direction: 'forward',
  },
]

// ─── Module Card for Flow Diagram ─────────────────────────────────────────

interface ModuleNodeProps {
  label: string
  icon: React.ReactNode
  colorKey: keyof typeof MODULE_COLORS
  isActive?: boolean
  count?: number
}

function ModuleNode({ label, icon, colorKey, isActive = true, count }: ModuleNodeProps) {
  const colors = MODULE_COLORS[colorKey]
  return (
    <div
      className={cn(
        'relative flex flex-col items-center gap-2 rounded-xl border-2 p-4 transition-all duration-200',
        colors.border,
        colors.bg,
        isActive ? 'shadow-md' : 'opacity-50 shadow-none',
      )}
    >
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            'absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white',
            colors.dot,
          )}
        >
          {count}
        </span>
      )}
      <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg', colors.bg)}>
        <div className={cn('scale-110', colors.icon)}>{icon}</div>
      </div>
      <span className={cn('text-xs font-semibold', colors.text)}>{label}</span>
    </div>
  )
}

// ─── Flow Arrow Component ─────────────────────────────────────────────────

function FlowArrow({ connection, index }: { connection: FlowConnection; index: number }) {
  const fromColors = MODULE_COLORS[connection.from]
  const toColors = MODULE_COLORS[connection.to]

  return (
    <div className="group flex items-center gap-1">
      <div className="flex items-center gap-1.5">
        <span className={cn('h-2 w-2 rounded-full', fromColors.dot)} />
        <span className="text-[10px] font-medium text-gray-500">{connection.label}</span>
        <ArrowRight className="h-3 w-3 text-gray-400" />
        <span className={cn('h-2 w-2 rounded-full', toColors.dot)} />
      </div>
      <span className="max-w-0 overflow-hidden whitespace-nowrap text-[9px] text-gray-400 transition-all duration-200 group-hover:max-w-xs group-hover:ml-1">
        {connection.detail}
      </span>
    </div>
  )
}

// ─── Main Flow Diagram Section ────────────────────────────────────────────

function ModuleFlowDiagram({ statusData }: { statusData: IntegrationStatusData | null }) {
  const pendingCount = statusData?.pendingRatePostings?.length ?? 0
  const unsettledCount = statusData?.unsettledFolios?.length ?? 0
  const posChargeCount = statusData?.posRoomCharges?.length ?? 0
  const expectedDepCount = statusData?.expectedDepartures?.length ?? 0

  return (
    <Card className="border-0 shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-sky-500">
              <Zap className="h-4 w-4 text-white" />
            </div>
            <div>
              <CardTitle className="text-base font-semibold text-gray-900">Module Integration Flow</CardTitle>
              <CardDescription className="text-xs">Data flow between Front Desk, POS, Room Management & Accounting</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="text-[10px]">Live</Badge>
        </div>
      </CardHeader>
      <CardContent>
        {/* Desktop Flow Diagram */}
        <div className="hidden md:block">
          {/* Top Row: Front Desk and POS */}
          <div className="flex items-start justify-center gap-8">
            <ModuleNode
              label="Front Desk"
              icon={<Building2 className="h-5 w-5" />}
              colorKey="frontDesk"
              count={expectedDepCount}
            />
            <ModuleNode
              label="Point of Sale"
              icon={<UtensilsCrossed className="h-5 w-5" />}
              colorKey="pos"
              count={posChargeCount}
            />
          </div>

          {/* Connection Arrows: FD ↔ POS */}
          <div className="flex justify-center py-2">
            <div className="flex flex-col items-center gap-0.5">
              <div className="flex items-center gap-2 text-[10px]">
                <span className="text-emerald-600 font-medium">Charge to Room</span>
                <ArrowRight className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-orange-600 font-medium">Folio Txn</span>
              </div>
              <div className="relative h-8 w-px bg-gradient-to-b from-emerald-300 to-orange-300">
                <div className="absolute -left-6 top-1/2 -translate-y-1/2 text-[9px] text-gray-400">via reservationId</div>
              </div>
            </div>
          </div>

          {/* Middle Row: Room Management and Accounting */}
          <div className="flex items-start justify-center gap-8">
            <ModuleNode
              label="Room Management"
              icon={<BedDouble className="h-5 w-5" />}
              colorKey="roomMgmt"
              count={pendingCount}
            />
            <ModuleNode
              label="Accounting"
              icon={<Calculator className="h-5 w-5" />}
              colorKey="accounting"
              count={unsettledCount}
            />
          </div>

          {/* Night Audit Row */}
          <div className="mt-4 flex justify-center">
            <ModuleNode
              label="Night Audit"
              icon={<Moon className="h-5 w-5" />}
              colorKey="nightAudit"
            />
          </div>

          {/* Connection Details Grid */}
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-gray-100 bg-gray-50/50 p-3">
            <div className="space-y-1.5">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Front Desk → Room Mgmt</h4>
              <FlowArrow connection={FLOW_CONNECTIONS[0]} index={0} />
              <FlowArrow connection={FLOW_CONNECTIONS[1]} index={1} />
            </div>
            <div className="space-y-1.5">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Front Desk → Accounting</h4>
              <FlowArrow connection={FLOW_CONNECTIONS[2]} index={2} />
              <FlowArrow connection={FLOW_CONNECTIONS[3]} index={3} />
            </div>
            <div className="space-y-1.5">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">POS → Front Desk / Accounting</h4>
              <FlowArrow connection={FLOW_CONNECTIONS[4]} index={4} />
              <FlowArrow connection={FLOW_CONNECTIONS[5]} index={5} />
              <FlowArrow connection={FLOW_CONNECTIONS[6]} index={6} />
            </div>
            <div className="space-y-1.5">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Room Mgmt / Night Audit → Accounting</h4>
              <FlowArrow connection={FLOW_CONNECTIONS[7]} index={7} />
              <FlowArrow connection={FLOW_CONNECTIONS[8]} index={8} />
            </div>
          </div>
        </div>

        {/* Mobile Flow Diagram - Simplified vertical layout */}
        <div className="md:hidden space-y-3">
          <div className="flex items-center justify-center">
            <ModuleNode label="Front Desk" icon={<Building2 className="h-5 w-5" />} colorKey="frontDesk" count={expectedDepCount} />
          </div>
          <div className="flex justify-center">
            <div className="flex flex-col items-center gap-0.5">
              <ArrowDownRight className="h-4 w-4 text-emerald-400" />
              <span className="text-[9px] text-gray-500">Check-In/Out → Room Status</span>
            </div>
          </div>
          <div className="flex items-center justify-around">
            <ModuleNode label="POS" icon={<UtensilsCrossed className="h-5 w-5" />} colorKey="pos" count={posChargeCount} />
            <ModuleNode label="Room Mgmt" icon={<BedDouble className="h-5 w-5" />} colorKey="roomMgmt" count={pendingCount} />
          </div>
          <div className="flex justify-center">
            <div className="flex flex-col items-center gap-0.5">
              <ArrowDownRight className="h-4 w-4 text-sky-400" />
              <span className="text-[9px] text-gray-500">Charges → Journal Entries</span>
            </div>
          </div>
          <div className="flex items-center justify-center">
            <ModuleNode label="Accounting" icon={<Calculator className="h-5 w-5" />} colorKey="accounting" count={unsettledCount} />
          </div>
          <div className="flex justify-center">
            <div className="flex flex-col items-center gap-0.5">
              <ArrowDownRight className="h-4 w-4 text-slate-400" />
              <span className="text-[9px] text-gray-500">Auto-post rates, auto check-out</span>
            </div>
          </div>
          <div className="flex items-center justify-center">
            <ModuleNode label="Night Audit" icon={<Moon className="h-5 w-5" />} colorKey="nightAudit" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Status Card Component ────────────────────────────────────────────────

interface StatusIndicatorProps {
  icon: React.ReactNode
  label: string
  count: number
  severity: 'ok' | 'warning' | 'critical'
  detail?: string
  colorKey: keyof typeof MODULE_COLORS
}

function StatusIndicator({ icon, label, count, severity, detail, colorKey }: StatusIndicatorProps) {
  const colors = MODULE_COLORS[colorKey]
  const severityStyles = {
    ok: 'border-green-200 bg-green-50/50',
    warning: 'border-amber-200 bg-amber-50/50',
    critical: 'border-red-200 bg-red-50/50',
  }
  const severityBadge = {
    ok: <Badge className="border-green-200 bg-green-100 text-green-800 text-[10px]">OK</Badge>,
    warning: <Badge className="border-amber-200 bg-amber-100 text-amber-800 text-[10px]">Pending</Badge>,
    critical: <Badge className="border-red-200 bg-red-100 text-red-800 text-[10px]">Action Required</Badge>,
  }

  return (
    <div className={cn('flex items-start gap-3 rounded-lg border p-3 transition-all', severityStyles[severity])}>
      <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', colors.bg)}>
        <div className={colors.icon}>{icon}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-gray-800 truncate">{label}</span>
          {count > 0 ? severityBadge[severity] : severityBadge.ok}
        </div>
        <div className="mt-1 flex items-baseline gap-1.5">
          <span className="text-lg font-bold tabular-nums text-gray-900">{count}</span>
          <span className="text-[10px] text-gray-500">items</span>
        </div>
        {detail && <p className="mt-0.5 text-[10px] text-gray-500 truncate">{detail}</p>}
      </div>
    </div>
  )
}

// ─── Cross-Module Status Cards Section ────────────────────────────────────

function CrossModuleStatusCards({ statusData, isLoading }: { statusData: IntegrationStatusData | null; isLoading: boolean }) {
  if (isLoading) {
    return (
      <Card className="border-0 shadow-md">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold text-gray-900">Cross-Module Status</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3 rounded-lg border border-gray-100 p-3">
                <Skeleton className="h-9 w-9 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-5 w-12" />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  const pendingRates = statusData?.pendingRatePostings?.length ?? 0
  const unsettledFolios = statusData?.unsettledFolios?.length ?? 0
  const roomCharges = statusData?.posRoomCharges?.length ?? 0
  const voidedNoReversal = statusData?.voidedTransactions?.filter(v => !v.hasReversal)?.length ?? 0
  const expectedDep = statusData?.expectedDepartures?.length ?? 0

  return (
    <Card className="border-0 shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-red-500">
            <Activity className="h-4 w-4 text-white" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold text-gray-900">Cross-Module Status</CardTitle>
            <CardDescription className="text-xs">Real-time indicators for pending cross-module operations</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <StatusIndicator
            icon={<BedDouble className="h-4 w-4" />}
            label="Pending Room Rate Postings"
            count={pendingRates}
            severity={pendingRates > 10 ? 'critical' : pendingRates > 0 ? 'warning' : 'ok'}
            detail={pendingRates > 0 ? `${pendingRates} unposted charge${pendingRates > 1 ? 's' : ''}` : 'All rates posted'}
            colorKey="roomMgmt"
          />
          <StatusIndicator
            icon={<FileText className="h-4 w-4" />}
            label="Unsettled Folios"
            count={unsettledFolios}
            severity={unsettledFolios > 5 ? 'critical' : unsettledFolios > 0 ? 'warning' : 'ok'}
            detail={unsettledFolios > 0 ? 'Checked-out with balance > 0' : 'All folios settled'}
            colorKey="frontDesk"
          />
          <StatusIndicator
            icon={<ShoppingBag className="h-4 w-4" />}
            label="POS Room Charges"
            count={roomCharges}
            severity={roomCharges > 0 ? 'warning' : 'ok'}
            detail={roomCharges > 0 ? 'Orders charged to rooms' : 'No pending room charges'}
            colorKey="pos"
          />
          <StatusIndicator
            icon={<XCircle className="h-4 w-4" />}
            label="Voided w/o Reversal"
            count={voidedNoReversal}
            severity={voidedNoReversal > 0 ? 'critical' : 'ok'}
            detail={voidedNoReversal > 0 ? 'Missing reversal entries' : 'All voids reversed'}
            colorKey="accounting"
          />
          <StatusIndicator
            icon={<LogOut className="h-4 w-4" />}
            label="Expected Departures In-House"
            count={expectedDep}
            severity={expectedDep > 3 ? 'critical' : expectedDep > 0 ? 'warning' : 'ok'}
            detail={expectedDep > 0 ? 'Should have checked out' : 'All departures processed'}
            colorKey="frontDesk"
          />
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Activity Icon Helper ─────────────────────────────────────────────────

function getActivityIcon(type: CrossModuleActivity['type']) {
  switch (type) {
    case 'check_in_room_status':
      return <UserCheck className="h-3.5 w-3.5" />
    case 'pos_room_charge':
      return <CreditCard className="h-3.5 w-3.5" />
    case 'folio_settlement':
      return <DollarSign className="h-3.5 w-3.5" />
    case 'void_reversal':
      return <Repeat2 className="h-3.5 w-3.5" />
    case 'check_out_hk':
      return <DoorOpen className="h-3.5 w-3.5" />
    case 'rate_posting':
      return <Receipt className="h-3.5 w-3.5" />
    default:
      return <Activity className="h-3.5 w-3.5" />
  }
}

function getActivityColor(type: CrossModuleActivity['type']) {
  switch (type) {
    case 'check_in_room_status':
    case 'check_out_hk':
      return MODULE_COLORS.frontDesk
    case 'pos_room_charge':
      return MODULE_COLORS.pos
    case 'folio_settlement':
    case 'rate_posting':
      return MODULE_COLORS.accounting
    case 'void_reversal':
      return MODULE_COLORS.roomMgmt
    default:
      return MODULE_COLORS.nightAudit
  }
}

function formatTimeAgo(timestamp: string): string {
  const now = new Date()
  const then = new Date(timestamp)
  const diffMs = now.getTime() - then.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays}d ago`
}

// ─── Recent Cross-Module Activity Section ─────────────────────────────────

function RecentCrossModuleActivity({ statusData, isLoading }: { statusData: IntegrationStatusData | null; isLoading: boolean }) {
  const recentActivity = statusData?.recentActivity

  // Build summary counts by type
  const typeCounts = React.useMemo(() => {
    const counts: Record<string, number> = {}
    const items = recentActivity ?? []
    for (const a of items) {
      counts[a.type] = (counts[a.type] ?? 0) + 1
    }
    return counts
  }, [recentActivity])

  if (isLoading) {
    return (
      <Card className="border-0 shadow-md">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold text-gray-900">Recent Cross-Module Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3">
                <Skeleton className="h-8 w-8 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3 w-3/4" />
                  <Skeleton className="h-2.5 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="border-0 shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-purple-500 to-blue-500">
              <Clock className="h-4 w-4 text-white" />
            </div>
            <div>
              <CardTitle className="text-base font-semibold text-gray-900">Recent Cross-Module Activity</CardTitle>
              <CardDescription className="text-xs">Events that crossed module boundaries</CardDescription>
            </div>
          </div>
          {(recentActivity?.length ?? 0) > 0 && (
            <Badge variant="outline" className="text-[10px]">{recentActivity!.length} events</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {(recentActivity?.length ?? 0) === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-gray-400">
            <CheckCircle2 className="h-8 w-8 mb-2" />
            <p className="text-xs font-medium">No recent cross-module activity</p>
            <p className="text-[10px] mt-1">Activity will appear here when events cross module boundaries</p>
          </div>
        ) : (
          <ScrollArea className="max-h-96">
            <div className="space-y-1.5">
              {(recentActivity ?? []).map((activity, idx) => {
                const colors = getActivityColor(activity.type)
                const icon = getActivityIcon(activity.type)
                return (
                  <div
                    key={activity.id ?? idx}
                    className="group flex items-start gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-gray-50"
                  >
                    <div className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', colors.bg)}>
                      <div className={colors.icon}>{icon}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-gray-800 leading-snug">{activity.description}</p>
                      <div className="mt-0.5 flex items-center gap-2">
                        <Badge variant="outline" className={cn('text-[9px] px-1.5 py-0', colors.badge)}>
                          {activity.sourceModule}
                        </Badge>
                        <ChevronRight className="h-2.5 w-2.5 text-gray-300" />
                        <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-gray-200 bg-gray-50 text-gray-600">
                          {activity.targetModule}
                        </Badge>
                        <span className="text-[10px] text-gray-400 ml-auto">{formatTimeAgo(activity.timestamp)}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </ScrollArea>
        )}

        {/* Activity Summary */}
        {(recentActivity?.length ?? 0) > 0 && (
          <>
            <Separator className="my-3" />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {Object.entries(typeCounts).map(([type, count]) => {
                const colors = getActivityColor(type as CrossModuleActivity['type'])
                const typeLabels: Record<string, string> = {
                  check_in_room_status: 'Check-Ins',
                  pos_room_charge: 'POS Charges',
                  folio_settlement: 'Settlements',
                  void_reversal: 'Void Reversals',
                  check_out_hk: 'Check-Outs',
                  rate_posting: 'Rate Postings',
                }
                return (
                  <div key={type} className="flex items-center gap-1.5 text-[10px]">
                    <span className={cn('h-1.5 w-1.5 rounded-full', colors.dot)} />
                    <span className="text-gray-500">{typeLabels[type] ?? type}</span>
                    <span className="font-semibold text-gray-700">{count}</span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Pending Items Detail Panels ──────────────────────────────────────────

function PendingDetailPanel({ statusData, isLoading }: { statusData: IntegrationStatusData | null; isLoading: boolean }) {
  if (isLoading) {
    return (
      <Card className="border-0 shadow-md">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold text-gray-900">Pending Items Detail</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i}>
                <Skeleton className="h-4 w-32 mb-2" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  const pendingRates = statusData?.pendingRatePostings ?? []
  const unsettledFolios = statusData?.unsettledFolios ?? []
  const roomCharges = statusData?.posRoomCharges ?? []
  const expectedDep = statusData?.expectedDepartures ?? []

  const hasContent = pendingRates.length > 0 || unsettledFolios.length > 0 || roomCharges.length > 0 || expectedDep.length > 0

  return (
    <Card className="border-0 shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 to-orange-500">
            <AlertTriangle className="h-4 w-4 text-white" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold text-gray-900">Pending Items Detail</CardTitle>
            <CardDescription className="text-xs">Items requiring cross-module attention</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {!hasContent ? (
          <div className="flex flex-col items-center justify-center py-8 text-gray-400">
            <CheckCircle2 className="h-8 w-8 mb-2" />
            <p className="text-xs font-medium">All clear!</p>
            <p className="text-[10px] mt-1">No pending items requiring cross-module attention</p>
          </div>
        ) : (
          <ScrollArea className="max-h-[480px]">
            <div className="space-y-4">
              {/* Pending Room Rate Postings */}
              {pendingRates.length > 0 && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                    <BedDouble className="h-3.5 w-3.5 text-purple-600" />
                    Pending Room Rate Postings
                    <Badge variant="outline" className="ml-1 text-[9px]">{pendingRates.length}</Badge>
                  </h4>
                  <div className="space-y-1">
                    {pendingRates.slice(0, 10).map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-md bg-purple-50/50 px-3 py-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-purple-800">Rm {item.roomNumber}</span>
                          <span className="text-gray-500">{item.guestName}</span>
                        </div>
                        <span className="font-semibold text-gray-800">{formatCurrency(item.rate)}</span>
                      </div>
                    ))}
                    {pendingRates.length > 10 && (
                      <p className="text-[10px] text-gray-400 px-3">+{pendingRates.length - 10} more</p>
                    )}
                  </div>
                </div>
              )}

              {/* Unsettled Folios */}
              {unsettledFolios.length > 0 && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                    <FileText className="h-3.5 w-3.5 text-emerald-600" />
                    Unsettled Folios
                    <Badge variant="outline" className="ml-1 text-[9px]">{unsettledFolios.length}</Badge>
                  </h4>
                  <div className="space-y-1">
                    {unsettledFolios.slice(0, 10).map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-md bg-emerald-50/50 px-3 py-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-emerald-800">Rm {item.roomNumber}</span>
                          <span className="text-gray-500">{item.guestName}</span>
                        </div>
                        <span className="font-semibold text-red-600">{formatCurrency(item.balance)}</span>
                      </div>
                    ))}
                    {unsettledFolios.length > 10 && (
                      <p className="text-[10px] text-gray-400 px-3">+{unsettledFolios.length - 10} more</p>
                    )}
                  </div>
                </div>
              )}

              {/* POS Room Charges */}
              {roomCharges.length > 0 && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                    <CreditCard className="h-3.5 w-3.5 text-orange-600" />
                    POS Charges to Rooms
                    <Badge variant="outline" className="ml-1 text-[9px]">{roomCharges.length}</Badge>
                  </h4>
                  <div className="space-y-1">
                    {roomCharges.slice(0, 10).map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-md bg-orange-50/50 px-3 py-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-orange-800">{item.outletName}</span>
                          <span className="text-gray-500">Rm {item.roomNumber} · {item.guestName}</span>
                        </div>
                        <span className="font-semibold text-gray-800">{formatCurrency(item.amount)}</span>
                      </div>
                    ))}
                    {roomCharges.length > 10 && (
                      <p className="text-[10px] text-gray-400 px-3">+{roomCharges.length - 10} more</p>
                    )}
                  </div>
                </div>
              )}

              {/* Expected Departures Still In-House */}
              {expectedDep.length > 0 && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                    <LogOut className="h-3.5 w-3.5 text-red-600" />
                    Expected Departures Still In-House
                    <Badge variant="outline" className="ml-1 text-[9px]">{expectedDep.length}</Badge>
                  </h4>
                  <div className="space-y-1">
                    {expectedDep.slice(0, 10).map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-md bg-red-50/50 px-3 py-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-red-800">Rm {item.roomNumber}</span>
                          <span className="text-gray-500">{item.guestName}</span>
                        </div>
                        <span className="text-gray-500">Due: {new Date(item.expectedCheckout).toLocaleDateString()}</span>
                      </div>
                    ))}
                    {expectedDep.length > 10 && (
                      <p className="text-[10px] text-gray-400 px-3">+{expectedDep.length - 10} more</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Main Exported Component ──────────────────────────────────────────────

export function IntegrationFlowView() {
  const [isRefreshing, setIsRefreshing] = React.useState(false)

  // Fetch room status data
  const roomStatusQuery = useQuery<RoomStatusData>({
    queryKey: ['integration', 'room-status'],
    queryFn: () => apiFetch('/api/rooms/status'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch reservations for expected departures
  const reservationsQuery = useQuery({
    queryKey: ['integration', 'reservations'],
    queryFn: () => apiFetch('/api/reservations?status=checked_in&limit=50'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch pending room rate postings
  const pendingRatesQuery = useQuery({
    queryKey: ['integration', 'pending-rates'],
    queryFn: () => apiFetch('/api/room-rate-posting/pending'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch folio data
  const folioQuery = useQuery({
    queryKey: ['integration', 'folios'],
    queryFn: () => apiFetch('/api/folio?limit=50'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch POS orders
  const posQuery = useQuery({
    queryKey: ['integration', 'pos'],
    queryFn: () => apiFetch('/api/pos?limit=50'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch accounting entries
  const accountingQuery = useQuery({
    queryKey: ['integration', 'accounting'],
    queryFn: () => apiFetch('/api/accounting?limit=50'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  // Fetch dashboard KPIs for general stats
  const kpisQuery = useQuery({
    queryKey: ['integration', 'kpis'],
    queryFn: () => apiFetch('/api/dashboard/kpis?range=today'),
    refetchInterval: 60000,
    staleTime: 30_000,
    retry: 1,
  })

  const isAnyLoading = roomStatusQuery.isLoading || reservationsQuery.isLoading || pendingRatesQuery.isLoading

  // Compose integration status data from multiple API responses
  const integrationStatus: IntegrationStatusData = React.useMemo(() => {
    // Pending rate postings
    const pendingRatePostings: PendingRatePost[] = (() => {
      const data = pendingRatesQuery.data as Record<string, unknown> | undefined
      if (!data) return []
      const postings = (data.postings ?? data.pending ?? data.items ?? []) as Array<Record<string, unknown>>
      return postings.map((p: Record<string, unknown>) => ({
        id: String(p.id ?? ''),
        roomNumber: String(p.roomNumber ?? p.room?.number ?? '---'),
        guestName: String(p.guestName ?? p.guest?.name ?? '---'),
        rate: Number(p.rate ?? p.amount ?? 0),
        date: String(p.date ?? p.postDate ?? ''),
      }))
    })()

    // Unsettled folios
    const unsettledFolios: UnsettledFolio[] = (() => {
      const data = folioQuery.data as Record<string, unknown> | undefined
      if (!data) return []
      const folios = (data.folios ?? data.items ?? data.data ?? []) as Array<Record<string, unknown>>
      return folios
        .filter((f: Record<string, unknown>) => {
          const balance = Number(f.balance ?? 0)
          const reservationStatus = String(f.reservationStatus ?? f.status ?? '')
          return balance > 0 && (reservationStatus === 'checked_out' || reservationStatus === 'completed')
        })
        .map((f: Record<string, unknown>) => ({
          id: String(f.id ?? ''),
          guestName: String(f.guestName ?? f.guest?.name ?? '---'),
          roomNumber: String(f.roomNumber ?? f.room?.number ?? '---'),
          balance: Number(f.balance ?? 0),
          checkedOutAt: String(f.checkedOutAt ?? f.updatedAt ?? ''),
        }))
    })()

    // POS room charges
    const posRoomCharges: PosRoomCharge[] = (() => {
      const data = posQuery.data as Record<string, unknown> | undefined
      if (!data) return []
      const orders = (data.orders ?? data.items ?? data.data ?? []) as Array<Record<string, unknown>>
      return orders
        .filter((o: Record<string, unknown>) => {
          const paymentStatus = String(o.paymentStatus ?? o.paymentMethod ?? '')
          return paymentStatus === 'room_charge' || paymentStatus === 'charge_to_room'
        })
        .map((o: Record<string, unknown>) => ({
          id: String(o.id ?? ''),
          outletName: String(o.outletName ?? o.outlet?.name ?? 'POS'),
          amount: Number(o.total ?? o.amount ?? 0),
          roomNumber: String(o.roomNumber ?? o.room?.number ?? '---'),
          guestName: String(o.guestName ?? o.guest?.name ?? '---'),
          createdAt: String(o.createdAt ?? ''),
        }))
    })()

    // Voided transactions without reversal
    const voidedTransactions: VoidedTransaction[] = (() => {
      const data = accountingQuery.data as Record<string, unknown> | undefined
      if (!data) return []
      const entries = (data.entries ?? data.journalEntries ?? data.items ?? data.data ?? []) as Array<Record<string, unknown>>
      return entries
        .filter((e: Record<string, unknown>) => {
          const isVoided = Boolean(e.isVoided ?? e.voided ?? false)
          return isVoided
        })
        .map((e: Record<string, unknown>) => ({
          id: String(e.id ?? ''),
          originalType: String(e.type ?? e.entryType ?? 'entry'),
          amount: Number(e.amount ?? e.debit ?? 0),
          voidedAt: String(e.voidedAt ?? e.updatedAt ?? ''),
          hasReversal: Boolean(e.reversalId ?? e.reversalEntryId ?? false),
          module: String(e.module ?? e.sourceModule ?? 'accounting'),
        }))
    })()

    // Expected departures still checked in
    const expectedDepartures: ExpectedDeparture[] = (() => {
      const data = reservationsQuery.data as Record<string, unknown> | undefined
      if (!data) return []
      const reservations = (data.reservations ?? data.items ?? data.data ?? []) as Array<Record<string, unknown>>
      const today = new Date().toISOString().slice(0, 10)
      return reservations
        .filter((r: Record<string, unknown>) => {
          const status = String(r.status ?? '')
          const checkOut = String(r.checkOut ?? r.checkoutDate ?? '').slice(0, 10)
          return status === 'checked_in' && checkOut <= today
        })
        .map((r: Record<string, unknown>) => ({
          id: String(r.id ?? ''),
          guestName: String(r.guestName ?? r.guest?.name ?? '---'),
          roomNumber: String(r.roomNumber ?? r.room?.number ?? '---'),
          expectedCheckout: String(r.checkOut ?? r.checkoutDate ?? ''),
        }))
    })()

    // Recent cross-module activity - synthesized from all sources
    const recentActivity: CrossModuleActivity[] = (() => {
      const activities: CrossModuleActivity[] = []
      const now = new Date()

      // From reservations: check-ins
      const resData = reservationsQuery.data as Record<string, unknown> | undefined
      if (resData) {
        const reservations = (resData.reservations ?? resData.items ?? resData.data ?? []) as Array<Record<string, unknown>>
        for (const r of reservations.slice(0, 5)) {
          const status = String(r.status ?? '')
          const updatedAt = String(r.updatedAt ?? r.checkedInAt ?? '')
          if (status === 'checked_in' && updatedAt) {
            activities.push({
              id: `checkin-${r.id}`,
              type: 'check_in_room_status',
              description: `Check-in: ${r.guestName ?? 'Guest'} → Room ${r.roomNumber ?? r.room?.number ?? '---'} set to Occupied`,
              sourceModule: 'Front Desk',
              targetModule: 'Room Mgmt',
              timestamp: updatedAt,
            })
          }
        }
      }

      // From POS: room charges
      for (const c of posRoomCharges.slice(0, 5)) {
        activities.push({
          id: `pos-${c.id}`,
          type: 'pos_room_charge',
          description: `${c.outletName} charge ${formatCurrency(c.amount)} posted to Room ${c.roomNumber} folio`,
          sourceModule: 'POS',
          targetModule: 'Front Desk',
          timestamp: c.createdAt,
        })
      }

      // From folios: settlements
      for (const f of unsettledFolios.slice(0, 3)) {
        activities.push({
          id: `folio-${f.id}`,
          type: 'folio_settlement',
          description: `Unsettled folio: ${f.guestName} (Room ${f.roomNumber}) balance ${formatCurrency(f.balance)}`,
          sourceModule: 'Front Desk',
          targetModule: 'Accounting',
          timestamp: f.checkedOutAt,
        })
      }

      // From accounting: voided
      for (const v of voidedTransactions.slice(0, 3)) {
        activities.push({
          id: `void-${v.id}`,
          type: 'void_reversal',
          description: `Voided ${v.originalType} (${formatCurrency(v.amount)})${v.hasReversal ? ' — reversal posted' : ' — NO reversal'}`,
          sourceModule: v.module ?? 'Accounting',
          targetModule: 'Accounting',
          timestamp: v.voidedAt,
        })
      }

      // From pending rates
      for (const p of pendingRatePostings.slice(0, 3)) {
        activities.push({
          id: `rate-${p.id}`,
          type: 'rate_posting',
          description: `Room ${p.roomNumber} rate ${formatCurrency(p.rate)} pending posting for ${p.guestName}`,
          sourceModule: 'Room Mgmt',
          targetModule: 'Accounting',
          timestamp: p.date || now.toISOString(),
        })
      }

      // Sort by timestamp descending
      activities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      return activities
    })()

    return {
      pendingRatePostings,
      unsettledFolios,
      posRoomCharges,
      voidedTransactions,
      expectedDepartures,
      recentActivity,
    }
  }, [
    pendingRatesQuery.data,
    folioQuery.data,
    posQuery.data,
    accountingQuery.data,
    reservationsQuery.data,
  ])

  const handleRefresh = React.useCallback(async () => {
    setIsRefreshing(true)
    await Promise.all([
      roomStatusQuery.refetch(),
      reservationsQuery.refetch(),
      pendingRatesQuery.refetch(),
      folioQuery.refetch(),
      posQuery.refetch(),
      accountingQuery.refetch(),
      kpisQuery.refetch(),
    ])
    setIsRefreshing(false)
  }, [roomStatusQuery, reservationsQuery, pendingRatesQuery, folioQuery, posQuery, accountingQuery, kpisQuery])

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Integration Flow</h2>
          <p className="text-sm text-gray-500">Cross-module data flow, status & activity between Front Desk, POS, Room Management & Accounting</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="gap-1.5"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {/* 1. Module Flow Diagram */}
      <ModuleFlowDiagram statusData={integrationStatus} />

      {/* 2. Cross-Module Status Cards */}
      <CrossModuleStatusCards statusData={integrationStatus} isLoading={isAnyLoading} />

      {/* 3. Recent Activity + Pending Details: side by side on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <RecentCrossModuleActivity statusData={integrationStatus} isLoading={isAnyLoading} />
        <PendingDetailPanel statusData={integrationStatus} isLoading={isAnyLoading} />
      </div>
    </div>
  )
}

export default IntegrationFlowView
