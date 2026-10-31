'use client'

import React, { Suspense, useState, useEffect, ComponentType } from 'react'
import { AlertTriangle, LayoutDashboard, Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNavigationStore, useAuthStore, usePropertyStore } from '@/lib/store'
import { NAV_ITEMS } from '@/lib/navigation'
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/layout/sidebar-nav'
import { AppHeader } from '@/components/layout/header'
import { ModuleErrorBoundary } from '@/components/error-boundary'
import { canAccessModule as checkModuleAccess } from '@/lib/permissions'
import { useAutoLogout } from '@/hooks/use-auto-logout'
import { isChunkLoadError, triggerStaleBundleReload } from '@/lib/stale-bundle'
import { Button } from '@/components/ui/button'
import { NetworkStatusBanner } from '@/components/shared/network-status-banner'
import { SessionExpiredDialog } from '@/components/shared/session-expired-dialog'
import { LoadingState } from '@/components/states/ui-states'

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
  'events': () => import('@/components/modules/events/EventsModule'),
  'accounting': () => import('@/components/modules/accounting/AccountingModule'),
  'inventory': () => import('@/components/modules/inventory/InventoryModule'),
  'maintenance': () => import('@/components/modules/maintenance/MaintenanceModule'),
  'revenue': () => import('@/components/modules/revenue/RevenueModule'),
  'channel-manager': () => import('@/components/modules/channel-manager/ChannelManagerModule'),
  'admin': () => import('@/components/modules/admin/AdminModule'),
  'staff': () => import('@/components/modules/staff/StaffModule'),
}

// Module cache to avoid re-importing
const moduleCache = new Map<string, ComponentType<any>>()

// ─── Module Loading State ──
function ModuleLoader() {
  const { activeModule } = useNavigationStore()
  const navItem = NAV_ITEMS.find((item) => item.id === activeModule)
  const label = navItem?.label ?? activeModule
  return (
    <LoadingState
      size="page"
      variant="skeleton"
      skeleton="cards"
      label={`Loading ${label}…`}
      hint="Preparing the module — this happens once per session"
      className="p-6"
    />
  )
}

// ─── Placeholder Content ──
function ModulePlaceholder({ moduleId, subModuleId }: { moduleId: string; subModuleId: string | null }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const subItem = navItem?.children?.find((c) => c.id === subModuleId ?? '')
  const label = subItem ? subItem.label : navItem?.label ?? moduleId
  const Icon = navItem?.icon ?? LayoutDashboard
  const color = navItem?.color ?? 'text-emerald-600'

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className={cn(
          'flex size-16 items-center justify-center rounded-2xl bg-muted/50',
          color.replace('text-', 'text-').replace('600', '100')
        )}>
          <Icon className={cn('size-8', color)} />
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{label}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {subItem ? `${navItem?.label} > ${subItem.label}` : `${navItem?.label} module`}
          </p>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          This module is ready to be implemented. Navigate using the sidebar to explore different sections of the hotel management system.
        </p>
      </div>
    </div>
  )
}

// ─── Module Load Error — shown when a module chunk fails to load ──
// (e.g. network failure or a stale tab that survived a redeploy)
function ModuleLoadError({ moduleId, onRetry }: { moduleId: string; onRetry: () => void }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const label = navItem?.label ?? moduleId
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-amber-50 dark:bg-amber-950/30">
          <AlertTriangle className="size-8 text-amber-500" />
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{label} couldn&apos;t load</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            A new version of the app may have been deployed. Reload the page or retry below.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => window.location.reload()} variant="outline" size="sm">
            <RefreshCw className="size-4" />
            Reload Page
          </Button>
          <Button onClick={onRetry} size="sm">
            <RefreshCw className="size-4" />
            Try Again
          </Button>
        </div>
      </div>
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

// ─── Access Denied Component ──
function AccessDenied({ moduleId }: { moduleId: string }) {
  const navItem = NAV_ITEMS.find((item) => item.id === moduleId)
  const label = navItem?.label ?? moduleId

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-red-50 dark:bg-red-950/30">
          <ShieldAlert className="size-8 text-red-500" />
        </div>
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Access Denied</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {label} module
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm text-red-500">
          <Lock className="size-4" />
          <span>You don&apos;t have permission to access this module</span>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          Contact your system administrator to request access, or navigate to a different module using the sidebar.
        </p>
      </div>
    </div>
  )
}

// ─── Main Content Router ──
function MainContent() {
  const { activeModule, activeSubModule } = useNavigationStore()
  const { user } = useAuthStore()
  const { activeProperty } = usePropertyStore()
  const role = user?.role ?? 'staff'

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

// ─── AppShell ──
export function AppShell() {
  const { user } = useAuthStore()
  const { activeProperty } = usePropertyStore()

  // Auto-logout timer — tracks idle time and auto-logouts based on settings
  useAutoLogout()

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
    <SidebarProvider className="h-svh max-h-svh overflow-hidden">
      <AppSidebar />
      {/* min-w-0: prevents the flex automatic minimum (min-content) from
          forcing main wider than the viewport when module content has a
          large intrinsic width — which previously caused horizontal overflow
          and let the wrapper scroll under the fixed sidebar. */}
      <SidebarInset className="min-h-0 min-w-0">
        <AppHeader />
        {/* Global No-Internet / Slow-Network state (sticky, auto-hides) */}
        <NetworkStatusBanner />
        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-y-auto">
          <MainContent />
        </div>
      </SidebarInset>

      {/* Global Session-Expired state — secure re-sign-in on 401 */}
      <SessionExpiredDialog />

      {/* Property Welcome Overlay — shows blurred overlay with Skip/Continue */}
      {showWelcomeOverlay && isAdminUser && (
        <PropertyWelcomeOverlayLazy onDismiss={handleDismissOverlay} />
      )}
    </SidebarProvider>
  )
}
