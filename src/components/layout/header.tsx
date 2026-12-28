'use client'

import * as React from 'react'
import { apiFetch } from '@/lib/api'
import { useTheme } from 'next-themes'
import {
  Search, User, Building2,
  Sun, Moon, LogOut, Settings,
  HelpCircle, Clock,
  Shield, Mail, Phone, MapPin, Calendar,
  Globe, ChevronRight, ChevronLeft, ChevronsUpDown,
  Armchair, ShoppingBag, BedDouble, Plus, PartyPopper, ArrowLeft,
} from 'lucide-react'

import { cn } from '@/lib/utils'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { getAvatarUrl } from '@/lib/avatar-utils'
import { useNavigationStore, useAuthStore, usePropertyStore, useSettingsStore, usePreferencesStore, usePosTerminalStore } from '@/lib/store'
import { setAccessToken, setCsrfToken } from '@/lib/supabase/client'
import { DualCalendarDisplay } from '@/components/shared/dual-calendar'
import { NotificationBell } from '@/components/shared/notification-bell'
import { NAV_ITEMS, getSubModuleLabel, getDefaultSubModule } from '@/lib/navigation'
import { POS_PAGES } from '@/lib/pos-pages'
import { useInventoryUiStore } from '@/components/modules/inventory/inventory-ui'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarTrigger } from '@/components/ui/sidebar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { toast } from 'sonner'

// ─── Property Switcher Role Check ────────────────────────────────────────
// Safety check: Only admin role and super admin emails can switch properties.
// This prevents the switcher from showing if a stale canSwitchProperty=true
// was loaded from a previous admin session.
function userCanSwitchProperty(canSwitchProperty: boolean, userRole?: string, userEmail?: string): boolean {
  if (!canSwitchProperty) return false
  if (!userRole) return false
  // Only admin and super admin emails can switch properties
  if (userEmail && isSuperAdmin(userEmail)) return true
  return userRole.toLowerCase() === 'admin'
}

