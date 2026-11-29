/**
 * Module catalog — the backbone of the platform's fault-isolation layer.
 *
 * ARCHITECTURE ("microservice-style modules inside one deployable"):
 *   Every business module (POS, Front Desk, Housekeeping, …) is treated
 *   as an isolated microservice with:
 *     · its own circuit breaker        (lib/resilience/circuit-breaker.ts)
 *     · its own runtime telemetry      (lib/resilience/registry.ts)
 *     · its own incident stream        (lib/resilience/incidents.ts)
 *     · its own health probe           (dbModel below — one representative
 *                                       table per module, used by the
 *                                       Admin → System Health diagnostics)
 *     · its own fix points             (fixPoints below — the actionable
 *                                       steps the admin page shows when
 *                                       the module is down)
 *
 * A failure in one module (route crash, bad data, DB table gone) trips
 * only THAT module's breaker; every other module keeps serving traffic.
 */

// ─── Types ─────────────────────────────────────────────────────────────

export type ModuleKind = 'app' | 'platform'

export interface ResilienceModule {
  /** kebab-case key — matches app-shell MODULE_IMPORTS + nav ids */
  key: string
  name: string
  kind: ModuleKind
  description: string
  /** API path prefixes owned by this module (longest prefix wins) */
  apiPrefixes: string[]
  /**
   * Representative Prisma model for the module's data domain — used by
   * the diagnostics runner to verify the module's storage layer.
   * null → module has no dedicated storage (server/frontend/gateway).
   */
  dbModel: string | null
  /** lucide icon name rendered by the Admin System Health grid */
  icon:
    | 'dashboard' | 'calendar' | 'bed' | 'clock' | 'utensils' | 'clipboard'
    | 'users' | 'user-cog' | 'user-check' | 'calculator' | 'package'
    | 'wrench' | 'trending' | 'globe' | 'shield' | 'database' | 'server'
    | 'key' | 'bell'
  /** tailwind accent for the admin card */
  accent: { icon: string; chip: string; dot: string }
  /**
   * Breaker protection for this module's routes. Platform-critical
   * modules (auth, admin, system) are NEVER gated — they are the
   * recovery path and must always answer.
   */
  breakerProtected: boolean
  /** Reasonable message shown to END USERS when the module is isolated */
  degradedMessage: string
  /** Numbered fix points shown to ADMINS when the module is failing */
  fixPoints: string[]
}

// ─── Catalog ───────────────────────────────────────────────────────────

const GENERIC_MODULE_FIXES = [
  'Wait ~30s — the circuit breaker auto-half-opens and lets a test request through',
  'Admin → System Health → Modules → run Probe to verify the module data layer',
  'If it stays down, use Restart Module (resets the breaker + clears error counters)',
  'Check the Database card on System Health — module failures are usually a shared DB outage',
  'If a recent deploy caused it, roll back the module route changes in git',
]

