# Project Worklog

---
Task ID: 0
Agent: Main Orchestrator
Task: Initial codebase exploration and planning

Work Log:
- Explored full project structure (Next.js 16 + TypeScript + Prisma + Zustand)
- Identified all 4 issues and their locations in codebase
- Read key files: page.tsx, header.tsx, store.ts, providers.tsx, ProfileModule.tsx, RoomBoard.tsx, activity-log route, login route
- Planned implementation strategy for all 4 issues

Stage Summary:
- Issue 1: Property switcher exists in header but missing in profile/settings modules
- Issue 2: Login creates SecurityEvent but not ActivityLog; Security tab needs device/info section
- Issue 3: Uses sessionStorage for property selection - needs localStorage + device fingerprint
- Issue 4: RoomBoard exists but needs "Create Room" dialog/button

## Task 5: Add Room Creation Dialog to RoomBoard

**Date**: $(date -u +"%Y-%m-%d %H:%M UTC")

### Changes Made

1. **RoomBoard.tsx** — Added room creation dialog:
   - Added imports: `useCallback`, `Plus` (lucide-react), `Dialog/DialogContent/DialogDescription/DialogFooter/DialogHeader/DialogTitle`, `Label`, `Input`, `toast` (sonner)
   - Added state: `createDialogOpen`, `creating`, `newRoom` (with fields: number, typeId, floor, wing, status, notes)
   - Added `handleCreateRoom` callback that POSTs to `/api/rooms` and refetches on success
   - Replaced the Legend Bar div with a flex row containing the legend bar + "Add Room" button (teal, Plus icon)
   - Added the Dialog component with form fields: Room Number (required), Room Type (select from roomTypes), Floor (number), Wing (optional), Initial Status (select), Notes (optional)
   - Added Cancel and Create Room buttons in DialogFooter with loading spinner
   - Added `useEffect` to listen for `room:create` custom event (from header button)
   - On success: toast notification, close dialog, reset form, refetch rooms data
   - On error: toast error notification

2. **RoomManagementModule.tsx** — Added "Add Room" button in header:
   - Added `Plus` to lucide-react imports
   - Added teal "Add Room" button before "View Calendar" button
   - Button dispatches `room:create` custom event which RoomBoard listens for to open the dialog

3. **API**: Confirmed `/api/rooms` POST endpoint already exists and supports all required fields (number, typeId, status, floor, wing, notes)

### Design Notes
- Consistent teal color theme (bg-teal-600 hover:bg-teal-700) for room actions
- Dialog resets form state on close
- Room Type dropdown populated from API data (roomTypes)
- Status dropdown shows applicable initial statuses only (vacant_clean, vacant_dirty, out_of_order, out_of_inventory)
- Custom event pattern used to bridge parent module header button to child component dialog state

---

## Task 2 — Property Switcher in Profile/Settings + localStorage Device Fingerprint

**Date:** 2025-07-24

### Issue 3: Skip "Select Property" popup on re-login from same device

**File:** `src/app/page.tsx`

- Replaced `sessionStorage('meridian-property-selected')` with `localStorage` keyed by `meridian-prop-sel:${userId}:${fingerprint}`
- Added `getDeviceFingerprint()` function — hashes `navigator.userAgent | screen.width | screen.height` into a base-36 string
- Added `getPropertySelectedKey(userId)` to build the composite key
- `propertySelected` state now reads from the user/device-specific localStorage key on init
- `handlePropertySelected()` writes to the user/device-specific localStorage key
- Logout effect: only resets `propertySelected` state to `false`, does NOT clear localStorage (so re-login from same device skips the popup)
- Added `useEffect` that re-evaluates `propertySelected` when `isAuthenticated` or `user?.id` changes (handles different user logging in on same device)

### Issue 1: Property Switcher in Profile Module

**File:** `src/components/modules/profile/ProfileModule.tsx`

- Added `usePropertyStore` (activeProperty, properties, canSwitchProperty, setActiveProperty) and `useSettingsStore` (saveToBackend) to `SecurityTab`
- Added `handlePropertySwitch()` that calls `setActiveProperty()` + `saveToBackend()` + `toast.success()`
- Added "Property Access" card at the TOP of the Security tab (before Change Password)
  - Shows current active property name, city, code with Building2 icon and "Active" badge
  - Shows Select dropdown to switch properties when `canSwitchProperty && properties.length > 1`
  - Only renders when `canSwitchProperty` is true

### Issue 1: Property Switcher in Settings Module

**File:** `src/components/modules/settings/SettingsModule.tsx`

- Added `properties`, `canSwitchProperty`, `setActiveProperty` to the `usePropertyStore()` destructuring in `GeneralTab`
- Added `handlePropertySwitch()` (same logic as Profile)
- Added "Switch Property" card at the TOP of the General tab (before Property Information card)
  - Shows current active property with "Active" badge
  - Shows Select dropdown to switch properties (includes city in option text)
  - Only renders when `canSwitchProperty && properties.length > 1`

### Lint Results
- 0 errors, 17 warnings (all pre-existing `@typescript-eslint/no-explicit-any` warnings + 1 pre-existing `react-hooks/exhaustive-deps` warning)
- No new lint issues introduced

## Task 3: Fix user audit logs to show real data

