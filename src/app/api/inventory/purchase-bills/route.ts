import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { postPurchaseOrder } from '@/lib/accounting/auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'
import { adToBS } from '@/lib/nepali-calendar'
import { getInventorySettings, consumePurchaseNumberOverride } from '@/lib/inventory-settings-server'
import { healAndRetry } from '@/lib/schema-heal'

// ── Purchase Sheet — direct vendor purchase bills (no PO) ─────
//
// Nepal VAT model:
//   line gross      = qty × unitCost
//   line discount   = amount | percent → absolute Rs. (clamped to gross)
//   line net        = gross − line discount
//   subtotal        = Σ line net
//   non-taxable     = Σ line net where VAT toggle OFF
//   vatable         = Σ line net where VAT toggle ON
//   VAT 13%         = vatable × 0.13
//   overall disc.   = amount | percent of subtotal (applied after VAT)
//   grand total     = non-taxable + vatable + VAT − overall discount

const VAT_RATE = 0.13
const MAX_ATTACHMENT_BYTES = 1024 * 1024 // 1 MB

interface BillLineInput {
  inventoryItemId: string
  quantity: number
  unitCost: number
  vatEnabled?: boolean
  discountType?: 'amount' | 'percent'
  discountValue?: number
  // per-line unit override (defaults to the item's unit) and the
  // vendor scheme / promotional deal flag from the purchase form
  unit?: string
  scheme?: boolean
}

interface AttachmentInput {
  name?: string
  type?: string
  size?: number
  data?: string // base64 data URL
}

const round2 = (n: number) => Number(n.toFixed(2))

