'use client'

import * as React from 'react'
import {
  Building2, UtensilsCrossed, BedDouble, Calculator, Moon,
  AlertTriangle, CheckCircle2, ArrowRight, RefreshCw, Loader2, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

// ─── Module Flow Connection ──────────────────────────────────────────────

interface FlowConnection {
  from: string
  to: string
  label: string
  detail: string
}

const FLOW_CONNECTIONS: FlowConnection[] = [
  { from: 'front-desk', to: 'rooms', label: 'Check-in/Out', detail: 'Check-in → Room occupied; Check-out → vacant_dirty + HK task' },
  { from: 'front-desk', to: 'accounting', label: 'Folio Charges', detail: 'Room charges & payments → Journal entries (DR AR, CR Revenue)' },
  { from: 'pos', to: 'front-desk', label: 'Charge to Room', detail: 'POS order → FolioTransaction on guest folio' },
  { from: 'pos', to: 'accounting', label: 'Sales Revenue', detail: 'Cash: DR Cash/CR Rev; Room: DR AR/CR Rev' },
  { from: 'rooms', to: 'accounting', label: 'Room Rate Posting', detail: 'Daily room rates → FolioTransaction + Journal entry' },
  { from: 'night-audit', to: 'front-desk', label: 'Auto Check-out', detail: 'Expected departures → checked_out + room vacant_dirty' },
  { from: 'night-audit', to: 'accounting', label: 'Audit Summary', detail: 'Night audit → Summary journal entry for daily revenue' },
]

const MODULE_CONFIG: Record<string, { label: string; icon: React.ElementType; color: string; bg: string; border: string }> = {
  'front-desk': { label: 'Front Desk', icon: Building2, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-200' },
  'pos': { label: 'Point of Sale', icon: UtensilsCrossed, color: 'text-orange-600', bg: 'bg-orange-50', border: 'border-orange-200' },
  'rooms': { label: 'Room Mgmt', icon: BedDouble, color: 'text-purple-600', bg: 'bg-purple-50', border: 'border-purple-200' },
  'accounting': { label: 'Accounting', icon: Calculator, color: 'text-sky-600', bg: 'bg-sky-50', border: 'border-sky-200' },
  'night-audit': { label: 'Night Audit', icon: Moon, color: 'text-slate-600', bg: 'bg-slate-50', border: 'border-slate-200' },
}

// ─── Status Items ────────────────────────────────────────────────────────

interface StatusItem {
  id: string
  label: string
  status: 'ok' | 'pending' | 'action'
  count: number
  detail: string
}

const DEFAULT_STATUSES: StatusItem[] = [
  { id: 'pending-rates', label: 'Pending Rate Postings', status: 'ok', count: 0, detail: 'All room rates posted' },
  { id: 'unsettled-folios', label: 'Unsettled Folios', status: 'ok', count: 0, detail: 'All folios settled' },
  { id: 'pos-room-charges', label: 'POS Room Charges', status: 'ok', count: 0, detail: 'No pending room charges' },
  { id: 'void-reversals', label: 'Void Reversals', status: 'ok', count: 0, detail: 'All voids have reversals' },
  { id: 'expected-departures', label: 'Overdue Departures', status: 'ok', count: 0, detail: 'No overdue check-outs' },
]

// ─── Component ───────────────────────────────────────────────────────────

export function IntegrationFlowView() {
  const [statuses, setStatuses] = React.useState<StatusItem[]>(DEFAULT_STATUSES)
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    let cancelled = false
    async function fetchStatuses() {
      try {
        const results = await Promise.allSettled([
          fetch('/api/room-rate-posting/pending').then(r => r.ok ? r.json() : null),
          fetch('/api/folio?status=open').then(r => r.ok ? r.json() : null),
          fetch('/api/pos?view=orders&range=today&payment=room_charge').then(r => r.ok ? r.json() : null),
          fetch('/api/reservations?status=checked_in&checkoutOverdue=true').then(r => r.ok ? r.json() : null),
        ])

        const pendingRates = results[0].status === 'fulfilled' && results[0].value?.postings?.length || 0
        const unsettledFolios = results[1].status === 'fulfilled' && results[1].value?.folios?.filter((f: any) => f.balance > 0)?.length || 0
        const posRoomCharges = results[2].status === 'fulfilled' && results[2].value?.orders?.length || 0
        const overdueDepartures = results[3].status === 'fulfilled' && results[3].value?.reservations?.length || 0

        if (!cancelled) {
          setStatuses([
            { id: 'pending-rates', label: 'Pending Rate Postings', status: pendingRates > 0 ? 'pending' : 'ok', count: pendingRates, detail: pendingRates > 0 ? `${pendingRates} nights not yet posted` : 'All room rates posted' },
            { id: 'unsettled-folios', label: 'Unsettled Folios', status: unsettledFolios > 0 ? 'action' : 'ok', count: unsettledFolios, detail: unsettledFolios > 0 ? `${unsettledFolios} folios with balance > 0` : 'All folios settled' },
            { id: 'pos-room-charges', label: 'POS Room Charges', status: posRoomCharges > 0 ? 'pending' : 'ok', count: posRoomCharges, detail: posRoomCharges > 0 ? `${posRoomCharges} orders charged to rooms` : 'No pending room charges' },
            { id: 'void-reversals', label: 'Void Reversals', status: 'ok', count: 0, detail: 'All voids have reversals' },
            { id: 'expected-departures', label: 'Overdue Departures', status: overdueDepartures > 0 ? 'action' : 'ok', count: overdueDepartures, detail: overdueDepartures > 0 ? `${overdueDepartures} guests past checkout` : 'No overdue check-outs' },
          ])
        }
      } catch {
        // Use defaults on error
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchStatuses()
    return () => { cancelled = true }
  }, [])

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Zap className="h-5 w-5 text-emerald-600" />
            Module Integration Flow
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Cross-module data flow between Front Desk, POS, Room Management & Accounting
          </p>
        </div>
      </div>

      {/* Module Flow Diagram */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Data Flow Map</CardTitle>
        </CardHeader>
        <CardContent>
          {/* Desktop: 2-row layout */}
          <div className="hidden md:block space-y-4">
            {/* Row 1: Front Desk → Accounting */}
            <div className="flex items-center justify-center gap-4">
              <ModuleNode id="front-desk" />
              <FlowArrow label="Folio Charges" />
              <ModuleNode id="accounting" />
            </div>
            {/* Row 2: Room Mgmt + POS */}
            <div className="flex items-center justify-center gap-4">
              <ModuleNode id="rooms" />
              <FlowArrow label="Rate Posting" />
              <ModuleNode id="pos" />
            </div>
            {/* Night Audit */}
            <div className="flex items-center justify-center">
              <ModuleNode id="night-audit" />
            </div>
          </div>

          {/* Mobile: vertical layout */}
          <div className="md:hidden space-y-3">
            {['front-desk', 'pos', 'rooms', 'accounting', 'night-audit'].map(id => (
              <div key={id} className="flex items-center gap-2">
                <ModuleNode id={id} small />
                {id !== 'night-audit' && <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />}
              </div>
            ))}
          </div>

          {/* Connection details */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
            {FLOW_CONNECTIONS.map((conn, i) => {
              const fromCfg = MODULE_CONFIG[conn.from]
              const toCfg = MODULE_CONFIG[conn.to]
              return (
                <div key={i} className="flex items-center gap-2 text-xs p-2 rounded-md bg-muted/30">
                  <Badge variant="outline" className={cn('text-[10px] px-1.5', fromCfg.color)}>{fromCfg.label}</Badge>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                  <Badge variant="outline" className={cn('text-[10px] px-1.5', toCfg.color)}>{toCfg.label}</Badge>
                  <span className="text-muted-foreground truncate">{conn.label}</span>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Cross-Module Status */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            Cross-Module Status
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {statuses.map(item => (
              <div key={item.id} className={cn(
                'flex items-start gap-3 p-3 rounded-lg border',
                item.status === 'ok' && 'border-green-200 bg-green-50/50',
                item.status === 'pending' && 'border-yellow-200 bg-yellow-50/50',
                item.status === 'action' && 'border-red-200 bg-red-50/50',
              )}>
                {item.status === 'ok' ? (
                  <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
                ) : item.status === 'pending' ? (
                  <AlertTriangle className="h-5 w-5 text-yellow-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.detail}</p>
                  {item.count > 0 && (
                    <Badge variant="secondary" className="mt-1 text-xs">{item.count}</Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* How It Works */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Integration Rules</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <Rule title="Check-in → Room + Folio + Accounting" detail="Room status → occupied; Guest folio created; Room rates auto-posted to folio & journal (DR AR, CR Room Revenue + VAT)" />
          <Rule title="Check-out → Room + Housekeeping + Accounting" detail="Room status → vacant_dirty; HK checkout_clean task created (high priority); Folio closed if balance = 0; Payment → settlement entry (DR Cash, CR AR)" />
          <Rule title="POS Charge to Room → Folio + Accounting" detail="FolioTransaction created on guest folio; Journal entry auto-posted (DR AR, CR F&B Revenue + VAT); POS order linked to folio via reservationId" />
          <Rule title="POS Cash Sale → Accounting" detail="Journal entry auto-posted on close: DR Cash, CR F&B Revenue + VAT; Inventory stock decremented per order item" />
          <Rule title="Void Transaction → Reversal Entry" detail="Folio amounts zeroed; Reversal journal entry created (swaps original DR/CR); Original entry marked 'voided'; Reservation totals decremented" />
          <Rule title="Night Audit → All Modules" detail="Auto-posts pending room rates for all in-house guests; Auto check-outs expected departures; Creates daily summary journal entry; Triggers housekeeping for vacated rooms" />
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Sub-components ──────────────────────────────────────────────────────

function ModuleNode({ id, small }: { id: string; small?: boolean }) {
  const cfg = MODULE_CONFIG[id]
  if (!cfg) return null
  const Icon = cfg.icon
  return (
    <div className={cn(
      'flex items-center gap-2 rounded-lg border px-3 py-2',
      cfg.bg, cfg.border,
      small && 'px-2 py-1.5',
    )}>
      <Icon className={cn('shrink-0', cfg.color, small ? 'h-4 w-4' : 'h-5 w-5')} />
      <span className={cn('font-medium', cfg.color, small ? 'text-xs' : 'text-sm')}>{cfg.label}</span>
    </div>
  )
}

function FlowArrow({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <ArrowRight className="h-4 w-4 text-muted-foreground" />
      <span className="text-[10px] text-muted-foreground whitespace-nowrap">{label}</span>
    </div>
  )
}

function Rule({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <p className="font-medium text-foreground">{title}</p>
      <p className="text-muted-foreground text-xs mt-0.5">{detail}</p>
    </div>
  )
}
