import { NEPAL_VAT_RATE } from '@/lib/nepal-standards'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { apiFetch } from '@/lib/api'

// ─── Auth State ────────────────────────────────────────────────
// Persisted in localStorage for instant restore on page load.
// Token refresh happens silently in the background.

interface AuthUser {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  department: string
  position: string
  avatarUrl: string | null
  phone: string | null
  dateOfBirth: string | null
  gender: string | null
  address: string | null
  city: string | null
  country: string | null
  nationality: string | null
  idType: string | null
  idNumber: string | null
  twoFactorEnabled: boolean
  lastLoginAt: string | null
  createdAt: string
}

interface AuthState {
  user: AuthUser | null
  isAuthenticated: boolean
  token: string | null
  _hasHydrated: boolean
  login: (user: AuthUser, token: string) => void
  logout: () => void
  updateUser: (updates: Partial<AuthUser>) => void
  _setHasHydrated: (v: boolean) => void
}

// Auth store — user identity persisted to localStorage for instant
// restore; the ACCESS TOKEN IS NEVER PERSISTED (SECURITY FIX F-02).
// It lives only in module memory (see lib/supabase/client.ts) and is
// re-minted on page load via the httpOnly refresh cookie. This ensures an
// XSS payload or a shared-terminal devtools user cannot steal a reusable
// bearer token from storage. Persisted user data is also stripped of PII
// (phone, DOB, address, ID number, nationality, gender).
// _hasHydrated is excluded from persistence (always starts false on server).
const PERSISTED_USER_FIELDS = [
  'id', 'email', 'firstName', 'lastName', 'role',
  'department', 'position', 'avatarUrl', 'twoFactorEnabled',
] as const

function stripPii(user: AuthUser | null): Partial<AuthUser> | null {
  if (!user) return null
  const safe: Record<string, unknown> = {}
  for (const field of PERSISTED_USER_FIELDS) {
    if (user[field] !== undefined) safe[field] = user[field]
  }
  return safe as Partial<AuthUser>
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      token: null,
      _hasHydrated: false,
      login: (user, token) => set({ user, isAuthenticated: true, token }),
      logout: () => {
        set({ user: null, isAuthenticated: false, token: null })
        // SECURITY FIX (F-05): clear session-scoped caches on logout.
        // POS snapshots (neopos:snap:*) cache guest PII (names, rooms,
        // folio balances, notes) and meridian-settings held configuration —
        // previously all of it survived "logout" on shared terminals.
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            const keysToRemove: string[] = []
            for (let i = 0; i < window.localStorage.length; i++) {
              const key = window.localStorage.key(i)
              if (key && (key.startsWith('neopos:snap:') || key.startsWith('neopos:settings:'))) {
                keysToRemove.push(key)
              }
            }
            for (const key of keysToRemove) window.localStorage.removeItem(key)
            window.localStorage.removeItem('meridian-settings')
          }
        } catch { /* storage unavailable — ignore */ }
      },
      updateUser: (updates) =>
        set((state) => ({
          user: state.user ? { ...state.user, ...updates } : null,
        })),
      _setHasHydrated: (v) => set({ _hasHydrated: v }),
    }),
    {
      name: 'meridian-auth',
      partialize: (state) => ({
        // SECURITY FIX (F-02): token intentionally NOT persisted.
        user: stripPii(state.user),
        isAuthenticated: state.isAuthenticated,
      }),
      onRehydrateStorage: () => (state) => {
        // Mark as hydrated immediately when localStorage restores
        if (state) {
          state._setHasHydrated(true)
        }
      },
    }
  )
)

// ─── Property State ──────────────────────────────────────────────
export interface Property {
  id: string
  name: string
  code: string
  city: string
  // present on the API's property objects (used by the purchase bill
  // print header) but not guaranteed by every caller — optional here
  address?: string | null
  phone?: string | null
  starRating?: number
  active?: boolean
}

