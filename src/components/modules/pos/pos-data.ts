'use client'

/**
 * NeoPOS — shared types, formatting helpers and React Query hooks.
 *
 * Data flows:
 *  ┌──────────┐   order    ┌───────────┐  charge-to-room  ┌────────────┐
 *  │ Terminal │ ─────────► │  PosOrder │ ───────────────► │ Guest Folio│
 *  └──────────┘            └─────┬─────┘                  └─────┬──────┘
 *                                │ cash / card / wallet / credit      │
 *                                ▼ (PosPayment ledger)               ▼
 *                        ┌──────────────┐   auto-post   ┌────────────┐
 *                        │ Journal (GL) │ ◄──────────── │  Accounting│
 *                        └──────────────┘               └────────────┘
 *  Every settlement method writes a PosPayment record — the Settlement tab
 *  tracks them all. Menu items linked to recipes also decrement/restore
 *  Inventory stock on close/refund. Every terminal action writes a
 *  PosActivity row (ticket analyzer + audit trail).
 *
 * API contract (all routes relative, JSON):
 *  GET  /api/pos?view=terminal   → TerminalData (outlets, menu, open orders,
 *                                  in-house guests, tables, reservations, settings)
 *  GET  /api/pos?view=kitchen    → { orders }
 *  GET  /api/pos?view=orders     → { orders }        (filters: range/outletId/status/payment)
 *  GET  /api/pos?view=payments   → PaymentsLedgerData
 *  GET  /api/pos?view=bills      → { bills }         (settled bills for reprint/unsettle)
 *  GET  /api/pos?view=analyzer   → AnalyzerData      (ticket analyzer)
 *  GET  /api/pos/settings        → { settings, tables, outlets }
 *  GET  /api/pos/reports?type=…  → ReportResponse    (from/to/outletId params)
 *
 *  POST /api/pos { action: … }:
 *    create_order · add_items · update_item_qty · set_item_status
 *    update_order_status · apply_discount · close_order (settle/resettle)
 *    void_order · refund_order
 *    ── new ──
 *    update_guest · transfer_table · merge_orders · split_order
 *    cancel_item · cancel_order · unsettle_order · comp_order · comp_item
 *    print_bill · print_kot · seat_reservation · create_reservation
 *    update_reservation_status
 *
 *  POST /api/pos/settings { action: save_settings | add_table | update_table | delete_table }
 */

import * as React from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { isLightPosAction } from '@/lib/pos-light-actions'
import { useRealtimeStore } from '@/hooks/use-pos-realtime'

// ─── Types ────────────────────────────────────────────────────────

export interface PosOutlet {
  id: string
  name: string
  code: string
  type: string // restaurant | bar | spa | business_center | …
  description?: string | null
  location?: string | null
  active?: boolean
}

export interface PosMenuItem {
  id: string
  outletId: string
  name: string
  category: string
  price: number
  taxRate: number
  available: boolean
  recipeId: string | null
  /** Recipe link context (GET /api/pos/menu) — cost per serving, name, etc. */
  recipeName?: string | null
  recipeCostPerServing?: number | null
  recipeServings?: number | null
  recipeActive?: boolean | null
  // ── menu-manager enrichment (GET /api/pos?view=terminal) — the terminal
  //    grid consumes modifiers / price overrides / stock / kitchen routing ──
  /** manual sold-out flag — blocks ordering while the item stays visible */
  isSoldOut?: boolean
  /** recipe-linked stock tracking — stockAvailable caps the orderable qty */
  stockTracked?: boolean
  /** servings the pantry can still cover (null = untracked) */
  stockAvailable?: number | null
  /** modifier / options groups (active, with active options) — tapping an
   *  item with groups opens the ModifierDialog instead of adding directly */
  modifierGroups?: {
    id: string
    name: string
    nameNp?: string | null
    minSelection: number
    maxSelection: number
    isRequired: boolean
    options: { id: string; name: string; priceDelta: number; isDefault: boolean }[]
  }[]
  /** outlet / service-type price overrides — the effective price shown in
   *  the grid and charged into the cart resolves through these first */
  priceOverrides?: { id: string; outletId: string | null; serviceType: string | null; price: number }[]
  /** kitchen routing station (hot_kitchen / cold_kitchen / grill / bar /
   *  bakery) — KOT grouping + KDS signal, never shown in the grid itself */
  station?: string | null
  imageUrl?: string | null
  nameNp?: string | null
  /** 0–3 chili heat */
  spiceLevel?: number
  dietary?: string[]
  isCombo?: boolean
  code?: string | null
  sku?: string | null
  description?: string | null
}

export interface PosOrderItem {
  id: string
  menuItemId: string
  name?: string
  /** customer-facing label printed on the INVOICE BILL only — the KOT/BOT
   *  and the database keep the original menu name (user request: Rename Item) */
  displayName?: string | null
  quantity: number
  unitPrice: number
  totalPrice: number
  status: string // pending | preparing | ready | served | voided
  notes?: string | null
  voidReason?: string | null
  isComplimentary?: boolean
  compReason?: string | null
  /** KOT round that announced this item's cancellation (cancel report) */
  cancelKotNo?: number | null
  /** VAT rate of the underlying menu item (0 = non-vatable) — carried from
   *  the server so the Order Details column can flag non-VAT lines */
  taxRate?: number | null
  /** true for ad-hoc rows typed through the Open Order popup (materialized
   *  as throwaway 'Custom' menu items) — these lines carry an "Open Order"
   *  label in the ticket column and the KOT/BOT (user request) */
  isOpenOrder?: boolean
  /** chosen modifiers on the line (parsed server-side; the deltas are
   *  ALREADY folded into unitPrice) — shown on the ticket column, the
   *  KOT/BOT and the KDS so the kitchen sees "no onion"-style labels */
  modifiers?: { name: string; priceDelta: number }[] | null
  /** kitchen station of the underlying menu item — KOT print routing
   *  groups by station; the KDS shows a badge + filter per station */
  station?: string | null
}

export type PosOrderType = 'dine_in' | 'room_service' | 'take_away' | 'appointment' | 'banquet'

