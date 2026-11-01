'use client'
import { toast } from 'sonner'

import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { formatNPR } from '@/lib/utils'
import {
  Card, CardContent, CardHeader, CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { usePropertyStore } from '@/lib/store'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Printer, Mail, User, Building2, Calendar, FileText,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface EmployeeOption {
  id: string
  firstName: string
  lastName: string
  department: string
  position: string
}

interface PayslipData {
  employee: {
    id: string
    name: string
    department: string
    position: string
    hireDate: string | null
  }
  month: string
  earnings: {
    basicSalary: number
    hra: number
    da: number
    transport: number
    medical: number
    specialAllow: number
    benefits: { id: string; name: string; type: string; amount: number; frequency: string }[]
    totalBenefits: number
    grossEarnings: number
  }
  overtime: number
  deductions: {
    items: { id: string; name: string; type: string; amount: number; frequency: string }[]
    totalDeductions: number
  }
  summary: {
    grossPay: number
    totalDeductions: number
    netPay: number
  }
  employerContributions: {
    providentFund: number
    socialSecurityFund: number
    total: number
  }
  payrollStatus: string
  processedAt: string | null
}

function formatMonthLabel(monthStr: string): string {

  const [year, month] = monthStr.split('-').map(Number)
  const d = new Date(year, month - 1, 1)
  return d.toLocaleString('default', { month: 'long', year: 'numeric' })
}

function getMonthStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

// ── Payslip Document ─────────────────────────────────────────
function PayslipDocument({ data }: { data: PayslipData }) {
  return (
    <div id="payslip-print" className="print:p-0">
      {/* Company Header */}
      <div className="text-center mb-6">
        <h1 className="text-xl font-bold text-gray-800 dark:text-gray-100">Meridian Hotel</h1>
        <p className="text-xs text-muted-foreground">Kathmandu, Nepal</p>
        <Separator className="my-3" />
        <h2 className="text-lg font-semibold text-gray-700 dark:text-gray-200">PAY SLIP</h2>
        <p className="text-sm text-muted-foreground">{formatMonthLabel(data.month)}</p>
      </div>

      {/* Employee Info */}
      <Card className="mb-4">
        <CardContent className="p-4">
          <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-sm">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Name:</span>
              <span className="font-medium">{data.employee?.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Department:</span>
              <span className="font-medium">{data.employee?.department}</span>
            </div>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Employee ID:</span>
              <span className="font-mono text-xs">{data.employee?.id}</span>
            </div>
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Designation:</span>
              <span className="font-medium">{data.employee?.position}</span>
            </div>
            {data.employee?.hireDate && (
              <div className="flex items-center gap-2 col-span-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <span className="text-muted-foreground">Hire Date:</span>
                <span className="font-medium">{data.employee?.hireDate}</span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Earnings & Deductions Side-by-Side */}
      <div className="grid md:grid-cols-2 gap-4 mb-4">
        {/* Earnings */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-green-700 dark:text-green-400">Earnings</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Component</TableHead>
                  <TableHead className="text-right text-xs">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="text-xs">Basic Salary</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.basicSalary)}</TableCell>
                </TableRow>
                {data.earnings.hra > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">HRA</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.hra)}</TableCell>
                  </TableRow>
                )}
                {data.earnings.da > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">DA</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.da)}</TableCell>
                  </TableRow>
                )}
                {data.earnings.transport > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">Transport</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.transport)}</TableCell>
                  </TableRow>
                )}
                {data.earnings.medical > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">Medical</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.medical)}</TableCell>
                  </TableRow>
                )}
                {data.earnings.specialAllow > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">Special Allowance</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.earnings.specialAllow)}</TableCell>
                  </TableRow>
                )}
                {data.overtime > 0 && (
                  <TableRow>
                    <TableCell className="text-xs">Overtime</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(data.overtime)}</TableCell>
                  </TableRow>
                )}
                {data.earnings.benefits.map(b => (
                  <TableRow key={b.id}>
                    <TableCell className="text-xs">{b.name}</TableCell>
                    <TableCell className="text-right text-xs font-mono">{formatNPR(b.amount)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-green-50 dark:bg-green-950/30 font-semibold">
                  <TableCell className="text-xs">Total Earnings</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatNPR(data.summary.grossPay)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Deductions */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-red-700 dark:text-red-400">Deductions</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Component</TableHead>
                  <TableHead className="text-right text-xs">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data.deductions?.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={2} className="text-xs text-muted-foreground text-center">No deductions</TableCell>
                  </TableRow>
                ) : (
                  (data.deductions?.items ?? []).map(d => (
                    <TableRow key={d.id}>
                      <TableCell className="text-xs">{d.name}</TableCell>
                      <TableCell className="text-right text-xs font-mono">{formatNPR(d.amount)}</TableCell>
                    </TableRow>
                  ))
                )}
                <TableRow className="bg-red-50 dark:bg-red-950/30 font-semibold">
                  <TableCell className="text-xs">Total Deductions</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatNPR(data.summary.totalDeductions)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Net Pay Summary */}
      <Card className="mb-4 border-2">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Net Pay</p>
              <p className="text-2xl font-bold text-green-700 dark:text-green-400">{formatNPR(data.summary.netPay)}</p>
            </div>
            <div className="text-right">
              <Badge
                variant={data.payrollStatus === 'paid' ? 'default' : data.payrollStatus === 'processed' ? 'secondary' : 'outline'}
                className="text-xs"
              >
                {data.payrollStatus === 'not_processed' ? 'Not Processed' : data.payrollStatus.charAt(0).toUpperCase() + data.payrollStatus.slice(1)}
              </Badge>
              {data.processedAt && (
                <p className="text-[10px] text-muted-foreground mt-1">
                  Processed: {new Date(data.processedAt).toLocaleDateString()}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Employer Contributions */}
      <Card className="mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs text-muted-foreground">Employer Contributions</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Component</TableHead>
                <TableHead className="text-right text-xs">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="text-xs">Provident Fund (Employer)</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatNPR(data.employerContributions.providentFund)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="text-xs">Social Security Fund (Employer)</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatNPR(data.employerContributions.socialSecurityFund)}</TableCell>
              </TableRow>
              <TableRow className="font-semibold bg-muted/50">
                <TableCell className="text-xs">Total Employer Contribution</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatNPR(data.employerContributions.total)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Footer */}
      <div className="mt-6 text-center text-[10px] text-muted-foreground print:text-gray-400">
        <p>This is a computer-generated payslip and does not require a signature.</p>
        <p>Meridian Hotel — Kathmandu, Nepal</p>
      </div>
    </div>
  )
}

