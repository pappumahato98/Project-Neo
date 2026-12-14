'use client'

/**
 * FloorPlanView — Table Management & Floor Plan entry point.
 *
 * Three full-height inner tabs sharing one module shell:
 *   ① Floor Designer — drag-and-drop floor plan editor (FloorDesigner)
 *   ② Live Floor     — read-only operations view (LiveFloorView)
 *   ③ Table Reports  — dine-in table performance (TableReportsView)
 *
 * All three tabs stay MOUNTED (Radix Tabs forceMount + hidden when
 * inactive) so the designer's unsaved layout / the report filters survive
 * tab switches. Each tab receives `active` when it owns window-level
 * keyboard handlers (only the designer does).
 *
 * Mounted by PosModule inside <div className="min-h-0 flex-1"> — this view
 * is a self-contained full-height page (h-full, no page scroll; each tab
 * manages its own overflow).
 */

import * as React from 'react'
import { PencilRuler, Radio, BarChart3 } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { FloorDesigner } from './FloorDesigner'
import { LiveFloorView } from './LiveFloorView'
import { TableReportsView } from './TableReportsView'

type FloorTab = 'designer' | 'live' | 'reports'

export function FloorPlanView() {
  const [tab, setTab] = React.useState<FloorTab>('designer')

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Floor Plan</h2>
          <p className="text-xs text-muted-foreground">
            Design outlet floors, watch live table status, review table performance.
          </p>
        </div>
      </header>

      <Tabs value={tab} onValueChange={(v) => setTab(v as FloorTab)} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="designer" className="gap-1.5 text-xs">
            <PencilRuler className="size-3.5" aria-hidden /> Floor Designer
          </TabsTrigger>
          <TabsTrigger value="live" className="gap-1.5 text-xs">
            <Radio className="size-3.5" aria-hidden /> Live Floor
          </TabsTrigger>
          <TabsTrigger value="reports" className="gap-1.5 text-xs">
            <BarChart3 className="size-3.5" aria-hidden /> Table Reports
          </TabsTrigger>
        </TabsList>

        {/* forceMount keeps each tab's local state (dirty layout, filters) alive */}
        <TabsContent value="designer" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
          <div className="h-full min-h-0">
            <FloorDesigner active={tab === 'designer'} />
          </div>
        </TabsContent>
        <TabsContent value="live" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
          <div className="h-full min-h-0">
            <LiveFloorView />
          </div>
        </TabsContent>
        <TabsContent value="reports" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
          <div className="h-full min-h-0">
            <TableReportsView />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
