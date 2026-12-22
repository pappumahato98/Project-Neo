'use client'

/**
 * DisplaySettingsView — Admin Panel → Display.
 *
 * Property-wide visual feature settings. Everything persists through the
 * system settings API (SystemSetting rows, category 'display') and wires a
 * REAL rendered/behavioral feature — no decorative switches:
 *
 *   • Toast Notifications — where toasts anchor per device class and how
 *     long they stay: desktop position (default top-center), mobile/
 *     tablet position (default top-right), the timer (duration) and the
 *     on-screen stack limit. A preview button fires a live sample toast.
 *     Applied app-wide by the SmartToaster in the root layout.
 *   • POS Terminal floor map view  → the Table tab's map/cards toggle
 *   • POS item icons                → menu item icons on the terminal grid
 *   • Dashboard charts              → the revenue / room-type chart cards
 *   • Dashboard activity feed       → the live activity card
 *   • Bilingual AD|BS dates         → the dual calendar chip in the header
 *   • UI animations (Motion)        → global transitions/animations kill
 *     switch (`.ui-no-anim` on <html>)
 *
 * Defaults are on — a fresh property looks exactly like before. The store
 * (useSettingsStore) ships the same defaults, so the very first paint never
 * flickers; syncFromBackend() reconciles with the DB row once it lands.
 */

import * as React from 'react'
import { toast } from 'sonner'
import {
  Armchair, BarChart3, BellRing, CalendarClock, LayoutGrid, Loader2, Map, Monitor,
  MousePointerClick, Newspaper, Palette, RotateCcw, Sparkles, Timer, UtensilsCrossed,
  Zap, type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useSettingsStore, useAuthStore, type ToastPosition } from '@/lib/store'

type DisplayKey =
  | 'displayPosFloorMapView'
  | 'displayPosItemIcons'
  | 'displayDashboardCharts'
  | 'displayDashboardActivity'
  | 'displayDashboardQuickActions'
  | 'displayBsDates'
  | 'displayFloorLegend'
  | 'displayTableGuestNames'
  | 'displayUiAnimations'

interface DisplayToggle {
  id: DisplayKey
  label: string
  description: string
  icon: LucideIcon
}

/** Toast anchor choices — sonner positions. */
const TOAST_POSITIONS: { value: ToastPosition; label: string; hint: string }[] = [
  { value: 'top-left', label: 'Top left', hint: '' },
  { value: 'top-center', label: 'Top center', hint: 'Desktop default' },
  { value: 'top-right', label: 'Top right', hint: 'Mobile/tablet default' },
  { value: 'bottom-left', label: 'Bottom left', hint: '' },
  { value: 'bottom-center', label: 'Bottom center', hint: '' },
  { value: 'bottom-right', label: 'Bottom right', hint: '' },
]

