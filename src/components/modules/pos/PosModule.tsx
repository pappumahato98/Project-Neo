'use client'

import * as React from 'react'
import { POS_PAGES } from '@/lib/pos-pages'
import { useNavigationStore, useAuthStore } from '@/lib/store'
import { usePosRealtime } from '@/hooks/use-pos-realtime'
import { cn } from '@/lib/utils'
import { TerminalView } from './TerminalView'
import { FloorPlanView } from './floor-manager/FloorPlanView'
import { MenuManagerView } from './menu-manager/MenuManagerView'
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

      {/* page bodies — all mounted, hidden while inactive (state survives) */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'terminal' && 'hidden')}>
        <TerminalView serverName={serverName} />
      </div>
      {/* Floor Plan — admin console: drag-and-drop designer + live floor
          + occupancy/turnover/revenue/utilization reports */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'tables' && 'hidden')}>
        <FloorPlanView />
      </div>
      {/* Menu Manager — admin console: menus, categories, items, modifiers,
          pricing, scheduling, QR digital menus, menu performance reports */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'menus' && 'hidden')}>
        <MenuManagerView />
      </div>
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
        <RoomServiceView serverName={serverName} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'kitchen' && 'hidden')}>
        <KitchenView />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'orders' && 'hidden')}>
        <OrdersView serverName={serverName} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'settlement' && 'hidden')}>
        <SettlementView serverName={serverName} />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'payments' && 'hidden')}>
        <PaymentsView />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'reports' && 'hidden')}>
        <ReportsView />
      </div>
      <div className={cn('min-h-0 flex-1', activeTab !== 'settings' && 'hidden')}>
        <SettingsView />
      </div>
    </div>
  )
}
