'use client'

/*
 * Purchase bill print templates:
 *
 *  1. Normal print  (buildPurchaseBillNormalHtml) — compact 80 mm
 *     thermal-style slip, same visual language as the POS bill.
 *  2. Detailed print (buildPurchaseBillDetailedHtml, paper 'a4'|'a5') —
 *     full-page professional vendor bill with company header, vendor
 *     block, itemised table, totals, amount in words and signature lines.
 *  3. Bill summary VIEW page (buildPurchaseBillViewHtml) — a
 *     screen-friendly full purchase bill summary (NOT a print layout):
 *     vendor details, bill details, items description with VAT/discount
 *     chips and the billing summary. Opens in a new tab from the
 *     purchase sheet "View" action.
 *
 * All return a complete HTML document:
 *   import { printHtml } from '@/lib/print'
 *   printHtml(buildPurchaseBillNormalHtml(data))
 */

import { escapeHtml as esc } from '@/lib/escape-html'

// ── Data shape ───────────────────────────────────────────────
export interface PurchaseBillPrintLine {
  itemName: string
  quantity: number
  unit?: string | null
  unitCost: number
  amount: number
  /** Nepal VAT 13% flag for the line (used on the bill summary view page) */
  vatEnabled?: boolean
  /** per-line discount (used on the bill summary view page) */
  discountType?: 'amount' | 'percent'
  discountValue?: number
}

/** Print layout toggles — configured on the Inventory Settings page. */
export interface PurchasePrintOptions {
  /** amount-in-words block (default true) */
  showAmountWords?: boolean
  /** signature lines on the detailed print (default true) */
  showSignature?: boolean
  /** non-taxable / vatable split rows in the totals (default true) */
  showVatBreakdown?: boolean
}

export interface PurchaseBillPrintData {
  hotelName: string
  hotelAddress?: string | null
  hotelPhone?: string | null
  billNumber: string
  invoiceNumber?: string | null
  vendorName: string
  vendorAddress?: string | null
  vendorPhone?: string | null
  vendorEmail?: string | null
  vendorVatPan?: string | null
  billDate: string
  /** when the goods were actually purchased (defaults to billDate) */
  purchaseDate?: string
  purchaseMitiBS?: string | null
  mitiBS?: string | null
  fiscalYear?: string | null
  receivedBy?: string | null
  store?: string | null
  department?: string | null
  paymentStatus: string
  paymentMethod?: string | null
  notes?: string | null
  currency?: string
  /** whether a file is attached (bill summary view page) */
  hasAttachment?: boolean
  lines: PurchaseBillPrintLine[]
  subtotal: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  // Nepal VAT 13% breakdown (optional for backwards compatibility)
  discountType?: 'amount' | 'percent'
  discountValue?: number
  nonTaxableAmount?: number
  taxableAmount?: number
  isVatBreakdown?: boolean
}