interface PropertyState {
  activeProperty: Property
  properties: Property[]
  /** Whether the current user can switch properties (admin/gm only) */
  canSwitchProperty: boolean
  /** Loading state for property sync */
  _loading: boolean
  setActiveProperty: (property: Property) => void
  /** Update a field on the activeProperty (and mirror it in the properties array) */
  updateActiveProperty: (updates: Partial<Property>) => void
  /** Sync properties from backend DB (replaces hardcoded list) */
  syncFromBackend: (userRole?: string, userEmail?: string) => Promise<void>
  /** Set whether current user can switch properties */
  setCanSwitchProperty: (canSwitch: boolean) => void
}

/**
 * Super admin emails that have PERMANENT, irrevocable admin access
 * for property switching. Even if their role is changed in the DB,
 * these users always retain full property-switching capability.
 * Case-insensitive comparison. Uses centralized config from @/lib/auth/super-admins.
 */
import { SUPER_ADMIN_EMAILS } from '@/lib/auth/super-admins'

/** Role hierarchy levels — must match permissions.ts ROLE_HIERARCHY */
const ROLE_HIERARCHY: Record<string, number> = {
  admin: 5,
  gm: 4,
  manager: 3,
  supervisor: 2,
  staff: 1,
}

/** Minimum role level required to switch properties (gm = 4) */
const PROPERTY_SWITCH_MIN_LEVEL = 4

/**
 * Check if a role can switch properties.
 * Uses role hierarchy (level-based) instead of hardcoded strings.
 * Case-insensitive: 'Admin', 'ADMIN', 'admin' all match.
 * Super admin emails always return true regardless of role.
 */
function canRoleSwitchProperty(role: string, email?: string): boolean {
  // Super admin emails always have property switching access
  if (email && SUPER_ADMIN_EMAILS.has(email.toLowerCase())) return true
  const level = ROLE_HIERARCHY[role.toLowerCase()] ?? 0
  return level >= PROPERTY_SWITCH_MIN_LEVEL
}

export const usePropertyStore = create<PropertyState>()(
  persist(
    (set, get) => ({
      activeProperty: {
        id: 'prop-001',
        name: 'Meridian Hotel',
        code: 'MH',
        city: 'Kathmandu',
      },
      properties: [
        { id: 'prop-001', name: 'Meridian Hotel', code: 'MH', city: 'Kathmandu' },
        { id: 'prop-2', name: 'Lakeside Resort Pokhara', code: 'LRP', city: 'Pokhara' },
        { id: 'prop-3', name: 'Himalayan View Hotel', code: 'HVH', city: 'Nagarkot' },
      ],
      canSwitchProperty: false,
      _loading: false,
      setActiveProperty: (property) => {
        const prev = get().activeProperty
        set({
          activeProperty: property,
          // Also update the matching entry in the properties array so switching
          // away and back doesn't revert to the old name.
          properties: get().properties.map(p => p.id === property.id ? property : p),
        })
        // When the property actually changes, dispatch a global event so that:
        // 1. React Query caches are invalidated (via Providers listener)
        // 2. Server-side cache is cleared via /api/admin/cache
        // 3. All data is re-fetched for the new property
        if (prev.id !== property.id && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('property-switched', {
            detail: { fromPropertyId: prev.id, toPropertyId: property.id }
          }))
          // Clear server-side cache for the new property
          fetch('/api/admin/cache', { method: 'DELETE' }).catch(() => {})
        }
      },
      updateActiveProperty: (updates) => {
        const { activeProperty, properties } = get()
        const updated = { ...activeProperty, ...updates }
        set({
          activeProperty: updated,
          properties: properties.map(p => p.id === updated.id ? updated : p),
        })
      },
      syncFromBackend: async (userRole?: string, userEmail?: string) => {
        set({ _loading: true })
        try {
          const data = await apiFetch<{ properties: Property[]; activePropertyId?: string }>('/api/properties')
          if (data?.properties && data.properties.length > 0) {
            const currentActive = get().activeProperty
            // Find the active property: prefer backend's activePropertyId, then
            // the current active if it still exists, then first available
            const activeProp = data.activePropertyId
              ? data.properties.find(p => p.id === data.activePropertyId)
              : null
            const resolvedActive = activeProp
              ?? (currentActive?.id ? data.properties.find(p => p.id === currentActive.id) : null)
              ?? data.properties[0]

            set({
              properties: data.properties,
              activeProperty: resolvedActive,
              canSwitchProperty: userRole ? canRoleSwitchProperty(userRole, userEmail) : get().canSwitchProperty,
              _loading: false,
            })
          }
        } catch (err) {
          // 401/503 are expected when not authenticated or DB unavailable — don't pollute console
          const msg = err instanceof Error ? err.message : ''
          if (!msg.includes('401') && !msg.includes('Authentication') && !msg.includes('503') && !msg.includes('unavailable')) {
            console.warn('Property sync skipped:', msg || err)
          }
        }
        set({ _loading: false })
      },
      setCanSwitchProperty: (canSwitch) => set({ canSwitchProperty: canSwitch }),
    }),
    {
      name: 'meridian-property',
      partialize: (state) => ({
        activeProperty: state.activeProperty,
        // canSwitchProperty is NOT persisted — it must be re-evaluated from
        // the current user's role on every session to avoid stale true values
        // when a non-admin user logs in after an admin session.
      }),
    }
  )
)

