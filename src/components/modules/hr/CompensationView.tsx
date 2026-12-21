'use client'

import { useState, useMemo } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  DollarSign, Percent, Pencil, Plus, TrendingDown,
  Wallet, Heart, Loader2, Trash2,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, FieldError } from '@/components/shared/states'
import { jumpToInvalidFields } from '@/components/shared/form-field'

// ── Types ────────────────────────────────────────────────────

interface Employee {
  id: string
  firstName: string
  lastName: string
  department: string
  position: string
  role: string
  salary?: number
  status: string
}

interface SalaryComponent {
  baseSalary: number
  hra: number
  da: number
  transport: number
  medical: number
  specialAllowance: number
}

interface EmployeeSalary extends SalaryComponent {
  employeeId: string
  name: string
  department: string
  grossSalary: number
  totalBenefits: number
  totalDeductions: number
  netSalary: number
}

interface EmployeeBenefit {
  id: string
  employeeId: string
  name: string
  type: string
  amount: number
  frequency: string
  isActive: boolean
  createdAt: string
  employee?: { firstName: string; lastName: string }
}

interface EmployeeDeduction {
  id: string
  employeeId: string
  name: string
  type: string
  amount: number
  frequency: string
  isActive: boolean
  createdAt: string
  employee?: { firstName: string; lastName: string }
}

// ── Helpers ──────────────────────────────────────────────────

function computeSalaryComponents(base: number): SalaryComponent {

  const hra = Math.round(base * 0.4)
  const da = Math.round(base * 0.2)
  const transport = Math.min(2500, Math.round(base * 0.1))
  const medical = Math.min(1250, Math.round(base * 0.05))
  const specialAllowance = Math.max(0, Math.round(base * 0.15))
  return { baseSalary: base, hra, da, transport, medical, specialAllowance }
}

function computeGross(s: SalaryComponent): number {
  return s.baseSalary + s.hra + s.da + s.transport + s.medical + s.specialAllowance
}

const BENEFIT_TYPES = ['allowance', 'insurance', 'retirement', 'other'] as const
const DEDUCTION_TYPES = ['statutory', 'voluntary', 'loan', 'other'] as const
const FREQUENCIES = ['monthly', 'yearly', 'one-time'] as const

// ── Component ────────────────────────────────────────────────

