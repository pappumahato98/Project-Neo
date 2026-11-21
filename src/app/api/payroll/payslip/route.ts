import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { getSalaryBreakdown } from '@/lib/nepal-compliance/payroll-engine'
import type { MaritalStatus } from '@/lib/nepal-compliance/tax-engine'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const employeeId = searchParams.get('employeeId')
    const month = searchParams.get('month') // e.g. "2025-07"

    if (!employeeId || !month) {
      return cachedError('employeeId and month query params are required', 400)
    }
    const propertyId = await resolvePropertyId(request)

    // Fetch employee (tenant-scoped)
    const employee = await db.employee.findFirst({
      where: { id: employeeId, propertyId },
      include: {
        benefits: { where: { isActive: true } },
        deductions: { where: { isActive: true } },
      },
    })

    if (!employee) {
      return cachedError('Employee not found', 404)
    }

    // Fetch salary structure (compound unique [employeeId, propertyId] —
    // findUnique({ where: { employeeId } }) is invalid and throws at runtime)
    const salaryStructure = await db.salaryStructure.findFirst({
      where: { employeeId, propertyId },
    })

    // Fetch payroll record for the month
    const payroll = await db.payroll.findFirst({
      where: { employeeId, month },
    })

    // Compute earnings
    const basicSalary = salaryStructure?.baseSalary ?? employee.salary ?? 0
    const hra = salaryStructure?.hra ?? 0
    const da = salaryStructure?.da ?? 0
    const transport = salaryStructure?.transport ?? 0
    const medical = salaryStructure?.medical ?? 0
    const specialAllow = salaryStructure?.specialAllow ?? 0

    // Benefits as allowances
    const benefits = employee.benefits.map(b => ({
      id: b.id,
      name: b.name,
      type: b.type,
      amount: b.amount,
      frequency: b.frequency,
    }))
    const totalBenefits = benefits.reduce((s, b) => s + b.amount, 0)

    const grossEarnings = basicSalary + hra + da + transport + medical + specialAllow + totalBenefits

    // Compute deductions
    const deductions = employee.deductions.map(d => ({
      id: d.id,
      name: d.name,
      type: d.type,
      amount: d.amount,
      frequency: d.frequency,
    }))
    const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0)

    // Overtime from payroll
    const overtime = payroll?.overtime ?? 0

    // ── Nepal compliance engine — single source of truth ──
    // FY 2081/82 slabs, SSF (31% total: 20% employer + 11% employee) or
    // EPF (10%+10%), CIT rebate, insurance caps, monthly TDS (Sec 88).
    const allowanceBenefits = employee.benefits
      .filter(b => b.type === 'allowance')
      .reduce((s, b) => s + b.amount, 0)
    const miscDeductions = employee.deductions
      .filter(d => !/provident|epf|\bpf\b|social security|\bssf\b|cit|income tax|\btds\b|tax/i.test(d.name))
      .reduce((s, d) => s + d.amount, 0)

    const grossForTax = grossEarnings + overtime
    const breakdown = getSalaryBreakdown(
      grossForTax,
      'SSF',
      'unmarried' as MaritalStatus, // conservative default
      {
        ...(salaryStructure ? { basicSalary, allowances: grossEarnings - basicSalary } : {}),
        additionalDeductions: miscDeductions,
      },
    )

    const netPay = breakdown.netSalary

    // Employer contributions per Nepal rules (engine-derived)
    const employerSSF = breakdown.ssf?.employerContribution ?? 0
    const employerPF = breakdown.epf?.employerContribution ?? 0
    const totalEmployerContribution = employerSSF + employerPF

    const statutoryBreakdown = {
      ssf: breakdown.ssf ? {
        employee: breakdown.ssf.employeeContribution,
        employer: breakdown.ssf.employerContribution,
        total: breakdown.ssf.total,
      } : null,
      epf: breakdown.epf ? {
        employee: breakdown.epf.employeeContribution,
        employer: breakdown.epf.employerContribution,
      } : null,
      monthlyTDS: breakdown.monthlyTDS,
      cit: breakdown.citDeduction,
      insurance: breakdown.insuranceDeduction,
      annualTaxableIncome: breakdown.annualTaxableIncome,
    }

    const payslip = {
      employee: {
        id: employee.id,
        name: `${employee.firstName} ${employee.lastName}`,
        department: employee.department,
        position: employee.position,
        hireDate: employee.hireDate ? employee.hireDate.toISOString().slice(0, 10) : null,
      },
      month,
      earnings: {
        basicSalary,
        hra,
        da,
        transport,
        medical,
        specialAllow,
        benefits,
        totalBenefits,
        grossEarnings,
      },
      overtime,
      deductions: {
        items: deductions,
        totalDeductions,
        statutory: statutoryBreakdown,
      },
      summary: {
        grossPay: grossEarnings + overtime,
        totalDeductions: breakdown.totalDeductions,
        netPay,
      },
      employerContributions: {
        providentFund: employerPF,
        socialSecurityFund: employerSSF,
        total: totalEmployerContribution,
      },
      payrollStatus: payroll?.status ?? 'not_processed',
      processedAt: payroll?.processedAt ? payroll.processedAt.toISOString() : null,
    }

    return cachedJson(payslip, request, { tier: 'long' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Payslip API error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to generate payslip', 500, msg.substring(0, 300))
  }
}
