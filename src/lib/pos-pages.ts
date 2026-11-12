import {
  UtensilsCrossed, ChefHat, ReceiptText, Wallet, CreditCard, BarChart3, Settings2,
  PartyPopper,
} from 'lucide-react'

/**
 * The POS module's pages — the single source of truth for both the app
 * header's arrow navigator (‹ page ›) and the PosModule's page router.
 * Ids match NAV_ITEMS' `pos` children in src/lib/navigation.ts.
 * `banquet` is the Events & Banquet page — it relocated INTO the POS module
 * (user request) and also has a dedicated tab in the POS header, right
 * before the "New ticket" button.
 */
export const POS_PAGES = [
  { id: 'terminal', label: 'POS Terminal', icon: UtensilsCrossed },
  { id: 'banquet', label: 'Events & Banquet', icon: PartyPopper },
  { id: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { id: 'orders', label: 'Orders', icon: ReceiptText },
  { id: 'settlement', label: 'Settlement', icon: Wallet },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const

export type PosPageId = (typeof POS_PAGES)[number]['id']