// ─── User Preferences State ────────────────────────────────────
interface NepaliStandards {
  dualCalendar: boolean
  holidayAlerts: boolean
  autoTaxRules: boolean
  foreignGuestRegistration: boolean
  tourismFee: number
  localBodyTaxRate: number
  datePrefixStyle: 'ad_only' | 'bs_only' | 'ad_bs' | 'none'
  currencyFormat: 'rs_only' | 'npr_only' | 'ru_matra'
}

interface UserPreferences {
  language: string
  currency: string
  timezone: string
  dateFormat: string
  notifications: boolean
  compactMode: boolean
  notifEmail: boolean
  notifPush: boolean
  notifInApp: boolean
  nepaliStandards: NepaliStandards
  /** Sidebar module rows: false (default) = a single click NAVIGATES to the
   *  module without expanding it — expanding takes a double-click or the
   *  row's drop-down chevron; true = the classic behaviour (click expands).
   *  Modified from Settings → Display → Sidebar (user request). */
  sidebarModuleClickExpands: boolean
}

interface PreferencesState {
  preferences: UserPreferences
  updatePreferences: (updates: Partial<UserPreferences>) => void
}

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      preferences: {
        language: 'en',
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
        dateFormat: 'YYYY/MM/DD',
        notifications: true,
        compactMode: false,
        notifEmail: true,
        notifPush: true,
        notifInApp: true,
        sidebarModuleClickExpands: false,
        nepaliStandards: {
          dualCalendar: true,
          holidayAlerts: true,
          autoTaxRules: true,
          foreignGuestRegistration: true,
          tourismFee: 500,
          localBodyTaxRate: 0,
          datePrefixStyle: 'ad_bs',
          currencyFormat: 'rs_only',
        },
      },
      updatePreferences: (updates) =>
        set((state) => ({
          preferences: { ...state.preferences, ...updates },
        })),
    }),
    {
      name: 'meridian-preferences',
    }
  )
)

// ─── System Settings State ──────────────────────────────────
export interface SystemSettings {
  // Tax & Fees
  taxRate: number
  serviceCharge: number
  tourismTax: number
  gstEnabled: boolean

  // Booking Policies
  cancellationPolicy: string // flexible, moderate, strict
  cancellationHours: number
  noShowCharge: number
  depositRequired: boolean
  depositPercent: number
  earlyCheckInCharge: number
  lateCheckoutCharge: number
  guaranteeRequired: boolean

  // Payment Methods
  acceptCash: boolean
  acceptCard: boolean
  acceptBankTransfer: boolean
  acceptDigitalWallet: boolean
  acceptCheque: boolean
  cardTypes: string[] // visa, mastercard, amex

