'use client'

import * as React from 'react'
import { POS_PAGES } from '@/lib/pos-pages'
import { useNavigationStore, useAuthStore } from '@/lib/store'
import { usePosRealtime } from '@/hooks/use-pos-realtime'
import { cn } from '@/lib/utils'
import { TerminalView } from './TerminalView'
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

  // The terminal's order-line toolbar (All Orders · Dine-In / Take-Away /
  // Room Service · Reservations · Menu) — rendered by TerminalView into
  // the row directly below the app header, on the user's request.
  const [terminalToolbar, setTerminalToolbar] = React.useState<React.ReactNode>(null)
  const registerTerminalToolbar = React.useCallback(
    (node: React.ReactNode) => setTerminalToolbar(node),
    [],
  )

  return (
    // Mobile/tablet: natural page flow — the shell's scroll container scrolls
    // the whole module. Desktop (lg+): fixed app layout with internal scrolls.
    <div className="flex flex-col gap-3 p-3 md:p-4 lg:min-h-0 lg:flex-1">
      <h1 className="sr-only">Point of Sale</h1>

      {/* order-line toolbar — one row below the header, terminal page only */}
      {activeTab === 'terminal' && terminalToolbar}

      {/* page bodies — all mounted, hidden while inactive (state survives) */}
      <div className={cn('min-h-0 flex-1', activeTab !== 'terminal' && 'hidden')}>
        <TerminalView serverName={serverName} onRegisterToolbar={registerTerminalToolbar} />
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
