/**
 * Supplement Seed Script for Meridian Hotel PMS
 *
 * Seeds tables that the main seed.ts may not cover with enough data
 * for UI views to show meaningful content. Idempotent — skips tables
 * that already have data.
 *
 * Usage: bun run prisma/seed-supplement.ts
 * Force: SEED_FORCE=1 bun run prisma/seed-supplement.ts
 */

import { db } from '../src/lib/db'

const today = new Date()
function daysFromNow(n: number): Date { const d = new Date(today); d.setDate(d.getDate() + n); d.setHours(12,0,0,0); return d }
function daysAgoStr(n: number): string { return daysFromNow(-n).toISOString().split('T')[0] }
function daysFromNowStr(n: number): string { return daysFromNow(n).toISOString().split('T')[0] }
function rand(min: number, max: number): number { return Math.floor(Math.random() * (max - min + 1)) + min }
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)] }
function randFloat(min: number, max: number): number { return Math.round((Math.random() * (max - min) + min) * 100) / 100 }

// Property ID — resolved dynamically in main() (env override wins).
// Never hardcode 'prop-001'/'prop-1': the same class of mismatch caused
// the prod FK 23503 on RecipeIngredient. All seeds resolve from the DB.
let PROP_ID = 'prop-001'

async function main() {
  const resolved =
    process.env.SEED_PROPERTY_ID ||
    (await db.property.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id
  if (resolved) PROP_ID = resolved
  console.log('🌱 Supplement Seed — Meridian Hotel PMS')
  console.log('   Property ID:', PROP_ID)

  // ─── Load existing data ──────────────────────────────────────
  const employees = await db.employee.findMany({ where: { propertyId: PROP_ID } })
  const guests = await db.guest.findMany({ where: { propertyId: PROP_ID } })
  const rooms = await db.room.findMany({ where: { propertyId: PROP_ID } })
  const reservations = await db.reservation.findMany({ where: { propertyId: PROP_ID } })
  const folios = await db.folio.findMany({ where: { propertyId: PROP_ID } })
  const outlets = await db.outlet.findMany({ where: { propertyId: PROP_ID } })
  const inventoryItems = await db.inventoryItem.findMany({ where: { propertyId: PROP_ID } })
  const vendors = await db.vendor.findMany({ where: { propertyId: PROP_ID } })
  const authUsers = await db.authUser.findMany()

  console.log(`   Found: ${employees.length} employees, ${guests.length} guests, ${rooms.length} rooms, ${reservations.length} reservations, ${folios.length} folios, ${outlets.length} outlets, ${inventoryItems.length} inventory items, ${vendors.length} vendors`)

  if (employees.length === 0) {
    console.log('⚠️  No employees found — run main seed first!')
    return
  }

  // ═══════════════════════════════════════════════════════════
  //  CRITICAL — Accounting
  // ═══════════════════════════════════════════════════════════

  // ─── 1. LedgerAccount (Chart of Accounts) ─────────────────
  {
    const existing = await db.ledgerAccount.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  LedgerAccount already has ${existing} records — skipping`)
    } else {
      const accounts = [
        // Assets (1000-1999)
        { code: '1000', name: 'Current Assets', type: 'asset', subtype: 'current', description: 'Total Current Assets' },
        { code: '1100', name: 'Cash on Hand', type: 'asset', subtype: 'cash', description: 'Physical cash in safe' },
        { code: '1200', name: 'Bank Accounts', type: 'asset', subtype: 'bank', description: 'All bank balances' },
        { code: '1210', name: 'Nabil Bank - Current', type: 'asset', subtype: 'bank', description: 'Nabil Bank current account', parentId: 'PLACEHOLDER_1200' },
        { code: '1220', name: 'Global IME - Savings', type: 'asset', subtype: 'bank', description: 'Global IME savings account', parentId: 'PLACEHOLDER_1200' },
        { code: '1300', name: 'Accounts Receivable', type: 'asset', subtype: 'receivable', description: 'Guest and city ledger receivables' },
        { code: '1310', name: 'Guest Ledger AR', type: 'asset', subtype: 'receivable', description: 'In-house guest balances', parentId: 'PLACEHOLDER_1300' },
        { code: '1320', name: 'City Ledger AR', type: 'asset', subtype: 'receivable', description: 'Corporate/company balances', parentId: 'PLACEHOLDER_1300' },
        { code: '1400', name: 'Advance Deposits', type: 'asset', subtype: 'current', description: 'Advance booking deposits received' },
        { code: '1500', name: 'Inventory Assets', type: 'asset', subtype: 'current', description: 'F&B and supplies inventory' },
        { code: '1600', name: 'Prepaid Expenses', type: 'asset', subtype: 'current', description: 'Insurance, rent prepaid' },
        { code: '1900', name: 'Fixed Assets', type: 'asset', subtype: 'non_current', description: 'Property, equipment, furniture' },
        { code: '1910', name: 'Building', type: 'asset', subtype: 'non_current', description: 'Hotel building', parentId: 'PLACEHOLDER_1900' },
        { code: '1920', name: 'Furniture & Fixtures', type: 'asset', subtype: 'non_current', description: 'Room and public area furniture', parentId: 'PLACEHOLDER_1900' },
        { code: '1930', name: 'Equipment', type: 'asset', subtype: 'non_current', description: 'Kitchen, laundry, HVAC equipment', parentId: 'PLACEHOLDER_1900' },
        { code: '1940', name: 'Accumulated Depreciation', type: 'asset', subtype: 'non_current', description: 'Contra-asset for depreciation' },

        // Liabilities (2000-2999)
        { code: '2000', name: 'Current Liabilities', type: 'liability', subtype: 'current', description: 'Total Current Liabilities' },
        { code: '2100', name: 'Accounts Payable', type: 'liability', subtype: 'payable', description: 'Vendor invoices pending payment' },
        { code: '2200', name: 'Accrued Expenses', type: 'liability', subtype: 'current', description: 'Salary, utilities accruals' },
        { code: '2210', name: 'Accrued Payroll', type: 'liability', subtype: 'payable', description: 'Salary payable', parentId: 'PLACEHOLDER_2200' },
        { code: '2300', name: 'Tax Payable', type: 'liability', subtype: 'payable', description: 'VAT and TDS payable to government' },
        { code: '2310', name: 'VAT Payable', type: 'liability', subtype: 'payable', description: '13% VAT collected', parentId: 'PLACEHOLDER_2300' },
        { code: '2320', name: 'TDS Payable', type: 'liability', subtype: 'payable', description: 'Tax Deducted at Source', parentId: 'PLACEHOLDER_2300' },
        { code: '2400', name: 'Deposit Received', type: 'liability', subtype: 'current', description: 'Guest deposits held' },
        { code: '2500', name: 'Staff Advances', type: 'liability', subtype: 'current', description: 'Salary advances to staff' },
        { code: '2900', name: 'Long-term Liabilities', type: 'liability', subtype: 'non_current', description: 'Loans, deferred income' },

        // Equity (3000-3999)
        { code: '3000', name: 'Owner Equity', type: 'equity', subtype: 'equity_account', description: 'Capital and retained earnings' },
        { code: '3100', name: 'Paid-up Capital', type: 'equity', subtype: 'equity_account', description: 'Owner investment', parentId: 'PLACEHOLDER_3000' },
        { code: '3200', name: 'Retained Earnings', type: 'equity', subtype: 'equity_account', description: 'Accumulated profit/loss', parentId: 'PLACEHOLDER_3000' },
        { code: '3300', name: 'Current Year P&L', type: 'equity', subtype: 'equity_account', description: 'Profit or loss this fiscal year' },

        // Revenue/Income (4000-4999)
        { code: '4000', name: 'Room Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Room charges and rates' },
        { code: '4100', name: 'F&B Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Food and beverage sales' },
        { code: '4110', name: 'Food Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Restaurant food sales', parentId: 'PLACEHOLDER_4100' },
        { code: '4120', name: 'Beverage Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Bar and beverage sales', parentId: 'PLACEHOLDER_4100' },
        { code: '4200', name: 'Banquet Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Event and banquet charges' },
        { code: '4300', name: 'Spa & Wellness Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Spa treatments and services' },
        { code: '4400', name: 'Laundry Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Guest laundry charges' },
        { code: '4500', name: 'Other Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Minibar, telephone, misc' },
        { code: '4600', name: 'Service Charge Income', type: 'revenue', subtype: 'revenue_account', description: '10% service charge collected' },
        { code: '4700', name: 'Commission Income', type: 'revenue', subtype: 'revenue_account', description: 'OTA commission rebates' },

        // Expenses (5000-5999)
        { code: '5000', name: 'Cost of Goods Sold', type: 'expense', subtype: 'expense_account', description: 'Direct cost of F&B and supplies' },
        { code: '5010', name: 'F&B COGS', type: 'expense', subtype: 'expense_account', description: 'Food & beverage cost', parentId: 'PLACEHOLDER_5000' },
        { code: '5100', name: 'Payroll Expense', type: 'expense', subtype: 'expense_account', description: 'Salaries, wages, overtime' },
        { code: '5110', name: 'Basic Salary', type: 'expense', subtype: 'expense_account', description: 'Monthly base salary', parentId: 'PLACEHOLDER_5100' },
        { code: '5120', name: 'Overtime Pay', type: 'expense', subtype: 'expense_account', description: 'OT compensation', parentId: 'PLACEHOLDER_5100' },
        { code: '5130', name: 'Staff Benefits', type: 'expense', subtype: 'expense_account', description: 'PF, gratuity, insurance', parentId: 'PLACEHOLDER_5100' },
        { code: '5200', name: 'Utilities', type: 'expense', subtype: 'expense_account', description: 'Electricity, water, gas' },
        { code: '5210', name: 'Electricity', type: 'expense', subtype: 'expense_account', description: 'NEA electricity bill', parentId: 'PLACEHOLDER_5200' },
        { code: '5220', name: 'Water', type: 'expense', subtype: 'expense_account', description: 'KUKL water bill', parentId: 'PLACEHOLDER_5200' },
        { code: '5300', name: 'Maintenance & Repairs', type: 'expense', subtype: 'expense_account', description: 'Building and equipment maintenance' },
        { code: '5400', name: 'Depreciation', type: 'expense', subtype: 'expense_account', description: 'Asset depreciation expense' },
        { code: '5500', name: 'Rent Expense', type: 'expense', subtype: 'expense_account', description: 'Lease rental payments' },
        { code: '5600', name: 'Marketing & Sales', type: 'expense', subtype: 'expense_account', description: 'Advertising, OTA commissions' },
        { code: '5700', name: 'Administrative', type: 'expense', subtype: 'expense_account', description: 'Office supplies, postage, misc' },
        { code: '5800', name: 'Insurance', type: 'expense', subtype: 'expense_account', description: 'Property and liability insurance' },
        { code: '5900', name: 'Professional Fees', type: 'expense', subtype: 'expense_account', description: 'Legal, audit, consulting' },
      ]

      // First pass: create all accounts without parentId
      const createdAccounts: Record<string, string> = {}
      for (const acct of accounts) {
        const { parentId, ...data } = acct
        const created = await db.ledgerAccount.create({
          data: { ...data, propertyId: PROP_ID }
        })
        createdAccounts[acct.code] = created.id
      }

      // Second pass: update parentId references
      for (const acct of accounts) {
        if (acct.parentId && acct.parentId.startsWith('PLACEHOLDER_')) {
          const parentCode = acct.parentId.replace('PLACEHOLDER_', '')
          if (createdAccounts[parentCode]) {
            await db.ledgerAccount.update({
              where: { id: createdAccounts[acct.code] },
              data: { parentId: createdAccounts[parentCode] }
            })
          }
        }
      }
      console.log(`  ✅ LedgerAccount: ${accounts.length} accounts created`)
    }
  }

  // ─── 2. JournalEntry + JournalEntryLine ────────────────────
  {
    const existing = await db.journalEntry.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  JournalEntry already has ${existing} records — skipping`)
    } else {
      const ledgerAccounts = await db.ledgerAccount.findMany({ where: { propertyId: PROP_ID } })
      if (ledgerAccounts.length < 4) {
        console.log('  ⏭️  Not enough ledger accounts for journal entries — skipping')
      } else {
        const findAcct = (code: string) => ledgerAccounts.find(a => a.code === code)
        const roomRev = findAcct('4000')
        const cashOnHand = findAcct('1100')
        const bankAcct = findAcct('1200')
        const fnbRev = findAcct('4100')
        const payrollExp = findAcct('5100')
        const arAcct = findAcct('1300')
        const utilityExp = findAcct('5200')

        const entries = [
          { desc: 'Room revenue posting', ref: 'NA-001', date: daysAgoStr(1), lines: [
            { acct: arAcct, debit: 85000, credit: 0 },
            { acct: roomRev, debit: 0, credit: 85000 },
          ]},
          { desc: 'F&B revenue posting', ref: 'NA-001', date: daysAgoStr(1), lines: [
            { acct: cashOnHand, debit: 32000, credit: 0 },
            { acct: fnbRev, debit: 0, credit: 32000 },
          ]},
          { desc: 'Payroll payment', ref: 'PAY-2025-03', date: daysAgoStr(2), lines: [
            { acct: payrollExp, debit: 450000, credit: 0 },
            { acct: bankAcct, debit: 0, credit: 450000 },
          ]},
          { desc: 'Utility bill payment - NEA', ref: 'UTIL-03', date: daysAgoStr(3), lines: [
            { acct: utilityExp, debit: 85000, credit: 0 },
            { acct: bankAcct, debit: 0, credit: 85000 },
          ]},
          { desc: 'Guest payment received at FD', ref: 'REC-001', date: daysAgoStr(0), lines: [
            { acct: cashOnHand, debit: 15000, credit: 0 },
            { acct: arAcct, debit: 0, credit: 15000 },
          ]},
        ]

        for (const entry of entries) {
          const validLines = entry.lines.filter(l => l.acct)
          if (validLines.length < 2) continue
          const je = await db.journalEntry.create({
            data: {
              date: new Date(entry.date),
              description: entry.desc,
              reference: entry.ref,
              fiscalYear: '2081/82',
              voucherType: 'Journal',
              status: 'posted',
              sourceModule: 'night_audit',
              createdBy: 'admin-001',
              postedBy: 'admin-001',
              postedAt: new Date(),
              propertyId: PROP_ID,
            }
          })
          for (const line of validLines) {
            await db.journalEntryLine.create({
              data: {
                entryId: je.id,
                accountId: line.acct!.id,
                debit: line.debit,
                credit: line.credit,
                propertyId: PROP_ID,
              }
            })
          }
        }
        console.log(`  ✅ JournalEntry + JournalEntryLine: ${entries.length} entries created`)
      }
    }
  }

  // ─── 3. AccountingPeriod ───────────────────────────────────
  {
    const existing = await db.accountingPeriod.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  AccountingPeriod already has ${existing} records — skipping`)
    } else {
      // Nepal fiscal year 2082/83 BS ≈ 2025/26 AD
      // Create monthly periods for current fiscal year
      const periods = []
      for (let m = 0; m < 12; m++) {
        const startDate = new Date(2025, m, 1)
        const endDate = new Date(2025, m + 1, 0) // last day of month
        const periodStr = `2025-${String(m + 1).padStart(2, '0')}`
        periods.push({
          period: periodStr,
          periodType: 'month',
          startDate,
          endDate,
          status: m < new Date().getMonth() ? 'closed' : 'open',
          closedBy: m < new Date().getMonth() ? 'admin-001' : null,
          closedAt: m < new Date().getMonth() ? endDate : null,
          propertyId: PROP_ID,
        })
      }
      // Add quarterly periods
      for (let q = 1; q <= 4; q++) {
        const startMonth = (q - 1) * 3
        periods.push({
          period: `2025-Q${q}`,
          periodType: 'quarter',
          startDate: new Date(2025, startMonth, 1),
          endDate: new Date(2025, startMonth + 3, 0),
          status: 'open',
          propertyId: PROP_ID,
        })
      }
      // Add annual period
      periods.push({
        period: '2025',
        periodType: 'year',
        startDate: new Date(2025, 0, 1),
        endDate: new Date(2025, 11, 31),
        status: 'open',
        propertyId: PROP_ID,
      })

      for (const p of periods) {
        await db.accountingPeriod.create({ data: p }).catch(() => {})
      }
      console.log(`  ✅ AccountingPeriod: ${periods.length} periods created`)
    }
  }

  // ─── 4. Budget ─────────────────────────────────────────────
  {
    const existing = await db.budget.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Budget already has ${existing} records — skipping`)
    } else {
      const budgetItems = [
        { name: 'Room Revenue Budget', accountCode: '4000', accountName: 'Room Revenue', department: 'Front Office', amounts: [2500000, 2200000, 2800000, 2600000, 2400000, 3100000, 2900000, 2700000, 2500000, 3200000, 3500000, 3800000] },
        { name: 'F&B Revenue Budget', accountCode: '4100', accountName: 'F&B Revenue', department: 'F&B', amounts: [800000, 750000, 850000, 900000, 820000, 950000, 920000, 880000, 850000, 980000, 1050000, 1200000] },
        { name: 'Payroll Budget', accountCode: '5100', accountName: 'Payroll Expense', department: 'HR', amounts: [450000, 450000, 450000, 450000, 450000, 450000, 450000, 450000, 450000, 450000, 450000, 450000] },
        { name: 'Utilities Budget', accountCode: '5200', accountName: 'Utilities', department: 'Maintenance', amounts: [85000, 80000, 75000, 70000, 85000, 95000, 100000, 95000, 85000, 75000, 70000, 65000] },
        { name: 'Marketing Budget', accountCode: '5600', accountName: 'Marketing & Sales', department: 'Sales & Marketing', amounts: [150000, 120000, 130000, 140000, 150000, 180000, 200000, 180000, 150000, 160000, 170000, 200000] },
        { name: 'Maintenance Budget', accountCode: '5300', accountName: 'Maintenance & Repairs', department: 'Maintenance', amounts: [60000, 55000, 50000, 55000, 60000, 65000, 70000, 65000, 60000, 55000, 50000, 55000] },
      ]

      for (const item of budgetItems) {
        for (let m = 0; m < 12; m++) {
          const month = m + 1
          const period = `2025-${String(month).padStart(2, '0')}`
          const budgeted = item.amounts[m]
          // Actual is 70-110% of budget for past months
          const actual = month <= new Date().getMonth() + 1
            ? Math.round(budgeted * randFloat(0.7, 1.1))
            : 0
          await db.budget.create({
            data: {
              name: `${item.name} - ${period}`,
              fiscalYear: '2025',
              period,
              accountCode: item.accountCode,
              accountName: item.accountName,
              department: item.department,
              budgetedAmount: budgeted,
              actualAmount: actual,
              status: month <= new Date().getMonth() + 1 ? 'Active' : 'Active',
              propertyId: PROP_ID,
            }
          })
        }
      }
      console.log(`  ✅ Budget: ${budgetItems.length * 12} budget entries created`)
    }
  }

  // ─── 5. BankAccount ────────────────────────────────────────
  {
    const existing = await db.bankAccount.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  BankAccount already has ${existing} records — skipping`)
    } else {
      await db.bankAccount.createMany({
        data: [
          {
            bankName: 'Nabil Bank',
            accountNumber: '0123456789',
            accountType: 'checking',
            currency: 'NPR',
            currentBalance: 2850000,
            availableBalance: 2800000,
            openingBalance: 2500000,
            branch: 'Thamel Branch, Kathmandu',
            ifscSwiftCode: 'NABILPKAXXX',
            lastTransactionDate: daysAgoStr(1),
            status: 'active',
            propertyId: PROP_ID,
          },
          {
            bankName: 'Global IME Bank',
            accountNumber: '9876543210',
            accountType: 'savings',
            currency: 'NPR',
            currentBalance: 1200000,
            availableBalance: 1150000,
            openingBalance: 1000000,
            branch: 'Durbar Marg, Kathmandu',
            ifscSwiftCode: 'GLIMEPKAXXX',
            lastTransactionDate: daysAgoStr(2),
            status: 'active',
            propertyId: PROP_ID,
          },
        ]
      })
      console.log('  ✅ BankAccount: 2 bank accounts created')
    }
  }

  // ─── 6. BankTransaction ────────────────────────────────────
  {
    const existing = await db.bankTransaction.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  BankTransaction already has ${existing} records — skipping`)
    } else {
      const bankAccounts = await db.bankAccount.findMany({ where: { propertyId: PROP_ID, status: 'active' } })
      if (bankAccounts.length === 0) {
        console.log('  ⏭️  No bank accounts — skipping bank transactions')
      } else {
        const txTypes = ['deposit', 'withdrawal', 'transfer', 'fee']
        let runningBalance0 = bankAccounts[0].currentBalance
        let runningBalance1 = bankAccounts.length > 1 ? bankAccounts[1].currentBalance : 0

        for (let i = 7; i >= 0; i--) {
          // 2-3 transactions per day for past 8 days
          for (let t = 0; t < rand(2, 3); t++) {
            const acctIdx = rand(0, bankAccounts.length - 1)
            const type = pick(txTypes)
            let credit = 0, debit = 0
            if (type === 'deposit') {
              credit = rand(50000, 300000)
            } else if (type === 'withdrawal') {
              debit = rand(20000, 150000)
            } else if (type === 'transfer') {
              debit = rand(30000, 100000)
            } else {
              debit = rand(500, 2000) // bank fee
            }

            const bal = acctIdx === 0
              ? (runningBalance0 += credit - debit)
              : (runningBalance1 += credit - debit)

            const descriptions: Record<string, string> = {
              deposit: 'Guest payment / Revenue deposit',
              withdrawal: 'Vendor payment / Salary disbursement',
              transfer: 'Inter-account transfer',
              fee: 'Bank service charge',
            }

            await db.bankTransaction.create({
              data: {
                bankAccountId: bankAccounts[acctIdx].id,
                date: daysAgoStr(i),
                description: descriptions[type],
                reference: `TXN-${rand(10000, 99999)}`,
                debit,
                credit,
                balance: bal,
                type,
                status: 'posted',
                propertyId: PROP_ID,
              }
            })
          }
        }
        console.log('  ✅ BankTransaction: sample transactions created')
      }
    }
  }

  // ─── 7. Invoice + InvoiceLineItem ──────────────────────────
  {
    const existing = await db.invoice.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Invoice already has ${existing} records — skipping`)
    } else {
      const invoices = [
        { num: 'INV-2025-001', vendor: 'Nepal Dairy Pvt. Ltd.', subtotal: 45000, items: [
          { desc: 'Fresh Milk (500L)', qty: 500, price: 45 },
          { desc: 'Curd (100kg)', qty: 100, price: 225 },
        ]},
        { num: 'INV-2025-002', vendor: 'Kathmandu Fresh Produce', subtotal: 32000, items: [
          { desc: 'Seasonal Vegetables (200kg)', qty: 200, price: 80 },
          { desc: 'Fresh Fruits (50kg)', qty: 50, price: 320 },
        ]},
        { num: 'INV-2025-003', vendor: 'Summit Hotel Supplies', subtotal: 18500, items: [
          { desc: 'Bed Linen Set (20 pcs)', qty: 20, price: 650 },
          { desc: 'Towel Set (30 pcs)', qty: 30, price: 185 },
        ]},
      ]

      for (const inv of invoices) {
        const taxAmt = Math.round(inv.subtotal * 0.13)
        const total = inv.subtotal + taxAmt
        const invoice = await db.invoice.create({
          data: {
            invoiceNumber: inv.num,
            type: 'purchase',
            vendorName: inv.vendor,
            date: daysFromNow(-rand(1, 10)),
            dueDate: daysFromNow(rand(10, 30)),
            status: pick(['Draft', 'Sent', 'Paid', 'Partially Paid']),
            subtotal: inv.subtotal,
            taxAmount: taxAmt,
            totalAmount: total,
            paidAmount: rand(0, total),
            createdBy: 'admin-001',
            propertyId: PROP_ID,
          }
        })
        for (const item of inv.items) {
          const lineTotal = item.qty * item.price
          await db.invoiceLineItem.create({
            data: {
              invoiceId: invoice.id,
              description: item.desc,
              quantity: item.qty,
              unitPrice: item.price,
              taxRate: 13,
              totalAmount: lineTotal,
              propertyId: PROP_ID,
            }
          })
        }
      }
      console.log(`  ✅ Invoice + InvoiceLineItem: ${invoices.length} invoices created`)
    }
  }

  // ─── 8. CostCenter ─────────────────────────────────────────
  {
    const existing = await db.costCenter.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  CostCenter already has ${existing} records — skipping`)
    } else {
      const costCenters = [
        { code: 'CC-FO', name: 'Front Office', type: 'department', department: 'Front Office', budgetAllocated: 500000, budgetUsed: 320000 },
        { code: 'CC-FB', name: 'F&B', type: 'department', department: 'F&B', budgetAllocated: 800000, budgetUsed: 650000 },
        { code: 'CC-HK', name: 'Housekeeping', type: 'department', department: 'Housekeeping', budgetAllocated: 300000, budgetUsed: 210000 },
        { code: 'CC-MT', name: 'Maintenance', type: 'department', department: 'Maintenance', budgetAllocated: 200000, budgetUsed: 145000 },
        { code: 'CC-AD', name: 'Administration', type: 'department', department: 'Accounting', budgetAllocated: 150000, budgetUsed: 95000 },
      ]
      await db.costCenter.createMany({ data: costCenters.map(cc => ({ ...cc, propertyId: PROP_ID })) })
      console.log(`  ✅ CostCenter: ${costCenters.length} cost centers created`)
    }
  }

  // ─── 9. Reconciliation ─────────────────────────────────────
  {
    const existing = await db.reconciliation.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Reconciliation already has ${existing} records — skipping`)
    } else {
      const bankAccounts = await db.bankAccount.findMany({ where: { propertyId: PROP_ID } })
      for (const ba of bankAccounts) {
        await db.reconciliation.create({
          data: {
            accountId: ba.id,
            accountName: ba.bankName,
            accountCode: ba.accountNumber,
            bankName: ba.bankName,
            statementDate: daysFromNow(-1),
            statementBalance: ba.currentBalance + rand(-5000, 5000),
            bookBalance: ba.currentBalance,
            difference: rand(-5000, 5000),
            status: 'reconciled',
            reconciledBy: 'Ramesh Karki',
            reconciledAt: daysFromNow(-1),
            propertyId: PROP_ID,
          }
        })
      }
      console.log(`  ✅ Reconciliation: ${bankAccounts.length} reconciliations created`)
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  HIGH — HR Extended
  // ═══════════════════════════════════════════════════════════

  // ─── 10. Department ─────────────────────────────────────────
  {
    const existing = await db.department.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Department already has ${existing} records — skipping`)
    } else {
      const departments = [
        { name: 'Front Office', code: 'FO', budget: 500000 },
        { name: 'F&B', code: 'FB', budget: 800000 },
        { name: 'Housekeeping', code: 'HK', budget: 300000 },
        { name: 'Maintenance', code: 'MT', budget: 200000 },
        { name: 'Accounting', code: 'AC', budget: 150000 },
        { name: 'HR', code: 'HR', budget: 100000 },
        { name: 'Sales & Marketing', code: 'SM', budget: 250000 },
        { name: 'Security', code: 'SC', budget: 120000 },
        { name: 'Spa & Wellness', code: 'SP', budget: 180000 },
      ]
      for (const dept of departments) {
        await db.department.create({
          data: {
            name: dept.name,
            code: dept.code,
            budget: dept.budget,
            active: true,
            propertyId: PROP_ID,
          }
        }).catch(() => {}) // skip if unique constraint violation
      }
      console.log(`  ✅ Department: ${departments.length} departments created`)
    }
  }

  // ─── 11. SalaryStructure ───────────────────────────────────
  {
    const existing = await db.salaryStructure.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  SalaryStructure already has ${existing} records — skipping`)
    } else {
      // Nepali hotel salary bands (NPR/month)
      const salaryBands: Record<string, { base: number, hra: number, da: number, transport: number, medical: number }> = {
        'General Manager': { base: 120000, hra: 30000, da: 15000, transport: 5000, medical: 3000 },
        'Deputy GM': { base: 95000, hra: 24000, da: 12000, transport: 5000, medical: 3000 },
        'F&B Manager': { base: 65000, hra: 16000, da: 8000, transport: 3000, medical: 2000 },
        'HK Manager': { base: 55000, hra: 14000, da: 7000, transport: 3000, medical: 2000 },
        'Sales Manager': { base: 60000, hra: 15000, da: 7500, transport: 4000, medical: 2000 },
        'FD Supervisor': { base: 35000, hra: 8750, da: 4400, transport: 2000, medical: 1500 },
        'F&B Supervisor': { base: 32000, hra: 8000, da: 4000, transport: 2000, medical: 1500 },
        'Concierge': { base: 30000, hra: 7500, da: 3750, transport: 2000, medical: 1500 },
        'Receptionist': { base: 25000, hra: 6250, da: 3125, transport: 1500, medical: 1000 },
        'Night Auditor': { base: 28000, hra: 7000, da: 3500, transport: 1500, medical: 1000 },
        'Accountant': { base: 40000, hra: 10000, da: 5000, transport: 2000, medical: 1500 },
        'Cashier': { base: 22000, hra: 5500, da: 2750, transport: 1500, medical: 1000 },
        'Chef': { base: 45000, hra: 11250, da: 5625, transport: 2000, medical: 1500 },
        'Waitress': { base: 18000, hra: 4500, da: 2250, transport: 1000, medical: 800 },
        'Room Attendant': { base: 17000, hra: 4250, da: 2125, transport: 1000, medical: 800 },
        'Laundry Attendant': { base: 16000, hra: 4000, da: 2000, transport: 1000, medical: 800 },
        'Bell Desk': { base: 15000, hra: 3750, da: 1875, transport: 1000, medical: 800 },
        'Security Guard': { base: 18000, hra: 4500, da: 2250, transport: 1000, medical: 800 },
        'Technician': { base: 25000, hra: 6250, da: 3125, transport: 1500, medical: 1000 },
        'Spa Therapist': { base: 22000, hra: 5500, da: 2750, transport: 1500, medical: 1000 },
        'Sales Executive': { base: 28000, hra: 7000, da: 3500, transport: 2000, medical: 1500 },
      }

      for (const emp of employees) {
        const band = salaryBands[emp.position]
        if (band) {
          await db.salaryStructure.create({
            data: {
              employeeId: emp.id,
              baseSalary: band.base,
              hra: band.hra,
              da: band.da,
              transport: band.transport,
              medical: band.medical,
              specialAllow: Math.round(band.base * 0.05),
              payFrequency: 'monthly',
              effectiveDate: '2025-01-01',
              propertyId: PROP_ID,
            }
          }).catch(() => {})
        }
      }
      console.log(`  ✅ SalaryStructure: created for ${employees.length} employees`)
    }
  }

  // ─── 12. BenefitPlan ───────────────────────────────────────
  {
    const existing = await db.benefitPlan.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  BenefitPlan already has ${existing} records — skipping`)
    } else {
      await db.benefitPlan.createMany({
        data: [
          { name: 'Provident Fund', category: 'statutory', type: 'pf', employeeContribPct: 10, employerContribPct: 10, enrolledCount: employees.length, status: 'active', description: 'Employee Provident Fund (EPF) — 10% each from employee and employer', propertyId: PROP_ID },
          { name: 'Gratuity', category: 'statutory', type: 'gratuity', employeeContribPct: 0, employerContribPct: 4.81, enrolledCount: employees.length, status: 'active', description: 'Gratuity as per Nepal Labor Act — 4.81% of basic', propertyId: PROP_ID },
          { name: 'Health Insurance', category: 'voluntary', type: 'health_insurance', employeeContribPct: 0, employerContribPct: 0, maxAmount: 25000, enrolledCount: Math.floor(employees.length * 0.6), status: 'active', description: 'Group health insurance via Nepal Insurance Company', propertyId: PROP_ID },
        ]
      })
      console.log('  ✅ BenefitPlan: 3 plans created')
    }
  }

  // ─── 13. DeductionType ─────────────────────────────────────
  {
    const existing = await db.deductionType.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  DeductionType already has ${existing} records — skipping`)
    } else {
      await db.deductionType.createMany({
        data: [
          { name: 'Provident Fund (EPF)', type: 'statutory', ratePct: 10, applicability: 'all', active: true, propertyId: PROP_ID },
          { name: 'Social Security Fund', type: 'statutory', ratePct: 4, applicability: 'all', threshold: 500000, active: true, propertyId: PROP_ID },
          { name: 'Income Tax (TDS)', type: 'statutory', ratePct: 0, applicability: 'above_threshold', threshold: 500000, active: true, propertyId: PROP_ID },
        ]
      })
      console.log('  ✅ DeductionType: 3 deduction types created')
    }
  }

  // ─── 14. EmployeeBenefit + EmployeeDeduction ───────────────
  {
    const existingBenefits = await db.employeeBenefit.count({ where: { propertyId: PROP_ID } })
    const existingDeductions = await db.employeeDeduction.count({ where: { propertyId: PROP_ID } })
    if (existingBenefits > 0 && existingDeductions > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  EmployeeBenefit (${existingBenefits}) & EmployeeDeduction (${existingDeductions}) — skipping`)
    } else {
      for (const emp of employees.slice(0, 12)) {
        // Benefits
        await db.employeeBenefit.create({ data: { employeeId: emp.id, name: 'Provident Fund (Employer)', type: 'retirement', amount: Math.round((emp.salary || 25000) * 0.10), frequency: 'monthly', isActive: true, propertyId: PROP_ID } }).catch(() => {})
        await db.employeeBenefit.create({ data: { employeeId: emp.id, name: 'Health Insurance', type: 'insurance', amount: 2000, frequency: 'monthly', isActive: true, propertyId: PROP_ID } }).catch(() => {})

        // Deductions
        await db.employeeDeduction.create({ data: { employeeId: emp.id, name: 'Provident Fund (Employee)', type: 'statutory', amount: Math.round((emp.salary || 25000) * 0.10), frequency: 'monthly', isActive: true, propertyId: PROP_ID } }).catch(() => {})
        await db.employeeDeduction.create({ data: { employeeId: emp.id, name: 'Social Security Fund', type: 'statutory', amount: Math.round((emp.salary || 25000) * 0.04), frequency: 'monthly', isActive: true, propertyId: PROP_ID } }).catch(() => {})
      }
      console.log('  ✅ EmployeeBenefit + EmployeeDeduction: assigned to 12 employees')
    }
  }

  // ─── 15. LeaveRequest ──────────────────────────────────────
  {
    const existing = await db.leaveRequest.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  LeaveRequest already has ${existing} records — skipping`)
    } else {
      const leaveTypes = ['annual', 'sick', 'casual', 'unpaid']
      const leaveData = [
        { empIdx: 0, type: 'annual', days: 3, startOffset: -5, status: 'Approved' },
        { empIdx: 1, type: 'sick', days: 2, startOffset: -2, status: 'Approved' },
        { empIdx: 2, type: 'annual', days: 5, startOffset: 10, status: 'Pending' },
        { empIdx: 3, type: 'casual', days: 1, startOffset: -10, status: 'Approved' },
        { empIdx: 4, type: 'annual', days: 4, startOffset: 15, status: 'Pending' },
        { empIdx: 5, type: 'sick', days: 1, startOffset: 0, status: 'Pending' },
        { empIdx: 6, type: 'unpaid', days: 7, startOffset: 20, status: 'Pending' },
        { empIdx: 7, type: 'annual', days: 2, startOffset: -15, status: 'Approved' },
        { empIdx: 8, type: 'casual', days: 1, startOffset: 3, status: 'Approved' },
        { empIdx: 9, type: 'sick', days: 3, startOffset: -8, status: 'Rejected' },
      ]

      for (const lv of leaveData) {
        const emp = employees[lv.empIdx % employees.length]
        await db.leaveRequest.create({
          data: {
            employeeId: emp.id,
            employeeName: `${emp.firstName} ${emp.lastName}`,
            department: emp.department,
            leaveType: lv.type,
            startDate: daysFromNow(lv.startOffset),
            endDate: daysFromNow(lv.startOffset + lv.days),
            duration: lv.days,
            status: lv.status,
            reason: lv.type === 'sick' ? 'Not feeling well, doctor visit needed' : lv.type === 'annual' ? 'Family vacation' : 'Personal work',
            approvedBy: lv.status === 'Approved' ? 'admin-001' : null,
            approvedAt: lv.status === 'Approved' ? daysFromNow(lv.startOffset - 1) : null,
            rejectionReason: lv.status === 'Rejected' ? 'Insufficient leave balance' : null,
            propertyId: PROP_ID,
          }
        })
      }
      console.log(`  ✅ LeaveRequest: ${leaveData.length} leave requests created`)
    }
  }

  // ─── 16. ShiftAssignment ───────────────────────────────────
  {
    const existing = await db.shiftAssignment.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  ShiftAssignment already has ${existing} records — skipping`)
    } else {
      const shifts = ['morning', 'evening', 'night', 'off']
      // Assign shifts for next 7 days
      for (const emp of employees) {
        for (let d = 0; d < 7; d++) {
          const shiftType = d === 6 ? 'off' : pick(shifts.slice(0, 3))
          await db.shiftAssignment.create({
            data: {
              employeeId: emp.id,
              date: daysFromNow(d),
              shiftType,
              propertyId: PROP_ID,
            }
          }).catch(() => {}) // unique constraint on employeeId+date
        }
      }
      console.log(`  ✅ ShiftAssignment: created for ${employees.length} employees × 7 days`)
    }
  }

  // ─── 17. OvertimeEntry ─────────────────────────────────────
  {
    const existing = await db.overtimeEntry.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  OvertimeEntry already has ${existing} records — skipping`)
    } else {
      const otEntries = [
        { empIdx: 0, date: daysAgoStr(2), start: '18:00', end: '21:00', hours: 3, type: 'regular', rate: 157.95 },
        { empIdx: 1, date: daysAgoStr(3), start: '15:00', end: '19:00', hours: 4, type: 'regular', rate: 125 },
        { empIdx: 2, date: daysAgoStr(1), start: '22:00', end: '02:00', hours: 4, type: 'double', rate: 225 },
        { empIdx: 3, date: daysAgoStr(5), start: '06:00', end: '10:00', hours: 4, type: 'holiday', rate: 281.25 },
        { empIdx: 4, date: daysAgoStr(0), start: '19:00', end: '22:00', hours: 3, type: 'regular', rate: 131.58 },
        { empIdx: 5, date: daysAgoStr(4), start: '23:00', end: '03:00', hours: 4, type: 'double', rate: 166.67 },
        { empIdx: 6, date: daysAgoStr(2), start: '14:00', end: '18:00', hours: 4, type: 'regular', rate: 106.25 },
        { empIdx: 7, date: daysAgoStr(6), start: '07:00', end: '11:00', hours: 4, type: 'regular', rate: 171.88 },
        { empIdx: 8, date: daysAgoStr(1), start: '20:00', end: '23:00', hours: 3, type: 'regular', rate: 100 },
        { empIdx: 9, date: daysAgoStr(3), start: '18:00', end: '22:00', hours: 4, type: 'double', rate: 250 },
      ]

      for (const ot of otEntries) {
        const emp = employees[ot.empIdx % employees.length]
        const otAmount = Math.round(ot.hours * ot.rate * (ot.type === 'regular' ? 1.5 : ot.type === 'double' ? 2 : 2.5))
        await db.overtimeEntry.create({
          data: {
            employeeId: emp.id,
            date: ot.date,
            startTime: ot.start,
            endTime: ot.end,
            regularHours: 0,
            overtimeHours: ot.hours,
            otType: ot.type,
            otMultiplier: ot.type === 'regular' ? 1.5 : ot.type === 'double' ? 2 : 2.5,
            hourlyRate: ot.rate,
            otAmount,
            reason: 'Operational requirement — high occupancy',
            status: pick(['pending', 'approved', 'approved']),
            approvedBy: 'admin-001',
            propertyId: PROP_ID,
          }
        })
      }
      console.log(`  ✅ OvertimeEntry: ${otEntries.length} entries created`)
    }
  }

  // ─── 18. PerformanceReview ─────────────────────────────────
  {
    const existing = await db.performanceReview.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  PerformanceReview already has ${existing} records — skipping`)
    } else {
      const reviews = [
        { empIdx: 0, period: '2025-H1', att: 92, task: 88, guest: 95, punct: 90, strengths: 'Excellent leadership, guest relations', improvements: 'Needs to delegate more operational tasks', goals: 'Complete revenue management certification' },
        { empIdx: 1, period: '2025-H1', att: 96, task: 91, guest: 90, punct: 94, strengths: 'Strong operational oversight', improvements: 'Improve F&B cost control measures', goals: 'Implement digital F&B inventory system' },
        { empIdx: 2, period: '2025-H1', att: 88, task: 85, guest: 92, punct: 87, strengths: 'Good housekeeping standards', improvements: 'Speed up room turnaround times', goals: 'Reduce average room cleaning time to 25 min' },
        { empIdx: 3, period: '2025-H1', att: 90, task: 82, guest: 88, punct: 91, strengths: 'Reliable, good at front desk operations', improvements: 'Upselling skills need improvement', goals: 'Complete upselling training program' },
        { empIdx: 4, period: '2025-H1', att: 85, task: 78, guest: 80, punct: 83, strengths: 'Good technical skills', improvements: 'Attendance needs improvement', goals: 'Zero unplanned absences next quarter' },
      ]

      for (const rev of reviews) {
        const emp = employees[rev.empIdx % employees.length]
        const overall = Math.round((rev.att + rev.task + rev.guest + rev.punct) / 4)
        await db.performanceReview.create({
          data: {
            employeeId: emp.id,
            employeeName: `${emp.firstName} ${emp.lastName}`,
            department: emp.department,
            position: emp.position,
            reviewPeriod: rev.period,
            reviewDate: daysFromNow(-30),
            reviewerName: 'Rajesh Sharma',
            reviewerId: 'admin-001',
            attendanceScore: rev.att,
            taskScore: rev.task,
            guestSatScore: rev.guest,
            punctualityScore: rev.punct,
            overallScore: overall,
            strengths: rev.strengths,
            improvements: rev.improvements,
            goals: rev.goals,
            status: 'Submitted',
            propertyId: PROP_ID,
          }
        })
      }
      console.log(`  ✅ PerformanceReview: ${reviews.length} reviews created`)
    }
  }

  // ─── 19. TrainingSession + TrainingEnrollment ──────────────
  {
    const existing = await db.trainingSession.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  TrainingSession already has ${existing} records — skipping`)
    } else {
      const sessions = [
        { name: 'Guest Service Excellence', instructor: 'Sita Thapa', duration: '4 hours', max: 15, status: 'Completed', cat: 'service', dept: 'Front Office', loc: 'Conference Room A', desc: 'Training on guest interaction, complaint handling, and service recovery' },
        { name: 'Fire Safety & Evacuation', instructor: 'Arjun Lama', duration: '2 hours', max: 25, status: 'Upcoming', cat: 'safety', dept: null, loc: 'Hotel Parking Area', desc: 'Annual fire safety drill and evacuation procedures' },
        { name: 'F&B Hygiene Standards (HACCP)', instructor: 'Suresh Tamang', duration: '6 hours', max: 10, status: 'In Progress', cat: 'compliance', dept: 'F&B', loc: 'Main Kitchen', desc: 'HACCP compliance training for food handlers' },
      ]

      const createdSessions = []
      for (const s of sessions) {
        const session = await db.trainingSession.create({
          data: {
            courseName: s.name,
            instructor: s.instructor,
            date: s.status === 'Completed' ? daysFromNow(-7) : s.status === 'In Progress' ? daysFromNow(0) : daysFromNow(14),
            endDate: s.status === 'In Progress' ? daysFromNow(1) : null,
            duration: s.duration,
            enrolled: Math.min(8, employees.length),
            maxCapacity: s.max,
            status: s.status,
            category: s.cat,
            description: s.desc,
            location: s.loc,
            department: s.dept,
            propertyId: PROP_ID,
          }
        })
        createdSessions.push(session)

        // Enroll some employees
        const enrolledEmps = employees.slice(0, Math.min(8, employees.length))
        for (const emp of enrolledEmps) {
          await db.trainingEnrollment.create({
            data: {
              sessionId: session.id,
              employeeId: emp.id,
              employeeName: `${emp.firstName} ${emp.lastName}`,
              department: emp.department,
              status: s.status === 'Completed' ? 'Completed' : 'Enrolled',
              score: s.status === 'Completed' ? randFloat(70, 98) : null,
              feedback: s.status === 'Completed' ? pick(['Very informative', 'Good session', 'Could be more interactive']) : null,
              propertyId: PROP_ID,
            }
          })
        }
      }
      console.log(`  ✅ TrainingSession + TrainingEnrollment: ${sessions.length} sessions with enrollments`)
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  MEDIUM — Other
  // ═══════════════════════════════════════════════════════════

  // ─── 20. NightAudit ────────────────────────────────────────
  {
    const existing = await db.nightAudit.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  NightAudit already has ${existing} records — skipping`)
    } else {
      for (let i = 7; i >= 1; i--) {
        const occupiedRooms = rand(45, 65)
        const totalRooms = rooms.length || 81
        const occupancy = Math.round((occupiedRooms / totalRooms) * 100) / 100
        const roomRev = occupiedRooms * randFloat(4500, 6500)
        const fbRev = randFloat(25000, 55000)
        const otherRev = randFloat(5000, 15000)
        const totalRev = roomRev + fbRev + otherRev
        const adr = Math.round(totalRev / occupiedRooms)
        const revpar = Math.round(totalRev / totalRooms)

        await db.nightAudit.create({
          data: {
            businessDate: daysFromNow(-i),
            status: 'completed',
            startedBy: 'Maya Jha',
            completedBy: 'Hari Bahadur',
            startedAt: daysFromNow(-i),
            completedAt: daysFromNow(-i),
            roomRevenue: Math.round(roomRev),
            fAndBRevenue: Math.round(fbRev),
            otherRevenue: Math.round(otherRev),
            totalRevenue: Math.round(totalRev),
            totalTax: Math.round(totalRev * 0.13),
            occupancy,
            totalRooms,
            occupiedRooms,
            arrivals: rand(8, 15),
            departures: rand(6, 12),
            adr,
            revpar,
            notes: 'Night audit completed successfully',
            propertyId: PROP_ID,
          }
        })
      }
      console.log('  ✅ NightAudit: 7 days of records created')
    }
  }

  // ─── 21. RoomRatePosting ───────────────────────────────────
  {
    const existing = await db.roomRatePosting.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  RoomRatePosting already has ${existing} records — skipping`)
    } else {
      // Post room charges for occupied reservations
      const checkedIn = reservations.filter(r => r.status === 'checked_in' && r.roomId)
      if (checkedIn.length === 0 || folios.length === 0 || rooms.length === 0) {
        console.log('  ⏭️  No checked-in reservations — skipping room rate postings')
      } else {
        for (const resv of checkedIn.slice(0, 8)) {
          const folio = folios.find(f => f.reservationId === resv.id)
          if (!folio || !resv.roomId) continue
          const room = rooms.find(r => r.id === resv.roomId)
          if (!room) continue

          for (let d = 0; d < Math.min(3, rand(1, 3)); d++) {
            const rate = resv.roomRate || 5500
            const tax = Math.round(rate * 0.13)
            const service = Math.round(rate * 0.10)
            await db.roomRatePosting.create({
              data: {
                reservationId: resv.id,
                folioId: folio.id,
                roomId: room.id,
                postingDate: daysFromNow(-d),
                roomRate: rate,
                taxAmount: tax,
                serviceCharge: service,
                totalAmount: rate + tax + service,
                status: 'posted',
                postedBy: 'Hari Bahadur',
                propertyId: PROP_ID,
              }
            })
          }
        }
        console.log('  ✅ RoomRatePosting: daily charges created for occupied rooms')
      }
    }
  }

  // ─── 22. BookingContact ────────────────────────────────────
  {
    const existing = await db.bookingContact.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  BookingContact already has ${existing} records — skipping`)
    } else {
      const contacts = [
        { salutation: 'Mr', first: 'Bikash', last: 'Pandey', email: 'bikash@corp.com', phone: '+977-9841234567', company: 'Pandey Enterprises' },
        { salutation: 'Ms', first: 'Sarita', last: 'Rai', email: 'sarita@travel.com', phone: '+977-9851234567', company: 'Himalayan Travels' },
        { salutation: 'Mr', first: 'David', last: 'Chen', email: 'david.chen@intl.com', phone: '+86-13912345678' },
        { salutation: 'Mrs', first: 'Priya', last: 'Singh', email: 'priya@corp.com', phone: '+977-9801234567', company: 'Singh Group' },
        { salutation: 'Dr', first: 'Ahmed', last: 'Khan', email: 'ahmed@medical.org', phone: '+91-9876543210' },
      ]

      for (let i = 0; i < Math.min(contacts.length, reservations.length); i++) {
        const c = contacts[i]
        await db.bookingContact.create({
          data: {
            reservationId: reservations[i].id,
            contactType: c.company ? 'company' : 'person',
            salutation: c.salutation,
            firstName: c.first,
            lastName: c.last,
            email: c.email,
            phone: c.phone,
            companyName: c.company || null,
            country: 'Nepal',
            propertyId: PROP_ID,
          }
        }).catch(() => {})
      }
      console.log(`  ✅ BookingContact: ${Math.min(contacts.length, reservations.length)} contacts created`)
    }
  }

  // ─── 23. GuestDocument ─────────────────────────────────────
  {
    const existing = await db.guestDocument.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  GuestDocument already has ${existing} records — skipping`)
    } else {
      const checkedIn = reservations.filter(r => r.status === 'checked_in')
      for (const resv of checkedIn.slice(0, 5)) {
        const guest = guests.find(g => g.id === resv.guestId)
        const isNepali = guest?.nationality === 'Nepali' || !guest?.nationality
        await db.guestDocument.create({
          data: {
            reservationId: resv.id,
            guestId: resv.guestId,
            docType: isNepali ? 'national_id' : 'passport',
            docNumber: isNepali ? `${rand(10, 99)}-${rand(10000000, 99999999)}` : `${pick(['A','B','K','N'])}${rand(1000000, 9999999)}`,
            issueCountry: isNepali ? 'Nepal' : (guest?.country || 'India'),
            notes: isNepali ? 'Nagarik Praman Patra (Citizenship)' : 'Passport verified at check-in',
            propertyId: PROP_ID,
          }
        })
      }
      console.log('  ✅ GuestDocument: ID documents for checked-in guests')
    }
  }

  // ─── 24. LoyaltyTransaction ────────────────────────────────
  {
    const existing = await db.loyaltyTransaction.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  LoyaltyTransaction already has ${existing} records — skipping`)
    } else {
      for (const guest of guests.slice(0, 8)) {
        // Earn points
        await db.loyaltyTransaction.create({
          data: { guestId: guest.id, type: 'earn', points: rand(200, 1500), description: 'Stay loyalty points', reference: `GUEST-${guest.id.slice(-4)}`, createdBy: 'system', propertyId: PROP_ID }
        })
        // Some guests redeem
        if (rand(0, 1) === 1) {
          await db.loyaltyTransaction.create({
            data: { guestId: guest.id, type: 'redeem', points: -rand(100, 500), description: 'Room upgrade redemption', reference: `REDEEM-${rand(1000, 9999)}`, createdBy: 'system', propertyId: PROP_ID }
          })
        }
      }
      console.log('  ✅ LoyaltyTransaction: points for 8 guests')
    }
  }

  // ─── 25. Campaign ──────────────────────────────────────────
  {
    const existing = await db.campaign.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Campaign already has ${existing} records — skipping`)
    } else {
      await db.campaign.createMany({
        data: [
          { name: 'Dashain Festival Promo 2025', type: 'promo', status: 'active', segment: 'all_guests', subject: 'Special Dashain Rates — Up to 25% Off!', content: 'Celebrate Dashain at Meridian Hotel with special room rates and complimentary breakfast.', startDate: '2025-10-01', endDate: '2025-10-25', sentCount: 450, openCount: 180, clickCount: 45, conversionCount: 12, budget: 50000, cost: 35000, createdBy: 'admin-001', propertyId: PROP_ID },
          { name: 'Corporate Loyalty Q4', type: 'email', status: 'active', segment: 'corporate', subject: 'Exclusive Corporate Rate — Meridian Hotel', content: 'Book your corporate stays with us and enjoy negotiated rates plus loyalty benefits.', startDate: '2025-10-01', endDate: '2025-12-31', sentCount: 120, openCount: 55, clickCount: 18, conversionCount: 5, budget: 25000, cost: 15000, createdBy: 'admin-001', propertyId: PROP_ID },
        ]
      })
      console.log('  ✅ Campaign: 2 campaigns created')
    }
  }

  // ─── 26. StockMovement ─────────────────────────────────────
  {
    const existing = await db.stockMovement.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  StockMovement already has ${existing} records — skipping`)
    } else {
      if (inventoryItems.length === 0) {
        console.log('  ⏭️  No inventory items — skipping stock movements')
      } else {
        for (let i = 0; i < 30; i++) {
          const item = pick(inventoryItems)
          const type = pick(['purchase', 'sale', 'adjustment', 'return'] as const)
          const qty = type === 'sale' ? -rand(1, 20) : rand(1, 50)
          await db.stockMovement.create({
            data: {
              inventoryItemId: item.id,
              type,
              quantity: qty,
              reference: type === 'purchase' ? `PO-${rand(1000, 9999)}` : type === 'sale' ? `ORD-${rand(1000, 9999)}` : null,
              notes: `${type} of ${item.name}`,
              createdAt: daysFromNow(-rand(0, 14)),
              propertyId: PROP_ID,
            }
          })
        }
        console.log('  ✅ StockMovement: 30 movements created')
      }
    }
  }

  // ─── 27. Recipe + RecipeIngredient ─────────────────────────
  {
    const existing = await db.recipe.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Recipe already has ${existing} records — skipping`)
    } else {
      if (outlets.length === 0 || inventoryItems.length === 0) {
        console.log('  ⏭️  No outlets or inventory items — skipping recipes')
      } else {
        const recipes = [
          { name: 'Dal Bhat Set', cat: 'food', servings: 1, instructions: 'Cook dal and rice separately. Serve with seasonal vegetables, pickle, and papad.' },
          { name: 'Chicken Momo', cat: 'food', servings: 4, instructions: 'Prepare chicken filling with spices, wrap in dough, steam for 15 minutes.' },
          { name: 'Mojito', cat: 'beverage', servings: 1, instructions: 'Muddle mint leaves and lime, add white rum, top with soda water.' },
          { name: 'Sel Roti', cat: 'food', servings: 8, instructions: 'Mix rice flour with sugar and ghee, shape into rings, deep fry until golden.' },
        ]

        for (const r of recipes) {
          const outlet = outlets[r.cat === 'beverage' ? Math.min(1, outlets.length - 1) : 0]
          const recipe = await db.recipe.create({
            data: {
              name: r.name,
              category: r.cat,
              outletId: outlet.id,
              servings: r.servings,
              instructions: r.instructions,
              isActive: true,
              propertyId: PROP_ID,
            }
          })

          // Add 2-3 ingredients per recipe
          const usedItems = new Set<string>()
          for (let ing = 0; ing < Math.min(3, inventoryItems.length); ing++) {
            const item = inventoryItems.find(ii => !usedItems.has(ii.id))
            if (!item) break
            usedItems.add(item.id)
            await db.recipeIngredient.create({
              data: {
                recipeId: recipe.id,
                inventoryItemId: item.id,
                quantity: randFloat(0.1, 2),
                unit: item.unit,
                propertyId: PROP_ID,
              }
            })
          }
        }
        console.log(`  ✅ Recipe + RecipeIngredient: ${recipes.length} recipes with ingredients`)
      }
    }
  }

  // ─── 28. TaxConfiguration ──────────────────────────────────
  {
    const existing = await db.taxConfiguration.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  TaxConfiguration already has ${existing} records — skipping`)
    } else {
      if (outlets.length === 0) {
        console.log('  ⏭️  No outlets — skipping tax configuration')
      } else {
        for (const outlet of outlets) {
          await db.taxConfiguration.createMany({
            data: [
              { name: 'VAT 13%', type: 'vat', rate: 13, isActive: true, isDefault: true, appliesTo: 'all', outletId: outlet.id, propertyId: PROP_ID },
              { name: 'Service Charge 10%', type: 'service_charge', rate: 10, isActive: true, isDefault: true, appliesTo: 'all', outletId: outlet.id, propertyId: PROP_ID },
            ]
          })
        }
        console.log(`  ✅ TaxConfiguration: created for ${outlets.length} outlets`)
      }
    }
  }

  // ─── 29. CompetitorRate ────────────────────────────────────
  {
    const existing = await db.competitorRate.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  CompetitorRate already has ${existing} records — skipping`)
    } else {
      const competitors = [
        { name: 'Hyatt Regency Kathmandu', std: 8000, dlx: 12000, ste: 22000 },
        { name: 'Radisson Hotel Kathmandu', std: 6000, dlx: 9000, ste: 16000 },
        { name: 'Shangri-La Hotel', std: 7000, dlx: 10000, ste: 18000 },
      ]

      for (const comp of competitors) {
        for (let d = 0; d < 7; d++) {
          const dateStr = daysAgoStr(d)
          await db.competitorRate.createMany({
            data: [
              { competitorName: comp.name, roomType: 'standard', date: dateStr, rate: comp.std + rand(-500, 500), currency: 'NPR', source: 'manual', occupancyPct: randFloat(55, 95), propertyId: PROP_ID },
              { competitorName: comp.name, roomType: 'deluxe', date: dateStr, rate: comp.dlx + rand(-500, 500), currency: 'NPR', source: 'manual', occupancyPct: randFloat(55, 95), propertyId: PROP_ID },
              { competitorName: comp.name, roomType: 'suite', date: dateStr, rate: comp.ste + rand(-1000, 1000), currency: 'NPR', source: 'manual', occupancyPct: randFloat(55, 95), propertyId: PROP_ID },
            ]
          })
        }
      }
      console.log(`  ✅ CompetitorRate: ${competitors.length} competitors × 7 days`)
    }
  }

  // ─── 30. FeatureFlag ───────────────────────────────────────
  {
    const existing = await db.featureFlag.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  FeatureFlag already has ${existing} records — skipping`)
    } else {
      await db.featureFlag.createMany({
        data: [
          { key: 'mobile_checkin', name: 'Mobile Check-In', description: 'Allow guests to check in via mobile app', enabled: true, category: 'front_desk', defaultValue: false, propertyId: PROP_ID },
          { key: 'ai_pricing', name: 'AI Dynamic Pricing', description: 'Use AI model for rate recommendations', enabled: false, category: 'revenue', defaultValue: false, propertyId: PROP_ID },
          { key: 'digital_key', name: 'Digital Room Key', description: 'Bluetooth-based digital room key access', enabled: false, category: 'front_desk', defaultValue: false, propertyId: PROP_ID },
          { key: 'auto_night_audit', name: 'Automated Night Audit', description: 'Run night audit automatically at 2 AM', enabled: true, category: 'operations', defaultValue: true, propertyId: PROP_ID },
        ]
      })
      console.log('  ✅ FeatureFlag: 4 feature flags created')
    }
  }

  // ─── 31. JobPosting + JobApplication ───────────────────────
  {
    const existing = await db.jobPosting.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  JobPosting already has ${existing} records — skipping`)
    } else {
      const postings = [
        { position: 'Front Desk Agent', dept: 'Front Office', type: 'Full-time', desc: 'Handle guest check-in/out, reservations, and concierge services', req: 'Bachelor degree, 1+ year hotel experience, fluent in English & Nepali', min: 20000, max: 30000, deadline: daysFromNowStr(30) },
        { position: 'Commis Chef', dept: 'F&B', type: 'Full-time', desc: 'Assist in food preparation and kitchen operations', req: 'Culinary diploma, 6+ months kitchen experience', min: 18000, max: 25000, deadline: daysFromNowStr(25) },
      ]

      for (const p of postings) {
        const posting = await db.jobPosting.create({
          data: {
            position: p.position,
            department: p.dept,
            employmentType: p.type,
            description: p.desc,
            requirements: p.req,
            salaryMin: p.min,
            salaryMax: p.max,
            status: 'Open',
            postedBy: 'admin-001',
            postedAt: new Date(),
            deadline: new Date(p.deadline),
            appliedCount: 3,
            propertyId: PROP_ID,
          }
        })

        // Add applications
        const applicants = [
          { name: 'Sunil Basnet', email: 'sunil@gmail.com', phone: '+977-9841111222', status: 'Interview' as const },
          { name: 'Anjali Magar', email: 'anjali@gmail.com', phone: '+977-9853333444', status: 'Applied' as const },
          { name: 'Rajiv Chaudhary', email: 'rajiv@gmail.com', phone: '+977-9805555666', status: 'Screening' as const },
        ]
        for (const a of applicants) {
          await db.jobApplication.create({
            data: {
              postingId: posting.id,
              applicantName: a.name,
              applicantEmail: a.email,
              applicantPhone: a.phone,
              status: a.status,
              notes: `Applied for ${p.position} position`,
              propertyId: PROP_ID,
            }
          })
        }
      }
      console.log(`  ✅ JobPosting + JobApplication: ${postings.length} postings with applications`)
    }
  }

  // ─── 32. Grievance + DisciplinaryAction ───────────────────
  {
    const existingGrievance = await db.grievance.count({ where: { propertyId: PROP_ID } })
    if (existingGrievance > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  Grievance already has ${existingGrievance} records — skipping`)
    } else {
      const emp1 = employees[3]
      const emp2 = employees[5]

      const grievance = await db.grievance.create({
        data: {
          grievanceNumber: 'GRV-2025-001',
          type: 'complaint',
          priority: 'medium',
          category: 'workplace',
          title: 'Irregular shift scheduling',
          description: 'Shifts are being changed without prior notice, affecting work-life balance and commute arrangements.',
          raisedById: emp1.id,
          raisedByName: `${emp1.firstName} ${emp1.lastName}`,
          raisedByDept: emp1.department,
          raisedDate: daysAgoStr(10),
          assignedToId: emp2.id,
          assignedToName: `${emp2.firstName} ${emp2.lastName}`,
          status: 'investigating',
          propertyId: PROP_ID,
        }
      })

      // Disciplinary action linked to a different issue
      const emp3 = employees[7]
      await db.disciplinaryAction.create({
        data: {
          grievanceId: grievance.id,
          employeeId: emp3.id,
          employeeName: `${emp3.firstName} ${emp3.lastName}`,
          employeeDept: emp3.department,
          actionType: 'verbal_warning',
          reason: 'Repeated late arrival to shift — 4 incidents in the past month',
          incidentDate: daysAgoStr(5),
          actionDate: daysAgoStr(3),
          issuedById: 'admin-001',
          issuedByName: 'Rajesh Sharma',
          effectiveFrom: daysAgoStr(3),
          status: 'issued',
          notes: 'Verbal warning issued per HR policy. Next incident will result in written warning.',
          propertyId: PROP_ID,
        }
      })
      console.log('  ✅ Grievance + DisciplinaryAction: 1 of each created')
    }
  }

  // ─── 33. StaffAnnouncement ─────────────────────────────────
  {
    const existing = await db.staffAnnouncement.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  StaffAnnouncement already has ${existing} records — skipping`)
    } else {
      await db.staffAnnouncement.createMany({
        data: [
          { title: 'Dashain Holiday Schedule', message: 'All staff must submit leave requests by Ashoj 15. Duty roster for Dashain period will be published by Ashoj 20.', category: 'general', pinned: true, active: true, createdBy: 'admin-001', propertyId: PROP_ID },
          { title: 'Mandatory Fire Drill — Jestha 5', message: 'All departments must participate in the fire evacuation drill on Jestha 5 at 10:00 AM. Attendance is mandatory.', category: 'urgent', pinned: false, active: true, createdBy: 'admin-001', propertyId: PROP_ID },
          { title: 'New POS System Training', message: 'Training sessions for the new POS system will be held next week. Schedule will be shared by department heads.', category: 'shift_update', department: 'F&B', pinned: false, active: true, createdBy: 'staff-003', propertyId: PROP_ID },
        ]
      })
      console.log('  ✅ StaffAnnouncement: 3 announcements created')
    }
  }

  // ─── 34. FixedAsset + DepreciationEntry ────────────────────
  {
    const existing = await db.fixedAsset.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  FixedAsset already has ${existing} records — skipping`)
    } else {
      const assets = [
        { name: 'Hotel Building', cat: 'building', loc: 'Thamel, Kathmandu', cost: 150000000, salvage: 5000000, life: 40, method: 'straight_line' },
        { name: 'Room Furniture Set (81 rooms)', cat: 'furniture', loc: 'All Floors', cost: 8100000, salvage: 500000, life: 10, method: 'straight_line' },
        { name: 'Split AC Units (100 pcs)', cat: 'equipment', loc: 'All Rooms', cost: 5000000, salvage: 500000, life: 8, method: 'straight_line' },
        { name: 'Kitchen Equipment', cat: 'equipment', loc: 'Main Kitchen', cost: 3500000, salvage: 350000, life: 7, method: 'straight_line' },
        { name: 'Hotel Vehicle - Toyota HiAce', cat: 'vehicles', loc: 'Parking Basement', cost: 4500000, salvage: 500000, life: 5, method: 'declining_balance' },
      ]

      for (const a of assets) {
        const annualDep = (a.cost - a.salvage) / a.life
        const monthlyDep = Math.round(annualDep / 12)
        const purchaseDate = '2020-04-01'
        const totalMonths = 58 // ~5 years since purchase
        const accDep = monthlyDep * totalMonths
        const netBook = a.cost - accDep

        const fixedAsset = await db.fixedAsset.create({
          data: {
            name: a.name,
            category: a.cat,
            location: a.loc,
            purchaseDate,
            purchaseCost: a.cost,
            salvageValue: a.salvage,
            usefulLifeYears: a.life,
            depreciationMethod: a.method,
            accumulatedDepreciation: accDep,
            netBookValue: Math.max(netBook, a.salvage),
            bookValue: Math.max(netBook, a.salvage),
            depreciationRate: a.method === 'declining_balance' ? 40 : 0,
            lastDepreciationDate: daysFromNow(-1),
            status: 'active',
            notes: `Purchased ${purchaseDate}. Annual depreciation: NPR ${annualDep.toLocaleString()}`,
            propertyId: PROP_ID,
          }
        })

        // Create depreciation entries for last 3 months
        for (let m = 3; m >= 1; m--) {
          const period = `2025-${String(new Date().getMonth() + 1 - m + 12).padStart(2, '0')}`.replace(/-(\d{3})/, (_, p) => `-${String((new Date().getMonth() + 1 - m + 12) % 12 || 12).padStart(2, '0')}`)
          const periodMonth = ((new Date().getMonth() - m + 12) % 12) + 1
          const periodStr = `2025-${String(periodMonth).padStart(2, '0')}`
          const bvBefore = a.cost - monthlyDep * (totalMonths - m)
          const bvAfter = bvBefore - monthlyDep
          await db.depreciationEntry.create({
            data: {
              assetId: fixedAsset.id,
              period: periodStr,
              amount: monthlyDep,
              method: a.method,
              bookValueBefore: bvBefore,
              bookValueAfter: Math.max(bvAfter, a.salvage),
              propertyId: PROP_ID,
            }
          }).catch(() => {})
        }
      }
      console.log(`  ✅ FixedAsset + DepreciationEntry: ${assets.length} assets with monthly depreciation`)
    }
  }

  // ─── 35. ProfitCenter ──────────────────────────────────────
  {
    const existing = await db.profitCenter.count({ where: { propertyId: PROP_ID } })
    if (existing > 0 && !process.env.SEED_FORCE) {
      console.log(`  ⏭️  ProfitCenter already has ${existing} records — skipping`)
    } else {
      const currentMonth = `2025-${String(new Date().getMonth() + 1).padStart(2, '0')}`
      const profitCenters = [
        { name: 'Room Revenue', code: 'PC-ROOM', revenue: 2800000, directCosts: 280000, laborCosts: 450000, materialCosts: 50000, overheadCosts: 200000 },
        { name: 'F&B Revenue', code: 'PC-FB', revenue: 950000, directCosts: 380000, laborCosts: 320000, materialCosts: 200000, overheadCosts: 95000 },
        { name: 'Banquet & Events', code: 'PC-BANQ', revenue: 450000, directCosts: 135000, laborCosts: 80000, materialCosts: 60000, overheadCosts: 45000 },
        { name: 'Spa & Wellness', code: 'PC-SPA', revenue: 180000, directCosts: 36000, laborCosts: 66000, materialCosts: 20000, overheadCosts: 18000 },
      ]

      for (const pc of profitCenters) {
        const grossProfit = pc.revenue - pc.directCosts - pc.laborCosts - pc.materialCosts
        const marginPct = Math.round((grossProfit / pc.revenue) * 100) / 100
        await db.profitCenter.create({
          data: {
            name: pc.name,
            code: pc.code,
            revenue: pc.revenue,
            directCosts: pc.directCosts,
            laborCosts: pc.laborCosts,
            materialCosts: pc.materialCosts,
            overheadCosts: pc.overheadCosts,
            grossProfit,
            marginPct,
            active: true,
            period: currentMonth,
            propertyId: PROP_ID,
          }
        })
      }
      console.log(`  ✅ ProfitCenter: ${profitCenters.length} profit centers created`)
    }
  }

  // ─── Final Summary ─────────────────────────────────────────
  console.log('\n✅ Supplement seed complete!')

  // Print counts for all seeded tables
  const tableCounts: Record<string, number> = {}
  const models = [
    'ledgerAccount', 'journalEntry', 'journalEntryLine', 'accountingPeriod', 'budget',
    'bankAccount', 'bankTransaction', 'invoice', 'invoiceLineItem', 'costCenter', 'reconciliation',
    'department', 'salaryStructure', 'benefitPlan', 'deductionType', 'employeeBenefit', 'employeeDeduction',
    'leaveRequest', 'shiftAssignment', 'overtimeEntry', 'performanceReview', 'trainingSession', 'trainingEnrollment',
    'nightAudit', 'roomRatePosting', 'bookingContact', 'guestDocument', 'loyaltyTransaction', 'campaign',
    'stockMovement', 'recipe', 'recipeIngredient', 'taxConfiguration', 'competitorRate', 'featureFlag',
    'jobPosting', 'jobApplication', 'grievance', 'disciplinaryAction', 'staffAnnouncement',
    'fixedAsset', 'depreciationEntry', 'profitCenter',
  ]
  for (const m of models) {
    try {
      tableCounts[m] = await (db as any)[m].count({ where: { propertyId: PROP_ID } })
    } catch { /* skip */ }
  }
  console.log('\n📊 Table counts:')
  for (const [m, c] of Object.entries(tableCounts)) {
    console.log(`   ${m}: ${c}`)
  }
}

main()
  .catch((e) => {
    console.error('❌ Supplement seed failed:', e)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
