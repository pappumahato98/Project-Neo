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
 *  Every settlement method writes a PosPayment record — the Payments tab
 *  tracks them all. Menu items linked to recipes also decrement/restore
 *  Inventory stock on close/refund.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

// ─── Types ────────────────────────────────────────────────────────

export interface PosOutlet {
  id: string
  name: string
  code: string
  type: string // restaurant | bar | spa | business_center | …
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
}

export interface PosOrderItem {
  id: string
  menuItemId: string
  name?: string
  quantity: number
  unitPrice: number
  totalPrice: number
  status: string // pending | preparing | ready | served | voided
  notes?: string | null
}

export type PosOrderType = 'dine_in' | 'room_service' | 'take_away' | 'appointment'

export interface PosOrder {
  id: string
  outletId: string | null
  outletName?: string | null
  orderType: PosOrderType
  tableNumber: number | null
  guestName: string | null
  reservationId: string | null
  folioId: string | null
  status: string // open | in_progress | ready | served | closed | voided | refunded
  serverName: string | null
  guestCount: number
  totalAmount: number
  taxAmount: number
  discountAmount: number
  paymentStatus: string // unpaid | paid_cash | paid_card | room_charge | refunded
  createdAt: string
  updatedAt: string
  items: PosOrderItem[]
}

export interface InHouseGuest {
  reservationId: string
  folioId: string
  roomNumber: string
  guestName: string
  folioBalance: number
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
  status: string // completed | refunded
  receivedBy: string | null
  notes: string | null
  createdAt: string
  order: {
    id: string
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

// ─── Formatting ───────────────────────────────────────────────────

export function fmt(n: number): string {
  return `Rs ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

export function elapsedMinutes(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
}

export const ORDER_TYPE_LABEL: Record<string, string> = {
  dine_in: 'Dine-In',
  room_service: 'Room Service',
  take_away: 'Take-Away',
  appointment: 'Appointment',
}

// ─── Ticket math (client-side preview; server recomputes authoritatively) ──

export interface CartLine {
  menuItemId: string
  name: string
  price: number
  taxRate: number
  quantity: number
  notes?: string
}

export function cartTotals(cart: CartLine[], discount = 0) {
  const subtotal = cart.reduce((s, l) => s + l.price * l.quantity, 0)
  const rawTax = cart.reduce((s, l) => s + l.price * l.quantity * l.taxRate, 0)
  const cappedDiscount = Math.min(Math.max(0, discount), subtotal)
  const factor = subtotal > 0 ? (subtotal - cappedDiscount) / subtotal : 0
  const tax = rawTax * factor
  return {
    subtotal,
    discount: cappedDiscount,
    tax,
    net: subtotal - cappedDiscount,
    total: subtotal - cappedDiscount + tax,
  }
}

// ─── Query hooks ──────────────────────────────────────────────────

export function useTerminalData(pid: string | undefined) {
  return useQuery({
    queryKey: ['pos', pid, 'terminal'],
    queryFn: () => apiFetch<TerminalData>('/api/pos?view=terminal'),
    enabled: !!pid,
    refetchInterval: 15000,
  })
}

export function useKitchenData(pid: string | undefined) {
  return useQuery({
    queryKey: ['pos', pid, 'kitchen'],
    queryFn: () => apiFetch<{ orders: PosOrder[] }>('/api/pos?view=kitchen'),
    enabled: !!pid,
    refetchInterval: 8000,
  })
}

export function useOrdersData(
  pid: string | undefined,
  filters: { range: string; outletId: string; status: string; payment: string },
) {
  const params = new URLSearchParams({ view: 'orders', ...filters })
  return useQuery({
    queryKey: ['pos', pid, 'orders', filters],
    queryFn: () => apiFetch<{ orders: PosOrder[] }>(`/api/pos?${params.toString()}`),
    enabled: !!pid,
    refetchInterval: 30000,
  })
}

export interface PaymentFilters {
  range: 'today' | '7d' | '30d' | 'all'
  method: string
  outletId: string
  status: string
  q: string
}

export function usePaymentsData(pid: string | undefined, filters: PaymentFilters) {
  const params = new URLSearchParams({
    view: 'payments',
    range: filters.range,
    method: filters.method,
    outletId: filters.outletId,
    status: filters.status,
    q: filters.q,
  })
  return useQuery({
    queryKey: ['pos', pid, 'payments', filters],
    queryFn: () => apiFetch<PaymentsLedgerData>(`/api/pos?${params.toString()}`),
    enabled: !!pid,
    refetchInterval: 30000,
  })
}

export function useDailySales(pid: string | undefined, date: string) {
  return useQuery({
    queryKey: ['pos', pid, 'daily-sales', date],
    queryFn: () => apiFetch<DailySalesData>(`/api/pos/daily-sales?date=${date}`),
    enabled: !!pid,
  })
}

export function useTaxConfigs(pid: string | undefined) {
  return useQuery({
    queryKey: ['pos', pid, 'tax-config'],
    queryFn: () => apiFetch<{ configs: TaxConfig[] }>('/api/pos/tax-config'),
    enabled: !!pid,
  })
}

/**
 * POS mutation — every action goes through POST /api/pos with an `action`
 * field. On success we invalidate POS views plus the connected modules
 * (dashboard revenue tiles, guest folios, front-desk dashboard).
 */
export function usePosAction(pid: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<{ order?: PosOrder }>('/api/pos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pos', pid] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['folios'] })
      void queryClient.invalidateQueries({ queryKey: ['front-desk-dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['guest-ledger'] })
      void queryClient.invalidateQueries({ queryKey: ['pos-payments'] })
    },
  })
}

/** CSV export helper shared by Payments + Reports views. */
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