export interface PosOrder {
  id: string
  outletId: string | null
  outletName?: string | null
  orderType: PosOrderType
  tableNumber: number | null
  guestName: string | null
  guestPhone?: string | null
  notes?: string | null
  reservationId: string | null
  folioId: string | null
  status: string // open | in_progress | ready | served | closed | cancelled | voided | refunded
  serverName: string | null
  guestCount: number
  totalAmount: number
  subtotal?: number
  taxAmount: number
  discountAmount: number
  serviceCharge?: number
  paymentStatus: string // unpaid | paid_cash | paid_card | paid_wallet | paid_credit | paid_split | room_charge | complimentary
  // ── extended customer info (Customer Info tab) ──
  customerAddress?: string | null
  customerPanVat?: string | null
  companyId?: string | null
  companyName?: string | null
  crmGuestId?: string | null
  // ── take-away delivery assignment (Delivery Person box) ──
  deliveryPersonId?: string | null
  deliveryPersonName?: string | null
  billNo?: string | null
  settledAt?: string | null
  settledBy?: string | null
  resettleCount?: number
  reprintCount?: number
  /** KOT round counter — every "send to kitchen" bumps it; the round's
   *  kitchen ticket number is {prefix}-{order}-{kotSeq} */
  kotSeq?: number
  kotPrintedAt?: string | null
  billPrintedAt?: string | null
  isComplimentary?: boolean
  compReason?: string | null
  compBy?: string | null
  cancelledAt?: string | null
  cancelReason?: string | null
  splitFromId?: string | null
  mergedFrom?: string | null
  voidedAt?: string | null
  voidReason?: string | null
  refundedAt?: string | null
  refundReason?: string | null
  createdAt: string
  updatedAt: string
  items: PosOrderItem[]
}

export interface InHouseGuest {
  reservationId: string
  folioId: string
  roomNumber: string
  guestName: string
  /** in-house guest's phone — auto-fills the Customer Info tab */
  guestPhone?: string | null
  folioBalance: number
}

// ─── Tables & reservations ────────────────────────────────────────

export interface PosTable {
  id: string
  outletId: string
  number: number
  seats: number
  zone: string | null
  status: string // available | occupied | reserved | dirty | out_of_order
  features?: string | null // comma-separated: Window,VIP,Outdoor,Booth…
  notes: string | null
}

/** Bill-to company from the Customer Info tab (PosCompany rows). */
export interface PosCompany {
  id: string
  name: string
  address: string | null
  panVatNo: string | null
  phone: string | null
  contactPerson: string | null
  active: boolean
}

/** Take-away delivery rider from the Delivery Person box roster. */
export interface PosDeliveryPerson {
  id: string
  name: string
  phone: string | null
  active: boolean
}

/** Guest CRM profile (light shape returned by /api/guests). */
export interface CrmGuest {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  vipLevel: string
  nationality: string | null
  address?: string | null
  city?: string | null
  country?: string | null
}

export interface PosReservation {
  id: string
  outletId: string
  tableNumber: number | null
  guestName: string
  guestPhone: string | null
  partySize: number
  guestCount?: number
  reservedAt: string
  status: string // booked | seated | completed | cancelled | no_show
  notes: string | null
  orderId: string | null
  // ── cross-module links (user request: table reservations are logically
  //    linked with the Banquet module and the Front Desk stay) ──
  /** the banquet this party EXPANDED into when the pax outgrew the table */
  banquetEvent?: {
    id: string
    name: string
    eventType: string
    venue: string | null
    expectedPax: number
    status: string
    startDate: string
  } | null
  /** the in-house stay the table guest is checked into (room number) */
  stay?: {
    reservationId: string
    confirmationNo: string
    roomNumber: string
    guestName: string
    status: string
  } | null
}

// ─── POS settings ─────────────────────────────────────────────────

export interface PosSettings {
  id: string
  billPrefix: string
  billNextNo: number
  kotPrefix: string
  enableServiceCharge: boolean
  serviceChargeRate: number // % on (subtotal − discount)
  roundTo: number // 0 = off, 1 = nearest rupee
  printHeader: string | null
  printFooter: string | null
}

// ─── Activity trail (ticket analyzer) ─────────────────────────────

export interface PosActivity {
  id: string
  orderId: string | null
  action: string
  details: string | null
  userName: string | null
  createdAt: string
}

// ─── Payments ─────────────────────────────────────────────────────

export type PaymentMethod = 'cash' | 'card' | 'wallet_bank' | 'credit' | 'room_charge'

/** One payment record from the PosPayment ledger. */
export interface PosPayment {
  id: string
  orderId: string
  method: PaymentMethod
  amount: number
  tenderedAmount: number | null
  changeAmount: number | null
  cardType: string | null
  cardLast4: string | null
  authCode: string | null
  provider: string | null
  referenceNo: string | null
  customerName: string | null
  customerPhone: string | null
  dueDate: string | null
  reservationId: string | null
  folioId: string | null
  status: string // completed | refunded | unsettled
  receivedBy: string | null
  notes: string | null
  createdAt: string
  order: {
    id: string
    billNo: string | null
    orderType: PosOrderType
    tableNumber: number | null
    guestName: string | null
    status: string
    paymentStatus: string
    totalAmount: number
    taxAmount: number
    discountAmount: number
    serverName: string | null
    outletName: string | null
    items: { name?: string | null; quantity: number; totalPrice: number }[]
  } | null
}

export interface PaymentsLedgerData {
  payments: PosPayment[]
  outlets: { id: string; name: string }[]
  totals: {
    count: number
    amount: number
    byMethod: { method: PaymentMethod; count: number; amount: number }[]
  }
}

/** Canonical method metadata shared by the payment sheet, ledger and reports. */
export const PAYMENT_METHODS: {
  id: PaymentMethod
  label: string
  short: string
  icon: string // lucide icon name mapped in components
  hint: string
  color: string // tailwind accent for badges/bars
  badge: string // badge classes
}[] = [
  {
    id: 'cash', label: 'Cash', short: 'Cash', icon: 'banknote',
    hint: 'DR Cash · CR Revenue + VAT', color: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  },
  {
    id: 'card', label: 'Card', short: 'Card', icon: 'credit-card',
    hint: 'DR Card Receivable · CR Revenue + VAT', color: 'bg-teal-500', badge: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  },
  {
    id: 'wallet_bank', label: 'Wallet / Bank', short: 'Wallet', icon: 'wallet',
    hint: 'DR Bank · CR Revenue + VAT', color: 'bg-cyan-500', badge: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  },
  {
    id: 'credit', label: 'Credit', short: 'Credit', icon: 'notebook-pen',
    hint: 'DR Accounts Receivable · CR Revenue + VAT', color: 'bg-amber-500', badge: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  },
  {
    id: 'room_charge', label: 'Charge to Room', short: 'Room', icon: 'bed',
    hint: 'Guest folio · DR AR · CR Revenue + VAT', color: 'bg-violet-500', badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  },
]

export const PAYMENT_METHOD_MAP: Record<string, (typeof PAYMENT_METHODS)[number]> =
  Object.fromEntries(PAYMENT_METHODS.map((m) => [m.id, m]))

/** paymentStatus → method (for order badges on legacy rows). */
export const STATUS_TO_METHOD: Record<string, PaymentMethod> = {
  paid_cash: 'cash',
  paid_card: 'card',
  paid_wallet: 'wallet_bank',
  paid_credit: 'credit',
  room_charge: 'room_charge',
  paid_split: 'cash', // split orders show a combined badge in context
}

