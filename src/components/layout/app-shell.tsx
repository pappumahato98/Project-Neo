'use client'

import React, { useState, useEffect, ComponentType } from 'react'
import { LayoutDashboard } from 'lucide-react'
import { useNavigationStore, useAuthStore, usePropertyStore } from '@/lib/store'
import { NAV_ITEMS } from '@/lib/navigation'
import { SidebarProvider, SidebarInset, useSidebar } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/sidebar-nav'
import { AppHeader } from '@/components/layout/header'
import { NetworkStatusManager } from '@/components/shared/network-status-manager'
import { ModuleErrorBoundary } from '@/components/error-boundary'
import { canAccessModule as checkModuleAccess } from '@/lib/permissions'
import { useAutoLogout } from '@/hooks/use-auto-logout'
import { useWelcomePropertySwitcher } from '@/hooks/use-welcome-property-switcher'
import { useUrlPathSync } from '@/hooks/use-url-path-sync'
import { useModuleSyncRealtime } from '@/hooks/use-module-sync-realtime'
import { useModuleStatus, useSystemHealthAnnouncer } from '@/hooks/use-system-health'
import { ModuleDownCard } from '@/components/shared/resilience/module-down-card'
import { ModuleUsageTracker } from '@/components/shared/module-usage-tracker'
import { isChunkLoadError, triggerStaleBundleReload } from '@/lib/stale-bundle'
import { getPosPrefs } from '@/lib/pos-prefs'
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PermissionDeniedState,
} from '@/components/shared/states'

// ─── Module import map — each module is loaded ON DEMAND when selected ──
type ModuleImportFn = () => Promise<{ default: ComponentType<any> }>

const MODULE_IMPORTS: Record<string, ModuleImportFn> = {
  'dashboard': () => import('@/components/modules/dashboard/DashboardModule').then(m => ({ default: m.DashboardModule })),
  'front-desk': () => import('@/components/modules/front-desk/FrontDeskModule').then(m => ({ default: m.FrontDeskModule })),
  'settings': () => import('@/components/modules/settings/SettingsModule').then(m => ({ default: m.SettingsModule })),
  'profile': () => import('@/components/modules/profile/ProfileModule').then(m => ({ default: m.ProfileModule })),
  'housekeeping': () => import('@/components/modules/housekeeping/HousekeepingModule').then(m => ({ default: m.HousekeepingModule })),
  'crm': () => import('@/components/modules/crm/CrmModule').then(m => ({ default: m.CrmModule })),
  'help': () => import('@/components/modules/help/HelpModule').then(m => ({ default: m.HelpModule })),
  'hr': () => import('@/components/modules/hr/HrModule'),
  'rooms': () => import('@/components/modules/rooms/RoomManagementModule'),
  'pos': () => import('@/components/modules/pos/PosModule').then(m => ({ default: m.PosModule })),
  'operations': () => import('@/components/modules/operations/OperationsModule'),
  'accounting': () => import('@/components/modules/accounting/AccountingModule'),
  'nepal-erp': () => import('@/components/modules/nepal-erp/NepalErpModule'),
  'inventory': () => import('@/components/modules/inventory/InventoryModule'),
  'maintenance': () => import('@/components/modules/maintenance/MaintenanceModule'),
  'revenue': () => import('@/components/modules/revenue/RevenueModule'),
  'channel-manager': () => import('@/components/modules/channel-manager/ChannelManagerModule'),
  'admin': () => import('@/components/modules/admin/AdminModule'),
  'staff': () => import('@/components/modules/staff/StaffModule'),
}

// Module cache to avoid re-importing
const moduleCache = new Map<string, ComponentType<any>>()

// ─── Module Loading — unified ② LoadingState skeleton ──
function ModuleLoader() {
  const { activeModule } = useNavigationStore()
  const navItem = NAV_ITEMS.find((item) => item.id === activeModule)
  const label = navItem?.label ?? activeModule
  return <LoadingState variant="page" label={`Loading ${label}…`} />
}

