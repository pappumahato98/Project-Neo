'use client'

/**
 * NeoPOS — shared types, formatting helpers and React Query hooks.
 *
 * Data flows:
 *  ┌──────────┐   order    ┌───────────┐  charge-to-room  ┌────────────┐
 *  │ Terminal │ ─────────► │  PosOrder │ ───────────────► │ Guest Folio│
 *  └──────────┘            └─────┬─────┘                  └─────┬──────┘
 *                                │ cash / card close            │
 *                                ▼                              ▼
 *                        ┌──────────────┐   auto-post   ┌────────────┐
 *                        │ Journal (GL) │ ◄──────────── │  Accounting│
 *                        └──────────────┘               └────────────┘
 *  Menu items linked to recipes also decrement Inventory stock on close.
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
    },
  })
}
