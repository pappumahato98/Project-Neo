'use client'
import { toast } from 'sonner'
import { useState, useMemo } from 'react'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import {
  Download, DollarSign, TrendingUp, TrendingDown, Users, Banknote,
  Loader2, FileText, Receipt, Calculator, Eye, Search, CheckCircle,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'

// ── Types ────────────────────────────────────────────────────
interface PayrollEmployee {
  id?: string
  employeeId: string
  name: string
  department: string
  position: string
  baseSalary: number
  variablePay: number
  overtime: number
  deductions: number
  netPay: number
  status?: string
}

interface DeptTotal {
  department: string
  employeeCount: number
  totalBaseSalary: number
  totalVariablePay: number
  totalDeductions: number
  totalNetPay: number
}

interface PayrollData {
  month: string
  employees: PayrollEmployee[]
  departmentTotals: DeptTotal[]
  summary: {
    totalBaseSalary: number
    totalVariablePay: number
    totalOvertime: number
    totalDeductions: number
    totalNetPay: number
    employeeCount: number
  }
}

function getMonthStr(date: Date): string {

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function getPreviousMonthStr(monthStr: string): string {
  const [year, month] = monthStr.split('-').map(Number)
  const d = new Date(year, month - 2, 1)
  return getMonthStr(d)
}

function formatMonthLabel(monthStr: string): string {
  const [year, month] = monthStr.split('-').map(Number)
  const d = new Date(year, month - 1, 1)
  return d.toLocaleString('default', { month: 'long', year: 'numeric' })
}

// Nepal standard deduction rates
const DEDUCTION_RATES = {
  providentFund: 0.10,
  socialSecurity: 0.01,
  professionalTax: 200,
}

function computeDeductions(baseSalary: number) {
  const pf = Math.round(baseSalary * DEDUCTION_RATES.providentFund)
  const ss = Math.round(baseSalary * DEDUCTION_RATES.socialSecurity)
  const pt = DEDUCTION_RATES.professionalTax
  const annual = baseSalary * 12
  let annualTax = 0
  if (annual > 1000000) annualTax = Math.round((annual - 1000000) * 0.30 + 125000)
  else if (annual > 700000) annualTax = Math.round((annual - 700000) * 0.25 + 50000)
  else if (annual > 400000) annualTax = Math.round((annual - 400000) * 0.20 + 1000)
  else if (annual > 200000) annualTax = Math.round((annual - 200000) * 0.10)
  const monthlyTax = Math.round(annualTax / 12)
  return { providentFund: pf, socialSecurity: ss, professionalTax: pt, incomeTax: monthlyTax, total: pf + ss + pt + monthlyTax }
}

function PayrollStatusBadge({ status }: { status?: string }) {
  if (!status || status === 'pending') {
    return <Badge variant="outline" className="text-[10px] bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300">Pending</Badge>
  }
  if (status === 'processed') {
    return <Badge variant="outline" className="text-[10px] bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300">Processed</Badge>
  }
  return <Badge variant="outline" className="text-[10px]">{status}</Badge>
}

export function PayrollView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const { navigateTo } = useNavigationStore()
  const today = new Date()
  const [selectedMonth, setSelectedMonth] = useState(getMonthStr(today))
  const [detailEmployee, setDetailEmployee] = useState<PayrollEmployee | null>(null)
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')

  const previousMonth = getPreviousMonthStr(selectedMonth)

  const { data, isLoading } = useQuery<PayrollData>({
    queryKey: ['payroll', pid, selectedMonth],
    queryFn: () => apiFetch(`/api/payroll?month=${selectedMonth}`),
  })

  const { data: prevData } = useQuery<PayrollData>({
    queryKey: ['payroll', pid, previousMonth],
    queryFn: () => apiFetch(`/api/payroll?month=${previousMonth}`),
  })

  const processMutation = useMutation({
    mutationFn: () => apiFetch('/api/payroll', {
      method: 'POST',
      body: JSON.stringify({ month: selectedMonth }),
    }),
    onSuccess: () => {
      toast.success('Payroll processed successfully')
      queryClient.invalidateQueries({ queryKey: ['payroll', pid] })
    },
    onError: () => toast.error('Failed to process payroll'),
  })

  // Mark individual payroll as processed
  const markProcessedFns = useMutation({
    mutationFn: ({ id }: { id: string }) => apiFetch('/api/payroll', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'processed', processedAt: new Date().toISOString() }),
    }),
    onSuccess: () => {
      toast.success('Payroll record marked as processed')
      queryClient.invalidateQueries({ queryKey: ['payroll', pid] })
    },
    onError: () => toast.error('Failed to update payroll status'),
  })

  // Mark all pending as processed
  const markAllProcessedMutation = useMutation({
    mutationFn: async () => {
      const pendingEmployees = (data?.employees ?? []).filter((e) => !e.status || e.status === 'pending')
      const results = await Promise.all(
        pendingEmployees.map((emp) =>
          emp.id ? apiFetch('/api/payroll', {
            method: 'PATCH',
            body: JSON.stringify({ id: emp.id, status: 'processed', processedAt: new Date().toISOString() }),
          }) : Promise.resolve(null)
        )
      )
      return results
    },
    onSuccess: () => {
      toast.success('All pending payroll records marked as processed')
      queryClient.invalidateQueries({ queryKey: ['payroll', pid] })
    },
    onError: () => toast.error('Failed to process payroll records'),
  })

  const handleExportPayroll = async () => {
    if (!data?.employees) { toast.error('No payroll data to export'); return }
    const headers = ['Employee Name', 'Position', 'Department', 'Base Salary', 'Variable Pay', 'Overtime', 'Deductions', 'Net Pay', 'Status']
    const rows = data.employees.map((emp: PayrollEmployee) => [
      emp.name, emp.position, emp.department, emp.baseSalary, emp.variablePay, emp.overtime, emp.deductions, emp.netPay, emp.status || 'pending',
    ])
    const footerRows = data.summary ? [[
      'TOTAL', '', '', data.summary.totalBaseSalary, data.summary.totalVariablePay, data.summary.totalOvertime ?? 0, data.summary.totalDeductions, data.summary.totalNetPay, '',
    ]] : undefined
    await exportToExcel(headers, rows, `payroll-${selectedMonth}`, { footerRows })
    toast.success('Payroll exported as Excel')
  }

  const trendTotalNetPay = prevData?.summary && data?.summary ? data.summary.totalNetPay - prevData.summary.totalNetPay : null
  const trendTotalBaseSalary = prevData?.summary && data?.summary ? data.summary.totalBaseSalary - prevData.summary.totalBaseSalary : null

  const detailDeductions = useMemo(() => {
    if (!detailEmployee) return null
    return computeDeductions(detailEmployee.baseSalary)
  }, [detailEmployee])

  // Available departments
  const departments = useMemo(() => {
    return [...new Set((data?.employees ?? []).map((e) => e.department))].sort()
  }, [data?.employees])

  // Filtered employees
  const filteredEmployees = useMemo(() => {
    let list = data?.employees ?? []
    if (departmentFilter !== 'all') {
      list = list.filter((e) => e.department === departmentFilter)
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase()
      list = list.filter((e) =>
        e.name.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q),
      )
    }
    return list
  }, [data?.employees, departmentFilter, searchQuery])

  // Pending/processed counts
  const pendingCount = (data?.employees ?? []).filter((e) => !e.status || e.status === 'pending').length
  const processedCount = (data?.employees ?? []).filter((e) => e.status === 'processed').length

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Monthly Payroll</h1>
          <p className="text-xs text-muted-foreground">Payroll summary for {data?.month || formatMonthLabel(selectedMonth)}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input type="month" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className="h-7 text-[11px] rounded-md border border-input bg-background px-2 text-foreground" />
          <Button variant="outline" size="sm" className="gap-2 h-7 text-[11px]" onClick={handleExportPayroll}>
            <Download className="h-3.5 w-3.5" /> Export
          </Button>
          {pendingCount > 0 && (
            <Button variant="outline" size="sm" className="gap-2 h-7 text-[11px] text-green-700 border-green-300 hover:bg-green-50 dark:text-green-400 dark:border-green-800" onClick={() => markAllProcessedMutation.mutate()} disabled={markAllProcessedMutation.isPending}>
              {markAllProcessedMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
              Mark All Processed
            </Button>
          )}
          <Button size="sm" className="gap-2 h-7 text-[11px]" onClick={() => processMutation.mutate()} disabled={processMutation.isPending}>
            {processMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Banknote className="h-3.5 w-3.5" />}
            Process Payroll
          </Button>
        </div>
      </div>

      {prevData?.summary && data?.summary && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>vs previous month ({formatMonthLabel(previousMonth)})</span>
          {trendTotalNetPay !== null && (
            <Badge variant="outline" className={cn(trendTotalNetPay >= 0 ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300' : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300', 'text-[10px]')}>
              {trendTotalNetPay >= 0 ? <TrendingUp className="h-3 w-3 mr-1" /> : <TrendingDown className="h-3 w-3 mr-1" />}
              {trendTotalNetPay >= 0 ? '+' : ''}{formatNPR(trendTotalNetPay)} net pay
            </Badge>
          )}
        </div>
      )}

      {/* Status Summary */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300 text-[10px]">
          {pendingCount} Pending
        </Badge>
        <Badge variant="outline" className="bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300 text-[10px]">
          {processedCount} Processed
        </Badge>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-2.5"><div className="flex items-center gap-2"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950"><Users className="h-4 w-4 text-blue-600" /></div><div><p className="text-[10px] text-muted-foreground">Employees</p><p className="text-lg font-bold">{data?.summary?.employeeCount ?? '—'}</p></div></div></Card>
        <Card className="p-2.5"><div className="flex items-center gap-2"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950"><DollarSign className="h-4 w-4 text-green-600" /></div><div><p className="text-[10px] text-muted-foreground">Base Salaries</p><p className="text-lg font-bold">{data?.summary ? formatNPR(data.summary.totalBaseSalary) : '—'}</p>{trendTotalBaseSalary !== null && trendTotalBaseSalary !== 0 && <p className={cn('text-[10px]', trendTotalBaseSalary > 0 ? 'text-green-600' : 'text-red-600')}>{trendTotalBaseSalary > 0 ? '+' : ''}{formatNPR(trendTotalBaseSalary)}</p>}</div></div></Card>
        <Card className="p-2.5"><div className="flex items-center gap-2"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950"><TrendingUp className="h-4 w-4 text-amber-600" /></div><div><p className="text-[10px] text-muted-foreground">Variable Pay</p><p className="text-lg font-bold">{data?.summary ? formatNPR(data.summary.totalVariablePay) : '—'}</p></div></div></Card>
        <Card className="p-2.5"><div className="flex items-center gap-2"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950"><Calculator className="h-4 w-4 text-red-600" /></div><div><p className="text-[10px] text-muted-foreground">Total Deductions</p><p className="text-lg font-bold text-red-600">{data?.summary ? formatNPR(data.summary.totalDeductions) : '—'}</p></div></div></Card>
        <Card className="p-2.5"><div className="flex items-center gap-2"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950"><Banknote className="h-4 w-4 text-purple-600" /></div><div><p className="text-[10px] text-muted-foreground">Total Net Pay</p><p className="text-lg font-bold">{data?.summary ? formatNPR(data.summary.totalNetPay) : '—'}</p></div></div></Card>
      </div>

      {/* Department Totals */}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Department Totals</CardTitle></CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[250px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Department</TableHead>
                  <TableHead className="text-center">Employees</TableHead>
                  <TableHead className="text-right">Base Salary</TableHead>
                  <TableHead className="text-right">Variable Pay</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right">Total Net Pay</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? Array.from({ length: 5 }).map((_, i) => (<TableRow key={i}>{Array.from({ length: 6 }).map((_, j) => (<TableCell key={j}><Skeleton className="h-4 w-[80px]" /></TableCell>))}</TableRow>))
                  : data?.departmentTotals?.map((dept: DeptTotal) => (
                    <TableRow key={dept.department}>
                      <TableCell className="font-medium text-xs">{dept.department}</TableCell>
                      <TableCell className="text-center text-xs">{dept.employeeCount}</TableCell>
                      <TableCell className="text-right text-xs">{formatNPR(dept.totalBaseSalary)}</TableCell>
                      <TableCell className="text-right text-xs">{formatNPR(dept.totalVariablePay)}</TableCell>
                      <TableCell className="text-right text-xs text-red-600">{formatNPR(dept.totalDeductions)}</TableCell>
                      <TableCell className="text-right text-xs font-bold">{formatNPR(dept.totalNetPay)}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Filters for Individual Payroll */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
          <SelectTrigger className="w-[150px] h-7 text-[11px]">
            <SelectValue placeholder="All Departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Departments</SelectItem>
            {departments.map((d) => (
              <SelectItem key={d} value={d}>{d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-[180px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search employee..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8 h-7 text-[11px]"
          />
        </div>
      </div>

      {/* Individual Payroll */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Individual Payroll Details</CardTitle>
            <Button variant="ghost" size="sm" className="h-6 text-[10px] gap-1 text-muted-foreground hover:text-foreground" onClick={() => navigateTo('hr', 'payslip')}>
              <FileText className="h-3 w-3" /> View Payslips
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[500px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="hidden md:table-cell">Position</TableHead>
                  <TableHead className="text-right">Base Salary</TableHead>
                  <TableHead className="text-right hidden md:table-cell">Variable Pay</TableHead>
                  <TableHead className="text-right hidden lg:table-cell">Overtime</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right">Net Pay</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? Array.from({ length: 12 }).map((_, i) => (<TableRow key={i}>{Array.from({ length: 9 }).map((_, j) => (<TableCell key={j}><Skeleton className="h-4 w-[80px]" /></TableCell>))}</TableRow>))
                  : filteredEmployees.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="h-24 text-center text-xs text-muted-foreground">
                        {searchQuery || departmentFilter !== 'all' ? 'No employees match your filters.' : 'No payroll data found.'}
                      </TableCell>
                    </TableRow>
                  ) : filteredEmployees.map((emp: PayrollEmployee) => (
                    <TableRow key={emp.employeeId}>
                      <TableCell className="font-medium text-xs">{emp.name}</TableCell>
                      <TableCell className="hidden md:table-cell text-xs">{emp.position}</TableCell>
                      <TableCell className="text-right text-xs">{formatNPR(emp.baseSalary)}</TableCell>
                      <TableCell className="text-right hidden md:table-cell text-xs text-green-600">{formatNPR(emp.variablePay)}</TableCell>
                      <TableCell className="text-right hidden lg:table-cell text-xs">{formatNPR(emp.overtime)}</TableCell>
                      <TableCell className="text-right text-xs text-red-600">{formatNPR(emp.deductions)}</TableCell>
                      <TableCell className="text-right text-xs font-bold">{formatNPR(emp.netPay)}</TableCell>
                      <TableCell className="text-center"><PayrollStatusBadge status={emp.status} /></TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Button variant="ghost" size="icon" className="size-7 text-blue-600 hover:text-blue-700 hover:bg-blue-50" onClick={() => setDetailEmployee(emp)}>
                            <Eye className="size-3.5" />
                          </Button>
                          {(!emp.status || emp.status === 'pending') && emp.id && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-green-600 hover:text-green-700 hover:bg-green-50"
                              onClick={() => markProcessedFns.mutate({ id: emp.id! })}
                              disabled={markProcessedFns.isPending}
                              title="Mark as processed"
                            >
                              <CheckCircle className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                {filteredEmployees.length > 0 && (
                  <TableRow className="bg-muted/50 font-bold">
                    <TableCell colSpan={2} className="text-xs">Total</TableCell>
                    <TableCell className="text-right text-xs">{formatNPR(filteredEmployees.reduce((s, e) => s + e.baseSalary, 0))}</TableCell>
                    <TableCell className="text-right hidden md:table-cell text-xs">{formatNPR(filteredEmployees.reduce((s, e) => s + e.variablePay, 0))}</TableCell>
                    <TableCell className="text-right hidden lg:table-cell text-xs">{formatNPR(filteredEmployees.reduce((s, e) => s + e.overtime, 0))}</TableCell>
                    <TableCell className="text-right text-red-600 text-xs">{formatNPR(filteredEmployees.reduce((s, e) => s + e.deductions, 0))}</TableCell>
                    <TableCell className="text-right text-xs">{formatNPR(filteredEmployees.reduce((s, e) => s + e.netPay, 0))}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Employee Pay Detail Dialog */}
      <Dialog open={!!detailEmployee} onOpenChange={(open) => { if (!open) setDetailEmployee(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm flex items-center gap-2">
              <Receipt className="h-4 w-4" /> Salary Breakdown
            </DialogTitle>
            <DialogDescription>{detailEmployee?.name} — {formatMonthLabel(selectedMonth)}</DialogDescription>
          </DialogHeader>
          {detailEmployee && detailDeductions && (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Earnings</p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between"><span className="text-xs">Basic Salary</span><span className="text-xs font-medium">{formatNPR(detailEmployee.baseSalary)}</span></div>
                  {detailEmployee.variablePay > 0 && <div className="flex items-center justify-between"><span className="text-xs text-green-600">Variable Pay</span><span className="text-xs font-medium text-green-600">+{formatNPR(detailEmployee.variablePay)}</span></div>}
                  {detailEmployee.overtime > 0 && <div className="flex items-center justify-between"><span className="text-xs text-amber-600">Overtime</span><span className="text-xs font-medium text-amber-600">+{formatNPR(detailEmployee.overtime)}</span></div>}
                </div>
                <div className="flex items-center justify-between mt-2 pt-2 border-t"><span className="text-xs font-semibold">Gross Pay</span><span className="text-xs font-bold">{formatNPR(detailEmployee.baseSalary + detailEmployee.variablePay + detailEmployee.overtime)}</span></div>
              </div>
              <Separator />
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Deductions</p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between"><span className="text-xs text-red-600">Provident Fund (10%)</span><span className="text-xs font-medium text-red-600">-{formatNPR(detailDeductions.providentFund)}</span></div>
                  <div className="flex items-center justify-between"><span className="text-xs text-red-600">Social Security (1%)</span><span className="text-xs font-medium text-red-600">-{formatNPR(detailDeductions.socialSecurity)}</span></div>
                  <div className="flex items-center justify-between"><span className="text-xs text-red-600">Professional Tax</span><span className="text-xs font-medium text-red-600">-{formatNPR(detailDeductions.professionalTax)}</span></div>
                  {detailDeductions.incomeTax > 0 && <div className="flex items-center justify-between"><span className="text-xs text-red-600">Income Tax</span><span className="text-xs font-medium text-red-600">-{formatNPR(detailDeductions.incomeTax)}</span></div>}
                </div>
                <div className="flex items-center justify-between mt-2 pt-2 border-t"><span className="text-xs font-semibold text-red-600">Total Deductions</span><span className="text-xs font-bold text-red-600">-{formatNPR(detailDeductions.total)}</span></div>
              </div>
              <Separator />
              <div className="flex items-center justify-between p-3 rounded-lg bg-primary/5 border"><span className="text-sm font-bold">Net Pay</span><span className="text-sm font-bold">{formatNPR(detailEmployee.netPay)}</span></div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
