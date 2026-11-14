'use client'

import * as React from 'react'
import { useTheme } from 'next-themes'
import {
  Building2, ChevronRight, ChevronLeft, Settings, Sun, Moon, LogOut, Star,
  LayoutDashboard, User, Shield,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { getAvatarUrl } from '@/lib/avatar-utils'
import { useNavigationStore, useAuthStore, usePropertyStore, useSettingsStore, usePreferencesStore } from '@/lib/store'
import { NAV_ITEMS, type NavItem } from '@/lib/navigation'
import { filterNavItemsByRole } from '@/lib/permissions'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Collapsible,
  CollapsibleContent,
} from '@/components/ui/collapsible'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'

// ─── Nav Group ──────────────────────────────────────────────────────
function NavGroup({ item }: { item: NavItem }) {
  const { activeModule, activeSubModule, expandedItems, toggleExpanded, navigateTo } =
    useNavigationStore()
  const { state: sidebarState, isMobile, setOpenMobile } = useSidebar()
  // Navigate AND close the mobile drawer — leaving a 288px sheet open over
  // the freshly navigated page read as "stuck" (the user had to backdrop-tap
  // after every module change).
  const navigateAndClose = (module: string, subModule?: string | null) => {
    navigateTo(module, subModule)
    if (isMobile) setOpenMobile(false)
  }
  // module-row click behaviour (Settings → Display → Sidebar): false (new
  // default) = a single click navigates WITHOUT expanding; expanding takes a
  // double-click on the row or a click on its drop-down chevron
  const clickExpands = usePreferencesStore((s) => s.preferences.sidebarModuleClickExpands) ?? false
  const isExpanded = expandedItems.includes(item.id)
  const isActive = activeModule === item.id
  const isCollapsed = sidebarState === 'collapsed'

  // Items without children — simple link
  if (!item.children) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={item.label}
          isActive={isActive}
          onClick={() => navigateAndClose(item.id)}
        >
          {item.icon && <item.icon className={cn('size-4', isActive ? item.color : 'text-muted-foreground')} />}
          <span>{item.label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  // When sidebar is collapsed, render a simple button (no CollapsibleTrigger interference)
  if (isCollapsed) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={item.label}
          isActive={isActive}
          onClick={() => {
            const firstChild = item.children[0]
            navigateAndClose(item.id, firstChild?.id)
          }}
          className={cn(
            'transition-colors',
            isActive && 'bg-sidebar-accent text-sidebar-accent-foreground'
          )}
        >
          {item.icon && <item.icon className={cn('size-4', isActive ? item.color : 'text-muted-foreground')} />}
          <span>{item.label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  // Items with children (expanded sidebar). The row and its drop-down
  // chevron are SEPARATE controls (user request):
  //   · single click on the row  → navigate to the module's first page,
  //     the group does NOT expand
  //   · double-click on the row  → expand / collapse the group
  //   · click on the chevron     → expand / collapse the group
  // The classic "click expands" behaviour returns via the Display setting.
  const firstChild = item.children[0]

  const handleRowClick = () => {
    if (clickExpands) {
      // classic: toggle FIRST (navigateTo below would auto-reveal the pages,
      // and a toggle after it would collapse them right back)
      toggleExpanded(item.id)
      if (!isExpanded && !isActive) navigateAndClose(item.id, firstChild?.id)
      return
    }
    const wasExpanded = isExpanded
    navigateAndClose(item.id, firstChild?.id)
    // navigateTo auto-reveals the module's pages in the sidebar — undo that
    // so the row click navigates WITHOUT expanding (user request). The undo
    // only runs when navigateTo actually added the module (it short-circuits
    // when the target page is already active).
    if (!wasExpanded && useNavigationStore.getState().expandedItems.includes(item.id)) {
      toggleExpanded(item.id)
    }
  }

  const handleRowDoubleClick = () => {
    if (clickExpands) return
    toggleExpanded(item.id)
  }

  const handleChevronClick = () => {
    toggleExpanded(item.id)
  }

  return (
    <Collapsible
      open={isExpanded}
      className="group/collapsible"
    >
      <SidebarMenuItem>
        <div className="flex items-center gap-0.5">
          <SidebarMenuButton
            isActive={isActive}
            onClick={handleRowClick}
            onDoubleClick={handleRowDoubleClick}
            title={clickExpands ? item.label : `${item.label} — double-click to expand`}
            className={cn(
              'min-w-0 w-auto flex-1 transition-colors',
              isActive && 'bg-sidebar-accent text-sidebar-accent-foreground'
            )}
          >
            {item.icon && <item.icon className={cn('size-4 shrink-0', isActive ? item.color : 'text-muted-foreground')} />}
            <span className="truncate">{item.label}</span>
          </SidebarMenuButton>
          {/* module drop-down — the ONLY single-click expander */}
          <button
            type="button"
            onClick={handleChevronClick}
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${item.label} pages`}
            title={`${isExpanded ? 'Collapse' : 'Expand'} ${item.label} pages`}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <ChevronRight
              className={cn(
                'size-4 transition-transform duration-200',
                isExpanded && 'rotate-90'
              )}
            />
          </button>
        </div>
        {item.badge !== undefined && (
          <SidebarMenuBadge>{item.badge}</SidebarMenuBadge>
        )}
      </SidebarMenuItem>
      <CollapsibleContent className="data-[state=closed]:hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up overflow-hidden">
        <SidebarMenuSub>
          {item.children.map((child) => {
            const childActive = activeModule === item.id && activeSubModule === child.id
            return (
              <SidebarMenuSubItem key={child.id}>
                <SidebarMenuSubButton
                  isActive={childActive}
                  onClick={() => navigateAndClose(item.id, child.id)}
                  className={cn(
                    'transition-colors cursor-pointer',
                    childActive && 'font-medium'
                  )}
                >
                  <span
                    className={cn(
                      'absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full transition-opacity',
                      childActive ? 'opacity-100 bg-current' : 'opacity-0',
                      item.color.replace('text-', 'bg-')
                    )}
                  />
                  {child.label}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  )
}

// ─── User Profile Footer ─────────────────────────────────────────────
function UserProfileFooter() {
  const { user, logout } = useAuthStore()
  const { setTheme, resolvedTheme } = useTheme()
  const { navigateTo } = useNavigationStore()
  const [mounted, setMounted] = React.useState(false)

  React.useEffect(() => setMounted(true), [])

  const initials = user
    ? `${(user.firstName || '').charAt(0)}${(user.lastName || '').charAt(0)}`
    : '??'

  const displayName = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Unknown User' : 'Unknown User'
  const displayRole = user?.position || 'Staff'

  const handleLogout = () => {
    logout()
    toast.success('Signed out successfully')
  }

  const handleSettings = () => {
    navigateTo('settings')
  }

  const handleToggleTheme = () => {
    if (mounted) setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
  }

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="group/user flex w-full items-center gap-2 rounded-md px-2 py-0.5 text-left transition-colors hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Avatar className="size-7 rounded-full shrink-0">
            <AvatarImage src={getAvatarUrl(user?.avatarUrl, user?.gender)} alt="User" />
            <AvatarFallback className="bg-amber-100 text-amber-700 text-[10px] font-semibold">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="grid flex-1 text-left leading-tight min-w-0">
            <span className="truncate font-semibold text-xs text-sidebar-foreground">
              {displayName}
            </span>
            <span className="truncate text-[10px] text-muted-foreground flex items-center gap-0.5">
              <Shield className="size-2.5" />
              {displayRole}
            </span>
          </div>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        sideOffset={4}
        className="w-56"
      >
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">{displayName}</p>
            <p className="text-xs leading-none text-muted-foreground">
              {user?.email}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => navigateTo('profile')}>
          <User className="size-4" />
          <span>My Profile</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer gap-2" onSelect={handleSettings}>
          <Settings className="size-4" />
          <span>Settings</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer gap-2" onSelect={handleToggleTheme}>
          {mounted && resolvedTheme === 'dark' ? (
            <>
              <Sun className="size-4 text-amber-400" />
              <span>Light Mode</span>
            </>
          ) : (
            <>
              <Moon className="size-4" />
              <span>Dark Mode</span>
            </>
          )}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer gap-2 text-red-600 focus:text-red-600" onSelect={handleLogout}>
          <LogOut className="size-4" />
          <span>Log Out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  )
}

// ─── AppSidebar ──────────────────────────────────────────────────────
export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { activeProperty } = usePropertyStore()
  const { settings } = useSettingsStore()
  const { user } = useAuthStore()
  const { toggleSidebar, state: sidebarState } = useSidebar()

  // Filter navigation items based on the user's role
  const role = user?.role ?? 'staff'
  const filteredNavItems = filterNavItemsByRole(NAV_ITEMS, role)

  const starRating = settings.starRating || 5

  return (
    <Sidebar collapsible="icon" {...props}>
      {/* Header — Property Name & Logo with hover toggle */}
      <SidebarHeader className="border-b border-sidebar-border relative group/sidebar-header">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              className="hover:bg-sidebar-accent/50"
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-sm">
                <Building2 className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold text-sidebar-foreground">
                  {activeProperty.name}
                </span>
                <span className="truncate text-[10px] text-muted-foreground flex items-center gap-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className={cn('size-2.5', i < starRating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/30')} />
                  ))}
                  <span className="ml-1">Hotel</span>
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {/* Sidebar toggle — visible on hover near logo. On touch devices
            (no hover capability) it stays visible: the rail + ⌘B are
            mouse/keyboard-only, so without this a touch tablet between
            768–1024px could never collapse the sidebar. */}
        <button
          type="button"
          onClick={toggleSidebar}
          className={cn(
            'absolute -right-2.5 top-1/2 -translate-y-1/2 z-50',
            'flex items-center justify-center size-5 rounded-full',
            'bg-background border border-border shadow-sm',
            // larger invisible hit area for thumbs
            'after:absolute after:-inset-2.5 after:content-[""]',
            'opacity-100 pointer-events-auto',
            'transition-opacity duration-200',
            'hover:bg-muted hover:scale-110',
            // hover-capable pointers: hide until the header is hovered
            '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:pointer-events-none',
            '[@media(hover:hover)]:group-hover/sidebar-header:opacity-100 [@media(hover:hover)]:group-hover/sidebar-header:pointer-events-auto',
          )}
          aria-label="Toggle sidebar"
        >
          {sidebarState === 'collapsed' ? (
            <ChevronRight className="size-3 text-foreground" />
          ) : (
            <ChevronLeft className="size-3 text-foreground" />
          )}
        </button>
      </SidebarHeader>

      {/* Navigation Items */}
      <SidebarContent className="pb-2">
        {/* The pb-2 above insets the ScrollArea's clip edge from the pinned
            user footer — a row straddling the fold is cut 8px above the
            footer border instead of touching it (which read as the footer
            overlapping the nav). The group's pb-4 keeps the last row clear
            when scrolled fully to the bottom. */}
        <ScrollArea className="h-full">
          <SidebarGroup className="pb-4">
            <SidebarGroupContent>
              <SidebarMenu>
                {filteredNavItems.map((item) => (
                  <NavGroup key={item.id} item={item} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </ScrollArea>
      </SidebarContent>

      {/* Footer — User Profile */}
      <SidebarFooter className="border-t border-sidebar-border mt-auto p-0">
        <div className="px-2 pb-2 pt-2">
          <UserProfileFooter key={user?.firstName + '|' + user?.lastName + '|' + (user?.avatarUrl || '').slice(0, 30)} />
        </div>
        <SidebarRail />
      </SidebarFooter>
    </Sidebar>
  )
}