  // Business Hours
  defaultCheckIn: string
  defaultCheckOut: string
  nightAuditTime: string

  // Property Details
  hotelName: string
  hotelCode: string
  city: string
  country: string
  phone: string
  email: string
  starRating: number
  address: string
  website: string

  // Room Defaults
  defaultMaxOccupancy: number
  defaultFloor: number
  autoAssignRoom: boolean
  autoRoomStatusUpdate: boolean
  minNightsDefault: number
  maxNightsDefault: number

  // Email & Communication
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPassword: string
  smtpEncryption: string
  emailFromName: string
  emailSignature: string
  sendBookingConfirmation: boolean
  sendCheckoutReminder: boolean
  sendPromoEmails: boolean

  // Printing & Documents
  autoPrintReceipt: boolean
  autoPrintFolio: boolean
  printHeader: string
  printFooter: string
  showLogoOnPrint: boolean
  invoiceFormat: string
  receiptCopies: number

  // Integrations
  apiKey: string
  apiEnabled: boolean
  channelSyncInterval: number
  webhooksEnabled: boolean
  webhookUrl: string
  posIntegration: boolean
  crmIntegration: boolean

  // Security
  autoLogout: string // 15min, 30min, 1hr, 2hr, never

  // Backup & Data
  autoBackup: boolean
  autoBackupInterval: string
  lastBackupDate: string
  dataRetentionDays: number

  // Notifications
  notifCheckInReminders: boolean
  notifCheckOutReminders: boolean
  notifOverbookingAlerts: boolean
  notifLowStockAlerts: boolean
  notifPaymentReceived: boolean
  notifNightAuditAlert: boolean
  notifNewReservations: boolean
  notifMaintenanceAlerts: boolean
  notifShiftHandover: boolean
  notifHkTaskCompleted: boolean

  // Display — property-wide visual feature toggles (Admin Panel → Display)
  displayPosFloorMapView: boolean
  displayPosItemIcons: boolean
  displayDashboardCharts: boolean
  displayDashboardActivity: boolean
  displayDashboardQuickActions: boolean
  displayBsDates: boolean
  displayFloorLegend: boolean
  displayTableGuestNames: boolean
  // Display — toast notification console (Admin Panel → Display)
  displayToastDesktopPosition: ToastPosition
  displayToastMobilePosition: ToastPosition
  displayToastDuration: number
  displayToastMaxVisible: number
  // Display — motion & effects
  displayUiAnimations: boolean
}

/** Where sonner toasts can anchor on screen (desktop + mobile/tablet are
 *  configured separately in Admin Panel → Display → Toast Notifications). */
export type ToastPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

interface SettingsState {
  settings: SystemSettings
  _loaded: boolean
  _loading: boolean
  updateSettings: (updates: Partial<SystemSettings>) => void
  resetSettings: () => Promise<void>
  syncFromBackend: (force?: boolean) => Promise<SystemSettings>
  saveToBackend: (updates: Partial<SystemSettings>) => Promise<SystemSettings>
}

