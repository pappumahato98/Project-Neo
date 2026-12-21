import {
  LayoutDashboard, CalendarDays, BedDouble, Clock, UtensilsCrossed,
  ClipboardCheck, Users, UserCog, Calculator, Package,
  Wrench, TrendingUp, Globe, LifeBuoy, BarChart3, Settings, UserCircle,
  Shield, UserCheck, Landmark,
} from 'lucide-react'

export interface NavItem {
  id: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  color: string // tailwind color class
  badge?: number
  children?: NavChild[]
}

export interface NavChild {
  id: string
  label: string
  /** optional per-sub-module icon (rendered by Help > User Manual when present) */
  icon?: React.ComponentType<{ className?: string }>
}

export const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    color: 'text-emerald-600',
    children: [
      { id: 'overview', label: 'Overview' },
      { id: 'integration-flow', label: 'Integration Flow' },
    ],
  },
  {
    id: 'admin',
    label: 'Admin Panel',
    icon: Shield,
    color: 'text-red-600',
    children: [
      { id: 'admin-dashboard', label: 'Overview' },
      { id: 'user-management', label: 'Users' },
      { id: 'roles-permissions', label: 'Roles & Permissions' },
      { id: 'audit-log', label: 'Audit Log' },
      { id: 'system-config', label: 'System Config' },
      { id: 'security', label: 'Security' },
      { id: 'backup-restore', label: 'Backup & Restore' },
      { id: 'email-management', label: 'Email & Notifications' },
      { id: 'database-management', label: 'Database' },
      { id: 'import-export', label: 'Import / Export' },
      { id: 'data-management', label: 'Data Management' },
      { id: 'feature-flags', label: 'Feature Flags' },
      { id: 'display-settings', label: 'Display' },
      { id: 'api-keys', label: 'API Keys' },
      { id: 'secrets-management', label: 'Secrets' },
      { id: 'integrations', label: 'Integrations' },
      { id: 'microservices', label: 'Microservices' },
      { id: 'system-health', label: 'System Health' },
      { id: 'cache-management', label: 'Cache Management' },
      { id: 'system-logs', label: 'System Logs' },
      { id: 'license-management', label: 'License' },
    ],
  },
  {
    id: 'front-desk',
    label: 'Front Desk',
    icon: CalendarDays,
    color: 'text-blue-600',
    children: [
      { id: 'dashboard', label: 'Dashboard' },
      { id: 'new-reservation', label: 'New Reservation' },
      { id: 'reservations', label: 'Reservations' },
      { id: 'check-in', label: 'Check-In' },
      { id: 'arrivals', label: 'Arrivals' },
      { id: 'in-house', label: 'In-House Guests' },
      { id: 'departures', label: 'Departures' },
      { id: 'folio', label: 'Guest Folio' },
      { id: 'calendar', label: 'Calendar' },
      { id: 'reports', label: 'Reports' },
    ],
  },
  {
    id: 'rooms',
    label: 'Room Management',
    icon: BedDouble,
    color: 'text-teal-600',
    children: [
      { id: 'room-board', label: 'Room Board' },
      { id: 'room-types', label: 'Room Types' },
      { id: 'restrictions', label: 'Restrictions' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    icon: Clock,
    color: 'text-amber-600',
    children: [
      { id: 'night-audit', label: 'Night Audit' },
      { id: 'day-close', label: 'Day Close' },
      { id: 'cashier', label: 'Cashier Shifts' },
      { id: 'shift-handover', label: 'Shift Handover' },
      { id: 'user-activity', label: 'User Activity' },
      { id: 'reports', label: 'Reports' },
    ],
  },
  {
    id: 'pos',
    label: 'Point of Sale',
    icon: UtensilsCrossed,
    color: 'text-orange-600',
    children: [
      { id: 'terminal', label: 'POS Terminal' },
      // Visual floor-plan designer + live floor + table reports (admin console)
      { id: 'tables', label: 'Floor Plan' },
      // Enterprise menu manager — menus, items, modifiers, pricing, QR (admin console)
      { id: 'menus', label: 'Menu Manager' },
      // Events & Banquet relocated INTO the POS module (user request) —
      // its header tab sits right before "New ticket"
      { id: 'banquet', label: 'Events & Banquet' },
      // Room Service destination view — table transfers to Room Service
      // and new room-service orders are tracked live here
      { id: 'room-service', label: 'Room Service' },
      { id: 'kitchen', label: 'Kitchen Display' },
      { id: 'orders', label: 'Orders' },
      { id: 'settlement', label: 'Settlement' },
      { id: 'payments', label: 'Payments' },
      { id: 'reports', label: 'Reports' },
      { id: 'settings', label: 'Settings' },
    ],
  },
  {
    id: 'housekeeping',
    label: 'Housekeeping',
    icon: ClipboardCheck,
    color: 'text-green-600',
    children: [
      { id: 'tasks', label: 'Task Board' },
      { id: 'workflow', label: 'Work Flow' },
      { id: 'inspection', label: 'Inspections' },
      { id: 'lost-found', label: 'Lost & Found' },
    ],
  },
  {
    id: 'crm',
    label: 'Guest CRM',
    icon: Users,
    color: 'text-rose-600',
    children: [
      { id: 'profiles', label: 'Guest/Company Profile' },
      { id: 'loyalty', label: 'Loyalty Program' },
      { id: 'campaigns', label: 'Campaigns' },
    ],
  },
  {
    id: 'hr',
    label: 'HR & Payroll',
    icon: UserCog,
    color: 'text-pink-600',
    children: [
      { id: 'hr-dashboard', label: 'HR Dashboard' },
      { id: 'employees', label: 'Staff Directory' },
      { id: 'departments', label: 'Departments' },
      { id: 'org-chart', label: 'Org Chart' },
      { id: 'onboarding', label: 'Onboarding' },
      { id: 'attendance', label: 'Attendance' },
      { id: 'overtime', label: 'Overtime' },
      { id: 'payroll', label: 'Payroll' },
      { id: 'payslip', label: 'Payslip' },
      { id: 'compensation', label: 'Compensation' },
      { id: 'schedules', label: 'Schedules' },
      { id: 'performance', label: 'Performance' },
      { id: 'leave', label: 'Leave Management' },
      { id: 'training', label: 'Training' },
      { id: 'shift-exchange', label: 'Shift Exchange' },
      { id: 'recruitment', label: 'Recruitment' },
      { id: 'documents', label: 'Documents' },
      { id: 'grievances', label: 'Grievances & Discipline' },
    ],
  },
  {
    id: 'staff',
    label: 'Staff Management',
    icon: UserCheck,
    color: 'text-sky-600',
    children: [
      { id: 'staff-dashboard', label: 'Staff Dashboard' },
      { id: 'staff-directory', label: 'Staff Directory' },
      { id: 'staff-scheduling', label: 'Scheduling' },
      { id: 'staff-attendance', label: 'Attendance' },
      { id: 'staff-shifts', label: 'Shift Management' },
      { id: 'staff-communication', label: 'Communication' },
      { id: 'staff-documents', label: 'Documents' },
      { id: 'staff-performance', label: 'Performance' },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    icon: Calculator,
    color: 'text-purple-600',
    children: [
      { id: 'fin-dashboard', label: 'Financial Dashboard' },
      { id: 'ledger', label: 'Chart of Accounts' },
      { id: 'journal', label: 'Journal Entries' },
      { id: 'reports', label: 'Financial Reports' },
      { id: 'invoices', label: 'Invoices' },
      { id: 'budget', label: 'Budgets' },
      { id: 'trial-balance', label: 'Trial Balance' },
      { id: 'cash-flow', label: 'Cash Flow' },
      { id: 'accounts-receivable', label: 'Accounts Receivable' },
      { id: 'accounts-payable', label: 'Accounts Payable' },
      { id: 'profit-centers', label: 'Profit Centers' },
      { id: 'reconciliation', label: 'Reconciliation' },
      { id: 'period-close', label: 'Period Close' },
      { id: 'tax-management', label: 'Tax Management' },
      { id: 'fixed-assets', label: 'Fixed Assets' },
      { id: 'bank-accounts', label: 'Bank Accounts' },
      { id: 'cost-centers', label: 'Cost Centers' },
      { id: 'audit-trail', label: 'Audit Trail' },
    ],
  },
  {
    id: 'nepal-erp',
    label: 'Nepal ERP',
    icon: Landmark,
    color: 'text-amber-700',
    children: [
      { id: 'overview', label: 'Compliance Overview' },
      { id: 'cbms', label: 'CBMS / IRD Sync' },
      { id: 'vat', label: 'VAT Registers & Return' },
      { id: 'tax', label: 'Tax & Payroll' },
      { id: 'leave', label: 'Leave & Holidays' },
      { id: 'audit', label: 'Audit Log' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    icon: Package,
    color: 'text-cyan-700',
    children: [
      { id: 'stock', label: 'Stock Levels' },
      { id: 'vendors', label: 'Vendors' },
      { id: 'requisitions', label: 'Requisitions' },
      { id: 'adjustments', label: 'Stock Adjustments' },
      { id: 'purchase-orders', label: 'Purchase Orders' },
      { id: 'recipes', label: 'Recipes / BOM' },
      { id: 'reports', label: 'Reports' },
    ],
  },
  {
    id: 'maintenance',
    label: 'Maintenance',
    icon: Wrench,
    color: 'text-orange-700',
    children: [
      { id: 'work-orders', label: 'Work Orders' },
      { id: 'assets', label: 'Asset Register' },
    ],
  },
  {
    id: 'revenue',
    label: 'Revenue Mgmt',
    icon: TrendingUp,
    color: 'text-emerald-700',
    children: [
      { id: 'demand-calendar', label: 'Demand Calendar' },
      { id: 'pricing', label: 'Pricing Rules' },
      { id: 'rate-intelligence', label: 'Rate Intelligence' },
    ],
  },
  {
    id: 'channel-manager',
    label: 'Channel Manager',
    icon: Globe,
    color: 'text-sky-600',
    children: [
      { id: 'channels', label: 'Channels' },
      { id: 'bookings', label: 'Bookings' },
    ],
  },
  {
    id: 'help',
    label: 'Help & Support',
    icon: LifeBuoy,
    color: 'text-violet-600',
    children: [
      { id: 'getting-started', label: 'Getting Started' },
      { id: 'shortcuts', label: 'Keyboard Shortcuts' },
      { id: 'manual', label: 'User Manual' },
      { id: 'faq', label: 'FAQ' },
      { id: 'contact', label: 'Contact Support' },
    ],
  },
  {
    id: 'profile',
    label: 'My Profile',
    icon: UserCircle,
    color: 'text-violet-600',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    color: 'text-slate-600',
  },
]

// ─── Extra Sub-Module Labels ─────────────────────────────────
// Internal sub-modules that exist in the app but aren't in the sidebar NAV_ITEMS children
export const EXTRA_SUB_MODULE_LABELS: Record<string, Record<string, string>> = {
  'front-desk': {
    'check-in-process': 'Check-In Process',
    'guest-ledger': 'Guest Ledger',
    'rate-posting': 'Rate Posting',
    settlement: 'Settlement',
  },
}

/**
 * Resolve the display label for a sub-module within a given module.
 * Checks NAV_ITEMS children first, then falls back to EXTRA_SUB_MODULE_LABELS.
 */
export function getSubModuleLabel(moduleId: string, subModuleId: string): string | null {
  const navItem = NAV_ITEMS.find(n => n.id === moduleId)
  const fromNav = navItem?.children?.find(c => c.id === subModuleId)
  if (fromNav) return fromNav.label
  const fromExtra = EXTRA_SUB_MODULE_LABELS[moduleId]?.[subModuleId]
  return fromExtra ?? null
}

/**
 * Get the default sub-module for a given module (first child or null).
 */
export function getDefaultSubModule(moduleId: string): string | null {
  const navItem = NAV_ITEMS.find(n => n.id === moduleId)
  return navItem?.children?.[0]?.id ?? null
}
