'use client'

import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { UtensilsCrossed, ChefHat, ReceiptText, BarChart3, Settings2, Wallet } from 'lucide-react'
import { useNavigationStore, useAuthStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { TerminalView } from './TerminalView'
import { KitchenView } from './KitchenView'
import { OrdersView } from './OrdersView'
import { SettlementView } from './SettlementView'
import { ReportsView } from './ReportsView'
import { SettingsView } from './SettingsView'

const POS_TABS = [
  { id: 'terminal', label: 'Sales Terminal', icon: UtensilsCrossed },
  { id: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { id: 'orders', label: 'Orders', icon: ReceiptText },
  { id: 'settlement', label: 'Settlement', icon: Wallet },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

export function PosModule() {
  const { activeSubModule, navigateTo } = useNavigationStore()
  const { user } = useAuthStore()
  const activeTab = POS_TABS.some((t) => t.id === activeSubModule) ? activeSubModule : 'terminal'
  const serverName = user ? `${user.firstName} ${user.lastName}`.trim() : undefined

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4 md:p-6">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200">Point of Sale</h1>
          <p className="text-xs text-muted-foreground">
            Take orders across outlets, settle by cash · card · wallet · credit · room charge — every payment is tracked and reported
          </p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => navigateTo('pos', v)} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="grid w-full grid-cols-6 sm:w-auto sm:inline-grid">
          {POS_TABS.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5 px-2 sm:px-3">
              <tab.icon className="h-4 w-4 shrink-0" />
              <span className="hidden md:inline">{tab.label}</span>
              <span className="md:hidden">{tab.label.split(' ')[0]}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="terminal" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'terminal' && 'hidden')}>
          <TerminalView serverName={serverName} />
        </TabsContent>
        <TabsContent value="kitchen" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'kitchen' && 'hidden')}>
          <KitchenView />
        </TabsContent>
        <TabsContent value="orders" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'orders' && 'hidden')}>
          <OrdersView serverName={serverName} />
        </TabsContent>
        <TabsContent value="settlement" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'settlement' && 'hidden')}>
          <SettlementView serverName={serverName} />
        </TabsContent>
        <TabsContent value="reports" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'reports' && 'hidden')}>
          <ReportsView />
        </TabsContent>
        <TabsContent value="settings" forceMount className={cn('mt-3 min-h-0 flex-1', activeTab !== 'settings' && 'hidden')}>
          <SettingsView />
        </TabsContent>
      </Tabs>
    </div>
  )
}