/** Nepali fiscal year (Shrawan 1 → Ashadh end) for a date: "2083/84" */
function fiscalYearOfDate(date: Date): string {
  const bs = adToBS(date)
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`
}

/** Normalize an incoming fiscal-year string to "2083/84" shape. */
function normalizeFiscalYear(fy?: string | null): string {
  const raw = (fy ?? '').trim()
  if (!raw) return fiscalYearOfDate(new Date())
  const parts = raw.split('/').map((p) => p.replace(/\D/g, ''))
  let start = parseInt(parts[0] ?? '', 10)
  if (!Number.isFinite(start) || start <= 0) return fiscalYearOfDate(new Date())
  if (start > 2100) start = start % 100 + 2000 // "2083" typed as 83-style handled below
  if (start < 100) start += 2000 // "83" → 2083
  let end = parts[1] ? parseInt(parts[1], 10) : (start + 1) % 100
  if (!Number.isFinite(end) || end <= 0) end = (start + 1) % 100
  return `${start}/${String(end % 100).padStart(2, '0')}`
}

/** Short suffix of a fiscal year — "2083/84" → "83/84" */
function fyShort(fy: string): string {
  const [start, end] = fy.split('/')
  return `${start.slice(-2)}/${(end ?? '').slice(-2).padStart(2, '0')}`
}

/**
 * Purchase bill number — "PU-{fiscal year}-{seq}", e.g. "PU-83/84-01".
 * The prefix, zero-padding, per-fiscal-year reset and an optional manual
 * next-number override all come from Inventory Settings. When the sequence
 * does NOT reset per fiscal year the year part is dropped ("PU-01").
 * Numbers matching the prefix are parsed so the counter stays correct even
 * past 99, and a manual override that collides with an existing bill is
 * bumped forward instead of failing the save.
 */
async function generateBillNumber(propertyId: string, fiscalYear?: string | null): Promise<string> {
  const s = await getInventorySettings(propertyId)
  const fy = normalizeFiscalYear(fiscalYear)
  const fyPart = s.purchaseNumberResetPerFY ? `${fyShort(fy)}-` : ''
  const prefix = `${s.purchaseNumberPrefix}-${fyPart}`
  const existing = await db.purchaseBill.findMany({
    where: { propertyId, billNumber: { startsWith: prefix } },
    select: { billNumber: true },
    take: 3000,
  })
  let max = 0
  const taken = new Set<string>()
  for (const b of existing) {
    taken.add(b.billNumber)
    const m = b.billNumber.match(/-(\d+)$/)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  let seq = s.purchaseNumberNext > 0 ? s.purchaseNumberNext : max + 1
  let candidate = `${prefix}${String(seq).padStart(s.purchaseNumberPad, '0')}`
  while (taken.has(candidate)) {
    seq += 1
    candidate = `${prefix}${String(seq).padStart(s.purchaseNumberPad, '0')}`
  }
  return candidate
}

/** Vendor snapshot for a bill (name/contact/address + VAT/PAN pulled from
 *  the linked CRM Guest/Company profile when the vendor has one). */
async function vendorSnapshots(propertyId: string, vendorIds: string[]) {
  if (vendorIds.length === 0) return new Map<string, Record<string, string | null>>()
  const vendors = await db.vendor.findMany({
    where: { propertyId, id: { in: vendorIds } },
    select: { id: true, name: true, phone: true, email: true, address: true, crmGuestId: true },
  })
  const guestIds = vendors.map((v) => v.crmGuestId).filter((v): v is string => !!v)
  const guests = guestIds.length > 0
    ? await db.guest.findMany({
        where: { id: { in: guestIds } },
        select: { id: true, vatPanNumber: true, companyName: true },
      })
    : []
  const guestById = new Map(guests.map((g) => [g.id, g]))
  const out = new Map<string, Record<string, string | null>>()
  for (const v of vendors) {
    const linked = v.crmGuestId ? guestById.get(v.crmGuestId) : undefined
    out.set(v.id, {
      name: v.name,
      phone: v.phone,
      email: v.email,
      address: v.address,
      // VAT/PAN flows from the linked CRM profile (vendor ↔ CRM link)
      vatPan: linked?.vatPanNumber ?? null,
    })
  }
  return out
}

type BillShapeCore = {
  id: string; billNumber: string; invoiceNumber: string | null
  vendorId: string; vendorName: string; billDate: Date
  purchaseDate: Date | null; purchaseMitiBS: string | null
  fiscalYear: string | null; mitiBS: string | null
  subtotal: number; discountAmount: number; taxAmount: number; totalAmount: number
  discountType: string; discountValue: number
  nonTaxableAmount: number; taxableAmount: number
  paymentStatus: string; paymentMethod: string | null; receivedBy: string | null
  store: string | null; department: string | null
  notes: string | null; status: string; createdAt: Date
  withContract: boolean; contractId: string | null
  attachmentName: string | null; attachmentType: string | null; attachmentSize: number | null
  lines: {
    id: string; inventoryItemId: string | null; itemName: string
    quantity: number; unit: string | null; unitCost: number; amount: number
    vatEnabled: boolean; discountType: string; discountValue: number
    scheme: boolean
  }[]
}

function shapeBill(bill: BillShapeCore, vendor?: Record<string, string | null> | null) {
  return {
    id: bill.id,
    billNumber: bill.billNumber,
    invoiceNumber: bill.invoiceNumber,
    vendorId: bill.vendorId,
    vendorName: bill.vendorName,
    billDate: bill.billDate.toISOString(),
    purchaseDate: bill.purchaseDate ? bill.purchaseDate.toISOString() : bill.billDate.toISOString(),
    purchaseMitiBS: bill.purchaseMitiBS,
    fiscalYear: bill.fiscalYear,
    mitiBS: bill.mitiBS,
    subtotal: bill.subtotal,
    discountAmount: bill.discountAmount,
    discountType: bill.discountType,
    discountValue: bill.discountValue,
    nonTaxableAmount: bill.nonTaxableAmount,
    taxableAmount: bill.taxableAmount,
    taxAmount: bill.taxAmount,
    totalAmount: bill.totalAmount,
    paymentStatus: bill.paymentStatus,
    paymentMethod: bill.paymentMethod,
    receivedBy: bill.receivedBy,
    store: bill.store,
    department: bill.department,
    notes: bill.notes,
    status: bill.status,
    withContract: bill.withContract,
    contractId: bill.contractId,
    attachment: bill.attachmentName
      ? { name: bill.attachmentName, type: bill.attachmentType, size: bill.attachmentSize }
      : null,
    createdAt: bill.createdAt.toISOString(),
    lines: bill.lines.map((l) => ({
      id: l.id,
      inventoryItemId: l.inventoryItemId,
      itemName: l.itemName,
      quantity: l.quantity,
      unit: l.unit,
      unitCost: l.unitCost,
      amount: l.amount,
      vatEnabled: l.vatEnabled,
      discountType: l.discountType,
      discountValue: l.discountValue,
      scheme: !!l.scheme,
    })),
    ...(vendor ? { vendor } : {}),
  }
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const vendorId = searchParams.get('vendorId')
    const paymentStatus = searchParams.get('paymentStatus')

    const bills = await db.purchaseBill.findMany({
      where: {
        propertyId,
        ...(vendorId ? { vendorId } : {}),
        ...(paymentStatus ? { paymentStatus } : {}),
      },
      include: { lines: true },
      orderBy: [{ billDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    })

    const snapshots = await vendorSnapshots(
      propertyId,
      [...new Set(bills.map((b) => b.vendorId))],
    )

    const result = bills.map((b) => shapeBill(b as BillShapeCore, snapshots.get(b.vendorId) ?? null))
    return cachedJson({ bills: result }, request, { tier: 'medium' })
  } catch (error) {
    console.error('Purchase bills GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch purchase bills', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await request.json()
    const {
      vendorId, invoiceNumber, billDate, mitiBS, fiscalYear, receivedBy,
      purchaseDate, purchaseMitiBS,
      paymentStatus, paymentMethod, paymentMode,
      store, department,
      withContract, contractId,
      overallDiscountType, overallDiscountValue,
      notes, lines, attachment,
    } = body as {
      vendorId?: string; invoiceNumber?: string; billDate?: string
      mitiBS?: string; fiscalYear?: string; receivedBy?: string
      purchaseDate?: string; purchaseMitiBS?: string
      paymentStatus?: string; paymentMethod?: string; paymentMode?: string
      store?: string; department?: string
      withContract?: boolean; contractId?: string | null
      overallDiscountType?: 'amount' | 'percent'; overallDiscountValue?: number
      notes?: string
      lines?: BillLineInput[]
      attachment?: AttachmentInput | null
    }

    if (!vendorId) {
      return cachedError('vendorId is required', 400)
    }
    if (!invoiceNumber || !invoiceNumber.trim()) {
      return cachedError('Vendor invoice / bill no. is required', 400)
    }
    if (!fiscalYear || !fiscalYear.trim()) {
      return cachedError('Fiscal year is required', 400)
    }
    // empty (not-yet-filled) entry lines are ignored — only lines with an
    // item selected are saved
    const filledLines = (lines ?? []).filter((l) => l && l.inventoryItemId)
    if (filledLines.length === 0) {
      return cachedError('At least one item line is required', 400)
    }
    for (const l of filledLines) {
      if (!(Number(l.quantity) > 0) || Number(l.unitCost) < 0) {
        return cachedError('Every line needs a quantity greater than 0', 400)
      }
    }

    // Attachment — ≤ 1 MB, base64 data URL
    let attachmentOk: { name: string; type: string; size: number; data: string } | null = null
    if (attachment && attachment.data) {
      const data = String(attachment.data)
      if (!data.startsWith('data:')) {
        return cachedError('Attachment must be a base64 data URL', 400)
      }
      const base64 = data.slice(data.indexOf(',') + 1)
      const approxBytes = Math.floor(base64.length * 3 / 4)
      if (approxBytes > MAX_ATTACHMENT_BYTES) {
        return cachedError('Attachment exceeds the 1 MB limit', 400)
      }
      attachmentOk = {
        name: (attachment.name ?? 'attachment').slice(0, 120),
        type: attachment.type ?? 'application/octet-stream',
        size: attachment.size ?? approxBytes,
        data,
      }
    }

    const propertyId = await resolvePropertyId(request)

    // Vendor must exist in this property
    const vendor = await db.vendor.findFirst({ where: { id: vendorId, propertyId } })
    if (!vendor) {
      return cachedError('Vendor not found', 404)
    }

    // Contract (MOU) — must belong to the same vendor when used
    if (withContract && contractId) {
      const contract = await db.vendorContract.findFirst({
        where: { id: contractId, propertyId, vendorId },
      })
      if (!contract) {
        return cachedError('Selected contract was not found for this vendor', 400)
      }
    }

    // Resolve every line's inventory item (name + unit are snapshotted onto
    // the bill line so historical bills never drift when items are renamed)
    const itemIds = [...new Set(filledLines.map((l) => l.inventoryItemId))]
    const items = await db.inventoryItem.findMany({
      where: { id: { in: itemIds }, propertyId },
      select: { id: true, name: true, unit: true, unitCost: true },
    })
    const itemById = new Map(items.map((i) => [i.id, i]))
    for (const l of filledLines) {
      if (!itemById.has(l.inventoryItemId)) {
        return cachedError(`Inventory item "${l.inventoryItemId}" not found`, 400)
      }
    }

    const normalizedFy = normalizeFiscalYear(fiscalYear)
    const billNumber = await generateBillNumber(propertyId, normalizedFy)

    // ── Totals are computed authoritatively server-side (VAT 13% model) ──
    const computedLines = filledLines.map((l) => {
      const item = itemById.get(l.inventoryItemId)!
      const qty = Number(l.quantity)
      const cost = Number(l.unitCost)
      const gross = qty * cost
      const dType = l.discountType === 'percent' ? 'percent' : 'amount'
      const dVal = Math.max(0, Number(l.discountValue) || 0)
      const lineDiscount = Math.min(
        gross,
        dType === 'percent' ? (gross * dVal) / 100 : dVal,
      )
      return {
        item, qty, cost, gross,
        discountType: dType,
        discountValue: dVal,
        discountAmount: round2(lineDiscount),
        net: round2(gross - lineDiscount),
        vatEnabled: !!l.vatEnabled,
        // scheme flag + unit override (falls back to the item's unit)
        scheme: !!l.scheme,
        unitOverride: l.unit?.trim() || '',
      }
    })

    const subtotal = round2(computedLines.reduce((s, l) => s + l.net, 0))
    const nonTaxable = round2(
      computedLines.filter((l) => !l.vatEnabled).reduce((s, l) => s + l.net, 0),
    )
    const taxable = round2(
      computedLines.filter((l) => l.vatEnabled).reduce((s, l) => s + l.net, 0),
    )
    const vatAmount = round2(taxable * VAT_RATE)

    const odType = overallDiscountType === 'percent' ? 'percent' : 'amount'
    const odVal = Math.max(0, Number(overallDiscountValue) || 0)
    const overallDiscount = Math.min(
      subtotal + vatAmount,
      round2(odType === 'percent' ? (subtotal * odVal) / 100 : odVal),
    )
    const totalAmount = Math.max(0, round2(nonTaxable + taxable + vatAmount - overallDiscount))

    const resolvedPaymentMode = (paymentMode ?? paymentMethod)?.trim() || null

    // The whole posting runs as ONE atomic transaction wrapped in
    // healAndRetry — on the production Supabase DB a drifted column type
    // (SQLSTATE 22P03, observed on StockMovement.quantity: numeric vs the
    // schema's double precision) kills the binary bind and every purchase
    // save dies. The heal repairs the drifted column type, then the FULL
    // transaction re-runs; safe because $transaction is atomic — a failed
    // attempt persists nothing, so the retry starts from a clean slate.
    const bill = await healAndRetry(
      () => db.$transaction(async (tx) => {
      const created = await tx.purchaseBill.create({
        data: {
          propertyId,
          billNumber,
          invoiceNumber: invoiceNumber?.trim() || null,
          vendorId,
          vendorName: vendor.name,
          billDate: billDate ? new Date(billDate) : new Date(),
          // purchase date (goods actually bought) — defaults to the bill date
          purchaseDate: purchaseDate
            ? new Date(purchaseDate)
            : billDate
              ? new Date(billDate)
              : new Date(),
          purchaseMitiBS: purchaseMitiBS?.trim() || mitiBS?.trim() || null,
          fiscalYear: normalizedFy,
          mitiBS: mitiBS?.trim() || null,
          subtotal,
          discountAmount: overallDiscount,
          discountType: odType,
          discountValue: odVal,
          nonTaxableAmount: nonTaxable,
          taxableAmount: taxable,
          taxAmount: vatAmount,
          totalAmount,
          paymentStatus: ['paid', 'unpaid', 'partial'].includes(paymentStatus ?? '')
            ? paymentStatus
            : 'paid',
          paymentMethod: resolvedPaymentMode,
          receivedBy: receivedBy?.trim() || null,
          store: store?.trim() || null,
          department: department?.trim() || null,
          notes: notes?.trim() || null,
          status: 'posted',
          withContract: !!withContract,
          contractId: withContract && contractId ? contractId : null,
          ...(attachmentOk
            ? {
                attachmentName: attachmentOk.name,
                attachmentType: attachmentOk.type,
                attachmentSize: attachmentOk.size,
                attachmentData: attachmentOk.data,
              }
            : {}),
          lines: {
            create: computedLines.map((l) => ({
              propertyId,
              inventoryItemId: l.item.id,
              itemName: l.item.name,
              quantity: l.qty,
              unit: l.unitOverride || l.item.unit,
              unitCost: l.cost,
              amount: l.net,
              vatEnabled: l.vatEnabled,
              discountType: l.discountType,
              discountValue: l.discountValue,
              scheme: l.scheme,
            })),
          },
        },
        include: { lines: true },
      })

      // Stock in + ledger movement for every line — the purchase is
      // connected to stock, the movement history and the material report.
      for (const l of computedLines) {
        await tx.inventoryItem.update({
          where: { id: l.item.id },
          data: { currentStock: { increment: l.qty } },
        })
        await tx.stockMovement.create({
          data: {
            propertyId,
            inventoryItemId: l.item.id,
            type: 'purchase',
            quantity: l.qty,
            reference: billNumber,
            notes: `Direct purchase ${billNumber} from ${vendor.name}`,
          },
        })
        // keep the item's unit cost aligned with the latest purchase price
        if (l.cost > 0) {
          await tx.inventoryItem.update({
            where: { id: l.item.id },
            data: { unitCost: l.cost },
          }).catch(() => { /* non-fatal */ })
        }
      }

      // Vendor stats — feeds "Last Order" / "Orders" columns
      await tx.vendor.update({
        where: { id: vendorId },
        data: {
          lastOrderDate: new Date(),
          totalOrders: { increment: 1 },
        },
      }).catch(() => { /* non-fatal */ })

      return created
    }),
      ['PurchaseBill', 'PurchaseBillLine', 'InventoryItem', 'StockMovement', 'Vendor'],
    )

    afterMutation('inventory')
    broadcastEvent('purchase-bill:created', { id: bill.id, billNumber: bill.billNumber, totalAmount })

    // a manual "next number" override (Inventory Settings) was used for this
    // bill — consume it so the following bill does not reuse the number
    await consumePurchaseNumberOverride(propertyId)

    // Auto-post to accounting (DR Inventory asset + input VAT, CR
    // Accounts Payable) — only when a department / branch is filled, so
    // the voucher is attributable to that department's purchase movement
    if (department && department.trim()) {
      postPurchaseOrder({
        poId: bill.id,
        poNumber: bill.billNumber,
        vendorName: vendor.name,
        totalAmount,
        vatAmount,
        docLabel: 'Purchase Bill',
        refPrefix: 'PB',
        postedBy: receivedBy || 'System',
        department: department.trim(),
        propertyId,
      }).catch(err => console.error('[auto-post] purchase bill posting failed:', err))
    }

    const snapshots = await vendorSnapshots(propertyId, [vendorId])
    const shaped = shapeBill(bill as BillShapeCore, snapshots.get(vendorId) ?? null)

    return NextResponse.json({ bill: shaped }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    console.error('Purchase bill POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to save purchase bill', 500, msg.substring(0, 300))
  }
}