### Problem 1 Fix: Login creates ActivityLog entries
- **File**: `src/app/api/auth/login/route.ts`
- Added `db.activityLog.create()` call after the `logSecurityEvent()` call (inside the `if (!usedFallback)` block)
- The activity log records: userId, userName, action='Login', module='Auth', details, ipAddress, and propertyId (looked up from first active property)
- Wrapped in try/catch to avoid failing the login if logging fails

### Problem 2 Fix: Security tab shows real data instead of "Not tracked"
- **New file**: `src/app/api/auth/sessions/route.ts`
  - GET endpoint that requires auth
  - Returns: `sessions` (active refresh tokens), `securityEvents` (recent security events), `loginHistory` (recent login activity logs)
  - Handles pool timeout errors

- **File**: `src/components/modules/profile/ProfileModule.tsx`
  - Added `useQuery` for `/api/auth/sessions` with 60s refetch interval
  - Derived `sessions`, `securityEvents`, `loginHistory`, `previousLogin`, `lastLoginIp` from the query data
  - **Active Sessions card**: Replaced hardcoded "Current Session" with dynamic session list from API, parsing user-agent for browser/OS, showing IP and timestamp, with "Current" badge on first session
  - **Login Information card**: Replaced "Not tracked" with real `previousLogin` timestamp and `lastLoginIp` from login history; updated description to "Recent login activity and device information"
  - **New Security Events card**: Added after Login Information, showing a scrollable table of security events with date, event type badge (color-coded: green for auth_success, red for auth_failure), level badge (color-coded: red for critical, amber for warning), and IP address

---
Task ID: 7
Agent: Main Orchestrator
Task: Final stability check and GitHub push

Work Log:
- Ran lint: 0 errors, 130 pre-existing warnings
- Dev server compiled successfully (GET / 200 in 13s)
- Server process dies due to sandbox OOM - not a code issue
- Committed all changes with descriptive message
- Resolved rebase conflict with worklog.md
- Pushed to GitHub: main branch (7e39fd9)

Stage Summary:
- All 4 features implemented and pushed to GitHub
- Repository: https://github.com/pappumahato98/Project-Neo.git
- Commit: 7e39fd9
- 8 files changed, 633 insertions, 33 deletions

## Task 8: Room Types CRUD Implementation

**Date**: 2025-03-05
**Agent**: main

### Summary
Implemented full CRUD for Room Types — created API endpoints and updated the UI from read-only to fully interactive with create, edit, and delete capabilities.

### Files Created
1. **`/home/z/my-project/src/app/api/room-types/route.ts`** — GET (list all room types with room counts & active rate plans) and POST (create new room type) endpoints. Uses property-scoped queries, cache layer (`getOrSet` + `afterMutation`), and auth guard.
2. **`/home/z/my-project/src/app/api/room-types/[id]/route.ts`** — PATCH (update room type with allowed-fields whitelist) and DELETE (with guard: cannot delete if rooms are assigned) endpoints.

### Files Modified
1. **`/home/z/my-project/src/components/modules/rooms/RoomTypesView.tsx`** — Complete rewrite:
   - Changed data fetching from `/api/rooms` (which returns full room board data) to dedicated `/api/room-types` endpoint
   - Added "Add Room Type" button in header (teal themed)
   - Created `RoomTypeFormDialog` component with fields: name, code, bedConfig (dropdown), baseOccupancy, maxOccupancy, areaSqFt, view, amenities (comma-separated with live preview badges)
   - Added edit button (Pencil icon) on each card — visible on hover, opens form pre-filled
   - Added delete button (Trash2 icon) on each card — only shown when `roomCount === 0`, with AlertDialog confirmation
   - Added empty state when no room types exist
   - Uses `toast` from sonner for success/error notifications
   - Teal-themed submit buttons matching existing room management design
   - Refetches query + invalidates broader `['rooms']` queries on mutations

### API Patterns
- All endpoints use `requireAuth`, `resolvePropertyId` for multi-tenancy
- GET uses `getOrSet` cache (120s TTL, `propertyCacheKey('room-types:list', propertyId)`)
- Mutations call `afterMutation('rooms')` to invalidate room-related caches
- Pool timeout errors handled via `isPoolTimeoutError` + `poolTimeoutResponse`
- DELETE validates no rooms assigned before allowing deletion

### Lint Result
0 errors, 126 warnings (all pre-existing)

---

## Task IDs: 9, 10, 10b, 11
## Agent: Feature Implementer
## Date: 2026-10-01

### Summary
Implemented Edit Room, Delete Room, and Bulk Status Update features for the hotel PMS Room Management module.

### Changes Made

**Task 9 — Extend Room Edit API** (`src/app/api/rooms/[id]/route.ts`)
- Extended the PATCH handler to accept additional room detail fields: `number`, `typeId`, `floor`, `wing`, `view`
- Replaced the hardcoded `{ status, notes }` update data construction with a dynamic `allowedUpdateFields` loop
- Preserved all existing status transition validation, HK auto-task creation, and activity logging
- The `force` flag is now used only for validation, not stored in the DB