// ─── Quick Search Dialog ────────────────────────────────────────────
function QuickSearchDialog() {
  const { searchOpen, setSearchOpen, navigateTo } = useNavigationStore()
  const [query, setQuery] = React.useState('')

  const filteredItems = React.useMemo(() => {
    if (!query.trim()) return NAV_ITEMS
    const lower = query.toLowerCase()
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(lower) ||
        item.children?.some((c) => c.label.toLowerCase().includes(lower))
    )
  }, [query])

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setSearchOpen(!searchOpen)
      }
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [searchOpen, setSearchOpen])

  return (
    <CommandDialog open={searchOpen} onOpenChange={setSearchOpen}>
      <CommandInput
        placeholder="Search modules, pages..."
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        {filteredItems.map((item) => (
          <React.Fragment key={item.id}>
            <CommandGroup heading={item.label}>
              <CommandItem
                onSelect={() => {
                  navigateTo(item.id)
                  setSearchOpen(false)
                  setQuery('')
                }}
              >
                {item.icon && <item.icon className="mr-2 size-4 text-muted-foreground" />}
                <span>{item.label}</span>
              </CommandItem>
              {item.children?.map((child) => (
                <CommandItem
                  key={child.id}
                  onSelect={() => {
                    navigateTo(item.id, child.id)
                    setSearchOpen(false)
                    setQuery('')
                  }}
                  className="pl-8"
                >
                  <span>{child.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </React.Fragment>
        ))}
      </CommandList>
    </CommandDialog>
  )
}

// ─── Profile Dialog ─────────────────────────────────────────────────
function ProfileDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user, updateUser } = useAuthStore()
  const { settings } = useSettingsStore()
  const { activeProperty } = usePropertyStore()
  const [firstName, setFirstName] = React.useState(user?.firstName ?? '')
  const [lastName, setLastName] = React.useState(user?.lastName ?? '')
  const [phone, setPhone] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setFirstName(user?.firstName ?? '')
      setLastName(user?.lastName ?? '')
    }
  }, [open, user])

  const handleSave = async () => {
    setSaving(true)
    try {
      // Persist to backend first
      await apiFetch('/api/auth/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstName, lastName }),
      })
      updateUser({ firstName, lastName })
      toast.success('Profile updated successfully')
      onOpenChange(false)
    } catch {
      toast.error('Failed to update profile')
    } finally {
      setSaving(false)
    }
  }

  const initials = user ? `${(user.firstName || '').charAt(0)}${(user.lastName || '').charAt(0)}` : '??'

  const roleColorMap: Record<string, string> = {
    admin: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300',
    gm: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
    manager: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
    supervisor: 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300',
    staff: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300',
  }

  const roleBadgeColor = roleColorMap[user?.role ?? 'staff'] ?? roleColorMap.staff

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>My Profile</DialogTitle>
          <DialogDescription>View and manage your account information.</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          {/* Avatar & Role */}
          <div className="flex items-center gap-4">
            <Avatar className="size-16">
              <AvatarImage src={getAvatarUrl(user?.avatarUrl, user?.gender)} alt="User" />
              <AvatarFallback className="bg-amber-100 text-amber-700 text-lg font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <p className="text-lg font-semibold">{user?.firstName} {user?.lastName}</p>
                <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 border-0', roleBadgeColor)}>
                  {user?.role?.toUpperCase()}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{user?.position} — {user?.department}</p>
            </div>
          </div>

          <Separator />

          {/* Info Fields */}
          <div className="space-y-4">
            <div className="flex items-center gap-3 text-sm">
              <Mail className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">Email:</span>
              <span className="font-medium">{user?.email}</span>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Shield className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">Role:</span>
              <span className="font-medium capitalize">{user?.role}</span>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Building2 className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">Department:</span>
              <span className="font-medium">{user?.department}</span>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <MapPin className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">Property:</span>
              <span className="font-medium">{activeProperty.name}</span>
            </div>
          </div>

          <Separator />

          {/* Editable Fields */}
          <div className="space-y-4">
            <h4 className="text-sm font-semibold">Edit Profile</h4>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="profile-first" className="text-xs">First Name</Label>
                <Input
                  id="profile-first"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-last" className="text-xs">Last Name</Label>
                <Input
                  id="profile-last"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="h-9"
                />
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving || (!firstName.trim() || !lastName.trim())}>
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── My Shift Dialog ────────────────────────────────────────────────
function ShiftDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuthStore()
  const { settings } = useSettingsStore()
  const { activeProperty } = usePropertyStore()
  const now = new Date()
  const hour = now.getHours()
  const shiftType = hour < 14 ? 'Morning Shift' : hour < 22 ? 'Evening Shift' : 'Night Shift'
  const shiftTime = hour < 14 ? '06:00 — 14:00' : hour < 22 ? '14:00 — 22:00' : '22:00 — 06:00'
  const shiftStatus = hour < 6 || hour >= 22 ? 'Not Started' : 'In Progress'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>My Shift</DialogTitle>
          <DialogDescription>Current shift information.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-4">
            <div className={cn(
              'flex size-10 items-center justify-center rounded-full',
              shiftStatus === 'In Progress' ? 'bg-emerald-100 dark:bg-emerald-900' : 'bg-gray-100 dark:bg-gray-800'
            )}>
              <Clock className={cn(
                'size-5',
                shiftStatus === 'In Progress' ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500'
              )} />
            </div>
            <div>
              <p className="font-semibold">{shiftType}</p>
              <p className="text-xs text-muted-foreground">{shiftTime}</p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Status</span>
              <Badge variant={shiftStatus === 'In Progress' ? 'default' : 'secondary'} className="text-xs">
                {shiftStatus}
              </Badge>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Staff</span>
              <span className="font-medium">{user?.firstName} {user?.lastName}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Department</span>
              <span className="font-medium">{user?.department}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Position</span>
              <span className="font-medium">{user?.position}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Property</span>
              <span className="font-medium">{activeProperty.name}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Date</span>
              <span className="font-medium">{now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Help Dialog ─────────────────────────────────────────────────────
function HelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { navigateTo } = useNavigationStore()

  const helpItems = [
    { title: 'Getting Started Guide', desc: 'Learn the basics of the PMS system', nav: 'getting-started' as const },
    { title: 'Keyboard Shortcuts', desc: '⌘K — Quick Search, ⌘B — Toggle Sidebar', nav: 'shortcuts' as const },
    { title: 'User Manual', desc: 'Complete reference documentation', nav: 'manual' as const },
    { title: 'FAQ', desc: 'Frequently asked questions', nav: 'faq' as const },
    { title: 'Contact IT Support', desc: 'ext. 1000 or it@meridian.com', nav: 'contact' as const },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Help & Support</DialogTitle>
          <DialogDescription>Resources and support contacts.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {helpItems.map((item) => (
            <button
              key={item.title}
              className="flex w-full items-center justify-between rounded-lg border p-3 text-left transition-colors hover:bg-muted/50"
              onClick={() => {
                onOpenChange(false)
                navigateTo('help', item.nav)
              }}
            >
              <div>
                <p className="text-sm font-medium">{item.title}</p>
                <p className="text-xs text-muted-foreground">{item.desc}</p>
              </div>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          ))}
        </div>
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 dark:bg-amber-950/50 dark:border-amber-800">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1">System Version</p>
          <p className="text-xs text-amber-700 dark:text-amber-400">Meridian PMS v2.0.0 — Build 2024.01</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { onOpenChange(false); navigateTo('help') }}>Open Full Help Center</Button>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── User Menu ──────────────────────────────────────────────────────
function UserMenu() {
  const { setTheme, resolvedTheme } = useTheme()
  const { user, logout } = useAuthStore()
  const { canSwitchProperty } = usePropertyStore()
  const showPropSwitch = userCanSwitchProperty(canSwitchProperty, user?.role, user?.email)
  const { navigateTo } = useNavigationStore()
  const [mounted, setMounted] = React.useState(false)
  const [profileOpen, setProfileOpen] = React.useState(false)
  const [shiftOpen, setShiftOpen] = React.useState(false)
  const [helpOpen, setHelpOpen] = React.useState(false)

  React.useEffect(() => setMounted(true), [])

  const initials = user
    ? `${(user.firstName || '').charAt(0)}${(user.lastName || '').charAt(0)}`
    : '??'

  const displayName = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Unknown User' : 'Unknown User'
  const displayRole = user?.position || 'Staff'
  const displayDept = user?.department || 'Management'

  const roleColorMap: Record<string, string> = {
    admin: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300',
    gm: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
    manager: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
    supervisor: 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300',
    staff: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300',
  }

  const roleBadgeColor = roleColorMap[user?.role ?? 'staff'] ?? roleColorMap.staff

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
    } catch {
      // Logout endpoint unreachable — clear local state anyway
    }
    logout()
    toast.success('Signed out successfully')
  }

  const handleSwitchProperty = async () => {
    // Don't log out — the user stays authenticated, they just pick a new property.
    // Dispatch property:switch so the PropertySelectorDialog appears.
    // page.tsx will catch this event, clear the localStorage flag,
    // and set propertySelected = false → PropertySelectorDialog renders.
    window.dispatchEvent(new CustomEvent('property:switch'))
    toast.info('Switching property…', {
      description: 'Select a property to continue.',
      duration: 3000,
    })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* shrink-0 — the profile avatar must NEVER be squeezed out of the
              header on mobile / tablet (user request); the flexible middle
              (breadcrumb / page pill) absorbs the tight widths instead */}
          <Button variant="ghost" size="sm" className="relative h-8 shrink-0 gap-2 rounded-full pl-2 pr-2 sm:pr-3">
            <Avatar className="size-7 shrink-0">
              <AvatarImage src={getAvatarUrl(user?.avatarUrl, user?.gender)} alt="User" />
              <AvatarFallback className="bg-amber-100 text-amber-700 text-xs font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="hidden sm:flex flex-col items-start">
              <span className="text-xs font-medium leading-none">{displayName}</span>
              <span className="text-[10px] text-muted-foreground leading-none mt-0.5">{displayRole}</span>
            </div>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-72" align="end" forceMount>
          {/* User Info Header */}
          <DropdownMenuLabel className="font-normal">
            <div className="flex flex-col space-y-1.5">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium leading-none">{displayName}</p>
                <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 border-0', roleBadgeColor)}>
                  {user?.role?.toUpperCase()}
                </Badge>
              </div>
              <p className="text-xs leading-none text-muted-foreground">
                {user?.email}
              </p>
              <p className="text-xs leading-none text-muted-foreground">
                {displayDept} &middot; {displayRole}
              </p>
            </div>
          </DropdownMenuLabel>

          <DropdownMenuSeparator />

          {/* Property Switcher — visible to admin/gm */}
          {showPropSwitch && (
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={handleSwitchProperty}
            >
              <Building2 className="mr-2 size-4 text-amber-600" />
              Switch Property…
            </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />

          {/* Account Section */}
          <DropdownMenuGroup>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => setProfileOpen(true)}>
              <User className="mr-2 size-4" />
              My Profile
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => navigateTo('settings')}>
              <Settings className="mr-2 size-4" />
              Settings
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => setShiftOpen(true)}>
              <Clock className="mr-2 size-4" />
              My Shift
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer"
              onSelect={() => navigateTo('hr', 'employees')}
            >
              <Building2 className="mr-2 size-4" />
              My Department
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />

          {/* Actions Section */}
          <DropdownMenuGroup>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => mounted && setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            >
              {mounted && resolvedTheme === 'dark' ? (
                <Sun className="mr-2 size-4" />
              ) : (
                <Moon className="mr-2 size-4" />
              )}
              {mounted && resolvedTheme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => setHelpOpen(true)}>
              <HelpCircle className="mr-2 size-4" />
              Help & Support
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />

          {/* Sign Out */}
          <DropdownMenuItem className="cursor-pointer text-red-600 focus:text-red-600" onSelect={handleLogout}>
            <LogOut className="mr-2 size-4" />
            Sign Out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Dialogs */}
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <ShiftDialog open={shiftOpen} onOpenChange={setShiftOpen} />
      <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </>
  )
}