// ── Helpers ──────────────────────────────────────────────────
function fmtMoney(n: number, currency = 'Rs.'): string {
  const fixed = Math.abs(n).toFixed(2)
  const [int, dec] = fixed.split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${n < 0 ? '-' : ''}${currency} ${grouped}.${dec}`
}

function fmtQty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

/** Indian/Nepali numbering system amount-in-words (used on detailed bills). */
export function amountInWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return ''
  const rupees = Math.floor(n)
  const paise = Math.round((n - rupees) * 100)
  const chunk = (v: number): string => {
    if (v === 0) return ''
    if (v < 20) return ONES[v]
    if (v < 100) return `${TENS[Math.floor(v / 10)]}${v % 10 ? ` ${ONES[v % 10]}` : ''}`
    return `${ONES[Math.floor(v / 100)]} Hundred${v % 100 ? ` ${chunk(v % 100)}` : ''}`
  }
  const parts: string[] = []
  const crore = Math.floor(rupees / 10000000)
  const lakh = Math.floor((rupees % 10000000) / 100000)
  const thousand = Math.floor((rupees % 100000) / 1000)
  const rest = rupees % 1000
  if (crore) parts.push(`${chunk(crore)} Crore`)
  if (lakh) parts.push(`${chunk(lakh)} Lakh`)
  if (thousand) parts.push(`${chunk(thousand)} Thousand`)
  if (rest) parts.push(chunk(rest))
  let words = parts.join(' ')
  if (!words) words = 'Zero'
  if (paise > 0) words += ` and ${chunk(paise)} Paisa`
  return `${words} Only`
}

// ── 1. Normal print — compact 80 mm slip ──────────────────────
export function buildPurchaseBillNormalHtml(
  data: PurchaseBillPrintData,
  opts: PurchasePrintOptions = {},
): string {
  const cur = data.currency ?? 'Rs.'
  const showWords = opts.showAmountWords !== false
  const showVat = opts.showVatBreakdown !== false
  const purchaseDiffers = !!data.purchaseDate
    && fmtDate(data.purchaseDate) !== fmtDate(data.billDate)
  const rows = data.lines
    .filter((l) => l.quantity > 0)
    .map((l) => `
      <tr>
        <td class="l">${esc(l.itemName)}</td>
        <td class="c">${fmtQty(l.quantity)}<span class="u">${esc(l.unit ?? '')}</span></td>
        <td class="r">${fmtMoney(l.unitCost, cur).replace(`${cur} `, '')}</td>
        <td class="r">${fmtMoney(l.amount, cur).replace(`${cur} `, '')}</td>
      </tr>`)
    .join('')

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Purchase Bill ${esc(data.billNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 74mm; font-family: 'Courier New', monospace; font-size: 10px; color: #000; }
  .c { text-align: center; } .r { text-align: right; } .l { text-align: left; }
  h1 { font-size: 14px; text-align: center; letter-spacing: 1px; text-transform: uppercase; }
  .sub { text-align: center; font-size: 10px; margin: 2px 0 6px; }
  .row { display: flex; justify-content: space-between; margin: 1px 0; }
  hr { border: none; border-top: 1px dashed #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  th { font-size: 9px; text-transform: uppercase; border-bottom: 1px solid #000; padding: 2px 0; }
  td { padding: 2px 0; vertical-align: top; font-size: 10px; }
  td .u { font-size: 8px; }
  .tot td { padding: 1px 0; }
  .grand td { font-weight: bold; font-size: 12px; border-top: 1px solid #000; padding-top: 4px; }
  .notes { margin-top: 4px; font-size: 9px; white-space: pre-wrap; }
  .foot { margin-top: 6px; text-align: center; font-size: 9px; }
  @media print { body { width: 74mm; } }
</style>
</head>
<body>
  <h1>${esc(data.hotelName)}</h1>
  ${data.hotelAddress ? `<p class="sub">${esc(data.hotelAddress)}</p>` : ''}
  ${data.hotelPhone ? `<p class="sub">Phone: ${esc(data.hotelPhone)}</p>` : ''}
  <p class="sub" style="font-weight:bold; margin-top:4px;">PURCHASE BILL</p>
  <hr>
  <div class="row"><span>Bill No:</span><span>${esc(data.billNumber)}</span></div>
  ${data.invoiceNumber ? `<div class="row"><span>Invoice:</span><span>${esc(data.invoiceNumber)}</span></div>` : ''}
  ${data.fiscalYear ? `<div class="row"><span>Fiscal Year:</span><span>${esc(data.fiscalYear)}</span></div>` : ''}
  ${purchaseDiffers ? `<div class="row"><span>Purchase Date:</span><span>${fmtDate(data.purchaseDate!)}</span></div>` : ''}
  <div class="row"><span>Billing Date (AD):</span><span>${fmtDate(data.billDate)}</span></div>
  ${data.mitiBS ? `<div class="row"><span>Miti (BS):</span><span>${esc(data.mitiBS)}</span></div>` : ''}
  <div class="row"><span>Vendor:</span><span>${esc(data.vendorName)}</span></div>
  ${data.vendorPhone ? `<div class="row"><span>Phone:</span><span>${esc(data.vendorPhone)}</span></div>` : ''}
  ${data.store ? `<div class="row"><span>Store:</span><span>${esc(data.store)}</span></div>` : ''}
  ${data.department ? `<div class="row"><span>Dept/Branch:</span><span>${esc(data.department)}</span></div>` : ''}
  ${data.receivedBy ? `<div class="row"><span>Received By:</span><span>${esc(data.receivedBy)}</span></div>` : ''}
  <div class="row"><span>Payment:</span><span>${esc(data.paymentStatus.toUpperCase())}${data.paymentMethod ? ` (${esc(data.paymentMethod)})` : ''}</span></div>
  <hr>
  <table>
    <thead>
      <tr><th class="l">Item</th><th class="c">Qty</th><th class="r">Rate</th><th class="r">Amt</th></tr>
    </thead>
    <tbody>
      ${rows}
      <tr><td colspan="4"></td></tr>
      <tr class="tot"><td colspan="3" class="r">Subtotal</td><td class="r">${fmtMoney(data.subtotal, cur).replace(`${cur} `, '')}</td></tr>
      ${data.discountAmount > 0 ? `<tr class="tot"><td colspan="3" class="r">Discount</td><td class="r">-${fmtMoney(data.discountAmount, cur).replace(`${cur} `, '')}</td></tr>` : ''}
      ${showVat && data.isVatBreakdown && (data.nonTaxableAmount ?? 0) > 0 ? `<tr class="tot"><td colspan="3" class="r">Non-taxable Amt</td><td class="r">${fmtMoney(data.nonTaxableAmount ?? 0, cur).replace(`${cur} `, '')}</td></tr>` : ''}
      ${showVat && data.isVatBreakdown ? `<tr class="tot"><td colspan="3" class="r">Vatable Amt</td><td class="r">${fmtMoney(data.taxableAmount ?? 0, cur).replace(`${cur} `, '')}</td></tr>` : ''}
      ${data.taxAmount > 0 ? `<tr class="tot"><td colspan="3" class="r">VAT 13%</td><td class="r">${fmtMoney(data.taxAmount, cur).replace(`${cur} `, '')}</td></tr>` : ''}
      <tr class="grand"><td colspan="3" class="r">TOTAL</td><td class="r">${fmtMoney(data.totalAmount, cur)}</td></tr>
    </tbody>
  </table>
  ${showWords ? `<p class="notes" style="font-style:italic;">${esc(amountInWords(data.totalAmount))}</p>` : ''}
  ${data.notes ? `<div class="notes">Note: ${esc(data.notes)}</div>` : ''}
  <hr>
  <p class="foot">Received by: ${esc(data.receivedBy || '____________')}</p>
  <p class="foot">*** Thank You ***</p>
</body>
</html>`
}