**Task 10 — Edit Room Form in RoomDetailDrawer** (`src/components/modules/rooms/RoomDetailDrawer.tsx`)
- Added Pencil icon button in the drawer header to enter edit mode
- Edit mode form includes: Room Number (Input), Room Type (Select with fetched room types), Floor (number Input), Wing (Input), View (Input), Notes (Textarea)
- Save button PATCHes to `/api/rooms/${room.id}` with the updated fields
- Cancel button returns to view mode
- On success, invalidates room queries and closes the drawer
- Added new imports: `Pencil`, `Check`, `X`, `Trash2` from lucide-react; `AlertDialog` components from shadcn/ui

**Task 10b — Delete Room Button in RoomDetailDrawer** (`src/components/modules/rooms/RoomDetailDrawer.tsx`)
- Added "Delete Room" button with Trash2 icon in the drawer footer area
- Uses AlertDialog from shadcn/ui for confirmation dialog
- On confirm, sends DELETE to `/api/rooms/${room.id}`
- On success, closes drawer, invalidates room queries, shows success toast
- Delete button only shown when room status is NOT `occupied` (prevents deleting rooms with active guests)
- Styled with red color theme for destructive action

**Task 11 — Bulk Room Status Update** 
- **API** (`src/app/api/rooms/status/route.ts`): Extended PUT handler to support both single `{ roomId, status }` and bulk `{ rooms: [{ roomId, status }] }` formats. Bulk updates processed in parallel with `Promise.all`. Each item validated independently, returning per-room success/failure results. Backward compatible for single updates.
- **UI** (`src/components/modules/rooms/RoomBoard.tsx`): 
  - Added "Select Mode" toggle button (ListChecks icon) in the toolbar
  - In select mode, room cards show checkboxes with teal styling when selected
  - "Select All" and "Clear Selection" buttons appear in select mode
  - Floating action bar at the bottom when rooms are selected, showing count, status selector, Clear and "Apply Status" buttons
  - Bulk update sends to `/api/rooms/status` PUT endpoint, shows success/warning toasts
  - After update, refetches data and exits select mode
  - Added imports: `Checkbox`, `ListChecks`, `XCircle`, `Loader2`, `CheckSquare`, `Square` from lucide-react

### Files Modified
- `src/app/api/rooms/[id]/route.ts`
- `src/app/api/rooms/status/route.ts`
- `src/components/modules/rooms/RoomDetailDrawer.tsx`
- `src/components/modules/rooms/RoomBoard.tsx`

---

## Task IDs: 12-14
## Agent: Feature Implementer
## Date: 2026-03-05

### Summary
Implemented 7 features: Restrictions Edit API, Edit UI for RestrictionsView, Export CSV for Profile Activity Log & Admin AuditLogView, fixed hardcoded profile values, removed dummy API key, and fixed tax example hardcode.

### Changes Made

**Task 12-1 — Restrictions Edit API** (`src/app/api/rooms/restrictions/[id]/route.ts`)
- Added PATCH handler to the existing route (which already had DELETE)
- PATCH accepts `restrictionType`, `value`, `reason` fields for update
- Validates restriction exists and belongs to the property
- Uses `withRetry` for DB resilience, `isPoolTimeoutError`/`poolTimeoutResponse` for pool timeout handling
- Calls `afterMutation('rooms')` for cache invalidation
- Added `maxDuration = 60` for serverless timeout

**Task 12-2 — Edit Dialog in RestrictionsView** (`src/components/modules/rooms/RestrictionsView.tsx`)
- Added `Pencil` icon import from lucide-react
- Modified `RestrictionCell` to accept `onEdit` callback; added a small edit button (Pencil icon) that appears on hover (absolute positioned, top-right)
- Changed cell from `<button>` to `<div>` with nested remove button and edit overlay button
- Created `EditRestrictionForm` component with fields: restrictionType (Select), value (number Input, shown for min_los/max_los), reason (Textarea) — all pre-filled from current values
- Added `editRestrictionMutation` using PATCH to `/api/rooms/restrictions/${id}`
- Added `editingRestriction` state and edit Dialog in the main component
- Updated summary text to mention hover-to-edit

**Task 12-3 — Export CSV in Profile Activity Log** (`src/components/modules/profile/ProfileModule.tsx`)
- Added `Download` icon import from lucide-react
- Added "Export" button next to the module filter Select in ActivityLogTab
- Generates CSV with headers: Date, Action, Module, Details, IP Address
- Uses `formatDateTime` for date formatting, proper CSV escaping (double-quote)
- Triggers browser download with filename `activity-log-YYYY-MM-DD.csv`
- Disabled when no logs, shows success toast on export

**Task 13-4 — Export CSV in Admin AuditLogView** (`src/components/modules/admin/AuditLogView.tsx`)
- Added `Download` icon import and `toast` from sonner
- Added "Export" button next to "Clear Filters" in the filter bar
- Generates CSV with headers: Timestamp, User, Action, Module, Details, Role
- Uses same locale string format as the table display
- Triggers browser download with filename `audit-log-YYYY-MM-DD.csv`
- Disabled when no logs

**Task 14-5 — Fix Hardcoded Profile Values** (`src/components/modules/profile/ProfileModule.tsx`)
- "Reporting To" no longer hardcoded as "General Manager" — now derived from user role: admin→CEO, gm→Director, manager→General Manager, supervisor→Manager, staff→Supervisor (fallback: General Manager)
- "Work Status" no longer always "Active" — checks `(user as any)?.active !== false`; shows Active (green) or Inactive (red) badge with appropriate icon

