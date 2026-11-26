import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

const VALID_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const

type AccountType = (typeof VALID_TYPES)[number]

// ── Default Chart of Accounts (auto-seed) ──────────────────────
const DEFAULT_CHART_OF_ACCOUNTS = [
  // ASSETS (1xxx)
  { code: '1000', name: 'Cash on Hand', type: 'asset', subtype: 'cash', description: 'Physical cash at front desk and cashier' },
  { code: '1010', name: 'Cash in Safe', type: 'asset', subtype: 'cash', description: 'Cash stored in hotel safe' },
  { code: '1100', name: 'Bank Account Nabil', type: 'asset', subtype: 'bank', description: 'Primary operating bank account — Nabil Bank' },
  { code: '1101', name: 'Bank Account NIC Asia', type: 'asset', subtype: 'bank', description: 'Secondary bank account — NIC Asia Bank' },
  { code: '1200', name: 'Accounts Receivable', type: 'asset', subtype: 'receivable', department: 'Front Office', description: 'Outstanding guest and city ledger balances' },
  { code: '1201', name: 'City Ledger Receivable', type: 'asset', subtype: 'receivable', description: 'Corporate account receivables' },
  { code: '1210', name: 'Credit Card Receivable', type: 'asset', subtype: 'receivable', description: 'Credit card settlements pending' },
  { code: '1220', name: 'OTA Receivables', type: 'asset', subtype: 'receivable', description: 'Online Travel Agent receivables' },
  { code: '1300', name: 'Advances to Staff', type: 'asset', subtype: 'receivable', department: 'HR', description: 'Employee salary advances' },
  { code: '1310', name: 'Prepaid Expenses', type: 'asset', subtype: 'current', description: 'Prepaid insurance, rent, subscriptions' },
  { code: '1400', name: 'Inventory — F&B', type: 'asset', subtype: 'inventory', department: 'F&B', description: 'Food and beverage stock' },
  { code: '1410', name: 'Inventory — Bar', type: 'asset', subtype: 'inventory', department: 'F&B', description: 'Bar stock and supplies' },
  { code: '1500', name: 'Furniture & Fixtures', type: 'asset', subtype: 'fixed_asset', description: 'Hotel furniture and fixtures' },
  { code: '1510', name: 'Equipment', type: 'asset', subtype: 'fixed_asset', description: 'Kitchen, laundry, and other equipment' },
  { code: '1520', name: 'Computer & IT Equipment', type: 'asset', subtype: 'fixed_asset', description: 'Computers, servers, POS terminals' },
  { code: '1600', name: 'Accumulated Depreciation', type: 'asset', subtype: 'contra_asset', description: 'Contra-asset for depreciation' },

  // LIABILITIES (2xxx)
  { code: '2000', name: 'Accounts Payable', type: 'liability', subtype: 'payable', description: 'Amounts owed to vendors and suppliers' },
  { code: '2010', name: 'Accrued Expenses', type: 'liability', subtype: 'accrued', description: 'Accrued salaries, utilities, etc.' },
  { code: '2020', name: 'VAT Payable', type: 'liability', subtype: 'tax', description: 'Output VAT collected from guests' },
  { code: '2030', name: 'Income Tax Payable', type: 'liability', subtype: 'tax', description: 'TDS and corporate income tax' },
  { code: '2040', name: 'Staff Deductions Payable', type: 'liability', subtype: 'payable', department: 'HR', description: 'PF, CIT, insurance deductions' },
  { code: '2050', name: 'Advance Deposits', type: 'liability', subtype: 'advance', description: 'Guest advance deposits and prepayments' },
  { code: '2060', name: 'Deferred Revenue', type: 'liability', subtype: 'advance', description: 'Prepaid room revenue not yet earned' },
  { code: '2100', name: 'Long-term Loans', type: 'liability', subtype: 'long_term_loan', description: 'Bank loans and long-term borrowings' },

  // EQUITY (3xxx)
  { code: '3000', name: 'Owner Capital', type: 'equity', subtype: 'equity_account', description: 'Owner equity / share capital' },
  { code: '3010', name: 'Retained Earnings', type: 'equity', subtype: 'retained_earnings', description: 'Accumulated retained earnings' },
  { code: '3020', name: 'Current Year Earnings', type: 'equity', subtype: 'equity_account', description: 'Current fiscal year net income' },

  // REVENUE (4xxx)
  { code: '4000', name: 'Room Revenue', type: 'revenue', subtype: 'room', department: 'Front Office', description: 'Guest room revenue' },
  { code: '4010', name: 'Room Revenue — Corporate', type: 'revenue', subtype: 'room', department: 'Front Office', description: 'Corporate negotiated rate room revenue' },
  { code: '4020', name: 'F&B — Restaurant', type: 'revenue', subtype: 'food_beverage', department: 'F&B', description: 'Restaurant food and beverage revenue' },
  { code: '4030', name: 'F&B — Bar', type: 'revenue', subtype: 'food_beverage', department: 'F&B', description: 'Bar and lounge revenue' },
  { code: '4040', name: 'F&B — Room Service', type: 'revenue', subtype: 'food_beverage', department: 'F&B', description: 'In-room dining revenue' },
  { code: '4050', name: 'Events & Banquets', type: 'revenue', subtype: 'events', department: 'Events', description: 'Conference, wedding, and banquet revenue' },
  { code: '4060', name: 'Spa Revenue', type: 'revenue', subtype: 'spa', department: 'Spa', description: 'Spa and wellness revenue' },
  { code: '4070', name: 'Laundry Revenue', type: 'revenue', subtype: 'laundry', department: 'Laundry', description: 'Guest and commercial laundry' },
  { code: '4080', name: 'Business Center Revenue', type: 'revenue', subtype: 'other_revenue', description: 'Business center charges' },
  { code: '4090', name: 'Gift Shop Revenue', type: 'revenue', subtype: 'other_revenue', description: 'Gift shop and minibar sales' },
  { code: '4100', name: 'Other Revenue', type: 'revenue', subtype: 'other_revenue', description: 'Miscellaneous revenue' },
  { code: '4110', name: 'Commission Income', type: 'revenue', subtype: 'other_revenue', description: 'Travel agent and referral commissions' },
  { code: '4120', name: 'Interest Income', type: 'revenue', subtype: 'other_revenue', description: 'Bank interest earned' },

  // EXPENSES (5xxx)
  { code: '5000', name: 'Salaries & Wages', type: 'expense', subtype: 'payroll', department: 'HR', description: 'All staff salaries and wages' },
  { code: '5010', name: 'Overtime Pay', type: 'expense', subtype: 'payroll', department: 'HR', description: 'Overtime compensation' },
  { code: '5020', name: 'Employee Benefits', type: 'expense', subtype: 'payroll', department: 'HR', description: 'PF, insurance, meals, uniforms' },
  { code: '5030', name: 'Training Expenses', type: 'expense', subtype: 'payroll', department: 'HR', description: 'Staff training and development' },
  { code: '5100', name: 'F&B Cost of Goods Sold', type: 'expense', subtype: 'cogs', department: 'F&B', description: 'Direct cost of F&B items sold' },
  { code: '5110', name: 'Laundry Expenses', type: 'expense', subtype: 'cogs', department: 'Laundry', description: 'Laundry supplies and utilities' },
  { code: '5120', name: 'Gift Shop COGS', type: 'expense', subtype: 'cogs', description: 'Cost of gift shop items sold' },
  { code: '5200', name: 'Electricity', type: 'expense', subtype: 'utilities', description: 'Electricity charges' },
  { code: '5201', name: 'Water', type: 'expense', subtype: 'utilities', description: 'Water and sewer charges' },
  { code: '5202', name: 'Internet & Telephone', type: 'expense', subtype: 'utilities', description: 'Internet and telecom charges' },
  { code: '5210', name: 'Gas / LPG', type: 'expense', subtype: 'utilities', description: 'Cooking gas and heating fuel' },
  { code: '5300', name: 'Repairs & Maintenance', type: 'expense', subtype: 'maintenance', description: 'Building and equipment maintenance' },
  { code: '5310', name: 'Cleaning Supplies', type: 'expense', subtype: 'maintenance', department: 'Housekeeping', description: 'Housekeeping cleaning materials' },
  { code: '5400', name: 'Marketing & Sales', type: 'expense', subtype: 'marketing', description: 'Advertising, OTA commissions, promotions' },
  { code: '5410', name: 'OTA Commissions', type: 'expense', subtype: 'marketing', description: 'Online Travel Agent commissions' },
  { code: '5500', name: 'Depreciation', type: 'expense', subtype: 'depreciation', description: 'Depreciation on fixed assets' },
  { code: '5510', name: 'Impairment Loss', type: 'expense', subtype: 'depreciation', description: 'Write-down of assets in poor/damaged condition' },
  { code: '5600', name: 'Insurance', type: 'expense', subtype: 'insurance', description: 'Property, liability, and other insurance' },
  { code: '5700', name: 'Office Supplies', type: 'expense', subtype: 'admin', description: 'General office supplies and printing' },
  { code: '5800', name: 'Professional Fees', type: 'expense', subtype: 'admin', description: 'Legal, audit, and consulting fees' },
  { code: '5900', name: 'Travel & Entertainment', type: 'expense', subtype: 'admin', description: 'Staff travel and business entertainment' },
]

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(req)

    try {
    // ── Auto-seed chart of accounts if empty ────────────────────
    const accountCount = await db.ledgerAccount.count({ where: { propertyId } })
    if (accountCount === 0) {
      try {
        await db.ledgerAccount.createMany({ data: DEFAULT_CHART_OF_ACCOUNTS.map(a => ({ ...a, propertyId })) })
        afterMutation('accounting')
        console.info('[Accounts] Auto-seeded chart of accounts (%d accounts)', DEFAULT_CHART_OF_ACCOUNTS.length)
      } catch (seedErr: unknown) {
        // Handle unique constraint violation from concurrent seeds or partial data
        const msg = seedErr instanceof Error ? seedErr.message : String(seedErr)
        if (msg.includes('Unique constraint') || msg.includes('UNIQUE')) {
          console.info('[Accounts] Chart of accounts already seeded by another request — skipping')
        } else {
          throw seedErr
        }
      }
    }

    const { searchParams } = req.nextUrl
    const type = searchParams.get('type') as AccountType | null
    const search = searchParams.get('search')?.trim() || ''
    const active = searchParams.get('active') // 'true' | 'false' | null (null = all)

    const where: Record<string, unknown> = { propertyId }
    if (type && VALID_TYPES.includes(type)) {
      where.type = type
    }
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { code: { contains: search } },
        { description: { contains: search } },
      ]
    }
    if (active !== null && active !== undefined && active !== '') {
      where.active = active === 'true'
    }

    const accounts = await db.ledgerAccount.findMany({
      where,
      include: {
        _count: { select: { journalLines: true } },
      },
      orderBy: [{ type: 'asc' }, { code: 'asc' }],
    })

    // Compute per-account balance from posted journal lines (single query)
    const accountIds = accounts.map((a) => a.id)
    const balanceMap: Record<string, { totalDebit: number; totalCredit: number; balance: number }> = {}
    if (accountIds.length > 0) {
      const balances = await db.journalEntryLine.groupBy({
        by: ['accountId'],
        where: {
          accountId: { in: accountIds },
          entry: { status: 'posted' },
        },
        _sum: { debit: true, credit: true },
      })
      for (const b of balances) {
        const totalDebit = b._sum.debit ?? 0
        const totalCredit = b._sum.credit ?? 0
        balanceMap[b.accountId] = { totalDebit, totalCredit, balance: 0 }
      }
    }

    // Group by type + compute typeBreakdown
    const grouped: Record<string, typeof accounts> = {}
    const typeBreakdown: Record<string, number> = { asset: 0, liability: 0, equity: 0, revenue: 0, expense: 0 }
    for (const a of accounts) {
      if (!grouped[a.type]) grouped[a.type] = []
      grouped[a.type].push(a)
      if (typeBreakdown[a.type] !== undefined) typeBreakdown[a.type]++
    }

    const baseResponse = {
      accounts,
      grouped,
      balanceMap,
      typeBreakdown,
      totalCount: accounts.length,
    }

    // ── summary=true support ─────────────────────────────────────
    const wantSummary = searchParams.get('summary') === 'true'
    if (wantSummary) {
      const now = new Date()
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)

      // Cash position: sum balances of cash/bank asset accounts
      const cashAccounts = await db.ledgerAccount.findMany({
        where: { propertyId, type: 'asset', active: true, subtype: { in: ['cash', 'bank'] } },
        select: { id: true },
      })
      // Fallback: if no accounts with cash/bank subtype, use asset accounts with code starting with '1'
      const cashIds = cashAccounts.length > 0
        ? cashAccounts.map((a) => a.id)
        : accounts.filter((a) => a.type === 'asset' && a.code.startsWith('1')).map((a) => a.id)

      let cashPosition = 0
      if (cashIds.length > 0) {
        const cashBalances = await db.journalEntryLine.groupBy({
          by: ['accountId'],
          where: { accountId: { in: cashIds }, entry: { status: 'posted' } },
          _sum: { debit: true, credit: true },
        })
        for (const b of cashBalances) {
          cashPosition += (b._sum.debit ?? 0) - (b._sum.credit ?? 0)
        }
      }

      // Revenue MTD
      const revenueAccounts = accounts.filter((a) => a.type === 'revenue').map((a) => a.id)
      let totalRevenueMTD = 0
      if (revenueAccounts.length > 0) {
        const revResult = await db.journalEntryLine.aggregate({
          where: {
            accountId: { in: revenueAccounts },
            entry: { status: 'posted', date: { gte: monthStart, lte: monthEnd } },
          },
          _sum: { debit: true, credit: true },
        })
        totalRevenueMTD = (revResult._sum.credit ?? 0) - (revResult._sum.debit ?? 0)
      }

      // Expenses MTD
      const expenseAccounts = accounts.filter((a) => a.type === 'expense').map((a) => a.id)
      let totalExpensesMTD = 0
      if (expenseAccounts.length > 0) {
        const expResult = await db.journalEntryLine.aggregate({
          where: {
            accountId: { in: expenseAccounts },
            entry: { status: 'posted', date: { gte: monthStart, lte: monthEnd } },
          },
          _sum: { debit: true, credit: true },
        })
        totalExpensesMTD = (expResult._sum.debit ?? 0) - (expResult._sum.credit ?? 0)
      }

      // AR balance (code 1200 or subtype 'receivable')
      const arAccount = await db.ledgerAccount.findFirst({
        where: { propertyId, code: '1200', active: true },
      }) || await db.ledgerAccount.findFirst({
        where: { propertyId, type: 'asset', subtype: 'receivable', active: true },
      })
      let accountsReceivable = 0
      if (arAccount) {
        const arResult = await db.journalEntryLine.aggregate({
          where: { accountId: arAccount.id, entry: { status: 'posted' } },
          _sum: { debit: true, credit: true },
        })
        accountsReceivable = (arResult._sum.debit ?? 0) - (arResult._sum.credit ?? 0)
      }

      // AP balance (code 2000 or subtype 'payable')
      const apAccount = await db.ledgerAccount.findFirst({
        where: { propertyId, code: '2000', active: true },
      }) || await db.ledgerAccount.findFirst({
        where: { propertyId, type: 'liability', subtype: 'payable', active: true },
      })
      let accountsPayable = 0
      if (apAccount) {
        const apResult = await db.journalEntryLine.aggregate({
          where: { accountId: apAccount.id, entry: { status: 'posted' } },
          _sum: { debit: true, credit: true },
        })
        accountsPayable = (apResult._sum.credit ?? 0) - (apResult._sum.debit ?? 0)
      }

      // Pending/overdue invoices
      const pendingInvoices = await db.invoice.count({
        where: { propertyId, status: { notIn: ['Paid', 'Cancelled'] } },
      })
      const overdueInvoices = await db.invoice.findMany({
        where: {
          propertyId,
          dueDate: { lt: now },
          status: { notIn: ['Paid', 'Cancelled'] },
        },
        select: { totalAmount: true, paidAmount: true },
      })
      const overdueAmount = overdueInvoices.reduce((sum, inv) => sum + (inv.totalAmount - inv.paidAmount), 0)

      const summary = {
        cashPosition: Math.round(cashPosition * 100) / 100,
        totalRevenueMTD: Math.round(totalRevenueMTD * 100) / 100,
        totalExpensesMTD: Math.round(totalExpensesMTD * 100) / 100,
        netProfit: Math.round((totalRevenueMTD - totalExpensesMTD) * 100) / 100,
        accountsReceivable: Math.round(accountsReceivable * 100) / 100,
        accountsPayable: Math.round(accountsPayable * 100) / 100,
        pendingInvoices,
        overdueAmount: Math.round(overdueAmount * 100) / 100,
      }
      Object.assign(baseResponse, { summary })
    }

    // ── recent=true support ──────────────────────────────────────
    const wantRecent = searchParams.get('recent') === 'true'
    if (wantRecent) {
      const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '10', 10), 1), 100)
      const recentTransactions = await db.journalEntry.findMany({
        where: { propertyId, status: 'posted' },
        include: { lines: { include: { account: true } } },
        orderBy: { date: 'desc' },
        take: limit,
      })
      Object.assign(baseResponse, { recentTransactions })
    }

    return cachedJson(baseResponse, req, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Accounts GET error:', msg)
    return cachedError('Failed to fetch accounts', 500, msg.substring(0, 200))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin', 'gm']) // Any authenticated user can edit accounts
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(req)

    try {
    const body = await req.json()
    const { id, name, description, active, department, subtype } = body

    if (!id) {
      return cachedError('Account id is required', 400)
    }

    const data: Record<string, unknown> = {}
    if (name !== undefined) data.name = name
    if (description !== undefined) data.description = description
    if (active !== undefined) data.active = active
    if (department !== undefined) data.department = department
    if (subtype !== undefined) data.subtype = subtype

    const account = await db.ledgerAccount.update({
      where: { id },
      data,
      include: {
        _count: { select: { journalLines: true } },
      },
    })

    afterMutation('accounting')
    broadcastEvent('account:updated', account)
    return NextResponse.json(account, { headers: clearCacheHeaders() })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Accounts PATCH error:', msg)
    return cachedError('Failed to update account', 500, msg.substring(0, 200))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin', 'gm']) // Any authenticated user can create accounts
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(req)

    try {
    const body = await req.json()
    const { code, name, type, description, department, subtype } = body

    if (!code || !name || !type) {
      return cachedError('code, name, and type are required', 400)
    }

    if (!VALID_TYPES.includes(type)) {
      return cachedError(`Invalid account type. Must be one of: ${VALID_TYPES.join(', ')}`, 400)
    }

    // Validate code uniqueness
    const existing = await db.ledgerAccount.findFirst({ where: { code, propertyId } })
    if (existing) {
      return cachedError(`Account with code '${code}' already exists`, 409)
    }

    const account = await db.ledgerAccount.create({
      data: {
        propertyId,
        code: code.trim(),
        name: name.trim(),
        type,
        description: description?.trim() || null,
        department: department?.trim() || null,
        subtype: subtype?.trim() || null,
      },
      include: {
        _count: { select: { journalLines: true } },
      },
    })

    afterMutation('accounting')
    broadcastEvent('account:created', account)
    return NextResponse.json(account, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Accounts POST error:', msg)
    return cachedError('Failed to create account', 500, msg.substring(0, 200))
  }
}
