/**
 * Shared auto-posting engine for hospitality ERP.
 *
 * This module is called FROM other API routes (folio, POS, payroll, events, night audit)
 * to automatically create journal entries when business transactions occur.
 *
 * All entries are created in 'posted' status (auto-posted).
 * Errors are logged but never block the source transaction (fire-and-forget with logging).
 */

import { db } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { ensureChartOfAccounts } from '@/lib/accounting/chart-of-accounts'

// ─── Account Code Constants ─────────────────────────────────────
const ACCT = {
  CASH: '1000',
  CASH_SAFE: '1010',
  BANK_NABIL: '1100',
  BANK_NIC_ASIA: '1101',
  ACCOUNTS_RECEIVABLE: '1200',
  CITY_LEDGER_RECEIVABLE: '1201',
  CARD_RECEIVABLE: '1210',
  OTA_RECEIVABLE: '1220',
  ACCOUNTS_PAYABLE: '2000',
  VAT_PAYABLE: '2020',
  INCOME_TAX_PAYABLE: '2030',
  ADVANCE_DEPOSITS: '2050',
  DEFERRED_REVENUE: '2060',
  OWNER_CAPITAL: '3000',
  RETAINED_EARNINGS: '3010',
  ROOM_REVENUE: '4000',
  ROOM_REVENUE_CORPORATE: '4010',
  FB_RESTAURANT: '4020',
  FB_BAR: '4030',
  FB_ROOM_SERVICE: '4040',
  EVENTS_REVENUE: '4050',
  SPA_REVENUE: '4060',
  LAUNDRY_REVENUE: '4070',
  BUSINESS_CENTER_REVENUE: '4080',
  GIFT_SHOP_REVENUE: '4090',
  OTHER_REVENUE: '4100',
  COMMISSION_INCOME: '4110',
  INTEREST_INCOME: '4120',
  SALARY_WAGES: '5000',
  OVERTIME_PAY: '5010',
  EMPLOYEE_BENEFITS: '5020',
  TRAINING_EXPENSES: '5030',
  INVENTORY_FNb: '1400',
  INVENTORY_BAR: '1410',
  FB_COGS: '5100',
  LAUNDRY_EXPENSES: '5110',
  GIFT_SHOP_COGS: '5120',
  UTILITIES_ELECTRICITY: '5200',
  UTILITIES_WATER: '5201',
  UTILITIES_INTERNET: '5202',
  UTILITIES_GAS: '5203',
  REPAIRS_MAINTENANCE: '5300',
  HK_SUPPLIES_EXPENSE: '5310',
  MARKETING_ADVERTISING: '5400',
  DEPRECIATION_EXPENSE: '5500',
  IMPAIRMENT_LOSS: '5510',
  ACCUMULATED_DEPRECIATION: '1600',
  INSURANCE_EXPENSE: '5600',
  OFFICE_PRINTING: '5700',
  TRAVEL_ENTERTAINMENT: '5800',
  BANK_CHARGES: '5900',
  MISCELLANEOUS_EXPENSE: '5999',
  INCOME_SUMMARY: '3900', // virtual account for period close
} as const

interface JournalLineInput {
  accountId: string
  debit: number
  credit: number
  narration?: string
}

/** Result of an auto-post attempt (backfills use entryId for linking). */
interface PostResult {
  success: boolean
  entryId?: string
  error?: string
}

async function findAccountByCode(code: string, propertyId?: string) {
  // NOTE: LedgerAccount.code is unique *per property* (compound
  // @@unique([code, propertyId])), so findUnique({ where: { code } })
  // throws a PrismaClientValidationError at runtime — which silently
  // skipped EVERY auto-posted journal entry. findFirst is the safe lookup.
  // When the caller's propertyId is known, scope the lookup so we never
  // resolve an account from a different property's chart of accounts.
  const lookup = () =>
    db.ledgerAccount.findFirst({ where: { code, ...(propertyId ? { propertyId } : {}) } })

  let account = await lookup()

  // Self-healing: a property that never ran the accounting setup has no
  // chart of accounts, which used to skip EVERY journal (POS room charges,
  // room revenue…). Seed the missing chart once and retry the lookup.
  if (!account && propertyId) {
    await ensureChartOfAccounts(propertyId)
    account = await lookup()
  }

  return account
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * Create a journal entry directly (not via HTTP). Fire-and-forget with error logging.
 */
async function createJournalEntry(params: {
  date?: Date
  description: string
  reference?: string | null
  sourceModule: string
  sourceId?: string | null
  createdBy: string
  propertyId?: string
  lines: JournalLineInput[]
}): Promise<PostResult> {
  try {
    const { lines, ...rest } = params

    // Validate accounts exist and are active
    const accountIds = [...new Set(lines.map(l => l.accountId))]
    const accounts = await db.ledgerAccount.findMany({
      where: { id: { in: accountIds } },
      select: { id: true, active: true, propertyId: true },
    })
    const accountMap = new Map(accounts.map(a => [a.id, a]))
    for (const aid of accountIds) {
      if (!accountMap.has(aid)) {
        console.warn(`[AutoPost] Account ${aid} not found, skipping entry: ${rest.description}`)
        return { success: false, error: `Account ${aid} not found` }
      }
      if (!accountMap.get(aid)!.active) {
        console.warn(`[AutoPost] Account ${aid} is inactive, skipping entry: ${rest.description}`)
        return { success: false, error: `Account ${aid} is inactive` }
      }
    }

    // Derive propertyId from the caller (preferred — it knows the active
    // property) or fall back to the accounts themselves.
    // CRITICAL: JournalEntry/JournalEntryLine default propertyId is 'prop-001',
    // but the seeded property id is 'prop-1' (and other deployments may differ).
    // Relying on the schema default causes a silent FK violation (P2003) that
    // skips EVERY auto-posted journal. Using the account's propertyId makes
    // the entry land on the same property as its accounts — always valid.
    const propertyId = rest.propertyId || accounts[0]?.propertyId
    if (!propertyId) {
      console.warn(`[AutoPost] Could not derive propertyId from accounts, skipping entry: ${rest.description}`)
      return { success: false, error: 'No propertyId on accounts' }
    }

    // Validate balance (tolerance 0.01)
    const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0))
    const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0))
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      console.warn(`[AutoPost] Unbalanced entry: DR=${totalDebit} CR=${totalCredit} — ${rest.description}`)
      return { success: false, error: `Unbalanced: DR=${totalDebit} CR=${totalCredit}` }
    }

    const entry = await db.journalEntry.create({
      data: {
        date: params.date || new Date(),
        description: rest.description,
        reference: rest.reference || null,
        status: 'posted',
        sourceModule: rest.sourceModule,
        sourceId: rest.sourceId || null,
        createdBy: rest.createdBy,
        postedBy: rest.createdBy,
        postedAt: new Date(),
        propertyId,
        lines: { create: lines.map(l => ({ ...l, propertyId })) },
      },
    })

    afterMutation('accounting')
    broadcastEvent('journal_entry:auto_posted', {
      module: rest.sourceModule,
      entryId: entry.id,
    })

    return { success: true, entryId: entry.id }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error(`[AutoPost] Failed to create entry: ${msg}`)
    return { success: false, error: msg }
  }
}