**Task 14-6 — Fix Dummy API Key** (`src/components/modules/admin/IntegrationsView.tsx`)
- Removed `defaultValue="sk_live_xxxxxxxxxxxxx"` from the API Key Input
- Changed to `defaultValue=""` so the field is empty by default, showing only the placeholder

**Task 14-7 — Fix Tax Example Hardcode** (`src/components/modules/settings/SettingsModule.tsx`)
- Replaced all hardcoded `5000` values with `1000` in the tax calculation preview
- Updated CardDescription from "Estimated total charges for a Rs. 5,000 room rate" to "Sample estimated total charges for a Rs. 1,000 room rate"
- Updated display from "Rs. 5,000.00" to "Rs. 1,000.00"
- All three calculation lines (VAT, Service Charge, Guest Total) now use 1000 instead of 5000

### Files Modified
- `src/app/api/rooms/restrictions/[id]/route.ts`
- `src/components/modules/rooms/RestrictionsView.tsx`
- `src/components/modules/profile/ProfileModule.tsx`
- `src/components/modules/admin/AuditLogView.tsx`
- `src/components/modules/admin/IntegrationsView.tsx`
- `src/components/modules/settings/SettingsModule.tsx`

---
Task ID: 2
Agent: crud-completer
Task: Add missing CRUD operations to existing API routes

Work Log:
- Created /src/app/api/housekeeping/[id]/route.ts — GET (single task), PATCH (update any HkTask fields: status, priority, assignedTo, inspectedBy, notes, taskType, estimatedMinutes, scheduledTime, completedTime; auto-sync room status; auto-set completedTime), DELETE (with property check)
- Created /src/app/api/vendors/[id]/route.ts — GET (single vendor), PATCH (update all vendor fields including lastOrderDate), DELETE (with property check)
- Modified /src/app/api/pos/[id]/route.ts — Added DELETE handler (prevents deleting active orders; void/close first)
- Modified /src/app/api/rooms/restrictions/route.ts — Added GET endpoint to list restrictions with filtering (roomTypeId, date, restrictionType), caching, and roomType include
- Created /src/app/api/loyalty/[id]/route.ts — GET (single transaction with guest), PATCH (update type, points, description, reference, createdBy), DELETE (with property check)
- Created /src/app/api/competitors/[id]/route.ts — GET (single rate), PATCH (update competitorName, roomType, date, rate, currency, source, occupancyPct), DELETE (with property check)
- Created /src/app/api/schedules/[id]/route.ts — GET (single assignment with employee), PATCH (update shiftType, date), DELETE (with property check)
- Created /src/app/api/recruitment/[id]/route.ts — GET (single posting with applications), PATCH (update all posting fields with status logic), DELETE (with property check)
- Created /src/app/api/recruitment/applications/[id]/route.ts — GET (single application with posting), PATCH (update all fields with posting counter logic on status change), DELETE (with property check)

Stage Summary:
- Added [id] routes for 7 models: HkTask, Vendor, LoyaltyTransaction, CompetitorRate, ShiftAssignment, JobPosting, JobApplication
- Added DELETE to existing POS [id] route
- Added GET to room restrictions base route
- All routes follow existing project patterns: requireAuth, resolvePropertyId, cachedJson/cachedError, broadcastEvent, afterMutation, isPoolTimeoutError/poolTimeoutResponse
- Next.js 16 param style used: `{ params: Promise<{ id: string }> }` with `const { id } = await params`
- Lint result: 0 errors, 130 warnings (all pre-existing)

---
Task ID: 3
Agent: delete-operations-adder
Task: Add missing DELETE operations to existing API routes

Work Log:
- Read all 17 existing list route files to determine Prisma model names and patterns
- Confirmed none of the [id] sub-routes existed yet (all needed creation)
- Created /src/app/api/budget/[id]/route.ts (GET, PATCH, DELETE) — model: budget, cache: accounting
- Created /src/app/api/requisitions/[id]/route.ts (GET, PATCH, DELETE) — model: requisition
- Created /src/app/api/attendance/[id]/route.ts (GET, PATCH, DELETE) — model: attendance, cache: attendance
- Created /src/app/api/payroll/[id]/route.ts (GET, PATCH, DELETE) — model: payroll, auth: admin/gm, cache: hr
- Created /src/app/api/leave/[id]/route.ts (GET, PATCH, DELETE) — model: leaveRequest, cache: hr
- Created /src/app/api/performance/[id]/route.ts (GET, PATCH, DELETE) — model: performanceReview, cache: hr
- Created /src/app/api/training/[id]/route.ts (GET, PATCH, DELETE) — model: trainingSession (include enrollments), cache: hr
- Created /src/app/api/shift-exchange/[id]/route.ts (GET, PATCH, DELETE) — model: shiftExchange, cache: hr
- Created /src/app/api/overtime/[id]/route.ts (GET, PATCH, DELETE) — model: overtimeEntry, auth: admin/gm/manager, withRetry, cache: hr
- Created /src/app/api/fixed-assets/[id]/route.ts (GET, PATCH, DELETE) — model: fixedAsset, auth: admin/gm/manager, withRetry, cache: maintenance
- Created /src/app/api/bank-accounts/[id]/route.ts (GET, PATCH, DELETE) — model: bankAccount (include transactions), auth: admin/gm/manager, withRetry, cache: accounting
- Created /src/app/api/profit-centers/[id]/route.ts (GET, PATCH, DELETE) — model: profitCenter, auth: admin/gm/manager, withRetry, cache: accounting
- Created /src/app/api/periods/[id]/route.ts (GET, PATCH, DELETE) — model: accountingPeriod, cache: accounting
- Created /src/app/api/reconciliation/[id]/route.ts (GET, PATCH, DELETE) — model: reconciliation, cache: accounting
- Created /src/app/api/assets/[id]/route.ts (GET, PATCH, DELETE) — model: asset (maintenance assets)
- Created /src/app/api/inventory/grn/[id]/route.ts (GET, PATCH, DELETE) — model: goodsReceivedNote (include PO+lines), auth: admin/gm/manager, cache: inventory
- Created /src/app/api/fixed-assets/depreciation/[id]/route.ts (GET, PATCH, DELETE) — model: depreciationEntry (include asset), auth: admin/gm/manager, withRetry, cache: maintenance
- Ran eslint on all 17 new files: 0 errors

