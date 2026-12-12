'use client'

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  Clock, CheckCircle, XCircle, Plus, Download, Timer, AlertCircle, DollarSign, Loader2,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface OvertimeEntry {
  id: string
  employeeId: string
  employeeName: string
  department: string
  date: string
  regularHours: number
  otHours: number
  otType: 'Regular' | 'Double' | 'Holiday'
  otMultiplier: number
  otRate: number
  otAmount: number
  baseSalary: number
  status: 'Pending' | 'Approved' | 'Rejected'
  reason: string
  startTime: string
  endTime: string
  approvedBy?: string | null
  approvedAt?: string | null
}

interface OvertimeSummary {
  totalOtHours: number
  pendingCount: number
  approvedOtCost: number
  budgetUtilization: number
  otBudget: number
}

interface DeptOtTotal {
  department: string
  totalOtHours: number
  totalOtCost: number
  entryCount: number
}

interface Employee {
  id: string
  firstName: string
  lastName: string
  department: string
  baseSalary: number
}

interface OvertimeData {
  entries: OvertimeEntry[]
  departmentTotals: DeptOtTotal[]
  summary: OvertimeSummary
}

const OT_TYPE_OPTIONS = [
  { label: 'Regular (1.5×)', value: 'Regular', multiplier: 1.5 },
  { label: 'Double (2×)', value: 'Double', multiplier: 2.0 },
  { label: 'Holiday (2.5×)', value: 'Holiday', multiplier: 2.5 },
] as const