export function paymentMethodOf(statusOrMethod: string): PaymentMethod {
  if (PAYMENT_METHOD_MAP[statusOrMethod]) return statusOrMethod as PaymentMethod
  return STATUS_TO_METHOD[statusOrMethod] ?? 'cash'
}

export interface TerminalData {
  outlets: PosOutlet[]
  menuItems: PosMenuItem[]
  openOrders: PosOrder[]
  inHouseGuests: InHouseGuest[]
  tables: PosTable[]
  reservations: PosReservation[]
  settings: PosSettings
  companies?: PosCompany[]
  /** assignable waiters / servers (active users) for the Waiter picker */
  waiters?: string[]
  /** take-away delivery riders for the Delivery Person box */
  deliveryPersons?: PosDeliveryPerson[]
}

export interface DailySalesData {
  date: string
  kpis: {
    grossSales: number
    netRevenue: number
    vatCollected: number
    discounts: number
    orderCount: number
    averageTicket: number
  }
  byOutlet: { outletName: string; orders: number; revenue: number }[]
  byPayment: { method: string; count: number; amount: number }[]
  topItems: { name: string; quantity: number; revenue: number }[]
  hourly: { hour: number; revenue: number; orders: number }[]
}

export interface TaxConfig {
  id: string
  name: string
  type: string
  rate: number
  isActive: boolean
  isDefault: boolean
  appliesTo: string | null
}

// ─── Ticket analyzer ──────────────────────────────────────────────

export interface AnalyzerOrderRow {
  id: string
  billNo: string | null
  outletName: string | null
  orderType: PosOrderType
  tableNumber: number | null
  guestName: string | null
  serverName: string | null
  createdAt: string
  firstKotAt: string | null
  servedAt: string | null
  settledAt: string | null
  status: string
  paymentStatus: string
  totalAmount: number
  itemCount: number
  kotMinutes: number | null // open → first KOT
  dineMinutes: number | null // open → settled
  settleMinutes: number | null // served → settled
}

export interface AnalyzerData {
  orders: AnalyzerOrderRow[]
  kpis: {
    orderCount: number
    avgKotMinutes: number
    avgDineMinutes: number
    avgSettleMinutes: number
    byServer: { serverName: string; orders: number; revenue: number; avgDineMinutes: number }[]
    byOutlet: { outletName: string; orders: number; revenue: number; avgDineMinutes: number }[]
  }
}

// ─── Reports ──────────────────────────────────────────────────────

export type ReportType =
  | 'overview' // chart dashboard over the range (uses /api/pos/reports?type=overview)
  | 'daily' // single-day dashboard (uses /api/pos/daily-sales)
  | 'bill-wise'
  | 'item-wise'
  | 'category-wise'
  | 'order-type'
  | 'settlement'
  | 'complementary'
  | 'discounted'
  | 'cancel'
  | 'void'
  | 'kitchen'
  | 'wastage'
  | 'reasons'
  | 'staff-sales'
  | 'day-book'
  | 'z-reading'
  | 'sales-register'
  | 'activity-log'

export const REPORT_TYPES: { id: ReportType; label: string; hint: string }[] = [
  { id: 'overview', label: 'Overview Dashboard', hint: 'Range analytics — trend, order-type mix, hourly curve, payment mix, categories, top items' },
  { id: 'daily', label: 'Daily Summary', hint: 'Today at a glance — KPIs, outlets, payment mix, top items' },
  { id: 'bill-wise', label: 'Bill Wise', hint: 'Every bill with subtotal, discount, service charge, tax and total' },
  { id: 'item-wise', label: 'Item Wise', hint: 'Quantity and revenue per menu item' },
  { id: 'category-wise', label: 'Category Wise', hint: 'Sales grouped by menu category and outlet' },
  { id: 'order-type', label: 'Order-Type Mix', hint: 'Dine-in / take-away / room-service performance with covers and share' },
  { id: 'settlement', label: 'Settlement Report', hint: 'Every payment record by method with references' },
  { id: 'complementary', label: 'Complementary', hint: 'Comped bills and items with approval trail' },
  { id: 'discounted', label: 'Discounted Bills', hint: 'Bills with discounts and their effect' },
  { id: 'cancel', label: 'Cancel Report', hint: 'Cancelled items and cancelled orders with reasons' },
  { id: 'void', label: 'Void Report', hint: 'Voided tickets with value and reason' },
  { id: 'kitchen', label: 'Kitchen Report (KOT)', hint: 'KOT analysis — every ticket that hit the kitchen: items fired, value, cancelled KOTs and top production' },
  { id: 'wastage', label: 'Wastage Sheet', hint: 'Kitchen & bar wastage — losses by category, reason and outlet; log new entries right from the sheet' },
  { id: 'reasons', label: 'Reasons Analysis', hint: 'Discount / comp / cancel / void / refund aggregated by reason' },
  { id: 'activity-log', label: 'Activity Log', hint: 'Audit trail — every terminal action with user, date & time; filter by user and action' },
  { id: 'staff-sales', label: 'Staff Sales', hint: 'Server performance — orders, guests, revenue' },
  { id: 'day-book', label: 'Day Book Summary', hint: 'Day-by-day totals with payment method break-up' },
  { id: 'z-reading', label: 'Z-Reading (Server × Day)', hint: 'Shift close per server — sales plus the cash/card/wallet drawer' },
  { id: 'sales-register', label: 'Sales Register (Nepali Standard)', hint: 'VAT register with Bikram Sambat dates' },
]

export interface ReportMeta {
  from: string
  to: string
  outletId: string
  bsFrom?: string
  bsTo?: string
  generatedAt: string
  /** distinct server roster in the outlet+date scope — powers the server
   *  filter dropdown (scoped BEFORE the server filter so options persist) */
  servers?: string[]
  /** activity-log only — distinct userName roster + action vocabulary in
   *  the outlet+date scope (scoped BEFORE those filters so options persist) */
  users?: string[]
  actions?: string[]
}

export interface BillWiseRow {
  id: string
  billNo: string | null
  createdAt: string
  settledAt: string | null
  outletName: string | null
  orderType: PosOrderType
  tableNumber: number | null
  guestName: string | null
  serverName: string | null
  status: string
  paymentStatus: string
  subtotal: number
  discount: number
  serviceCharge: number
  tax: number
  total: number
  /** non-voided item quantity count */
  itemCount: number
  /** completed PosPayment methods on the bill (split = several) */
  paymentMethods: string[]
  /** who ran the settlement (PosOrder.settledBy) */
  settledBy: string | null
  /** open → settle wall-clock minutes */
  durationMin: number | null
}

export interface ItemWiseRow {
  name: string
  outletName: string | null
  category: string
  quantity: number
  compQuantity: number
  cancelledQuantity: number
  gross: number
  netRevenue: number
}

export interface CategoryWiseRow {
  outletName: string | null
  category: string
  quantity: number
  revenue: number
}