Stage Summary:
- Added [id] routes with GET, PATCH, DELETE for 17 models
- All routes follow existing patterns: requireAuth, caching (afterMutation), broadcastEvent, isPoolTimeoutError/poolTimeoutResponse
- Next.js 16 style params: { params: Promise<{ id: string }> } with const { id } = await params
- Auth restrictions match parent routes (e.g., payroll uses admin/gm, overtime uses admin/gm/manager)
- withRetry used for models that use it in parent routes (overtimeEntry, fixedAsset, bankAccount, profitCenter, depreciationEntry)
- Lint: 0 errors on all new files

---
Task ID: 1
Agent: api-routes-creator
Task: Create API routes for models with no existing API (RatePlan, DailyRate, Outlet, MenuItem, SalaryStructure, BankTransaction, BankTransfer, SecurityEvent, AssetDisposal, LostFound)

Work Log:
- Created /src/app/api/rate-plans/route.ts (GET with active/channel/roomTypeId filters, POST)
- Created /src/app/api/rate-plans/[id]/route.ts (GET, PATCH with allowedFields whitelist, DELETE)
- Created /src/app/api/rate-plans/daily-rates/route.ts (GET with ratePlanId/dateFrom/dateTo filters, POST)
- Created /src/app/api/rate-plans/daily-rates/[id]/route.ts (GET, PATCH with date conversion, DELETE)
- Created /src/app/api/outlets/route.ts (GET with type/active filters, POST)
- Created /src/app/api/outlets/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/outlets/menu-items/route.ts (GET with outletId/category/available filters, POST)
- Created /src/app/api/outlets/menu-items/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/salary-structures/route.ts (GET with employeeId/payFrequency filters, POST)
- Created /src/app/api/salary-structures/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/bank-accounts/transactions/route.ts (GET with bankAccountId/type/status/date filters, POST)
- Created /src/app/api/bank-accounts/transactions/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/bank-accounts/transfers/route.ts (GET with fromAccountId/toAccountId/status/date filters, POST)
- Created /src/app/api/bank-accounts/transfers/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/security-events/route.ts (GET with type/level/userId/limit filters, POST - global, no propertyId)
- Created /src/app/api/fixed-assets/disposals/route.ts (GET with assetId filter, POST)
- Created /src/app/api/fixed-assets/disposals/[id]/route.ts (GET, PATCH, DELETE)
- Created /src/app/api/lost-found/route.ts (GET with status/category/roomId filters, POST with date handling)
- Created /src/app/api/lost-found/[id]/route.ts (GET, PATCH with foundDate/claimDate conversion, DELETE)

Stage Summary:
- Created 19 new API route files covering 10 previously missing models
- All routes follow existing patterns with requireAuth, propertyId, caching, broadcastEvent
- SecurityEvent route is global (no propertyId filter) per model design
- Next.js 16 param style used: `{ params: Promise<{ id: string }> }` with `const { id } = await params`
- PATCH routes use allowedFields whitelist pattern for safe updates
- TypeScript type check: 0 new errors in created files

---
Task ID: 3
Agent: property-switcher-fix
Task: Fix property switcher visibility, add re-trigger mechanism, IP-based skip, settings integration

Work Log:
- Added "Switch Property…" menu item in header UserMenu dropdown that dispatches 'property:switch' custom event (header.tsx)
- Renamed existing property sub-menu from "Switch Property" to "Quick Switch" to distinguish from the full property selector
- Added 'property:switch' event listener in page.tsx that clears localStorage key and sets propertySelected to false, re-showing PropertySelectorDialog
- Created /api/auth/property-preference API endpoint (GET + POST) for IP-based property preference tracking
- Modified login API to return lastPropertyIdFromIp in response (looks up last 'PropertySelected' activity log for user+IP)
- Updated PropertySelectorDialog to check IP preference on mount and save preference on continue (calls /api/auth/property-preference)
- Added "Switch…" button in Settings General tab property switcher card that also dispatches 'property:switch' event
- Fixed canSwitchProperty initialization by adding syncFromBackend call in providers.tsx auth state change handler

