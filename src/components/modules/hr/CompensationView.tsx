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
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  DollarSign, Shield, Percent, Users, Pencil, Plus, TrendingDown,
  Wallet, Heart, Car, Utensils, Home, Loader2,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'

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
}

interface BenefitPlan {
  id: string
  name: string
  type: 'Statutory' | 'Voluntary'
  employeeContribution: number
  employerContribution: number
  status: 'Active' | 'Inactive'
  enrolledCount: number
  category: string
}

interface DeductionType {
  id: string
  name: string
  type: 'Statutory' | 'Voluntary' | 'Recovery'
  rate: number
  isPercentage: boolean
  applicability: string
  monthlyCollection: number
}

// ── Default Data ─────────────────────────────────────────────

const DEFAULT_BENEFITS: BenefitPlan[] = [
  { id: 'b1', name: 'Provident Fund', type: 'Statutory', employeeContribution: 10, employerContribution: 10, status: 'Active', enrolledCount: 0, category: 'Retirement' },
  { id: 'b2', name: 'Gratuity', type: 'Statutory', employeeContribution: 0, employerContribution: 4.81, status: 'Active', enrolledCount: 0, category: 'Retirement' },
  { id: 'b3', name: 'Health Insurance', type: 'Voluntary', employeeContribution: 2, employerContribution: 3, status: 'Active', enrolledCount: 0, category: 'Insurance' },
  { id: 'b4', name: 'Life Insurance', type: 'Voluntary', employeeContribution: 1.5, employerContribution: 1.5, status: 'Active', enrolledCount: 0, category: 'Insurance' },
  { id: 'b5', name: 'Accident Insurance', type: 'Voluntary', employeeContribution: 0.5, employerContribution: 0.5, status: 'Active', enrolledCount: 0, category: 'Insurance' },
  { id: 'b6', name: 'Leave Encashment', type: 'Voluntary', employeeContribution: 0, employerContribution: 0, status: 'Active', enrolledCount: 0, category: 'Leave' },
  { id: 'b7', name: 'Meal Vouchers', type: 'Voluntary', employeeContribution: 0, employerContribution: 0, status: 'Active', enrolledCount: 0, category: 'Perks' },
  { id: 'b8', name: 'Transport Allowance', type: 'Voluntary', employeeContribution: 0, employerContribution: 0, status: 'Inactive', enrolledCount: 0, category: 'Perks' },
]

const DEFAULT_DEDUCTIONS: DeductionType[] = [
  { id: 'd1', name: 'Income Tax (TDS)', type: 'Statutory', rate: 10, isPercentage: true, applicability: 'All Employees', monthlyCollection: 0 },
  { id: 'd2', name: 'Provident Fund', type: 'Statutory', rate: 10, isPercentage: true, applicability: 'All Employees', monthlyCollection: 0 },
  { id: 'd3', name: 'ESI', type: 'Statutory', rate: 1.75, isPercentage: true, applicability: 'Salary < Rs. 21,000', monthlyCollection: 0 },
  { id: 'd4', name: 'Professional Tax', type: 'Statutory', rate: 200, isPercentage: false, applicability: 'All Employees', monthlyCollection: 0 },
  { id: 'd5', name: 'Loan Recovery', type: 'Recovery', rate: 0, isPercentage: false, applicability: 'Employees with Loans', monthlyCollection: 0 },
  { id: 'd6', name: 'Advance Recovery', type: 'Recovery', rate: 0, isPercentage: false, applicability: 'Case by Case', monthlyCollection: 0 },
]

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

// ── Component ────────────────────────────────────────────────