export interface SettlementRow {
  id: string
  createdAt: string
  billNo: string | null
  outletName: string | null
  method: PaymentMethod
  amount: number
  tenderedAmount: number | null
  changeAmount: number | null
  reference: string | null
  customerName: string | null
  receivedBy: string | null
  status: string
}

export interface ComplementaryRow {
  id: string
  billNo: string | null
  createdAt: string
  outletName: string | null
  guestName: string | null
  compBy: string | null
  reason: string | null
  value: number
}

export interface DiscountedRow {
  id: string
  billNo: string | null
  createdAt: string
  outletName: string | null
  guestName: string | null
  serverName: string | null
  subtotal: number
  discount: number
  afterDiscount: number
}

export interface CancelRow {
  type: 'item' | 'order'
  id: string
  createdAt: string
  outletName: string | null
  tableNumber: number | null
  billNo: string | null
  /** cancellation ticket number issued to the kitchen/bar (KOT-XXXXXX-N) */
  kotNo?: string | null
  name: string
  quantity: number
  value: number
  reason: string | null
  userName: string | null
}

export interface VoidRow {
  id: string
  createdAt: string
  voidedAt: string | null
  outletName: string | null
  tableNumber: number | null
  billNo: string | null
  value: number
  reason: string | null
  serverName: string | null
}

/** One kitchen ticket — the Kitchen Report (KOT analysis) row. An order that
 *  hit the kitchen: kotSeq > 0 or a post-kitchen status (closed/served/ready).
 *  firedAt = kotPrintedAt ?? createdAt (pre-formatted BS date in firedBs). */
export interface KitchenRow {
  id: string
  /** KOT-XXXXX-N — null when no KOT round was ever fired (kotSeq = 0) */
  kotRef: string | null
  billNo: string | null
  outletName: string | null
  orderType: PosOrderType
  tableNumber: number | null
  serverName: string | null
  /** Σ quantity over non-voided items */
  itemCount: number
  /** first 3 non-voided item names, '…'-joined (compact KOT preview) */
  itemsPreview: string
  /** Σ unitPrice × quantity over non-voided items */
  value: number
  firedAt: string
  firedBs: string
  settledAt: string | null
  status: string
  isCancelledKot: boolean
  cancelKotNo: number | null
}

/** Kitchen Report aggregates — carried on ReportResponse.totals when
 *  type === 'kitchen'. byItem powers the "Top Kitchen Production" list. */
export interface KitchenTotals {
  orders: number
  /** Σ kotSeq — KOT rounds actually fired */
  kots: number
  totalItems: number
  totalValue: number
  cancelledKots: number
  voidedOrders: number
  avgItemsPerOrder: number
  byItem: { item: string; quantity: number; value: number }[]
}

/** One WastageLog entry — the Wastage Sheet row (kitchen & bar write-offs).
 *  bsDate arrives pre-formatted from the server. */
export interface WastageRow {
  id: string
  createdAt: string
  bsDate: string
  /** outlet name, or 'Main Store' for store-level (outlet-less) entries */
  outletName: string
  itemName: string
  category: string
  quantity: number
  unit: string
  unitCost: number
  /** quantity × unitCost — the total loss */
  value: number
  reason: string
  recordedBy: string | null
  approvedBy: string | null
  notes: string | null
}

/** Wastage Sheet aggregates — carried on ReportResponse.totals when
 *  type === 'wastage'; byCategory / byReason / byOutlet power the summary
 *  mini-tables above the sheet. */
export interface WastageTotals {
  entries: number
  totalValue: number
  byCategory: { category: string; count: number; value: number }[]
  byReason: { reason: string; count: number; value: number }[]
  byOutlet: { outlet: string; count: number; value: number }[]
}

export interface StaffSalesRow {
  serverName: string
  orders: number
  guests: number
  gross: number
  discount: number
  net: number
  avgTicket: number
}

export interface DayBookRow {
  date: string
  bsDate: string
  orders: number
  gross: number
  discount: number
  serviceCharge: number
  tax: number
  net: number
  cash: number
  card: number
  wallet_bank: number
  credit: number
  room_charge: number
}

export interface SalesRegisterRow {
  sn: number
  bsDate: string
  billNo: string | null
  outletName: string | null
  party: string
  taxableAmount: number
  tax: number
  total: number
  method: string
}

export interface OrderTypeRow {
  orderType: string
  orders: number
  covers: number
  items: number
  gross: number
  discount: number
  serviceCharge: number
  tax: number
  net: number
  total: number
  avgTicket: number
  pctOfRevenue: number
}

export interface ReasonRow {
  kind: 'Discount' | 'Complimentary' | 'Item Cancel' | 'Order Cancel' | 'Void' | 'Refund' | string
  reason: string
  count: number
  amount: number
}

export interface ZReadingRow {
  date: string
  bsDate: string
  server: string
  orders: number
  covers: number
  gross: number
  discount: number
  tax: number
  net: number
  total: number
  cash: number
  card: number
  wallet_bank: number
  credit: number
  room_charge: number
  refunds: number
}

/** One PosActivity audit row — WHO did WHAT and WHEN (the Activity Log
 *  report). bsDate arrives pre-formatted from the server. */
export interface ActivityLogRow {
  id: string
  createdAt: string
  bsDate: string
  userName: string | null
  action: string
  details: string | null
  billNo: string | null
  tableNumber: number | null
  orderType: string | null
  outletName: string | null
}

/** Activity Log badge vocabulary — label + tone per PosActivity action,
 *  mirroring the live logActivity call sites in /api/pos/route.ts.
 *  Tone classes follow the StatusBadge pattern (light 100/700 + dark 950/300). */