const DEFAULT_SETTINGS: SystemSettings = {
  taxRate: NEPAL_VAT_RATE,
  serviceCharge: 10.0,
  tourismTax: 0,
  gstEnabled: false,
  cancellationPolicy: 'moderate',
  cancellationHours: 24,
  noShowCharge: 100,
  depositRequired: false,
  depositPercent: 20,
  earlyCheckInCharge: 500,
  lateCheckoutCharge: 500,
  guaranteeRequired: true,
  acceptCash: true,
  acceptCard: true,
  acceptBankTransfer: true,
  acceptDigitalWallet: true,
  acceptCheque: false,
  cardTypes: ['visa', 'mastercard'],
  defaultCheckIn: '14:00',
  defaultCheckOut: '11:00',
  nightAuditTime: '23:00',
  hotelName: 'Meridian Hotel',
  hotelCode: 'MH',
  city: 'Kathmandu',
  country: 'Nepal',
  phone: '+977-1-4567890',
  email: 'info@meridian.com',
  starRating: 5,
  address: 'Thamel, Kathmandu 44600',
  website: 'www.meridianhotel.com',
  // Room Defaults
  defaultMaxOccupancy: 2,
  defaultFloor: 1,
  autoAssignRoom: false,
  autoRoomStatusUpdate: true,
  minNightsDefault: 1,
  maxNightsDefault: 30,
  // Email & Communication
  smtpHost: 'smtp.meridianhotel.com',
  smtpPort: 587,
  smtpUser: 'noreply@meridianhotel.com',
  smtpPassword: '',
  smtpEncryption: 'tls',
  emailFromName: 'Meridian Hotel',
  emailSignature: 'Best regards,\nMeridian Hotel Front Desk',
  sendBookingConfirmation: true,
  sendCheckoutReminder: true,
  sendPromoEmails: false,
  // Printing & Documents
  autoPrintReceipt: false,
  autoPrintFolio: false,
  printHeader: 'MERIDIAN HOTEL — Thamel, Kathmandu',
  printFooter: 'Thank you for staying with us!',
  showLogoOnPrint: true,
  invoiceFormat: 'detailed',
  receiptCopies: 1,
  // Integrations
  apiKey: 'mrk_api_xxxxxxxxxxxxxxxxxxxx',
  apiEnabled: false,
  channelSyncInterval: 15,
  webhooksEnabled: false,
  webhookUrl: '',
  posIntegration: false,
  crmIntegration: true,
  // Security
  autoLogout: '30min',
  // Backup & Data
  autoBackup: true,
  autoBackupInterval: 'daily',
  lastBackupDate: new Date().toISOString(),
  dataRetentionDays: 365,
  // Notifications
  notifCheckInReminders: true,
  notifCheckOutReminders: true,
  notifOverbookingAlerts: true,
  notifLowStockAlerts: true,
  notifPaymentReceived: true,
  notifNightAuditAlert: false,
  notifNewReservations: true,
  notifMaintenanceAlerts: true,
  notifShiftHandover: true,
  notifHkTaskCompleted: false,

  displayPosFloorMapView: true,
  displayPosItemIcons: true,
  displayDashboardCharts: true,
  displayDashboardActivity: true,
  displayDashboardQuickActions: true,
  displayBsDates: true,
  displayFloorLegend: true,
  displayTableGuestNames: true,

  // Toast notifications — mobile/tablet defaults top-right, desktop defaults
  // top-center (user request); both + the timer are admin-configurable.
  displayToastDesktopPosition: 'top-center',
  displayToastMobilePosition: 'top-right',
  displayToastDuration: 4000,
  displayToastMaxVisible: 3,
  displayUiAnimations: true,
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      settings: DEFAULT_SETTINGS,
      _loaded: false,
      _loading: false,
      updateSettings: (updates) =>
        set((state) => ({
          settings: { ...state.settings, ...updates },
        })),
      resetSettings: async () => {
        try {
          await fetch('/api/settings/reset', { method: 'POST' })
        } catch (err) {
          console.error('Failed to reset settings on backend:', err)
        }
        set({ settings: DEFAULT_SETTINGS, _loaded: false })
      },
      // Sync from backend API — fetches all settings and updates store
      syncFromBackend: async (force = false) => {
        const { _loaded } = get()
        if (_loaded && !force) return get().settings
        set({ _loading: true })
        try {
          const data = await apiFetch<SystemSettings>('/api/settings')
          set({ settings: { ...DEFAULT_SETTINGS, ...data }, _loaded: true, _loading: false })
          return data
        } catch (err) {
          // 401/503 are expected when not authenticated or DB unavailable — don't pollute console
          const msg = err instanceof Error ? err.message : ''
          if (!msg.includes('401') && !msg.includes('Authentication') && !msg.includes('503') && !msg.includes('unavailable')) {
            console.warn('Settings sync skipped:', msg || err)
          }
        }
        set({ _loading: false })
        return get().settings
      },
      // Push updates to backend — calls PUT and syncs store
      saveToBackend: async (updates) => {
        const prevSettings = get().settings
        set((state) => ({
          settings: { ...state.settings, ...updates },
        }))
        try {
          const data = await apiFetch<SystemSettings>('/api/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updates),
          })
          set({ settings: { ...DEFAULT_SETTINGS, ...data }, _loaded: true })
          return data
        } catch (err) {
          const msg = err instanceof Error ? err.message : ''
          if (!msg.includes('503') && !msg.includes('unavailable')) {
            console.warn('Settings save skipped:', msg || err)
          }
          // Rollback optimistic update on failure
          set({ settings: prevSettings })
        }
        return get().settings
      },
    }),
    {
      name: 'meridian-settings',
    }
  )
)

