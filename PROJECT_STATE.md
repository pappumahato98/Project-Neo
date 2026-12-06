# PROJECT_STATE.md — Fixoria / Meridian Hotel PMS

> **Last Updated:** 2025-11-05 (Docs refresh — codebase stats brought up to date)
> **Latest Commit:** `8b9c4a5` — auth page scroll fix (min-h-dvh + flex-col/my-auto across all 8 auth views)
> **Total Source Code:** ~192,800 lines across 588 files in `src/`
> **Module View Code:** 175 module view files across 19 modules
> **API Route Code:** 238 route files across 87 endpoint domains
> **Database:** 104 Prisma models (prisma/schema.prisma)
> **GitHub:** `https://github.com/pappumahato98/Project-Neo` | **Branch:** `main`
>
> ⚠️ **README.md is now the authoritative project documentation** (refreshed Nov 2025). Sections 4–6 below were refreshed; deeper sections (10+) retain historical detail for continuity.

---

## 1. PROJECT OVERVIEW

**Fixoria (Meridian Hotel)** is a full-featured, multi-tenant Hotel Property Management System (PMS) built for a **4-star, 48-room hotel in Kathmandu, Nepal**. Features NPR currency, Bikram Sambat calendar, 13% VAT + 10% service charge, CBMS/VAT e-filing compliance, and Nepal-specific business rules.

**Single-page application** — all 19 modules render at the `/` route and switch via Zustand navigation state. Only `/login` is a separate route.

---

## 2. TECH STACK (NON-NEGOTIABLE)

| Layer | Technology | Version | Notes |
|-------|-----------|---------|-------|
| Framework | Next.js (App Router + Turbopack) | 16 | Single-page, `/` route only |
| Language | TypeScript | 5 | Strict typing throughout |
| UI Components | shadcn/ui (New York style) | — | 48 component files |
| Styling | Tailwind CSS | 4 | No inline styles, use `cn()` |
| Database | SQLite via Prisma ORM (switchable to Postgres/Supabase/Neon) | 6 | `prisma/schema.prisma`, 104 models |
| Server State | TanStack React Query | — | 2min stale time, placeholder data |
| Client State | Zustand (localStorage persist) | 5 | 7 stores defined |
| Forms | React Hook Form | 7 | shadcn form primitives; most forms use controlled inputs |
| Charts | Recharts | — | Dashboard + reports |
| Animations | Tailwind CSS transitions | — | Hovers, panels, skeleton pulses |
| Toasts | Sonner | 2 | 133 importing files |
| Icons | Lucide React | — | Only icon library |
| Real-time | Socket.io (mini-service) | — | Port 3004, property-scoped channels |
| Runtime | Bun | — | `bun run dev` |
| Reverse Proxy | Caddy | — | Caddyfile config |

---

## 3. ARCHITECTURE

```
src/
├── app/
│   ├── page.tsx              # Auth gate → LoginPage or AppShell
│   ├── login/page.tsx        # Standalone login route
│   ├── layout.tsx            # Root: ThemeProvider, QueryClientProvider, fonts
│   ├── globals.css           # Tailwind v4 + CSS vars + neon button glow classes
│   ├── error.tsx             # Error boundary
│   ├── not-found.tsx         # 404 page
│   └── api/                  # 238 API route files across 87 domains (see §5)
├── components/
│   ├── modules/              # 19 feature modules, 175 view files
│   │   ├── front-desk/       # 25 files (largest module)
│   │   ├── pos/              # 22 files (incl. pos-types.ts)
│   │   ├── accounting/       # 20 files
│   │   ├── hr/               # 19 files
│   │   ├── admin/            # 18 files (user mgmt, flags, keys, webhooks, backups)
│   │   ├── staff/            # 9 files (staff portal)
│   │   ├── rooms/            # 8 files
│   │   ├── inventory/        # 8 files
│   │   ├── help/             # 7 files
│   │   ├── housekeeping/     # 5 files
│   │   ├── operations/       # 5 files
│   │   ├── crm/              # 4 files
│   │   ├── revenue/          # 4 files
│   │   ├── events/           # 3 files
│   │   ├── maintenance/      # 3 files
│   │   ├── channel-manager/  # 3 files
│   │   ├── dashboard/        # 2 files
│   │   ├── settings/         # 2 files
│   │   └── profile/          # 1 file
│   ├── ui/                   # 48 shadcn/ui components
│   ├── shared/               # 23 shared components (states, dialogs, realtime provider)
│   ├── layout/               # AppShell, SidebarNav, Header
│   ├── auth/                 # LoginPage component (8 auth views)
│   └── providers.tsx         # QueryClient + theme + auth bootstrap
├── hooks/                    # 10 custom hooks
├── lib/                      # api, auth (JWT/CSRF), supabase, nepali-calendar,
│                             # nepal-compliance, accounting, email, export, cache
└── stores/                   # Zustand stores (in src/lib/store.ts)
prisma/
├── schema.prisma             # 104 data models
├── seed.js                   # Demo data seeder
└── schema-patches.json       # Runtime column-healing patches
mini-services/
└── realtime-service/         # Socket.io service (port 3004, active)
db/                           # SQLite database files
```

