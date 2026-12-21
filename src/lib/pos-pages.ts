import {
  UtensilsCrossed, ChefHat, ReceiptText, Wallet, CreditCard, BarChart3, Settings2,
  PartyPopper, BedDouble,
} from 'lucide-react'

/**
 * The POS module's pages — the single source of truth for both the app
 * header's arrow navigator (‹ page ›) and the PosModule's page router.
 * Ids match NAV_ITEMS' `pos` children in src/lib/navigation.ts.
 *
 * Operational pages (terminal / kitchen / settlement) and admin-console
 * pages (reports, settings) live side by side — the admin pages configure
 * what the operational pages run on.
 *
 * Floor Plan (`tables`) and Menu Manager (`menus`) RELOCATED into the POS
 * terminal's Settings page as dedicated tabs (user request) — they are no
 * longer top-level pages; open POS → Settings to reach them.
 *
 * `banquet` is the Events & Banquet page — it relocated INTO the POS module
 * (user request) and also has a dedicated tab in the POS header, right
 * before the "New ticket" button.
 * `room-service` is the room-service destination view — the tickets moved
 * there via Table Transfer → Room Service (and new room-service orders)
 * are tracked live from the server.
 */
export const POS_PAGES = [
  { id: 'terminal', label: 'POS Terminal', icon: UtensilsCrossed },
  { id: 'banquet', label: 'Events & Banquet', icon: PartyPopper },
  { id: 'room-service', label: 'Room Service', icon: BedDouble },
  { id: 'kitchen', label: 'Kitchen Display', icon: ChefHat },
  { id: 'orders', label: 'Orders', icon: ReceiptText },
  { id: 'settlement', label: 'Settlement', icon: Wallet },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings2 },
] as const

export type PosPageId = (typeof POS_PAGES)[number]['id']