Stage Summary:
- Property switcher now accessible from header UserMenu dropdown (both quick switch sub-menu and full selector trigger)
- Custom event 'property:switch' clears localStorage and re-shows the property selector popup
- IP-based tracking via /api/auth/property-preference helps auto-select property on re-login from same network
- Login API returns lastPropertyIdFromIp for frontend to use
- Settings has "Switch…" button alongside the dropdown for re-triggering property selector
- canSwitchProperty is properly initialized on login via syncFromBackend call
- Lint: 0 errors, 130 warnings (all pre-existing)

---
Task ID: 2
Agent: profile-tabs-restructure
Task: Restructure Profile tabs - split Security into Security + Devices & Sessions + Security Events, move Activity Log up

Work Log:
- Split SecurityTab into 3 separate tabs
- Created DevicesSessionsTab with active sessions, login info, sign out button
- Created SecurityEventsTab with security events table
- Moved Activity Log tab before Security tab (now 3rd position)
- Updated tab triggers and content sections

Stage Summary:
- Profile now has 7 tabs: Personal, Employment, Activity Log, Security, Devices & Sessions, Security Events, Preferences
- Security tab only contains password + 2FA + property access
- Devices & Sessions tab shows sessions and login history
- Security Events tab shows security event log

---
Task ID: 1
Agent: bulk-rooms-and-floors
Task: Create BulkAddRoomsDialog and add floor management with room creation

Work Log:
- Created BulkAddRoomsDialog.tsx component at /home/z/my-project/src/components/modules/rooms/BulkAddRoomsDialog.tsx
  - Fields: starting room number, number of rooms, room type, floor (select with "Add New Floor"), wing, initial status
  - Auto-generates room numbers (e.g., starting=101, count=5 → 101-105)
  - Preview of rooms to be created with scroll area
  - Creates rooms sequentially via POST /api/rooms for each room
  - Shows progress bar during creation
  - Shows success/failure count after completion with color-coded badges
  - Floor selection uses dropdown with existing floors + "Add New Floor" option
  - Uses toast notifications for feedback
- Enhanced RoomBoard.tsx:
  - Imported BulkAddRoomsDialog component
  - Added `bulkDialogOpen` state and `isNewFloor`/`newFloorValue` states
  - Added "Bulk Add" button (Layers icon, outline variant) next to "Add Room" button
  - Enhanced floor field in create room dialog: changed from number Input to Select with existing floors dropdown + "Add New Floor" option with input field
  - Added BulkAddRoomsDialog component in JSX with onSuccess callback that refetches data
  - Added event listener for 'room:bulk-create' custom event
  - Floor state resets when create dialog closes or room is created
- Enhanced RoomManagementModule.tsx:
  - Added Layers icon import
  - Added "Bulk Add" button (outline variant) before "Add Room" button in header
  - Button dispatches 'room:bulk-create' custom event which RoomBoard listens for

Stage Summary:
- BulkAddRoomsDialog allows creating multiple rooms at once with auto-generated room numbers
- Floor selection in both single and bulk room creation now uses dropdown with existing floors + new floor option
- Both single ("Add Room") and bulk ("Bulk Add") room creation available from toolbar and module header
- Lint: 0 errors, 130 warnings (all pre-existing)
- Dev server: compiles and renders successfully

---

## Task 2: Fix Property Switcher Showing for Non-Admin Users

**Date**: 2025-03-04

### Problem
The property switcher in the header was showing for non-admin users (manager, supervisor, staff) because:
1. `canSwitchProperty` was persisted in localStorage under `meridian-property` key
2. When an admin logged in, `canSwitchProperty` was set to `true` and persisted
3. When they logged out and a staff user logged in, the persisted `true` was loaded from localStorage before `syncFromBackend` updated it based on the new user's role

### Root Cause
The `canSwitchProperty` field in the Zustand `usePropertyStore` was included in the `partialize` function, causing it to survive across sessions in localStorage.

### Changes Made

1. **store.ts** — Removed `canSwitchProperty` from persist partialize:
   - `partialize` now only persists `activeProperty`, not `canSwitchProperty`
   - Added comment explaining why it must NOT be persisted
   - `canSwitchProperty` now always starts as `false` and is only set to `true` when `syncFromBackend` or `setCanSwitchProperty` is called with the correct role

2. **header.tsx** — Added role-based safety check:
   - Added `userCanSwitchProperty()` helper that combines `canSwitchProperty` from store with a runtime role check (admin/gm level >= 4, or super admin email)
   - In `UserMenu()`: replaced `canSwitchProperty` with `showPropSwitch` for the dropdown property switcher
   - In `AppHeader()`: replaced `canSwitchProperty` with `showPropSwitch` for the property badge hover styling
   - This is a defense-in-depth check — even if `canSwitchProperty` is somehow stale, the role check prevents the switcher from showing

3. **page.tsx** — Removed 'manager' from `needsPropertySelection`:
   - Changed from `admin || gm || manager` to `admin || gm`
   - Only admin (level 5) and gm (level 4) should see the property selection popup on login
   - Manager, supervisor, and staff users are now correctly excluded

