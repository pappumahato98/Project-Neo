# Fixoria — Hotel Management System (Meridian Hotel PMS)

A comprehensive, production-grade **multi-tenant Hotel Property Management System (PMS/ERP)** built with modern web technologies. Designed for a 4-star hotel in Kathmandu, Nepal with 48 rooms across 4 floors — fully localized with NPR currency, Bikram Sambat (BS) calendar, and Nepal-specific business & compliance rules (VAT/CBMS).

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8?logo=tailwindcss&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2d3748?logo=prisma&logoColor=white)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)
![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-New%20York-18181b?logo=shadcnui&logoColor=white)

---

## Overview

Fixoria is a single-page application that covers every aspect of hotel operations — from reservations and front desk management to POS, accounting, HR/payroll, and revenue management.

**Current scale** (Nov 2025):

- **19 functional modules** — 175 view components, all wired to real backend APIs
- **104 Prisma data models** across 12+ business domains
- **238 API route files** across 87 endpoint domains
- **~193,000 lines** of TypeScript/TSX across 588 source files
- **48 shadcn/ui components** + 23 shared components + 10 custom hooks

### Key Highlights

- **Multi-property / multi-tenant** — property switcher with role-based access
- **Nepal-localized** — NPR currency, BS/AD dual calendar, 13% VAT + 10% service charge, 2PM check-in / 11AM check-out defaults, CBMS/VAT e-filing compliance module
- **Real-time ready** — Socket.io mini-service with property-level channels
- **10-state UX system** — loading / empty / error / offline / slow-network / session-expired states across all views
- **Security hardened** — JWT access + rotating refresh tokens, CSRF protection, 2FA (TOTP + backup codes), account lockout & rate limiting, audit trail, session management
- **Dark mode** — full dark/light theme support via `next-themes`
- **Responsive design** — mobile-first with desktop-enhanced layouts, `dvh`-based auth screens
- **Drag-and-drop room assignment** on the visual room board

---

## Modules

| Module | Views | Description |
|--------|-------|-------------|
| **Dashboard** | 2 | KPIs (occupancy, ADR, RevPAR), revenue trends, VIP alerts, room status breakdown, recent activity, alerts center |
| **Front Desk** | 25 | Reservations CRUD, multi-step check-in wizard, arrivals/departures/in-house, folio management (charges, payments, split folio), guest ledger, calendar, reports, waitlist, wake-up calls, guest directory & documents, room rate posting, settlement, quick search |
| **Room Management** | 8 | Visual room board with drag-and-drop, room types (bed config, amenities), room restrictions (stop sell, CTA/CTD, min/max LOS), room moves |
| **Operations** | 5 | Night audit, day close, cashier shift management (float, variance, breakdown), shift handover |
| **Point of Sale** | 22 | Restaurant, Bar & Lounge, Spa, Business Center, KDS, Room Service, Table Reservations (PosTable with split/merge), Order History, Daily Sales, payment ledger, thermal printing, tax config, POS settings |
| **Housekeeping** | 5 | Task board (table + kanban + attendant views), inspections, lost & found, workflow management |
| **Guest CRM** | 4 | Guest profiles with stay history, loyalty program & transactions, marketing campaigns, competitor rate intelligence |
| **HR & Payroll** | 19 | Employee directory, departments, attendance, payroll processing (Nepal tax rules), leave management, overtime, salary structures, benefits/deductions, performance reviews, training, shift exchange, recruitment (job postings & applications), grievances, disciplinary actions, employee documents |
| **Staff Portal** | 9 | Self-service staff dashboard, shifts, scheduling, announcements, communication, documents, attendance, performance |
| **Events & Banquet** | 3 | Event booking, Banquet Event Orders (BEO), channel bookings |
| **Accounting** | 20 | Chart of accounts, double-entry journal entries, vouchers, financial reports (P&L, balance sheet, trial balance, cash flow), accounting periods, reconciliation, budget, cost centers/allocations, profit centers, invoices, VAT returns, TDS deductions, bank accounts/transactions/transfers, AR/AP aging, Nepal compliance (CBMS) |
| **Nepal ERP** | 7 | IRD compliance suite: compliance overview dashboard, CBMS/IRD real-time invoice sync (status + manual re-sync), sales/purchase/return VAT registers with CSV export + IRD-compliant invoice cancellation (mandatory reason, audit-logged, paid invoices → credit note), annual VAT return report (Shrawan–Ashadh monthly breakdown), income tax calculator (FY 2081/82 slabs, married/unmarried), payroll preview (SSF/EPF, gratuity, CIT, insurance, minimum-salary check), Labour Act 2074 leave entitlements + BS 2082 public holidays, immutable compliance audit log |
| **Inventory** | 8 | Stock dashboard, stock levels, movements, GRN, recipes, vendor management, requisitions, purchase orders |
| **Maintenance** | 3 | Work orders (electrical, plumbing, HVAC), fixed assets & depreciation, disposals |
| **Revenue Management** | 4 | Demand calendar, pricing rules, rate intelligence, rate plans & daily rates |
| **Channel Manager** | 3 | OTA channel management (Booking.com, Expedia), channel bookings |
| **Admin** | 18 | Admin dashboard, user management, roles & permissions, feature flags, API keys, webhook subscriptions & deliveries, audit log, security events, cache management, database management, backup/restore, import/export, email management, integrations (Google Drive), system config & logs, license management |
| **Profile** | 1 | User profile & account settings |
| **Help & Support** | 7 | Getting started, keyboard shortcuts, user manual, FAQ, support ticket system, help dialog |
| **Settings** | 2 | Property config, tax/fees, booking policies, payment methods, business hours, display, locale, notifications, security, backup/restore, Nepal standards |

