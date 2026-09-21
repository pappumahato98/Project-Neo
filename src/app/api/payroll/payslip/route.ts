import { NextRequest, NextResponse } from 'next/server'
import { db, isPoolTimeoutError, poolTimeoutResponse } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth
  try {
    const { searchParams } = new URL(request.url)
    const employeeId = searchParams.get('employeeId')
    const month = searchParams.get('month') // e.g. "2025-07"

    if (!employeeId || !month) {
      return cachedError('employeeId and month query params are required', 400)
    }

    // Fetch employee
    const employee = await db.employee.findUnique({
      where: { id: employeeId },
      include: {
        benefits: { where: { isActive: true } },
        deductions: { where: { isActive: true } },
      },
    })

    if (!employee) {
      return cachedError('Employee not found', 404)
    }

    // Fetch salary structure
    const salaryStructure = await db.salaryStructure.findUnique({
      where: { employeeId },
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

    const netPay = grossEarnings + overtime - totalDeductions

    // Employer contributions (PF matching @ 10% of basic, SSF @ 1% of basic)
    const employerPF = Math.round(basicSalary * 0.10)
    const employerSSF = Math.round(basicSalary * 0.01)
    const totalEmployerContribution = employerPF + employerSSF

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
      },
      summary: {
        grossPay: grossEarnings + overtime,
        totalDeductions,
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
