import {
  UtensilsCrossed, ChefHat, ReceiptText, Wallet, CreditCard, BarChart3, Settings2,
} from 'lucide-react'

/**
 * The POS module's pages — the single source of truth for both the app
 * header's arrow navigator (‹ page ›) and the PosModule's page router.
 * Ids match NAV_ITEMS' `pos` children in src/lib/navigation.ts.
 */
export const POS_PAGES = [
  { id: 'terminal', label: 'POS Terminal', icon: UtensilsCrossed },
  { id: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { id: 'orders', label: 'Orders', icon: ReceiptText },
  { id: 'settlement', label: 'Settlement', icon: Wallet },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const

export type PosPageId = (typeof POS_PAGES)[number]['id']