---

## Tech Stack

### Core

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router + Turbopack) |
| Language | TypeScript 5 (strict) |
| UI Components | shadcn/ui (New York style, 48 components) |
| Styling | Tailwind CSS 4 |
| Icons | Lucide React |
| Animations | Tailwind CSS transitions (no runtime animation lib) |
| Toasts | Sonner |
| Charts | Recharts |

### Data & State

| Layer | Technology |
|-------|-----------|
| Database | SQLite via Prisma 6 ORM (default) — switchable to PostgreSQL / Supabase / Neon via `db:switch-*` scripts |
| Server State | TanStack React Query 5 (2min stale time, placeholder data) |
| Client State | Zustand 5 with localStorage persistence (auth, settings, property, navigation stores) |
| Forms | React Hook Form 7 (shadcn form primitives; most forms use controlled inputs) |
| Real-time | Socket.io (mini-service on port 3004, property-scoped channels) |
| Cache | In-memory + optional Redis (ioredis) |
| Auth | JWT (jose) + bcryptjs + rotating refresh tokens + CSRF + 2FA (TOTP/backup codes) + Supabase integration |

### Integrations & Tooling

Radix UI primitives, Sonner toasts, Vaul drawers, Embla Carousel, react-day-picker, @dnd-kit drag-and-drop, react-resizable-panels, react-markdown, @mdxeditor/editor, ExcelJS (Excel export), googleapis (Google Drive backups), PDF report generation, email receipts

### Runtime & Deployment

| Layer | Technology |
|-------|-----------|
| Runtime | Bun |
| Reverse Proxy | Caddy (port gateway, WebSocket forwarding) |
| Process Management | Dev wrapper + watchdog/recovery scripts (`bun run recover`) |
| Hosting options | Vercel (`vercel-build`) · VPS (nginx scripts) · Neon/Supabase Postgres |

---

## Database Schema

The system uses **104 Prisma models** organized across 12+ domains:

- **Auth & Security** — AuthUser, RefreshToken, PasswordReset, ActivityLog, SecurityEvent, ApiKey, FeatureFlag, WebhookSubscription, WebhookDelivery
- **Property** — Property
- **Rooms & Rates** — RoomType, Room, RoomRestriction, RoomMoveLog, RatePlan, DailyRate
- **Guests & Reservations** — Guest, Reservation, BookingContact, GuestDocument, WaitlistEntry, WakeUpCall
- **Folio** — Folio, FolioTransaction, FolioPayment, RoomRatePosting
- **POS** — Outlet, MenuItem, TaxConfiguration, PosOrder, OrderItem, PosPayment, PosSetting, PosTable, PosReservation, PosActivity, Recipe, RecipeIngredient
- **Housekeeping** — HkTask, HkInspectionAudit, LostFound, HkWorkFlow
- **Events** — Event
- **HR & Staff** — Employee, Department, Attendance, Payroll, LeaveRequest, OvertimeEntry, SalaryStructure, BenefitPlan, DeductionType, EmployeeBenefit, EmployeeDeduction, PerformanceReview, TrainingSession, TrainingEnrollment, ShiftExchange, ShiftAssignment, JobPosting, JobApplication, EmployeeDocument, Grievance, DisciplinaryAction, StaffAnnouncement, StaffDocument, StaffShift, StaffPerformance
- **Operations** — NightAudit, CashierShift
- **Inventory & Procurement** — InventoryItem, StockMovement, Vendor, PurchaseOrder, Requisition, GoodsReceivedNote, GoodsReceivedNoteLine
- **Accounting & Finance** — LedgerAccount, JournalEntry, JournalEntryLine, AccountingPeriod, Reconciliation, Budget, CostCenter, CostAllocation, ProfitCenter, Invoice, InvoiceLineItem, TaxReturn, TaxDeduction, BankAccount, BankTransaction, BankTransfer
- **Assets & Maintenance** — WorkOrder, FixedAsset, AssetDisposal, DepreciationEntry, Asset
- **CRM & Marketing** — Campaign, LoyaltyTransaction, CompetitorRate, Channel
- **System** — SystemSetting, SupportTicket

---

## API Endpoints

**238 REST API route files** across 87 endpoint domains:

| Domain | Routes |
|--------|--------|
| Auth | `/api/auth/*` — login, logout, me, refresh, profile, password, signup, verify-2fa, setup-2fa, sessions, users, security-events, activity-log, device-tracking, oauth, forgot/reset-password, property-preference |
| Dashboard | `/api/dashboard`, `/api/dashboard/kpis`, `/api/dashboard/alerts`, `/api/dashboard/activity` |
| Reservations | `/api/reservations`, `/api/reservations/[id]`, `check-in`, `check-out` |
| Front Desk | `/api/front-desk/*`, `/api/check-in`, `/api/departures`, `/api/calendar`, `/api/room-moves` |
| Folio | `/api/folio`, `/api/folio/[id]`, `/api/folio/[id]/split`, `/api/folio/[id]/email`, `/api/guest-ledger`, `/api/guests/*`, `/api/guest-documents/*` |
| Rooms & Rates | `/api/rooms`, `/api/rooms/status`, `/api/rooms/restrictions`, `/api/room-types`, `/api/rate-plans`, `/api/rate-plans/daily-rates` |
| Rate Posting | `/api/room-rate-posting/*`, `/api/room-rate-posts/*` |
| Housekeeping | `/api/housekeeping`, `/api/housekeeping/rooms`, `/api/housekeeping/workflow`, `/api/lost-found` |
| POS & Outlets | `/api/pos`, `/api/pos/[id]`, `/api/pos/menu`, `/api/pos/tax-config`, `/api/pos/settings`, `/api/pos/reports`, `/api/pos/daily-sales`, `/api/outlets`, `/api/outlets/menu-items` |
| Operations | `/api/operations`, `/api/cashier-shift/*`, `/api/schedules` |
| Accounting | `/api/accounting/*`, `/api/accounts`, `/api/bank-accounts/*`, `/api/cash-flow`, `/api/trial-balance`, `/api/reconciliation`, `/api/periods`, `/api/budget`, `/api/cost-centers`, `/api/cost-allocations`, `/api/profit-centers`, `/api/invoices`, `/api/tax-returns`, `/api/tds-deductions`, `/api/reports/*` (P&L, balance sheet, VAT, aging, night audit) |
| Nepal Compliance | `/api/nepal-compliance/*` — CBMS status, VAT register, tax calculate, payroll preview, leave entitlement, invoice cancel, audit log |
| Inventory | `/api/inventory`, `/api/inventory/grn`, `/api/inventory/recipes`, `/api/inventory/movements`, `/api/inventory/purchase-orders`, `/api/requisitions`, `/api/vendors` |
| HR & Payroll | `/api/employees/*`, `/api/attendance`, `/api/payroll`, `/api/payroll/payslip`, `/api/leave`, `/api/overtime`, `/api/salary-structures`, `/api/performance`, `/api/training`, `/api/shift-exchange`, `/api/recruitment/*`, `/api/departments`, `/api/grievances`, `/api/disciplinary-actions`, `/api/employee-documents` |
| Staff Portal | `/api/staff/dashboard`, `/api/staff/shifts`, `/api/staff/announcements` |
| Maintenance & Assets | `/api/work-orders`, `/api/assets`, `/api/fixed-assets/*`, `/api/fixed-assets/disposals`, `/api/fixed-assets/depreciation` |
| CRM & Marketing | `/api/campaigns`, `/api/loyalty`, `/api/competitors` |
| Events | `/api/events`, `/api/banquet-orders` |
| Channels | `/api/channels`, `/api/channel-bookings` |
| Admin | `/api/admin/*` — users, staff-permissions, api-keys, feature-flags, audit-logs, security, cache, database, backup, db-fix, db-sync, system, apply-schema |
| Webhooks | `/api/webhooks`, `/api/webhooks/[id]`, `/api/webhooks/[id]/deliveries`, `/api/webhooks/events` |
| Support | `/api/support-tickets` |
| Settings | `/api/settings`, `/api/settings/reset`, `/api/properties` |
| System | `/api/health`, `/api/ping`, `/api/seed`, `/api/db-setup`, `/api/config/realtime`, `/api/drive/*`, `/api/neon`, `/api/audit-trail`, `/api/security-events`, `/api/revenue` |