// ── Main View ────────────────────────────────────────────────
export function PayslipView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const today = new Date()
  const [selectedEmployee, setSelectedEmployee] = useState<string>('')
  const [selectedMonth, setSelectedMonth] = useState(getMonthStr(today))

  // Fetch employees for dropdown
  const { data: employees, isLoading: employeesLoading } = useQuery<EmployeeOption[]>({
    queryKey: ['employees-list', pid],
    queryFn: () => apiFetch('/api/employees?take=200'),
  })

  // Fetch payslip data
  const { data: payslip, isLoading: payslipLoading, isError: payslipIsError, error: payslipError, refetch: refetchPayslip } = useQuery<PayslipData>({
    queryKey: ['payslip', pid, selectedEmployee, selectedMonth],
    queryFn: () => apiFetch(`/api/payroll/payslip?employeeId=${selectedEmployee}&month=${selectedMonth}`),
    enabled: !!selectedEmployee && !!selectedMonth,
  })

  const handlePrint = () => {
    window.print()
  }

  const handleEmail = () => {
    toast.info('Email payslip feature coming soon')
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6 overflow-y-auto">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200">Payslip</h1>
          <p className="text-xs text-muted-foreground">Generate and view employee payslips</p>
        </div>
        {payslip && (
          <div className="flex items-center gap-2 print:hidden">
            <Button variant="outline" size="sm" className="gap-1.5 h-7 text-xs" onClick={handleEmail}>
              <Mail className="h-3.5 w-3.5" />
              Email
            </Button>
            <Button size="sm" className="gap-1.5 h-7 text-xs" onClick={handlePrint}>
              <Printer className="h-3.5 w-3.5" />
              Print / Download
            </Button>
          </div>
        )}
      </div>

      {/* Employee & Month Selection */}
      <Card className="print:hidden">
        <CardContent className="p-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label className="text-xs">Employee</Label>
              <Select value={selectedEmployee} onValueChange={setSelectedEmployee}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select employee" />
                </SelectTrigger>
                <SelectContent>
                  {employeesLoading ? (
                    <SelectItem value="loading" disabled>Loading...</SelectItem>
                  ) : (
                    employees?.map(emp => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName} — {emp.department}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label className="text-xs">Month</Label>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="h-8 text-xs rounded-md border border-input bg-background px-3 text-foreground"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Payslip Content */}
      {!selectedEmployee ? (
        <Card>
          <CardContent className="p-4">
            <EmptyState
              icon={FileText}
              title="Select an employee and month"
              description="Choose an employee and month above to generate their payslip."
            />
          </CardContent>
        </Card>
      ) : payslipLoading ? (
        // ② Loading State — payslip query in flight (document panel)
        <Card>
          <CardContent className="p-4">
            <LoadingState variant="detail" label="Loading payslip…" />
          </CardContent>
        </Card>
      ) : payslipIsError ? (
        // ③ Error State — payslip query failed
        <Card>
          <CardContent className="p-4">
            <ErrorState
              message={(payslipError as Error)?.message}
              onRetry={() => void refetchPayslip()}
              retryLabel="Reload payslip"
            />
          </CardContent>
        </Card>
      ) : payslip ? (
        <PayslipDocument data={payslip} />
      ) : null}
    </div>
  )
}