export function CompensationView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // ── Fetch Employees ────────────────────────────────────────
  const { data: empData, isLoading: empLoading, isError: empIsError, error: empError, refetch: refetchEmployees } = useQuery<{ employees: Employee[] }>({
    queryKey: ['employees', pid],
    queryFn: () => apiFetch('/api/employees'),
  })

  const employees = useMemo(() => empData?.employees ?? [], [empData])

  // ── Fetch Benefits ─────────────────────────────────────────
  const { data: benefitsData, isLoading: benefitsLoading, isError: benefitsIsError, error: benefitsError, refetch: refetchBenefits } = useQuery<{ benefits: EmployeeBenefit[] }>({
    queryKey: ['employee-benefits', pid],
    queryFn: () => apiFetch('/api/employees/benefits'),
  })

  const benefits = useMemo(() => benefitsData?.benefits ?? [], [benefitsData])

  // ── Fetch Deductions ───────────────────────────────────────
  const { data: deductionsData, isLoading: deductionsLoading, isError: deductionsIsError, error: deductionsError, refetch: refetchDeductions } = useQuery<{ deductions: EmployeeDeduction[] }>({
    queryKey: ['employee-deductions', pid],
    queryFn: () => apiFetch('/api/employees/deductions'),
  })

  const deductions = useMemo(() => deductionsData?.deductions ?? [], [deductionsData])

  // ── Salary State ───────────────────────────────────────────
  const [salaryOverrides, setSalaryOverrides] = useState<Record<string, SalaryComponent>>({})
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false)
  const [editingSalaryEmp, setEditingSalaryEmp] = useState<Employee | null>(null)
  const [editBase, setEditBase] = useState('')
  const [editHra, setEditHra] = useState('')
  const [editDa, setEditDa] = useState('')
  const [editTransport, setEditTransport] = useState('')
  const [editMedical, setEditMedical] = useState('')
  const [editSpecial, setEditSpecial] = useState('')
  // Show inline validation for the salary dialog only after a failed save
  const [salarySubmitted, setSalarySubmitted] = useState(false)

  // ── Benefit Dialog State ────────────────────────────────────
  const [benefitDialogOpen, setBenefitDialogOpen] = useState(false)
  const [editingBenefit, setEditingBenefit] = useState<EmployeeBenefit | null>(null)
  const [bEmployeeId, setBEmployeeId] = useState('')
  const [bName, setBName] = useState('')
  const [bType, setBType] = useState('allowance')
  const [bAmount, setBAmount] = useState('')
  const [bFrequency, setBFrequency] = useState('monthly')
  const [bIsActive, setBIsActive] = useState(true)

  // ── Deduction Dialog State ──────────────────────────────────
  const [deductionDialogOpen, setDeductionDialogOpen] = useState(false)
  const [editingDeduction, setEditingDeduction] = useState<EmployeeDeduction | null>(null)
  const [dEmployeeId, setDEmployeeId] = useState('')
  const [dName, setDName] = useState('')
  const [dType, setDType] = useState('statutory')
  const [dAmount, setDAmount] = useState('')
  const [dFrequency, setDFrequency] = useState('monthly')
  const [dIsActive, setDIsActive] = useState(true)

  // ── ⑨ Inline Field Validation (shown after a save attempt) ──
  const [benefitSubmitted, setBenefitSubmitted] = useState(false)
  const [deductionSubmitted, setDeductionSubmitted] = useState(false)
  const benefitEmployeeError = benefitSubmitted && !editingBenefit && !bEmployeeId ? 'Select an employee' : undefined
  const benefitNameError = benefitSubmitted && !bName.trim() ? 'Benefit name is required' : undefined
  const benefitAmountError = benefitSubmitted && (bAmount.trim() === '' || isNaN(Number(bAmount)) || Number(bAmount) < 0)
    ? 'Enter a valid non-negative amount'
    : undefined
  const deductionEmployeeError = deductionSubmitted && !editingDeduction && !dEmployeeId ? 'Select an employee' : undefined
  const deductionNameError = deductionSubmitted && !dName.trim() ? 'Deduction name is required' : undefined
  const deductionAmountError = deductionSubmitted && (dAmount.trim() === '' || isNaN(Number(dAmount)) || Number(dAmount) < 0)
    ? 'Enter a valid non-negative amount'
    : undefined
  const salaryBaseError = salarySubmitted && (isNaN(Number(editBase)) || Number(editBase) < 0)
    ? 'Enter a valid non-negative base salary'
    : undefined

  // ── Delete Confirm ──────────────────────────────────────────
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'benefit' | 'deduction'; id: string } | null>(null)

  // ── Derived: Benefit totals per employee ────────────────────
  const benefitTotalsByEmp = useMemo(() => {
    const map = new Map<string, number>()
    for (const b of benefits) {
      if (b.isActive && b.frequency === 'monthly') {
        map.set(b.employeeId, (map.get(b.employeeId) ?? 0) + b.amount)
      } else if (b.isActive && b.frequency === 'yearly') {
        map.set(b.employeeId, (map.get(b.employeeId) ?? 0) + b.amount / 12)
      } else if (b.isActive && b.frequency === 'one-time') {
        // one-time benefits not included in monthly
      }
    }
    return map
  }, [benefits])

  const deductionTotalsByEmp = useMemo(() => {
    const map = new Map<string, number>()
    for (const d of deductions) {
      if (d.isActive && d.frequency === 'monthly') {
        map.set(d.employeeId, (map.get(d.employeeId) ?? 0) + d.amount)
      } else if (d.isActive && d.frequency === 'yearly') {
        map.set(d.employeeId, (map.get(d.employeeId) ?? 0) + d.amount / 12)
      }
    }
    return map
  }, [deductions])

  // ── Derived: Employee Salaries ─────────────────────────────
  const employeeSalaries: EmployeeSalary[] = useMemo(() => {
    return employees.map((emp) => {
      const base = emp.salary ?? 0
      const comp = salaryOverrides[emp.id] ?? computeSalaryComponents(base)
      const gross = computeGross(comp)
      const totalBenefits = benefitTotalsByEmp.get(emp.id) ?? 0
      const totalDeductions = deductionTotalsByEmp.get(emp.id) ?? 0
      return {
        employeeId: emp.id,
        name: `${emp.firstName} ${emp.lastName}`,
        department: emp.department || 'Unassigned',
        ...comp,
        grossSalary: gross,
        totalBenefits,
        totalDeductions,
        netSalary: gross + totalBenefits - totalDeductions,
      }
    })
  }, [employees, salaryOverrides, benefitTotalsByEmp, deductionTotalsByEmp])

  // ── Derived: Salary Summary ────────────────────────────────
  const salarySummary = useMemo(() => {
    if (employeeSalaries.length === 0) return null
    const grosses = employeeSalaries.map((e) => e.grossSalary)
    const total = grosses.reduce((a, b) => a + b, 0)
    const totalBenefits = employeeSalaries.reduce((a, e) => a + e.totalBenefits, 0)
    const totalDeductions = employeeSalaries.reduce((a, e) => a + e.totalDeductions, 0)
    return {
      totalMonthlyPayroll: total,
      avgSalary: Math.round(total / grosses.length),
      minSalary: Math.min(...grosses),
      maxSalary: Math.max(...grosses),
      totalBenefits,
      totalDeductions,
      netPayout: total + totalBenefits - totalDeductions,
    }
  }, [employeeSalaries])

  // ── Derived: Department Breakdown ──────────────────────────
  const deptBreakdown = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>()
    for (const es of employeeSalaries) {
      const existing = map.get(es.department) ?? { count: 0, total: 0 }
      existing.count++
      existing.total += es.grossSalary
      map.set(es.department, existing)
    }
    return Array.from(map.entries())
      .map(([department, { count, total }]) => ({ department, count, total }))
      .sort((a, b) => b.total - a.total)
  }, [employeeSalaries])

  // ── Salary Mutation ────────────────────────────────────────
  const updateSalaryMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch(`/api/employees/${body.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ salary: body.baseSalary }),
      }),
    onSuccess: (_data, variables) => {
      toast.success('Salary updated')
      queryClient.invalidateQueries({ queryKey: ['employees', pid] })
      const comp: SalaryComponent = {
        baseSalary: Number(variables.baseSalary),
        hra: Number(variables.hra),
        da: Number(variables.da),
        transport: Number(variables.transport),
        medical: Number(variables.medical),
        specialAllowance: Number(variables.specialAllowance),
      }
      setSalaryOverrides((prev) => ({ ...prev, [String(variables.id)]: comp }))
      closeSalaryDialog()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Benefit Mutations ──────────────────────────────────────
  const createBenefitMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/employees/benefits', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('Benefit added')
      queryClient.invalidateQueries({ queryKey: ['employee-benefits', pid] })
      closeBenefitDialog()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateBenefitMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch(`/api/employees/benefits?id=${body.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('Benefit updated')
      queryClient.invalidateQueries({ queryKey: ['employee-benefits', pid] })
      closeBenefitDialog()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteBenefitMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/employees/benefits?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Benefit deleted')
      queryClient.invalidateQueries({ queryKey: ['employee-benefits', pid] })
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Deduction Mutations ────────────────────────────────────
  const createDeductionMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/employees/deductions', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('Deduction added')
      queryClient.invalidateQueries({ queryKey: ['employee-deductions', pid] })
      closeDeductionDialog()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateDeductionMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch(`/api/employees/deductions?id=${body.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('Deduction updated')
      queryClient.invalidateQueries({ queryKey: ['employee-deductions', pid] })
      closeDeductionDialog()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteDeductionMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/employees/deductions?id=${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Deduction deleted')
      queryClient.invalidateQueries({ queryKey: ['employee-deductions', pid] })
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Dialog Handlers ────────────────────────────────────────

  function openSalaryDialog(emp: Employee) {
    setEditingSalaryEmp(emp)
    setSalarySubmitted(false)
    const existing = salaryOverrides[emp.id]
    const base = emp.salary ?? 0
    const comp = existing ?? computeSalaryComponents(base)
    setEditBase(String(comp.baseSalary))
    setEditHra(String(comp.hra))
    setEditDa(String(comp.da))
    setEditTransport(String(comp.transport))
    setEditMedical(String(comp.medical))
    setEditSpecial(String(comp.specialAllowance))
    setSalaryDialogOpen(true)
  }

  function closeSalaryDialog() {
    setSalaryDialogOpen(false)
    setEditingSalaryEmp(null)
    setSalarySubmitted(false)
  }

  function handleSalarySave() {
    if (!editingSalaryEmp) return
    const base = Number(editBase)
    if (isNaN(base) || base < 0) {
      setSalarySubmitted(true)
      jumpToInvalidFields()
      return
    }
    updateSalaryMutation.mutate({
      id: editingSalaryEmp.id,
      baseSalary: base,
      hra: Number(editHra),
      da: Number(editDa),
      transport: Number(editTransport),
      medical: Number(editMedical),
      specialAllowance: Number(editSpecial),
    })
  }

  function openBenefitDialog(benefit: EmployeeBenefit | null) {
    setEditingBenefit(benefit)
    setBenefitSubmitted(false)
    if (benefit) {
      setBEmployeeId(benefit.employeeId)
      setBName(benefit.name)
      setBType(benefit.type)
      setBAmount(String(benefit.amount))
      setBFrequency(benefit.frequency)
      setBIsActive(benefit.isActive)
    } else {
      setBEmployeeId(employees[0]?.id ?? '')
      setBName('')
      setBType('allowance')
      setBAmount('')
      setBFrequency('monthly')
      setBIsActive(true)
    }
    setBenefitDialogOpen(true)
  }

  function closeBenefitDialog() {
    setBenefitDialogOpen(false)
    setEditingBenefit(null)
    setBenefitSubmitted(false)
  }

  function handleBenefitSave() {
    setBenefitSubmitted(true)
    if (!bName.trim()) { jumpToInvalidFields(); return }
    if (!bEmployeeId) { jumpToInvalidFields(); return }
    const amount = Number(bAmount)
    if (isNaN(amount) || amount < 0) { jumpToInvalidFields(); return }

    if (editingBenefit) {
      updateBenefitMutation.mutate({
        id: editingBenefit.id,
        name: bName,
        type: bType,
        amount,
        frequency: bFrequency,
        isActive: bIsActive,
      })
    } else {
      createBenefitMutation.mutate({
        employeeId: bEmployeeId,
        name: bName,
        type: bType,
        amount,
        frequency: bFrequency,
        isActive: bIsActive,
      })
    }
  }

  function openDeductionDialog(deduction: EmployeeDeduction | null) {
    setEditingDeduction(deduction)
    setDeductionSubmitted(false)
    if (deduction) {
      setDEmployeeId(deduction.employeeId)
      setDName(deduction.name)
      setDType(deduction.type)
      setDAmount(String(deduction.amount))
      setDFrequency(deduction.frequency)
      setDIsActive(deduction.isActive)
    } else {
      setDEmployeeId(employees[0]?.id ?? '')
      setDName('')
      setDType('statutory')
      setDAmount('')
      setDFrequency('monthly')
      setDIsActive(true)
    }
    setDeductionDialogOpen(true)
  }

  function closeDeductionDialog() {
    setDeductionDialogOpen(false)
    setEditingDeduction(null)
    setDeductionSubmitted(false)
  }

  function handleDeductionSave() {
    setDeductionSubmitted(true)
    if (!dName.trim()) { jumpToInvalidFields(); return }
    if (!dEmployeeId) { jumpToInvalidFields(); return }
    const amount = Number(dAmount)
    if (isNaN(amount) || amount < 0) { jumpToInvalidFields(); return }

    if (editingDeduction) {
      updateDeductionMutation.mutate({
        id: editingDeduction.id,
        name: dName,
        type: dType,
        amount,
        frequency: dFrequency,
        isActive: dIsActive,
      })
    } else {
      createDeductionMutation.mutate({
        employeeId: dEmployeeId,
        name: dName,
        type: dType,
        amount,
        frequency: dFrequency,
        isActive: dIsActive,
      })
    }
  }

  const benefitIsPending = createBenefitMutation.isPending || updateBenefitMutation.isPending
  const deductionIsPending = createDeductionMutation.isPending || updateDeductionMutation.isPending

  // ── Render ─────────────────────────────────────────────────
  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            Compensation &amp; Benefits
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage salary structures, employee benefits, and deductions
          </p>
        </div>
      </div>

      {/* Tabs */}
      <Tabs defaultValue="salary" className="flex flex-col gap-2">
        <TabsList>
          <TabsTrigger value="salary" className="gap-1.5 text-xs">
            <Wallet className="h-3.5 w-3.5" />
            Salary Structure
          </TabsTrigger>
          <TabsTrigger value="benefits" className="gap-1.5 text-xs">
            <Heart className="h-3.5 w-3.5" />
            Benefits
          </TabsTrigger>
          <TabsTrigger value="deductions" className="gap-1.5 text-xs">
            <TrendingDown className="h-3.5 w-3.5" />
            Deductions
          </TabsTrigger>
        </TabsList>

        {/* ─── Tab 1: Salary Structure ──────────────────────── */}
        <TabsContent value="salary" className="flex flex-col gap-2">
          {/* Summary Cards */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-950">
                  <Wallet className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Monthly Payroll</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.totalMonthlyPayroll) : '—'}
                  </p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
                  <Heart className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Benefits</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.totalBenefits) : '—'}
                  </p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
                  <TrendingDown className="h-5 w-5 text-red-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Deductions</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.totalDeductions) : '—'}
                  </p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-950">
                  <DollarSign className="h-5 w-5 text-teal-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Net Payout</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.netPayout) : '—'}
                  </p>
                </div>
              </div>
            </Card>
          </div>

          {/* Salary Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Employee Salary Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table scrollClassName="max-h-[400px] overflow-y-auto">
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="hidden md:table-cell">Department</TableHead>
                      <TableHead className="text-right">Gross Salary</TableHead>
                      <TableHead className="text-right hidden lg:table-cell">Benefits</TableHead>
                      <TableHead className="text-right hidden lg:table-cell">Deductions</TableHead>
                      <TableHead className="text-right">Net Salary</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {empIsError ? (
                      // ③ Error State — employees query failed
                      <TableRow>
                        <TableCell colSpan={7}>
                          <ErrorState
                            message={(empError as Error)?.message}
                            onRetry={() => void refetchEmployees()}
                            retryLabel="Reload salaries"
                          />
                        </TableCell>
                      </TableRow>
                    ) : empLoading
                      ? Array.from({ length: 8 }).map((_, i) => (
                          <TableRow key={i}>
                            {Array.from({ length: 7 }).map((_, j) => (
                              <TableCell key={j}>
                                <Skeleton className="h-4 w-[70px]" />
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      : employeeSalaries.length === 0 ? (
                        // ① Empty — no employees to show salaries for
                        <TableRow>
                          <TableCell colSpan={7}>
                            <EmptyState
                              size="sm"
                              icon={Wallet}
                              title="No salary records"
                              description="Employee compensation appears here once staff are added."
                            />
                          </TableCell>
                        </TableRow>
                      ) : employeeSalaries.map((es) => (
                          <TableRow key={es.employeeId}>
                            <TableCell className="font-medium text-xs">{es.name}</TableCell>
                            <TableCell className="hidden md:table-cell text-xs">{es.department}</TableCell>
                            <TableCell className="text-right text-xs">{formatNPR(es.grossSalary)}</TableCell>
                            <TableCell className="text-right text-xs hidden lg:table-cell text-emerald-600">
                              +{formatNPR(es.totalBenefits)}
                            </TableCell>
                            <TableCell className="text-right text-xs hidden lg:table-cell text-red-600">
                              -{formatNPR(es.totalDeductions)}
                            </TableCell>
                            <TableCell className="text-right text-xs font-bold">
                              {formatNPR(es.netSalary)}
                            </TableCell>
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0"
                                onClick={() => {
                                  const emp = employees.find((e) => e.id === es.employeeId)
                                  if (emp) openSalaryDialog(emp)
                                }}
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                  </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Department-wise Salary Breakdown */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Department-wise Salary Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table scrollClassName="max-h-[250px] overflow-y-auto">
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Department</TableHead>
                      <TableHead className="text-center">Employees</TableHead>
                      <TableHead className="text-right">Total Gross Salary</TableHead>
                      <TableHead className="text-right">Avg Salary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {empLoading
                      ? Array.from({ length: 4 }).map((_, i) => (
                          <TableRow key={i}>
                            {Array.from({ length: 4 }).map((_, j) => (
                              <TableCell key={j}>
                                <Skeleton className="h-4 w-[80px]" />
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      : deptBreakdown.map((d) => (
                          <TableRow key={d.department}>
                            <TableCell className="font-medium text-xs">{d.department}</TableCell>
                            <TableCell className="text-center text-xs">{d.count}</TableCell>
                            <TableCell className="text-right text-xs">{formatNPR(d.total)}</TableCell>
                            <TableCell className="text-right text-xs">
                              {formatNPR(Math.round(d.total / d.count))}
                            </TableCell>
                          </TableRow>
                        ))}
                  </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Tab 2: Benefits ──────────────────────────────── */}
        <TabsContent value="benefits" className="flex flex-col gap-2">
          {/* Header */}
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {benefits.filter((b) => b.isActive).length} active employee benefits
            </p>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 h-7 text-xs"
              onClick={() => openBenefitDialog(null)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Benefit
            </Button>
          </div>

          {/* Benefits Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Employee Benefits</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table scrollClassName="max-h-[400px] overflow-y-auto">
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Benefit Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Frequency</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {benefitsIsError ? (
                      // ③ Error State — benefits query failed
                      <TableRow>
                        <TableCell colSpan={7}>
                          <ErrorState
                            message={(benefitsError as Error)?.message}
                            onRetry={() => void refetchBenefits()}
                            retryLabel="Reload benefits"
                          />
                        </TableCell>
                      </TableRow>
                    ) : benefitsLoading
                      ? Array.from({ length: 6 }).map((_, i) => (
                          <TableRow key={i}>
                            {Array.from({ length: 7 }).map((_, j) => (
                              <TableCell key={j}><Skeleton className="h-4 w-[70px]" /></TableCell>
                            ))}
                          </TableRow>
                        ))
                      : benefits.length === 0
                        ? (
                          <TableRow>
                            <TableCell colSpan={7}>
                              <EmptyState
                                icon={Heart}
                                title="No benefits configured"
                                description="Add allowances, insurance and retirement benefits for employees."
                                action={
                                  <Button size="sm" className="gap-1" onClick={() => setBenefitDialogOpen(true)}>
                                    <Plus className="h-3.5 w-3.5" />
                                    Add Benefit
                                  </Button>
                                }
                              />
                            </TableCell>
                          </TableRow>
                        )
                        : benefits.map((b) => {
                            const empName = b.employee
                              ? `${b.employee.firstName} ${b.employee.lastName}`
                              : employees.find((e) => e.id === b.employeeId)
                                ? `${employees.find((e) => e.id === b.employeeId)!.firstName} ${employees.find((e) => e.id === b.employeeId)!.lastName}`
                                : '—'
                            return (
                              <TableRow key={b.id}>
                                <TableCell className="font-medium text-xs">{empName}</TableCell>
                                <TableCell className="text-xs">{b.name}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={cn(
                                    'text-[10px]',
                                    b.type === 'insurance' ? 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950 dark:border-rose-800 dark:text-rose-300'
                                    : b.type === 'retirement' ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300'
                                    : b.type === 'allowance' ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-50 border-border text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                                  )}>
                                    {b.type}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right text-xs font-medium">{formatNPR(b.amount)}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{b.frequency}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={cn(
                                    'text-[10px]',
                                    b.isActive
                                      ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300'
                                      : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300',
                                  )}>
                                    {b.isActive ? 'Active' : 'Inactive'}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-1">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0"
                                      onClick={() => openBenefitDialog(b)}
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0 text-red-500 hover:text-red-700"
                                      onClick={() => setDeleteTarget({ type: 'benefit', id: b.id })}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                  </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Tab 3: Deductions ────────────────────────────── */}
        <TabsContent value="deductions" className="flex flex-col gap-2">
          {/* Summary Cards */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
                  <TrendingDown className="h-5 w-5 text-red-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Monthly Deductions</p>
                  <p className="text-lg font-bold">{formatNPR(salarySummary?.totalDeductions ?? 0)}</p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
                  <Wallet className="h-5 w-5 text-green-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Net Payout</p>
                  <p className="text-lg font-bold">{formatNPR(salarySummary?.netPayout ?? 0)}</p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
                  <Percent className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Deduction Ratio</p>
                  <p className="text-lg font-bold">
                    {(salarySummary?.totalMonthlyPayroll ?? 0) > 0
                      ? `${(((salarySummary?.totalDeductions ?? 0) / (salarySummary?.totalMonthlyPayroll || 1)) * 100).toFixed(1)}%`
                      : '—'}
                  </p>
                </div>
              </div>
            </Card>
          </div>

          {/* Deductions Header */}
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {deductions.filter((d) => d.isActive).length} active employee deductions
            </p>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 h-7 text-xs"
              onClick={() => openDeductionDialog(null)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Deduction
            </Button>
          </div>

          {/* Deductions Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Employee Deductions</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table scrollClassName="max-h-[350px] overflow-y-auto">
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Deduction Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Frequency</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-20" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deductionsIsError ? (
                      // ③ Error State — deductions query failed
                      <TableRow>
                        <TableCell colSpan={7}>
                          <ErrorState
                            message={(deductionsError as Error)?.message}
                            onRetry={() => void refetchDeductions()}
                            retryLabel="Reload deductions"
                          />
                        </TableCell>
                      </TableRow>
                    ) : deductionsLoading
                      ? Array.from({ length: 6 }).map((_, i) => (
                          <TableRow key={i}>
                            {Array.from({ length: 7 }).map((_, j) => (
                              <TableCell key={j}><Skeleton className="h-4 w-[70px]" /></TableCell>
                            ))}
                          </TableRow>
                        ))
                      : deductions.length === 0
                        ? (
                          <TableRow>
                            <TableCell colSpan={7}>
                              <EmptyState
                                icon={TrendingDown}
                                title="No deductions configured"
                                description="Add statutory, voluntary and loan deductions for employees."
                                action={
                                  <Button size="sm" className="gap-1" onClick={() => setDeductionDialogOpen(true)}>
                                    <Plus className="h-3.5 w-3.5" />
                                    Add Deduction
                                  </Button>
                                }
                              />
                            </TableCell>
                          </TableRow>
                        )
                        : deductions.map((d) => {
                            const empName = d.employee
                              ? `${d.employee.firstName} ${d.employee.lastName}`
                              : employees.find((e) => e.id === d.employeeId)
                                ? `${employees.find((e) => e.id === d.employeeId)!.firstName} ${employees.find((e) => e.id === d.employeeId)!.lastName}`
                                : '—'
                            return (
                              <TableRow key={d.id}>
                                <TableCell className="font-medium text-xs">{empName}</TableCell>
                                <TableCell className="text-xs">{d.name}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={cn(
                                    'text-[10px]',
                                    d.type === 'statutory' ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-300'
                                    : d.type === 'loan' ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300'
                                    : d.type === 'voluntary' ? 'bg-slate-50 border-border text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                    : 'bg-slate-50 border-border text-slate-700 dark:bg-slate-800 dark:text-slate-300',
                                  )}>
                                    {d.type}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right text-xs font-medium">{formatNPR(d.amount)}</TableCell>
                                <TableCell className="text-xs text-muted-foreground">{d.frequency}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={cn(
                                    'text-[10px]',
                                    d.isActive
                                      ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300'
                                      : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300',
                                  )}>
                                    {d.isActive ? 'Active' : 'Inactive'}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-1">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0"
                                      onClick={() => openDeductionDialog(d)}
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0 text-red-500 hover:text-red-700"
                                      onClick={() => setDeleteTarget({ type: 'deduction', id: d.id })}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                  </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ─── Edit Salary Dialog ─────────────────────────────── */}
      <Dialog open={salaryDialogOpen} onOpenChange={(open) => { if (!open) closeSalaryDialog() }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-emerald-600" />
              Edit Salary — {editingSalaryEmp?.firstName} {editingSalaryEmp?.lastName}
            </DialogTitle>
            <DialogDescription>
              Update compensation for this employee
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="salary-base" className="text-xs">Base Salary</Label>
                <Input id="salary-base" type="number" inputMode="decimal" value={editBase} onChange={(e) => setEditBase(e.target.value)} className="h-8 text-xs" aria-invalid={!!salaryBaseError || undefined} aria-describedby={salaryBaseError ? 'salary-base-field-error' : undefined} />
                <FieldError id="salary-base-field-error">{salaryBaseError}</FieldError>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-hra" className="text-xs">HRA</Label>
                <Input id="salary-hra" type="number" inputMode="decimal" value={editHra} onChange={(e) => setEditHra(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-da" className="text-xs">DA</Label>
                <Input id="salary-da" type="number" inputMode="decimal" value={editDa} onChange={(e) => setEditDa(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-transport" className="text-xs">Transport</Label>
                <Input id="salary-transport" type="number" inputMode="decimal" value={editTransport} onChange={(e) => setEditTransport(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-medical" className="text-xs">Medical</Label>
                <Input id="salary-medical" type="number" inputMode="decimal" value={editMedical} onChange={(e) => setEditMedical(e.target.value)} className="h-8 text-xs" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="salary-special" className="text-xs">Special Allowance</Label>
                <Input id="salary-special" type="number" inputMode="decimal" value={editSpecial} onChange={(e) => setEditSpecial(e.target.value)} className="h-8 text-xs" />
              </div>
            </div>

            <Separator />

            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">Gross Salary</span>
              <span className="font-bold">
                {formatNPR(
                  Number(editBase || 0) +
                  Number(editHra || 0) +
                  Number(editDa || 0) +
                  Number(editTransport || 0) +
                  Number(editMedical || 0) +
                  Number(editSpecial || 0),
                )}
              </span>
            </div>

            <div className="flex gap-3 justify-end">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeSalaryDialog}>Cancel</Button>
              <Button size="sm" className="h-7 text-xs gap-1.5" onClick={handleSalarySave} disabled={updateSalaryMutation.isPending}>
                {updateSalaryMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── Add/Edit Benefit Dialog ────────────────────────── */}
      <Dialog open={benefitDialogOpen} onOpenChange={(open) => { if (!open) closeBenefitDialog() }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Heart className="h-5 w-5 text-amber-600" />
              {editingBenefit ? 'Edit Benefit' : 'Add Benefit'}
            </DialogTitle>
            <DialogDescription>
              {editingBenefit ? 'Update employee benefit details' : 'Assign a new benefit to an employee'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {!editingBenefit && (
              <div className="space-y-1.5">
                <Label className="text-xs">Employee</Label>
                <Select value={bEmployeeId} onValueChange={setBEmployeeId}>
                  <SelectTrigger className="h-8 text-xs" aria-invalid={!!benefitEmployeeError || undefined} aria-describedby={benefitEmployeeError ? 'benefit-employee-field-error' : undefined}>
                    <SelectValue placeholder="Select employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="benefit-employee-field-error">{benefitEmployeeError}</FieldError>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="benefit-name" className="text-xs">Benefit Name</Label>
              <Input id="benefit-name" value={bName} onChange={(e) => setBName(e.target.value)} placeholder="e.g. Health Insurance" className="h-8 text-xs" aria-invalid={!!benefitNameError || undefined} aria-describedby={benefitNameError ? 'benefit-name-field-error' : undefined} />
              <FieldError id="benefit-name-field-error">{benefitNameError}</FieldError>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select value={bType} onValueChange={setBType}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                 <SelectContent>
                    {BENEFIT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Frequency</Label>
                <Select value={bFrequency} onValueChange={setBFrequency}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FREQUENCIES.map((f) => (
                      <SelectItem key={f} value={f}>{f.charAt(0).toUpperCase() + f.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="benefit-amount" className="text-xs">Amount (Rs)</Label>
                <Input id="benefit-amount" type="number" inputMode="decimal" value={bAmount} onChange={(e) => setBAmount(e.target.value)} className="h-8 text-xs" aria-invalid={!!benefitAmountError || undefined} aria-describedby={benefitAmountError ? 'benefit-amount-field-error' : undefined} />
                <FieldError id="benefit-amount-field-error">{benefitAmountError}</FieldError>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Status</Label>
                <Select value={bIsActive ? 'active' : 'inactive'} onValueChange={(v) => setBIsActive(v === 'active')}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeBenefitDialog}>Cancel</Button>
              <Button size="sm" className="h-7 text-xs gap-1.5" onClick={handleBenefitSave} disabled={benefitIsPending}>
                {benefitIsPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {editingBenefit ? 'Update' : 'Add'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── Add/Edit Deduction Dialog ──────────────────────── */}
      <Dialog open={deductionDialogOpen} onOpenChange={(open) => { if (!open) closeDeductionDialog() }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TrendingDown className="h-5 w-5 text-red-600" />
              {editingDeduction ? 'Edit Deduction' : 'Add Deduction'}
            </DialogTitle>
            <DialogDescription>
              {editingDeduction ? 'Update employee deduction details' : 'Assign a new deduction to an employee'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {!editingDeduction && (
              <div className="space-y-1.5">
                <Label className="text-xs">Employee</Label>
                <Select value={dEmployeeId} onValueChange={setDEmployeeId}>
                  <SelectTrigger className="h-8 text-xs" aria-invalid={!!deductionEmployeeError || undefined} aria-describedby={deductionEmployeeError ? 'deduction-employee-field-error' : undefined}>
                    <SelectValue placeholder="Select employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="deduction-employee-field-error">{deductionEmployeeError}</FieldError>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="deduction-name" className="text-xs">Deduction Name</Label>
              <Input id="deduction-name" value={dName} onChange={(e) => setDName(e.target.value)} placeholder="e.g. Provident Fund" className="h-8 text-xs" aria-invalid={!!deductionNameError || undefined} aria-describedby={deductionNameError ? 'deduction-name-field-error' : undefined} />
              <FieldError id="deduction-name-field-error">{deductionNameError}</FieldError>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select value={dType} onValueChange={setDType}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEDUCTION_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Frequency</Label>
                <Select value={dFrequency} onValueChange={setDFrequency}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FREQUENCIES.map((f) => (
                      <SelectItem key={f} value={f}>{f.charAt(0).toUpperCase() + f.slice(1)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="deduction-amount" className="text-xs">Amount (Rs)</Label>
                <Input id="deduction-amount" type="number" inputMode="decimal" value={dAmount} onChange={(e) => setDAmount(e.target.value)} className="h-8 text-xs" aria-invalid={!!deductionAmountError || undefined} aria-describedby={deductionAmountError ? 'deduction-amount-field-error' : undefined} />
                <FieldError id="deduction-amount-field-error">{deductionAmountError}</FieldError>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Status</Label>
                <Select value={dIsActive ? 'active' : 'inactive'} onValueChange={(v) => setDIsActive(v === 'active')}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeDeductionDialog}>Cancel</Button>
              <Button size="sm" className="h-7 text-xs gap-1.5" onClick={handleDeductionSave} disabled={deductionIsPending}>
                {deductionIsPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {editingDeduction ? 'Update' : 'Add'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── Delete Confirmation Dialog ─────────────────────── */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="h-5 w-5 text-red-600" />
              Confirm Delete
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this {deleteTarget?.type}? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 justify-end">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-7 text-xs gap-1.5"
              disabled={deleteBenefitMutation.isPending || deleteDeductionMutation.isPending}
              onClick={() => {
                if (!deleteTarget) return
                if (deleteTarget.type === 'benefit') deleteBenefitMutation.mutate(deleteTarget.id)
                else deleteDeductionMutation.mutate(deleteTarget.id)
              }}
            >
              {(deleteBenefitMutation.isPending || deleteDeductionMutation.isPending)
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