// ─── Navigation State ────────────────────────────────────────
interface NavigationState {
  activeModule: string
  activeSubModule: string | null
  expandedItems: string[]
  searchOpen: boolean

  setActiveModule: (module: string) => void
  setActiveSubModule: (subModule: string | null) => void
  toggleExpanded: (itemId: string) => void
  setSearchOpen: (open: boolean) => void
  navigateTo: (module: string, subModule?: string | null) => void
}

export const useNavigationStore = create<NavigationState>((set) => ({
  activeModule: 'dashboard',
  activeSubModule: null,
  expandedItems: [],
  searchOpen: false,

  setActiveModule: (module) =>
    set((state) => ({
      activeModule: module,
      activeSubModule: null,
    })),

  setActiveSubModule: (subModule) =>
    set({ activeSubModule: subModule }),

  toggleExpanded: (itemId) =>
    set((state) => ({
      expandedItems: state.expandedItems.includes(itemId)
        ? state.expandedItems.filter((id) => id !== itemId)
        : [...state.expandedItems, itemId],
    })),

  setSearchOpen: (open) => set({ searchOpen: open }),

  navigateTo: (module, subModule = null) =>
    set((state) => {
      if (state.activeModule === module && state.activeSubModule === subModule) return state
      return {
        activeModule: module,
        activeSubModule: subModule,
        expandedItems: subModule && !state.expandedItems.includes(module)
          ? [...state.expandedItems, module]
          : state.expandedItems,
      }
    }),
}))

// ─── Folio Context State ──────────────────────────────
// Used to pass reservation/folio context from InHouse → Folio view
export interface FolioContext {
  reservationId: string
  guestId: string
  guestName: string
  roomNumber: string
  confirmationNo: string
  folioId?: string
}

interface FolioContextState {
  folioContext: FolioContext | null
  setFolioContext: (ctx: FolioContext | null) => void
  clearFolioContext: () => void
}

export const useFolioContextStore = create<FolioContextState>((set) => ({
  folioContext: null,
  setFolioContext: (ctx) => set({ folioContext: ctx }),
  clearFolioContext: () => set({ folioContext: null }),
}))

// ─── Front Desk Context State ──────────────────────
// Used to pass context for New Reservation / Check-In flows

export interface CheckInSession {
  reservationId: string | null
  reservationData: Record<string, unknown> | null
  isDirectWalkIn: boolean
  walkInGuest: {
    firstName: string
    lastName: string
    email: string
    phone: string
    nationality: string
  } | null
  walkInDates: {
    checkIn: string
    checkOut: string
    adults: number
    children: number
  } | null
  startAtStep: number  // 1 for normal, 2 for express
}

interface FrontDeskContextState {
  prefillReservationId: string | null  // reservation ID to prefill in check-in
  setPrefillReservationId: (id: string | null) => void
  showNewReservation: boolean
  setShowNewReservation: (show: boolean) => void
  checkInSession: CheckInSession | null
  setCheckInSession: (session: CheckInSession | null) => void
  clearCheckInSession: () => void
}

