'use client'

import * as React from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { UtensilsCrossed, ChefHat, ReceiptText, BarChart3, Settings2, Wallet, CreditCard } from 'lucide-react'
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

const POS_TABS = [
  { id: 'terminal', label: 'POS Terminal', icon: UtensilsCrossed },
  { id: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { id: 'orders', label: 'Orders', icon: ReceiptText },
  { id: 'settlement', label: 'Settlement', icon: Wallet },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

export function PosModule() {
  const { activeSubModule, navigateTo } = useNavigationStore()
  const { user } = useAuthStore()
  const activeTab = POS_TABS.some((t) => t.id === activeSubModule) ? (activeSubModule as string) : 'terminal'
  const serverName = user ? `${user.firstName} ${user.lastName}`.trim() : undefined

  // Live POS updates — /api/pos mutations broadcast `pos:changed` through
  // the socket.io mini-service (port 3004); this hook subscribes to the
  // property room and invalidates the POS caches instantly on every
  // terminal, kitchen display and report view. Degrades to polling when
  // the realtime service is unreachable.
  usePosRealtime()

  // Quick actions (Reservations · Menu) rendered by TerminalView into the
  // tab row — right-aligned next to the module tabs, on the user's request.
  const [terminalActions, setTerminalActions] = React.useState<React.ReactNode>(null)
  const registerTerminalActions = React.useCallback(
    (node: React.ReactNode) => setTerminalActions(node),
    [],
  )

  return (
    // Mobile/tablet: natural page flow — the shell's scroll container scrolls
    // the whole module. Desktop (lg+): fixed app layout with internal scrolls.
    <div className="flex flex-col gap-2 p-3 md:gap-3 md:p-4 lg:min-h-0 lg:flex-1">
      <h1 className="sr-only">Point of Sale</h1>

      <Tabs
        value={activeTab}
        onValueChange={(v) => navigateTo('pos', v)}
        className="flex flex-col gap-2 lg:min-h-0 lg:flex-1"
      >
        {/* single compact row: module tabs + terminal quick actions */}
        <div className="flex flex-wrap items-center gap-2">
          <TabsList className="grid w-full grid-cols-7 sm:w-auto sm:inline-grid">
            {POS_TABS.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5 px-2 sm:px-3">
                <tab.icon className="h-4 w-4 shrink-0" />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.label.split(' ')[0]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="ml-auto flex items-center gap-1.5">
            {activeTab === 'terminal' && terminalActions}
          </div>
        </div>

        <TabsContent value="terminal" forceMount className={cn('min-h-0 flex-1', activeTab !== 'terminal' && 'hidden')}>
          <TerminalView serverName={serverName} onRegisterActions={registerTerminalActions} />
        </TabsContent>
        <TabsContent value="kitchen" forceMount className={cn('min-h-0 flex-1', activeTab !== 'kitchen' && 'hidden')}>
          <KitchenView />
        </TabsContent>
        <TabsContent value="orders" forceMount className={cn('min-h-0 flex-1', activeTab !== 'orders' && 'hidden')}>
          <OrdersView serverName={serverName} />
        </TabsContent>
        <TabsContent value="settlement" forceMount className={cn('min-h-0 flex-1', activeTab !== 'settlement' && 'hidden')}>
          <SettlementView serverName={serverName} />
        </TabsContent>
        <TabsContent value="payments" forceMount className={cn('min-h-0 flex-1', activeTab !== 'payments' && 'hidden')}>
          <PaymentsView />
        </TabsContent>
        <TabsContent value="reports" forceMount className={cn('min-h-0 flex-1', activeTab !== 'reports' && 'hidden')}>
          <ReportsView />
        </TabsContent>
        <TabsContent value="settings" forceMount className={cn('min-h-0 flex-1', activeTab !== 'settings' && 'hidden')}>
          <SettingsView />
        </TabsContent>
      </Tabs>
    </div>
  )
}
