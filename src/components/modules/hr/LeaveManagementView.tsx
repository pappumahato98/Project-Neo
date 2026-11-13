'use client'

import * as React from 'react'
import { Plus, Check, X, CalendarDays, AlertTriangle, Users, ChevronLeft, ChevronRight, Download, Ban, Search } from 'lucide-react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { formatDate, toDateOnly } from '@/lib/format'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface LeaveEntry {
  id: string
  employeeId: string
  employeeName: string
  department: string
  leaveType: string
  startDate: string
  endDate: string
  duration: number
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'
  reason?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  rejectionReason?: string | null
  createdAt: string
}

interface LeaveStats {
  totalPending: number
  totalApproved: number
  totalRejected: number
  byDepartment: Record<string, { total: number; pending: number; approved: number; rejected: number }>
}

interface Employee {
  id: string
  firstName: string
  lastName: string
  department: string
}

const LEAVE_TYPES = ['Annual Leave', 'Sick Leave', 'Personal Leave', 'Maternity Leave', 'Paternity Leave', 'Casual Leave', 'Unpaid Leave', 'Comp Off']

const LEAVE_BALANCES_DEFAULT: Record<string, number> = {
  'Annual Leave': 20,
  'Sick Leave': 12,
  'Personal Leave': 5,
  'Maternity Leave': 90,
  'Paternity Leave': 15,
  'Casual Leave': 7,
  'Unpaid Leave': 0,
  'Comp Off': 2,
}

// ── Helpers ──────────────────────────────────────────────────
function LeaveStatusBadge({ status }: { status: LeaveEntry['status'] }) {
  const variant = status === 'Approved'
    ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
    : status === 'Rejected'
      ? 'bg-red-100 text-red-700 border-red-200'
      : status === 'Cancelled'
        ? 'bg-gray-100 text-gray-600 border-gray-200'
        : 'bg-amber-100 text-amber-700 border-amber-200'

  return (
    <Badge variant="outline" className={`${variant} font-medium`}>
      {status}
    </Badge>
  )
}

function formatDuration(days: number): string {
  if (days === 1) return '1 day'
  return `${days} days`
}

