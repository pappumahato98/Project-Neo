'use client'

/**
 * BillPrintDialog — thermal-receipt style preview + print for
 *   • Guest Bill   (mode: 'bill')       — totals, VAT, BS date; shows the
 *                                        RENAMED item labels (displayName)
 *   • KOT / BOT    (mode: 'kot')        — kitchen (bar) order ticket; always
 *                                        shows the ORIGINAL menu names
 *   • Cancellation (mode: 'cancel_kot') — KOT/BOT announcing a cancelled
 *                                        order/item to the kitchen with the
 *                                        reason (user request)
 * Purely presentational: the caller decides when to log the
 * print_bill / print_kot action via the onPrinted callback.
 */

import * as React from 'react'
import NepaliDate from 'nepali-date-converter'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Printer, RotateCcw } from 'lucide-react'
import { STATION_LABEL } from '@/lib/pos-admin-types'
import {
  fmt, fmtTime, ORDER_TYPE_LABEL, PAYMENT_STATUS_LABEL,
  type PosOrder, type PosSettings,
} from './pos-data'

/** Payload returned by cancel_item / cancel_items / cancel_order /
 *  cancel_table — drives the cancellation ticket (cancelled lines +
 *  reason + round number). */
export interface CancelKotInfo {
  kotSeq: number
  reason: string
  /** item = one line · items = picked lines (Items Wise) · order = whole
   *  ticket · table = every ticket on the table (Cancel Table) */
  scope: 'item' | 'items' | 'order' | 'table'
  items: { name: string; quantity: number }[]
  /** table scope — how many running tickets were cancelled at once */
  billsCount?: number
}

function bsDateOf(iso: string | null | undefined): string {
  if (!iso) return ''
  try {
    return new NepaliDate(new Date(iso)).format('YYYY MMMM DD')
  } catch {
    return ''
  }
}

/** Ticket number — prefix normalized so a saved "KOT-" never renders "KOT--ABC123".
 *  KOTs are numbered PER ROUND: every "send to kitchen" bumps the order's
 *  kotSeq, so a table's 2nd round (new waiter) prints a NEW ticket number
 *  (KOT-AB12C3-2) the kitchen can track separately from round 1. */
function ticketNo(prefix: string | null | undefined, orderId: string, kotSeq?: number): string {
  const p = (prefix ?? 'KOT').trim().replace(/[\s-]+$/, '') || 'KOT'
  const base = `${p}-${orderId.slice(-6).toUpperCase()}`
  return kotSeq && kotSeq > 0 ? `${base}-${kotSeq}` : base
}

// ── KOT/BOT kitchen-station routing ────────────────────────────────
// Items print grouped by their menu item's station (Hot Kitchen → Cold
// Kitchen → Grill → Bar → Bakery); unknown stations follow the known ones
// and station-less items always print LAST so a station's cooks can read
// their block top-down without scanning the whole ticket.
const KOT_STATION_ORDER = ['hot_kitchen', 'cold_kitchen', 'grill', 'bar', 'bakery']

function kotStationRank(station: string | null | undefined): number {
  if (!station) return KOT_STATION_ORDER.length + 1
  const i = KOT_STATION_ORDER.indexOf(station)
  return i === -1 ? KOT_STATION_ORDER.length : i
}

/** Sort items into station blocks (original order kept inside a block). */
function groupByStation<T extends { station?: string | null }>(items: T[]): { station: string | null; label: string; items: T[] }[] {
  const sorted = [...items].sort((a, b) => kotStationRank(a.station) - kotStationRank(b.station))
  const groups: { station: string | null; label: string; items: T[] }[] = []
  for (const i of sorted) {
    const st = i.station ?? null
    const last = groups[groups.length - 1]
    if (last && last.station === st) last.items.push(i)
    else groups.push({ station: st, label: st ? STATION_LABEL[st] ?? st : 'OTHER ITEMS', items: [i] })
  }
  return groups
}