// ─── Page Breadcrumb ──────────────────────────────────────────────
function PageBreadcrumb({ activeModule, activeSubModule }: { activeModule: string; activeSubModule: string | null }) {
  const navigateTo = useNavigationStore((s) => s.navigateTo)
  const navItem = NAV_ITEMS.find(n => n.id === activeModule)

  if (!navItem) return null

  const hasChildren = navItem.children && navItem.children.length > 0
  const subLabel = activeSubModule ? getSubModuleLabel(activeModule, activeSubModule) : null

  // Clicking the module name navigates to its default sub-module (or just the module for no-children items)
  const handleModuleClick = () => {
    if (hasChildren) {
      const defaultSub = getDefaultSubModule(activeModule)
      if (defaultSub && activeSubModule !== defaultSub) {
        navigateTo(activeModule, defaultSub)
      }
    }
  }

  // For items with children, clicking the sub-module name could navigate to the parent
  // But since the sub-module IS the current page, we leave it as display-only text

  return (
    <nav aria-label="Page breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0 max-w-[45vw] sm:max-w-none">
      {navItem.icon && <navItem.icon className={cn('size-4 shrink-0', navItem.color)} />}
      {hasChildren && subLabel ? (
        <>
          {/* On phones the parent-module segment is hidden — icon +
              sub-page label alone identify the page, and the two-segment
              breadcrumb truncated to “Front D… › Night Au…” at 390px. */}
          <button
            type="button"
            onClick={handleModuleClick}
            className={cn(
              'hidden font-semibold truncate underline-offset-2 transition-colors hover:underline sm:inline',
              navItem.color,
              activeSubModule !== getDefaultSubModule(activeModule) ? 'cursor-pointer' : 'cursor-default'
            )}
            tabIndex={activeSubModule !== getDefaultSubModule(activeModule) ? 0 : -1}
            disabled={activeSubModule === getDefaultSubModule(activeModule)}
          >
            {navItem.label}
          </button>
          <ChevronRight className="hidden size-3.5 shrink-0 text-muted-foreground sm:block" />
          <span className="text-foreground font-medium truncate">
            {subLabel}
          </span>
        </>
      ) : (
        <span className={cn('font-semibold truncate', navItem.color)}>
          {navItem.label}
        </span>
      )}
    </nav>
  )
}