// ─── Placeholder Content — unified ① EmptyState ("coming soon") ──
function ModulePlaceholder({ moduleId, subModuleId }: { moduleId: string; subModuleId: string | null }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const subItem = navItem?.children?.find((c) => c.id === subModuleId ?? '')
  const label = subItem ? subItem.label : navItem?.label ?? moduleId
  const Icon = navItem?.icon ?? LayoutDashboard

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState
        icon={Icon}
        title={label}
        size="lg"
        description={
          <>
            {subItem ? `${navItem?.label} → ${subItem.label}` : `${navItem?.label ?? moduleId} module`}
            <span className="mt-1 block">This section is ready to be implemented. Explore other modules using the sidebar.</span>
          </>
        }
      />
    </div>
  )
}

// ─── Module Load Error — unified ③ ErrorState (chunk load failure) ──
function ModuleLoadError({ moduleId, onRetry }: { moduleId: string; onRetry: () => void }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const label = navItem?.label ?? moduleId
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <ErrorState
        title={`${label} couldn't load`}
        message="A new version of the app may have been deployed. Reload the page or try again."
        retryLabel="Try Again"
        onRetry={onRetry}
        className="w-full max-w-md"
      />
    </div>
  )
}

// ─── Dynamic Module Loader — loads modules on demand ──
// propertyId is included so the module fully remounts on property switch.
// This resets ModuleErrorBoundary state and avoids stale data/closures.
function DynamicModule({ moduleId, propertyId }: { moduleId: string; propertyId: string }) {
  const [modState, setModState] = useState<
    { status: 'loading' | 'loaded' | 'error'; component: ComponentType<any> | null }
  >(() => {
    const cached = moduleCache.get(moduleId)
    return cached ? { status: 'loaded', component: cached } : { status: 'loading', component: null }
  })

  useEffect(() => {
    if (modState.status !== 'loading') return

    const importFn = MODULE_IMPORTS[moduleId]
    if (!importFn) return

    let cancelled = false
    importFn().then(mod => {
      if (cancelled) return
      const Component = mod.default
      moduleCache.set(moduleId, Component)
      setModState({ status: 'loaded', component: Component })
    }).catch((err) => {
      if (cancelled) return
      console.error(`[module] Failed to load module: ${moduleId}`, err)
      // Clear cache so next mount retries the import
      moduleCache.delete(moduleId)
      // Stale bundle (tab open across a redeploy): the old chunk 404s.
      // Reload once to pick up the new bundle — this self-heals the app
      // instead of showing a blank/placeholder page.
      if (isChunkLoadError(err)) {
        triggerStaleBundleReload()
        return
      }
      setModState({ status: 'error', component: null })
    })

    return () => { cancelled = true }
  }, [moduleId, modState.status])

  // Genuine placeholder (module id not in MODULE_IMPORTS or no default export)
  if (modState.status === 'loaded' && !modState.component) {
    return <ModulePlaceholder moduleId={moduleId} subModuleId={null} />
  }

  if (modState.status === 'error') {
    return (
      <ModuleLoadError
        moduleId={moduleId}
        onRetry={() => setModState({ status: 'loading', component: null })}
      />
    )
  }

  if (!modState.component) return <ModuleLoader />

  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const label = navItem?.label ?? moduleId

  return (
    <ModuleErrorBoundary moduleId={moduleId} moduleLabel={label} resetKey={propertyId}>
      <modState.component />
    </ModuleErrorBoundary>
  )
}

// ─── Access Denied — unified ⑦ PermissionDeniedState ──
function AccessDenied({ moduleId }: { moduleId: string }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const label = navItem?.label ?? moduleId

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <PermissionDeniedState moduleLabel={label} showBackButton={false} className="w-full max-w-md" />
    </div>
  )
}

