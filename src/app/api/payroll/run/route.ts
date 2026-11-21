import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { getSalaryBreakdown, type CompanyFundType } from '@/lib/nepal-compliance/payroll-engine'
import type { MaritalStatus } from '@/lib/nepal-compliance/tax-engine'
import { postPayrollRun } from '@/lib/accounting/auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Payroll run pipeline — generates engine-computed payroll for every active
 * employee of a month, using the Nepal compliance engines as the single
 * source of truth (FY 2081/82 slabs, EPF/SSF, CIT, insurance rebates).
 *
 *   POST  /api/payroll/run   { month, companyFundType? }  → generate (idempotent)
 *   PATCH /api/payroll/run   { month, action: 'approve' } → flip to processed
 *                                                         + ONE consolidated GL journal
 *
 * Per-employee inputs:
 *   gross      = SalaryStructure(base+hra+da+transport+medical+special) ∥ Employee.salary
 *   variable   = gross − basic + allowance-type EmployeeBenefits
 *   overtime   = Σ approved OvertimeEntry.otAmount for the month
 *   deductions = engine-computed EPF/SSF + TDS + CIT + insurance
 *              + misc EmployeeDeductions (advances/loans) not already statutory
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const r2 = (n: number) => Math.round(n * 100) / 100

/** Engine-computed statutory deduction names we must NOT double count */
const STATUTORY_PATTERNS = [
  /provident|epf|\bpf\b/i,
  /social security|\bssf\b/i,
  /cit|citizen/i,
  /income tax|\btds\b|tax/i,
]