---

## 4. DATABASE MODELS (104 total in prisma/schema.prisma)

| Category | Models |
|----------|--------|
| **Auth & Security** | AuthUser, RefreshToken, PasswordReset, ActivityLog, SecurityEvent, ApiKey, FeatureFlag, WebhookSubscription, WebhookDelivery |
| **Property** | Property, SystemSetting |
| **Rooms & Rates** | RoomType, Room, RoomRestriction, RoomMoveLog, RatePlan, DailyRate, RoomRatePosting |
| **Guests & Reservations** | Guest, BookingContact, GuestDocument, WaitlistEntry, WakeUpCall |
| **Folio** | Folio, FolioTransaction, FolioPayment |
| **POS** | Outlet, MenuItem, TaxConfiguration, PosOrder, OrderItem, PosPayment, PosSetting, PosTable, PosReservation, PosActivity, Recipe, RecipeIngredient |
| **Housekeeping** | HkTask, HkInspectionAudit, LostFound, HkWorkFlow |
| **Events** | Event |
| **HR & Staff** | Employee, Department, Attendance, Payroll, LeaveRequest, OvertimeEntry, SalaryStructure, BenefitPlan, DeductionType, EmployeeBenefit, EmployeeDeduction, PerformanceReview, TrainingSession, TrainingEnrollment, ShiftExchange, ShiftAssignment, JobPosting, JobApplication, EmployeeDocument, Grievance, DisciplinaryAction, StaffAnnouncement, StaffDocument, StaffShift, StaffPerformance |
| **Operations** | NightAudit, CashierShift |
| **Inventory & Procurement** | InventoryItem, StockMovement, Vendor, PurchaseOrder, Requisition, GoodsReceivedNote, GoodsReceivedNoteLine |
| **Accounting & Finance** | LedgerAccount, JournalEntry, JournalEntryLine, AccountingPeriod, Reconciliation, Budget, CostCenter, CostAllocation, ProfitCenter, Invoice, InvoiceLineItem, TaxReturn, TaxDeduction, BankAccount, BankTransaction, BankTransfer |
| **Assets & Maintenance** | WorkOrder, FixedAsset, AssetDisposal, DepreciationEntry, Asset |
| **CRM & Marketing** | Campaign, LoyaltyTransaction, CompetitorRate, Channel |
| **Support** | SupportTicket |

---

## 5. API ROUTES (238 route files across 87 endpoint domains)

Full domain listing is maintained in **README.md → API Endpoints**. Summary by area:

| Area | Domains |
|------|---------|
| **Auth & Security** (20 endpoints) | `auth/*` — login, logout, me, refresh, profile, password, signup, verify-2fa, setup-2fa, sessions, users, security-events, activity-log, device-tracking, oauth, forgot/reset-password, property-preference |
| **Front Desk & Reservations** | reservations, check-in, departures, calendar, front-desk, room-moves, waitlist, wake-up-calls, guests, guest-documents, guest-ledger, folio (+split/email) |
| **Rooms & Rates** | rooms (+status/restrictions), room-types, rate-plans (+daily-rates), room-rate-posting, room-rate-posts |
| **POS & Outlets** | pos (+[id], menu, tax-config, settings, reports, daily-sales), outlets, outlets/menu-items |
| **Operations** | operations, cashier-shift (+breakdown), schedules |
| **Accounting & Finance** (20+ domains) | accounting, accounts, bank-accounts (+transactions/transfers), cash-flow, trial-balance, reconciliation, periods, budget, cost-centers, cost-allocations, profit-centers, invoices, tax-returns, tds-deductions, reports (P&L, balance-sheet, VAT, AR/AP aging, night-audit) |
| **Nepal Compliance** | nepal-compliance/* — cbms-status, vat-register, tax-calculate, payroll-preview, leave-entitlement, invoice-cancel, audit-log |
| **Inventory & Procurement** | inventory (+grn, recipes, movements, purchase-orders), requisitions, vendors |
| **HR & Payroll** (15+ domains) | employees (+benefits/deductions), attendance, payroll (+payslip), leave, overtime, salary-structures, performance, training, shift-exchange, recruitment (+applications), departments, grievances, disciplinary-actions, employee-documents |
| **Staff Portal** | staff/dashboard, staff/shifts, staff/announcements |
| **Maintenance & Assets** | work-orders, assets, fixed-assets (+disposals/depreciation) |
| **CRM & Marketing** | campaigns, loyalty, competitors |
| **Events & Banquet** | events, banquet-orders |
| **Channels** | channels, channel-bookings |
| **Admin** (12 domains) | admin/* — users, staff-permissions, api-keys, feature-flags, audit-logs, security, cache, database, backup, db-fix, db-sync, apply-schema, system |
| **Webhooks** | webhooks (+[id]/deliveries), webhooks/events |
| **Support & Settings** | support-tickets, settings (+reset), properties |
| **System & Infra** | health, ping, seed, db-setup, config/realtime, drive/*, neon, audit-trail, security-events, revenue, dashboard (+kpis/alerts/activity) |

---

## 6. MODULES (19 modules, 175 view files)

| # | Module | Folder | Files | Key Features | API Data? |
|---|--------|--------|-------|-------------|-----------|
| 1 | **Dashboard** | `dashboard/` | 2 | KPIs, room status grid, VIP alerts, revenue chart, activity feed, alerts center | ✅ |
| 2 | **Front Desk** | `front-desk/` | 25 | Check-in wizard (3 steps), reservations, arrivals/departures/in-house, folio (split), guest ledger, calendar, reports, waitlist, wake-up calls, guest directory, room rate posting, settlement, quick search | ✅ |
| 3 | **Rooms** | `rooms/` | 8 | Drag-drop room board, room types, restrictions, floor plans, room moves | ✅ |
| 4 | **Operations** | `operations/` | 5 | Night audit, day close, cashier shifts (float/variance/breakdown), shift handover | ✅ |
| 5 | **POS** | `pos/` | 22 | 6 outlets (Restaurant, Bar, Spa, Business Center, KDS, Room Service), table management (split/merge, PosTable), payments (split bill, separate checkout), payment ledger, thermal print, tax config, daily sales, events & banquet (relocated here) | ✅ |
| 6 | **Housekeeping** | `housekeeping/` | 5 | Task board (table/kanban/attendant), inspections, lost & found, workflow | ✅ |
| 7 | **CRM** | `crm/` | 4 | Guest profiles, loyalty, campaigns, competitor rate intelligence | ✅ |
| 8 | **HR & Payroll** | `hr/` | 19 | Employees, departments, attendance, payroll (Nepal tax), leave, overtime, salary structures, benefits/deductions, performance, training, shift exchange, recruitment, grievances, disciplinary actions, documents | ✅ |
| 9 | **Staff Portal** | `staff/` | 9 | Staff dashboard, shifts, scheduling, announcements, communication, documents, attendance, performance | ✅ |
| 10 | **Accounting** | `accounting/` | 20 | Chart of accounts, journals, vouchers, P&L/balance sheet/trial balance/cash flow, periods, reconciliation, budget, cost centers, invoices, VAT returns, TDS, bank accounts, AR/AP aging, Nepal compliance | ✅ |
| 11 | **Nepal ERP** | `nepal-erp/` | 7 | IRD compliance suite: overview (CBMS/FY/VAT position/audit), CBMS sync + IRD response codes, VAT registers (sales/purchase/returns + VAT return) with **IRD-compliant invoice cancellation** (mandatory reason, audit-logged, paid→credit-note guard), income-tax calculator + payroll preview, Labour Act 2074 leave entitlements + BS holidays, compliance audit log | ✅ |
| 12 | **Inventory** | `inventory/` | 8 | Stock dashboard, levels, movements, GRN, recipes, vendors, requisitions, POs | ✅ |
| 13 | **Maintenance** | `maintenance/` | 3 | Work orders, fixed assets & depreciation, disposals | ✅ |
| 14 | **Revenue** | `revenue/` | 4 | Demand calendar, pricing rules, rate intelligence, rate plans | ✅ |
| 15 | **Channel Manager** | `channel-manager/` | 3 | OTA channels (Booking.com, Expedia), channel bookings | ✅ |
| 16 | **Admin** | `admin/` | 18 | User management, roles & permissions, feature flags, API keys, webhooks, audit log, security, cache, database management, backup/restore, import/export, email, integrations (Drive), system config & logs, licenses | ✅ |
| 17 | **Profile** | `profile/` | 1 | Avatar upload, personal info, password change | ✅ |
| 18 | **Help** | `help/` | 7 | Getting started, shortcuts, manual, FAQ, contact support, help dialog | Static content |
| 19 | **Settings** | `settings/` | 2 | SettingsModule + NepalStandardsTab: Property, Tax, Policies, Payments, Display, Locale, Security, Backup, Notifications, Integrations | ✅ |

**All data views use real backend API data via `useQuery` + `apiFetch()`. Zero mock/hardcoded data.**

---

## 7. KEY ARCHITECTURE PATTERNS

### 7.1 Navigation System
- **Single-page app**: All modules render at `/` route via `src/app/page.tsx`
- **Auth gate**: `page.tsx` checks `useAuthStore.isAuthenticated` → shows `LoginPage` or `AppShell`
- **Module router**: `AppShell` reads `useNavigationStore.activeModule` → renders corresponding `*Module.tsx`
- **Sidebar-tab linking**: Bidirectional sync between sidebar items and in-module `<Tabs>` via `navigateTo(moduleId, subModuleId)`
- **`navigateTo`**: Sets `activeModule`, `activeSubModule`, and auto-expands sidebar parent

### 7.2 Data Fetching
- **API helper**: `src/lib/api.ts` → `apiFetch(path, options)` wrapper around native `fetch`
- **Query keys**: `src/lib/queryKeys.ts` → centralized `qk` factory object
- **Pattern**: Every view uses `useQuery({ queryKey: qk.xxx(), queryFn: () => apiFetch('/api/xxx') })`
- **Stale time**: 30 seconds, 1 retry on error

### 7.3 Cross-Module Cache Invalidation (7 helpers in queryKeys.ts)
| Helper | When to Call | What It Invalidates |
|--------|-------------|-------------------|
| `invalidate.afterCheckIn(qc)` | After guest check-in | rooms, roomsBoard, roomsTypes, roomsAll, roomsCalendar, roomsVacant, vacantRooms, reservations, arrivals, inHouse, departures, dashboard, frontDeskDashboard, guests |
| `invalidate.afterCheckout(qc)` | After guest check-out | Same as check-in + folios |
| `invalidate.afterReservationChange(qc)` | After CRUD on reservation | rooms (all variants), reservations, arrivals, departures, inHouse, dashboards, guests |
| `invalidate.afterFolioChange(qc, guestId?)` | After charge/payment/void | folios, inHouse, departures, dashboards, guestLedger (if guestId), guestFolios (if guestId) |
| `invalidate.afterRoomTransfer(qc)` | After room transfer | rooms (all), reservations, inHouse, dashboards, roomMoves |
| `invalidate.afterAudit(qc)` | After night audit/day close | rooms (all), reservations, folios, inHouse, arrivals, departures, dashboards, operations, guests |
| `invalidate.afterRoomStatusChange(qc)` | After HK status change | rooms (all), dashboards, housekeeping |
| `invalidate.afterFolioCharge(qc)` | After POS charge to room | folios, inHouse, departures, dashboards |

### 7.4 State Management (7 Zustand stores in src/lib/store.ts)
| Store | Persist? | Purpose |
|-------|----------|---------|
| `useAuthStore` | ✅ localStorage `meridian-auth` | User auth state, token, login/logout/updateUser |
| `usePropertyStore` | ✅ localStorage `meridian-property` | Active property + property list (3 hotels) |
| `usePreferencesStore` | ✅ localStorage `meridian-preferences` | User preferences (language, currency, timezone, Nepali standards) |
| `useSettingsStore` | ✅ localStorage `meridian-settings` | System settings (tax, policies, payments, business hours, etc.) with backend sync |
| `useNavigationStore` | ❌ | Active module, sub-module, expanded sidebar items, search open |
| `useFrontDeskContextStore` | ❌ | Check-in session, prefill reservation ID, new reservation flag |
| `useFolioContextStore` | ❌ | Folio context (reservationId, guestName, roomNumber) passed from InHouse → Folio |
| `useGuestLedgerContextStore` | ❌ | Guest ledger context passed from any module → Guest Ledger |
| `useReservationContextStore` | ❌ | Reservation context for cross-module navigation |
| `useFrontDeskTabsStore` | ✅ localStorage `meridian-fd-tabs` | Disabled/enabled Front Desk sub-tabs |

### 7.5 Sidebar Navigation (NAV_ITEMS in src/lib/navigation.ts)
17 top-level items. Items with `children[]` are expandable in sidebar. Each child links to a sub-module tab within the parent module. `EXTRA_SUB_MODULE_LABELS` maps internal sub-module IDs that aren't in the sidebar (e.g., `check-in-process`, `guest-ledger`, `rate-posting`, `settlement`).

---

## 8. NEPAL-SPECIFIC FEATURES

- **Bikram Sambat Calendar**: Full BS ↔ AD conversion (years 2070–2090) in `src/lib/nepali-calendar.ts`
- **Dual Calendar Component**: `DualCalendar` in shared/ shows both AD and BS dates
- **NPR Currency**: Formatted throughout with `formatNPR()` in `src/lib/format.ts`
- **Tax Rules**: 13% VAT, 10% service charge, NPR 500 tourism fee
- **Business Rules**: 2PM check-in / 11AM check-out, 11PM night audit
- **RoomTypeBedBadge**: Format `"TYPE #BedName +pax"` (e.g., `"DLX #King +2"`)
- **Nepali Standards Config**: Dual calendar, holiday alerts, auto tax rules, foreign guest registration, tourism fee

---

## 9. SHARED COMPONENTS (22 items in src/components/shared/)

| Component | File | Purpose |
|-----------|------|---------|
| `SettingsDialog` | `SettingsDialog.tsx` | Comprehensive settings modal (10 sections) |
| `RoomTypeBedBadge` | `room-type-bed-badge.tsx` | Room type + bed config badge with pax count |
| `DualCalendar` | `dual-calendar.tsx` | AD + BS side-by-side calendar date picker |
| `StatusBadge` | `status-badge.tsx` | Colored status badges with variants |
| `StepIndicator` | `step-indicator.tsx` | Multi-step wizard progress indicator |
| `KeyboardShortcutsDialog` | `keyboard-shortcuts-dialog.tsx` | Keyboard shortcut reference modal |
| `HelpSupportDialog` | `help-support-dialog.tsx` | In-app help dialog |
| `Illustrations` | `illustrations.tsx` | SVG illustrations for empty states |
| `EmptyState` / `ErrorState` / `LoadingState` | `empty-state.tsx`, `error-state.tsx`, `loading-state.tsx` + `states/` | 10-state UX system primitives |
| `NetworkStatusManager` / `network-status-banner` | `network-status-*.tsx` | Offline + slow-network global banners, auto refetch |
| `SessionExpiredDialog` | `session-expired` (in `states/`) | Fired by lib/api.ts on final 401 |
| `StaleBundleRecovery` | `stale-bundle-recovery.tsx` | Auto-reload on chunk-load failures |
| `NotificationBell` | `notification-bell.tsx` | Header notification center |
| `PropertySelectorDialog` | `property-selector-dialog.tsx` | Multi-property switcher |
| `PropertyWelcomeOverlay` | `PropertyWelcomeOverlay.tsx` | Property welcome overlay |
| `AvatarPicker` | `avatar-picker.tsx` | Avatar selection with upload |
| `TruncatedCell` | `truncated-cell.tsx` | Table cell truncation (sm/md/lg/xl/2xl/full) |

---

## 10. HOUSEKEEPING BOARD VIEW — DETAILED STATE

**File:** `src/components/modules/housekeeping/TaskBoardView.tsx` (~1045 lines)

### View Modes
- **Board (Table)** — DEFAULT: Full table with filters, selection, bulk actions
- **Kanban**: 5 columns (Pending, In Progress, Cleaned, Inspected, Failed)
- **Attendant**: Cards grouped by attendant name

### Table View Columns
1. ⋮ Action Menu (DropdownMenu: View Details, Start Cleaning, Mark Cleaned, Mark Inspected, Reset to Pending, Set Rush Priority)
2. ☐ Checkbox (row selection)
3. Room (room number + floor)
4. Room Type (RoomTypeBedBadge)
5. HK Status (colored badge)
6. Priority (colored dot + label)
7. Floor
8. Reservation (colored status badge: occupied/vacant/due_in/confirmed)
9. Comments (shows `taskNotes` only, not guest special requests)

### Table View Features
- **7 Filters**: Search (debounced), Room (text popover), Room Type (dropdown), HK Status (dropdown), Priority (dropdown), Floor (dropdown), Reservation (dropdown)
- **Sticky Header**: `bg-card` solid background, `sticky top-0 z-10`
- **Row Selection**: Checkbox per row, select-all in header checkbox
- **Bulk Action Bar** (appears when 2+ rows selected): Start Cleaning, Mark Cleaned, Mark Inspected, Set Rush, Reset to Pending (ArrowUpCircle), Mark Failed (XCircle, red), Deselect All
- **Alternating row backgrounds** for readability

### APIs
- Table data: `GET /api/housekeeping/rooms?hkStatus=&priority=&floor=&search=`
- Kanban data: `GET /api/housekeeping`
- Status changes: `POST /api/housekeeping { id, action: 'update-task-status', status }`

---

## 11. FRONT DESK MODULE — DETAILED STATE (LARGEST MODULE)

**23 component files, 18+ sub-views**

### Sub-Views (tab order)
1. **Dashboard** — Today's KPIs, arrivals/departures/occupancy summary
2. **New Reservation** — Full reservation creation form
3. **Reservations** — Table with search, filter, detail dialog
4. **Check-In** — Tab bar with: Find Reservation (dual-column layout), Direct Walk-in
5. **Arrivals** — Today's expected arrivals list
6. **In-House Guests** — Current guests with folio quick-view
7. **Departures** — Today's departures + overdue (red OVERDUE badge), receipt printing, late checkout surcharge
8. **Guest Folio** — Transaction list, add charge, record payment, void, split folio dialog
9. **Calendar** — Monthly/weekly calendar with room color coding
10. **Reports** — Arrivals/departures/in-house summary tables
11. **Settlement** — Outstanding balances, individual + batch settlement, multi-folio support
12. **Guest Ledger** — Historical guest financial records
13. **Room Rate Posting** — Daily rate posting with bulk post capability
14. **Waitlist** — Waitlist management
15. **Wake-Up Calls** — Scheduled wake-up calls
16. **Guest Directory** — In-house guest directory (was mock, now API)
17. **Quick Search** — Global search across rooms/reservations/guests

### Notable Features
- **Check-In Wizard**: 3-step process (Guest Info → Stay Details → Room Assignment)
- **Dual-Column Layout**: Left = search/arrivals list, Right = reservation detail card with stay calendar
- **Stay Calendar**: Mini calendar showing check-in (green), stay (teal), check-out (red) days
- **Split Folio**: Dialog to move transactions to Company/Complimentary/Master folio
- **Receipt Printing**: `window.open()` with formatted HTML receipt
- **Overdue Departures**: Red badge, red row highlighting, fetched alongside today's departures
- **Neon Button Glow**: CSS classes `btn-neon`, `btn-neon-red`, `btn-neon-green`, `btn-neon-amber`
- **Hamburger Menus**: DropdownMenu with Refresh Data, Export CSV, Print List, Toggle Compact View
- **Checkbox Selection**: Select-all, floating action bar on Departures and Settlement

---

## 12. DEMO DATA

- **Property**: Meridian Hotel, Kathmandu, 4-star, 48 rooms, 4 floors
- **Room Types**: Standard (STD), Deluxe (DLX), Deluxe Pool View (DPV), Premium Suite (PSU), Presidential Suite (PRS)
- **Reservations**: 38 total (18 checked-in, 20 confirmed), dates around July 1, 2026
- **Employees**: Demo staff records with departments
- **POS**: 6 outlets with menu items (Restaurant, Bar, Spa, Business Center, Room Service, Pool Bar)
- **Auth**: Default login `admin@meridian.com` / `admin123` (see seed-auth.ts)

---

## 13. DEPLOYMENT & PROCESS MANAGEMENT

- **Dev**: `bun run dev` → port 3000 (Next.js Turbopack)
- **Gateway**: Caddy reverse proxy (Caddyfile) — single port exposure, `XTransformPort` query param for mini-services
- **Process Scripts**: `auto-restart.sh`, `keepalive.sh`, `watchdog.sh`, `start.sh`, `serve.mjs`
- **Mini-service**: `mini-services/realtime-service/` (Socket.io on port 3004, currently disabled)
- **WebSocket Rule**: Always use `io("/?XTransformPort=3004")` — never absolute URLs with ports
- **API Rule**: Always relative paths, use `XTransformPort` query param for cross-service requests

---

## 14. IMPORTANT FILE INDEX

| File | Lines | Purpose |
|------|-------|---------|
| `src/app/page.tsx` | 36 | Auth gate + module router |
| `src/lib/store.ts` | 603 | All 7+ Zustand stores |
| `src/lib/navigation.ts` | 241 | NAV_ITEMS + EXTRA_SUB_MODULE_LABELS |
| `src/lib/queryKeys.ts` | 196 | Query key factory + 8 invalidation helpers |
| `src/lib/api.ts` | — | `apiFetch()` wrapper |
| `src/lib/db.ts` | — | Prisma client singleton |
| `src/lib/format.ts` | — | formatNPR(), getBedTypeName(), toDateOnly() |
| `src/lib/nepali-calendar.ts` | — | BS ↔ AD conversion |
| `src/lib/nepali-rules.ts` | — | Nepal-specific business rules |
| `src/lib/room-conflict.ts` | — | Room availability conflict checker |
| `src/lib/broadcast.ts` | — | Real-time broadcast helper |
| `src/lib/sort-csv.ts` | — | CSV export sorting |
| `src/lib/fetch-retry.ts` | — | Retry logic for fetch |
| `src/lib/utils.ts` | — | `cn()` utility |
| `src/components/layout/sidebar-nav.tsx` | — | Full sidebar with collapsible nav, property switcher, user profile |
| `src/components/layout/app-shell.tsx` | — | Main layout shell with sidebar + content area |
| `src/components/layout/header.tsx` | — | Top header with search, notifications, profile |
| `prisma/schema.prisma` | ~900 | 42 data models |
| `prisma/seed.ts` | ~777 | Demo data seeder |
| `src/app/globals.css` | — | Tailwind v4 config + CSS variables + neon glow classes |
| `README.md` | — | Comprehensive project documentation |

---

## 15. CODING CONVENTIONS & RULES

1. **Single Route**: Only `/` is user-visible. No other routes. `page.tsx` is the module router.
2. **API Routes**: Always route handlers in `src/app/api/`. Client calls via `apiFetch()`. Never use server actions.
3. **Components**: shadcn/ui first. Custom in `shared/`. Module views in `modules/`.
4. **State**: Zustand for client state, TanStack Query for server state. Never mix.
5. **Styling**: Tailwind CSS classes only. No inline styles. Use `cn()` for conditional classes.
6. **Icons**: Lucide React only. No other icon libraries.
7. **No indigo/blue** unless explicitly requested.
8. **Responsive**: Mobile-first, `sm:`, `md:`, `lg:` breakpoints.
9. **Sticky Footer**: `min-h-screen flex flex-col` + `mt-auto` on footer.
10. **Dark Mode**: Supported via `next-themes` with `class` strategy.
11. **Lint**: Must pass `bun run lint` with 0 errors, 0 warnings.
12. **No `bun run build`** — only `bun run dev`.
13. **Port**: Next.js always on 3000. No other ports for main app.
14. **Gateway**: Caddy handles port routing. Mini-services use `XTransformPort` query param.
15. **AI SDK**: The in-app AI assistant and `z-ai-web-dev-sdk` were removed — no AI SDK ships with the app.
16. **Diffs Only**: When modifying existing files, use targeted edits, never full rewrites.
17. **WORKLOG**: Every agent must read/append to `worklog.md` using the Task ID format.

---

## 16. RECENT WORKLOG SUMMARY (from worklog.md)

### Task 5a: RoomTypeBedBadge to All Front-Desk Views
- Added to InHouseView (5 locations), DeparturesView (6), CheckInView (4), ReportsView (3), ReservationCalendarView (1)
- Format: "DLX #King +2" (type shortcut + hash + bed name + pax in red)

### Task 5b: Settlement Page
- Created SettlementView.tsx with outstanding balances, payment processing
- 18 guests with NPR 692,292 total outstanding
- Multi-folio support: folio selector when >1 folio exists

### Task 5c: bedConfig API Fix
- Added `bedConfig: true` to room type select in 6 API route files (10 locations)
- API now returns real bed config data

### Task 6b-6c: Mock Data Audit + Fix
- Audited 18 front-desk views: 17/18 already used API, GuestDirectoryView had mock data
- Fixed GuestDirectoryView: replaced 12 hardcoded guests with API query

### fix-functions: Fix All Non-Functional Features
- Fixed DB dates to current period (July 2026)
- Fixed SettlementView API calls (404 → 200)
- Fixed DeparturesView payment mutation field names
- Fixed DeparturesView late checkout surcharge (wrong endpoint)
- Added overdue departures with red OVERDUE badge
- Fixed null room crash in departures
- Implemented real receipt printing via `window.open()`
- Added neon button glow CSS classes
- Added hamburger menus + checkboxes to Departures/Settlement

### Task 7: Split Folio Feature
- Created `POST /api/folio/[id]/split` API
- FolioView: Full split dialog with transaction selection, type picker, amount preview
- SettlementView: Multi-folio aggregation and settlement
- Fixed scope bug (Split Folio button in child component couldn't access parent state)

### Task 6: Check-In Page Dual-Column Layout
- Removed `max-w-2xl` constraint
- Find Reservation mode: Left (48%) search + results, Right (52%) detail card
- Added mini Stay Calendar to both Find Reservation and Direct Walk-in modes

### Task 13: Cross-Module Cache Invalidation
- Added 3 qk entries: housekeeping, pos, channelBookings
- Added 2 invalidation helpers: afterRoomStatusChange, afterFolioCharge
- InspectionView: Approve/Reject now invalidates rooms/dashboards/HK
- Restaurant PostToRoomDialog: Posts real folio charges + invalidates
- BusinessCenter EndRentalDialog: Posts real folio charges + invalidates
- Added `charge_to_room` action to POS API route

### Task 7 (HK Board Rewrite)
- Created `GET /api/housekeeping/rooms` API endpoint
- Rewrote TaskBoardView.tsx with 3 view modes (Board/Kanban/Attendant)
- Board view: 7 filter types, checkbox selection, bulk actions, colored badges

### Housekeeping Board View Fixes (commit 4f9a5ac)
- Sticky header: Changed to solid `bg-card` background
- Column reorder: Added empty header before checkbox, moved RowActionMenu before checkbox in rows
- Comments: Shows only `taskNotes`, not guest special requests
- Bulk actions: Added "Reset to Pending" (ArrowUpCircle) and "Mark Failed" (XCircle, red) buttons
- Room filter: Text search popover
- Reservation filter: Dropdown filter
- Removed summary chart

---

## 17. KNOWN ISSUES / AREAS FOR IMPROVEMENT

1. **Real-time service disabled**: Socket.io mini-service on port 3004 exists but is not started/enabled
2. **No print for all views**: Receipt printing only in Departures; other views lack print support
3. **Some views may lack full CRUD**: Many views have table display + create dialog but may not have full edit/delete flows
4. **No role-based access control**: Auth system exists but UI doesn't enforce role-based visibility
5. **No multi-language**: i18n not implemented (only English)
6. **Calendar view**: Complex but may have edge cases with month boundaries
7. **No automated tests**: Zero test files (by design per project rules)
8. **Tool-results cleanup**: `tool-results/` directory has many cached file reads that could be cleaned
9. **Upload directory**: `upload/` directory has many screenshot files from browser verification
10. **Root-level screenshots**: Many `.png` files in project root from browser verification sessions

---

## 18. GIT & GITHUB

- **Repository**: `pappumahato98/Project-Neo`
- **Branch**: `main`
- **Latest Token**: `***REDACTED***`
- **Push Command**: `git add -A && git commit -m "message" && git push https://***REDACTED***@github.com/pappumahato98/Project-Neo.git main`
- **Note**: Previous token `ghp_xX5n...` was revoked (exposed in chat). Always use the latest token above.
- **Commit Style**: Conventional commits (feat:, fix:, docs:, etc.)

---

## 19. QUICK START FOR NEW SESSION

```bash
cd /home/z/my-project

# 1. Read this file first
cat PROJECT_STATE.md

# 2. Read worklog for latest changes
cat worklog.md

# 3. Start dev server (if not running)
bun run dev &

# 4. Check for lint errors
bun run lint

# 5. Verify in browser via agent-browser
# Navigate to / and test the feature
```

---

## 20. SESSION HANDOFF CHECKLIST

Before ending a session, ensure:
- [ ] All changes committed and pushed to GitHub
- [ ] `worklog.md` updated with Task ID, agent, work log, stage summary
- [ ] `PROJECT_STATE.md` updated with any new modules, APIs, or architecture changes
- [ ] `bun run lint` passes with 0 errors
- [ ] Browser verification completed for any UI changes
- [ ] No console errors in dev.log