// ─── Main Content Router ──
function MainContent() {
  const { activeModule, activeSubModule } = useNavigationStore()
  const { user } = useAuthStore()
  const { activeProperty } = usePropertyStore()
  const role = user?.role ?? 'staff'

  // ── Microservice fault-isolation gate ──
  // When the health poll reports the ACTIVE module as isolated (breaker
  // OPEN) or down, render the friendly ModuleDownCard instead of mounting
  // the module. Every other module keeps working — that's the isolation
  // promise. Fail-open: 'unknown' (health not loaded) renders normally.
  const moduleStatus = useModuleStatus(activeModule)
  if (moduleStatus === 'isolated' || moduleStatus === 'down') {
    return <ModuleDownCard moduleId={activeModule} />
  }

  // Check if the user has permission to access the active module
  // Uses the direct permission check (synchronous, no useQuery dependency)
  // to avoid render timing issues with the async hook.
  if (!checkModuleAccess(role, activeModule)) {
    return <AccessDenied moduleId={activeModule} />
  }

  if (MODULE_IMPORTS[activeModule]) {
    return <DynamicModule key={`${activeModule}-${activeProperty.id}`} moduleId={activeModule} propertyId={activeProperty.id} />
  }

  return <ModulePlaceholder moduleId={activeModule} subModuleId={activeSubModule} />
}

// ─── Property Welcome Overlay (lazy loaded) ──
function PropertyWelcomeOverlayLazy({ onDismiss }: { onDismiss: () => void }) {
  const [OverlayComponent, setOverlayComponent] = useState<ComponentType<{ onDismiss: () => void }> | null>(null)

  useEffect(() => {
    import('@/components/shared/PropertyWelcomeOverlay').then(m => {
      setOverlayComponent(() => m.PropertyWelcomeOverlay)
    })
  }, [])

  if (!OverlayComponent) return null
  return <OverlayComponent onDismiss={onDismiss} />
}

// ─── POS Sidebar Auto-Collapse ──────────────────────
/**
 * When the user opens the POS module, collapse the sidebar so the
 * terminal gets the full screen width (cashiers work the floor plan +
 * menu + order details side by side). Per-user preference — turn it
 * off in POS Settings → Terminal preferences. Only fires on ENTRY to
 * the POS module; the user can always expand again with the rail / ⌘B.
 */