// ═══════════════════════════════════════════════════════════════
// PUBLIC API — one function per source module
// ═══════════════════════════════════════════════════════════════

/**
 * Auto-post a room revenue charge from folio transaction.
 * Called when a FolioTransaction with type='room' is created.
 */
export async function postRoomRevenue(params: {
  folioId: string
  reservationId?: string
  guestName: string
  amount: number
  taxAmount: number
  description?: string
  postedBy: string
  propertyId?: string
}): Promise<PostResult> {
  const { folioId, reservationId, guestName, amount, taxAmount, description, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)
  const total = round2(netAmount + tax)

  try {
    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    const revAcct = await findAccountByCode(ACCT.ROOM_REVENUE, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!arAcct || !revAcct) {
      console.warn('[AutoPost] Missing AR or Room Revenue accounts, skipping room revenue post')
      return { success: false, error: 'Missing AR or Room Revenue accounts' }
    }

    const lines: JournalLineInput[] = [
      { accountId: arAcct.id, debit: total, credit: 0, narration: `Room charge — ${guestName}` },
      { accountId: revAcct.id, debit: 0, credit: netAmount, narration: description || `Room revenue — ${guestName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: 'VAT on room revenue' })
    }

    return createJournalEntry({
      description: `Room Revenue — ${guestName}`,
      reference: `FOLIO-${folioId.slice(0, 8)}`,
      sourceModule: 'front_desk',
      sourceId: folioId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postRoomRevenue error:', error)
    return { success: false }
  }
}

/**
 * Auto-post F&B or other outlet charge to folio.
 * Called when a FolioTransaction with type in ['f_and_b', 'laundry', 'spa', 'phone', 'minibar', 'business_center', 'miscellaneous'] is created.
 */
export async function postFolioCharge(params: {
  folioId: string
  guestName: string
  transactionType: string
  amount: number
  taxAmount: number
  description?: string
  outlet?: string | null
  postedBy: string
  propertyId?: string
}): Promise<PostResult> {
  const { folioId, guestName, transactionType, amount, taxAmount, description, outlet, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)
  const total = round2(netAmount + tax)

  try {
    // Map transaction type to revenue account code
    let revenueCode: string = ACCT.OTHER_REVENUE
    if (transactionType === 'f_and_b') {
      // Try to determine specific F&B account based on outlet
      const outletLower = (outlet || '').toLowerCase()
      if (outletLower.includes('bar') || outletLower.includes('lounge')) revenueCode = ACCT.FB_BAR
      else if (outletLower.includes('room service') || outletLower.includes('in-room')) revenueCode = ACCT.FB_ROOM_SERVICE
      else revenueCode = ACCT.FB_RESTAURANT
    } else if (transactionType === 'laundry') revenueCode = ACCT.LAUNDRY_REVENUE
    else if (transactionType === 'spa') revenueCode = ACCT.SPA_REVENUE
    else if (transactionType === 'business_center') revenueCode = ACCT.BUSINESS_CENTER_REVENUE

    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    const revAcct = await findAccountByCode(revenueCode, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!arAcct || !revAcct) {
      console.warn(`[AutoPost] Missing accounts for ${transactionType}, skipping`)
      return { success: false, error: `Missing accounts for ${transactionType}` }
    }

    const lines: JournalLineInput[] = [
      { accountId: arAcct.id, debit: total, credit: 0, narration: `${transactionType} — ${guestName}` },
      { accountId: revAcct.id, debit: 0, credit: netAmount, narration: description || `${transactionType} revenue — ${guestName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: `VAT on ${transactionType}` })
    }

    return createJournalEntry({
      description: `${transactionType} — ${guestName}`,
      reference: `FOLIO-${folioId.slice(0, 8)}`,
      sourceModule: 'front_desk',
      sourceId: folioId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postFolioCharge error:', error)
    return { success: false }
  }
}

/**
 * Auto-post folio settlement (checkout payment).
 * DR Cash/Bank, CR Accounts Receivable.
 */
export async function postFolioSettlement(params: {
  folioId: string
  guestName: string
  paymentMethod: string
  amount: number
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { folioId, guestName, paymentMethod, amount, postedBy, propertyId } = params
  const total = round2(amount)
  if (total <= 0) return

  try {
    // Determine debit account based on payment method
    let debitAccountCode: string = ACCT.CASH
    if (['visa', 'mastercard', 'amex'].includes(paymentMethod.toLowerCase())) {
      debitAccountCode = ACCT.CARD_RECEIVABLE
    } else if (paymentMethod === 'bank_transfer') {
      debitAccountCode = ACCT.BANK_NABIL
    } else if (paymentMethod === 'city_ledger') {
      debitAccountCode = ACCT.CITY_LEDGER_RECEIVABLE
    }

    const debitAcct = await findAccountByCode(debitAccountCode, propertyId)
    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)

    if (!debitAcct || !arAcct) {
      console.warn('[AutoPost] Missing accounts for folio settlement, skipping')
      return
    }

    await createJournalEntry({
      description: `Folio Settlement — ${guestName} (${paymentMethod})`,
      reference: `FOLIO-SETTLE-${folioId.slice(0, 8)}`,
      sourceModule: 'front_desk',
      sourceId: folioId,
      createdBy: postedBy,
      propertyId,
      lines: [
        { accountId: debitAcct.id, debit: total, credit: 0, narration: `Payment received — ${guestName} via ${paymentMethod}` },
        { accountId: arAcct.id, debit: 0, credit: total, narration: `AR settlement — ${guestName}` },
      ],
    })
  } catch (error) {
    console.error('[AutoPost] postFolioSettlement error:', error)
  }
}

/**
 * Auto-post POS revenue when order is closed/paid.
 */
export async function postPosRevenue(params: {
  orderId: string
  outletName: string
  outletCode?: string
  amount: number
  taxAmount: number
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { orderId, outletName, outletCode, amount, taxAmount, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)
  const total = round2(netAmount + tax)

  try {
    // Determine revenue account based on outlet code
    let revenueCode: string = ACCT.FB_RESTAURANT
    const code = (outletCode || outletName || '').toLowerCase()
    if (code.includes('bar') || code.includes('lounge')) revenueCode = ACCT.FB_BAR
    else if (code.includes('spa')) revenueCode = ACCT.SPA_REVENUE
    else if (code.includes('laundry')) revenueCode = ACCT.LAUNDRY_REVENUE
    else if (code.includes('business') || code.includes('bc')) revenueCode = ACCT.BUSINESS_CENTER_REVENUE
    else if (code.includes('gift') || code.includes('shop')) revenueCode = ACCT.GIFT_SHOP_REVENUE

    const cashAcct = await findAccountByCode(ACCT.CASH, propertyId)
    const revAcct = await findAccountByCode(revenueCode, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!cashAcct || !revAcct) {
      console.warn('[AutoPost] Missing accounts for POS revenue, skipping')
      return
    }

    const lines: JournalLineInput[] = [
      { accountId: cashAcct.id, debit: total, credit: 0, narration: `F&B sale — ${outletName}` },
      { accountId: revAcct.id, debit: 0, credit: netAmount, narration: `F&B revenue — ${outletName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: `VAT on F&B — ${outletName}` })
    }

    await createJournalEntry({
      description: `POS Revenue — ${outletName}`,
      reference: `POS-${orderId.slice(0, 8)}`,
      sourceModule: 'pos',
      sourceId: orderId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPosRevenue error:', error)
  }
}

/**
 * Auto-post payroll when payroll is processed.
 * DR Salary & Wages, DR Overtime, CR Cash/Bank, CR Tax Payable.
 */
export async function postPayroll(params: {
  employeeName: string
  department: string
  grossPay: number
  deductions: number
  netPay: number
  month: string
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { employeeName, department, grossPay, deductions, netPay, month, postedBy, propertyId } = params
  const gross = round2(grossPay)
  const deduct = round2(deductions)
  const net = round2(netPay)

  try {
    const salaryAcct = await findAccountByCode(ACCT.SALARY_WAGES, propertyId)
    const cashAcct = await findAccountByCode(ACCT.BANK_NABIL, propertyId)
    const taxAcct = await findAccountByCode(ACCT.INCOME_TAX_PAYABLE, propertyId)

    if (!salaryAcct || !cashAcct) {
      console.warn('[AutoPost] Missing salary or bank accounts, skipping payroll post')
      return
    }

    const lines: JournalLineInput[] = [
      { accountId: salaryAcct.id, debit: gross, credit: 0, narration: `Salary — ${employeeName} (${month})` },
      { accountId: cashAcct.id, debit: 0, credit: net, narration: `Net pay — ${employeeName}` },
    ]
    if (deduct > 0 && taxAcct) {
      lines.push({ accountId: taxAcct.id, debit: 0, credit: deduct, narration: `Tax deductions — ${employeeName}` })
    } else if (deduct > 0 && !taxAcct) {
      // No tax account, credit cash for full gross
      lines[1] = { ...lines[1], credit: gross }
    }

    await createJournalEntry({
      description: `Payroll — ${employeeName} (${month})`,
      reference: `PAYROLL-${month}`,
      sourceModule: 'payroll',
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPayroll error:', error)
  }
}

/**
 * Consolidated payroll-run journal — ONE entry per month instead of one per
 * employee, with statutory deductions split into their own payable accounts:
 *
 *   DR 5000 Salaries & Wages        (base + allowances)
 *   DR 5010 Overtime Pay            (approved OT total)
 *      CR 1100 Bank                 (net payout)
 *      CR 2030 Income Tax Payable   (monthly TDS, Sec 88)
 *      CR 2040 Staff Deductions Payable (EPF/SSF employee + CIT + insurance + misc)
 *
 * Idempotent: a run reference (PAYROLL-RUN-<month>) is only posted once.
 */
export async function postPayrollRun(params: {
  month: string
  postedBy: string
  propertyId?: string
  totals: {
    grossPay: number          // base + variable pay (excludes overtime)
    overtime: number          // approved OT total
    tds: number               // income tax withheld
    otherDeductions: number   // EPF/SSF/CIT/insurance/misc employee deductions
    netPay: number
    employeeCount: number
  }
}): Promise<{ posted: boolean; entryId?: string; reason?: string }> {
  const { month, postedBy, propertyId, totals } = params
  const gross = round2(totals.grossPay)
  const ot = round2(totals.overtime)
  const tds = round2(totals.tds)
  const otherDed = round2(totals.otherDeductions)
  const net = round2(totals.netPay)

  const reference = `PAYROLL-RUN-${month}`
  try {
    // Idempotency — skip if this run was already posted
    const existing = await db.journalEntry.findFirst({
      where: { sourceModule: 'payroll', reference, ...(propertyId ? { propertyId } : {}) },
      select: { id: true },
    })
    if (existing) {
      return { posted: false, reason: 'already-posted', entryId: existing.id }
    }

    const salaryAcct = await findAccountByCode(ACCT.SALARY_WAGES, propertyId)
    const otAcct = await findAccountByCode(ACCT.OVERTIME_PAY, propertyId)
    const bankAcct = await findAccountByCode(ACCT.BANK_NABIL, propertyId)
    const tdsAcct = await findAccountByCode(ACCT.INCOME_TAX_PAYABLE, propertyId)
    const dedAcct = await findAccountByCode('2040', propertyId)

    if (!salaryAcct || !bankAcct) {
      return { posted: false, reason: 'missing-accounts' }
    }

    const lines: JournalLineInput[] = [
      { accountId: salaryAcct.id, debit: gross, credit: 0, narration: `Salaries & allowances — ${totals.employeeCount} employees (${month})` },
    ]
    if (ot > 0 && otAcct) {
      lines.push({ accountId: otAcct.id, debit: ot, credit: 0, narration: `Overtime (${month})` })
    }
    lines.push({ accountId: bankAcct.id, debit: 0, credit: net, narration: `Net payroll payout (${month})` })
    if (tds > 0 && tdsAcct) {
      lines.push({ accountId: tdsAcct.id, debit: 0, credit: tds, narration: `Income tax (TDS) withheld (${month})` })
    }
    if (otherDed > 0 && dedAcct) {
      lines.push({ accountId: dedAcct.id, debit: 0, credit: otherDed, narration: `EPF/SSF/CIT/insurance deductions (${month})` })
    }

    const entry = await createJournalEntry({
      description: `Payroll run — ${month} (${totals.employeeCount} employees)`,
      reference,
      sourceModule: 'payroll',
      createdBy: postedBy,
      propertyId,
      lines,
    })

    if (!entry.success) {
      return { posted: false, reason: entry.error ?? 'post-failed' }
    }
    return { posted: true, entryId: entry.entryId }
  } catch (error) {
    console.error('[AutoPost] postPayrollRun error:', error)
    return { posted: false, reason: 'error' }
  }
}

/**
 * Consolidated monthly depreciation journal (idempotent by DEP-<period>):
 *   DR 5500 Depreciation Expense / CR 1600 Accumulated Depreciation
 * (Falls back to account-code lookup; skipped if accounts are missing.)
 */
export async function postDepreciationRun(params: {
  period: string // YYYY-MM
  totalDepreciation: number
  assetCount: number
  postedBy: string
  propertyId?: string
}): Promise<{ posted: boolean; entryId?: string; reason?: string }> {
  const { period, postedBy, propertyId } = params
  const amount = round2(params.totalDepreciation)
  if (amount <= 0) return { posted: false, reason: 'zero-amount' }

  const reference = `DEP-${period}`
  try {
    const existing = await db.journalEntry.findFirst({
      where: { sourceModule: 'fixed_assets', reference, ...(propertyId ? { propertyId } : {}) },
      select: { id: true },
    })
    if (existing) return { posted: false, reason: 'already-posted', entryId: existing.id }

    const depAcct = await findAccountByCode('5500', propertyId)
    const accumAcct = await findAccountByCode('1600', propertyId)
    if (!depAcct || !accumAcct) return { posted: false, reason: 'missing-accounts' }

    const entry = await createJournalEntry({
      description: `Depreciation run — ${period} (${params.assetCount} assets)`,
      reference,
      sourceModule: 'fixed_assets',
      createdBy: postedBy,
      propertyId,
      lines: [
        { accountId: depAcct.id, debit: amount, credit: 0, narration: `Depreciation expense (${period})` },
        { accountId: accumAcct.id, debit: 0, credit: amount, narration: `Accumulated depreciation (${period})` },
      ],
    })
    if (!entry.success) return { posted: false, reason: entry.error ?? 'post-failed' }
    return { posted: true, entryId: entry.entryId }
  } catch (error) {
    console.error('[AutoPost] postDepreciationRun error:', error)
    return { posted: false, reason: 'error' }
  }
}

/**
 * Auto-post a working-condition impairment write-down for a fixed asset.
 *
 * Fired when an asset's condition is downgraded (e.g. good → damaged) with a
 * valuation impact. Posts a balanced journal:
 *   DR 5510 Impairment Loss      (expense)
 *   CR 1600 Accumulated Depreciation (contra-asset carrying the write-down)
 *
 * Idempotent by reference (IMP-<logId>) so replayed condition updates never
 * double-post. Returns entryId for linking back onto the condition log row.
 */
export async function postAssetImpairment(params: {
  logId: string // AssetConditionLog id — makes the reference unique
  assetId: string
  assetName: string
  fromCondition: string
  toCondition: string
  impairmentAmount: number
  postedBy: string
  propertyId?: string
}): Promise<{ posted: boolean; entryId?: string; reason?: string }> {
  const { logId, assetId, assetName, fromCondition, toCondition, postedBy, propertyId } = params
  const amount = round2(params.impairmentAmount)
  if (amount <= 0) return { posted: false, reason: 'zero-amount' }

  const reference = `IMP-${logId}`
  try {
    // Idempotency guard — never post the same impairment twice
    const existing = await db.journalEntry.findFirst({
      where: { sourceModule: 'fixed_assets', reference, ...(propertyId ? { propertyId } : {}) },
      select: { id: true },
    })
    if (existing) return { posted: false, reason: 'already-posted', entryId: existing.id }

    const impAcct = await findAccountByCode(ACCT.IMPAIRMENT_LOSS, propertyId)
    const accumAcct = await findAccountByCode(ACCT.ACCUMULATED_DEPRECIATION, propertyId)
    if (!impAcct || !accumAcct) return { posted: false, reason: 'missing-accounts' }

    const entry = await createJournalEntry({
      description: `Impairment — ${assetName} (${fromCondition} → ${toCondition})`,
      reference,
      sourceModule: 'fixed_assets',
      sourceId: assetId,
      createdBy: postedBy,
      propertyId,
      lines: [
        { accountId: impAcct.id, debit: amount, credit: 0, narration: `Impairment loss on ${assetName} — condition downgrade` },
        { accountId: accumAcct.id, debit: 0, credit: amount, narration: `Carrying value reduction — condition ${fromCondition} → ${toCondition}` },
      ],
    })
    if (!entry.success) return { posted: false, reason: entry.error ?? 'post-failed' }
    return { posted: true, entryId: entry.entryId }
  } catch (error) {
    console.error('[AutoPost] postAssetImpairment error:', error)
    return { posted: false, reason: 'error' }
  }
}

/**
 * Auto-post night audit revenue summary.
 */
export async function postNightAuditSummary(params: {
  roomRevenue: number
  fbRevenue: number
  otherRevenue: number
  taxCollected: number
  businessDate?: string
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { roomRevenue, fbRevenue, otherRevenue, taxCollected, businessDate, postedBy, propertyId } = params
  const room = round2(roomRevenue)
  const fb = round2(fbRevenue)
  const other = round2(otherRevenue)
  const tax = round2(taxCollected)
  const totalRevenue = round2(room + fb + other)

  if (totalRevenue === 0 && tax === 0) return

  try {
    const cashAcct = await findAccountByCode(ACCT.CASH, propertyId)
    const roomAcct = await findAccountByCode(ACCT.ROOM_REVENUE, propertyId)
    const fbAcct = await findAccountByCode(ACCT.FB_RESTAURANT, propertyId)
    const otherAcct = await findAccountByCode(ACCT.OTHER_REVENUE, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!cashAcct || !roomAcct) {
      console.warn('[AutoPost] Missing accounts for night audit, skipping')
      return
    }

    const lines: JournalLineInput[] = [
      { accountId: cashAcct.id, debit: totalRevenue + tax, credit: 0, narration: 'Night audit — total daily revenue' },
    ]
    if (room > 0) lines.push({ accountId: roomAcct.id, debit: 0, credit: room, narration: 'Night audit — room revenue' })
    if (fb > 0 && fbAcct) lines.push({ accountId: fbAcct.id, debit: 0, credit: fb, narration: 'Night audit — F&B revenue' })
    if (other > 0 && otherAcct) lines.push({ accountId: otherAcct.id, debit: 0, credit: other, narration: 'Night audit — other revenue' })
    if (tax > 0 && vatAcct) lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: 'Night audit — VAT collected' })

    const dateStr = businessDate || new Date().toISOString().slice(0, 10)
    await createJournalEntry({
      description: `Night Audit Summary — ${dateStr}`,
      reference: `NA-${dateStr}`,
      sourceModule: 'night_audit',
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postNightAuditSummary error:', error)
  }
}

/**
 * Auto-post events/banquet revenue.
 */
export async function postEventsRevenue(params: {
  eventId: string
  eventName: string
  amount: number
  taxAmount: number
  postedBy: string
  propertyId?: string
}): Promise<PostResult | undefined> {
  const { eventId, eventName, amount, taxAmount, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)
  const total = round2(netAmount + tax)

  try {
    // Idempotency (user request: reliable banquet ↔ Accounting link) — a
    // confirmed event posts its contract value ONCE. Re-confirmations,
    // repeated BEO saves or backfills never double-book the receivable.
    const reference = `EVENT-${eventId.slice(0, 8)}`
    const alreadyPosted = await db.journalEntry.findFirst({
      where: { reference, sourceModule: 'events', sourceId: eventId },
      select: { id: true },
    })
    if (alreadyPosted) {
      return { success: true, entryId: alreadyPosted.id, error: 'already-posted' }
    }

    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    const eventsAcct = await findAccountByCode(ACCT.EVENTS_REVENUE, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!arAcct || !eventsAcct) {
      console.warn('[AutoPost] Missing accounts for events revenue, skipping')
      return
    }

    const lines: JournalLineInput[] = [
      { accountId: arAcct.id, debit: total, credit: 0, narration: `Event — ${eventName}` },
      { accountId: eventsAcct.id, debit: 0, credit: netAmount, narration: `Events revenue — ${eventName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: `VAT on events — ${eventName}` })
    }

    await createJournalEntry({
      description: `Events Revenue — ${eventName}`,
      reference,
      sourceModule: 'events',
      sourceId: eventId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postEventsRevenue error:', error)
  }
}

/**
 * Auto-post an event/banquet DEPOSIT payment.
 * The BEO confirmation books the full contract value against Accounts
 * Receivable (postEventsRevenue); a deposit receipt then settles part of
 * that receivable in cash — DR Cash on Hand, CR Accounts Receivable.
 */
export async function postEventDeposit(params: {
  eventId: string
  eventName: string
  amount: number
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { eventId, eventName, amount, postedBy, propertyId } = params
  const amt = round2(amount)
  if (amt <= 0) return

  try {
    const cashAcct = await findAccountByCode(ACCT.CASH, propertyId)
    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    if (!cashAcct || !arAcct) {
      console.warn('[AutoPost] Missing Cash/AR accounts for event deposit, skipping')
      return
    }

    await createJournalEntry({
      description: `Event Deposit — ${eventName}`,
      reference: `EVTDEP-${eventId.slice(0, 8)}`,
      sourceModule: 'events',
      sourceId: eventId,
      createdBy: postedBy,
      propertyId,
      lines: [
        { accountId: cashAcct.id, debit: amt, credit: 0, narration: `Deposit received — ${eventName}` },
        { accountId: arAcct.id, debit: 0, credit: amt, narration: `Event receivable settled — ${eventName}` },
      ],
    })
  } catch (error) {
    console.error('[AutoPost] postEventDeposit error:', error)
  }
}

/**
 * Auto-post POS room charge (order charged to guest folio).
 * DR Accounts Receivable (not Cash), CR Revenue, CR VAT.
 * This is used when a POS order is charged to a room instead of paid directly.
 *
 * Returns the PostResult (entryId) so the caller can LINK the folio
 * transaction to its journal — without the link, the sync-sales backfill
 * cannot tell the transaction is already journaled and double-posts it.
 */
export async function postPosRoomCharge(params: {
  orderId: string
  folioId: string
  outletName: string
  outletCode?: string
  amount: number
  taxAmount: number
  postedBy: string
  propertyId?: string
}): Promise<PostResult> {
  const { orderId, folioId, outletName, outletCode, amount, taxAmount, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)
  const total = round2(netAmount + tax)

  try {
    // Determine revenue account based on outlet code
    let revenueCode: string = ACCT.FB_RESTAURANT
    const code = (outletCode || outletName || '').toLowerCase()
    if (code.includes('bar') || code.includes('lounge')) revenueCode = ACCT.FB_BAR
    else if (code.includes('spa')) revenueCode = ACCT.SPA_REVENUE
    else if (code.includes('laundry')) revenueCode = ACCT.LAUNDRY_REVENUE
    else if (code.includes('business') || code.includes('bc')) revenueCode = ACCT.BUSINESS_CENTER_REVENUE
    else if (code.includes('gift') || code.includes('shop')) revenueCode = ACCT.GIFT_SHOP_REVENUE

    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    const revAcct = await findAccountByCode(revenueCode, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!arAcct || !revAcct) {
      console.warn('[AutoPost] Missing AR or Revenue accounts for POS room charge, skipping')
      return { success: false, error: 'Missing AR or Revenue accounts for POS room charge' }
    }

    const lines: JournalLineInput[] = [
      { accountId: arAcct.id, debit: total, credit: 0, narration: `Room charge — ${outletName} (on folio)` },
      { accountId: revAcct.id, debit: 0, credit: netAmount, narration: `F&B revenue (room charge) — ${outletName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: `VAT on F&B (room charge) — ${outletName}` })
    }

    return createJournalEntry({
      description: `POS Room Charge — ${outletName}`,
      reference: `POS-ROOM-${orderId.slice(0, 8)}`,
      sourceModule: 'pos',
      sourceId: orderId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPosRoomCharge error:', error)
    return { success: false }
  }
}

// ─── POS multi-method settlement ─────────────────────────────────

/** Resolve the outlet revenue account code (shared by POS posts). */
function posRevenueCodeFor(outletName: string, outletCode?: string): string {
  const code = (outletCode || outletName || '').toLowerCase()
  if (code.includes('bar') || code.includes('lounge')) return ACCT.FB_BAR
  if (code.includes('spa')) return ACCT.SPA_REVENUE
  if (code.includes('laundry')) return ACCT.LAUNDRY_REVENUE
  if (code.includes('business') || code.includes('bc')) return ACCT.BUSINESS_CENTER_REVENUE
  if (code.includes('gift') || code.includes('shop')) return ACCT.GIFT_SHOP_REVENUE
  return ACCT.FB_RESTAURANT
}

/** One payment record of a POS settlement (method + amount applied). */
export interface PosPaymentLine {
  method: string // cash | card | wallet_bank | credit | room_charge
  amount: number
  reference?: string // provider / card type / customer name — narration only
}

/** Debit account code per payment method (where the money lands). */
function debitCodeForMethod(method: string): string {
  switch (method) {
    case 'card': return ACCT.CARD_RECEIVABLE // 1210 — settled by the acquirer later
    case 'wallet_bank': return ACCT.BANK_NABIL // 1100 — wallet/bank transfers clear to bank
    case 'credit': return ACCT.ACCOUNTS_RECEIVABLE // 1200 — city ledger customer credit
    case 'room_charge': return ACCT.ACCOUNTS_RECEIVABLE // 1200 — guest folio
    default: return ACCT.CASH // 1000
  }
}

/**
 * Auto-post a POS settlement with one or more payment methods (split
 * payments supported). One journal entry per order:
 *   DR Cash / Card Receivable / Bank / AR  (one line per payment method)
 *   CR Revenue (by outlet) + CR VAT Payable
 * Room-charge payments are excluded here — the folio flow posts them via
 * postPosRoomCharge (DR AR against the guest folio).
 */
export async function postPosSettlement(params: {
  orderId: string
  outletName: string
  outletCode?: string
  payments: PosPaymentLine[]
  amount: number // net revenue (excl. VAT)
  taxAmount: number
  postedBy: string
  propertyId?: string
}): Promise<PostResult> {
  const { orderId, outletName, outletCode, payments, amount, taxAmount, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)

  try {
    // aggregate non-room payments by method → one DR line per method
    const byMethod = new Map<string, number>()
    for (const p of payments) {
      if (p.method === 'room_charge') continue // posted via folio flow
      byMethod.set(p.method, round2((byMethod.get(p.method) ?? 0) + p.amount))
    }
    const drLines = Array.from(byMethod.entries())
    if (drLines.length === 0) return { success: false, error: 'room-charge-only settlement' } // posted via folio flow

    const revAcct = await findAccountByCode(posRevenueCodeFor(outletName, outletCode), propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)
    if (!revAcct) {
      console.warn('[AutoPost] Missing revenue account for POS settlement, skipping')
      return { success: false, error: 'Missing revenue account' }
    }

    const lines: JournalLineInput[] = []
    const accountCache = new Map<string, Awaited<ReturnType<typeof findAccountByCode>>>()
    for (const [method, amt] of drLines) {
      const code = debitCodeForMethod(method)
      let acct = accountCache.get(code)
      if (!acct) {
        acct = await findAccountByCode(code, propertyId)
        accountCache.set(code, acct)
      }
      if (!acct) {
        console.warn(`[AutoPost] Missing ${code} account for ${method} payment, skipping line`)
        continue
      }
      const ref = payments.find((p) => p.method === method)?.reference
      lines.push({
        accountId: acct.id,
        debit: round2(amt),
        credit: 0,
        narration: `POS ${method.replace('_', '/')} payment${ref ? ` — ${ref}` : ''} — ${outletName}`,
      })
    }
    lines.push({ accountId: revAcct.id, debit: 0, credit: netAmount, narration: `Revenue — ${outletName}` })
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: 0, credit: tax, narration: `VAT — ${outletName}` })
    }

    return createJournalEntry({
      description: `POS Settlement — ${outletName}`,
      reference: `POS-${orderId.slice(0, 8)}`,
      sourceModule: 'pos',
      sourceId: orderId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPosSettlement error:', error)
    return { success: false }
  }
}

/**
 * Auto-post a POS refund — reverses a settled order.
 *   DR Revenue + DR VAT Payable, CR Cash / Card Receivable / Bank / AR
 * (one CR line per original payment method; room charges credit AR).
 */
export async function postPosRefund(params: {
  orderId: string
  outletName: string
  outletCode?: string
  payments: PosPaymentLine[]
  amount: number // net revenue (excl. VAT)
  taxAmount: number
  reason: string
  postedBy: string
  propertyId?: string
}): Promise<void> {
  const { orderId, outletName, outletCode, payments, amount, taxAmount, postedBy, propertyId } = params
  const netAmount = round2(amount)
  const tax = round2(taxAmount)

  try {
    const byMethod = new Map<string, number>()
    for (const p of payments) byMethod.set(p.method, round2((byMethod.get(p.method) ?? 0) + p.amount))
    if (byMethod.size === 0) return

    const revAcct = await findAccountByCode(posRevenueCodeFor(outletName, outletCode), propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)
    if (!revAcct) {
      console.warn('[AutoPost] Missing revenue account for POS refund, skipping')
      return
    }

    const lines: JournalLineInput[] = [
      { accountId: revAcct.id, debit: netAmount, credit: 0, narration: `Refund reversal — ${outletName}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: tax, credit: 0, narration: `VAT reversal — ${outletName}` })
    }
    const accountCache = new Map<string, Awaited<ReturnType<typeof findAccountByCode>>>()
    for (const [method, amt] of byMethod) {
      const code = debitCodeForMethod(method)
      let acct = accountCache.get(code)
      if (!acct) {
        acct = await findAccountByCode(code, propertyId)
        accountCache.set(code, acct)
      }
      if (!acct) continue
      lines.push({ accountId: acct.id, debit: 0, credit: round2(amt), narration: `Refund via ${method.replace('_', '/')} — ${outletName}` })
    }

    await createJournalEntry({
      description: `POS Refund — ${outletName} (${params.reason.slice(0, 60)})`,
      reference: `POS-REFUND-${orderId.slice(0, 8)}`,
      sourceModule: 'pos',
      sourceId: orderId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPosRefund error:', error)
  }
}

/**
 * Auto-post void reversal entry.
 * When a FolioTransaction is voided, create a reversal journal entry
 * that mirrors the original entry with debits/credits swapped.
 */
export async function postVoidReversal(params: {
  originalJournalEntryId?: string
  folioId: string
  transactionType: string
  description: string
  amount: number
  taxAmount: number
  voidReason: string
  voidedBy: string
  propertyId?: string
}): Promise<{ success: boolean; entryId?: string }> {
  const { originalJournalEntryId, folioId, transactionType, description, amount, taxAmount, voidReason, voidedBy, propertyId } = params

  try {
    // If we have the original journal entry, reverse its lines directly
    if (originalJournalEntryId) {
      const original = await db.journalEntry.findUnique({
        where: { id: originalJournalEntryId },
        include: { lines: true },
      })

      if (original && original.status === 'posted') {
        // Create reversal by swapping debit/credit on each line
        const reversalLines: JournalLineInput[] = original.lines.map(line => ({
          accountId: line.accountId,
          debit: line.credit,   // swap
          credit: line.debit,   // swap
          narration: `REVERSAL: ${line.narration || description} — Void: ${voidReason}`,
        }))

        const result = await createJournalEntry({
          description: `VOID REVERSAL — ${description}`,
          reference: `VOID-${originalJournalEntryId.slice(0, 8)}`,
          sourceModule: 'front_desk',
          sourceId: folioId,
          createdBy: voidedBy,
          propertyId,
          lines: reversalLines,
        })

        // Mark original as voided
        if (result.success) {
          await db.journalEntry.update({
            where: { id: originalJournalEntryId },
            data: { status: 'voided' },
          }).catch(() => {})
        }

        return result
      }
    }

    // Fallback: Create manual reversal based on transaction type
    const netAmount = round2(amount)
    const tax = round2(taxAmount)
    const total = round2(netAmount + tax)

    if (total <= 0) return { success: false }

    // Determine the revenue account to credit (reversal = debit the revenue)
    let revenueCode: string = ACCT.OTHER_REVENUE
    if (transactionType === 'room') revenueCode = ACCT.ROOM_REVENUE
    else if (transactionType === 'f_and_b') revenueCode = ACCT.FB_RESTAURANT
    else if (transactionType === 'laundry') revenueCode = ACCT.LAUNDRY_REVENUE
    else if (transactionType === 'spa') revenueCode = ACCT.SPA_REVENUE
    else if (transactionType === 'business_center') revenueCode = ACCT.BUSINESS_CENTER_REVENUE

    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)
    const revAcct = await findAccountByCode(revenueCode, propertyId)
    const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)

    if (!arAcct || !revAcct) {
      console.warn('[AutoPost] Missing accounts for void reversal, skipping')
      return { success: false }
    }

    // Reversal: DR Revenue, DR VAT (to reverse the original credits), CR AR
    const lines: JournalLineInput[] = [
      { accountId: revAcct.id, debit: netAmount, credit: 0, narration: `REVERSAL: ${transactionType} revenue — Void: ${voidReason}` },
      { accountId: arAcct.id, debit: 0, credit: total, narration: `REVERSAL: AR — Void: ${voidReason}` },
    ]
    if (tax > 0 && vatAcct) {
      lines.push({ accountId: vatAcct.id, debit: tax, credit: 0, narration: `REVERSAL: VAT — Void: ${voidReason}` })
    }

    const result = await createJournalEntry({
      description: `VOID REVERSAL — ${description}`,
      reference: `VOID-FOLIO-${folioId.slice(0, 8)}`,
      sourceModule: 'front_desk',
      sourceId: folioId,
      createdBy: voidedBy,
      propertyId,
      lines,
    })

    return result
  } catch (error) {
    console.error('[AutoPost] postVoidReversal error:', error)
    return { success: false }
  }
}

/**
 * Auto-post void payment reversal.
 * When a FolioPayment is voided, create a reversal journal entry.
 */
export async function postVoidPaymentReversal(params: {
  folioId: string
  guestName: string
  paymentMethod: string
  amount: number
  voidReason: string
  voidedBy: string
  propertyId?: string
}): Promise<{ success: boolean; entryId?: string }> {
  const { folioId, guestName, paymentMethod, amount, voidReason, voidedBy, propertyId } = params
  const total = round2(amount)
  if (total <= 0) return { success: false }

  try {
    // Determine the original debit account (Cash/Card/Bank)
    let debitAccountCode: string = ACCT.CASH
    if (['visa', 'mastercard', 'amex'].includes(paymentMethod.toLowerCase())) {
      debitAccountCode = ACCT.CARD_RECEIVABLE
    } else if (paymentMethod === 'bank_transfer') {
      debitAccountCode = ACCT.BANK_NABIL
    } else if (paymentMethod === 'city_ledger') {
      debitAccountCode = ACCT.CITY_LEDGER_RECEIVABLE
    }

    const debitAcct = await findAccountByCode(debitAccountCode, propertyId)
    const arAcct = await findAccountByCode(ACCT.ACCOUNTS_RECEIVABLE, propertyId)

    if (!debitAcct || !arAcct) {
      console.warn('[AutoPost] Missing accounts for void payment reversal, skipping')
      return { success: false }
    }

    // Original: DR Cash/Card, CR AR
    // Reversal: DR AR, CR Cash/Card
    const result = await createJournalEntry({
      description: `VOID PAYMENT — ${guestName} (${paymentMethod})`,
      reference: `VOID-PAY-${folioId.slice(0, 8)}`,
      sourceModule: 'front_desk',
      sourceId: folioId,
      createdBy: voidedBy,
      propertyId,
      lines: [
        { accountId: arAcct.id, debit: total, credit: 0, narration: `REVERSAL: AR restored — Void: ${voidReason}` },
        { accountId: debitAcct.id, debit: 0, credit: total, narration: `REVERSAL: Payment reversed — ${guestName} via ${paymentMethod} — Void: ${voidReason}` },
      ],
    })

    return result
  } catch (error) {
    console.error('[AutoPost] postVoidPaymentReversal error:', error)
    return { success: false }
  }
}

/**
 * Auto-post an inventory purchase (purchase bill / PO approval / GRN).
 *
 * A PURCHASE adds STOCK — it debits the INVENTORY ASSET account (1400
 * Inventory — F&B, or 1410 Inventory — Bar for a bar department), NOT
 * a COGS expense account: cost of goods sold is recognized when stock
 * is consumed or sold, not when it is bought. Recoverable input VAT
 * (13%) on the bill is debited to the VAT control account (2020 VAT
 * Payable, netting against the collected output VAT); without a VAT
 * figure the full total lands on the inventory debit.
 *
 *   DR 1400 Inventory — F&B    (total − input VAT)
 *   DR 2020 VAT Payable        (input VAT, when > 0)
 *      CR 2000 Accounts Payable (bill total)
 */
export async function postPurchaseOrder(params: {
  poId: string
  poNumber: string
  vendorName: string
  totalAmount: number
  postedBy: string
  propertyId?: string
  department?: string | null
  /** recoverable input VAT included in totalAmount (purchase bills) */
  vatAmount?: number
  /** document label for the journal description (default "Purchase Order") */
  docLabel?: string
  /** journal reference prefix (default "PO") */
  refPrefix?: string
}): Promise<void> {
  const {
    poId, poNumber, vendorName, totalAmount, postedBy, propertyId, department,
    vatAmount, docLabel = 'Purchase Order', refPrefix = 'PO',
  } = params
  const total = round2(totalAmount)
  const vat = Math.max(0, round2(Math.min(vatAmount ?? 0, total)))
  const netStock = round2(total - vat)
  const deptSuffix = department ? ` — Dept: ${department}` : ''

  try {
    // bar department purchases land on the bar inventory account;
    // everything else on the general F&B inventory account (fallback:
    // the other inventory account, then the chart self-heal seeds it)
    const deptLower = (department || '').toLowerCase()
    const stockCode = deptLower.includes('bar') ? ACCT.INVENTORY_BAR : ACCT.INVENTORY_FNb
    let stockAcct = await findAccountByCode(stockCode, propertyId)
    if (!stockAcct) {
      stockAcct = await findAccountByCode(
        stockCode === ACCT.INVENTORY_BAR ? ACCT.INVENTORY_FNb : ACCT.INVENTORY_BAR,
        propertyId,
      )
    }
    const apAcct = await findAccountByCode(ACCT.ACCOUNTS_PAYABLE, propertyId)

    if (!stockAcct || !apAcct) {
      console.warn('[AutoPost] Missing inventory or Accounts Payable accounts, skipping purchase post')
      return
    }

    const lines: JournalLineInput[] = []
    if (vat > 0) {
      const vatAcct = await findAccountByCode(ACCT.VAT_PAYABLE, propertyId)
      if (vatAcct) {
        // net-of-VAT stock cost + recoverable input VAT against the
        // VAT control account (single control: input nets output)
        lines.push({ accountId: stockAcct.id, debit: netStock, credit: 0, narration: `Inventory purchase (net of VAT) — ${poNumber}${deptSuffix}` })
        lines.push({ accountId: vatAcct.id, debit: vat, credit: 0, narration: `Input VAT 13% — ${poNumber}` })
      }
    }
    if (lines.length === 0) {
      // no VAT to split — the full total is the stock cost
      lines.push({ accountId: stockAcct.id, debit: total, credit: 0, narration: `Inventory purchase — ${poNumber}${deptSuffix}` })
    }
    lines.push({ accountId: apAcct.id, debit: 0, credit: total, narration: `AP — ${vendorName} — ${poNumber}${deptSuffix}` })

    await createJournalEntry({
      description: `${docLabel} ${poNumber} — ${vendorName}${deptSuffix}`,
      reference: `${refPrefix}-${poNumber}`,
      sourceModule: 'inventory',
      sourceId: poId,
      createdBy: postedBy,
      propertyId,
      lines,
    })
  } catch (error) {
    console.error('[AutoPost] postPurchaseOrder error:', error)
  }
}

/**
 * Create income summary and close revenue/expense accounts for period close.
 * DR all revenue accounts (to zero them), CR Income Summary
 * CR all expense accounts (to zero them), DR Income Summary
 * Net = CR Income Summary - DR Income Summary = Net Income
 * Then: DR/CR Income Summary → Retained Earnings
 */
export async function postPeriodCloseEntries(params: {
  periodId: string
  period: string
  startDate: Date
  endDate: Date
  closedBy: string
  propertyId?: string
}): Promise<{ success: boolean; entries: string[]; error?: string }> {
  const { periodId, period, startDate, endDate, closedBy, propertyId } = params
  const entryIds: string[] = []

  try {
    // Fetch all posted entries in the period
    const entries = await db.journalEntry.findMany({
      where: {
        status: 'posted',
        date: { gte: startDate, lte: endDate },
        ...(propertyId ? { propertyId } : {}),
      },
      include: { lines: { include: { account: true } } },
    })

    // Aggregate by account
    const accountBalances = new Map<string, { code: string; name: string; type: string; totalDebit: number; totalCredit: number }>()
    for (const entry of entries) {
      for (const line of entry.lines) {
        const acct = line.account
        if (!acct || !acct.active) continue
        const existing = accountBalances.get(acct.id)
        if (existing) {
          existing.totalDebit += line.debit
          existing.totalCredit += line.credit
        } else {
          accountBalances.set(acct.id, {
            code: acct.code,
            name: acct.name,
            type: acct.type,
            totalDebit: line.debit,
            totalCredit: line.credit,
          })
        }
      }
    }

    // Separate revenue and expense accounts with non-zero balances
    const revenueLines: JournalLineInput[] = []
    const expenseLines: JournalLineInput[] = []
    let totalRevenue = 0
    let totalExpenses = 0

    for (const [, acct] of accountBalances) {
      const type = acct.type.toLowerCase()
      if (type === 'revenue') {
        const balance = round2(acct.totalCredit - acct.totalDebit)
        if (Math.abs(balance) < 0.01) continue
        // DR Revenue (to zero), CR Income Summary
        revenueLines.push({
          accountId: acct.code, // we'll need to resolve to id
          debit: balance,
          credit: 0,
          narration: `Close revenue — ${acct.name}`,
        })
        totalRevenue += balance
      } else if (type === 'expense') {
        const balance = round2(acct.totalDebit - acct.totalCredit)
        if (Math.abs(balance) < 0.01) continue
        // CR Expense (to zero), DR Income Summary
        expenseLines.push({
          accountId: acct.code,
          debit: 0,
          credit: balance,
          narration: `Close expense — ${acct.name}`,
        })
        totalExpenses += balance
      }
    }

    if (totalRevenue === 0 && totalExpenses === 0) {
      return { success: true, entries: [], error: 'No revenue or expense balances to close' }
    }

    // We need Income Summary account — try to find or we'll use Retained Earnings directly
    const retainedEarnings = await findAccountByCode(ACCT.RETAINED_EARNINGS, propertyId)
    if (!retainedEarnings) {
      return { success: false, entries: [], error: 'Retained Earnings account not found' }
    }

    // Net income = Revenue - Expenses
    const netIncome = round2(totalRevenue - totalExpenses)

    // Create revenue closing entry: DR all revenue accounts, CR Retained Earnings
    if (revenueLines.length > 0) {
      // Resolve account codes to IDs
      const resolvedRevenueLines: JournalLineInput[] = []
      for (const line of revenueLines) {
        const acct = await findAccountByCode(line.accountId, propertyId)
        if (acct) {
          resolvedRevenueLines.push({ ...line, accountId: acct.id })
        }
      }
      // Credit Retained Earnings for total revenue
      resolvedRevenueLines.push({
        accountId: retainedEarnings.id,
        debit: 0,
        credit: totalRevenue,
        narration: `Close revenue to Retained Earnings — ${period}`,
      })

      const result = await createJournalEntry({
        date: endDate,
        description: `Close Revenue Accounts — ${period}`,
        reference: `PERIOD-CLOSE-REV-${period}`,
        sourceModule: 'period_close',
        sourceId: periodId,
        createdBy: closedBy,
        propertyId,
        lines: resolvedRevenueLines,
      })
      if (result.success && result.entryId) entryIds.push(result.entryId)
    }

    // Create expense closing entry: CR all expense accounts, DR Retained Earnings
    if (expenseLines.length > 0) {
      const resolvedExpenseLines: JournalLineInput[] = []
      for (const line of expenseLines) {
        const acct = await findAccountByCode(line.accountId, propertyId)
        if (acct) {
          resolvedExpenseLines.push({ ...line, accountId: acct.id })
        }
      }
      // Debit Retained Earnings for total expenses
      resolvedExpenseLines.push({
        accountId: retainedEarnings.id,
        debit: totalExpenses,
        credit: 0,
        narration: `Close expenses to Retained Earnings — ${period}`,
      })

      const result = await createJournalEntry({
        date: endDate,
        description: `Close Expense Accounts — ${period}`,
        reference: `PERIOD-CLOSE-EXP-${period}`,
        sourceModule: 'period_close',
        sourceId: periodId,
        createdBy: closedBy,
        propertyId,
        lines: resolvedExpenseLines,
      })
      if (result.success && result.entryId) entryIds.push(result.entryId)
    }

    return { success: true, entries: entryIds }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('[AutoPost] postPeriodCloseEntries error:', msg)
    return { success: false, entries: entryIds, error: msg }
  }
}