export const POS_ACTION_META: Record<string, { label: string; tone: string }> = {
  order_opened: { label: 'Order Opened', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  kot_issued: { label: 'KOT Issued', tone: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
  kot_cancelled: { label: 'KOT Cancelled', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  item_cancelled: { label: 'Item Cancelled', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  item_renamed: { label: 'Item Renamed', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  comp_applied: { label: 'Comp Applied', tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
  discount_applied: { label: 'Discount Applied', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  bill_printed: { label: 'Bill Printed', tone: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300' },
  bill_reprinted: { label: 'Bill Reprinted', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  settled: { label: 'Settled', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  resettle: { label: 'Resettled', tone: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300' },
  unsettled: { label: 'Unsettled', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  room_charge: { label: 'Room Charge', tone: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300' },
  order_split: { label: 'Order Split', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
  order_merged: { label: 'Order Merged', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
  tables_merged: { label: 'Tables Merged', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
  table_transferred: { label: 'Table Transferred', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
  order_cancelled: { label: 'Order Cancelled', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  order_voided: { label: 'Order Voided', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  order_refunded: { label: 'Refunded', tone: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300' },
  guest_updated: { label: 'Guest Updated', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  order_updated: { label: 'Order Updated', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  waiter_added: { label: 'Waiter Added', tone: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  delivery_person_added: { label: 'Delivery Added', tone: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  company_created: { label: 'Company Created', tone: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  reservation_created: { label: 'Reservation Created', tone: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300' },
  reservation_seated: { label: 'Reservation Seated', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
}

/** Label/tone lookup with graceful fallbacks: known action → meta;
 *  reservation_* prefix → Reservation; anything else → title-cased action. */
export function posActionMeta(action: string): { label: string; tone: string } {
  if (POS_ACTION_META[action]) return POS_ACTION_META[action]
  if (action.startsWith('reservation_'))
    return { label: `Reservation ${action.replace('reservation_', '').replace(/^\w/, (c) => c.toUpperCase())}`, tone: POS_ACTION_META.reservation_created.tone }
  return {
    label: action.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()),
    tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  }
}

/** Overview dashboard payload — carried on ReportResponse.totals when
 *  type === 'overview' (rows stay empty; the whole report IS the aggregate). */
export interface OverviewTotals {
  kpis: {
    grossSales: number
    discounts: number
    serviceCharge: number
    vat: number
    netRevenue: number
    totalCollected: number
    orders: number
    avgTicket: number
    covers: number
    itemsSold: number
  }
  trend: { date: string; bsDate: string; revenue: number; orders: number; net: number }[]
  byOrderType: { orderType: string; orders: number; revenue: number; covers: number; avgTicket: number }[]
  hourly: { hour: number; revenue: number; orders: number }[]
  byPayment: { method: string; count: number; amount: number }[]
  byCategory: { category: string; quantity: number; revenue: number }[]
  byOutlet: { outletName: string; orders: number; revenue: number }[]
  topItems: { name: string; quantity: number; revenue: number }[]
}

export interface ReportResponse {
  type: ReportType
  meta: ReportMeta
  rows:
    | BillWiseRow[]
    | ItemWiseRow[]
    | CategoryWiseRow[]
    | OrderTypeRow[]
    | SettlementRow[]
    | ComplementaryRow[]
    | DiscountedRow[]
    | CancelRow[]
    | VoidRow[]
    | KitchenRow[]
    | WastageRow[]
    | ReasonRow[]
    | StaffSalesRow[]
    | DayBookRow[]
    | ZReadingRow[]
    | SalesRegisterRow[]
    | ActivityLogRow[]
  /** per-type aggregates — Record<number> for table types, the full
   *  OverviewTotals payload for type === 'overview' */
  totals: Record<string, unknown>
}

// ─── Formatting ───────────────────────────────────────────────────

export function fmt(n: number): string {
  const v = Number(n || 0)
  // Money hygiene: whole rupees stay compact ("Rs 400"), fractional amounts
  // always show both decimals ("Rs 282.50") — never the truncated "Rs 282.5"
  // that mismatched the thermal receipt's 282.50.
  return `Rs ${Number.isInteger(v)
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function elapsedMinutes(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
}

export function minutesBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  if (!fromIso || !toIso) return null
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime()
  return ms >= 0 ? Math.round(ms / 60000) : null
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export const ORDER_TYPE_LABEL: Record<string, string> = {
  dine_in: 'Dine-In',
  room_service: 'Room Service',
  take_away: 'Take-Away',
  appointment: 'Appointment',
  banquet: 'Banquet',
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  ready: 'Ready',
  served: 'Served',
  closed: 'Settled',
  cancelled: 'Cancelled',
  voided: 'Voided',
  refunded: 'Refunded',
}

export const PAYMENT_STATUS_LABEL: Record<string, string> = {
  unpaid: 'Unpaid',
  paid_cash: 'Paid · Cash',
  paid_card: 'Paid · Card',
  paid_wallet: 'Paid · Wallet',
  paid_credit: 'Paid · Credit',
  paid_split: 'Paid · Split',
  room_charge: 'Charged to Room',
  complimentary: 'Complimentary',
}

/** Wastage category vocabulary (WastageLog.category) — label + badge tone,
 *  mirroring the POS_ACTION_META pattern. */
export const WASTAGE_CATEGORY_META: Record<string, { label: string; tone: string }> = {
  food: { label: 'Food', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  beverage: { label: 'Beverage', tone: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300' },
  bakery: { label: 'Bakery', tone: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
  produce: { label: 'Produce', tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  dairy: { label: 'Dairy', tone: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  meat: { label: 'Meat', tone: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' },
  other: { label: 'Other', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
}

/** Wastage reason vocabulary (WastageLog.reason) — display labels. */
export const WASTAGE_REASON_LABEL: Record<string, string> = {
  spoilage: 'Spoilage',
  expired: 'Expired',
  over_production: 'Over Production',
  preparation_error: 'Preparation Error',
  guest_complaint: 'Guest Complaint',
  dropped: 'Dropped',
  equipment_failure: 'Equipment Failure',
  portion_control: 'Portion Control',
}

/** Wastage unit vocabulary (WastageLog.unit) — short display forms. */
export const WASTAGE_UNIT_LABEL: Record<string, string> = {
  kg: 'kg',
  litre: 'L',
  piece: 'pc',
  pack: 'pack',
  gram: 'g',
}

/** Kitchen Report status badges — same tone system as StatusBadge but with
 *  tones for the pre-settlement kitchen statuses (open / in_progress /
 *  ready / served) too. Text comes from ORDER_STATUS_LABEL. */
export const KOT_STATUS_TONE: Record<string, string> = {
  open: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  ready: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  served: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  closed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  refunded: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
  voided: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  cancelled: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

// ─── Ticket math (client-side preview; server recomputes authoritatively) ──

export interface CartLine {
  /** Stable line identity — menuItemId + the chosen modifiers. The SAME item
   *  with DIFFERENT modifier sets coexists as SEPARATE cart lines; equal
   *  keys (same item + same modifier set) merge their quantity. Built by
   *  cartLineKey() at every construction site and used by bumpCart /
   *  setCartQty / the rename dialog as the line handle. */
  key?: string
  menuItemId: string
  name: string
  /** final per-unit price — the EFFECTIVE price (outlet + service-type
   *  overrides resolved) PLUS every selected modifier delta. The cart math
   *  (cartTotals) consumes this directly. */
  price: number
  taxRate: number
  quantity: number
  notes?: string
  /** chosen modifiers on this line — price deltas are already inside
   *  `price`; carried for display, KOT routing and the punch payload */
  modifiers?: { name: string; priceDelta: number }[]
  /** ad-hoc line from the Open Order popup — travels as name/price/taxRate
   *  when the ticket is punched (no real menuItemId yet) */
  isOpenOrder?: boolean
}

/**
 * Cart-line identity: `menuItemId` + a canonical JSON of the chosen
 * modifiers (sorted by name so the same set picked in a different group
 * order still merges). No modifiers → `${menuItemId}|`.
 */
export function cartLineKey(
  menuItemId: string,
  modifiers?: { name: string; priceDelta: number }[] | null,
): string {
  if (!modifiers || modifiers.length === 0) return `${menuItemId}|`
  const norm = modifiers
    .map((m) => ({ name: m.name, priceDelta: m.priceDelta }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.priceDelta - b.priceDelta)
  return `${menuItemId}|${JSON.stringify(norm)}`
}

export function cartTotals(cart: CartLine[], discount = 0, settings?: { enableServiceCharge?: boolean; serviceChargeRate?: number; roundTo?: number } | null) {
  const subtotal = cart.reduce((s, l) => s + l.price * l.quantity, 0)
  const rawTax = cart.reduce((s, l) => s + l.price * l.quantity * l.taxRate, 0)
  const cappedDiscount = Math.min(Math.max(0, discount), subtotal)
  const factor = subtotal > 0 ? (subtotal - cappedDiscount) / subtotal : 0
  const tax = rawTax * factor
  const serviceCharge = settings?.enableServiceCharge
    ? (subtotal - cappedDiscount) * (settings.serviceChargeRate ?? 0) / 100
    : 0
  let total = subtotal - cappedDiscount + serviceCharge + tax
  if (settings?.roundTo && settings.roundTo > 0) total = Math.round(total / settings.roundTo) * settings.roundTo
  return {
    subtotal,
    discount: cappedDiscount,
    tax,
    serviceCharge,
    net: subtotal - cappedDiscount,
    total,
  }
}

// ─── Query hooks ──────────────────────────────────────────────────

/**
 * Local snapshot hydration — kills the "Loading terminal…" flash on refresh.
 * The last successful response is persisted to localStorage (per property,
 * per user); on the next mount it seeds the query via initialData +
 * initialDataUpdatedAt so the terminal renders instantly while React Query
 * revalidates in the background (stale-while-revalidate). Snapshots expire
 * after 24h.
 *
 * SECURITY FIX (F-05): snapshots include guest PII (names, rooms, folio
 * balances, order notes) and full pricing. Keys are now namespaced with the
 * authenticated user id so a different signed-in user on a shared terminal
 * can never hydrate (or casually read) a predecessor's snapshot; logout
 * additionally purges all neopos:snap:* keys (see store.ts logout()).
 */
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000

interface Snapshot<T> {
  at: number
  data: T
}

function snapshotOwner(): string {
  if (typeof window === 'undefined') return 'anon'
  try {
    const raw = window.localStorage.getItem('meridian-auth')
    if (!raw) return 'anon'
    const parsed = JSON.parse(raw)
    const userId = parsed?.state?.user?.id
    return typeof userId === 'string' && userId ? userId : 'anon'
  } catch {
    return 'anon'
  }
}

function scopedSnapshotKey(key: string): string {
  // Insert the owner segment after the "neopos:snap:" prefix
  const prefix = 'neopos:snap:'
  if (!key.startsWith(prefix)) return key
  return `${prefix}u:${snapshotOwner()}:${key.slice(prefix.length)}`
}

function readSnapshot<T>(key: string): Snapshot<T> | null {
  if (typeof window === 'undefined') return null
  const scopedKey = scopedSnapshotKey(key)
  try {
    const raw = window.localStorage.getItem(scopedKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Snapshot<T>
    if (!parsed || typeof parsed.at !== 'number' || !parsed.data) return null
    if (Date.now() - parsed.at > SNAPSHOT_TTL_MS) {
      window.localStorage.removeItem(scopedKey)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writeSnapshot<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return
  // PERF: throttle per-key — the terminal payload is hundreds of KB and
  // stringifying it on EVERY data change (each punch, each realtime push,
  // each 45s poll) stalled the main thread during service. One trailing
  // write per key per 20s is plenty for a crash-recovery snapshot.
  const scoped = scopedSnapshotKey(key)
  const last = snapshotWriteAt.get(scoped) ?? 0
  const now = Date.now()
  if (now - last < 20_000) {
    if (!snapshotWriteTimers.has(scoped)) {
      const delay = 20_000 - (now - last)
      const t = window.setTimeout(() => {
        snapshotWriteTimers.delete(scoped)
        // re-run with the LATEST data captured at call time
        const pending = snapshotPending.get(scoped)
        if (pending) {
          snapshotWriteAt.set(scoped, Date.now())
          snapshotPending.delete(scoped)
          try {
            window.localStorage.setItem(scoped, JSON.stringify({ at: Date.now(), data: pending }))
          } catch {
            // quota exceeded / private mode — snapshot is best-effort only
          }
        }
      }, delay)
      snapshotWriteTimers.set(scoped, t)
    }
    snapshotPending.set(scoped, data)
    return
  }
  snapshotWriteAt.set(scoped, now)
  try {
    window.localStorage.setItem(scoped, JSON.stringify({ at: now, data } satisfies Snapshot<T>))
  } catch {
    // quota exceeded / private mode — snapshot is best-effort only
  }
}

const snapshotWriteAt = new Map<string, number>()
const snapshotWriteTimers = new Map<string, number>()
const snapshotPending = new Map<string, unknown>()

export function useTerminalData(pid: string | undefined, active = true) {
  const snapshot = React.useMemo(
    () => (pid ? readSnapshot<TerminalData>(`neopos:snap:${pid}:terminal`) : null),
    [pid],
  )

  const query = useQuery({
    queryKey: ['pos', pid, 'terminal'],
    queryFn: () => apiFetch<TerminalData>('/api/pos?view=terminal'),
    enabled: !!pid && active,
    // PERF: with the realtime service up, `pos:changed` pushes keep the
    // terminal fresh — the fixed 15s poll fought those pushes and stacked
    // refetches. Falls back to a fast 8s poll when realtime is down.
    refetchInterval: () => (useRealtimeStore.getState().available ? 45000 : 8000),
    // Instant render from the persisted snapshot (if any) while a fresh
    // response arrives in the background — no "Loading terminal…" state.
    ...(snapshot
      ? { initialData: snapshot.data, initialDataUpdatedAt: snapshot.at }
      : {}),
  })

  React.useEffect(() => {
    // PERF: refetch when this (secondary) observer's view becomes active —
    // hidden views stop polling; the first look after a tab hop is fresh
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  React.useEffect(() => {
    if (query.data && pid) writeSnapshot(`neopos:snap:${pid}:terminal`, query.data)
  }, [query.data, pid])

  return query
}

export function useKitchenData(pid: string | undefined, active = true) {
  const query = useQuery({
    queryKey: ['pos', pid, 'kitchen'],
    queryFn: () => apiFetch<{ orders: PosOrder[] }>('/api/pos?view=kitchen'),
    enabled: !!pid && active,
    // PERF: adaptive like the terminal hook — with realtime up the
    // `pos:changed` pushes keep the kitchen fresh (45s safety net);
    // the old fixed 8s poll ran forever even with the socket connected.
    // `active` gates the whole poll while the Kitchen tab is hidden.
    refetchInterval: () => (useRealtimeStore.getState().available ? 45000 : 8000),
  })
  React.useEffect(() => {
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  return query
}

export function useOrdersData(
  pid: string | undefined,
  filters: { range: string; outletId: string; status: string; payment: string },
  active = true,
) {
  const params = new URLSearchParams({ view: 'orders', ...filters })
  const query = useQuery({
    queryKey: ['pos', pid, 'orders', filters],
    queryFn: () => apiFetch<{ orders: PosOrder[] }>(`/api/pos?${params.toString()}`),
    enabled: !!pid && active,
    // PERF: the poll runs only while the Orders tab is visible
    refetchInterval: 30000,
  })
  React.useEffect(() => {
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  return query
}

export interface PaymentFilters {
  range: 'today' | '7d' | '30d' | 'all'
  method: string
  outletId: string
  status: string
  q: string
}

export function usePaymentsData(pid: string | undefined, filters: PaymentFilters, active = true) {
  const params = new URLSearchParams({
    view: 'payments',
    range: filters.range,
    method: filters.method,
    outletId: filters.outletId,
    status: filters.status,
    q: filters.q,
  })
  const query = useQuery({
    queryKey: ['pos', pid, 'payments', filters],
    queryFn: () => apiFetch<PaymentsLedgerData>(`/api/pos?${params.toString()}`),
    enabled: !!pid && active,
    // PERF: the poll runs only while a Payments/Settlement tab is visible
    refetchInterval: 30000,
  })
  React.useEffect(() => {
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  return query
}

/** Settled bills for the Settlement tab (reprint / unsettle / resettle). */
export function useBillsData(pid: string | undefined, range: 'today' | '7d' | '30d' | 'all', q: string, active = true) {
  const params = new URLSearchParams({ view: 'bills', range, q })
  const query = useQuery({
    queryKey: ['pos', pid, 'bills', range, q],
    queryFn: () => apiFetch<{ bills: PosOrder[] }>(`/api/pos?${params.toString()}`),
    enabled: !!pid && active,
    // PERF: the poll runs only while the Settlement tab is visible
    refetchInterval: 30000,
  })
  React.useEffect(() => {
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  return query
}

/** Ticket Analyzer — timing and server performance for live + recent tickets. */
export function useAnalyzerData(pid: string | undefined, range: 'today' | '7d' = 'today', active = true) {
  const query = useQuery({
    queryKey: ['pos', pid, 'analyzer', range],
    queryFn: () => apiFetch<AnalyzerData>(`/api/pos?view=analyzer&range=${range}`),
    enabled: !!pid && active,
    refetchInterval: 30000,
  })
  React.useEffect(() => {
    if (active) query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  return query
}

export function useDailySales(pid: string | undefined, date: string, active = true) {
  return useQuery({
    queryKey: ['pos', pid, 'daily-sales', date],
    queryFn: () => apiFetch<DailySalesData>(`/api/pos/daily-sales?date=${date}`),
    enabled: !!pid && active,
  })
}

export function useTaxConfigs(pid: string | undefined) {
  return useQuery({
    queryKey: ['pos', pid, 'tax-config'],
    queryFn: () => apiFetch<{ configs: TaxConfig[] }>('/api/pos/tax-config'),
    enabled: !!pid,
  })
}

export interface SettingsData {
  settings: PosSettings
  tables: PosTable[]
  outlets: PosOutlet[]
}

export function usePosSettings(pid: string | undefined) {
  const snapshot = React.useMemo(
    () => (pid ? readSnapshot<SettingsData>(`neopos:snap:${pid}:settings`) : null),
    [pid],
  )
  const query = useQuery({
    queryKey: ['pos', pid, 'settings'],
    queryFn: () => apiFetch<SettingsData>('/api/pos/settings'),
    enabled: !!pid,
    ...(snapshot
      ? { initialData: snapshot.data, initialDataUpdatedAt: snapshot.at }
      : {}),
  })
  React.useEffect(() => {
    if (query.data && pid) writeSnapshot(`neopos:snap:${pid}:settings`, query.data)
  }, [query.data, pid])
  return query
}

export interface ReportFilters {
  type: ReportType
  from: string
  to: string
  outletId: string
  /** detail filters (user request — richer reports) */
  server: string
  orderType: string
  paymentMethod: string
  /** activity-log audit filters — consumed only by type 'activity-log' */
  user: string
  action: string
}

export function useReportData(pid: string | undefined, filters: ReportFilters) {
  const params = new URLSearchParams({
    type: filters.type,
    from: filters.from,
    to: filters.to,
    outletId: filters.outletId,
    server: filters.server,
    orderType: filters.orderType,
    paymentMethod: filters.paymentMethod,
    user: filters.user,
    action: filters.action,
  })
  return useQuery({
    queryKey: ['pos', pid, 'reports', filters],
    queryFn: () => apiFetch<ReportResponse>(`/api/pos/reports?${params.toString()}`),
    enabled: !!pid && filters.type !== 'daily',
    staleTime: 30000,
  })
}

/**
 * Guest CRM profile search — powers the "link a CRM profile" suggest in the
 * terminal's Customer Info tab. Debounced by React Query's staleTime + the
 * 3-char guard on the `enabled` flag to avoid flooding on every keystroke.
 */
export function useCrmGuestSearch(search: string) {
  const q = search.trim()
  return useQuery<{ guests: CrmGuest[]; total: number }>({
    queryKey: ['crm-guests', q.toLowerCase()],
    queryFn: () => apiFetch(`/api/guests?search=${encodeURIComponent(q)}`),
    enabled: q.length >= 2,
    staleTime: 60000,
  })
}

/**
 * Bill-to companies (Customer Info tab's company picker) — cached
 * directory. NOTE: this hook (and useCompanyCreate below) is imported by
 * TerminalLeftPanel's CompanySearchField; it was accidentally dropped
 * from this file at some point, which left a missing-export crash
 * waiting on the next cold compile (user-reported instability).
 */
export function useCompanies(pid: string | undefined) {
  return useQuery({
    queryKey: ['pos', pid, 'companies'],
    queryFn: () => apiFetch<{ companies: PosCompany[] }>('/api/companies'),
    enabled: !!pid,
    staleTime: 60000,
  })
}

/** Create a bill-to company on the fly (company picker "+" / create row). */
export function useCompanyCreate(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: { name: string; address?: string; panVatNo?: string; phone?: string }) =>
      apiFetch<{ company: PosCompany; existed?: boolean }>('/api/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'companies'] })
    },
  })
}

/**
 * POS mutation — every action goes through POST /api/pos with an `action`
 * field. On success we invalidate the caches the action can affect:
 * LIGHT actions (item edits, punches, guest edits…) only refresh the
 * terminal / kitchen / open-orders views; money actions fan out to the
 * connected modules too (dashboard revenue tiles, guest folios,
 * front-desk dashboard) — the scoped invalidation is the "slow order
 * punch" fix (see src/lib/pos-light-actions.ts).
 *
 * INSTANT ORDER DETAILS (user request: realtime changes must land in the
 * Order Details column immediately): actions that return the updated
 * order patch it straight into the terminal cache BEFORE the refetch —
 * the ticket, its items and totals render on the very next frame while
 * the heavy terminal GET reconciles in the background.
 */
export function usePosAction(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{
        order?: PosOrder
        /** extra orders touched by the action (move_items / split_multi) —
         *  multi-way transfer/split/merge ops return EVERY touched ticket so
         *  the terminal updates them all at once */
        orders?: PosOrder[]
        target?: PosOrder
        source?: PosOrder
        sourceRetired?: boolean
        retired?: string[]
        ok?: boolean
        billNo?: string | null
        waiter?: string
        /** CRM Staff profile raised/linked for a new waiter (add_waiter) —
         *  the Add-waiter dialog flips to this profile view (user request) */
        profile?: {
          id: string
          name: string
          phone?: string | null
          email?: string | null
          category?: string | null
          createdAt?: string
        }
        /** rider created by add_delivery_person — auto-selects in the box */
        deliveryPerson?: { id: string; name: string; phone: string | null }
        /** cancellation ticket issued by cancel_item / cancel_items /
         *  cancel_order / cancel_table — drives the Cancellation KOT/BOT
         *  print (user request) */
        cancelKot?: {
          kotSeq: number
          reason: string
          scope: 'item' | 'items' | 'order' | 'table'
          items: { name: string; quantity: number }[]
          /** table scope — how many running tickets died at once */
          billsCount?: number
        }
        /** cancel_table — every ticket that was cancelled, serialized
         *  fresh (the print preview renders from the first one) */
        cancelled?: PosOrder[]
        cancelledCount?: number
      }>('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: (data, variables) => {
      // optimistic patch — every returned order lands in the terminal cache
      // instantly so the Order Details column never waits for the refetch
      // (multi-way ops patch ALL touched tickets: source, target, children)
      const patches = [
        data?.order,
        data?.target,
        data?.source,
        ...(Array.isArray(data?.orders) ? data.orders : []),
        // cancel_table — every cancelled ticket leaves the open list too
        ...(Array.isArray(data?.cancelled) ? data.cancelled : []),
      ].filter((o): o is PosOrder => !!o)
      if (patches.length > 0 && pid) {
        queryClient.setQueryData<TerminalData>(['pos', pid, 'terminal'], (old) => {
          if (!old) return old
          let openOrders = old.openOrders
          for (const patch of patches) {
            const idx = openOrders.findIndex((o) => o.id === patch.id)
            const stillOpen = patch.status !== 'closed' && patch.status !== 'cancelled' && patch.status !== 'voided' && patch.status !== 'refunded'
            if (idx >= 0) {
              openOrders = stillOpen
                ? openOrders.map((o) => (o.id === patch.id ? patch : o))
                : openOrders.filter((o) => o.id !== patch.id)
            } else if (stillOpen) {
              openOrders = [...openOrders, patch]
            }
          }
          return { ...old, openOrders }
        })
      }
      if (isLightPosAction(variables?.action)) {
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'terminal'] })
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'kitchen'] })
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'orders'] })
        // room-service feed — transfer_table → Room Service, create_order
        // (room_service) and update_order_status all change what the Room
        // Service page shows
        void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'room-service'] })
        // ticket state (open tables) feeds the Operations audit checklists
        void queryClient.invalidateQueries({ queryKey: ['operations', pid] })
        // banquet destinations — transfer_table → Banquet and
        // expand_to_banquet change what Events & Banquet serves (BEO
        // posTickets + the unlinked Transferred Tickets list). That module
        // stays mounted (hidden) while the cashier works the terminal, so
        // without this its feed is stale until its own refetch window.
        if (
          variables?.action === 'transfer_table' ||
          variables?.action === 'expand_to_banquet'
        ) {
          void queryClient.invalidateQueries({ queryKey: ['banquet-orders', pid] })
          void queryClient.invalidateQueries({ queryKey: ['events', pid] })
        }
        return
      }
      void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['folios'] })
      void queryClient.invalidateQueries({ queryKey: ['front-desk-dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['guest-ledger'] })
      // settled revenue / outlet payments feed the Operations dashboard
      // (night audit, day close, cashier summary, shift handover)
      void queryClient.invalidateQueries({ queryKey: ['operations', pid] })
      // banquet-touching actions — transfer_table → Banquet (unlinked or
      // event-linked) and link_banquet_ticket change what Events & Banquet
      // serves (BEO posTickets + the unlinked Transferred Tickets list).
      // That module stays mounted (hidden) while the cashier works the
      // terminal, so without this invalidation its feed stays stale until
      // its own refetch window. Server-side afterMutation('events') has
      // already busted the /api/banquet-orders 'medium' cache.
      if (
        variables?.action === 'transfer_table' ||
        variables?.action === 'link_banquet_ticket' ||
        variables?.action === 'banquet_to_pos' ||
        variables?.action === 'expand_to_banquet'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['banquet-orders', pid] })
        void queryClient.invalidateQueries({ queryKey: ['events', pid] })
      }
    },
  })
}

/**
 * Settings mutation — POST /api/pos/settings with an action field
 * (save_settings | add_table | update_table | delete_table).
 */
export function useSettingsAction(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ ok?: boolean }>('/api/pos/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
    },
  })
}

/** A wastage entry as returned by POST /api/pos/wastage (raw WastageLog row). */
export interface WastageEntry {
  id: string
  outletId: string | null
  itemName: string
  category: string
  quantity: number
  unit: string
  unitCost: number
  value: number
  reason: string
  recordedBy: string | null
  approvedBy: string | null
  notes: string | null
  createdAt: string
}

/** POST /api/pos/wastage body — value is computed server-side. */
export interface WastageLogPayload {
  outletId?: string
  itemName: string
  category: string
  quantity: number
  unit: string
  unitCost: number
  reason: string
  approvedBy?: string
  notes?: string
}

/**
 * Log a kitchen/bar wastage entry — POST /api/pos/wastage. The authenticated
 * user becomes recordedBy (server-side). On success the reports cache is
 * invalidated so the Wastage Sheet shows the new row immediately.
 */
export function useWastageCreate(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: WastageLogPayload) =>
      apiFetch<{ wastage: WastageEntry }>('/api/pos/wastage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid, 'reports'] })
    },
  })
}

/** CSV export helper shared by Settlement + Reports views. */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
  const escapeCell = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = rows.map((r) => r.map(escapeCell).join(',')).join('\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
