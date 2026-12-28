'use client'

import React from 'react'
import { PackageSearch, Truck, ClipboardList, ArrowUpDown, FileText, LayoutDashboard, ChefHat, FileBarChart, ReceiptText, TrendingDown, FileSignature, Settings2 } from 'lucide-react'
import { useNavigationStore } from '@/lib/store'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { StockView } from './StockView'
import { VendorsView } from './VendorsView'
import { RequisitionsView } from './RequisitionsView'
import { StockAdjustmentsView } from './StockAdjustmentsView'
import { PurchaseOrdersView } from './PurchaseOrdersView'
import { PurchaseSheetView } from './PurchaseSheetView'
import { ConsumptionView } from './ConsumptionView'
import { InventoryDashboardView } from './InventoryDashboardView'
import { RecipeView } from './RecipeView'
import { ContractsView } from './ContractsView'
import { InventoryReportsView } from './ReportsView'
import { InventorySettingsView } from './InventorySettingsView'
import { useInventoryUiStore } from './inventory-ui'

const SUB_TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'stock', label: 'Stock', icon: PackageSearch },
  { id: 'vendors', label: 'Vendors', icon: Truck },
  { id: 'contracts', label: 'Contract (MOU)', icon: FileSignature },
  { id: 'purchase-sheet', label: 'Purchase Sheet', icon: ReceiptText },
  { id: 'consumption', label: 'Consumption', icon: TrendingDown },
  { id: 'requisitions', label: 'Requisitions', icon: ClipboardList },
  { id: 'adjustments', label: 'Stock Adjustments', icon: ArrowUpDown },
  { id: 'purchase-orders', label: 'Purchase Orders', icon: FileText },
  { id: 'recipes', label: 'Recipes / BOM', icon: ChefHat },
  { id: 'reports', label: 'Reports', icon: FileBarChart },
  { id: 'inventory-settings', label: 'Inventory Settings', icon: Settings2 },
] as const

export default function InventoryModule() {
  const { activeSubModule, navigateTo } = useNavigationStore()
  const purchaseFormOpen = useInventoryUiStore((s) => s.purchaseFormOpen)
  const currentTab = activeSubModule ?? 'dashboard'

  return (
    <div className="flex flex-1 flex-col gap-1.5 p-3 md:p-4 overflow-y-auto">
      {/* Sub-module Tabs — hidden while the Add New Purchase form page is
          open so the full-screen entry form gets all the vertical space. */}
      <Tabs value={currentTab} onValueChange={(v) => navigateTo('inventory', v)} className="w-full">
        {!purchaseFormOpen && (
          <TabsList className="w-full justify-start overflow-x-auto">
            {SUB_TABS.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id} className="gap-1 text-xs sm:text-xs">
                <tab.icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{tab.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        )}

        {/* Views */}
        <div className="mt-0">
          {currentTab === 'dashboard' && <InventoryDashboardView />}
          {currentTab === 'stock' && <StockView />}
          {currentTab === 'vendors' && <VendorsView />}
          {currentTab === 'contracts' && <ContractsView />}
          {currentTab === 'purchase-sheet' && <PurchaseSheetView />}
          {currentTab === 'consumption' && <ConsumptionView />}
          {currentTab === 'requisitions' && <RequisitionsView />}
          {currentTab === 'adjustments' && <StockAdjustmentsView />}
          {currentTab === 'purchase-orders' && <PurchaseOrdersView />}
          {currentTab === 'recipes' && <RecipeView />}
          {currentTab === 'reports' && <InventoryReportsView />}
          {currentTab === 'inventory-settings' && <InventorySettingsView />}
        </div>
      </Tabs>
    </div>
  )
}
