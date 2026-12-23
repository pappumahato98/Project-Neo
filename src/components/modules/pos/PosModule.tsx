'use client'

import * as React from 'react'
import { POS_PAGES } from '@/lib/pos-pages'
import { useNavigationStore, useAuthStore } from '@/lib/store'
import { usePosRealtime } from '@/hooks/use-pos-realtime'
import { cn } from '@/lib/utils'
import { TerminalView } from './TerminalView'
import { BanquetModule } from './BanquetModule'
import RoomServiceView from './RoomServiceView'
import { KitchenView } from './KitchenView'
import { OrdersView } from './OrdersView'
import { SettlementView } from './SettlementView'
import { PaymentsView } from './PaymentsView'
import { ReportsView } from './ReportsView'
import { SettingsView } from './SettingsView'

/**
 * Point of Sale — the module's page navigation lives in the app header
 * (‹ POS Terminal › arrow navigator); this router simply swaps the page
 * body. Every page stays mounted and is hidden with CSS while inactive,
 * so the POS terminal keeps its cart / ticket state when the cashier
 * hops to Kitchen Display and back.
 *
 * The order-type pills (Dine-In · Take-Away · Room Service) and the
 * New ticket button live in the app header right after the navigator —
 * they talk to the TerminalView through usePosTerminalStore.
 */
export function PosModule() {
  const { activeSubModule } = useNavigationStore()
  const { user } = useAuthStore()
  const activeTab = POS_PAGES.some((p) => p.id === activeSubModule)
    ? (activeSubModule as string)
    : 'terminal'
  const serverName = user ? `${user.firstName} ${user.lastName}`.trim() : undefined

  // Live POS updates — /api/pos mutations broadcast `pos:changed` through
  // the socket.io mini-service (port 3004); this hook subscribes to the
  // property room and invalidates the POS caches instantly on every
  // terminal, kitchen display and report view. Degrades to polling when
  // the realtime service is unreachable.
  usePosRealtime()

  return (
    // Mobile/tablet: natural page flow — the shell's scroll container scrolls
    // the whole module. Desktop (lg+): fixed app layout with internal scrolls.
    <div className="flex flex-col gap-3 p-3 md:p-4 lg:min-h-0 lg:flex-1">
      <h1 className="sr-only">Point of Sale</h1>

      {/* page bodies — all mounted, hidden while inactive (state survives).
          PERF: every hidden page's POLLS stop (each view receives its
          `active` flag and gates its react-query intervals — ~12 pollers
          used to run simultaneously behind the visible page); the active
          flip refetches so the first look after a tab hop is fresh. */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'terminal' && 'hidden')}>
        <TerminalView serverName={serverName} />
      </div>
      {/* Floor Plan + Menu Manager relocated INTO the POS terminal's
          Settings page (user request) — dedicated tabs there, no longer
          top-level pages here. */}
      {/* Events & Banquet — relocated INTO the POS module (user request):
          a solo page with its own tabs (Events · BEO / Orders · Calendar)
          opened from the Banquet header tab or the sidebar */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'banquet' && 'hidden')}>
        <BanquetModule />
      </div>
      {/* Room Service — the destination view for Table Transfer → Room
          Service and the New Room Service Order dialog; server-driven so
          transferred tickets appear live and survive refresh */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'room-service' && 'hidden')}>
        <RoomServiceView serverName={serverName} active={activeTab === 'room-service'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'kitchen' && 'hidden')}>
        <KitchenView active={activeTab === 'kitchen'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'orders' && 'hidden')}>
        <OrdersView serverName={serverName} active={activeTab === 'orders'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'settlement' && 'hidden')}>
        <SettlementView serverName={serverName} active={activeTab === 'settlement'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'payments' && 'hidden')}>
        <PaymentsView active={activeTab === 'payments'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'reports' && 'hidden')}>
        <ReportsView active={activeTab === 'reports'} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'settings' && 'hidden')}>
        <SettingsView />
      </div>
    </div>
  )
}