// ── Calendar helpers ─────────────────────────────────────────
function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function getFirstDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 1).getDay()
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// ── View ──────────────────────────────────────────────────────
export function LeaveManagementView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [departmentFilter, setDepartmentFilter] = React.useState('all')
  const [showRequestDialog, setShowRequestDialog] = React.useState(false)
  const [rejectDialogId, setRejectDialogId] = React.useState<string | null>(null)
  const [rejectReason, setRejectReason] = React.useState('')
  const [activeTab, setActiveTab] = React.useState('requests')
  const [searchQuery, setSearchQuery] = React.useState('')

  // Calendar state
  const now = new Date()
  const [calYear, setCalYear] = React.useState(now.getFullYear())
  const [calMonth, setCalMonth] = React.useState(now.getMonth())

  // Form state for new leave request
  const [formEmployee, setFormEmployee] = React.useState('')
  const [formLeaveType, setFormLeaveType] = React.useState('')
  const [formStartDate, setFormStartDate] = React.useState('')
  const [formEndDate, setFormEndDate] = React.useState('')
  const [formReason, setFormReason] = React.useState('')

  // Fetch leave requests
  const { data, isLoading } = useQuery<{ requests: LeaveEntry[]; stats: LeaveStats }>({
    queryKey: ['leave', pid, statusFilter, departmentFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      if (statusFilter !== 'all') params.set('status', statusFilter === 'pending' ? 'Pending' : statusFilter === 'approved' ? 'Approved' : 'Rejected')
      if (departmentFilter !== 'all') params.set('department', departmentFilter)
      return apiFetch(`/api/leave?${params.toString()}`)
    },
  })

  // Fetch employees for dropdown
  const { data: employeesData } = useQuery<{ employees: Employee[] }>({
    queryKey: ['employees-for-leave', pid],
    queryFn: () => apiFetch('/api/employees'),
  })

  const employees = employeesData?.employees ?? []
  const requests = data?.requests ?? []
  const stats = data?.stats

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/leave', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Approved' }),
    }),
    onSuccess: () => {
      toast.success('Leave request approved')
      queryClient.invalidateQueries({ queryKey: ['leave', pid] })
    },
    onError: () => toast.error('Failed to approve leave request'),
  })

  // Reject mutation
  const rejectMutation = useMutation({
    mutationFn: ({ id, rejectionReason }: { id: string; rejectionReason: string }) =>
      apiFetch('/api/leave', {
        method: 'PATCH',
        body: JSON.stringify({ id, status: 'Rejected', rejectionReason }),
      }),
    onSuccess: () => {
      toast.success('Leave request rejected')
      setRejectDialogId(null)
      setRejectReason('')
      queryClient.invalidateQueries({ queryKey: ['leave', pid] })
    },
    onError: () => toast.error('Failed to reject leave request'),
  })

  // Create mutation
  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/api/leave', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    onSuccess: () => {
      toast.success('Leave request submitted')
      setShowRequestDialog(false)
      resetForm()
      queryClient.invalidateQueries({ queryKey: ['leave', pid] })
    },
    onError: () => toast.error('Failed to submit leave request'),
  })

  // Cancel mutation
  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/leave', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Cancelled' }),
    }),
    onSuccess: () => {
      toast.success('Leave request cancelled')
      queryClient.invalidateQueries({ queryKey: ['leave', pid] })
    },
    onError: () => toast.error('Failed to cancel leave request'),
  })

  const resetForm = () => {
    setFormEmployee('')
    setFormLeaveType('')
    setFormStartDate('')
    setFormEndDate('')
    setFormReason('')
  }

  // ── Per-employee leave balances ─────────────────────────────
  const employeeLeaveBalances = React.useMemo(() => {
    const approvedRequests = requests.filter((r) => r.status === 'Approved')
    const employeeMap = new Map<string, Map<string, number>>()

    // Initialize all employees
    employees.forEach((emp) => {
      if (!employeeMap.has(emp.id)) {
        employeeMap.set(emp.id, new Map())
      }
    })

    // Count used days per employee per leave type
    approvedRequests.forEach((r) => {
      if (!employeeMap.has(r.employeeId)) {
        employeeMap.set(r.employeeId, new Map())
      }
      const empLeaves = employeeMap.get(r.employeeId)!
      empLeaves.set(r.leaveType, (empLeaves.get(r.leaveType) || 0) + r.duration)
    })

    return Array.from(employeeMap.entries()).map(([empId, leaves]) => {
      const emp = employees.find((e) => e.id === empId)
      const balances: Record<string, { used: number; total: number; remaining: number }> = {}
      LEAVE_TYPES.forEach((type) => {
        const used = leaves.get(type) || 0
        const total = LEAVE_BALANCES_DEFAULT[type] || 0
        balances[type] = { used, total, remaining: total - used }
      })
      return {
        employeeId: empId,
        name: emp ? `${emp.firstName} ${emp.lastName}` : 'Unknown',
        department: emp?.department || '',
        balances,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
  }, [requests, employees])

  // ── Calendar leave data ─────────────────────────────────────
  const calendarLeaves = React.useMemo(() => {
    const approved = requests.filter((r) => r.status === 'Approved')
    return approved.map((r) => ({
      ...r,
      startDateOnly: toDateOnly(new Date(r.startDate)),
      endDateOnly: toDateOnly(new Date(r.endDate)),
    }))
  }, [requests])

  // Check if a date has leaves
  function getLeavesForDate(day: number): LeaveEntry[] {
    const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return calendarLeaves.filter((l) => dateStr >= l.startDateOnly && dateStr <= l.endDateOnly)
  }

  // Compute duration from form dates
  const formDuration = formStartDate && formEndDate
    ? Math.max(1, Math.ceil((new Date(formEndDate).getTime() - new Date(formStartDate).getTime()) / (1000 * 60 * 60 * 24)))
    : 0

  const departments = [...new Set(requests.map((d) => d.department))]

  // Filtered requests by search
  const filteredRequests = React.useMemo(() => {
    if (!searchQuery) return requests
    const q = searchQuery.toLowerCase()
    return requests.filter((r) =>
      r.employeeName.toLowerCase().includes(q) ||
      r.department.toLowerCase().includes(q) ||
      r.leaveType.toLowerCase().includes(q),
    )
  }, [requests, searchQuery])

  // Export leave data
  const handleExport = async () => {
    if (requests.length === 0) { toast.error('No leave data to export'); return }
    const headers = ['Employee', 'Department', 'Leave Type', 'Start Date', 'End Date', 'Duration', 'Status', 'Reason']
    const rows = requests.map((r) => [
      r.employeeName, r.department, r.leaveType, formatDate(r.startDate), formatDate(r.endDate),
      `${r.duration} days`, r.status, r.reason ?? '',
    ])
    await exportToExcel(headers, rows, 'leave-requests', { title: 'Leave Requests Report' })
    toast.success('Leave data exported as Excel')
  }

  const handleSubmitRequest = () => {
    const emp = employees.find((e) => e.id === formEmployee)
    if (!emp || !formLeaveType || !formStartDate || !formEndDate) {
      toast.error('Please fill in all required fields')
      return
    }
    createMutation.mutate({
      employeeId: emp.id,
      employeeName: `${emp.firstName} ${emp.lastName}`,
      department: emp.department,
      leaveType: formLeaveType,
      startDate: formStartDate,
      endDate: formEndDate,
      duration: formDuration,
      reason: formReason || null,
    })
  }

  const handleReject = () => {
    if (rejectDialogId) {
      rejectMutation.mutate({ id: rejectDialogId, rejectionReason: rejectReason })
    }
  }

  // Calendar navigation
  const prevMonth = () => {
    if (calMonth === 0) { setCalMonth(11); setCalYear(calYear - 1) }
    else setCalMonth(calMonth - 1)
  }
  const nextMonth = () => {
    if (calMonth === 11) { setCalMonth(0); setCalYear(calYear + 1) }
    else setCalMonth(calMonth + 1)
  }

  // Overall balances for summary cards
  const overallUsed = React.useMemo(() => {
    const approved = requests.filter((r) => r.status === 'Approved')
    const map: Record<string, number> = {}
    approved.forEach((r) => { map[r.leaveType] = (map[r.leaveType] || 0) + r.duration })
    return map
  }, [requests])

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Leave Management</h2>
          <p className="text-xs text-muted-foreground">Review and manage employee leave requests</p>
        </div>
        <Button size="sm" className="h-7 text-[11px] gap-1" onClick={() => setShowRequestDialog(true)}>
          <Plus className="h-4 w-4" />
          Request Leave
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={handleExport} disabled={requests.length === 0}>
          <Download className="h-3.5 w-3.5" /> Export
        </Button>
      </div>

      {/* Overall Leave Balance Cards */}
      <div className="grid gap-2 sm:grid-cols-4">
        {(['Annual Leave', 'Sick Leave', 'Personal Leave', 'Casual Leave'] as const).map((type) => {
          const total = LEAVE_BALANCES_DEFAULT[type]
          const used = overallUsed[type] || 0
          const remaining = total - used
          const pct = total > 0 ? (used / total) * 100 : 0
          const colors = type === 'Annual Leave'
            ? { bg: 'bg-green-100 dark:bg-green-950', text: 'text-green-600', bar: 'bg-green-500' }
            : type === 'Sick Leave'
              ? { bg: 'bg-amber-100 dark:bg-amber-950', text: 'text-amber-600', bar: 'bg-amber-500' }
              : type === 'Personal Leave'
                ? { bg: 'bg-blue-100 dark:bg-blue-950', text: 'text-blue-600', bar: 'bg-blue-500' }
                : { bg: 'bg-purple-100 dark:bg-purple-950', text: 'text-purple-600', bar: 'bg-purple-500' }
          return (
            <Card key={type} className="p-2.5">
              <div className="flex items-center gap-2 mb-1.5">
                <div className={cn('flex h-8 w-8 items-center justify-center rounded-lg', colors.bg)}>
                  <CalendarDays className={cn('h-4 w-4', colors.text)} />
                </div>
                <div className="flex-1">
                  <p className="text-[10px] text-muted-foreground">{type}</p>
                  <p className="text-sm font-bold">{remaining} <span className="text-[10px] font-normal text-muted-foreground">/ {total} days</span></p>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted">
                <div className={cn('h-1.5 rounded-full', colors.bar)} style={{ width: `${Math.min(pct, 100)}%` }} />
              </div>
              <p className="text-[10px] text-muted-foreground mt-0.5">{used} days used</p>
            </Card>
          )
        })}
      </div>

      {/* Stats Row */}
      {stats && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300">
            {stats.totalPending} Pending
          </Badge>
          <Badge variant="outline" className="bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300">
            {stats.totalApproved} Approved
          </Badge>
          <Badge variant="outline" className="bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300">
            {stats.totalRejected} Rejected
          </Badge>
        </div>
      )}

      {/* Tab navigation */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-7">
          <TabsTrigger value="requests" className="text-[11px] h-5 px-3">Requests</TabsTrigger>
          <TabsTrigger value="calendar" className="text-[11px] h-5 px-3">Calendar</TabsTrigger>
          <TabsTrigger value="balances" className="text-[11px] h-5 px-3">Leave Balances</TabsTrigger>
        </TabsList>

        {/* ── Requests Tab ──────────────────────────────────── */}
        <TabsContent value="requests" className="mt-2 space-y-2">
          {/* Filters */}
          <Card>
            <CardContent className="p-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-muted-foreground">Status:</span>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[140px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-muted-foreground">Department:</span>
                  <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                    <SelectTrigger className="w-[180px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Departments</SelectItem>
                      {departments.map((dept) => (
                        <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1 min-w-[180px] max-w-xs">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search employee..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Table */}
          <Card className="py-0">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Leave Requests</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="max-h-96 overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead className="pl-4">Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Leave Type</TableHead>
                      <TableHead className="hidden md:table-cell">From</TableHead>
                      <TableHead className="hidden md:table-cell">To</TableHead>
                      <TableHead>Duration</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="pr-4 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      Array.from({ length: 6 }).map((_, i) => (
                        <TableRow key={i}>
                          {Array.from({ length: 8 }).map((_, j) => (
                            <TableCell key={j}>
                              <Skeleton className="h-4 w-[80px]" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    ) : filteredRequests.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                          {searchQuery ? 'No leave requests match your search.' : 'No leave requests found.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredRequests.map((entry) => (
                        <TableRow key={entry.id}>
                          <TableCell className="pl-4 font-medium">{entry.employeeName}</TableCell>
                          <TableCell className="text-muted-foreground">{entry.department}</TableCell>
                          <TableCell>{entry.leaveType}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">{formatDate(entry.startDate)}</TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground">{formatDate(entry.endDate)}</TableCell>
                          <TableCell>{formatDuration(entry.duration)}</TableCell>
                          <TableCell><LeaveStatusBadge status={entry.status} /></TableCell>
                          <TableCell className="pr-4 text-right">
                            {entry.status === 'Pending' && (
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                                  onClick={() => approveMutation.mutate(entry.id)}
                                  disabled={approveMutation.isPending}
                                >
                                  <Check className="size-4" />
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-8 text-red-600 hover:text-red-700 hover:bg-red-50"
                                  onClick={() => setRejectDialogId(entry.id)}
                                >
                                  <X className="size-4" />
                                </Button>
                              </div>
                            )}
                            {entry.status === 'Approved' && (
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-8 text-slate-500 hover:text-slate-700 hover:bg-slate-50"
                                onClick={() => cancelMutation.mutate(entry.id)}
                                disabled={cancelMutation.isPending}
                                title="Cancel approved leave"
                              >
                                <Ban className="size-4" />
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Calendar Tab ──────────────────────────────────── */}
        <TabsContent value="calendar" className="mt-2">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">Team Leave Calendar</CardTitle>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="icon" className="size-7" onClick={prevMonth}>
                    <ChevronLeft className="size-4" />
                  </Button>
                  <span className="text-xs font-medium min-w-[120px] text-center">
                    {MONTH_NAMES[calMonth]} {calYear}
                  </span>
                  <Button variant="outline" size="icon" className="size-7" onClick={nextMonth}>
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-2 pt-0">
              {/* Calendar grid */}
              <div className="grid grid-cols-7 gap-1">
                {/* Day headers */}
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d} className="text-center text-[10px] font-medium text-muted-foreground py-1">
                    {d}
                  </div>
                ))}

                {/* Empty cells before first day */}
                {Array.from({ length: getFirstDayOfMonth(calYear, calMonth) }).map((_, i) => (
                  <div key={`empty-${i}`} className="h-16" />
                ))}

                {/* Day cells */}
                {Array.from({ length: getDaysInMonth(calYear, calMonth) }).map((_, i) => {
                  const day = i + 1
                  const leaves = getLeavesForDate(day)
                  const isToday = calYear === now.getFullYear() && calMonth === now.getMonth() && day === now.getDate()
                  return (
                    <div
                      key={day}
                      className={cn(
                        'h-16 p-1 rounded-lg border text-[10px] overflow-hidden',
                        isToday ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-muted/30',
                        leaves.length > 0 && 'bg-amber-50/50 dark:bg-amber-950/20',
                      )}
                    >
                      <span className={cn('font-medium', isToday && 'text-primary')}>{day}</span>
                      {leaves.length > 0 && (
                        <div className="mt-0.5 space-y-0.5">
                          {leaves.slice(0, 2).map((l) => (
                            <div key={l.id} className="truncate text-amber-700 dark:text-amber-300 font-medium rounded px-0.5 bg-amber-100/50 dark:bg-amber-900/30">
                              {l.employeeName.split(' ')[0]}
                            </div>
                          ))}
                          {leaves.length > 2 && (
                            <div className="text-muted-foreground">+{leaves.length - 2} more</div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {/* Legend */}
              <div className="flex items-center gap-3 mt-3 text-[10px] text-muted-foreground">
                <div className="flex items-center gap-1">
                  <div className="h-2 w-2 rounded-full bg-amber-500" />
                  <span>Employee on leave</span>
                </div>
                <div className="flex items-center gap-1">
                  <div className="h-2 w-2 rounded-full border border-primary" />
                  <span>Today</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Balances Tab ──────────────────────────────────── */}
        <TabsContent value="balances" className="mt-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Per-Employee Leave Balances</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[500px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead className="pl-4">Employee</TableHead>
                      <TableHead>Department</TableHead>
                      {LEAVE_TYPES.slice(0, 5).map((type) => (
                        <TableHead key={type} className="text-center text-[10px]">{type.split(' ')[0]}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employeeLeaveBalances.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                          No employee leave balance data.
                        </TableCell>
                      </TableRow>
                    ) : (
                      employeeLeaveBalances.map((emp) => (
                        <TableRow key={emp.employeeId}>
                          <TableCell className="pl-4 font-medium text-xs">{emp.name}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{emp.department}</TableCell>
                          {LEAVE_TYPES.slice(0, 5).map((type) => {
                            const bal = emp.balances[type]
                            const isLow = bal && bal.total > 0 && bal.remaining <= 3
                            const isZero = bal && bal.remaining <= 0 && bal.total > 0
                            return (
                              <TableCell key={type} className="text-center">
                                <span className={cn(
                                  'text-xs font-medium',
                                  isZero && 'text-red-600',
                                  isLow && !isZero && 'text-amber-600',
                                )}>
                                  {bal ? `${bal.remaining}/${bal.total}` : '—'}
                                </span>
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Request Leave Dialog */}
      <Dialog open={showRequestDialog} onOpenChange={setShowRequestDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request Leave</DialogTitle>
            <DialogDescription>Submit a new leave request</DialogDescription>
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
              <Label>Leave Type *</Label>
              <Select value={formLeaveType} onValueChange={setFormLeaveType}>
                <SelectTrigger>
                  <SelectValue placeholder="Select leave type" />
                </SelectTrigger>
                <SelectContent>
                  {LEAVE_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>{type}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Start Date *</Label>
                <Input type="date" value={formStartDate} onChange={(e) => setFormStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>End Date *</Label>
                <Input type="date" value={formEndDate} onChange={(e) => setFormEndDate(e.target.value)} min={formStartDate || undefined} />
              </div>
            </div>
            {formDuration > 0 && (
              <p className="text-xs text-muted-foreground">Duration: {formatDuration(formDuration)}</p>
            )}
            <div className="space-y-2">
              <Label>Reason</Label>
              <Textarea placeholder="Optional reason for leave" value={formReason} onChange={(e) => setFormReason(e.target.value)} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setShowRequestDialog(false); resetForm() }}>Cancel</Button>
            <Button onClick={handleSubmitRequest} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Submitting...' : 'Submit Request'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Reason Dialog */}
      <Dialog open={!!rejectDialogId} onOpenChange={(open) => { if (!open) setRejectDialogId(null); setRejectReason('') }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reject Leave Request</DialogTitle>
            <DialogDescription>Please provide a reason for rejection</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Rejection Reason</Label>
            <Textarea placeholder="Reason for rejection" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRejectDialogId(null); setRejectReason('') }}>Cancel</Button>
            <Button variant="destructive" onClick={handleReject} disabled={rejectMutation.isPending}>
              {rejectMutation.isPending ? 'Rejecting...' : 'Reject'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