---

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (v1.0+)

### Installation

```bash
# Clone the repository
git clone https://github.com/pappumahato98/Project-Neo.git
cd Project-Neo

# Install dependencies
bun install

# Set up the database (SQLite default)
bun run db:push

# Seed demo data (auto-runs on start; manual: )
bun run db:seed

# Start development server
bun run dev
```

The application will be available at `http://localhost:3000`.

### Environment Variables

The app runs self-contained on SQLite with no required env vars. For production deployments (Supabase Postgres, Redis, Drive backups), copy `.env.example` and configure:

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | Prisma connection (SQLite file path or Postgres URL) |
| `DATABASE_DIRECT_URL` | Direct Postgres connection (migrations, non-pooled) |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase realtime & auth |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side Supabase operations |
| `REDIS_URL` | Optional Redis cache |
| `JWT_SECRET` | Token signing secret |
| `REALTIME_INTERNAL_SECRET` | Mini-service authentication |
| `KEEP_ALIVE` | Keep-alive polling toggle |

### Useful Scripts

| Command | Purpose |
|---------|---------|
| `bun run dev` | Dev server (Turbopack, port 3000) |
| `bun run lint` | ESLint |
| `bun run db:push` | Push Prisma schema to database |
| `bun run db:seed` | Seed demo data |
| `bun run db:switch-sqlite` / `db:switch-postgres` | Switch database provider |
| `bun run db:superadmin` | Create/repair super admin account |
| `bun run recover` | One-command sandbox recovery |
| `bun run build` | Production build (Vercel-compatible via `vercel-build`) |

---

## Project Structure