function isStatutory(name: string): boolean {
  return STATUTORY_PATTERNS.some((p) => p.test(name))
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  try {
    const body = await request.json()
    const month: string = body.month
    if (!MONTH_RE.test(month ?? '')) {
      return cachedError('Invalid month — expected YYYY-MM', 400)
    }
    const companyFundType: CompanyFundType = body.companyFundType === 'EPF' ? 'EPF' : 'SSF'
    const propertyId = await resolvePropertyId(request)

    // Idempotency — employees already having a payroll row for this month are skipped
    const existingRows = await db.payroll.findMany({
      where: { month, propertyId },
      select: { employeeId: true },
    })
    const alreadyDone = new Set(existingRows.map((r) => r.employeeId))

    const employees = await db.employee.findMany({
      where: { propertyId, status: { in: ['active', 'on_leave'] } },
      select: {
        id: true, firstName: true, lastName: true, department: true,
        position: true, salary: true, hireDate: true,
      },
    })

    // Salary structures + benefits + deductions in bulk (avoid N+1)
    const empIds = employees.map((e) => e.id)
    const [structures, benefits, deductionsRows] = await Promise.all([
      db.salaryStructure.findMany({
        where: { propertyId, employeeId: { in: empIds } },
        select: { employeeId: true, baseSalary: true, hra: true, da: true, transport: true, medical: true, specialAllow: true },
      }),
      db.employeeBenefit.findMany({
        where: { propertyId, employeeId: { in: empIds } },
        select: { employeeId: true, name: true, type: true, amount: true },
      }),
      db.employeeDeduction.findMany({
        where: { propertyId, employeeId: { in: empIds } },
        select: { employeeId: true, name: true, amount: true },
      }),
    ])

    // Approved OT per employee for the month (single grouped query)
    const otGrouped = await db.overtimeEntry.groupBy({
      by: ['employeeId'],
      where: { propertyId, status: 'approved', date: { startsWith: month } },
      _sum: { otAmount: true },
    })
    const otPerEmployee = new Map(otGrouped.map((g) => [g.employeeId, g._sum.otAmount ?? 0]))

    const structureMap = new Map(structures.map((s) => [s.employeeId, s]))
    const benefitsMap = new Map<string, typeof benefits>()
    for (const b of benefits) {
      const list = benefitsMap.get(b.employeeId) ?? []
      list.push(b)
      benefitsMap.set(b.employeeId, list)
    }
    const deductionsMap = new Map<string, typeof deductionsRows>()
    for (const d of deductionsRows) {
      const list = deductionsMap.get(d.employeeId) ?? []
      list.push(d)
      deductionsMap.set(d.employeeId, list)
    }

    const created: string[] = []
    const skipped: string[] = []
    const noSalary: string[] = []
    const warnings: string[] = []
    let totalGross = 0, totalVariable = 0, totalOt = 0, totalDed = 0, totalNet = 0

    for (const emp of employees) {
      if (alreadyDone.has(emp.id)) {
        skipped.push(`${emp.firstName} ${emp.lastName}`)
        continue
      }

      const structure = structureMap.get(emp.id)
      let basic = 0
      let variable = 0
      if (structure) {
        basic = structure.baseSalary
        variable = structure.hra + structure.da + structure.transport + structure.medical + structure.specialAllow
      } else if (!emp.salary || emp.salary <= 0) {
        noSalary.push(`${emp.firstName} ${emp.lastName}`)
        continue
      }

      const grossSalary = structure ? basic + Math.max(0, variable) : (emp.salary ?? 0)

      // Allowance-type benefits add to variable pay
      const empBenefits = benefitsMap.get(emp.id) ?? []
      const allowanceBenefits = empBenefits
        .filter((b) => b.type === 'allowance')
        .reduce((s, b) => s + b.amount, 0)

      // Misc (non-statutory) deductions: advances, loans, fines
      const empDeductions = deductionsMap.get(emp.id) ?? []
      const miscDeductions = empDeductions
        .filter((d) => !isStatutory(d.name))
        .reduce((s, d) => s + d.amount, 0)

      const overtime = r2(otPerEmployee.get(emp.id) ?? 0)
      // OT is taxable salary — include in the engine's gross
      const grossForTax = grossSalary + allowanceBenefits + overtime

      const breakdown = getSalaryBreakdown(
        grossForTax,
        companyFundType,
        'unmarried' as MaritalStatus, // conservative default (model lacks marital status)
        {
          ...(structure ? { basicSalary: basic, allowances: Math.max(0, variable) + allowanceBenefits } : {}),
          additionalDeductions: miscDeductions,
        },
      )

      if (breakdown.netSalary < 0) {
        warnings.push(`${emp.firstName} ${emp.lastName}: net pay is negative (deductions exceed gross)`)
      }

      const baseSalary = structure ? basic : breakdown.basicSalary
      const variablePay = r2((structure ? Math.max(0, variable) : grossSalary - breakdown.basicSalary) + allowanceBenefits)
      const totalDeductions = r2(breakdown.totalDeductions)
      const netPay = r2(breakdown.netSalary)

      await withRetry(() =>
        db.payroll.create({
          data: {
            employeeId: emp.id,
            employeeName: `${emp.firstName} ${emp.lastName}`,
            department: emp.department,
            position: emp.position,
            month,
            baseSalary: r2(baseSalary),
            variablePay,
            overtime,
            deductions: totalDeductions,
            netPay,
            status: 'pending',
            processedBy: `${auth.user.firstName} ${auth.user.lastName}`.trim(),
            processedAt: new Date(),
            propertyId,
          },
        }),
      )

      created.push(`${emp.firstName} ${emp.lastName}`)
      totalGross += baseSalary
      totalVariable += variablePay
      totalOt += overtime
      totalDed += totalDeductions
      totalNet += netPay
    }

    afterMutation('hr')
    broadcastEvent('payroll:run_generated', { month, created: created.length, skipped: skipped.length })

    return NextResponse.json({
      month,
      companyFundType,
      created: created.length,
      skipped: skipped.length,
      noSalary: noSalary.length,
      noSalaryNames: noSalary,
      warnings,
      summary: {
        totalGross: r2(totalGross),
        totalVariable: r2(totalVariable),
        totalOvertime: r2(totalOt),
        totalDeductions: r2(totalDed),
        totalNet: r2(totalNet),
      },
    }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Payroll run POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to generate payroll run', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  try {
    const body = await request.json()
    const month: string = body.month
    const action = body.action
    if (!MONTH_RE.test(month ?? '')) {
      return cachedError('Invalid month — expected YYYY-MM', 400)
    }
    if (action !== 'approve') {
      return cachedError("Invalid action — expected 'approve'", 400)
    }
    const propertyId = await resolvePropertyId(request)
    const approver = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

    // Totals from ALL records of the month so the consolidated journal always
    // reconciles — even if a previous approve crashed after updateMany but
    // before the journal posted (journal post is idempotent by reference).
    const allRecords = await db.payroll.findMany({
      where: { month, propertyId },
      select: { id: true, status: true, baseSalary: true, variablePay: true, overtime: true, deductions: true, netPay: true },
    })
    if (allRecords.length === 0) {
      return cachedError('No payroll records for this month — generate a run first', 409)
    }
    const pendingCount = allRecords.filter((r) => r.status === 'pending').length

    // Totals for the consolidated journal. The Payroll row stores a single
    // `deductions` figure, so the run-level journal credits the full statutory
    // total to 2040 Staff Deductions Payable; per-item TDS/PF/SSF splits stay
    // visible on each payslip (engine itemizes at generation time).
    const totals = allRecords.reduce((acc, r) => ({
      grossPay: acc.grossPay + r.baseSalary + r.variablePay,
      overtime: acc.overtime + r.overtime,
      tds: 0,
      otherDeductions: acc.otherDeductions + r.deductions,
      netPay: acc.netPay + r.netPay,
      employeeCount: acc.employeeCount + 1,
    }), { grossPay: 0, overtime: 0, tds: 0, otherDeductions: 0, netPay: 0, employeeCount: 0 })

    if (pendingCount > 0) {
      await withRetry(() =>
        db.payroll.updateMany({
          where: { month, propertyId, status: 'pending' },
          data: { status: 'processed', processedBy: approver, processedAt: new Date() },
        }),
      )
    }

    // ONE consolidated journal for the whole run (idempotent by reference)
    const postResult = await postPayrollRun({
      month,
      postedBy: approver,
      propertyId,
      totals: {
        grossPay: totals.grossPay,
        overtime: totals.overtime,
        tds: totals.tds,
        otherDeductions: totals.otherDeductions,
        netPay: totals.netPay,
        employeeCount: totals.employeeCount,
      },
    })

    afterMutation('hr')
    afterMutation('accounting')
    broadcastEvent('payroll:run_approved', { month, processed: totals.employeeCount, posted: postResult.posted })

    return NextResponse.json({
      month,
      processed: totals.employeeCount,
      journal: postResult,
      summary: {
        totalGross: r2(totals.grossPay),
        totalOvertime: r2(totals.overtime),
        totalDeductions: r2(totals.otherDeductions),
        totalNet: r2(totals.netPay),
      },
    }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Payroll run PATCH error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to approve payroll run', 500, msg.substring(0, 300))
  }
}
