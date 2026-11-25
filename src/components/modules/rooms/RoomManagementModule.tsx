'use client'

import React, { useState } from 'react'
import { useNavigationStore } from '@/lib/store'
import { RoomBoard } from './RoomBoard'
import { RoomTypesView } from './RoomTypesView'
import { RestrictionsView } from './RestrictionsView'
import { FloorsView } from './FloorsView'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BedDouble, CalendarDays, LayoutGrid, Tags, ShieldAlert, Plus, Layers, Building2, Search, Download, RefreshCw } from 'lucide-react'

const SUB_TABS = [
  { id: 'room-board', label: 'Room Board', icon: LayoutGrid },
  { id: 'room-types', label: 'Room Types', icon: Tags },
  { id: 'restrictions', label: 'Restrictions', icon: ShieldAlert },
  { id: 'floors', label: 'Floors', icon: Building2 },
] as const

export default function RoomManagementModule() {
  const { activeSubModule, setActiveSubModule, navigateTo } = useNavigationStore()
  const [searchTerm, setSearchTerm] = useState('')

  // Determine which sub-view to show
  const activeView = activeSubModule && SUB_TABS.some(t => t.id === activeSubModule)
    ? activeSubModule
    : 'room-board'

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Sub-module header — wraps on phones: the label + tabs + action
          buttons sat on ONE non-wrapping row and the rightmost buttons
          were clipped off-screen at 390px. */}
      <div className="flex flex-wrap items-center gap-2 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 px-4 py-2">
        <div className="flex items-center gap-2 text-muted-foreground">
          <BedDouble className="size-4 text-teal-600" />
          <span className="hidden text-xs font-medium sm:inline">Room Management</span>
        </div>
        <div className="flex items-center gap-1 ml-2">
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon
            const isActive = activeView === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => setActiveSubModule(tab.id)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="size-3" />
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            )
          })}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {/* Search input */}
          <div className="relative hidden sm:flex items-center">
            <Search className="absolute left-2 size-3 text-muted-foreground pointer-events-none" />
            <Input
              placeholder="Search rooms..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value)
                window.dispatchEvent(new CustomEvent('room:search', { detail: e.target.value }))
              }}
              className="h-7 w-[140px] pl-7 text-xs"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-xs text-muted-foreground"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('room:export'))
            }}
          >
            <Download className="size-3.5" />
            <span className="hidden sm:inline">Export</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-xs text-muted-foreground"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('room:refresh'))
            }}
          >
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-xs text-muted-foreground"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('room:bulk-create'))
            }}
          >
            <Layers className="size-3.5" />
            <span className="hidden sm:inline">Bulk Add</span>
          </Button>
          <Button
            size="sm"
            className="gap-1.5 text-xs bg-teal-600 hover:bg-teal-700 text-white"
            onClick={() => {
              // The RoomBoard component handles the dialog open state internally
              // This button provides a secondary entry point via a custom event
              window.dispatchEvent(new CustomEvent('room:create'))
            }}
          >
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">Add Room</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs text-muted-foreground"
            onClick={() => navigateTo('front-desk', 'calendar')}
          >
            <CalendarDays className="size-3.5" />
            <span className="hidden sm:inline">View Calendar</span>
          </Button>
        </div>
      </div>

      {/* Sub-module content */}
      <div className="flex-1 overflow-hidden">
        {activeView === 'room-board' && <RoomBoard />}
        {activeView === 'room-types' && <RoomTypesView />}
        {activeView === 'restrictions' && <RestrictionsView />}
        {activeView === 'floors' && <FloorsView />}
      </div>
    </div>
  )
}