// ── Helpers ──────────────────────────────────────────────────
function getMonthStr(date: Date): string {

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function formatMonthLabel(monthStr: string): string {
  const [year, month] = monthStr.split('-').map(Number)
  const d = new Date(year, month - 1, 1)
  return d.toLocaleString('default', { month: 'long', year: 'numeric' })
}

function formatOtRate(multiplier: number): string {
  return `${multiplier}×`
}

function calculateOtHours(startTime: string, endTime: string): number {
  if (!startTime || !endTime) return 0
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  const startMinutes = sh * 60 + sm
  let endMinutes = eh * 60 + em
  // Handle overnight OT (e.g., 22:00 to 02:00)
  if (endMinutes <= startMinutes) endMinutes += 24 * 60
  const diffMinutes = endMinutes - startMinutes
  return Math.round((diffMinutes / 60) * 100) / 100
}

function calculateOtAmount(baseSalary: number, otHours: number, multiplier: number): number {
  const hourlyRate = baseSalary / 30 / 8
  return Math.round(hourlyRate * otHours * multiplier * 100) / 100
}

function StatusBadge({ status }: { status: OvertimeEntry['status'] }) {
  const classes = status === 'Approved'
    ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
    : status === 'Rejected'
      ? 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-800'
      : 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'

  return (
    <Badge variant="outline" className={cn(classes, 'font-medium text-xs')}>
      {status}
    </Badge>
  )
}

// ── View ──────────────────────────────────────────────────────
export function OvertimeView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const today = new Date()
  const [selectedMonth, setSelectedMonth] = useState(getMonthStr(today))
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [showCreateDialog, setShowCreateDialog] = useState(false)

  // Form state
  const [formEmployee, setFormEmployee] = useState('')
  const [formDate, setFormDate] = useState('')
  const [formStartTime, setFormStartTime] = useState('')
  const [formEndTime, setFormEndTime] = useState('')
  const [formOtType, setFormOtType] = useState<string>('Regular')
  const [formReason, setFormReason] = useState('')

  // Fetch overtime entries
  const { data, isLoading } = useQuery<OvertimeData>({
    queryKey: ['overtime', pid, selectedMonth, departmentFilter, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      params.set('month', selectedMonth)
      if (departmentFilter !== 'all') params.set('department', departmentFilter)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      return apiFetch(`/api/overtime?${params.toString()}`)
    },
  })

  // Fetch employees for dropdown
  const { data: employeesData } = useQuery<{ employees: Employee[] }>({
    queryKey: ['employees-for-overtime', pid],
    queryFn: () => apiFetch('/api/employees'),
  })

  const employees = employeesData?.employees ?? []
  const entries = data?.entries ?? []
  const summary = data?.summary
  const departmentTotals = data?.departmentTotals ?? []
  const departments = useMemo(
    () => [...new Set(entries.map((e) => e.department))].sort(),
    [entries],
  )

  // Selected employee info for form
  const selectedEmployee = useMemo(
    () => employees.find((e) => e.id === formEmployee),
    [employees, formEmployee],
  )

  const selectedOtOption = OT_TYPE_OPTIONS.find((o) => o.value === formOtType) ?? OT_TYPE_OPTIONS[0]
  const computedOtHours = calculateOtHours(formStartTime, formEndTime)
  const computedOtAmount = selectedEmployee
    ? calculateOtAmount(selectedEmployee.baseSalary, computedOtHours, selectedOtOption.multiplier)
    : 0

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/overtime', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Approved' }),
    }),
    onSuccess: () => {
      toast.success('Overtime entry approved')
      queryClient.invalidateQueries({ queryKey: ['overtime', pid] })
    },
    onError: () => toast.error('Failed to approve overtime entry'),
  })

  // Reject mutation
  const rejectMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/overtime', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Rejected' }),
    }),
    onSuccess: () => {
      toast.success('Overtime entry rejected')
      queryClient.invalidateQueries({ queryKey: ['overtime', pid] })
    },
    onError: () => toast.error('Failed to reject overtime entry'),
  })

  // Create mutation
  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/api/overtime', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    onSuccess: () => {
      toast.success('Overtime entry created')
      setShowCreateDialog(false)
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['overtime', pid] })
    },
    onError: () => toast.error('Failed to create overtime entry'),
  })

  const resetForm = () => {
    setFormEmployee('')
    setFormDate('')
    setFormStartTime('')
    setFormEndTime('')
    setFormOtType('Regular')
    setFormReason('')
  }

  const handleCreate = () => {
    if (!selectedEmployee || !formDate || !formStartTime || !formEndTime || computedOtHours <= 0) {
      toast.error('Please fill in all required fields with valid times')
      return
    }
    createMutation.mutate({
      employeeId: selectedEmployee.id,
      employeeName: `${selectedEmployee.firstName} ${selectedEmployee.lastName}`,
      department: selectedEmployee.department,
      date: formDate,
      startTime: formStartTime,
      endTime: formEndTime,
      otHours: computedOtHours,
      otType: formOtType,
      otMultiplier: selectedOtOption.multiplier,
      baseSalary: selectedEmployee.baseSalary,
      otAmount: computedOtAmount,
      reason: formReason || null,
    })
  }

  const handleExport = async () => {
    if (!entries.length) {
      toast.error('No overtime data to export')
      return
    }
    const headers = [
      'Employee Name', 'Department', 'Date', 'Regular Hours',
      'OT Hours', 'OT Rate', 'OT Amount', 'Status',
    ]
    const rows = entries.map((e) => [
      e.employeeName,
      e.department,
      e.date,
      e.regularHours,
      e.otHours,
      formatOtRate(e.otMultiplier),
      e.otAmount,
      e.status,
    ])
    const footerRows = summary ? [[
      'TOTAL', '', '', '',
      summary.totalOtHours ?? 0, '',
      summary.approvedOtCost ?? 0, '',
    ]] : undefined
    await exportToExcel(headers, rows, `overtime-${selectedMonth}`, {
      footerRows,
      title: `Overtime Report — ${formatMonthLabel(selectedMonth)}`,
    })
    toast.success('Overtime data exported as Excel')
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            Overtime Management
          </h1>
          <p className="text-xs text-muted-foreground">
            Overtime records for {formatMonthLabel(selectedMonth)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="h-7 text-[11px] rounded-md border border-input bg-background px-2 text-foreground"
          />
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="w-[150px] h-7 text-[11px]">
              <SelectValue placeholder="Department" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departments.map((dept) => (
                <SelectItem key={dept} value={dept}>{dept}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[120px] h-7 text-[11px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="Pending">Pending</SelectItem>
              <SelectItem value="Approved">Approved</SelectItem>
              <SelectItem value="Rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-[11px] gap-1.5"
            onClick={handleExport}
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </Button>
          <Button
            size="sm"
            className="h-7 text-[11px] gap-1.5"
            onClick={() => setShowCreateDialog(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            Add OT Entry
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Timer className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total OT Hours</p>
              <p className="text-lg font-bold">{summary?.totalOtHours ?? '—'}</p>
              <p className="text-[10px] text-muted-foreground">This Month</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <AlertCircle className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Pending Approvals</p>
              <p className="text-lg font-bold">{summary?.pendingCount ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <DollarSign className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Approved OT Cost</p>
              <p className="text-lg font-bold">{summary ? formatNPR(summary.approvedOtCost) : '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <Clock className="h-5 w-5 text-purple-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Budget Utilization</p>
              <p className="text-lg font-bold">
                {summary ? `${(summary.budgetUtilization ?? 0).toFixed(1)}%` : '—'}
              </p>
              {summary && (
                <p className="text-[10px] text-muted-foreground">
                  of {formatNPR(summary.otBudget ?? 0)} budget
                </p>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* Department Totals Summary */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Department OT Summary</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[200px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Department</TableHead>
                  <TableHead className="text-center">Entries</TableHead>
                  <TableHead className="text-right">Total OT Hours</TableHead>
                  <TableHead className="text-right">Total OT Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? Array.from({ length: 4 }).map((_, i) => (
                      <TableRow key={i}>
                        {Array.from({ length: 4 }).map((_, j) => (
                          <TableCell key={j}>
                            <Skeleton className="h-4 w-[80px]" />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  : departmentTotals.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                          No department totals available.
                        </TableCell>
                      </TableRow>
                    ) : departmentTotals.map((dept) => (
                      <TableRow key={dept.department}>
                        <TableCell className="font-medium">{dept.department}</TableCell>
                        <TableCell className="text-center">{dept.entryCount}</TableCell>
                        <TableCell className="text-right">{dept.totalOtHours}</TableCell>
                        <TableCell className="text-right font-medium">{formatNPR(dept.totalOtCost)}</TableCell>
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Overtime Entries Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Overtime Entries</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[400px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead className="pl-4">Employee Name</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-center hidden md:table-cell">Regular Hrs</TableHead>
                  <TableHead className="text-center">OT Hours</TableHead>
                  <TableHead className="text-center hidden lg:table-cell">OT Rate</TableHead>
                  <TableHead className="text-right">OT Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? Array.from({ length: 10 }).map((_, i) => (
                      <TableRow key={i}>
                        {Array.from({ length: 9 }).map((_, j) => (
                          <TableCell key={j}>
                            <Skeleton className="h-4 w-[70px]" />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  : entries.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} className="h-24 text-center text-muted-foreground">
                          No overtime entries found for this period.
                        </TableCell>
                      </TableRow>
                    ) : entries.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="pl-4 font-medium text-xs">{entry.employeeName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{entry.department}</TableCell>
                        <TableCell className="text-xs">{entry.date}</TableCell>
                        <TableCell className="text-center text-xs hidden md:table-cell">{entry.regularHours}</TableCell>
                        <TableCell className="text-center text-xs font-medium">{entry.otHours}</TableCell>
                        <TableCell className="text-center text-xs hidden lg:table-cell">
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                            {formatOtRate(entry.otMultiplier)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs font-medium">{formatNPR(entry.otAmount)}</TableCell>
                        <TableCell><StatusBadge status={entry.status} /></TableCell>
                        <TableCell className="pr-4 text-right">
                          {entry.status === 'Pending' && (
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                                onClick={() => approveMutation.mutate(entry.id)}
                                disabled={approveMutation.isPending}
                              >
                                <CheckCircle className="h-4 w-4" />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-red-600 hover:text-red-700 hover:bg-red-50"
                                onClick={() => rejectMutation.mutate(entry.id)}
                                disabled={rejectMutation.isPending}
                              >
                                <XCircle className="h-4 w-4" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                {/* Totals Row */}
                {!isLoading && entries.length > 0 && summary && (
                  <TableRow className="bg-muted/50 font-bold">
                    <TableCell className="pl-4 text-xs" colSpan={3}>Total</TableCell>
                    <TableCell className="text-center text-xs hidden md:table-cell">
                      {entries.reduce((s, e) => s + e.regularHours, 0).toFixed(1)}
                    </TableCell>
                    <TableCell className="text-center text-xs">{summary.totalOtHours}</TableCell>
                    <TableCell className="text-center text-xs hidden lg:table-cell">—</TableCell>
                    <TableCell className="text-right text-xs">{formatNPR(summary.approvedOtCost)}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Create OT Entry Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Overtime Entry</DialogTitle>
            <DialogDescription>Record a new overtime entry for an employee</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Employee *</Label>
              <Select value={formEmployee} onValueChange={setFormEmployee}>
                <SelectTrigger>
                  <SelectValue placeholder="Select employee" />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((emp) => (
                    <SelectItem key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName} — {emp.department}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Date *</Label>
              <Input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Start Time *</Label>
                <Input type="time" value={formStartTime} onChange={(e) => setFormStartTime(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>End Time *</Label>
                <Input type="time" value={formEndTime} onChange={(e) => setFormEndTime(e.target.value)} />
              </div>
            </div>
            {computedOtHours > 0 && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                <span>Calculated OT Hours: <strong>{computedOtHours}</strong></span>
              </div>
            )}
            <div className="space-y-2">
              <Label>OT Type *</Label>
              <Select value={formOtType} onValueChange={setFormOtType}>
                <SelectTrigger>
                  <SelectValue placeholder="Select OT type" />
                </SelectTrigger>
                <SelectContent>
                  {OT_TYPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedEmployee && computedOtHours > 0 && (
              <div className="rounded-md bg-muted/50 p-3 space-y-1">
                <p className="text-xs text-muted-foreground">Calculation Preview</p>
                <div className="flex items-center justify-between text-xs">
                  <span>Hourly Rate:</span>
                  <span className="font-medium">{formatNPR(selectedEmployee.baseSalary / 30 / 8)}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span>OT Hours × Multiplier ({formatOtRate(selectedOtOption.multiplier)}):</span>
                  <span className="font-medium">{computedOtHours} × {selectedOtOption.multiplier} = {(computedOtHours * selectedOtOption.multiplier).toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold pt-1 border-t border-border">
                  <span>OT Amount:</span>
                  <span className="text-green-600">{formatNPR(computedOtAmount)}</span>
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label>Reason</Label>
              <Input
                placeholder="Reason for overtime"
                value={formReason}
                onChange={(e) => setFormReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowCreateDialog(false); resetForm() }}>
              Cancel
            </Button>
            <Button
              onClick={handleCreate}
              disabled={createMutation.isPending || !formEmployee || !formDate || computedOtHours <= 0}
            >
              {createMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  Creating...
                </>
              ) : (
                'Create Entry'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