export const RESILIENCE_MODULES: readonly ResilienceModule[] = [
  {
    key: 'dashboard',
    name: 'Dashboard',
    kind: 'app',
    description: 'Property KPIs, activity feed and alert cards',
    apiPrefixes: ['/api/dashboard'],
    dbModel: 'property',
    icon: 'dashboard',
    accent: { icon: 'text-emerald-600', chip: 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900', dot: 'bg-emerald-500' },
    breakerProtected: true,
    degradedMessage: 'The dashboard is temporarily unavailable. All operational modules (Front Desk, POS, Housekeeping…) keep working normally.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'front-desk',
    name: 'Front Desk',
    kind: 'app',
    description: 'Reservations, check-in/out, folios, arrivals & departures',
    apiPrefixes: [
      '/api/reservations', '/api/folio', '/api/check-in', '/api/guest-ledger',
      '/api/front-desk', '/api/waitlist', '/api/departures', '/api/room-moves',
      '/api/wake-up-calls', '/api/guest-documents',
    ],
    dbModel: 'reservation',
    icon: 'calendar',
    accent: { icon: 'text-rose-600', chip: 'bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900', dot: 'bg-rose-500' },
    breakerProtected: true,
    degradedMessage: 'Front Desk is temporarily isolated after repeated errors. Reservations cannot be edited right now — POS, Housekeeping and all other modules are unaffected.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'If folio posting fails with VAT errors, verify Nepal Compliance settings (Settings → Nepal Standards)',
    ],
  },
  {
    key: 'rooms',
    name: 'Room Management',
    kind: 'app',
    description: 'Room board, room types, restrictions and rate posting',
    apiPrefixes: ['/api/rooms', '/api/room-types', '/api/room-rate-posting', '/api/room-rate-posts'],
    dbModel: 'room',
    icon: 'bed',
    accent: { icon: 'text-teal-600', chip: 'bg-teal-100 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-900', dot: 'bg-teal-500' },
    breakerProtected: true,
    degradedMessage: 'Room Management is temporarily isolated. The room board is paused — check-ins still work from Front Desk.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'operations',
    name: 'Operations',
    kind: 'app',
    description: 'Night audit, day close, cashier shifts and handovers',
    apiPrefixes: ['/api/operations', '/api/cashier-shift', '/api/reports/night-audit', '/api/calendar'],
    dbModel: 'cashierShift',
    icon: 'clock',
    accent: { icon: 'text-amber-600', chip: 'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900', dot: 'bg-amber-500' },
    breakerProtected: true,
    degradedMessage: 'Operations (night audit / cashier) is temporarily isolated. Other modules are not affected.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'Night-audit failures are often locked-period issues — check Accounting → Period Close',
    ],
  },
  {
    key: 'pos',
    name: 'Point of Sale',
    kind: 'app',
    description: 'POS terminal, outlets, kitchen display, settlements & banquets',
    apiPrefixes: ['/api/pos', '/api/outlets', '/api/banquet-orders', '/api/banquet', '/api/events'],
    dbModel: 'posOrder',
    icon: 'utensils',
    accent: { icon: 'text-orange-600', chip: 'bg-orange-100 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900', dot: 'bg-orange-500' },
    breakerProtected: true,
    degradedMessage: 'Point of Sale is temporarily isolated to protect the rest of the system. Running tickets are preserved — Front Desk, Housekeeping and other modules keep working.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'Check Admin → Microservices: POS uses the realtime bus for kitchen/terminal sync',
    ],
  },
  {
    key: 'housekeeping',
    name: 'Housekeeping',
    kind: 'app',
    description: 'Task board, workflow, inspections, lost & found',
    apiPrefixes: ['/api/housekeeping', '/api/lost-found'],
    dbModel: 'hkTask',
    icon: 'clipboard',
    accent: { icon: 'text-green-600', chip: 'bg-green-100 dark:bg-green-950/40 text-green-700 dark:text-green-300 border-green-200 dark:border-green-900', dot: 'bg-green-500' },
    breakerProtected: true,
    degradedMessage: 'Housekeeping is temporarily isolated. Room status updates are paused — Front Desk and POS are unaffected.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'crm',
    name: 'Guest CRM',
    kind: 'app',
    description: 'Guest & company profiles, loyalty, campaigns',
    apiPrefixes: ['/api/guests', '/api/loyalty', '/api/campaigns', '/api/guest-categories', '/api/companies', '/api/support-tickets'],
    dbModel: 'guest',
    icon: 'users',
    accent: { icon: 'text-violet-600', chip: 'bg-violet-100 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-900', dot: 'bg-violet-500' },
    breakerProtected: true,
    degradedMessage: 'Guest CRM is temporarily isolated. Profiles cannot be edited right now — check-in still works with existing profiles.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'hr',
    name: 'HR & Payroll',
    kind: 'app',
    description: 'Employees, attendance, payroll, leave, recruitment',
    apiPrefixes: [
      '/api/employees', '/api/attendance', '/api/payroll', '/api/leave',
      '/api/overtime', '/api/departments', '/api/salary-structures',
      '/api/recruitment', '/api/training', '/api/performance', '/api/grievances',
      '/api/disciplinary-actions', '/api/shift-exchange', '/api/schedules',
      '/api/employee-documents', '/api/tds-deductions',
    ],
    dbModel: 'employee',
    icon: 'user-cog',
    accent: { icon: 'text-pink-600', chip: 'bg-pink-100 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-900', dot: 'bg-pink-500' },
    breakerProtected: true,
    degradedMessage: 'HR & Payroll is temporarily isolated. Payroll runs are paused — all guest-facing modules are unaffected.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'Payroll failures are often Nepal-compliance rule issues — check Settings → Nepal Standards (SSS/leave rules)',
    ],
  },
  {
    key: 'staff',
    name: 'Staff Management',
    kind: 'app',
    description: 'Staff dashboard, directory, scheduling, announcements',
    apiPrefixes: ['/api/staff'],
    dbModel: 'staffAnnouncement',
    icon: 'user-check',
    accent: { icon: 'text-sky-600', chip: 'bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900', dot: 'bg-sky-500' },
    breakerProtected: true,
    degradedMessage: 'Staff Management is temporarily isolated. Other modules are unaffected.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'accounting',
    name: 'Accounting',
    kind: 'app',
    description: 'Ledger, journals, invoices, AP/AR, tax, fixed assets',
    apiPrefixes: [
      '/api/accounting', '/api/accounts', '/api/invoices', '/api/budget',
      '/api/trial-balance', '/api/cash-flow', '/api/reconciliation', '/api/periods',
      '/api/fixed-assets', '/api/bank-accounts', '/api/profit-centers',
      '/api/cost-centers', '/api/cost-allocations', '/api/audit-trail',
      '/api/tax-returns', '/api/vendors', '/api/revenue', '/api/nepal-compliance',
      '/api/reports',
    ],
    dbModel: 'journalEntry',
    icon: 'calculator',
    accent: { icon: 'text-purple-600', chip: 'bg-purple-100 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900', dot: 'bg-purple-500' },
    breakerProtected: true,
    degradedMessage: 'Accounting is temporarily isolated. Journal postings are paused — guest operations (Front Desk, POS) continue normally.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'VAT/CBMS sync failures: check Nepal Compliance → CBMS status before retrying postings',
    ],
  },
  {
    key: 'inventory',
    name: 'Inventory',
    kind: 'app',
    description: 'Stock, vendors, requisitions, GRN, purchase orders, recipes',
    apiPrefixes: ['/api/inventory', '/api/requisitions'],
    dbModel: 'inventoryItem',
    icon: 'package',
    accent: { icon: 'text-cyan-700', chip: 'bg-cyan-100 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-900', dot: 'bg-cyan-500' },
    breakerProtected: true,
    degradedMessage: 'Inventory is temporarily isolated. Stock updates are paused — POS can keep selling (stock decrements sync later).',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'maintenance',
    name: 'Maintenance',
    kind: 'app',
    description: 'Work orders and asset register',
    apiPrefixes: ['/api/work-orders', '/api/assets'],
    dbModel: 'workOrder',
    icon: 'wrench',
    accent: { icon: 'text-orange-700', chip: 'bg-orange-100 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-900', dot: 'bg-orange-600' },
    breakerProtected: true,
    degradedMessage: 'Maintenance is temporarily isolated. Other modules are unaffected.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'revenue',
    name: 'Revenue Management',
    kind: 'app',
    description: 'Demand calendar, pricing rules, rate intelligence',
    apiPrefixes: ['/api/rate-plans', '/api/competitors'],
    dbModel: 'ratePlan',
    icon: 'trending',
    accent: { icon: 'text-emerald-700', chip: 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900', dot: 'bg-emerald-600' },
    breakerProtected: true,
    degradedMessage: 'Revenue Management is temporarily isolated. Rates fall back to the last published values.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
  {
    key: 'channel-manager',
    name: 'Channel Manager',
    kind: 'app',
    description: 'OTA channels and channel bookings',
    apiPrefixes: ['/api/channels', '/api/channel-bookings', '/api/webhooks'],
    dbModel: 'channel',
    icon: 'globe',
    accent: { icon: 'text-sky-600', chip: 'bg-sky-100 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900', dot: 'bg-sky-500' },
    breakerProtected: true,
    degradedMessage: 'Channel Manager is temporarily isolated. Direct bookings (Front Desk) are unaffected.',
    fixPoints: [
      ...GENERIC_MODULE_FIXES.slice(0, 4),
      'Channel sync issues are often API-key problems — check the channel credentials',
    ],
  },
  {
    key: 'admin',
    name: 'Admin Panel',
    kind: 'app',
    description: 'Users, roles, audit, config, integrations',
    apiPrefixes: ['/api/admin', '/api/settings', '/api/config', '/api/properties', '/api/drive'],
    dbModel: 'authUser',
    icon: 'shield',
    accent: { icon: 'text-red-600', chip: 'bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900', dot: 'bg-red-500' },
    // NEVER gated — the admin panel is the recovery path for every other module
    breakerProtected: false,
    degradedMessage: '',
    fixPoints: [],
  },
  // ── Platform modules (tracked, never breaker-gated) ──
  {
    key: 'auth',
    name: 'Authentication',
    kind: 'platform',
    description: 'JWT login, sessions, refresh tokens, 2FA',
    apiPrefixes: ['/api/auth', '/api/security-events'],
    dbModel: 'authUser',
    icon: 'key',
    accent: { icon: 'text-amber-600', chip: 'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900', dot: 'bg-amber-500' },
    breakerProtected: false,
    degradedMessage: '',
    fixPoints: [],
  },
  {
    key: 'database',
    name: 'Database',
    kind: 'platform',
    description: 'SQLite (dev) / PostgreSQL (production) via Prisma',
    apiPrefixes: [],
    dbModel: null,
    icon: 'database',
    accent: { icon: 'text-slate-600', chip: 'bg-slate-100 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-900', dot: 'bg-slate-500' },
    breakerProtected: false,
    degradedMessage: '',
    fixPoints: [
      'Verify DATABASE_URL in .env points to a reachable database',
      'For SQLite: check the db/*.db file exists and is not locked by another process',
      'For PostgreSQL: verify the server is up and connection limits are not exhausted',
      'Run Admin → Database → Schema Sync, or `bun run db:push` from the server shell',
      'Pool timeouts (P2024) mean long queries are saturating the pool — restart clears them',
    ],
  },
  {
    key: 'server',
    name: 'Server Runtime',
    kind: 'platform',
    description: 'Node/Next.js process, memory, uptime',
    apiPrefixes: [],
    dbModel: null,
    icon: 'server',
    accent: { icon: 'text-zinc-600', chip: 'bg-zinc-100 dark:bg-zinc-950/40 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-900', dot: 'bg-zinc-500' },
    breakerProtected: false,
    degradedMessage: '',
    fixPoints: [
      'Check memory usage — if RSS approaches the container limit, restart the server',
      'Inspect the server log (dev.log) for stack traces around the incident time',
      'Repeated uncaught exceptions on one route → isolate that module from System Health',
    ],
  },
  {
    key: 'notifications',
    name: 'Notifications',
    kind: 'platform',
    description: 'In-app notification feed and bell routing',
    apiPrefixes: ['/api/notifications'],
    dbModel: null,
    icon: 'bell',
    accent: { icon: 'text-amber-600', chip: 'bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900', dot: 'bg-amber-500' },
    breakerProtected: true,
    degradedMessage: 'Notifications are temporarily unavailable. This does not affect any working module.',
    fixPoints: GENERIC_MODULE_FIXES,
  },
] as const

// ─── Lookup helpers ────────────────────────────────────────────────────

const BY_KEY = new Map(RESILIENCE_MODULES.map((m) => [m.key, m]))
/** prefix → module key, sorted longest-first so '/api/pos/menu' beats '/api/po' */
const PREFIX_MAP: Array<[prefix: string, key: string]> = RESILIENCE_MODULES
  .flatMap((m) => m.apiPrefixes.map((p) => [p, m.key] as [string, string]))
  .sort((a, b) => b[0].length - a[0].length)

export function findModule(key: string): ResilienceModule | undefined {
  return BY_KEY.get(key)
}

/** Resolve the module that owns an API pathname (e.g. /api/pos/menu → pos). */
export function resolveModuleKey(pathname: string): string | null {
  // exact-or-prefix match on path segments: /api/pos/123 belongs to /api/pos
  for (const [prefix, key] of PREFIX_MAP) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) return key
  }
  return null
}

/** The app modules rendered in the Admin System Health grid. */
export function appModules(): ResilienceModule[] {
  return RESILIENCE_MODULES.filter((m) => m.kind === 'app')
}

/** Frontend-facing fix points for the generic "module isolated" card. */
export function moduleFixPoints(key: string): string[] {
  return findModule(key)?.fixPoints ?? GENERIC_MODULE_FIXES
}
