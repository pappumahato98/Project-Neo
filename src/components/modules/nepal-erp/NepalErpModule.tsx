'use client'

import { useEffect, useRef } from 'react'
import { useNavigationStore } from '@/lib/store'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Landmark, Radio, FileSpreadsheet, Calculator, CalendarDays, ScrollText,
} from 'lucide-react'
import { ComplianceOverviewView } from './ComplianceOverviewView'
import { CbmsSyncView } from './CbmsSyncView'
import { VatRegisterView } from './VatRegisterView'
import { TaxPayrollView } from './TaxPayrollView'
import { LeaveComplianceView } from './LeaveComplianceView'
import { AuditLogView } from './AuditLogView'

const subTabs = [
  { id: 'overview', label: 'Overview', icon: Landmark },
  { id: 'cbms', label: 'CBMS Sync', icon: Radio },
  { id: 'vat', label: 'VAT Registers', icon: FileSpreadsheet },
  { id: 'tax', label: 'Tax & Payroll', icon: Calculator },
  { id: 'leave', label: 'Leave & Holidays', icon: CalendarDays },
  { id: 'audit', label: 'Audit Log', icon: ScrollText },
] as const

const SUB_MODULE_MAP: Record<string, React.ComponentType> = {
  'overview': ComplianceOverviewView,
  'cbms': CbmsSyncView,
  'vat': VatRegisterView,
  'tax': TaxPayrollView,
  'leave': LeaveComplianceView,
  'audit': AuditLogView,
}

export default function NepalErpModule() {
  const { activeSubModule, navigateTo } = useNavigationStore()
  const activeTab = activeSubModule && subTabs.some((t) => t.id === activeSubModule)
    ? activeSubModule
    : 'overview'

  const ActiveView = SUB_MODULE_MAP[activeTab] || ComplianceOverviewView
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [activeTab])

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {/* Sticky header + tabs */}
        <div className="sticky top-0 z-20 flex flex-col shrink-0 bg-background/70 backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-background/50 border-b border-border shadow-sm px-4 md:px-6 pt-3 pb-3">
          {/* Module title — hidden on mobile, visible on sm+ */}
          <div className="hidden sm:flex flex-col gap-0.5 mb-2">
            <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Nepal ERP</h1>
            <p className="text-xs text-muted-foreground">
              IRD compliance — CBMS invoice sync, VAT registers &amp; returns, Nepal tax &amp; payroll, Labour Act 2074 leave
            </p>
          </div>
          <Tabs
            value={activeTab}
            onValueChange={(v) => navigateTo('nepal-erp', v)}
            className="w-full shrink-0"
          >
            <TabsList className="w-full sm:w-auto overflow-x-auto flex-nowrap max-w-full">
              {subTabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5 text-xs sm:text-sm whitespace-nowrap shrink-0">
                  <tab.icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.label.split(' ')[0]}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        {/* Content area */}
        <div className="p-4 md:p-6">
          <ActiveView />
        </div>
      </div>
    </div>
  )
}