export const useFrontDeskContextStore = create<FrontDeskContextState>((set) => ({
  prefillReservationId: null,
  setPrefillReservationId: (id) => set({ prefillReservationId: id }),
  showNewReservation: false,
  setShowNewReservation: (show) => set({ showNewReservation: show }),
  checkInSession: null,
  setCheckInSession: (session) => set({ checkInSession: session }),
  clearCheckInSession: () => set({ checkInSession: null }),
}))

// ─── Guest Ledger Context State ──────────────────────
// Used to pass guest context from any module → Guest Ledger view
export interface GuestLedgerContext {
  guestId: string
  guestName: string
}

interface GuestLedgerContextState {
  guestLedgerContext: GuestLedgerContext | null
  setGuestLedgerContext: (ctx: GuestLedgerContext | null) => void
  clearGuestLedgerContext: () => void
}

export const useGuestLedgerContextStore = create<GuestLedgerContextState>((set) => ({
  guestLedgerContext: null,
  setGuestLedgerContext: (ctx) => set({ guestLedgerContext: ctx }),
  clearGuestLedgerContext: () => set({ guestLedgerContext: null }),
}))

// ─── Reservation Context State ──────────────────────
// Used to pass reservation context from any module → Reservations view
export interface ReservationContext {
  reservationId: string
  confirmationNo?: string
}

interface ReservationContextState {
  reservationContext: ReservationContext | null
  setReservationContext: (ctx: ReservationContext | null) => void
  clearReservationContext: () => void
}

export const useReservationContextStore = create<ReservationContextState>((set) => ({
  reservationContext: null,
  setReservationContext: (ctx) => set({ reservationContext: ctx }),
  clearReservationContext: () => set({ reservationContext: null }),
}))

// ─── Front Desk Tabs State (persisted) ──────────────────────
interface FrontDeskTabsState {
  disabledSubModules: string[]
  toggleSubModule: (key: string) => void
  resetSubModules: () => void
}

export const useFrontDeskTabsStore = create<FrontDeskTabsState>()(
  persist(
    (set) => ({
      disabledSubModules: [],
      toggleSubModule: (key) =>
        set((state) => ({
          disabledSubModules: state.disabledSubModules.includes(key)
            ? state.disabledSubModules.filter((k) => k !== key)
            : [...state.disabledSubModules, key],
        })),
      resetSubModules: () => set({ disabledSubModules: [] }),
    }),
    {
      name: 'meridian-fd-tabs',
    }
  )
)

// ─── POS Terminal Context State ──────────────────────
// The order-type pills (Dine-In · Take-Away · Room Service) and the
// "New ticket" action live in the APP HEADER (right after the ‹ page ›
// navigator) while the terminal state itself lives in TerminalView.
// This store is the bridge — and the SINGLE SOURCE OF TRUTH for the
// active order type:
//   · setOrderType(t)        — silent sync (a loaded ticket's type)
//   · requestOrderType(t)    — user pill click: sets the type AND bumps
//                              typeChangeSignal so the terminal resets
//                              the ticket for the new type
//   · requestNewTicket()     — header "+ New ticket": bumps newTicketSignal

export type PosOrderType = 'dine_in' | 'take_away' | 'room_service'

interface PosTerminalState {
  orderType: PosOrderType
  /** bumped on every USER-initiated type pick (header pill click) */
  typeChangeSignal: number
  /** increments every time the header's "New ticket" button is pressed */
  newTicketSignal: number
  setOrderType: (t: PosOrderType) => void
  requestOrderType: (t: PosOrderType) => void
  requestNewTicket: () => void
}

export const usePosTerminalStore = create<PosTerminalState>((set) => ({
  orderType: 'dine_in',
  typeChangeSignal: 0,
  newTicketSignal: 0,
  setOrderType: (t) => set({ orderType: t }),
  requestOrderType: (t) =>
    set((s) => ({ orderType: t, typeChangeSignal: s.typeChangeSignal + 1 })),
  requestNewTicket: () => set((s) => ({ newTicketSignal: s.newTicketSignal + 1 })),
}))