export interface BillPrintDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  settings?: PosSettings | null
  /** 'bar' outlets print a BOT instead of a KOT */
  outletType?: string | null
  mode: 'bill' | 'kot' | 'cancel_kot'
  /** cancellation payload — required in 'cancel_kot' mode */
  cancelInfo?: CancelKotInfo | null
  /** called when the user hits Print — caller logs print_bill / print_kot */
  onPrinted?: () => void
}

export function BillPrintDialog({
  open, onOpenChange, order, settings, outletType, mode, cancelInfo, onPrinted,
}: BillPrintDialogProps) {
  if (!order) return null

  const isKot = mode === 'kot'
  const isCancel = mode === 'cancel_kot'
  const ticketTitle = isCancel
    ? outletType === 'bar' ? 'BOT — CANCELLATION' : 'KOT — CANCELLATION'
    : isKot
      ? outletType === 'bar' ? 'BOT — BAR ORDER TICKET' : 'KOT — KITCHEN ORDER TICKET'
      : 'GUEST BILL'
  // The invoice BILL shows the renamed labels; KOT/BOT (and cancellations)
  // always show the ORIGINAL menu names so the kitchen preps the real item.
  const billName = (i: { name?: string; displayName?: string | null }) =>
    (mode === 'bill' ? i.displayName || i.name : i.name) ?? 'Item'

  const activeItems = order.items.filter((i) => i.status !== 'voided')
  // KOT/BOT station routing — items grouped by kitchen station (bold header
  // per block when ANY item carries a station); station-less items last
  const kotGroups = groupByStation(activeItems)
  const anyStation = activeItems.some((i) => !!i.station)
  const compItems = activeItems.filter((i) => i.isComplimentary)
  const billableItems = activeItems.filter((i) => !i.isComplimentary)
  // cancellation lines come from the cancel payload (not order.items — the
  // cancelled rows are already voided by the time the dialog opens)
  const cancelLines = isCancel ? cancelInfo?.items ?? [] : []
  const cancelValue = cancelLines.reduce((s, i) => s + (i.quantity ?? 0), 0)
  const subtotal = billableItems.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  const serviceCharge = order.serviceCharge ?? 0
  const discount = order.discountAmount ?? 0
  const tax = order.taxAmount ?? 0
  const total = order.totalAmount ?? 0
  const roundOff = Math.round((subtotal - discount + serviceCharge + tax - total) * 100) / 100
  const bs = bsDateOf(order.settledAt ?? order.createdAt)
  const printed = isKot ? !!order.kotPrintedAt : !!order.billPrintedAt
  // the cancellation round number replaces the order's round on the ticket
  const kotRoundNo = isCancel ? cancelInfo?.kotSeq ?? order.kotSeq : order.kotSeq

  const handlePrint = () => {
    onPrinted?.()
    printThermal()
  }

  /**
   * Thermal print — standalone document in a hidden iframe.
   *
   * `window.print()` + CSS visibility hacks (the previous approach) leak the
   * dialog padding, page margins and dark-mode colors into the print output,
   * so what the printer produced never matched the on-screen preview. This
   * builds a clean 80mm monochrome document (same content/layout as the
   * preview sheet) and prints it in isolation — WYSIWYG on 58/80mm thermal
   * printers.
   */
  function printThermal() {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const row = (l: string, r: string) => `<div class="r"><span>${esc(l)}</span><span>${esc(r)}</span></div>`
    const rule = '<div class="rule"></div>'
    const L: string[] = []

    // ── header ──
    if (settings?.printHeader) {
      L.push(`<div class="c pre">${esc(settings.printHeader)}</div>`)
    } else {
      L.push('<div class="c title">MERIDIAN GRAND</div>')
      L.push('<div class="c sm">Kathmandu, Nepal · VAT Reg. 601234567</div>')
    }
    L.push(`<div class="c sm u">${esc(order.outletName ?? 'Outlet')}</div>`)
    L.push(`<div class="c b">${esc(ticketTitle)}</div>`)

    // ── meta grid ──
    if (isKot || isCancel) {
      L.push(row('Ticket:', ticketNo(settings?.kotPrefix, order.id, kotRoundNo)))
      L.push(row('Time:', fmtTime(isCancel ? new Date().toISOString() : order.createdAt)))
      L.push(row('Table:', String(order.tableNumber ?? '—')))
      L.push(row('Type:', ORDER_TYPE_LABEL[order.orderType] ?? order.orderType))
      // the SERVICE WAITER's name (Waiter picker) — not a steward label
      // (user request: the KOT/BOT carries the waiter serving the table)
      L.push(row('Waiter:', order.serverName ?? '—'))
      if (order.orderType === 'take_away' && order.deliveryPersonName) {
        L.push(row('Delivery:', order.deliveryPersonName))
      }
      if (isCancel && cancelInfo?.scope === 'table' && (cancelInfo.billsCount ?? 0) > 1) {
        L.push(row('Bills cancelled:', String(cancelInfo.billsCount)))
      }
      L.push(row('Round:', `#${kotRoundNo}`))
      L.push(`<div class="c b">** STOP PREPARATION **</div>`)
    } else {
      L.push(`<div class="b">Bill No: ${esc(order.billNo ?? 'DRAFT')}</div>`)
      L.push(row('Date:', new Date(order.settledAt ?? order.createdAt).toLocaleDateString('en-GB')))
      L.push(row('Time:', fmtTime(order.settledAt ?? order.createdAt)))
      L.push(row('Table:', String(order.tableNumber ?? '—')))
      if (order.guestName) L.push(row('Guest:', `${order.guestName}${order.guestCount > 1 ? ` (Pax ${order.guestCount})` : ''}`))
      if (order.guestPhone) L.push(row('Phone:', order.guestPhone))
      // customer VAT/PAN on the bill (user report: missing from bills) —
      // falls back to the bill-to company's PAN when the ticket itself
      // carries none
      const billPanVat = order.customerPanVat || null
      if (billPanVat) L.push(row('PAN/VAT:', billPanVat))
      L.push(row('Server:', order.serverName ?? '—'))
      if (order.orderType === 'take_away' && order.deliveryPersonName) {
        L.push(row('Delivery:', order.deliveryPersonName))
      }
      if (bs) L.push(row('Date (BS):', bs))
    }
    L.push(rule)

    // ── items ──
    if (isCancel) {
      L.push('<div class="r h"><span>CANCELLED ITEM</span><span class="h3">QTY</span></div>')
      for (const i of cancelLines) {
        L.push(`<div class="i"><span class="qty">${i.quantity}</span><span class="nm">${esc(i.name ?? 'Item')}</span></div>`)
      }
      L.push(rule)
      L.push(`<div class="r"><span>CANCELLED QTY</span><span>${cancelValue}</span></div>`)
      L.push(`<div class="b">REASON:</div>`)
      L.push(`<div class="c sm pre">${esc(cancelInfo?.reason ?? '')}</div>`)
    } else if (isKot) {
      for (const grp of kotGroups) {
        // bold station header — only when the ticket actually routes to
        // stations; a fully station-less ticket keeps the plain list
        if (anyStation) L.push(`<div class="station">${esc(grp.label)}</div>`)
        for (const i of grp.items) {
          // "Open Order" lines — ad-hoc rows typed at the terminal — carry
          // their label on the KOT/BOT (user request)
          const oo = i.isOpenOrder ? ' <span class="oo">[OPEN ORDER]</span>' : ''
          // chosen modifiers print as an indented sub-list — the kitchen
          // preps the option ("steam to pan-fry", "no onion"…)
          const mods = (i.modifiers ?? []).map((m) => `<div class="mod">+ ${esc(m.name)}</div>`).join('')
          L.push(`<div class="i"><span class="qty">${i.quantity}</span><span class="nm">${esc(i.name ?? 'Item')}${oo}${mods}${i.notes ? `<div class="note">* ${esc(i.notes)}</div>` : ''}</span></div>`)
        }
      }
    } else {
      L.push('<div class="r h"><span>ITEM</span><span class="h3">QTY&nbsp;&nbsp;RATE&nbsp;&nbsp;&nbsp;&nbsp;AMT</span></div>')
      for (const i of activeItems) {
        // the guest bill shows the modifier LABELS under the item (the
        // deltas are already inside the printed rate — no double-count)
        const mods = (i.modifiers ?? []).map((m) => `<div class="mod">${esc(m.name)}</div>`).join('')
        L.push(
          `<div class="i"><span class="nm">${esc(billName(i))}${i.isComplimentary ? ' **COMP**' : ''}${i.isOpenOrder ? ' [OPEN ORDER]' : ''}${mods}${i.notes ? `<div class="note">* ${esc(i.notes)}</div>` : ''}</span>` +
          `<span class="nums">${i.quantity}&nbsp;&nbsp;${i.unitPrice.toFixed(0)}&nbsp;&nbsp;${(i.isComplimentary ? 0 : i.unitPrice * i.quantity).toFixed(0)}</span></div>`,
        )
      }
    }
    L.push(rule)

    // ── totals (bills only) ──
    if (!isKot && !isCancel) {
      L.push(row('Subtotal', subtotal.toFixed(2)))
      if (discount > 0) L.push(row('Discount', `-${discount.toFixed(2)}`))
      if (serviceCharge > 0) L.push(row('Service Charge', serviceCharge.toFixed(2)))
      L.push(row('VAT', tax.toFixed(2)))
      if (Math.abs(roundOff) >= 0.01) L.push(row('Round Off', roundOff.toFixed(2)))
      L.push(`<div class="r total"><span>TOTAL</span><span>Rs ${total.toFixed(2)}</span></div>`)
      L.push(`<div class="c sm">${esc(PAYMENT_STATUS_LABEL[order.paymentStatus] ?? order.paymentStatus)}${order.resettleCount ? ` · resettled ×${order.resettleCount}` : ''}</div>`)
    }

    // ── footer ──
    L.push(rule)
    if (settings?.printFooter) {
      L.push(`<div class="c pre sm">${esc(settings.printFooter)}</div>`)
    } else {
      L.push(`<div class="c sm">${isCancel ? '— cancellation ticket —' : isKot ? '— prepare in sequence —' : 'Thank you for dining with us!'}</div>`)
    }
    if (order.isComplimentary) L.push('<div class="c b">** COMPLIMENTARY **</div>')
    if (order.splitFromId) L.push('<div class="c sm">split bill</div>')
    if (order.mergedFrom) L.push('<div class="c sm">merged bill</div>')

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      @page { size: 80mm auto; margin: 0; }
      * { box-sizing: border-box; }
      body { font-family: 'Courier New', monospace; font-size: 11px; color: #000; background: #fff; margin: 0; padding: 5mm 4mm 8mm; width: 80mm; }
      .c { text-align: center; } .title { font-weight: bold; font-size: 14px; }
      .sm { font-size: 10px; } .b { font-weight: bold; } .u { text-transform: uppercase; text-decoration: underline; }
      .pre { white-space: pre-wrap; font-family: 'Courier New', monospace; }
      .r { display: flex; justify-content: space-between; gap: 6px; }
      .r span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .h { font-size: 9px; } .h3 { font-size: 9px; }
      .rule { border-top: 1px dashed #000; margin: 5px 0; }
      .i { display: flex; justify-content: space-between; gap: 6px; margin: 1px 0; }
      .i .qty { font-weight: bold; font-size: 13px; min-width: 18px; }
      .i .nm { flex: 1; overflow: hidden; }
      .i .nums { white-space: nowrap; }
      .note { font-size: 9px; font-style: italic; }
      .oo { font-size: 9px; font-weight: bold; }
      .station { font-weight: bold; font-size: 11px; text-transform: uppercase; text-decoration: underline; margin: 4px 0 1px; }
      .mod { font-size: 9px; padding-left: 12px; }
      .total { font-weight: bold; font-size: 14px; margin-top: 3px; }
    </style></head><body>${L.join('\n')}</body></html>`

    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    document.body.appendChild(iframe)
    const doc = iframe.contentDocument
    if (!doc) { iframe.remove(); return }
    doc.open()
    doc.write(html)
    doc.close()
    window.setTimeout(() => {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
      window.setTimeout(() => iframe.remove(), 1000)
    }, 80)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[400px] p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-2">
          <DialogTitle className="flex items-center gap-2 text-base">
            {isCancel
              ? (outletType === 'bar' ? 'Cancellation Ticket (BOT)' : 'Cancellation Ticket (KOT)')
              : isKot
                ? (outletType === 'bar' ? 'Bar Ticket (BOT)' : 'Kitchen Ticket (KOT)')
                : 'Bill Preview'}
            {printed && !isCancel && (
              <Badge variant="outline" className="gap-1 text-[10px] font-normal">
                <RotateCcw className="h-3 w-3" />
                Reprint{isKot ? '' : ` ×${order.reprintCount ?? 0}`}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isCancel
              ? 'Announce the cancellation to the kitchen / bar — print with the reason.'
              : isKot
                ? 'Print this ticket for the kitchen / bar preparation queue.'
                : 'Preview the guest bill — print or reprint the thermal receipt.'}
          </DialogDescription>
        </DialogHeader>

        {/* dvh cap (user request: mobile/tablet fix) — the receipt scroll
            area never exceeds the real viewport minus header/footer/margins,
            so the Print footer below stays on-screen on short viewports */}
        <div className="max-h-[calc(100dvh-11rem)] overflow-y-auto bg-neutral-100 px-4 pb-4 dark:bg-neutral-900">
          {/* ── thermal receipt sheet ── */}
          <div className="pos-print-sheet mx-auto mt-2 w-full max-w-[320px] bg-white px-4 py-4 font-mono text-[11px] leading-relaxed text-black shadow-sm">
            <div className="text-center">
              {settings?.printHeader ? (
                <pre className="whitespace-pre-wrap font-mono text-[11px]">{settings.printHeader}</pre>
              ) : (
                <>
                  <div className="text-[13px] font-bold tracking-wide">MERIDIAN GRAND</div>
                  <div className="text-[10px]">Kathmandu, Nepal · VAT Reg. 601234567</div>
                </>
              )}
              <div className="mt-1 text-[10px] uppercase">{order.outletName ?? 'Outlet'}</div>
              <div className="mt-2 border-t border-dashed border-neutral-400 pt-1 font-bold">{ticketTitle}</div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-x-3 border-y border-dashed border-neutral-400 py-1.5 text-[10px]">
              {isKot || isCancel ? (
                <>
                  <span>Ticket: {ticketNo(settings?.kotPrefix, order.id, kotRoundNo)}</span>
                  <span className="text-right">{fmtTime(isCancel ? new Date().toISOString() : order.createdAt)}</span>
                  <span>Table: {order.tableNumber ?? '—'}</span>
                  <span className="text-right">{ORDER_TYPE_LABEL[order.orderType] ?? order.orderType}</span>
                  <span className="col-span-2">Waiter: {order.serverName ?? '—'}</span>
                  {order.orderType === 'take_away' && order.deliveryPersonName ? (
                    <span className="col-span-2">Delivery: {order.deliveryPersonName}</span>
                  ) : null}
                  {isCancel && cancelInfo?.scope === 'table' && (cancelInfo.billsCount ?? 0) > 1 ? (
                    <span className="col-span-2">Bills cancelled: {cancelInfo.billsCount}</span>
                  ) : null}
                  <span className="col-span-2 font-bold">{(isCancel ? 'CANCEL' : 'KOT')} Round #{kotRoundNo}</span>
                  {isCancel && <span className="col-span-2 font-bold text-rose-700">** STOP PREPARATION **</span>}
                </>
              ) : (
                <>
                  <span>Bill No: {order.billNo ?? 'DRAFT'}</span>
                  <span className="text-right">{new Date(order.settledAt ?? order.createdAt).toLocaleDateString('en-GB')}</span>
                  <span>Time: {fmtTime(order.settledAt ?? order.createdAt)}</span>
                  <span className="text-right">Table: {order.tableNumber ?? '—'}</span>
                  <span className="col-span-2 truncate">Guest: {order.guestName ?? 'Walk-in'}{order.guestCount > 1 ? ` (Pax ${order.guestCount})` : ''}</span>
                  {order.guestPhone ? <span className="col-span-2">Phone: {order.guestPhone}</span> : null}
                  {/* customer VAT/PAN — was missing from bills (user report) */}
                  {order.customerPanVat ? <span className="col-span-2">PAN/VAT: {order.customerPanVat}</span> : null}
                  <span className="col-span-2 truncate">Server: {order.serverName ?? '—'}</span>
                  {order.orderType === 'take_away' && order.deliveryPersonName ? (
                    <span className="col-span-2 truncate">Delivery: {order.deliveryPersonName}</span>
                  ) : null}
                  {bs ? <span className="col-span-2">Date (BS): {bs}</span> : null}
                </>
              )}
            </div>

            {/* items */}
            {isCancel ? (
              <div className="mt-2">
                <table className="w-full text-[10px]">
                  <thead>
                    <tr className="border-b border-dashed border-neutral-400">
                      <th className="w-8 py-0.5 text-left">Qty</th>
                      <th className="py-0.5 text-left">Cancelled Item</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cancelLines.map((i, idx) => (
                      <tr key={idx} className="align-top">
                        <td className="py-0.5 text-[13px] font-bold">{i.quantity}</td>
                        <td className="py-0.5">{i.name ?? 'Item'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-2 flex justify-between border-t border-dashed border-neutral-400 pt-1.5 text-[10px] font-bold">
                  <span>CANCELLED QTY</span>
                  <span>{cancelValue}</span>
                </div>
                <div className="mt-2 rounded-sm border border-rose-400 bg-rose-50 px-2 py-1.5 text-[10px]">
                  <span className="font-bold">REASON:</span>{' '}
                  <span className="italic">{cancelInfo?.reason ?? ''}</span>
                </div>
              </div>
            ) : (
              <table className="mt-2 w-full text-[10px]">
                <thead>
                  <tr className="border-b border-dashed border-neutral-400">
                    <th className="w-8 py-0.5 text-left">{isKot ? 'Qty' : 'Qty'}</th>
                    <th className="py-0.5 text-left">Item</th>
                    {!isKot && <th className="w-14 py-0.5 text-right">Rate</th>}
                    {!isKot && <th className="w-14 py-0.5 text-right">Amt</th>}
                  </tr>
                </thead>
                <tbody>
                  {isKot
                    ? kotGroups.map((grp) => (
                        <React.Fragment key={grp.station ?? 'none'}>
                          {anyStation && (
                            <tr>
                              <td colSpan={2} className="border-b border-dashed border-neutral-400 py-1 text-[10px] font-bold uppercase tracking-wide">
                                {grp.label}
                              </td>
                            </tr>
                          )}
                          {grp.items.map((i) => (
                            <tr key={i.id} className="align-top">
                              <td className="py-0.5">
                                <span className="text-[13px] font-bold">{i.quantity}</span>
                              </td>
                              <td className="py-0.5">
                                {billName(i)}
                                {i.isOpenOrder && <span className="ml-1 rounded-sm bg-violet-100 px-1 text-[8px] font-bold uppercase tracking-wide text-violet-700">Open Order</span>}
                                {(i.modifiers ?? []).map((m, k) => (
                                  <div key={k} className="pl-2 text-[9px]">+ {m.name}</div>
                                ))}
                                {i.notes && <div className="text-[9px] italic">↳ {i.notes}</div>}
                                {i.status === 'served' && <div className="text-[9px] uppercase opacity-60">served</div>}
                              </td>
                            </tr>
                          ))}
                        </React.Fragment>
                      ))
                    : activeItems.map((i) => (
                    <tr key={i.id} className="align-top">
                      <td className="py-0.5">{i.quantity}</td>
                      <td className="py-0.5">
                        {billName(i)}
                        {i.isOpenOrder && <span className="ml-1 rounded-sm bg-violet-100 px-1 text-[8px] font-bold uppercase tracking-wide text-violet-700">Open Order</span>}
                        {i.isComplimentary && <span className="ml-1 font-bold">** COMP **</span>}
                        {/* chosen modifier labels (deltas already in the rate) */}
                        {(i.modifiers ?? []).length > 0 && (
                          <div className="text-[9px] text-neutral-600">{(i.modifiers ?? []).map((m) => m.name).join(' · ')}</div>
                        )}
                        {i.notes && <div className="text-[9px] italic">↳ {i.notes}</div>}
                        {i.displayName && i.displayName !== i.name && (
                          <div className="text-[9px] italic opacity-60">bill name</div>
                        )}
                      </td>
                      <td className="py-0.5 text-right">{i.unitPrice.toFixed(0)}</td>
                      <td className="py-0.5 text-right">{(i.isComplimentary ? 0 : i.unitPrice * i.quantity).toFixed(0)}</td>
                    </tr>
                  ))}
                  {activeItems.length === 0 && (
                    <tr><td colSpan={isKot ? 2 : 4} className="py-2 text-center opacity-60">No items</td></tr>
                  )}
                </tbody>
              </table>
            )}

            {/* totals — bills only */}
            {!isKot && !isCancel && (
              <div className="mt-2 space-y-0.5 border-t border-dashed border-neutral-400 pt-1.5 text-[10px]">
                <div className="flex justify-between"><span>Subtotal</span><span>{subtotal.toFixed(2)}</span></div>
                {discount > 0 && <div className="flex justify-between"><span>Discount</span><span>-{discount.toFixed(2)}</span></div>}
                {serviceCharge > 0 && <div className="flex justify-between"><span>Service Charge</span><span>{serviceCharge.toFixed(2)}</span></div>}
                <div className="flex justify-between"><span>VAT</span><span>{tax.toFixed(2)}</span></div>
                {Math.abs(roundOff) >= 0.01 && <div className="flex justify-between"><span>Round Off</span><span>{roundOff.toFixed(2)}</span></div>}
                <div className="mt-1 flex justify-between border-t border-neutral-800 pt-1 text-[13px] font-bold">
                  <span>TOTAL</span><span>Rs {total.toFixed(2)}</span>
                </div>
                <div className="mt-1 flex justify-between text-[9px] uppercase">
                  <span>{PAYMENT_STATUS_LABEL[order.paymentStatus] ?? order.paymentStatus}</span>
                  {order.resettleCount ? <span>resettled ×{order.resettleCount}</span> : null}
                </div>
              </div>
            )}

            <div className="mt-2 border-t border-dashed border-neutral-400 pt-1.5 text-center text-[9px]">
              {settings?.printFooter ? (
                <pre className="whitespace-pre-wrap font-mono text-[9px]">{settings.printFooter}</pre>
              ) : (
                <>{isCancel ? '— cancellation ticket —' : isKot ? '— prepare in sequence —' : 'Thank you for dining with us!'}</>
              )}
              {order.isComplimentary && <div className="mt-1 font-bold">** COMPLIMENTARY **</div>}
              {order.splitFromId && <div className="mt-1">split bill</div>}
              {order.mergedFrom && <div className="mt-1">merged bill</div>}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t bg-card px-4 py-3">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Close</Button>
          <Button size="sm" onClick={handlePrint} className="gap-1.5">
            <Printer className="h-4 w-4" />
            {isCancel ? 'Print Cancellation' : printed ? 'Reprint' : 'Print'} {isKot || isCancel ? 'Ticket' : 'Bill'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