// ── 2. Detailed print — A4 / A5 full-page bill ───────────────
export function buildPurchaseBillDetailedHtml(
  data: PurchaseBillPrintData,
  paper: 'a4' | 'a5' = 'a4',
  opts: PurchasePrintOptions = {},
): string {
  const cur = data.currency ?? 'Rs.'
  const showWords = opts.showAmountWords !== false
  const showSignature = opts.showSignature !== false
  const showVat = opts.showVatBreakdown !== false
  const purchaseDiffers = !!data.purchaseDate
    && fmtDate(data.purchaseDate) !== fmtDate(data.billDate)
  const isA4 = paper === 'a4'
  const page = isA4
    ? 'size: A4 portrait; margin: 12mm 10mm;'
    : 'size: A5 portrait; margin: 8mm 7mm;'
  const baseFont = isA4 ? '11px' : '9px'
  const cellPad = isA4 ? '7px 6px' : '4px 4px'

  const rows = data.lines
    .filter((l) => l.quantity > 0)
    .map((l, i) => `
      <tr>
        <td class="sn">${i + 1}</td>
        <td>${esc(l.itemName)}</td>
        <td class="c">${fmtQty(l.quantity)} ${esc(l.unit ?? '')}</td>
        <td class="r">${fmtMoney(l.unitCost, cur).replace(`${cur} `, '')}</td>
        <td class="r">${fmtMoney(l.amount, cur).replace(`${cur} `, '')}</td>
      </tr>`)
    .join('')

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Purchase Bill ${esc(data.billNumber)} — ${paper.toUpperCase()}</title>
<style>
  @page { ${page} }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: ${baseFont}; color: #111; }
  .l { text-align: left; } .c { text-align: center; } .r { text-align: right; }

  .doc-head { display: flex; justify-content: space-between; align-items: flex-start; }
  .hotel { max-width: 62%; }
  .hotel h1 { font-size: ${isA4 ? '20px' : '15px'}; color: #111; letter-spacing: 0.5px; }
  .hotel .addr { color: #444; margin-top: 3px; line-height: 1.5; }
  .doc-title { text-align: right; }
  .doc-title h2 { font-size: ${isA4 ? '16px' : '12px'}; text-transform: uppercase; letter-spacing: 2px; color: #111; }
  .doc-title .meta { margin-top: 6px; line-height: 1.6; font-size: ${isA4 ? '10px' : '8.5px'}; }
  .doc-title .meta b { display: inline-block; min-width: 68px; text-align: left; }

  .parties { display: flex; gap: 10px; margin-top: ${isA4 ? '16px' : '10px'}; }
  .party { flex: 1; border: 1px solid #bbb; padding: ${isA4 ? '8px 10px' : '6px 8px'}; border-radius: 3px; }
  .party h3 { font-size: ${isA4 ? '10px' : '8.5px'}; text-transform: uppercase; letter-spacing: 1px; color: #666; margin-bottom: 4px; }
  .party .name { font-weight: bold; font-size: ${isA4 ? '12px' : '10px'}; }
  .party .p { color: #333; margin-top: 2px; line-height: 1.5; }

  table.items { width: 100%; border-collapse: collapse; margin-top: ${isA4 ? '14px' : '9px'}; }
  table.items th {
    background: #f0f0f0; border: 1px solid #999; padding: ${cellPad};
    font-size: ${isA4 ? '10px' : '8.5px'}; text-transform: uppercase; letter-spacing: 0.5px;
  }
  table.items td { border: 1px solid #999; padding: ${cellPad}; vertical-align: top; }
  table.items td.sn { text-align: center; width: 32px; color: #555; }

  .bottom { display: flex; justify-content: space-between; gap: 10px; margin-top: ${isA4 ? '14px' : '9px'}; align-items: flex-start; }
  .amount-words { flex: 1; border: 1px solid #bbb; border-radius: 3px; padding: ${isA4 ? '8px 10px' : '6px 8px'}; }
  .amount-words h4 { font-size: ${isA4 ? '10px' : '8.5px'}; text-transform: uppercase; color: #666; margin-bottom: 3px; letter-spacing: 0.5px; }
  .amount-words p { font-weight: bold; font-style: italic; }
  .totals { width: ${isA4 ? '260px' : '210px'}; }
  .totals table { width: 100%; border-collapse: collapse; }
  .totals td { padding: ${isA4 ? '5px 8px' : '3px 6px'}; border-bottom: 1px solid #ddd; }
  .totals td.r { font-weight: 600; }
  .totals tr.grand td {
    font-weight: bold; font-size: ${isA4 ? '13px' : '11px'}; background: #f5f5f5;
    border: 1px solid #999; border-bottom: 1px solid #999;
  }

  .notes { margin-top: ${isA4 ? '10px' : '7px'}; color: #333; }
  .notes h4 { font-size: ${isA4 ? '10px' : '8.5px'}; text-transform: uppercase; color: #666; margin-bottom: 2px; }

  .signs { display: flex; justify-content: space-between; margin-top: ${isA4 ? '34px' : '22px'}; }
  .sign { text-align: center; width: 200px; }
  .sign .line { border-top: 1px solid #111; padding-top: 4px; font-size: ${isA4 ? '10px' : '8.5px'}; color: #444; }

  .footer { margin-top: ${isA4 ? '18px' : '12px'}; border-top: 1px solid #ccc; padding-top: 5px; text-align: center; color: #777; font-size: ${isA4 ? '9px' : '8px'}; }

  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
  <div class="doc-head">
    <div class="hotel">
      <h1>${esc(data.hotelName)}</h1>
      <div class="addr">
        ${data.hotelAddress ? `${esc(data.hotelAddress)}<br>` : ''}
        ${data.hotelPhone ? `Phone: ${esc(data.hotelPhone)}` : ''}
      </div>
    </div>
    <div class="doc-title">
      <h2>Purchase Bill</h2>
      <div class="meta">
        <div><b>Bill No:</b> ${esc(data.billNumber)}</div>
        ${data.invoiceNumber ? `<div><b>Invoice:</b> ${esc(data.invoiceNumber)}</div>` : ''}
        ${data.fiscalYear ? `<div><b>Fiscal Year:</b> ${esc(data.fiscalYear)}</div>` : ''}
        ${purchaseDiffers ? `<div><b>Purchase Date:</b> ${fmtDate(data.purchaseDate!)}${data.purchaseMitiBS ? ` (${esc(data.purchaseMitiBS)} BS)` : ''}</div>` : ''}
        <div><b>Billing Date (AD):</b> ${fmtDate(data.billDate)}</div>
        ${data.mitiBS ? `<div><b>Miti (BS):</b> ${esc(data.mitiBS)}</div>` : ''}
        ${data.store ? `<div><b>Store:</b> ${esc(data.store)}</div>` : ''}
        ${data.department ? `<div><b>Dept/Branch:</b> ${esc(data.department)}</div>` : ''}
        <div><b>Payment:</b> ${esc(data.paymentStatus.toUpperCase())}${data.paymentMethod ? ` (${esc(data.paymentMethod)})` : ''}</div>
      </div>
    </div>
  </div>

  <div class="parties">
    <div class="party">
      <h3>Vendor</h3>
      <div class="name">${esc(data.vendorName)}</div>
      <div class="p">
        ${data.vendorAddress ? `${esc(data.vendorAddress)}<br>` : ''}
        ${data.vendorPhone ? `Phone: ${esc(data.vendorPhone)}<br>` : ''}
        ${data.vendorEmail ? `Email: ${esc(data.vendorEmail)}<br>` : ''}
        ${data.vendorVatPan ? `VAT/PAN: ${esc(data.vendorVatPan)}` : ''}
      </div>
    </div>
    <div class="party">
      <h3>Delivered To</h3>
      <div class="name">${esc(data.store || data.hotelName)}</div>
      <div class="p">
        ${data.store ? `${esc(data.hotelName)}<br>` : (data.hotelAddress ? `${esc(data.hotelAddress)}<br>` : '')}
        ${data.department ? `Dept/Branch: ${esc(data.department)}<br>` : ''}
        Received by: ${esc(data.receivedBy || '—')}
      </div>
    </div>
  </div>

  <table class="items">
    <thead>
      <tr>
        <th class="sn">S.N.</th>
        <th class="l">Item Description</th>
        <th class="c">Quantity</th>
        <th class="r">Unit Cost</th>
        <th class="r">Amount</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="bottom">
    <div class="amount-words">
      ${showWords ? `
      <h4>Amount in words</h4>
      <p>${esc(amountInWords(data.totalAmount))}</p>` : ''}
      ${data.notes ? `<div class="notes"><h4>Notes</h4><p style="font-style:normal; font-weight:normal;">${esc(data.notes)}</p></div>` : ''}
    </div>
    <div class="totals">
      <table>
        <tr><td>Subtotal Amount</td><td class="r">${fmtMoney(data.subtotal, cur)}</td></tr>
        ${data.discountAmount > 0 ? `<tr><td>Discount Amount${data.discountType === 'percent' && data.discountValue ? ` (${data.discountValue}%)` : ''}</td><td class="r">-${fmtMoney(data.discountAmount, cur).replace(`${cur} `, '')}</td></tr>` : ''}
        ${showVat && data.isVatBreakdown ? `
        <tr><td>Non-taxable Amount</td><td class="r">${fmtMoney(data.nonTaxableAmount ?? 0, cur).replace(`${cur} `, '')}</td></tr>
        <tr><td>Vatable Amount</td><td class="r">${fmtMoney(data.taxableAmount ?? 0, cur).replace(`${cur} `, '')}</td></tr>
        <tr><td>VAT 13%</td><td class="r">${fmtMoney(data.taxAmount, cur).replace(`${cur} `, '')}</td></tr>` : (data.taxAmount > 0 ? `<tr><td>Tax</td><td class="r">${fmtMoney(data.taxAmount, cur)}</td></tr>` : '')}
        <tr class="grand"><td>Grand Total</td><td class="r">${fmtMoney(data.totalAmount, cur)}</td></tr>
      </table>
    </div>
  </div>

  ${showSignature ? `
  <div class="signs">
    <div class="sign"><div class="line">Prepared By</div></div>
    <div class="sign"><div class="line">Vendor Signature / Stamp</div></div>
    <div class="sign"><div class="line">Authorized By</div></div>
  </div>` : ''}

  <div class="footer">
    This is a computer generated purchase bill &mdash; ${esc(data.hotelName)} Inventory System
  </div>
</body>
</html>`
}

// ── 3. Bill summary VIEW page — screen-friendly, NOT a print layout ──
//
// The purchase sheet "View" action opens this page in a new tab: the FULL
// purchase bill summary with vendor details, bill details, items
// description (with VAT / discount chips) and the billing summary.
export function buildPurchaseBillViewHtml(data: PurchaseBillPrintData): string {
  const cur = data.currency ?? 'Rs.'

  const rows = data.lines
    .filter((l) => l.quantity > 0)
    .map((l, i) => {
      const gross = l.quantity * l.unitCost
      const discount = Math.max(0, gross - l.amount)
      const hasDisc = l.discountValue && l.discountValue > 0
      return `
      <tr>
        <td class="sn">${i + 1}</td>
        <td class="iname">${esc(l.itemName)}</td>
        <td class="num">${fmtQty(l.quantity)} <span class="muted">${esc(l.unit ?? '')}</span></td>
        <td class="num">${fmtMoney(l.unitCost, cur).replace(`${cur} `, '')}</td>
        <td class="num">${hasDisc || discount > 0
          ? (l.discountType === 'percent' && l.discountValue
              ? `${l.discountValue}%`
              : fmtMoney(discount || (l.discountValue ?? 0), cur).replace(`${cur} `, ''))
          : '—'}</td>
        <td>${l.vatEnabled
          ? '<span class="chip chip-vat">VAT 13%</span>'
          : '<span class="chip chip-muted">non-taxable</span>'}</td>
        <td class="num amt">${fmtMoney(l.amount, cur).replace(`${cur} `, '')}</td>
      </tr>`
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(data.billNumber)} — Purchase Bill Summary</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    background: #f1f5f9; color: #0f172a; padding: 24px 16px 32px;
  }
  .wrap { max-width: 920px; margin: 0 auto; }
  .l { text-align: left; } .c { text-align: center; } .r { text-align: right; }
  .muted { color: #64748b; }

  header.top {
    background: linear-gradient(135deg, #155e75, #0e7490 55%, #0891b2);
    color: #fff; border-radius: 14px; padding: 22px 26px;
    display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;
  }
  .top h1 { font-size: 21px; letter-spacing: 0.3px; }
  .top .addr { margin-top: 4px; font-size: 13px; opacity: .92; line-height: 1.6; }
  .top .meta { text-align: right; font-size: 13px; line-height: 1.75; }
  .top .meta b { font-size: 15px; }
  .badge {
    display: inline-block; background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.38);
    border-radius: 999px; padding: 3px 12px; font-size: 10.5px; font-weight: 700;
    letter-spacing: 1.2px; text-transform: uppercase; margin-bottom: 6px;
  }

  section.card {
    background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
    padding: 18px 20px; margin-top: 16px; box-shadow: 0 1px 2px rgba(15,23,42,.04);
  }
  .card > h2 {
    font-size: 11.5px; text-transform: uppercase; letter-spacing: 1.2px;
    color: #64748b; margin-bottom: 13px; padding-bottom: 9px; border-bottom: 1px solid #f1f5f9;
  }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 28px; }
  .kv { display: grid; grid-template-columns: 150px 1fr; gap: 7px 12px; font-size: 13.5px; align-content: start; }
  .kv .k { color: #64748b; }
  .kv .v { font-weight: 600; word-break: break-word; }

  table.items { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.items th {
    background: #f8fafc; text-align: left; padding: 9px 10px;
    border-bottom: 2px solid #e2e8f0; font-size: 10.5px; text-transform: uppercase;
    letter-spacing: 0.6px; color: #475569; white-space: nowrap;
  }
  table.items td { padding: 9px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  table.items td.sn { text-align: center; color: #94a3b8; width: 34px; }
  table.items td.iname { font-weight: 600; }
  table.items .num { text-align: right; white-space: nowrap; }
  table.items td.amt { font-weight: 700; }
  .chip {
    display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 8px;
    border-radius: 999px; white-space: nowrap;
  }
  .chip-vat { background: #ecfeff; color: #0e7490; border: 1px solid #a5f3fc; }
  .chip-muted { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; font-weight: 500; }

  .totals { display: flex; justify-content: flex-end; margin-top: 6px; }
  .totals table { min-width: 330px; border-collapse: collapse; font-size: 13.5px; }
  .totals td { padding: 7px 12px; }
  .totals td.r { font-weight: 600; white-space: nowrap; }
  .totals tr.grand td {
    font-weight: 800; font-size: 16.5px; color: #0e7490;
    border-top: 2px solid #0e7490; background: #ecfeff;
  }
  .words {
    margin-top: 14px; background: #f8fafc; border: 1px dashed #cbd5e1;
    border-radius: 8px; padding: 10px 14px; font-size: 13px;
    font-style: italic; color: #334155;
  }
  .words b { font-style: normal; font-size: 10.5px; text-transform: uppercase;
    letter-spacing: 1px; color: #64748b; display: block; margin-bottom: 3px; }
  .note { margin-top: 8px; font-size: 13.5px; line-height: 1.65; white-space: pre-wrap; }

  .status { display: inline-block; border-radius: 999px; padding: 2px 10px;
    font-size: 11px; font-weight: 700; letter-spacing: .4px; }
  .status-paid { background: #dcfce7; color: #15803d; border: 1px solid #bbf7d0; }
  .status-unpaid { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; }
  .status-partial { background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }

  footer.pagefoot { text-align: center; color: #94a3b8; font-size: 12px; margin-top: 22px; line-height: 1.7; }

  @media (max-width: 640px) {
    body { padding: 12px 8px 24px; }
    .grid2 { grid-template-columns: 1fr; }
    .kv { grid-template-columns: 120px 1fr; }
    header.top { flex-direction: column; }
    .top .meta { text-align: left; }
    .totals { justify-content: stretch; }
    .totals table { width: 100%; min-width: 0; }
  }
</style>
</head>
<body>
<div class="wrap">

  <header class="top">
    <div>
      <h1>${esc(data.hotelName)}</h1>
      <div class="addr">
        ${data.hotelAddress ? `${esc(data.hotelAddress)}<br>` : ''}
        ${data.hotelPhone ? `Phone: ${esc(data.hotelPhone)}` : ''}
      </div>
    </div>
    <div class="meta">
      <span class="badge">Purchase Bill Summary</span>
      <div><b>${esc(data.billNumber)}</b></div>
      <div>${fmtDate(data.purchaseDate ?? data.billDate)}${data.purchaseMitiBS ? ` &middot; ${esc(data.purchaseMitiBS)} BS` : ` &middot; ${esc(data.mitiBS ?? '')} BS`}</div>
      ${data.fiscalYear ? `<div>FY ${esc(data.fiscalYear)}</div>` : ''}
    </div>
  </header>

  <section class="card">
    <h2>Vendor Details</h2>
    <div class="grid2">
      <div class="kv">
        <div class="k">Vendor / Supplier</div><div class="v">${esc(data.vendorName)}</div>
        ${data.vendorAddress ? `<div class="k">Address</div><div class="v">${esc(data.vendorAddress)}</div>` : ''}
        ${data.vendorPhone ? `<div class="k">Phone</div><div class="v">${esc(data.vendorPhone)}</div>` : ''}
      </div>
      <div class="kv">
        ${data.vendorEmail ? `<div class="k">Email</div><div class="v">${esc(data.vendorEmail)}</div>` : ''}
        ${data.vendorVatPan ? `<div class="k">VAT / PAN</div><div class="v">${esc(data.vendorVatPan)}</div>` : ''}
        <div class="k">Invoice No. / Bill No.</div><div class="v">${esc(data.invoiceNumber || '—')}</div>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>Bill Information</h2>
    <div class="grid2">
      <div class="kv">
        <div class="k">Fiscal Year</div><div class="v">${esc(data.fiscalYear || '—')}</div>
        <div class="k">Purchase Date (AD)</div><div class="v">${fmtDate(data.purchaseDate ?? data.billDate)}</div>
        ${data.purchaseMitiBS ? `<div class="k">Purchase Miti (BS)</div><div class="v">${esc(data.purchaseMitiBS)}</div>` : ''}
        <div class="k">Billing Date (AD)</div><div class="v">${fmtDate(data.billDate)}</div>
        ${data.mitiBS ? `<div class="k">Billing Miti (BS)</div><div class="v">${esc(data.mitiBS)}</div>` : ''}
        <div class="k">Payment Mode</div><div class="v">${esc(data.paymentMethod || '—')}</div>
      </div>
      <div class="kv">
        <div class="k">Payment Status</div>
        <div class="v"><span class="status status-${esc(data.paymentStatus)}">${esc(data.paymentStatus.toUpperCase())}</span></div>
        <div class="k">Store</div><div class="v">${esc(data.store || '—')}</div>
        <div class="k">Department / Branch</div><div class="v">${esc(data.department || '—')}</div>
        <div class="k">Attachment</div><div class="v">${data.hasAttachment ? 'File attached' : '—'}</div>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>Items Description</h2>
    <table class="items">
      <thead>
        <tr>
          <th class="c">Sn</th>
          <th>Item</th>
          <th class="r">Qty</th>
          <th class="r">Unit Cost</th>
          <th class="r">Discount</th>
          <th>VAT</th>
          <th class="r">Amount</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>Billing Summary</h2>
    <div class="totals">
      <table>
        <tr><td>Subtotal Amount</td><td class="r">${fmtMoney(data.subtotal, cur)}</td></tr>
        ${data.discountAmount > 0 ? `<tr><td>Discount Amount${data.discountType === 'percent' && data.discountValue ? ` (${data.discountValue}%)` : ''}</td><td class="r" style="color:#b91c1c">-${fmtMoney(data.discountAmount, cur).replace(`${cur} `, '')}</td></tr>` : ''}
        ${data.isVatBreakdown ? `
        <tr><td>Non-taxable Amount</td><td class="r">${fmtMoney(data.nonTaxableAmount ?? 0, cur)}</td></tr>
        <tr><td>Vatable Amount</td><td class="r">${fmtMoney(data.taxableAmount ?? 0, cur)}</td></tr>
        <tr><td>VAT 13%</td><td class="r">${fmtMoney(data.taxAmount, cur)}</td></tr>` : (data.taxAmount > 0 ? `<tr><td>Tax</td><td class="r">${fmtMoney(data.taxAmount, cur)}</td></tr>` : '')}
        <tr class="grand"><td>Grand Total</td><td class="r">${fmtMoney(data.totalAmount, cur)}</td></tr>
      </table>
    </div>
    <div class="words">
      <b>Amount in words</b>
      ${esc(amountInWords(data.totalAmount))}
    </div>
    ${data.notes ? `<div class="note"><span class="muted" style="font-size:11px; text-transform:uppercase; letter-spacing:.8px;">Note</span><br>${esc(data.notes)}</div>` : ''}
  </section>

  <footer class="pagefoot">
    ${esc(data.billNumber)} &middot; Purchase bill summary &mdash; ${esc(data.hotelName)} Inventory System
  </footer>
</div>
</body>
</html>`
}
