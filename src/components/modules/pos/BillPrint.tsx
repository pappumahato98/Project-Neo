'use client'

/**
 * BillPrintDialog — thermal-receipt style preview + print for
 *   • Guest Bill   (mode: 'bill')  — with totals, VAT, BS date
 *   • KOT / BOT    (mode: 'kot')   — kitchen (bar) order ticket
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
import {
  fmt, fmtTime, ORDER_TYPE_LABEL, PAYMENT_STATUS_LABEL,
  type PosOrder, type PosSettings,
} from './pos-data'

function bsDateOf(iso: string | null | undefined): string {
  if (!iso) return ''
  try {
    return new NepaliDate(new Date(iso)).format('YYYY MMMM DD')
  } catch {
    return ''
  }
}

export interface BillPrintDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  order: PosOrder | null
  settings?: PosSettings | null
  /** 'bar' outlets print a BOT instead of a KOT */
  outletType?: string | null
  mode: 'bill' | 'kot'
  /** called when the user hits Print — caller logs print_bill / print_kot */
  onPrinted?: () => void
}

export function BillPrintDialog({
  open, onOpenChange, order, settings, outletType, mode, onPrinted,
}: BillPrintDialogProps) {
  if (!order) return null

  const isKot = mode === 'kot'
  const ticketTitle = isKot
    ? outletType === 'bar' ? 'BOT — BAR ORDER TICKET' : 'KOT — KITCHEN ORDER TICKET'
    : 'GUEST BILL'

  const activeItems = order.items.filter((i) => i.status !== 'voided')
  const compItems = activeItems.filter((i) => i.isComplimentary)
  const billableItems = activeItems.filter((i) => !i.isComplimentary)
  const subtotal = billableItems.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  const serviceCharge = order.serviceCharge ?? 0
  const discount = order.discountAmount ?? 0
  const tax = order.taxAmount ?? 0
  const total = order.totalAmount ?? 0
  const roundOff = Math.round((subtotal - discount + serviceCharge + tax - total) * 100) / 100
  const bs = bsDateOf(order.settledAt ?? order.createdAt)
  const printed = isKot ? !!order.kotPrintedAt : !!order.billPrintedAt

  const handlePrint = () => {
    onPrinted?.()
    window.print()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* print isolation — only the thermal sheet is printed */}
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .pos-print-sheet, .pos-print-sheet * { visibility: visible !important; }
          .pos-print-sheet {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 80mm !important;
            max-width: 80mm !important;
            box-shadow: none !important;
          }
        }
      `}</style>
      <DialogContent className="max-w-[400px] p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-2">
          <DialogTitle className="flex items-center gap-2 text-base">
            {isKot ? (outletType === 'bar' ? 'Bar Ticket (BOT)' : 'Kitchen Ticket (KOT)') : 'Bill Preview'}
            {printed && (
              <Badge variant="outline" className="gap-1 text-[10px] font-normal">
                <RotateCcw className="h-3 w-3" />
                Reprint{isKot ? '' : ` ×${order.reprintCount ?? 0}`}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isKot
              ? 'Print this ticket for the kitchen / bar preparation queue.'
              : 'Preview the guest bill — print or reprint the thermal receipt.'}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] overflow-y-auto bg-neutral-100 px-4 pb-4 dark:bg-neutral-900">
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
              {isKot ? (
                <>
                  <span>Ticket: {(settings?.kotPrefix ?? 'KOT')}-{order.id.slice(-6).toUpperCase()}</span>
                  <span className="text-right">{fmtTime(order.createdAt)}</span>
                  <span>Table: {order.tableNumber ?? '—'}</span>
                  <span className="text-right">{ORDER_TYPE_LABEL[order.orderType] ?? order.orderType}</span>
                  <span className="col-span-2">Steward: {order.serverName ?? '—'}</span>
                </>
              ) : (
                <>
                  <span>Bill No: {order.billNo ?? 'DRAFT'}</span>
                  <span className="text-right">{new Date(order.settledAt ?? order.createdAt).toLocaleDateString('en-GB')}</span>
                  <span>Time: {fmtTime(order.settledAt ?? order.createdAt)}</span>
                  <span className="text-right">Table: {order.tableNumber ?? '—'}</span>
                  <span className="col-span-2 truncate">Guest: {order.guestName ?? 'Walk-in'}{order.guestCount > 1 ? ` (Pax ${order.guestCount})` : ''}</span>
                  {order.guestPhone ? <span className="col-span-2">Phone: {order.guestPhone}</span> : null}
                  <span className="col-span-2 truncate">Server: {order.serverName ?? '—'}</span>
                  {bs ? <span className="col-span-2">Date (BS): {bs}</span> : null}
                </>
              )}
            </div>

            {/* items */}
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
                {activeItems.map((i) => (
                  <tr key={i.id} className="align-top">
                    <td className="py-0.5">{isKot ? <span className="text-[13px] font-bold">{i.quantity}</span> : i.quantity}</td>
                    <td className="py-0.5">
                      {i.name ?? 'Item'}
                      {i.isComplimentary && <span className="ml-1 font-bold">** COMP **</span>}
                      {i.notes && <div className="text-[9px] italic">↳ {i.notes}</div>}
                      {isKot && i.status === 'served' && <div className="text-[9px] uppercase opacity-60">served</div>}
                    </td>
                    {!isKot && <td className="py-0.5 text-right">{i.unitPrice.toFixed(0)}</td>}
                    {!isKot && <td className="py-0.5 text-right">{(i.isComplimentary ? 0 : i.unitPrice * i.quantity).toFixed(0)}</td>}
                  </tr>
                ))}
                {activeItems.length === 0 && (
                  <tr><td colSpan={isKot ? 2 : 4} className="py-2 text-center opacity-60">No items</td></tr>
                )}
              </tbody>
            </table>

            {/* totals — bills only */}
            {!isKot && (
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
                <>{isKot ? '— prepare in sequence —' : 'Thank you for dining with us!'}</>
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
            {printed ? 'Reprint' : 'Print'} {isKot ? 'Ticket' : 'Bill'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