```
src/
├── app/
│   ├── layout.tsx              # Root layout (ThemeProvider, QueryClient, fonts, viewport)
│   ├── page.tsx                # Auth gate → LoginPage / PropertySelector / AppShell
│   ├── login/page.tsx          # Standalone login route (8 auth views)
│   ├── globals.css             # Tailwind CSS 4 + CSS vars + neon utilities
│   └── api/                    # 238 route files across 87 domains
│       ├── auth/               # 20 auth endpoints (JWT, 2FA, sessions)
│       ├── dashboard/          # Dashboard KPIs & alerts
│       ├── reservations/       # Reservation CRUD + check-in/out
│       ├── rooms/              # Rooms, status, restrictions
│       ├── folio/              # Folio, split folio, email receipts
│       ├── pos/                # POS orders, menu, tax, reports
│       ├── accounting/         # Ledger, vouchers, statements
│       ├── nepal-compliance/   # CBMS, VAT register, tax calc
│       ├── inventory/          # Stock, GRN, recipes, POs
│       ├── employees/          # HR, attendance, payroll
│       ├── admin/              # Users, flags, keys, webhooks, backups
│       └── ...                 # 76 more domains
├── components/
│   ├── modules/                # 19 feature modules (175 view files)
│   │   ├── dashboard/          # 2 files
│   │   ├── front-desk/         # 25 files (largest module)
│   │   ├── pos/                # 22 files
│   │   ├── accounting/         # 20 files
│   │   ├── hr/                 # 19 files
│   │   ├── admin/              # 18 files
│   │   ├── staff/              # 9 files (staff portal)
│   │   ├── rooms/              # 8 files
│   │   ├── inventory/          # 8 files
│   │   ├── help/               # 7 files
│   │   ├── housekeeping/       # 5 files
│   │   ├── operations/         # 5 files
│   │   ├── crm/                # 4 files
│   │   ├── revenue/            # 4 files
│   │   ├── events/             # 3 files
│   │   ├── maintenance/        # 3 files
│   │   ├── channel-manager/    # 3 files
│   │   ├── settings/           # 2 files
│   │   └── profile/            # 1 file
│   ├── ui/                     # 48 shadcn/ui components
│   ├── shared/                 # 23 shared components (states, dialogs, realtime provider)
│   ├── layout/                 # App shell, sidebar nav, header
│   └── providers.tsx           # QueryClient + theme + auth bootstrap
├── hooks/                      # 10 custom hooks (realtime, permissions, shortcuts, drafts)
├── lib/                        # api, auth (JWT/CSRF/token rotation), supabase, nepali-calendar,
│                               # nepal-compliance, accounting, email, export-excel, pdf-report, cache
└── stores/                     # Zustand stores (auth, settings, property, navigation)
prisma/
├── schema.prisma               # 104 data models
├── seed.js                     # Demo data seeder
└── schema-patches.json         # Runtime column-healing patches
mini-services/
└── realtime-service/           # Socket.io real-time service (port 3004)
scripts/                        # Dev wrapper, DB switch, sandbox recovery, deploy helpers
db/                             # SQLite database files
```

---

## Key Features

### Front Desk Operations
- **Multi-step Check-in Wizard** — 3-step process with ID verification, room selection, and confirmation
- **Folio Management** — Charges, payments, split folio (guest/company/complimentary/master), balance tracking
- **Guest Ledger** — Complete financial history per guest
- **Room Rate Posting** — Daily room charges with bulk posting and pending charge management
- **Settlement** — Batch and individual checkout settlement with multi-folio support

### POS / F&B
- **Table management** — table picker with split/merge, occupied/running states synced across order list and detail views
- **Payment flows** — split bill, separate checkout per diner, payment ledger with real bill numbers
- **Thermal printing** — KOT tickets and receipts with normalized bill-number prefixes
- **Kitchen Display System** — order routing per outlet

### Security & Auth
- **JWT access + rotating refresh tokens** (HttpOnly cookies) with session revocation
- **Two-factor authentication** — TOTP authenticator + backup codes
- **Account lockout** — progressive delays, persistent lockout, rate limiting
- **CSRF protection** on all mutations
- **Audit trail** — activity log, security events, login history, device tracking
- **Role-based access** — admin/GM/manager/supervisor/staff levels + property-scoped permissions

### Nepal-Specific
- **Bikram Sambat Calendar** — Full BS/AD conversion, Nepali month names in Devanagari and English
- **NPR Currency** — Formatted throughout with proper symbols and decimal handling
- **Tax Rules** — 13% VAT, 10% service charge, NPR 500 tourism fee
- **CBMS Compliance** — VAT e-filing register, invoice cancellation tracking, audit log
- **Business Rules** — 2PM check-in, 11AM check-out, 11PM night audit, passport requirement for foreigners
- **Payroll Compliance** — Nepal income tax slabs, TDS deductions, social security fund

### Cross-Module Data Coupling
- Room status changes in Housekeeping propagate to Front Desk and Dashboard
- POS room charges update folios and dashboards in real time
- Check-in/check-out events cascade across all dependent views via TanStack Query invalidation
- Realtime Socket.io events invalidate query caches across property-scoped channels

---

## License

This project is for educational and demonstration purposes.
