'use client'

/**
 * DisplaySettingsView — Admin Panel → Display.
 *
 * Property-wide visual feature toggles the admin can enable/disable. Every
 * switch persists through the system settings API (SystemSetting rows,
 * category 'display') and gates a REAL rendered feature:
 *
 *   • POS Terminal floor map view  → the Table tab's map/cards toggle
 *   • POS item icons                → menu item icons on the terminal grid
 *   • Dashboard charts              → the revenue / room-type chart cards
 *   • Dashboard activity feed       → the live activity card
 *   • Bilingual AD|BS dates         → the dual calendar chip in the header
 *
 * Defaults are on — a fresh property looks exactly like before. The store
 * (useSettingsStore) ships the same defaults, so the very first paint never
 * flickers; syncFromBackend() reconciles with the DB row once it lands.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Armchair, BarChart3, CalendarClock, LayoutGrid, Loader2, Map, Monitor,
  Newspaper, Palette, RotateCcw, UtensilsCrossed,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useSettingsStore, useAuthStore } from '@/lib/store'

type DisplayKey =
  | 'displayPosFloorMapView'
  | 'displayPosItemIcons'
  | 'displayDashboardCharts'
  | 'displayDashboardActivity'
  | 'displayBsDates'

interface DisplayToggle {
  id: DisplayKey
  label: string
  description: string
  icon: React.ComponentType<{ className?: string }>
}

const GROUPS: { id: string; title: string; blurb: string; icon: React.ComponentType<{ className?: string }>; toggles: DisplayToggle[] }[] = [
  {
    id: 'pos',
    title: 'Point of Sale',
    blurb: 'What cashiers see on the POS terminal',
    icon: UtensilsCrossed,
    toggles: [
      {
        id: 'displayPosFloorMapView',
        label: 'Floor map view',
        description: 'The Table tab’s visual floor map — turn off to keep the classic card grid only',
        icon: Map,
      },
      {
        id: 'displayPosItemIcons',
        label: 'Item icons & images',
        description: 'Category and menu-item icons on the terminal grid (text-only when off)',
        icon: LayoutGrid,
      },
    ],
  },
  {
    id: 'dashboard',
    title: 'Dashboard',
    blurb: 'Panels on the main dashboard',
    icon: BarChart3,
    toggles: [
      {
        id: 'displayDashboardCharts',
        label: 'Chart panels',
        description: 'Occupancy, revenue and room-type charts on the dashboard',
        icon: BarChart3,
      },
      {
        id: 'displayDashboardActivity',
        label: 'Live activity feed',
        description: 'The realtime activity stream card under the dashboard KPIs',
        icon: Newspaper,
      },
    ],
  },
  {
    id: 'header',
    title: 'Date & Time',
    blurb: 'How dates render across the app',
    icon: CalendarClock,
    toggles: [
      {
        id: 'displayBsDates',
        label: 'Bilingual AD | BS dates',
        description: 'The dual Nepali (Bikram Sambat) calendar chip in the header',
        icon: CalendarClock,
      },
    ],
  },
]

export function DisplaySettingsView() {
  const { settings, _loading, syncFromBackend, saveToBackend } = useSettingsStore()
  const { user } = useAuthStore()

  // reconcile with the DB once on mount (defaults are already correct)
  React.useEffect(() => {
    void syncFromBackend()
  }, [syncFromBackend])

  const [saving, setSaving] = React.useState<DisplayKey | null>(null)
  const isPrivileged = user?.role === 'admin' || user?.role === 'gm'

  async function toggle(key: DisplayKey, next: boolean) {
    if (!isPrivileged) {
      toast.error('Only admins and GMs can change display settings')
      return
    }
    setSaving(key)
    try {
      await saveToBackend({ [key]: next })
      toast.success(`${GROUPS.flatMap((g) => g.toggles).find((t) => t.id === key)?.label ?? 'Feature'} ${next ? 'enabled' : 'disabled'}`)
    } catch {
      toast.error('Could not save — try again')
    } finally {
      setSaving(null)
    }
  }

  async function resetAll() {
    setSaving('displayBsDates' as DisplayKey) // reuse pending flag for the button spinner
    try {
      await saveToBackend({
        displayPosFloorMapView: true,
        displayPosItemIcons: true,
        displayDashboardCharts: true,
        displayDashboardActivity: true,
        displayBsDates: true,
      })
      toast.success('Display settings restored to defaults')
    } catch {
      toast.error('Could not reset — try again')
    } finally {
      setSaving(null)
    }
  }

  const enabledCount = GROUPS.flatMap((g) => g.toggles).filter((t) => settings[t.id] !== false).length
  const totalCount = GROUPS.flatMap((g) => g.toggles).length

  if (_loading) {
    return (
      <div className="space-y-6 p-4 md:p-6">
        <Skeleton className="h-10 w-64" />
        {GROUPS.map((g) => (
          <Skeleton key={g.id} className="h-40 rounded-2xl" />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-orange-100 dark:bg-orange-900/30">
            <Monitor className="size-5 text-orange-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Display</h1>
            <p className="text-sm text-muted-foreground">
              Decide which visual features are enabled across the property
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="gap-1">
            <Palette className="size-3" aria-hidden /> {enabledCount} of {totalCount} enabled
          </Badge>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={resetAll} disabled={saving !== null}>
            {saving !== null ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
            Restore defaults
          </Button>
        </div>
      </div>

      {!isPrivileged && (
        <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-300">
          You can review the display settings, but only admins and general managers can change them.
        </p>
      )}

      {/* toggle groups */}
      {GROUPS.map((group) => (
        <Card key={group.id}>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <group.icon className="size-4 text-orange-600" /> {group.title}
            </CardTitle>
            <CardDescription>{group.blurb}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {group.toggles.map((t, i) => {
              const on = settings[t.id] !== false
              return (
                <React.Fragment key={t.id}>
                  {i > 0 && <Separator className="ml-11" />}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <t.icon className="size-4 text-muted-foreground" aria-hidden />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium leading-tight">{t.label}</p>
                        <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{t.description}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {saving === t.id && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
                      <Switch
                        checked={on}
                        onCheckedChange={(v) => void toggle(t.id, v)}
                        disabled={!isPrivileged || saving !== null}
                        aria-label={`${t.label} — ${on ? 'enabled' : 'disabled'}`}
                      />
                    </div>
                  </div>
                </React.Fragment>
              )
            })}
          </CardContent>
        </Card>
      ))}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Armchair className="size-3.5 shrink-0" aria-hidden />
        Changes apply immediately on every screen — the terminal, dashboard and header all read these switches live.
      </p>
    </div>
  )
}