// ─── Inventory Purchase Form Header ─────────────────────────────────

/**
 * The "Add New Purchase" page's own header, relocated into the global
 * app header (user request): amber logo box + "Inventory" title on the
 * LEFT, with the pill-shaped "← Back to purchase sheet" button before
 * it. The form page body itself no longer carries a header row.
 */
function InventoryPurchaseFormHeader({
  editing,
  billNumber,
  onBack,
}: {
  editing: boolean
  billNumber: string | null
  onBack: () => void
}) {
  const activeProperty = usePropertyStore((s) => s.activeProperty)
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        className="h-8 shrink-0 rounded-full gap-1.5 px-3.5 text-xs"
        onClick={onBack}
        title="Back to the purchase sheet list"
      >
        <ArrowLeft className="size-3.5" />
        <span className="hidden sm:inline">Back to purchase sheet</span>
        <span className="sm:hidden">Back</span>
      </Button>
      <div
        className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-sm"
        aria-hidden
      >
        <Building2 className="size-4" />
      </div>
      <div className="min-w-0">
        <h1 className="truncate text-sm font-semibold leading-tight tracking-tight text-gray-700 dark:text-gray-200">Inventory</h1>
        <p className="flex items-center gap-1.5 truncate text-[11px] leading-tight text-muted-foreground">
          {editing ? 'Edit Purchase' : 'Add New Purchase'}
          {billNumber && <span className="font-mono">{billNumber}</span>}
          <span className="hidden lg:inline">· {activeProperty?.name}</span>
        </p>
      </div>
    </div>
  )
}