4. **ProfileModule.tsx** — Added role-based safety check in SecurityTab:
   - Added `_userCanSwitchProperty()` helper function
   - Replaced `canSwitchProperty` with `showPropSwitch` for the "Property Access" card
   - Updated comment from "for admin/gm/manager users" to "for admin/gm users only"

5. **SettingsModule.tsx** — Added role-based safety check in GeneralTab:
   - Added `_userCanSwitchProperty()` helper function
   - Replaced `canSwitchProperty` with `showPropSwitch` for the "Switch Property" card
   - Updated comment from "for admin/gm/manager users" to "for admin/gm users only"

6. **providers.tsx** — Added canSwitchProperty cleanup on logout:
   - When auth refresh fails: added `setCanSwitchProperty(false)` after `logout()`
   - When auth state transitions from authenticated → unauthenticated: added `setCanSwitchProperty(false)`
   - This ensures `canSwitchProperty` is immediately cleared on logout, not just on next login

### Verification
- Lint: 0 errors (all warnings pre-existing)
- Dev server: compiles and renders successfully
- Property switcher now ONLY shows for admin (level 5) and gm (level 4) roles, plus super admin emails

---

## Task 3: Overhaul Notification System

**Date**: $(date -u +"%Y-%m-%d %H:%M UTC")

### Changes Made

1. **notification-bell.tsx** — Added tabs and broadcast support:
   - Added imports: `Tabs`, `TabsContent`, `TabsTrigger`, `Skeleton`, `Megaphone`, `Pin`, `ExternalLink` from lucide-react
   - Added `Broadcast` interface and `BroadcastList` component that fetches from `/api/staff/announcements?active=true`
   - Added `EmptyBroadcasts` empty state component
   - Added `Tabs` (Notifications / Broadcast) inside the dropdown content
   - Notifications tab shows unread count badge, same action bar (mark all read / clear all), same notification list
   - Broadcast tab shows system-wide announcements with pinned indicator, category badge, creator info
   - Added `activeTab` state to switch between tabs
   - Replaced old "View all N notifications" footer with a universal "View All Notifications" button
   - "View All" button calls `navigateTo('profile')` and dispatches `CustomEvent('navigate:notifications')` to open Profile → Notifications tab
   - Removed the conditional footer (only showed when >20 notifications); now always shows "View All Notifications"
   - Click-to-navigate functionality preserved: clicking a notification with `action.module`/`action.subModule` calls `navigateTo()` and closes dropdown

2. **ProfileModule.tsx** — Added Notifications tab:
   - Added imports: `useNavigationStore`, `useNotificationStore`, `formatRelativeTime`, `getSeverityDotClass`, `NotificationCategory`, `NotificationSeverity`, new lucide icons (`Trash2`, `CheckCheck`, `Filter`, `BellOff`, `BedDouble`, `LogIn`, `ClipboardList`, `Wrench`, `Package`, `ShoppingCart`, `Radio`, `Megaphone`, `Eye as EyeIcon`), `Checkbox`
   - Changed `Tabs` from uncontrolled (`defaultValue`) to controlled (`value`/`onValueChange`) with `activeTab` state
   - Added `navigate:notifications` event listener in `useEffect` that sets `activeTab` to `'notifications'` and navigates to profile module
   - Changed Preferences tab icon from `Bell` to `BellOff` to differentiate from new Notifications tab
   - Added `NotificationsTab` component between Security Events and Preferences tabs
   - **NotificationsTab features**:
     - Summary cards: Total, Unread, Read, Errors count
     - Filter bar: Category select (All + 10 categories), Severity select (All + 4 severities), Read/Unread status select
     - Mark all as read button, Export to CSV button
     - Full notification list with severity dot, category icon, title, description, timestamp, category badge, severity badge
     - Individual actions per notification: Toggle read/unread (Eye/EyeOff icon), Delete (Trash2 icon)
     - Click on notification navigates to relevant module via `navigateTo()`
     - **Notification Preferences card**: Toggle per-category (10 categories with icons and switches)
     - Category preferences stored in `preferences.disabledNotifCategories` array via `usePreferencesStore`

### Event Flow
- NotificationBell "View All" → `navigateTo('profile')` + `CustomEvent('navigate:notifications')`
- ProfileModule listens for `navigate:notifications` → `setActiveTab('notifications')`

### Verification
- Lint: 0 errors, 8 warnings (all `@typescript-eslint/no-explicit-any`, mostly pre-existing)
- Dev server: Running successfully on port 3000

---

## Task 4: Add OAuth and Auth Features to Login Page

**Date**: $(date -u +"%Y-%m-%d %H:%M UTC")

### Changes Made

1. **OAuth/Social Login Buttons** (`src/components/auth/login-page.tsx`):
   - Added "Or continue with" divider below the email/password form
   - Added Google, GitHub, Microsoft OAuth buttons with proper brand SVG icons
   - Each button has loading state (spinner) while OAuth request is in flight
   - Buttons are disabled while any OAuth request is active
   - Added `handleOAuthLogin()` handler that calls `/api/auth/oauth` endpoint
   - Shows friendly error message when OAuth is not configured

