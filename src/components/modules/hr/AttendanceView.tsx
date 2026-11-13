'use client'

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Calendar } from '@/components/ui/calendar'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import {
  Clock, AlertTriangle, UserX, CheckCircle, CalendarIcon, Search, X,
  LogIn, LogOut, Users, Plus, Save, UserCheck, Download, CheckSquare,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toDateOnly, formatDate } from '@/lib/format'
import { exportToExcel } from '@/lib/export-excel'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface AttendanceRecord {
  id: string
  employeeId: string
  name: string
  department: string
  position: string
  checkIn: string | null
  checkOut: string | null
  status: string
  late: boolean
}

interface DeptSummary {
  department: string
  total: number
  present: number
  absent: number
  onLeave: number
  late: number
}

interface EmployeeOption {
  id: string
  firstName: string
  lastName: string
  department: string
  position: string
}

const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'on_leave', 'late'] as const

export function AttendanceView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const today = toDateOnly(new Date())
  const [selectedDate, setSelectedDate] = useState<Date>(new Date())
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedEmployee, setSelectedEmployee] = useState<string>('')
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false)
  const [bulkStatus, setBulkStatus] = useState<string>('present')
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(new Set())

  const dateStr = toDateOnly(selectedDate)
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery<{
    attendance: AttendanceRecord[]
    employees: EmployeeOption[]
    summary: { present: number; absent: number; onLeave: number; late: number; total: number }
    departmentSummary: DeptSummary[]
  }>({
    queryKey: ['attendance', pid, dateStr, departmentFilter],
    queryFn: () => {
      const params = new URLSearchParams()
      params.set('date', dateStr)
      if (departmentFilter !== 'all') params.set('department', departmentFilter)
      return apiFetch(`/api/attendance?${params.toString()}`)
    },
  })

  // Clock-in mutation
  const clockInMutation = useMutation({
    mutationFn: (body: { employeeId: string; employeeName: string; department: string; position: string; date: string }) =>
      apiFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clock-in', ...body }),
      }),
    onSuccess: () => {
      toast.success('Clocked in successfully')
      queryClient.invalidateQueries({ queryKey: ['attendance', pid] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Clock-out mutation
  const clockOutMutation = useMutation({
    mutationFn: (body: { employeeId: string; date: string }) =>
      apiFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clock-out', ...body }),
      }),
    onSuccess: () => {
      toast.success('Clocked out successfully')
      queryClient.invalidateQueries({ queryKey: ['attendance', pid] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Mark attendance status mutation
  const markStatusMutation = useMutation({
    mutationFn: (body: { id: string; status: string; late?: boolean }) =>
      apiFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      toast.success('Attendance status updated')
      queryClient.invalidateQueries({ queryKey: ['attendance', pid] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Bulk attendance create mutation
  const bulkMutation = useMutation({
    mutationFn: (records: Array<{ employeeId: string; employeeName: string; department: string; position: string; status: string; date: string; late?: boolean }>) => {
      return Promise.all(
        records.map((record) =>
          apiFetch('/api/attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(record),
          })
        )
      )
    },
    onSuccess: () => {
      toast.success('Bulk attendance recorded')
      setBulkDialogOpen(false)
      setBulkSelectedIds(new Set())
      queryClient.invalidateQueries({ queryKey: ['attendance', pid] })
    },
    onError: () => toast.error('Failed to record bulk attendance'),
  })

  // Filter attendance by search query (client-side)
  const filteredAttendance = useMemo(() => {
    const records = (data as any)?.attendance ?? []
    if (!searchQuery) return records
    const q = searchQuery.toLowerCase()
    return records.filter((r: AttendanceRecord) =>
      r.name.toLowerCase().includes(q) ||
      r.department.toLowerCase().includes(q) ||
      r.position.toLowerCase().includes(q),
    )
  }, [(data as any)?.attendance, searchQuery])

  // Employee list for clock-in selector
  const employeeOptions: EmployeeOption[] = useMemo(() => {
    return (data as any)?.employees ?? []
  }, [(data as any)?.employees])

  // Clocked-in employee IDs for today
  const clockedInIds = useMemo(() => {
    return new Set(
      ((data as any)?.attendance ?? [])
        .filter((a: AttendanceRecord) => a.checkIn && !a.checkOut)
        .map((a: AttendanceRecord) => a.employeeId),
    )
  }, [(data as any)?.attendance])

  // Not-yet-recorded employees (for bulk)
  const unrecordedEmployees = useMemo(() => {
    const recordedIds = new Set(((data as any)?.attendance ?? []).map((a: AttendanceRecord) => a.employeeId))
    return employeeOptions.filter((e) => !recordedIds.has(e.id))
  }, [(data as any)?.attendance, employeeOptions])

  const isToday = dateStr === today
  const isClockingIn = clockInMutation.isPending
  const isClockingOut = clockOutMutation.isPending

  // Export attendance to Excel
  const handleExport = async () => {
    const records = (data as any)?.attendance ?? []
    if (records.length === 0) { toast.error('No attendance data to export'); return }
    const headers = ['Employee', 'Department', 'Position', 'Check In', 'Check Out', 'Status', 'Late']
    const rows = records.map((r: AttendanceRecord) => [
      r.name, r.department, r.position, r.checkIn ?? '', r.checkOut ?? '', r.status, r.late ? 'Yes' : 'No',
    ])
    await exportToExcel(headers, rows, `attendance-${dateStr}`, {
      title: `Attendance Report — ${formatDate(dateStr)}`,
    })
    toast.success('Attendance exported as Excel')
  }

  // Mark all unrecorded as present
  const handleMarkAllPresent = () => {
    if (unrecordedEmployees.length === 0) { toast.info('All employees already have attendance records'); return }
    const records = unrecordedEmployees.map((e) => ({
      employeeId: e.id,
      employeeName: `${e.firstName} ${e.lastName}`,
      department: e.department,
      position: e.position,
      status: 'present',
      date: dateStr,
    }))
    bulkMutation.mutate(records)
  }

  // Handle clock-in
  function handleClockIn() {
    if (!selectedEmployee) {
      toast.error('Please select an employee to clock in')
      return
    }
    const emp = employeeOptions.find((e) => e.id === selectedEmployee)
    if (!emp) return

    clockInMutation.mutate({
      employeeId: emp.id,
      employeeName: `${emp.firstName} ${emp.lastName}`,
      department: emp.department,
      position: emp.position,
      date: dateStr,
    })
    setSelectedEmployee('')
  }

  // Handle clock-out
  function handleClockOut(employeeId: string) {
    clockOutMutation.mutate({ employeeId, date: dateStr })
  }

  // Handle bulk attendance submit
  function handleBulkSubmit() {
    if (bulkSelectedIds.size === 0) {
      toast.error('Please select employees for bulk attendance')
      return
    }
    const records = unrecordedEmployees
      .filter((e) => bulkSelectedIds.has(e.id))
      .map((e) => ({
        employeeId: e.id,
        employeeName: `${e.firstName} ${e.lastName}`,
        department: e.department,
        position: e.position,
        status: bulkStatus,
        date: dateStr,
        late: bulkStatus === 'late',
      }))
    bulkMutation.mutate(records)
  }

  // Toggle bulk selection
  function toggleBulkSelect(id: string) {
    setBulkSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllBulk() {
    setBulkSelectedIds(new Set(unrecordedEmployees.map((e) => e.id)))
  }

  function clearBulkSelection() {
    setBulkSelectedIds(new Set())
  }

  // Status badge helper
  function getStatusBadge(record: AttendanceRecord) {
    if (record.checkIn && !record.checkOut) {
      return (
        <Badge variant="outline" className="border-green-300 bg-green-50 text-green-700 dark:border-green-800 dark:bg-green-950 dark:text-green-300 text-xs">
          Clocked In
        </Badge>
      )
    }
    if (record.checkIn && record.checkOut) {
      return (
        <Badge variant="outline" className="border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 text-xs">
          Clocked Out
        </Badge>
      )
    }
    if (record.status === 'on_leave') {
      return (
        <Badge variant="outline" className="border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300 text-xs">
          On Leave
        </Badge>
      )
    }
    if (record.status === 'absent') {
      return (
        <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300 text-xs">
          Absent
        </Badge>
      )
    }
    if (record.status === 'half_day') {
      return (
        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300 text-xs">
          Half Day
        </Badge>
      )
    }
    if (record.status === 'late' || record.late) {
      return (
        <Badge variant="outline" className="border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300 text-xs">
          Late
        </Badge>
      )
    }
    return (
      <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300 text-xs">
        Not Clocked In
      </Badge>
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            {isToday ? "Today's Attendance" : `Attendance — ${formatDate(dateStr)}`}
          </h1>
          <p className="text-xs text-muted-foreground">
            {isToday ? 'Real-time attendance tracking' : `Attendance records for ${formatDate(dateStr)}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* Date Picker */}
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1.5">
                <CalendarIcon className="h-3.5 w-3.5" />
                {formatDate(dateStr)}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={(d) => {
                  if (d) {
                    setSelectedDate(d)
                    setCalendarOpen(false)
                  }
                }}
                initialFocus
              />
            </PopoverContent>
          </Popover>

          {/* Department Filter */}
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="w-[150px] h-7 text-[11px]">
              <SelectValue placeholder="Department" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {(data as any)?.departmentSummary?.map((dept: DeptSummary) => (
                <SelectItem key={dept.department} value={dept.department}>{dept.department}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Bulk Entry Button */}
          {isToday && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1.5"
              onClick={() => setBulkDialogOpen(true)}
            >
              <Users className="h-3.5 w-3.5" />
              Bulk Entry
            </Button>
          )}

          {/* Mark All Present */}
          {isToday && unrecordedEmployees.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1.5 text-green-700 border-green-300 hover:bg-green-50 dark:text-green-400 dark:border-green-800 dark:hover:bg-green-950"
              onClick={handleMarkAllPresent}
              disabled={bulkMutation.isPending}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Mark All Present
            </Button>
          )}

          {/* Export Button */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-[11px] gap-1.5"
            onClick={handleExport}
            disabled={!(data as any)?.attendance?.length}
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </Button>
        </div>
      </div>

      {/* Clock-In Section */}
      {isToday && (
        <Card className="p-3">
          <div className="flex flex-wrap items-center gap-3">
            <LogIn className="h-4 w-4 text-green-600" />
            <span className="text-xs font-medium text-muted-foreground">Quick Clock-In:</span>
            <Select value={selectedEmployee} onValueChange={setSelectedEmployee}>
              <SelectTrigger className="w-[220px] h-7 text-[11px]">
                <SelectValue placeholder="Select employee..." />
              </SelectTrigger>
              <SelectContent>
                {employeeOptions
                  .filter((e) => !clockedInIds.has(e.id))
                  .map((emp) => (
                    <SelectItem key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName} — {emp.department}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              className="h-7 text-[11px] gap-1.5 bg-green-600 hover:bg-green-700 text-white"
              onClick={handleClockIn}
              disabled={!selectedEmployee || isClockingIn}
            >
              {isClockingIn ? (
                <span className="flex items-center gap-1">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Clocking In...
                </span>
              ) : (
                <>
                  <LogIn className="h-3.5 w-3.5" />
                  Clock In
                </>
              )}
            </Button>
          </div>
        </Card>
      )}

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <CheckCircle className="h-4 w-4 text-green-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Present</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.present ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
              <UserX className="h-4 w-4 text-red-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Absent</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.absent ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Late Arrivals</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.late ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Clock className="h-4 w-4 text-blue-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">On Leave</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.onLeave ?? '—'}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <Users className="h-4 w-4 text-purple-600" />
            </div>
            <div>
              <p className="text-[10px] text-muted-foreground">Total</p>
              <p className="text-lg font-bold">{(data as any)?.summary?.total ?? '—'}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Department-wise Summary */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Department Summary</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[200px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Department</TableHead>
                  <TableHead className="text-center">Total</TableHead>
                  <TableHead className="text-center">Present</TableHead>
                  <TableHead className="text-center">Absent</TableHead>
                  <TableHead className="text-center">Late</TableHead>
                  <TableHead className="text-center">On Leave</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? Array.from({ length: 5 }).map((_, i) => (
                      <TableRow key={i}>
                        {Array.from({ length: 6 }).map((_, j) => (
                          <TableCell key={j} className="text-center">
                            <Skeleton className="mx-auto h-4 w-[40px]" />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  : (data as any)?.departmentSummary?.map((dept: DeptSummary) => (
                      <TableRow key={dept.department}>
                        <TableCell className="font-medium text-xs">{dept.department}</TableCell>
                        <TableCell className="text-center text-xs">{dept.total}</TableCell>
                        <TableCell className="text-center text-xs text-green-600 font-medium">{dept.present}</TableCell>
                        <TableCell className={cn('text-center text-xs font-medium', dept.absent > 0 && 'text-red-600')}>
                          {dept.absent}
                        </TableCell>
                        <TableCell className={cn('text-center text-xs font-medium', dept.late > 0 && 'text-amber-600')}>
                          {dept.late}
                        </TableCell>
                        <TableCell className="text-center text-xs text-blue-600">{dept.onLeave}</TableCell>
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* Employee Search */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search employees..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={cn('pl-9', searchQuery && 'pr-7')}
          />
          {searchQuery && (
            <button
              type="button"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 inline-flex items-center justify-center rounded-full bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
              onClick={() => setSearchQuery('')}
            >
              <X className="size-3" strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>

      {/* Detailed Attendance Grid */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Attendance Details</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-[400px]">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead className="hidden md:table-cell">Position</TableHead>
                  <TableHead className="text-center">Check In</TableHead>
                  <TableHead className="text-center">Check Out</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? Array.from({ length: 10 }).map((_, i) => (
                      <TableRow key={i}>
                        {Array.from({ length: 7 }).map((_, j) => (
                          <TableCell key={j}>
                            <Skeleton className="h-4 w-[80px]" />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  : filteredAttendance.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                        {searchQuery ? 'No employees match your search.' : 'No attendance records found.'}
                      </TableCell>
                    </TableRow>
                  ) : filteredAttendance.map((record: AttendanceRecord) => (
                      <TableRow key={record.employeeId}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            {record.name}
                            {record.late && (
                              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px]">
                                LATE
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">{record.department}</TableCell>
                        <TableCell className="hidden md:table-cell text-xs">{record.position}</TableCell>
                        <TableCell className="text-center">
                          {record.checkIn ? (
                            <span className={cn(record.late && 'text-amber-600 font-medium')}>
                              {record.checkIn}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          {record.checkOut ?? <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>{getStatusBadge(record)}</TableCell>
                        <TableCell className="text-center">
                          <div className="flex items-center justify-center gap-1">
                            {/* Quick status change */}
                            {isToday && (
                              <Select
                                value={record.status}
                                onValueChange={(val) => {
                                  markStatusMutation.mutate({
                                    id: record.id,
                                    status: val,
                                    late: val === 'late',
                                  })
                                }}
                              >
                                <SelectTrigger className="h-6 w-[80px] text-[10px]">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {ATTENDANCE_STATUSES.map((s) => (
                                    <SelectItem key={s} value={s} className="text-[10px]">
                                      {s.replace('_', ' ')}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                            {/* Clock out button */}
                            {isToday && record.checkIn && !record.checkOut ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 text-[10px] gap-1 border-orange-300 text-orange-700 hover:bg-orange-50 dark:border-orange-800 dark:text-orange-300 dark:hover:bg-orange-950"
                                onClick={() => handleClockOut(record.employeeId)}
                                disabled={isClockingOut}
                              >
                                {isClockingOut ? (
                                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
                                ) : (
                                  <LogOut className="h-3 w-3" />
                                )}
                              </Button>
                            ) : !isToday ? (
                              <span className="text-muted-foreground text-[10px]">—</span>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {/* ── Bulk Attendance Dialog ────────────────────────────── */}
      <Dialog open={bulkDialogOpen} onOpenChange={setBulkDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">Bulk Attendance Entry</DialogTitle>
            <DialogDescription>Mark attendance for multiple employees at once</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {/* Status selector */}
            <div className="space-y-1.5">
              <Label className="text-xs">Attendance Status</Label>
              <Select value={bulkStatus} onValueChange={setBulkStatus}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="present">Present</SelectItem>
                  <SelectItem value="absent">Absent</SelectItem>
                  <SelectItem value="half_day">Half Day</SelectItem>
                  <SelectItem value="on_leave">On Leave</SelectItem>
                  <SelectItem value="late">Late</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Selection controls */}
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {bulkSelectedIds.size} of {unrecordedEmployees.length} employees selected
              </p>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={selectAllBulk}>
                  Select All
                </Button>
                <Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={clearBulkSelection}>
                  Clear
                </Button>
              </div>
            </div>

            {/* Employee checkboxes */}
            <ScrollArea className="max-h-[300px]">
              <div className="space-y-1">
                {unrecordedEmployees.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-4">
                    All employees already have attendance records for this date.
                  </p>
                ) : (
                  unrecordedEmployees.map((emp) => (
                    <label
                      key={emp.id}
                      className={cn(
                        'flex items-center gap-3 p-2 rounded-lg border cursor-pointer transition-colors',
                        bulkSelectedIds.has(emp.id)
                          ? 'bg-primary/5 border-primary/30'
                          : 'bg-card hover:bg-muted/30',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={bulkSelectedIds.has(emp.id)}
                        onChange={() => toggleBulkSelect(emp.id)}
                        className="rounded border-gray-300"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium">{emp.firstName} {emp.lastName}</p>
                        <p className="text-[10px] text-muted-foreground">{emp.department} · {emp.position}</p>
                      </div>
                    </label>
                  ))
                )}
              </div>
            </ScrollArea>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setBulkDialogOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              className="h-7 text-xs gap-1.5"
              onClick={handleBulkSubmit}
              disabled={bulkSelectedIds.size === 0 || bulkMutation.isPending}
            >
              {bulkMutation.isPending ? (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Mark {bulkSelectedIds.size} as {bulkStatus.replace('_', ' ')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