const GROUPS: { id: string; title: string; blurb: string; icon: LucideIcon; toggles: DisplayToggle[] }[] = [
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
      {
        id: 'displayFloorLegend',
        label: 'Floor plan legend',
        description: 'The colour-key strip under the terminal’s table map — turn off for more vertical space',
        icon: Map,
      },
      {
        id: 'displayTableGuestNames',
        label: 'Guest names on tables',
        description: 'Show the guest name on occupied tables in the floor map — off shows just the seated timer (privacy on shared screens)',
        icon: Armchair,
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
      {
        id: 'displayDashboardQuickActions',
        label: 'Quick action cards',
        description: 'The New Booking / Check-In / Room Status / Alerts shortcut row',
        icon: MousePointerClick,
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
  {
    id: 'motion',
    title: 'Motion & Effects',
    blurb: 'Transitions, animations and decorative motion',
    icon: Sparkles,
    toggles: [
      {
        id: 'displayUiAnimations',
        label: 'UI animations',
        description: 'Hover glides, dialog fades, card pulses — turn off for an instant, battery-friendlier UI',
        icon: Zap,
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

  const [saving, setSaving] = React.useState<string | null>(null)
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

  /** Toast console saves — any of the four controls. */
  async function saveToastSetting(updates: Partial<Parameters<typeof saveToBackend>[0]>, note: string) {
    if (!isPrivileged) {
      toast.error('Only admins and GMs can change display settings')
      return
    }
    setSaving('toasts')
    try {
      await saveToBackend(updates)
      toast.success(note)
    } catch {
      toast.error('Could not save — try again')
    } finally {
      setSaving(null)
    }
  }

  async function resetAll() {
    setSaving('reset') // pending flag for the button spinner
    try {
      await saveToBackend({
        displayPosFloorMapView: true,
        displayPosItemIcons: true,
        displayDashboardCharts: true,
        displayDashboardActivity: true,
        displayDashboardQuickActions: true,
        displayBsDates: true,
        displayFloorLegend: true,
        displayTableGuestNames: true,
        displayUiAnimations: true,
        displayToastDesktopPosition: 'top-center',
        displayToastMobilePosition: 'top-right',
        displayToastDuration: 4000,
        displayToastMaxVisible: 3,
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
        <Skeleton className="h-64 rounded-2xl" />
        {GROUPS.map((g) => (
          <Skeleton key={g.id} className="h-40 rounded-2xl" />
        ))}
      </div>
    )
  }

  const durationSeconds = Math.round(settings.displayToastDuration / 100) / 10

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
            {saving === 'reset' ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
            Restore defaults
          </Button>
        </div>
      </div>

      {!isPrivileged && (
        <p className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-300">
          You can review the display settings, but only admins and general managers can change them.
        </p>
      )}

      {/* ── Toast Notifications console ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="size-4 text-orange-600" /> Toast Notifications
          </CardTitle>
          <CardDescription>
            Where action feedback (order sent, ticket opened, saved settings…) appears on screen and
            how long it stays. Applies instantly on every screen, per device class.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* desktop position */}
            <div className="space-y-2">
              <Label htmlFor="toast-desktop-pos" className="text-xs font-medium">
                Desktop position <span className="text-muted-foreground">· screens 1024px and wider</span>
              </Label>
              <Select
                value={settings.displayToastDesktopPosition}
                onValueChange={(v) =>
                  void saveToastSetting(
                    { displayToastDesktopPosition: v as ToastPosition },
                    `Desktop toasts now show at the ${TOAST_POSITIONS.find((p) => p.value === v)?.label.toLowerCase()}`,
                  )
                }
                disabled={!isPrivileged || saving !== null}
              >
                <SelectTrigger id="toast-desktop-pos" className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TOAST_POSITIONS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                      {p.hint && <span className="ml-1 text-[10px] text-muted-foreground">· {p.hint}</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* mobile / tablet position */}
            <div className="space-y-2">
              <Label htmlFor="toast-mobile-pos" className="text-xs font-medium">
                Mobile / tablet position <span className="text-muted-foreground">· below 1024px</span>
              </Label>
              <Select
                value={settings.displayToastMobilePosition}
                onValueChange={(v) =>
                  void saveToastSetting(
                    { displayToastMobilePosition: v as ToastPosition },
                    `Mobile / tablet toasts now show at the ${TOAST_POSITIONS.find((p) => p.value === v)?.label.toLowerCase()}`,
                  )
                }
                disabled={!isPrivileged || saving !== null}
              >
                <SelectTrigger id="toast-mobile-pos" className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TOAST_POSITIONS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                      {p.hint && <span className="ml-1 text-[10px] text-muted-foreground">· {p.hint}</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Separator />

          {/* duration (timer) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="toast-duration" className="flex items-center gap-1.5 text-xs font-medium">
                <Timer className="size-3.5 text-muted-foreground" aria-hidden /> Timer — how long each toast stays
              </Label>
              <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-semibold tabular-nums">
                {durationSeconds}s
              </span>
            </div>
            <Slider
              id="toast-duration"
              min={1000}
              max={10000}
              step={500}
              value={[settings.displayToastDuration]}
              onValueChange={([ms]) => {
                // live local update for the label; persisted on release
                useSettingsStore.getState().updateSettings({ displayToastDuration: ms })
              }}
              onValueCommit={([ms]) =>
                void saveToastSetting({ displayToastDuration: ms }, `Toasts now stay for ${Math.round(ms / 100) / 10} seconds`)
              }
              disabled={!isPrivileged || saving !== null}
              aria-label="Toast duration in milliseconds"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>1s</span>
              <span>5s</span>
              <span>10s</span>
            </div>
          </div>

          {/* stack limit + preview */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-2">
              <Label htmlFor="toast-max-visible" className="text-xs font-medium">
                Max toasts on screen
              </Label>
              <Select
                value={String(settings.displayToastMaxVisible)}
                onValueChange={(v) =>
                  void saveToastSetting({ displayToastMaxVisible: Number(v) }, `At most ${v} toast${v === '1' ? '' : 's'} stack on screen`)
                }
                disabled={!isPrivileged || saving !== null}
              >
                <SelectTrigger id="toast-max-visible" className="h-9 w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                toast.success('Preview — this is how toasts look now', {
                  description: `${durationSeconds}s · ${isDesktopViewport() ? 'desktop' : 'mobile / tablet'} position`,
                })
              }
            >
              {saving === 'toasts' ? <Loader2 className="size-3.5 animate-spin" /> : <MousePointerClick className="size-3.5" />}
              Send preview toast
            </Button>
          </div>
        </CardContent>
      </Card>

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
        Changes apply immediately on every screen — the terminal, dashboard, header and toast stack all read these settings live.
      </p>
    </div>
  )
}

/** Tiny helper for the preview-toast caption (no re-render churn). */
function isDesktopViewport(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(min-width: 1024px)').matches
}