// ─── POS Page Navigator ─────────────────────────────────────────

/**
 * The POS module's page tabs, relocated into the app header: a compact
 * ‹ [icon] current page › navigator. The arrows step through the pages
 * sequentially (wrapping around); the pill itself opens the full page
 * list for direct jumps.
 */
function PosPageNav({ activeSubModule }: { activeSubModule: string | null }) {
  const navigateTo = useNavigationStore((s) => s.navigateTo)
  const idx = Math.max(0, POS_PAGES.findIndex((p) => p.id === activeSubModule))
  const current = POS_PAGES[idx]
  const CurrentIcon = current.icon

  const step = (delta: 1 | -1) => {
    const next = POS_PAGES[(idx + delta + POS_PAGES.length) % POS_PAGES.length]
    navigateTo('pos', next.id)
  }

  return (
    <nav aria-label="POS pages" className="flex min-w-0 items-center gap-1">
      <Button
        variant="outline"
        size="icon"
        className="hidden size-8 shrink-0 rounded-lg sm:inline-flex"
        onClick={() => step(-1)}
        aria-label={`Previous page — ${POS_PAGES[(idx - 1 + POS_PAGES.length) % POS_PAGES.length].label}`}
      >
        <ChevronLeft className="size-4" />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`POS page — ${current.label}. Open the page list`}
            className="flex h-8 min-w-0 items-center gap-2 rounded-lg bg-muted px-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted/70"
          >
            <CurrentIcon className="size-4 shrink-0 text-orange-600" aria-hidden />
            <span className="truncate">{current.label}</span>
            <span className="hidden shrink-0 rounded-full bg-background px-1.5 py-px text-[10px] font-bold leading-4 text-muted-foreground sm:inline">
              {idx + 1}/{POS_PAGES.length}
            </span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {POS_PAGES.map((p) => {
            const Icon = p.icon
            const active = p.id === current.id
            return (
              <DropdownMenuItem
                key={p.id}
                onClick={() => navigateTo('pos', p.id)}
                aria-current={active ? 'page' : undefined}
                className={cn('gap-2', active && 'font-semibold')}
              >
                <Icon className="size-4 shrink-0 text-orange-600" />
                <span className="flex-1">{p.label}</span>
                {active && <span className="size-1.5 shrink-0 rounded-full bg-orange-600" aria-hidden />}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        variant="outline"
        size="icon"
        className="hidden size-8 shrink-0 rounded-lg sm:inline-flex"
        onClick={() => step(1)}
        aria-label={`Next page — ${POS_PAGES[(idx + 1) % POS_PAGES.length].label}`}
      >
        <ChevronRight className="size-4" />
      </Button>
    </nav>
  )
}

// ─── POS Order Type Nav ────────────────────────────────────

/**
 * Dine-In · Take-Away · Room Service pills + New ticket — rendered in the
 * app header DIRECTLY AFTER the ‹ page › navigator (they used to live in a
 * toolbar row below the header). Writes to the POS terminal store; the
 * mounted TerminalView reacts by resetting the ticket for the new type.
 * The pills + New ticket show on the POS Terminal page AND stay visible on
 * the Banquet page (user request: clicking the Banquet tab must NOT hide
 * the already-visible header controls); the BANQUET tab itself shows on
 * EVERY POS page, arranged right BEFORE the "New ticket" button.
 */
function PosOrderTypeNav({ isTerminal, isBanquet }: { isTerminal: boolean; isBanquet: boolean }) {
  const orderType = usePosTerminalStore((s) => s.orderType)
  const requestOrderType = usePosTerminalStore((s) => s.requestOrderType)
  const requestNewTicket = usePosTerminalStore((s) => s.requestNewTicket)
  const navigateTo = useNavigationStore((s) => s.navigateTo)
  const activeSubModule = useNavigationStore((s) => s.activeSubModule)
  const banquetActive = activeSubModule === 'banquet'

  // Pills stay mounted on the terminal AND banquet pages; picking one from
  // the Banquet page hops back to the terminal with the new ticket type so
  // the cashier lands where the ticket actually lives.
  const showPills = isTerminal || isBanquet

  // Order-type pills — Dine-In · Room Service · Take-Away (user-specified
  // order; the take-away pill moved last so room service sits next to dine-in)
  const pills: { id: 'dine_in' | 'room_service' | 'take_away'; label: string; icon: React.ElementType }[] = [
    { id: 'dine_in', label: 'Dine-In', icon: Armchair },
    { id: 'room_service', label: 'Room Service', icon: BedDouble },
    { id: 'take_away', label: 'Take-Away', icon: ShoppingBag },
  ]

  const pickOrderType = (id: 'dine_in' | 'room_service' | 'take_away') => {
    requestOrderType(id)
    if (isBanquet) navigateTo('pos', 'terminal')
  }

  const startNewTicket = () => {
    requestNewTicket()
    if (isBanquet) navigateTo('pos', 'terminal')
  }

  return (
    <div role="group" aria-label="Order type" className="flex shrink-0 items-center gap-1">
      {showPills && pills.map((p) => {
        const Icon = p.icon
        // Only the TERMINAL page shows a pill as active/pressed. On the
        // Banquet page (or any other POS page) no order-type pill may look
        // selected alongside the highlighted Banquet tab — that duplicate
        // "clicked" state was confusing (user request, blue-circle fix).
        const active = isTerminal && orderType === p.id
        // hidden below sm: on a 360px phone the header cannot fit
        // hamburger + page nav + 3 pills + Banquet + New ticket +
        // search + bell + avatar (~475px total) — the bell/avatar
        // were pushed off-screen. Order type stays switchable inside
        // the terminal's own UI; the header keeps Banquet + New
        // ticket (the two essential actions).
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => pickOrderType(p.id)}
            aria-pressed={active}
            title={`New ${p.label} ticket`}
            className={cn(
              'hidden sm:inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold transition-all lg:px-3',
              active
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className={cn('size-4 shrink-0', active && 'text-orange-300')} />
            {/* label only on roomy screens — mobile AND tablet keep the
                pills icon-only so the header never crowds out the profile
                avatar (user request: profile icon must stay visible) */}
            <span className="hidden lg:inline">{p.label}</span>
            <span className="sr-only">{p.label}</span>
          </button>
        )
      })}

      {/* Banquet — the Events & Banquet page, arranged before "New ticket"
          (user request); visible on every POS page. Clicking opens the
          module's own solo page with its tabs at the top. */}
      <button
        type="button"
        onClick={() => navigateTo('pos', 'banquet')}
        aria-pressed={banquetActive}
        aria-current={banquetActive ? 'page' : undefined}
        title="Events & Banquet — events, BEO orders, calendar"
        className={cn(
          'inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold transition-all lg:px-3',
          banquetActive
            ? 'bg-orange-600 text-white shadow-sm'
            : 'bg-orange-100 text-orange-700 hover:bg-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:hover:bg-orange-900/60',
        )}
      >
        <PartyPopper className="size-4 shrink-0" />
        <span className="hidden lg:inline">Banquet</span>
        <span className="sr-only lg:hidden">Banquet — Events &amp; Banquet page</span>
      </button>

      {(isTerminal || isBanquet) && (
        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 gap-1 rounded-lg px-2.5"
          onClick={startNewTicket}
          title="Start a new empty ticket"
        >
          <Plus className="size-3.5" />
          <span className="hidden lg:inline">New ticket</span>
          <span className="sr-only lg:hidden">New ticket</span>
        </Button>
      )}
    </div>
  )
}

// ─── AppHeader ────────────────────────────────────────────────────────
export function AppHeader() {
  const { setSearchOpen, activeModule, activeSubModule } = useNavigationStore()
  const { preferences } = usePreferencesStore()
  const { user } = useAuthStore()
  // "Add New Purchase" form open? — the global header swaps its
  // breadcrumb for the form's own header (logo box + "Inventory" title +
  // "← Back to purchase sheet" pill — user request: relocated here)
  const purchaseFormOpen = useInventoryUiStore((s) => s.purchaseFormOpen)
  const purchaseFormHeader = useInventoryUiStore((s) => s.purchaseFormHeader)
  const goBackToPurchaseList = useInventoryUiStore((s) => s.goBackToPurchaseList)
  // only the 'sidebar' (latest) purchase-form layout relocates its header
  // here — the 'classic' (previous) layout keeps the breadcrumb + its own
  // small in-form header
  const isInventoryPurchaseForm =
    activeModule === 'inventory' && purchaseFormOpen && purchaseFormHeader?.layout === 'sidebar'
  // dual calendar chip — user preference AND the admin Display toggle both
  // have to allow it (Admin Panel → Display → Bilingual AD | BS dates)
  const bsDatesEnabled = useSettingsStore((s) => s.settings.displayBsDates) !== false
  const showDualCalendar = preferences.nepaliStandards?.dualCalendar !== false && bsDatesEnabled
  // Hide search button on calendar page to maximize space
  const isCalendarPage = activeModule === 'front-desk' && activeSubModule === 'calendar'
  // Order-type pills on the POS terminal + Banquet pages (after the
  // navigator); the Banquet tab stays in the header on EVERY POS page
  const isPosTerminal = activeModule === 'pos' && (activeSubModule ?? 'terminal') === 'terminal'
  const isPosBanquet = activeModule === 'pos' && activeSubModule === 'banquet'
  const isPos = activeModule === 'pos'

  return (
    <>
      {/* sticky top-0: keeps the header reachable while the document
          scrolls on mobile/tablet (<lg the shell frame unlocks and the
          page itself scrolls). On ≥lg the frame never scrolls, so the
          sticky positioning is inert there. */}
      <header className="sticky top-0 z-30 flex shrink-0 items-center gap-1.5 sm:gap-2 border-b bg-background px-2.5 sm:px-4 md:px-6 h-[calc(3.5rem+max(0px,env(safe-area-inset-top)))] pt-[max(0px,env(safe-area-inset-top))]">
        {/* Mobile sidebar toggle — hamburger menu */}
        <SidebarTrigger className="-ml-1 md:hidden" />
        {/* Page name — the Inventory purchase form swaps the breadcrumb for
            its relocated header (logo + title + back pill); the POS module
            swaps it for its arrow page navigator (‹ POS Terminal ›) */}
        {isInventoryPurchaseForm ? (
          <InventoryPurchaseFormHeader
            editing={purchaseFormHeader!.editing}
            billNumber={purchaseFormHeader!.billNumber}
            onBack={goBackToPurchaseList}
          />
        ) : activeModule === 'pos' ? (
          <PosPageNav activeSubModule={activeSubModule} />
        ) : (
          <PageBreadcrumb activeModule={activeModule} activeSubModule={activeSubModule} />
        )}

        {/* Order type — Dine-In / Take-Away / Room Service + Banquet tab +
            New ticket, directly after the page navigator. The pills + New
            ticket stay visible on the POS Terminal AND Banquet pages (user
            request: the Banquet tab must not hide them); the Banquet tab
            itself shows on every POS page */}
        {isPos && <PosOrderTypeNav isTerminal={isPosTerminal} isBanquet={isPosBanquet} />}

        {/* Dual Calendar Date (hidden on small screens) */}
        {showDualCalendar && (
          <>
            <Separator orientation="vertical" className="hidden lg:block h-4" />
            <div className="hidden lg:block">
              <DualCalendarDisplay
                date={new Date()}
                variant="compact"
                showAD
                showBS
                showHoliday
              />
            </div>
          </>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* Search button — full bar only when there's room (lg+; on tablet
            the persistent sidebar squeezes the header, so a compact icon
            takes over and the profile avatar stays on screen) */}
        {!isCalendarPage && (
          <Button
            variant="outline"
            size="sm"
            className="hidden lg:inline-flex h-8 shrink-0 gap-2 text-muted-foreground max-w-32 xl:max-w-52 2xl:max-w-64 justify-start font-normal"
            onClick={() => setSearchOpen(true)}
          >
            <Search className="size-3.5" />
            <span className="truncate">Search...</span>
            <kbd className="pointer-events-none ml-auto hidden xl:inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
              <span className="text-xs">&#8984;</span>K
            </kbd>
          </Button>
        )}
        {/* Compact search (phones + tablets — sidebar squeezes the header) */}
        {!isCalendarPage && (
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 lg:hidden"
            onClick={() => setSearchOpen(true)}
          >
            <Search className="size-4" />
            <span className="sr-only">Search</span>
          </Button>
        )}

        {/* Realtime Notifications */}
        <span className="shrink-0">
          <NotificationBell />
        </span>

        {/* User menu */}
        <UserMenu key={user?.firstName + '|' + user?.lastName + '|' + (user?.avatarUrl || '').slice(0, 30)} />
      </header>

      {/* Quick search dialog */}
      <QuickSearchDialog />
    </>
  )
}