2. **Two-Factor Authentication (2FA) View** (`src/components/auth/login-page.tsx`):
   - Added `'two-factor'` to `AuthView` type union
   - Added new 2FA verification view with Shield icon branding
   - Uses `InputOTP` component with 6 separate digit slots (3-3 split with separator)
   - "Enter the 6-digit code from your authenticator app" guidance text
   - "Use backup code instead" toggle link to switch to backup code input
   - Backup code mode shows a standard text input field
   - "Back to sign in" link to return from 2FA view
   - `handleVerify2FA()` handler that calls `/api/auth/verify-2fa` endpoint
   - On successful verification, stores Remember Me and sets access token
   - After successful login, checks `data.requiresTwoFactor` to redirect to 2FA view
   - Added `twoFactorToken`, `twoFactorCode`, `twoFactorLoading`, `twoFactorError`, `useBackupCode`, `backupCode` state variables

3. **Remember Me Checkbox** (`src/components/auth/login-page.tsx`):
   - Added Checkbox component import and usage
   - "Remember me" checkbox with amber styling below password field
   - On mount, loads remembered email from `localStorage` key `pms_remembered_email`
   - On successful login (or 2FA verification), stores email if checked, removes if unchecked
   - Only the email is stored (never the password)

4. **Password Strength Indicator** (`src/components/auth/login-page.tsx`):
   - Added `getPasswordStrength()` utility function scoring 0-5
   - Criteria: min 8 chars, lowercase, uppercase, number, special char
   - Visual progress bar with color transitions (red → orange → yellow → green)
   - Label: "Very weak" / "Weak" / "Fair" / "Good" / "Strong" / "Very strong"
   - Individual requirement checklist with ✓/○ indicators and green color on pass
   - Real-time feedback as user types in signup password field

5. **Account Lockout Warning** (`src/components/auth/login-page.tsx`):
   - Enhanced lockout display with amber warning box (not just inline error)
   - Shows "Account temporarily locked" title with AlertTriangle icon
   - Countdown timer displayed in monospace bold font
   - "Reset your password instead?" link prominently displayed during lockout
   - Only shown when `rateLimitSeconds > 0`

6. **Security Badges Footer** (`src/components/auth/login-page.tsx`):
   - Replaced simple text footer with badge row
   - 5 security badges: JWT Auth, CSRF Protected, Rate Limited, BCrypt Encrypted, Session Rotation
   - Each badge has a matching Lucide icon (Shield, ShieldCheck, Timer, Lock, RefreshCw)
   - Uses `Badge` component with `outline` variant and compact styling

7. **OAuth API Endpoint** (`src/app/api/auth/oauth/route.ts`):
   - POST handler for OAuth provider requests
   - Validates provider is one of: google, github, microsoft
   - Returns 501 with `OAUTH_NOT_CONFIGURED` error when OAuth is not set up
   - Includes production implementation comments (state generation, redirect URLs)

8. **2FA Verification API Endpoint** (`src/app/api/auth/verify-2fa/route.ts`):
   - POST handler for 2FA code verification
   - Supports both TOTP codes (6-digit) and backup recovery codes
   - Demo: accepts "123456" as valid TOTP code
   - Demo: accepts "aaaa-bbbb", "cccc-dddd", "eeee-ffff" as backup codes
   - On successful verification, issues a real JWT access token via `signAccessToken()`
   - Returns user object and access token on success
   - Graceful fallback if DB is unavailable

9. **Demo Credentials Update**:
   - Added "2FA code: 123456" hint below the demo credentials in the sign-in form

### Files Modified
- `src/components/auth/login-page.tsx` — All UI changes (OAuth, 2FA, Remember Me, password strength, lockout, badges)
- `src/app/api/auth/oauth/route.ts` — NEW: OAuth endpoint
- `src/app/api/auth/verify-2fa/route.ts` — NEW: 2FA verification endpoint

### New Imports Added
- `Shield`, `ShieldCheck`, `Fingerprint`, `RefreshCw`, `AlertTriangle` from lucide-react
- `Checkbox` from @/components/ui/checkbox
- `Badge` from @/components/ui/badge
- `Progress` from @/components/ui/progress
- `InputOTP`, `InputOTPGroup`, `InputOTPSlot`, `InputOTPSeparator` from @/components/ui/input-otp

---
Task ID: 1
Agent: room-management-enhance
Task: Enhance room management with more flexible functions

Work Log:
- Created FloorsView.tsx with floor management
- Enhanced RoomManagementModule.tsx with search, export, refresh
- Enhanced RoomBoard.tsx with search filter, clickable status badges, export
- Added room view, max occupancy, extra bed to create dialog
- Updated API route to accept `view` field in POST

Stage Summary:
- Room management now has 4 sub-tabs: Room Board, Room Types, Restrictions, Floors
- Search and export functionality added
- Status summary badges are clickable filters
- Create room has more fields: view, max occupancy, extra bed
- Max occupancy auto-populates from room type selection

Files Modified:
- `src/components/modules/rooms/FloorsView.tsx` — NEW: Floor management view with per-floor stats, mini room grid, add/delete floor
- `src/components/modules/rooms/RoomManagementModule.tsx` — Added Floors tab, search input, Export button, Refresh button
- `src/components/modules/rooms/RoomBoard.tsx` — Added search filter via custom event, clickable status legend, CSV export, room view/max occupancy/extra bed fields in create dialog
- `src/app/api/rooms/route.ts` — Updated POST to accept `view` field