function PosSidebarAutoCollapse() {
  const activeModule = useNavigationStore((s) => s.activeModule)
  const userId = useAuthStore((s) => s.user?.id)
  const { setOpen, isMobile } = useSidebar()

  useEffect(() => {
    if (activeModule !== 'pos' || isMobile) return
    if (getPosPrefs(userId).collapseSidebar) {
      setOpen(false)
    }
    // run on module ENTRY only — not on every sidebar/user change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeModule, userId])

  return null
}

// ─── AppShell ──
export function AppShell() {
  const { user } = useAuthStore()
  const { activeProperty } = usePropertyStore()

  // Auto-logout timer — tracks idle time and auto-logouts based on settings
  useAutoLogout()

  // URL path sync — every module visit updates the address bar
  // (/front-desk/reports, /pos/terminal…) and deep links restore the view
  useUrlPathSync()

  // Cross-module realtime sync — pushes Revenue changes (and user-wise
  // activity records) into every open module view instantly via the
  // socket.io mini-service. Degrades to polling when unreachable.
  useModuleSyncRealtime()

  // System health heartbeat — polls /api/system/health every 30s and
  // toasts REASONABLE messages on module status transitions ("POS is
  // temporarily unavailable… other modules keep working" / "POS
  // recovered"). Drives the module isolation gate in MainContent.
  useSystemHealthAnnouncer()

  // Feature flag (admin toggle "welcome_property_switcher"): when disabled,
  // the welcome property overlay is skipped entirely. Defaults to enabled
  // while the flag is loading so behavior is unchanged until we know.
  const { enabled: welcomeSwitcherEnabled } = useWelcomePropertySwitcher()

  // Show welcome overlay for admin/gm/manager users on first dashboard load
  const isAdminUser = user?.role === 'admin' || user?.role === 'gm' || user?.role === 'manager'
  const [showWelcomeOverlay, setShowWelcomeOverlay] = useState(() => {
    if (typeof window !== 'undefined' && isAdminUser) {
      return sessionStorage.getItem('meridian-welcome-dismissed') !== 'true'
    }
    return false
  })

  const handleDismissOverlay = () => {
    sessionStorage.setItem('meridian-welcome-dismissed', 'true')
    setShowWelcomeOverlay(false)
  }

  // Reset welcome overlay on logout
  useEffect(() => {
    if (!user) {
      sessionStorage.removeItem('meridian-welcome-dismissed')
    }
  }, [user])

  return (
    // .app-shell-frame (globals.css): ≥lg the shell is locked to the
    // viewport and .app-shell-scroll below is the page scroller (POS
    // terminal needs the fixed-height chain). <lg the frame unlocks and
    // the document itself scrolls — the one scroller every mobile engine
    // optimizes; nested overflow divs are what broke scrolling on some
    // phones/tablets (jumpy, stuck, or invisible scrollbars).
    <SidebarProvider className="app-shell-frame">
      <AppSidebar />
      {/* collapses the sidebar when the POS module opens (user pref) */}
      <PosSidebarAutoCollapse />
      {/* records which signed-in user opens which module (user-wise usage
          tracking — no cashier shift required; renders nothing) */}
      <ModuleUsageTracker />
      {/* min-w-0: prevents the flex automatic minimum (min-content) from
          forcing main wider than the viewport when module content has a
          large intrinsic width — which previously caused horizontal overflow
          and let the wrapper scroll under the fixed sidebar. */}
      <SidebarInset className="min-h-0 min-w-0">
        {/* Connectivity banners INSIDE the locked shell — mounted above it
            (in Providers) they added document height on top of the h-svh
            frame, so the whole app scrolled ~36px (rubber-banded, bottom
            cut off) whenever a banner appeared. In here the in-flow strips
            push the header down within the shell instead. */}
        <NetworkStatusManager />
        {/* Header is sticky so it stays reachable while the document
            scrolls on mobile/tablet (on ≥lg it never scrolls anyway). */}
        <AppHeader />
        <div className="app-shell-scroll flex-1 min-h-0 min-w-0 flex flex-col">
          <MainContent />
        </div>
      </SidebarInset>

      {/* QR digital-menu deep link — /?menu=<slug> (the URL encoded in
          every menu's QR code) opens the guest-facing digital menu preview
          regardless of which module is active. */}
      <QrMenuDeepLink />

      {/* Property Welcome Overlay — shows blurred overlay with Skip/Continue.
          Skipped entirely when the "welcome_property_switcher" feature flag
          is disabled in the admin panel. */}
      {welcomeSwitcherEnabled && showWelcomeOverlay && isAdminUser && (
        <PropertyWelcomeOverlayLazy onDismiss={handleDismissOverlay} />
      )}
    </SidebarProvider>
  )
}

// ─── QR digital-menu deep link ────────────────────────────────────
// A guest (or the manager testing the scan) opens /?menu=<qrSlug> — the
// exact URL encoded in the menu's QR code. The dialog is code-split so the
// shell bundle stays lean.
const DigitalMenuDialogLazy = React.lazy(() =>
  import('@/components/modules/pos/menu-manager/DigitalMenuDialog').then(
    (m) => ({ default: m.DigitalMenuDialog }),
  ),
)

function QrMenuDeepLink() {
  const [slug, setSlug] = React.useState<string | null>(null)

  React.useEffect(() => {
    try {
      const menu = new URLSearchParams(window.location.search).get('menu')
      if (menu && menu.trim()) {
        setSlug(menu.trim())
        // clean the address bar so a refresh doesn't reopen the dialog
        window.history.replaceState({}, '', window.location.pathname)
      }
    } catch {
      /* non-browser context — ignore */
    }
  }, [])

  if (!slug) return null
  return (
    <React.Suspense fallback={null}>
      <DigitalMenuDialogLazy open onOpenChange={(v) => !v && setSlug(null)} slug={slug} />
    </React.Suspense>
  )
}
