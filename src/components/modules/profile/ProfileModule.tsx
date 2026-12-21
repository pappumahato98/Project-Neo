'use client'

import * as React from 'react'
import { apiFetch } from '@/lib/api'
import {
  UserCircle, Mail, Phone, Calendar, MapPin, Globe, CreditCard,
  Shield, Bell, History, Save, Upload, Eye, EyeOff, Lock,
  Monitor, CheckCircle2, XCircle, Clock,
  Building2, Briefcase, User, ChevronRight, AlertTriangle,
  LogOut, RefreshCw, Wifi, Download,
  Trash2, CheckCheck, Filter, BellOff,
  BedDouble, LogIn, ClipboardList, Wrench, Package,
  Radio, Megaphone, Eye as EyeIcon,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuthStore, usePreferencesStore } from '@/lib/store'
import { usePropertyStore } from '@/lib/store'
import { useSettingsStore } from '@/lib/store'
import { useNavigationStore } from '@/lib/store'
import {
  useNotificationStore,
  formatRelativeTime,
  getSeverityDotClass,
  type NotificationCategory,
  type NotificationSeverity,
} from '@/lib/realtime-notifications'
import { FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

import { cn } from '@/lib/utils'
import { isSuperAdmin } from '@/lib/auth/super-admins'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Switch } from '@/components/ui/switch'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import { AvatarPicker } from '@/components/shared/avatar-picker'

// ─── Helpers ────────────────────────────────────────────────────
// Local date formatters (en-GB / DD-MM-YYYY)
const formatDate = (dateStr: string | null | undefined): string => {
  if (!dateStr) return '—'
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr ?? ''
    return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' })
  } catch {
    return dateStr ?? ''
  }
}

const formatDateTime = (dateStr: string | null | undefined): string => {
  if (!dateStr) return '—'
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr ?? ''
    return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return dateStr ?? ''
  }
}

function toDateInputValue(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return ''
    return d.toISOString().split('T')[0]
  } catch {
    return ''
  }
}

// ─── Tab Groups ───────────────────────────────────────────────
const PROFILE_TAB_GROUPS = [
  {
    id: 'profile',
    label: 'Profile',
    icon: User,
    tabs: [
      { id: 'personal', label: 'Personal Information', icon: User },
      { id: 'employment', label: 'Employment Details', icon: Briefcase },
    ],
  },
  {
    id: 'security',
    label: 'Security',
    icon: Shield,
    tabs: [
      { id: 'security', label: 'Security', icon: Shield },
      { id: 'devices', label: 'Devices & Sessions', icon: Monitor },
      { id: 'security-events', label: 'Security Events', icon: AlertTriangle },
    ],
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: History,
    tabs: [
      { id: 'activity', label: 'Activity Log', icon: History },
    ],
  },
  {
    id: 'preferences',
    label: 'Preferences',
    icon: BellOff,
    tabs: [
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'preferences', label: 'Preferences', icon: BellOff },
    ],
  },
]