export function CompensationView() {
  const queryClient = useQueryClient()

  // ── Fetch Employees ────────────────────────────────────────
  const { data: empData, isLoading: empLoading } = useQuery<{ employees: Employee[] }>({
    queryKey: ['employees'],
    queryFn: () => apiFetch('/api/employees'),
  })

  const employees = empData?.employees ?? []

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

  // ── Benefits State ─────────────────────────────────────────
  const [benefits, setBenefits] = useState<BenefitPlan[]>(DEFAULT_BENEFITS)
  const [benefitDialogOpen, setBenefitDialogOpen] = useState(false)
  const [editingBenefit, setEditingBenefit] = useState<BenefitPlan | null>(null)
  const [bName, setBName] = useState('')
  const [bType, setBType] = useState<'Statutory' | 'Voluntary'>('Voluntary')
  const [bEmpContrib, setBEmpContrib] = useState('')
  const [bErContrib, setBErContrib] = useState('')
  const [bStatus, setBStatus] = useState<'Active' | 'Inactive'>('Active')
  const [bCategory, setBCategory] = useState('')

  // ── Deductions State ───────────────────────────────────────
  const [deductions, setDeductions] = useState<DeductionType[]>(DEFAULT_DEDUCTIONS)
  const [deductionDialogOpen, setDeductionDialogOpen] = useState(false)
  const [editingDeduction, setEditingDeduction] = useState<DeductionType | null>(null)
  const [dName, setDName] = useState('')
  const [dType, setDType] = useState<'Statutory' | 'Voluntary' | 'Recovery'>('Statutory')
  const [dRate, setDRate] = useState('')
  const [dIsPercent, setDIsPercent] = useState(true)
  const [dApplicability, setDApplicability] = useState('')
  const [dMonthlyCollection, setDMonthlyCollection] = useState('')

  // ── Derived: Employee Salaries ─────────────────────────────
  const employeeSalaries: EmployeeSalary[] = useMemo(() => {
    return employees.map((emp) => {
      const base = emp.salary ?? 0
      const comp = salaryOverrides[emp.id] ?? computeSalaryComponents(base)
      const gross = computeGross(comp)
      return {
        employeeId: emp.id,
        name: `${emp.firstName} ${emp.lastName}`,
        department: emp.department || 'Unassigned',
        ...comp,
        grossSalary: gross,
      }
    })
  }, [employees, salaryOverrides])

  // ── Derived: Salary Summary ────────────────────────────────
  const salarySummary = useMemo(() => {
    if (employeeSalaries.length === 0) return null
    const grosses = employeeSalaries.map((e) => e.grossSalary)
    const total = grosses.reduce((a, b) => a + b, 0)
    return {
      totalMonthlyPayroll: total,
      avgSalary: Math.round(total / grosses.length),
      minSalary: Math.min(...grosses),
      maxSalary: Math.max(...grosses),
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

  // ── Derived: Benefits with enrolled count ──────────────────
  const benefitsWithCount = useMemo(() => {
    const activeCount = employees.filter((e) => e.status === 'active').length
    return benefits.map((b) => ({
      ...b,
      enrolledCount: b.status === 'Active' ? activeCount : Math.floor(activeCount * 0.3),
    }))
  }, [benefits, employees])

  // ── Derived: Deductions with monthly collection ────────────
  const deductionsWithCollection = useMemo(() => {
    const activeEmps = employees.filter((e) => e.status === 'active')
    return deductions.map((d) => {
      let collection = 0
      if (d.name === 'Income Tax (TDS)') {
        collection = employeeSalaries.reduce(
          (sum, es) => sum + Math.round(es.grossSalary * d.rate / 100), 0,
        )
      } else if (d.name === 'Provident Fund') {
        collection = employeeSalaries.reduce(
          (sum, es) => sum + Math.round(es.baseSalary * d.rate / 100), 0,
        )
      } else if (d.name === 'ESI') {
        const eligible = employeeSalaries.filter((es) => es.baseSalary < 21000)
        collection = eligible.reduce(
          (sum, es) => sum + Math.round(es.baseSalary * d.rate / 100), 0,
        )
      } else if (d.name === 'Professional Tax') {
        collection = activeEmps.length * d.rate
      } else {
        collection = d.monthlyCollection
      }
      return { ...d, monthlyCollection: collection }
    })
  }, [deductions, employees, employeeSalaries])

  const totalMonthlyDeductions = deductionsWithCollection.reduce(
    (sum, d) => sum + d.monthlyCollection, 0,
  )
  const totalGrossPayroll = salarySummary?.totalMonthlyPayroll ?? 0
  const netPayout = totalGrossPayroll - totalMonthlyDeductions

  // ── Salary Mutation ────────────────────────────────────────
  const updateSalaryMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch(`/api/employees/${body.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ salary: body.baseSalary }),
      }),
    onSuccess: (_data, variables) => {
      toast.success('Salary updated')
      queryClient.invalidateQueries({ queryKey: ['employees'] })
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

  // ── Dialog Handlers ────────────────────────────────────────

  function openSalaryDialog(emp: Employee) {
    setEditingSalaryEmp(emp)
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
  }

  function handleSalarySave() {
    if (!editingSalaryEmp) return
    const base = Number(editBase)
    if (isNaN(base) || base < 0) {
      toast.error('Invalid base salary')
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

  function openBenefitDialog(benefit: BenefitPlan | null) {
    setEditingBenefit(benefit)
    if (benefit) {
      setBName(benefit.name)
      setBType(benefit.type)
      setBEmpContrib(String(benefit.employeeContribution))
      setBErContrib(String(benefit.employerContribution))
      setBStatus(benefit.status)
      setBCategory(benefit.category)
    } else {
      setBName('')
      setBType('Voluntary')
      setBEmpContrib('')
      setBErContrib('')
      setBStatus('Active')
      setBCategory('')
    }
    setBenefitDialogOpen(true)
  }

  function closeBenefitDialog() {
    setBenefitDialogOpen(false)
    setEditingBenefit(null)
  }

  function handleBenefitSave() {
    if (!bName.trim()) {
      toast.error('Benefit name is required')
      return
    }
    if (editingBenefit) {
      setBenefits((prev) =>
        prev.map((b) =>
          b.id === editingBenefit.id
            ? {
                ...b,
                name: bName,
                type: bType,
                employeeContribution: Number(bEmpContrib) || 0,
                employerContribution: Number(bErContrib) || 0,
                status: bStatus,
                category: bCategory,
              }
            : b,
        ),
      )
      toast.success('Benefit updated')
    } else {
      const newBenefit: BenefitPlan = {
        id: `b${Date.now()}`,
        name: bName,
        type: bType,
        employeeContribution: Number(bEmpContrib) || 0,
        employerContribution: Number(bErContrib) || 0,
        status: bStatus,
        enrolledCount: 0,
        category: bCategory,
      }
      setBenefits((prev) => [...prev, newBenefit])
      toast.success('Benefit added')
    }
    closeBenefitDialog()
  }

  function openDeductionDialog(deduction: DeductionType | null) {
    setEditingDeduction(deduction)
    if (deduction) {
      setDName(deduction.name)
      setDType(deduction.type)
      setDRate(String(deduction.rate))
      setDIsPercent(deduction.isPercentage)
      setDApplicability(deduction.applicability)
      setDMonthlyCollection(String(deduction.monthlyCollection))
    } else {
      setDName('')
      setDType('Statutory')
      setDRate('')
      setDIsPercent(true)
      setDApplicability('')
      setDMonthlyCollection('0')
    }
    setDeductionDialogOpen(true)
  }

  function closeDeductionDialog() {
    setDeductionDialogOpen(false)
    setEditingDeduction(null)
  }

  function handleDeductionSave() {
    if (!dName.trim()) {
      toast.error('Deduction name is required')
      return
    }
    const entry: DeductionType = {
      id: editingDeduction?.id ?? `d${Date.now()}`,
      name: dName,
      type: dType,
      rate: Number(dRate) || 0,
      isPercentage: dIsPercent,
      applicability: dApplicability,
      monthlyCollection: Number(dMonthlyCollection) || 0,
    }
    if (editingDeduction) {
      setDeductions((prev) => prev.map((d) => (d.id === editingDeduction.id ? entry : d)))
      toast.success('Deduction updated')
    } else {
      setDeductions((prev) => [...prev, entry])
      toast.success('Deduction added')
    }
    closeDeductionDialog()
  }

  // ── Render ─────────────────────────────────────────────────
  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            Compensation &amp; Benefits
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage salary structures, benefit plans, and deductions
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
                  <DollarSign className="h-5 w-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Avg Salary</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.avgSalary) : '—'}
                  </p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-950">
                  <TrendingDown className="h-5 w-5 text-teal-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Min Salary</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.minSalary) : '—'}
                  </p>
                </div>
              </div>
            </Card>
            <Card className="p-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
                  <DollarSign className="h-5 w-5 text-purple-600" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Max Salary</p>
                  <p className="text-lg font-bold">
                    {salarySummary ? formatNPR(salarySummary.maxSalary) : '—'}
                  </p>
                </div>
              </div>
            </Card>
          </div>

          {/* Salary Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Employee Salary Structure</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[400px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="hidden md:table-cell">Department</TableHead>
                      <TableHead className="text-right">Base Salary</TableHead>
                      <TableHead className="text-right hidden lg:table-cell">HRA</TableHead>
                      <TableHead className="text-right hidden lg:table-cell">DA</TableHead>
                      <TableHead className="text-right hidden xl:table-cell">Transport</TableHead>
                      <TableHead className="text-right hidden xl:table-cell">Medical</TableHead>
                      <TableHead className="text-right hidden xl:table-cell">Special All.</TableHead>
                      <TableHead className="text-right">Gross Salary</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {empLoading
                      ? Array.from({ length: 8 }).map((_, i) => (
                          <TableRow key={i}>
                            {Array.from({ length: 10 }).map((_, j) => (
                              <TableCell key={j}>
                                <Skeleton className="h-4 w-[70px]" />
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      : employeeSalaries.map((es) => (
                          <TableRow key={es.employeeId}>
                            <TableCell className="font-medium text-xs">{es.name}</TableCell>
                            <TableCell className="hidden md:table-cell text-xs">{es.department}</TableCell>
                            <TableCell className="text-right text-xs">{formatNPR(es.baseSalary)}</TableCell>
                            <TableCell className="text-right text-xs hidden lg:table-cell">{formatNPR(es.hra)}</TableCell>
                            <TableCell className="text-right text-xs hidden lg:table-cell">{formatNPR(es.da)}</TableCell>
                            <TableCell className="text-right text-xs hidden xl:table-cell">{formatNPR(es.transport)}</TableCell>
                            <TableCell className="text-right text-xs hidden xl:table-cell">{formatNPR(es.medical)}</TableCell>
                            <TableCell className="text-right text-xs hidden xl:table-cell">{formatNPR(es.specialAllowance)}</TableCell>
                            <TableCell className="text-right text-xs font-bold">{formatNPR(es.grossSalary)}</TableCell>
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
              </ScrollArea>
            </CardContent>
          </Card>

          {/* Department-wise Salary Breakdown */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Department-wise Salary Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[250px]">
                <Table>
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
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Tab 2: Benefits ──────────────────────────────── */}
        <TabsContent value="benefits" className="flex flex-col gap-2">
          {/* Header */}
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {benefitsWithCount.filter((b) => b.status === 'Active').length} active benefit plans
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

          {/* Benefit Cards */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {benefitsWithCount.map((b) => {
              const iconMap: Record<string, React.ReactNode> = {
                Retirement: <Shield className="h-5 w-5 text-amber-600" />,
                Insurance: <Heart className="h-5 w-5 text-rose-600" />,
                Leave: <Home className="h-5 w-5 text-teal-600" />,
                Perks: b.name.includes('Meal') ? (
                  <Utensils className="h-5 w-5 text-orange-600" />
                ) : (
                  <Car className="h-5 w-5 text-sky-600" />
                ),
              }
              const bgMap: Record<string, string> = {
                Retirement: 'bg-amber-100 dark:bg-amber-950',
                Insurance: 'bg-rose-100 dark:bg-rose-950',
                Leave: 'bg-teal-100 dark:bg-teal-950',
                Perks: b.name.includes('Meal')
                  ? 'bg-orange-100 dark:bg-orange-950'
                  : 'bg-sky-100 dark:bg-sky-950',
              }
              return (
                <Card key={b.id} className="p-4">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div
                        className={cn(
                          'flex h-9 w-9 items-center justify-center rounded-lg',
                          bgMap[b.category] ?? 'bg-muted',
                        )}
                      >
                        {iconMap[b.category] ?? <Shield className="h-5 w-5 text-muted-foreground" />}
                      </div>
                      <div>
                        <p className="text-sm font-medium">{b.name}</p>
                        <p className="text-[10px] text-muted-foreground">{b.category}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px]',
                          b.type === 'Statutory'
                            ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-300'
                            : 'bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300',
                        )}
                      >
                        {b.type}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0"
                        onClick={() => openBenefitDialog(b)}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>

                  <Separator className="mb-3" />

                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Employee Contribution</span>
                      <span className="font-medium">{b.employeeContribution}%</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Employer Contribution</span>
                      <span className="font-medium">{b.employerContribution}%</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Enrolled</span>
                      <span className="font-medium">{b.enrolledCount} employees</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Status</span>
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px]',
                          b.status === 'Active'
                            ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300'
                            : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300',
                        )}
                      >
                        {b.status}
                      </Badge>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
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
                  <p className="text-lg font-bold">{formatNPR(totalMonthlyDeductions)}</p>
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
                  <p className="text-lg font-bold">{formatNPR(netPayout)}</p>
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
                    {totalGrossPayroll > 0
                      ? `${((totalMonthlyDeductions / totalGrossPayroll) * 100).toFixed(1)}%`
                      : '—'}
                  </p>
                </div>
              </div>
            </Card>
          </div>

          {/* Deductions Header */}
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {deductionsWithCollection.length} deduction types configured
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
              <CardTitle className="text-sm">Deduction Types</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[350px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Deduction Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Rate / Amount</TableHead>
                      <TableHead className="hidden md:table-cell">Applicability</TableHead>
                      <TableHead className="text-right">Monthly Collection</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deductionsWithCollection.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-medium text-xs">{d.name}</TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[10px]',
                              d.type === 'Statutory'
                                ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-300'
                                : d.type === 'Recovery'
                                  ? 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300',
                            )}
                          >
                            {d.type}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs">
                          {d.isPercentage ? `${d.rate}%` : formatNPR(d.rate)}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                          {d.applicability}
                        </TableCell>
                        <TableCell className="text-right text-xs font-medium">
                          {formatNPR(d.monthlyCollection)}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0"
                            onClick={() => openDeductionDialog(d)}
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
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
              Update salary components for this employee
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Base Salary</Label>
                <Input
                  type="number"
                  value={editBase}
                  onChange={(e) => setEditBase(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">HRA</Label>
                <Input
                  type="number"
                  value={editHra}
                  onChange={(e) => setEditHra(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">DA</Label>
                <Input
                  type="number"
                  value={editDa}
                  onChange={(e) => setEditDa(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Transport</Label>
                <Input
                  type="number"
                  value={editTransport}
                  onChange={(e) => setEditTransport(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Medical</Label>
                <Input
                  type="number"
                  value={editMedical}
                  onChange={(e) => setEditMedical(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Special Allowance</Label>
                <Input
                  type="number"
                  value={editSpecial}
                  onChange={(e) => setEditSpecial(e.target.value)}
                  className="h-8 text-xs"
                />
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
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={closeSalaryDialog}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs gap-1.5"
                onClick={handleSalarySave}
                disabled={updateSalaryMutation.isPending}
              >
                {updateSalaryMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : null}
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── Edit Benefit Dialog ────────────────────────────── */}
      <Dialog open={benefitDialogOpen} onOpenChange={(open) => { if (!open) closeBenefitDialog() }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5 text-amber-600" />
              {editingBenefit ? 'Edit Benefit' : 'Add Benefit'}
            </DialogTitle>
            <DialogDescription>
              {editingBenefit
                ? 'Update benefit plan details'
                : 'Configure a new benefit plan'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Benefit Name</Label>
              <Input
                value={bName}
                onChange={(e) => setBName(e.target.value)}
                placeholder="e.g. Medical Insurance"
                className="h-8 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select value={bType} onValueChange={(v) => setBType(v as 'Statutory' | 'Voluntary')}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Statutory">Statutory</SelectItem>
                    <SelectItem value="Voluntary">Voluntary</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Category</Label>
                <Input
                  value={bCategory}
                  onChange={(e) => setBCategory(e.target.value)}
                  placeholder="e.g. Insurance"
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Employee Contribution %</Label>
                <Input
                  type="number"
                  value={bEmpContrib}
                  onChange={(e) => setBEmpContrib(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Employer Contribution %</Label>
                <Input
                  type="number"
                  value={bErContrib}
                  onChange={(e) => setBErContrib(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select value={bStatus} onValueChange={(v) => setBStatus(v as 'Active' | 'Inactive')}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Active">Active</SelectItem>
                  <SelectItem value="Inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-3 justify-end">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={closeBenefitDialog}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={handleBenefitSave}
              >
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
              {editingDeduction
                ? 'Update deduction configuration'
                : 'Configure a new deduction type'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Deduction Name</Label>
              <Input
                value={dName}
                onChange={(e) => setDName(e.target.value)}
                placeholder="e.g. Labour Welfare Fund"
                className="h-8 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Type</Label>
                <Select value={dType} onValueChange={(v) => setDType(v as 'Statutory' | 'Voluntary' | 'Recovery')}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Statutory">Statutory</SelectItem>
                    <SelectItem value="Voluntary">Voluntary</SelectItem>
                    <SelectItem value="Recovery">Recovery</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Applicability</Label>
                <Input
                  value={dApplicability}
                  onChange={(e) => setDApplicability(e.target.value)}
                  placeholder="e.g. All Employees"
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Rate / Amount</Label>
                <Input
                  type="number"
                  value={dRate}
                  onChange={(e) => setDRate(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Rate Type</Label>
                <Select
                  value={dIsPercent ? 'percentage' : 'fixed'}
                  onValueChange={(v) => setDIsPercent(v === 'percentage')}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percentage">Percentage (%)</SelectItem>
                    <SelectItem value="fixed">Fixed Amount</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {editingDeduction?.type === 'Recovery' && (
              <div className="space-y-1.5">
                <Label className="text-xs">Monthly Collection</Label>
                <Input
                  type="number"
                  value={dMonthlyCollection}
                  onChange={(e) => setDMonthlyCollection(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            )}
            <div className="flex gap-3 justify-end">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={closeDeductionDialog}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={handleDeductionSave}
              >
                {editingDeduction ? 'Update' : 'Add'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