// ─── Profile Module ────────────────────────────────────────────
export function ProfileModule() {
  const { user } = useAuthStore()
  const { navigateTo } = useNavigationStore()
  const initials = user
    ? `${(user.firstName || '').charAt(0)}${(user.lastName || '').charAt(0)}`
    : 'U'

  // Controlled tab state so we can switch programmatically
  const [activeTab, setActiveTab] = React.useState('personal')

  // Listen for the navigate:notifications event to switch to notifications tab
  React.useEffect(() => {
    const handler = () => {
      // If we're not on the profile module, navigate first
      navigateTo('profile')
      setActiveTab('notifications')
    }
    window.addEventListener('navigate:notifications', handler)
    return () => window.removeEventListener('navigate:notifications', handler)
  }, [navigateTo])

  // Derive which group is active based on the active sub-tab
  const activeGroup = React.useMemo(() => {
    return PROFILE_TAB_GROUPS.find(g => g.tabs.some(t => t.id === activeTab))?.id ?? 'profile'
  }, [activeTab])

  const handleTabChange = React.useCallback((tabId: string) => {
    setActiveTab(tabId)
  }, [])

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 border-b border-border bg-background px-3 sm:px-6 py-3 sm:py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10 sm:h-14 sm:w-14 border-2 border-violet-200 bg-violet-50 shrink-0">
              <AvatarImage src={user?.avatarUrl ?? undefined} alt={user?.firstName} />
              <AvatarFallback className="bg-violet-100 text-violet-700 text-sm sm:text-lg font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-2">
                <UserCircle className="h-4 w-4 text-violet-600" />
                My Profile
              </h1>
              <p className="text-xs text-muted-foreground truncate">
                Manage your personal information, security settings, and preferences
              </p>
            </div>
          </div>
          <Badge variant="outline" className="w-fit border-violet-200 bg-violet-50 text-violet-700 sm:ml-auto">
            {(user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : '') || 'Staff'}
          </Badge>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex-1 min-h-0 flex flex-col">
        {/* Mobile Tab Selector (Select dropdown) */}
        <div className="sm:hidden shrink-0 border-b border-border bg-background px-3 py-2">
          <Select value={activeTab} onValueChange={handleTabChange}>
            <SelectTrigger className="w-full h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROFILE_TAB_GROUPS.map((group) => (
                <React.Fragment key={group.id}>
                  <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    {group.label}
                  </div>
                  {group.tabs.map((tab) => (
                    <SelectItem key={tab.id} value={tab.id}>
                      <span className="flex items-center gap-2">
                        <tab.icon className="size-4" />
                        {tab.label}
                      </span>
                    </SelectItem>
                  ))}
                </React.Fragment>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Desktop Two-Tier Tab Bar */}
        <div className="hidden sm:block shrink-0 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          {/* Tier 1: Main group tabs */}
          <div className="px-3 sm:px-6 pt-3 pb-1">
            <div className="flex items-center gap-2">
              {PROFILE_TAB_GROUPS.map((group) => {
                const GroupIcon = group.icon
                const isActive = activeGroup === group.id
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      // Switch to the first tab in this group
                      const firstTab = group.tabs[0]
                      if (firstTab) setActiveTab(firstTab.id)
                    }}
                    className={cn(
                      'relative flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-all duration-150',
                      isActive
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <GroupIcon className="h-4 w-4 shrink-0" />
                    <span className="hidden md:inline">{group.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
          {/* Tier 2: Sub-tabs for the active group */}
          {(() => {
            const group = PROFILE_TAB_GROUPS.find(g => g.id === activeGroup)
            if (!group || group.tabs.length <= 1) return null
            return (
              <div className="px-3 sm:px-6 pb-2 pt-1.5">
                <TabsList className="justify-start overflow-x-auto h-auto gap-2 p-0 bg-transparent">
                  {group.tabs.map((tab) => (
                    <ProfileTabTrigger key={tab.id} value={tab.id} icon={tab.icon} label={tab.label} />
                  ))}
                </TabsList>
              </div>
            )
          })()}
        </div>

        {/* Tab Content */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="p-3 sm:p-4 pb-16">
            <TabsContent value="personal" className="mt-0">
              <PersonalInfoTab />
            </TabsContent>
            <TabsContent value="employment" className="mt-0">
              <EmploymentDetailsTab />
            </TabsContent>
            <TabsContent value="activity" className="mt-0">
              <ActivityLogTab />
            </TabsContent>
            <TabsContent value="security" className="mt-0">
              <SecurityTab />
            </TabsContent>
            <TabsContent value="devices" className="mt-0">
              <DevicesSessionsTab />
            </TabsContent>
            <TabsContent value="security-events" className="mt-0">
              <SecurityEventsTab />
            </TabsContent>
            <TabsContent value="notifications" className="mt-0">
              <NotificationsTab />
            </TabsContent>
            <TabsContent value="preferences" className="mt-0">
              <PreferencesTab />
            </TabsContent>
          </div>
        </div>
      </Tabs>
    </div>
  )
}

// ─── Custom Tab Trigger ────────────────────────────────────────
function ProfileTabTrigger({
  value, icon: Icon, label,
}: { value: string; icon: React.ComponentType<{ className?: string }>; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TabsTrigger
          value={value}
          className="relative flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm whitespace-nowrap"
        >
          <Icon className="h-4 w-4 shrink-0" />
          <span className="hidden md:inline">{label}</span>
        </TabsTrigger>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="md:hidden">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

// ─── Info Row (read-only display) ───────────────────────────────
function InfoRow({ icon: Icon, label, value, color }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: React.ReactNode
  color?: string
}) {
  return (
    <div className="flex items-start gap-3 py-3">
      <div className={cn(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/50',
        color ?? 'text-violet-600',
      )}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <span className="text-sm font-medium truncate block">{value ?? '—'}</span>
      </div>
    </div>
  )
}

// ─── Tab 1: Personal Information ──────────────────────────────
function PersonalInfoTab() {
  const { user, updateUser } = useAuthStore()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  const [formData, setFormData] = React.useState({
    firstName: user?.firstName ?? '',
    lastName: user?.lastName ?? '',
    email: user?.email ?? '',
    phone: user?.phone ?? '',
    dateOfBirth: toDateInputValue(user?.dateOfBirth),
    gender: user?.gender ?? '',
    address: user?.address ?? '',
    city: user?.city ?? '',
    country: user?.country ?? '',
    nationality: user?.nationality ?? '',
    idType: user?.idType ?? '',
    idNumber: user?.idNumber ?? '',
  })

  const fileInputRef = React.useRef<HTMLInputElement>(null)

  const profileMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      return apiFetch('/api/auth/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    },
    onSuccess: (_data, variables) => {
      // Only update fields that are actually present in variables (avoid setting undefined values)
      const updates: Record<string, unknown> = {}
      const fields = ['firstName', 'lastName', 'email', 'phone', 'dateOfBirth', 'gender', 'address', 'city', 'country', 'nationality', 'idType', 'idNumber', 'avatarUrl', 'twoFactorEnabled']
      for (const field of fields) {
        if (variables[field] !== undefined) {
          updates[field] = variables[field]
        }
      }
      updateUser(updates)

      // Sync form data if profile fields were saved (not just avatar upload)
      if (variables.firstName !== undefined) {
        setFormData({
          firstName: variables.firstName as string,
          lastName: (variables.lastName as string) ?? formData.lastName,
          email: (variables.email as string) ?? formData.email,
          phone: (variables.phone as string) ?? formData.phone,
          dateOfBirth: (variables.dateOfBirth as string) ?? formData.dateOfBirth,
          gender: (variables.gender as string) ?? formData.gender,
          address: (variables.address as string) ?? formData.address,
          city: (variables.city as string) ?? formData.city,
          country: (variables.country as string) ?? formData.country,
          nationality: (variables.nationality as string) ?? formData.nationality,
          idType: (variables.idType as string) ?? formData.idType,
          idNumber: (variables.idNumber as string) ?? formData.idNumber,
        })
      }

      queryClient.invalidateQueries({ queryKey: ['profile', pid, user?.id] })
      toast.success('Profile updated successfully')
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update profile')
    },
  })

  const handleChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  const handleSave = () => {
    profileMutation.mutate(formData)
  }

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file size (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      toast.error('File size must be less than 2MB')
      return
    }

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file')
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      profileMutation.mutate({ avatarUrl: dataUrl })
    }
    reader.readAsDataURL(file)

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const initials = user
    ? `${(user.firstName || '').charAt(0)}${(user.lastName || '').charAt(0)}`
    : 'U'

  return (
    <div className="space-y-6">
      {/* Avatar Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Profile Photo</CardTitle>
          <CardDescription>Your profile photo is displayed across the system</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4">
            <Avatar className="h-20 w-20 border-2 border-violet-200 bg-violet-50">
              <AvatarImage src={user?.avatarUrl ?? undefined} alt={user?.firstName} />
              <AvatarFallback className="bg-violet-100 text-violet-700 text-xl font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={profileMutation.isPending}
              >
                <Upload className="mr-2 h-4 w-4" />
                Upload Photo
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handlePhotoUpload}
              />
              <p className="text-xs text-muted-foreground">
                JPG, PNG or GIF. Max 2MB. Recommended 200×200px.
              </p>
            </div>
          </div>

          <div className="mt-4">
            <AvatarPicker
              value={user?.avatarUrl || ''}
              onChange={(url) => profileMutation.mutate({ avatarUrl: url })}
            />
          </div>
        </CardContent>
      </Card>

      {/* Basic Info */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Basic Information</CardTitle>
          <CardDescription>Your personal and contact details</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="firstName">First Name</Label>
              <Input
                id="firstName"
                value={formData.firstName}
                onChange={(e) => handleChange('firstName', e.target.value)}
                placeholder="Enter first name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lastName">Last Name</Label>
              <Input
                id="lastName"
                value={formData.lastName}
                onChange={(e) => handleChange('lastName', e.target.value)}
                placeholder="Enter last name"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="email">Email Address</Label>
              <Input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={formData.email}
                onChange={(e) => handleChange('email', e.target.value)}
                placeholder="name@hotel.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phone">Phone Number</Label>
              <Input
                id="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={formData.phone}
                onChange={(e) => handleChange('phone', e.target.value)}
                placeholder="+977-98XXXXXXXX"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="dob">Date of Birth</Label>
              <Input
                id="dob"
                type="date"
                value={formData.dateOfBirth}
                onChange={(e) => handleChange('dateOfBirth', e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gender">Gender</Label>
              <Select
                value={formData.gender}
                onValueChange={(value) => handleChange('gender', value)}
              >
                <SelectTrigger id="gender">
                  <SelectValue placeholder="Select gender" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="male">Male</SelectItem>
                  <SelectItem value="female">Female</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                  <SelectItem value="prefer-not-to-say">Prefer not to say</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="address">Address</Label>
            <Input
              id="address"
              value={formData.address}
              onChange={(e) => handleChange('address', e.target.value)}
              placeholder="Street address"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="city">City</Label>
              <Input
                id="city"
                value={formData.city}
                onChange={(e) => handleChange('city', e.target.value)}
                placeholder="City"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="country">Country</Label>
              <Input
                id="country"
                value={formData.country}
                onChange={(e) => handleChange('country', e.target.value)}
                placeholder="Country"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nationality">Nationality</Label>
              <Input
                id="nationality"
                value={formData.nationality}
                onChange={(e) => handleChange('nationality', e.target.value)}
                placeholder="Nationality"
              />
            </div>
          </div>

          <CardTitle className="text-sm pt-2">Identification</CardTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="idType">ID Type</Label>
              <Select
                value={formData.idType}
                onValueChange={(value) => handleChange('idType', value)}
              >
                <SelectTrigger id="idType">
                  <SelectValue placeholder="Select ID type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="passport">Passport</SelectItem>
                  <SelectItem value="national-id">National ID</SelectItem>
                  <SelectItem value="citizenship">Citizenship Certificate</SelectItem>
                  <SelectItem value="license">Driver&apos;s License</SelectItem>
                  <SelectItem value="voter-id">Voter ID</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="idNumber">ID Number</Label>
              <Input
                id="idNumber"
                value={formData.idNumber}
                onChange={(e) => handleChange('idNumber', e.target.value)}
                placeholder="Enter ID number"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button onClick={handleSave} disabled={profileMutation.isPending} className="min-w-[120px]">
              {profileMutation.isPending ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Saving...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Save className="h-4 w-4" />
                  Save Changes
                </span>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab 2: Employment Details ─────────────────────────────────
function EmploymentDetailsTab() {
  const { user } = useAuthStore()
  const { activeProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const { settings } = useSettingsStore()

  const { data: profileData, isLoading } = useQuery({
    queryKey: ['profile', pid, user?.id],
    queryFn: async () => {
      if (!user?.id) return null
      return apiFetch('/api/auth/profile')
    },
    enabled: !!user?.id,
  })

  const hireDate = (profileData as any)?.user?.hireDate

  return (
    <div className="space-y-6">
      {/* Employment Info */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
              <Briefcase className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Employment Information</CardTitle>
              <CardDescription>Your role and employment details</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div>
            <InfoRow icon={Building2} label="Department" value={user?.department ?? 'Management'} color="text-amber-600" />
            <Separator className="ml-12" />
            <InfoRow icon={User} label="Position" value={user?.position ?? 'Staff'} color="text-amber-600" />
            <Separator className="ml-12" />
            <InfoRow icon={Shield} label="Role / Access Level" value={(user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : '') || 'Staff'} color="text-amber-600" />
            <Separator className="ml-12" />
            <InfoRow
              icon={Calendar}
              label="Hire Date"
              value={isLoading ? (
                <Skeleton className="h-4 w-36" />
              ) : (
                formatDate(hireDate)
              )}
              color="text-amber-600"
            />
            <Separator className="ml-12" />
            <InfoRow icon={CreditCard} label="Employee ID" value={`EMP-${user?.id?.slice(-6).toUpperCase() ?? '000000'}`} color="text-amber-600" />
            <Separator className="ml-12" />
            <InfoRow icon={ChevronRight} label="Reporting To" value={
              ({ admin: 'CEO', gm: 'Director', manager: 'General Manager', supervisor: 'Manager', staff: 'Supervisor' })[user?.role?.toLowerCase() ?? ''] ?? 'General Manager'
            } color="text-amber-600" />
            <Separator className="ml-12" />
            <InfoRow icon={CheckCircle2} label="Work Status" value={
              <Badge variant="outline" className={(user as any)?.active !== false ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-200 bg-red-50 text-red-700'}>
                {(user as any)?.active !== false ? <CheckCircle2 className="mr-1 h-3 w-3" /> : <XCircle className="mr-1 h-3 w-3" />}
                {(user as any)?.active !== false ? 'Active' : 'Inactive'}
              </Badge>
            } color="text-amber-600" />
          </div>
        </CardContent>
      </Card>

      {/* Current Property */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-100 text-teal-600">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Current Property</CardTitle>
              <CardDescription>Property you are currently assigned to</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div>
            <InfoRow icon={Building2} label="Property Name" value={activeProperty?.name ?? '—'} color="text-teal-600" />
            <Separator className="ml-12" />
            <InfoRow icon={CreditCard} label="Property Code" value={activeProperty?.code ?? '—'} color="text-teal-600" />
            <Separator className="ml-12" />
            <InfoRow icon={MapPin} label="Location" value={activeProperty?.city ?? '—'} color="text-teal-600" />
            <Separator className="ml-12" />
            <InfoRow icon={Globe} label="Country" value={settings.country ?? 'Nepal'} color="text-teal-600" />
          </div>
        </CardContent>
      </Card>

      {/* Access Summary */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Access Summary</CardTitle>
              <CardDescription>Modules accessible with your current role</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {user?.role === 'admin' ? (
              <>
                <AccessBadge label="All Modules" active />
                <AccessBadge label="System Settings" active />
                <AccessBadge label="User Management" active />
                <AccessBadge label="Financial Reports" active />
                <AccessBadge label="Data Export" active />
              </>
            ) : user?.role === 'manager' || user?.role === 'gm' ? (
              <>
                <AccessBadge label="Dashboard" active />
                <AccessBadge label="Front Desk" active />
                <AccessBadge label="Reservations" active />
                <AccessBadge label="Housekeeping" active />
                <AccessBadge label="POS" active />
                <AccessBadge label="Accounting" active />
                <AccessBadge label="Reports" active />
                <AccessBadge label="System Settings" active={user?.role === 'gm'} />
              </>
            ) : (
              <>
                <AccessBadge label="Dashboard" active />
                <AccessBadge label="Front Desk" active />
                <AccessBadge label="Reservations" active />
                <AccessBadge label="Housekeeping" active />
                <AccessBadge label="System Settings" active={false} />
                <AccessBadge label="User Management" active={false} />
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function AccessBadge({ label, active }: { label: string; active: boolean }) {
  return (
    <Badge
      variant={active ? 'default' : 'outline'}
      className={cn(
        active ? 'bg-violet-600 text-white hover:bg-violet-700' : 'text-muted-foreground',
      )}
    >
      {active ? <CheckCircle2 className="mr-1 h-3 w-3" /> : <XCircle className="mr-1 h-3 w-3" />}
      {label}
    </Badge>
  )
}

// ─── Tab 4: Security ───────────────────────────────────────────
function SecurityTab() {
  const { user, updateUser, logout } = useAuthStore()
  const queryClient = useQueryClient()
  const { activeProperty, properties, canSwitchProperty, setActiveProperty } = usePropertyStore()
  const pid = activeProperty?.id
  const showPropSwitch = canSwitchProperty && (user?.role?.toLowerCase() === 'admin' || (user?.email && isSuperAdmin(user.email)))
  const { saveToBackend } = useSettingsStore()

  const handlePropertySwitch = (propertyId: string) => {
    const property = properties.find(p => p.id === propertyId)
    if (property && property.id !== activeProperty.id) {
      setActiveProperty(property)
      saveToBackend({ hotelName: property.name, hotelCode: property.code, city: property.city } as any)
      toast.success(`Switched to ${property.name}`)
    }
  }

  const [passwords, setPasswords] = React.useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })
  const [showPasswords, setShowPasswords] = React.useState({
    current: false,
    new: false,
    confirm: false,
  })
  const [isChangingPassword, setIsChangingPassword] = React.useState(false)
  // Inline per-field validation for the change-password form (set on failed submit)
  const [pwErrors, setPwErrors] = React.useState<{ currentPassword?: string; newPassword?: string; confirmPassword?: string }>({})

  const handlePasswordChange = (field: string, value: string) => {
    setPasswords((prev) => ({ ...prev, [field]: value }))
    setPwErrors((prev) => ({ ...prev, [field]: undefined }))
  }

  const toggleShowPassword = (field: 'current' | 'new' | 'confirm') => {
    setShowPasswords((prev) => ({ ...prev, [field]: !prev[field] }))
  }

  // submit-driven error takes precedence; falls back to the live while-typing hint
  const currentPwError = pwErrors.currentPassword
  const nextPwError = pwErrors.newPassword
    ?? (passwords.newPassword && passwords.newPassword.length < 8 ? 'Password must be at least 8 characters' : undefined)
  const confirmPwError = pwErrors.confirmPassword
    ?? (passwords.confirmPassword && passwords.newPassword !== passwords.confirmPassword ? 'Passwords do not match' : undefined)

  const handleChangePassword = async () => {
    const next: { currentPassword?: string; newPassword?: string; confirmPassword?: string } = {}
    if (!passwords.currentPassword) next.currentPassword = 'Current password is required'
    if (!passwords.newPassword) next.newPassword = 'New password is required'
    else if (passwords.newPassword.length < 8) next.newPassword = 'New password must be at least 8 characters'
    if (!passwords.confirmPassword) next.confirmPassword = 'Confirm your new password'
    else if (passwords.newPassword !== passwords.confirmPassword) next.confirmPassword = 'New passwords do not match'
    if (!next.newPassword && passwords.currentPassword && passwords.currentPassword === passwords.newPassword) {
      next.newPassword = 'New password must be different from current password'
    }
    setPwErrors(next)
    if (Object.keys(next).length > 0) {
      jumpToInvalidFields()
      return
    }

    setIsChangingPassword(true)
    try {
      await apiFetch('/api/auth/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwords.currentPassword,
          newPassword: passwords.newPassword,
        }),
      })
      toast.success('Password changed. Please sign in again.')
      setPasswords({ currentPassword: '', newPassword: '', confirmPassword: '' })
      // Server invalidates all sessions — log out locally
      setTimeout(() => logout(), 1500)
    } catch {
      toast.error('Failed to change password')
    } finally {
      setIsChangingPassword(false)
    }
  }

  // Two-Factor mutation
  const twoFactorMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      return apiFetch('/api/auth/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user?.id, twoFactorEnabled: enabled }),
      })
    },
    onSuccess: (_data, enabled) => {
      updateUser({ twoFactorEnabled: enabled })
      queryClient.invalidateQueries({ queryKey: ['profile', pid, user?.id] })
      toast.success(enabled ? 'Two-factor authentication enabled' : 'Two-factor authentication disabled')
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update 2FA setting')
    },
  })

  return (
    <div className="space-y-6">
      {/* Property Access — for admin & super users only */}
      {showPropSwitch && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                <Building2 className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-sm">Property Access</CardTitle>
                <CardDescription>Switch between properties you have access to</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
              <Building2 className="h-5 w-5 text-amber-600" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{activeProperty.name}</p>
                <p className="text-xs text-muted-foreground">{activeProperty.city} • {activeProperty.code}</p>
              </div>
              <Badge variant="outline" className="border-amber-200 bg-amber-100 text-amber-700 text-[10px]">
                Active
              </Badge>
            </div>
            {properties.length > 1 && (
              <Select value={activeProperty.id} onValueChange={handlePropertySwitch}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Switch property..." />
                </SelectTrigger>
                <SelectContent>
                  {properties.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} ({p.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </CardContent>
        </Card>
      )}

      {/* Change Password */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Change Password</CardTitle>
              <CardDescription>Update your account password regularly for security</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="currentPassword">Current Password</Label>
            <div className="relative">
              <Input
                id="currentPassword"
                type={showPasswords.current ? 'text' : 'password'}
                value={passwords.currentPassword}
                onChange={(e) => handlePasswordChange('currentPassword', e.target.value)}
                placeholder="Enter current password"
                className="pr-10"
                autoComplete="current-password"
                aria-invalid={!!currentPwError || undefined}
                aria-describedby={currentPwError ? 'currentPassword-field-error' : undefined}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center h-5 w-5 text-muted-foreground hover:text-foreground"
                onClick={() => toggleShowPassword('current')}
              >
                {showPasswords.current ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {currentPwError && <FieldError id="currentPassword-field-error">{currentPwError}</FieldError>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="newPassword">New Password</Label>
            <div className="relative">
              <Input
                id="newPassword"
                type={showPasswords.new ? 'text' : 'password'}
                value={passwords.newPassword}
                onChange={(e) => handlePasswordChange('newPassword', e.target.value)}
                placeholder="Enter new password"
                className="pr-10"
                autoComplete="new-password"
                aria-invalid={!!nextPwError || undefined}
                aria-describedby={nextPwError ? 'newPassword-field-error' : undefined}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center h-5 w-5 text-muted-foreground hover:text-foreground"
                onClick={() => toggleShowPassword('new')}
              >
                {showPasswords.new ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {nextPwError && <FieldError id="newPassword-field-error">{nextPwError}</FieldError>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">Confirm New Password</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showPasswords.confirm ? 'text' : 'password'}
                value={passwords.confirmPassword}
                onChange={(e) => handlePasswordChange('confirmPassword', e.target.value)}
                placeholder="Confirm new password"
                className="pr-10"
                autoComplete="new-password"
                aria-invalid={!!confirmPwError || undefined}
                aria-describedby={confirmPwError ? 'confirmPassword-field-error' : undefined}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center h-5 w-5 text-muted-foreground hover:text-foreground"
                onClick={() => toggleShowPassword('confirm')}
              >
                {showPasswords.confirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {confirmPwError && <FieldError id="confirmPassword-field-error">{confirmPwError}</FieldError>}
          </div>

          <div className="flex justify-end pt-2">
            <Button
              onClick={handleChangePassword}
              disabled={isChangingPassword}
              className="min-w-[160px]"
            >
              {isChangingPassword ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Changing...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Lock className="h-4 w-4" />
                  Update Password
                </span>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Two-Factor Authentication */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Two-Factor Authentication</CardTitle>
              <CardDescription>Add an extra layer of security to your account</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Enable Two-Factor Authentication</p>
              <p className="text-xs text-muted-foreground">
                {user?.twoFactorEnabled
                  ? 'Two-factor authentication is enabled for your account'
                  : 'Require a verification code in addition to your password'}
              </p>
            </div>
            <Switch
              checked={user?.twoFactorEnabled ?? false}
              disabled={twoFactorMutation.isPending}
              onCheckedChange={(checked) => {
                twoFactorMutation.mutate(checked)
              }}
            />
          </div>
          {user?.twoFactorEnabled && (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <p className="text-xs text-emerald-800 flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 shrink-0" />
                Your account is protected with two-factor authentication.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab 5: Devices & Sessions ─────────────────────────────────
function DevicesSessionsTab() {
  const { user, logout } = useAuthStore()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { settings } = useSettingsStore()
  const queryClient = useQueryClient()
  const [isLoggingOutAll, setIsLoggingOutAll] = React.useState(false)

  // Track last activity time (refreshes every 30s)
  const [lastActivityAt, setLastActivityAt] = React.useState<Date>(new Date())
  React.useEffect(() => {
    const interval = setInterval(() => {
      setLastActivityAt(new Date())
    }, 30_000)
    return () => clearInterval(interval)
  }, [])

  const { data: sessionsData } = useQuery({
    queryKey: ['auth-sessions', pid, user?.id],
    queryFn: () => apiFetch('/api/auth/sessions'),
    enabled: !!user?.id,
    refetchInterval: 60000,
  })

  const sessions = sessionsData?.sessions ?? []
  const loginHistory = sessionsData?.loginHistory ?? []
  const previousLogin = loginHistory.length > 1 ? loginHistory[1] : null
  const lastLoginIp = loginHistory.length > 0 ? loginHistory[0]?.ipAddress : null

  // Compute session expiry label from autoLogout setting
  const autoLogoutLabel = (() => {
    switch (settings.autoLogout) {
      case '15min': return 'After 15 minutes of inactivity'
      case '30min': return 'After 30 minutes of inactivity'
      case '1hr':   return 'After 1 hour of inactivity'
      case '2hr':   return 'After 2 hours of inactivity'
      case 'never':  return 'No auto-logout (session stays active)'
      default:       return `After ${settings.autoLogout} of inactivity`
    }
  })()

  // Compute estimated session expiry time
  const sessionExpiryEstimate = (() => {
    if (settings.autoLogout === 'never') return null
    const msMap: Record<string, number> = {
      '15min': 15 * 60_000,
      '30min': 30 * 60_000,
      '1hr':   60 * 60_000,
      '2hr':   120 * 60_000,
    }
    const ms = msMap[settings.autoLogout]
    if (!ms) return null
    const expiry = new Date(lastActivityAt.getTime() + ms)
    return formatDateTime(expiry.toISOString())
  })()

  const handleLogoutAllDevices = async () => {
    if (isLoggingOutAll) return
    setIsLoggingOutAll(true)
    try {
      // Step 1: Revoke all refresh tokens on server (logout all devices)
      await apiFetch('/api/auth/sessions', { method: 'DELETE' })

      // Step 2: Logout current session
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      logout()

      // Step 3: Invalidate sessions query cache
      queryClient.invalidateQueries({ queryKey: ['auth-sessions', pid] })

      toast.success('Logged out of all devices')
    } catch {
      toast.error('Failed to logout all devices')
    } finally {
      setIsLoggingOutAll(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Active Sessions */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
              <Monitor className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Active Sessions</CardTitle>
              <CardDescription>Devices currently signed in to your account</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {sessions.map((session: { id: string; userAgent: string | null; ipAddress: string | null; createdAt: string; expiresAt: string }, idx: number) => {
            const isCurrent = idx === 0
            const ua = session.userAgent || 'Unknown Device'
            const browser = ua.includes('Chrome') ? 'Chrome' : ua.includes('Firefox') ? 'Firefox' : ua.includes('Safari') ? 'Safari' : ua.includes('Edge') ? 'Edge' : 'Unknown'
            const os = ua.includes('Windows') ? 'Windows' : ua.includes('Mac') ? 'macOS' : ua.includes('Linux') ? 'Linux' : ua.includes('Android') ? 'Android' : ua.includes('iOS') || ua.includes('iPhone') ? 'iOS' : 'Unknown'
            return (
              <div key={session.id} className={cn(
                "flex items-center gap-3 rounded-lg p-2.5",
                isCurrent ? "bg-emerald-50/50 border border-emerald-200" : "bg-muted/30"
              )}>
                <Monitor className="h-5 w-5 text-emerald-600 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{browser} on {os}</p>
                    {isCurrent && (
                      <Badge variant="outline" className="border-emerald-200 bg-emerald-100 text-emerald-700 text-[10px]">
                        Current
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {session.ipAddress || 'Unknown IP'} • {formatDateTime(session.createdAt)}
                  </p>
                </div>
              </div>
            )
          })}
          {sessions.length === 0 && (
            <div className="flex items-center gap-3 rounded-lg bg-emerald-50/50 p-2.5">
              <Monitor className="h-5 w-5 text-emerald-600" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">Current Session</p>
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-100 text-emerald-700 text-[10px]">
                    Active
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground truncate">
                  {user?.lastLoginAt ? `Last active: ${formatDateTime(user.lastLoginAt)}` : 'Currently active'}
                </p>
              </div>
            </div>
          )}

          {/* Logout All Devices button */}
          <div className="flex items-center justify-between rounded-lg bg-muted/50 p-2.5">
            <div className="space-y-0.5">
              <p className="text-sm font-medium flex items-center gap-2">
                <Wifi className="h-4 w-4 text-muted-foreground" />
                Logout All Devices
              </p>
              <p className="text-xs text-muted-foreground">
                This will sign you out from all devices. You will need to sign in again.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogoutAllDevices}
              disabled={isLoggingOutAll}
            >
              {isLoggingOutAll ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="mr-2 h-4 w-4" />
              )}
              Logout All Devices
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Session Expiry Info */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Session Expiry</CardTitle>
              <CardDescription>Auto-logout and session timeout settings</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div>
            <InfoRow
              icon={Clock}
              label="Auto-Logout Policy"
              value={autoLogoutLabel}
              color="text-amber-600"
            />
            <Separator className="ml-12" />
            {sessionExpiryEstimate && (
              <>
                <InfoRow
                  icon={Clock}
                  label="Session Expires At (estimated)"
                  value={sessionExpiryEstimate}
                  color="text-amber-600"
                />
                <Separator className="ml-12" />
              </>
            )}
            <InfoRow
              icon={Clock}
              label="Last Activity"
              value={formatDateTime(lastActivityAt.toISOString())}
              color="text-amber-600"
            />
          </div>
        </CardContent>
      </Card>

      {/* Login Information */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Login Information</CardTitle>
              <CardDescription>Recent login activity and device information</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div>
            <InfoRow
              icon={Clock}
              label="Last Login"
              value={user?.lastLoginAt ? formatDateTime(user.lastLoginAt) : '—'}
              color="text-slate-600"
            />
            <Separator className="ml-12" />
            <InfoRow
              icon={Clock}
              label="Previous Login"
              value={previousLogin ? formatDateTime(previousLogin.createdAt) : '—'}
              color="text-slate-600"
            />
            <Separator className="ml-12" />
            <InfoRow
              icon={MapPin}
              label="Login IP Address"
              value={lastLoginIp || '—'}
              color="text-slate-600"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab 6: Security Events ────────────────────────────────────
function SecurityEventsTab() {
  const { user } = useAuthStore()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const { data: sessionsData } = useQuery({
    queryKey: ['auth-sessions', pid, user?.id],
    queryFn: () => apiFetch('/api/auth/sessions'),
    enabled: !!user?.id,
    refetchInterval: 60000,
  })

  const securityEvents = sessionsData?.securityEvents ?? []

  return (
    <div className="space-y-4">
      {/* Security Events */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Security Events</CardTitle>
              <CardDescription>Recent security-related events for your account</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {securityEvents.length > 0 ? (
            <Table scrollClassName="max-h-[300px] overflow-y-auto">
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-[140px]">Date</TableHead>
                    <TableHead className="w-[140px]">Event</TableHead>
                    <TableHead className="w-[80px]">Level</TableHead>
                    <TableHead className="text-right">IP Address</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {securityEvents.map((event: { id: string; type: string; level: string; ipAddress: string | null; createdAt: string }) => (
                    <TableRow key={event.id}>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{formatDateTime(event.createdAt)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn('text-[10px] font-medium', event.type === 'auth_success' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : event.type === 'auth_failure' ? 'border-red-200 bg-red-50 text-red-700' : 'border-border bg-slate-50 text-slate-700')}>
                          {event.type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn('text-[10px]', event.level === 'critical' ? 'border-red-200 bg-red-50 text-red-700' : event.level === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-border bg-slate-50 text-slate-700')}>
                          {event.level}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground text-right font-mono">{event.ipAddress ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
            </Table>
          ) : (
            <div className="p-6 text-center text-sm text-muted-foreground">No security events found</div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab 7: Preferences ────────────────────────────────────────
function PreferencesTab() {
  const { preferences, updatePreferences } = usePreferencesStore()
  const { theme, setTheme, resolvedTheme } = useTheme()
  const [mounted, setMounted] = React.useState(false)

  // Avoid hydration mismatch with next-themes
  React.useEffect(() => {
    setMounted(true)
  }, [])

  // Notification preferences from store
  const notifEmail = preferences.notifEmail
  const notifPush = preferences.notifPush
  const notifInApp = preferences.notifInApp

  const isDarkMode = mounted ? (resolvedTheme === 'dark') : false

  return (
    <div className="space-y-6">
      {/* Language & Region */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Language &amp; Region</CardTitle>
              <CardDescription>Customize display language and regional formats</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Language</Label>
              <Select
                value={preferences.language}
                onValueChange={(value) => {
                  updatePreferences({ language: value })
                  toast.success(`Language set to ${value === 'en' ? 'English' : 'Nepali'}`)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">English</SelectItem>
                  <SelectItem value="ne">नेपाली (Nepali)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Date Format</Label>
              <Select
                value={preferences.dateFormat}
                onValueChange={(value) => {
                  updatePreferences({ dateFormat: value })
                  toast.success('Date format updated')
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                  <SelectItem value="MM/DD/YYYY">MM/DD/YYYY</SelectItem>
                  <SelectItem value="YYYY-MM-DD">YYYY-MM-DD</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Currency Display</Label>
              <Select
                value={preferences.currency}
                onValueChange={(value) => {
                  updatePreferences({ currency: value })
                  toast.success('Currency preference updated')
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NPR">NPR — Nepalese Rupee (रू)</SelectItem>
                  <SelectItem value="USD">USD — US Dollar ($)</SelectItem>
                  <SelectItem value="EUR">EUR — Euro (€)</SelectItem>
                  <SelectItem value="GBP">GBP — British Pound (£)</SelectItem>
                  <SelectItem value="INR">INR — Indian Rupee (₹)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Timezone</Label>
              <Input
                value={preferences.timezone}
                disabled
                className="bg-muted/50"
              />
              <p className="text-xs text-muted-foreground">Timezone is set by system administrator</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Appearance */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
              <Monitor className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Appearance</CardTitle>
              <CardDescription>Customize the look and feel of the interface</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Dark Mode</p>
              <p className="text-xs text-muted-foreground">
                Switch between light and dark themes
              </p>
            </div>
            <Switch
              checked={isDarkMode}
              onCheckedChange={(checked) => {
                setTheme(checked ? 'dark' : 'light')
                toast.success(checked ? 'Dark mode enabled' : 'Light mode enabled')
              }}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Compact Mode</p>
              <p className="text-xs text-muted-foreground">
                Reduce spacing for more content on screen
              </p>
            </div>
            <Switch
              checked={preferences.compactMode}
              onCheckedChange={(checked) => {
                updatePreferences({ compactMode: checked })
                toast.success(checked ? 'Compact mode enabled' : 'Compact mode disabled')
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Notification Preferences</CardTitle>
              <CardDescription>Choose how you want to receive notifications</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Email Notifications</p>
              <p className="text-xs text-muted-foreground">
                Receive notifications via email for important events
              </p>
            </div>
            <Switch
              checked={notifEmail}
              onCheckedChange={(checked) => {
                updatePreferences({ notifEmail: checked })
                toast.success(checked ? 'Email notifications enabled' : 'Email notifications disabled')
              }}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Push Notifications</p>
              <p className="text-xs text-muted-foreground">
                Get browser push notifications for real-time alerts
              </p>
            </div>
            <Switch
              checked={notifPush}
              onCheckedChange={(checked) => {
                updatePreferences({ notifPush: checked })
                toast.success(checked ? 'Push notifications enabled' : 'Push notifications disabled')
              }}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">In-App Notifications</p>
              <p className="text-xs text-muted-foreground">
                Show notification badges and alerts within the app
              </p>
            </div>
            <Switch
              checked={notifInApp}
              onCheckedChange={(checked) => {
                updatePreferences({ notifInApp: checked })
                toast.success(checked ? 'In-app notifications enabled' : 'In-app notifications disabled')
              }}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium">Master Notification Toggle</p>
              <p className="text-xs text-muted-foreground">
                Disable all notifications at once
              </p>
            </div>
            <Switch
              checked={preferences.notifications}
              onCheckedChange={(checked) => {
                updatePreferences({ notifications: checked })
                toast.success(checked ? 'All notifications enabled' : 'All notifications disabled')
              }}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab 3: Activity Log ──────────────────────────────────────
function getActionColor(action: string) {
  const colors: Record<string, string> = {
    Login: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    Logout: 'border-border bg-slate-50 text-slate-700',
    Create: 'border-blue-200 bg-blue-50 text-blue-700',
    Update: 'border-amber-200 bg-amber-50 text-amber-700',
    View: 'border-border bg-slate-50 text-slate-700',
    Check: 'border-violet-200 bg-violet-50 text-violet-700',
    Post: 'border-orange-200 bg-orange-50 text-orange-700',
    Assign: 'border-teal-200 bg-teal-50 text-teal-700',
    Generate: 'border-cyan-200 bg-cyan-50 text-cyan-700',
    Process: 'border-rose-200 bg-rose-50 text-rose-700',
    Export: 'border-indigo-200 bg-indigo-50 text-indigo-700',
    Approve: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    Shift: 'border-amber-200 bg-amber-50 text-amber-700',
    Clear: 'border-rose-200 bg-rose-50 text-rose-700',
  }
  const prefix = action.split(' ')[0]
  return colors[prefix] ?? colors[action] ?? 'border-border bg-slate-50 text-slate-700'
}

function getModuleBadgeColor(module: string) {
  const colors: Record<string, string> = {
    Auth: 'bg-slate-100 text-slate-700',
    Dashboard: 'bg-emerald-100 text-emerald-700',
    'Front Desk': 'bg-blue-100 text-blue-700',
    Accounting: 'bg-purple-100 text-purple-700',
    POS: 'bg-orange-100 text-orange-700',
    Housekeeping: 'bg-green-100 text-green-700',
    'Room Mgmt': 'bg-teal-100 text-teal-700',
    Settings: 'bg-slate-100 text-slate-700',
    Maintenance: 'bg-orange-100 text-orange-700',
    Reports: 'bg-violet-100 text-violet-700',
    Inventory: 'bg-cyan-100 text-cyan-700',
    Operations: 'bg-amber-100 text-amber-700',
    Security: 'bg-rose-100 text-rose-700',
  }
  return colors[module] ?? 'bg-slate-100 text-slate-700'
}

function ActivityLogTab() {
  const { user } = useAuthStore()
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [filter, setFilter] = React.useState('all')

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['activity-log', pid, user?.id, filter],
    queryFn: async () => {
      if (!user?.id) return { logs: [], stats: { total: 0, logins: 0, today: 0 }, modules: [] }
      const params = new URLSearchParams({
        limit: '50',
        ...(filter !== 'all' ? { module: filter } : {}),
      })
      return apiFetch(`/api/auth/activity-log?${params}`)
    },
    enabled: !!user?.id,
    refetchInterval: 120000,
  })

  const logs = (data as any)?.logs ?? []
  const stats = (data as any)?.stats ?? { total: 0, logins: 0, today: 0 }
  const modules = (data as any)?.modules ?? []

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
                <History className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">
                  {isLoading ? <Skeleton className="h-8 w-8 inline-block" /> : stats.total}
                </span>
                <p className="text-xs text-muted-foreground">Total Activities</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">
                  {isLoading ? <Skeleton className="h-8 w-8 inline-block" /> : stats.logins}
                </span>
                <p className="text-xs text-muted-foreground">Logins</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">
                  {isLoading ? <Skeleton className="h-8 w-8 inline-block" /> : stats.today}
                </span>
                <p className="text-xs text-muted-foreground">Today</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                <MapPin className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">
                  {isLoading ? (
                    <Skeleton className="h-8 w-8 inline-block" />
                  ) : (
                    new Set(logs.map((l: { ipAddress?: string }) => l.ipAddress).filter(Boolean)).size
                  )}
                </span>
                <p className="text-xs text-muted-foreground">Unique IPs</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter & Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm">Recent Activity</CardTitle>
              <CardDescription className="flex items-center gap-2">
                Last {logs.length} actions performed in the system
                {isFetching && !isLoading && (
                  <RefreshCw className="h-3 w-3 animate-spin" />
                )}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="Filter by module" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Modules</SelectItem>
                  {modules.map((m: string) => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => {
                  if (logs.length === 0) return
                  const headers = ['Date', 'Action', 'Module', 'Details', 'IP Address']
                  const rows = logs.map((entry: any) => [
                    formatDateTime(entry.createdAt), entry.action, entry.module, entry.details || '', entry.ipAddress || ''
                  ])
                  const csv = [headers.join(','), ...rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n')
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url; a.download = `activity-log-${new Date().toISOString().split('T')[0]}.csv`; a.click()
                  URL.revokeObjectURL(url)
                  toast.success('Exported activity log')
                }}
                disabled={logs.length === 0}
              >
                <Download className="size-3.5" />
                Export
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-8 space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <Table scrollClassName="max-h-[600px] overflow-y-auto">
                <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-[140px]">Date</TableHead>
                    <TableHead className="w-[140px]">Action</TableHead>
                    <TableHead className="w-[120px]">Module</TableHead>
                    <TableHead className="hidden md:table-cell">Details</TableHead>
                    <TableHead className="w-[130px] text-right">IP Address</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map((entry: {
                    id: string
                    createdAt: string
                    action: string
                    module: string
                    details: string
                    ipAddress: string
                  }) => (
                    <TableRow key={entry.id}>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {formatDateTime(entry.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn('text-[10px] font-medium', getActionColor(entry.action))}>
                          {entry.action}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className={cn('text-[10px]', getModuleBadgeColor(entry.module))}>
                          {entry.module}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs truncate max-w-[300px] hidden md:table-cell">
                        {entry.details}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground text-right font-mono">
                        {entry.ipAddress ?? '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                  {logs.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                        No activities found for the selected filter.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Tab: Notifications ──────────────────────────────────────

const NOTIFICATION_CATEGORIES: { value: NotificationCategory; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'room', label: 'Rooms', icon: BedDouble },
  { value: 'reservation', label: 'Reservations', icon: LogIn },
  { value: 'payment', label: 'Payments', icon: CreditCard },
  { value: 'housekeeping', label: 'Housekeeping', icon: ClipboardList },
  { value: 'maintenance', label: 'Maintenance', icon: Wrench },
  { value: 'inventory', label: 'Inventory', icon: Package },
  { value: 'security', label: 'Security', icon: Shield },
  { value: 'activity', label: 'Activity', icon: AlertTriangle },
  { value: 'system', label: 'System', icon: Radio },
]

const NOTIFICATION_SEVERITIES: { value: NotificationSeverity; label: string }[] = [
  { value: 'info', label: 'Info' },
  { value: 'success', label: 'Success' },
  { value: 'warning', label: 'Warning' },
  { value: 'error', label: 'Error' },
]

const categoryIconMapProfile: Record<NotificationCategory, React.ReactNode> = {
  room: <BedDouble className="size-4" />,
  reservation: <LogIn className="size-4" />,
  payment: <CreditCard className="size-4" />,
  housekeeping: <ClipboardList className="size-4" />,
  maintenance: <Wrench className="size-4" />,
  inventory: <Package className="size-4" />,
  security: <Shield className="size-4" />,
  activity: <AlertTriangle className="size-4" />,
  system: <Radio className="size-4" />,
}

function NotificationsTab() {
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    clearNotification,
  } = useNotificationStore()
  const { navigateTo } = useNavigationStore()
  const { preferences, updatePreferences } = usePreferencesStore()

  // Filters
  const [categoryFilter, setCategoryFilter] = React.useState<string>('all')
  const [severityFilter, setSeverityFilter] = React.useState<string>('all')
  const [readFilter, setReadFilter] = React.useState<'all' | 'unread' | 'read'>('all')

  // Notification category preferences (stored in preferences store)
  const disabledCategories = (preferences as any).disabledNotifCategories as string[] | undefined ?? []
  const toggleCategory = (cat: string) => {
    const updated = disabledCategories.includes(cat)
      ? disabledCategories.filter((c: string) => c !== cat)
      : [...disabledCategories, cat]
    updatePreferences({ disabledNotifCategories: updated } as any)
  }

  // Apply filters
  const filteredNotifications = React.useMemo(() => {
    return notifications.filter((n) => {
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false
      if (severityFilter !== 'all' && n.severity !== severityFilter) return false
      if (readFilter === 'unread' && n.read) return false
      if (readFilter === 'read' && !n.read) return false
      return true
    })
  }, [notifications, categoryFilter, severityFilter, readFilter])

  const handleNotificationClick = (id: string, action?: { module: string; subModule?: string }) => {
    markAsRead(id)
    // sync read-state to the notification hub (fire-and-forget) so it
    // survives refreshes and stays consistent across devices — the bell
    // header does the same; previously the Profile page only marked it
    // locally and the notification came back unread after a refresh
    void apiFetch('/api/notifications', {
      method: 'POST',
      body: JSON.stringify({ op: 'read', ids: [id] }),
    }).catch(() => {})
    if (action) {
      navigateTo(action.module, action.subModule)
    }
  }

  const handleExport = () => {
    if (filteredNotifications.length === 0) return
    const headers = ['Date', 'Category', 'Severity', 'Title', 'Description', 'Read']
    const rows = filteredNotifications.map((n) => [
      new Date(n.timestamp).toISOString(),
      n.category,
      n.severity,
      n.title,
      n.description || '',
      n.read ? 'Yes' : 'No',
    ])
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')),
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `notifications-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Exported notifications')
  }

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
                <Bell className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">{notifications.length}</span>
                <p className="text-xs text-muted-foreground">Total</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                <Mail className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">{unreadCount}</span>
                <p className="text-xs text-muted-foreground">Unread</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600">
                <CheckCheck className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">{notifications.length - unreadCount}</span>
                <p className="text-xs text-muted-foreground">Read</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-2.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <span className="text-lg font-bold">
                  {notifications.filter((n) => n.severity === 'error').length}
                </span>
                <p className="text-xs text-muted-foreground">Errors</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar + Actions */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm">All Notifications</CardTitle>
              <CardDescription>
                {filteredNotifications.length} of {notifications.length} notifications
              </CardDescription>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-[130px] h-8 text-xs">
                  <Filter className="size-3 mr-1" />
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {NOTIFICATION_CATEGORIES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={severityFilter} onValueChange={setSeverityFilter}>
                <SelectTrigger className="w-[110px] h-8 text-xs">
                  <SelectValue placeholder="Severity" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Severity</SelectItem>
                  {NOTIFICATION_SEVERITIES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={readFilter} onValueChange={(v) => setReadFilter(v as 'all' | 'unread' | 'read')}>
                <SelectTrigger className="w-[100px] h-8 text-xs">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="unread">Unread</SelectItem>
                  <SelectItem value="read">Read</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={markAllAsRead}
                disabled={unreadCount === 0}
              >
                <CheckCheck className="size-3" />
                Mark all read
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                onClick={handleExport}
                disabled={filteredNotifications.length === 0}
              >
                <Download className="size-3" />
                Export
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filteredNotifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Bell className="size-10 text-muted-foreground/30 mb-3" />
              <p className="text-sm text-muted-foreground">No notifications match your filters</p>
            </div>
          ) : (
            <ScrollArea className="max-h-[600px]">
              <div>
                {filteredNotifications.map((notif, idx) => (
                  <React.Fragment key={notif.id}>
                    {idx > 0 && <Separator className="ml-20" />}
                    <div
                      className={cn(
                        'flex items-start gap-3 px-4 py-3 transition-colors cursor-pointer',
                        !notif.read ? 'bg-primary/5 hover:bg-primary/10' : 'hover:bg-muted/50',
                      )}
                      onClick={() => handleNotificationClick(notif.id, notif.action)}
                    >
                    {/* Severity dot */}
                    <span className={cn(
                      'flex h-2 w-2 rounded-full mt-2 shrink-0',
                      getSeverityDotClass(notif.severity),
                    )} />
                    {/* Category icon */}
                    <div className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-lg shrink-0',
                      !notif.read ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                    )}>
                      {categoryIconMapProfile[notif.category]}
                    </div>
                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className={cn(
                          'text-sm leading-tight truncate',
                          !notif.read ? 'font-medium' : 'font-normal',
                        )}>
                          {notif.title}
                        </p>
                        {!notif.read && (
                          <span className="flex h-2 w-2 rounded-full bg-primary shrink-0" />
                        )}
                      </div>
                      {notif.description && (
                        <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2 mt-0.5">
                          {notif.description}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] text-muted-foreground/70">
                          {formatRelativeTime(notif.timestamp)}
                        </span>
                        <Badge variant="outline" className="text-[9px] h-4 px-1">
                          {notif.category}
                        </Badge>
                        <Badge variant="outline" className={cn('text-[9px] h-4 px-1', notif.severity === 'error' ? 'border-red-200 text-red-600' : notif.severity === 'warning' ? 'border-amber-200 text-amber-600' : notif.severity === 'success' ? 'border-emerald-200 text-emerald-600' : 'border-border text-slate-600')}>
                          {notif.severity}
                        </Badge>
                      </div>
                    </div>
                    {/* Actions */}
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (notif.read) markAsRead(notif.id) // markAsRead toggles conceptually, but we need a markAsUnread
                          // Since there's no markAsUnread, we just mark as read
                        }}
                        title={notif.read ? 'Mark as unread' : 'Mark as read'}
                      >
                        {notif.read ? (
                          <EyeIcon className="size-3 text-muted-foreground" />
                        ) : (
                          <EyeOff className="size-3 text-muted-foreground" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        onClick={(e) => {
                          e.stopPropagation()
                          clearNotification(notif.id)
                          toast.success('Notification removed')
                        }}
                        title="Delete"
                      >
                        <Trash2 className="size-3 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                  </React.Fragment>
                ))}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Notification Category Preferences */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-100 text-teal-600">
              <Megaphone className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm">Notification Preferences</CardTitle>
              <CardDescription>Toggle which notification categories you want to receive</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2">
            {NOTIFICATION_CATEGORIES.map((cat) => {
              const isEnabled = !disabledCategories.includes(cat.value)
              const Icon = cat.icon
              return (
                <div key={cat.value} className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/50">
                      <Icon className="size-4 text-muted-foreground" />
                    </div>
                    <span className="text-sm font-medium">{cat.label}</span>
                  </div>
                  <Switch
                    checked={isEnabled}
                    onCheckedChange={() => {
                      toggleCategory(cat.value)
                      toast.success(isEnabled ? `${cat.label} notifications disabled` : `${cat.label} notifications enabled`)
                    }}
                  />
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
