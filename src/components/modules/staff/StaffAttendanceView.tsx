'use client'

import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Clock, AlertTriangle, CheckCircle, XCircle, Download,
  CalendarDays, Filter, UserCheck, UserX, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'

// ── Types ────────────────────────────────────────────────────
interface AttendanceRecord {
  id: string
  employeeName: string
  department: string
  date: string
  clockIn: string | null
  clockOut: string | null
  status: string // present, late, absent, half_day
  lateMinutes: number
}

interface AttendanceResponse {
  records: AttendanceRecord[]
}

const statusConfig: Record<string, { color: string; icon: React.ReactNode }> = {
  present: { color: 'bg-emerald-100 text-emerald-800', icon: <CheckCircle className="size-4 text-emerald-600" /> },
  late: { color: 'bg-amber-100 text-amber-800', icon: <AlertTriangle className="size-4 text-amber-600" /> },
  absent: { color: 'bg-rose-100 text-rose-800', icon: <XCircle className="size-4 text-rose-600" /> },
  half_day: { color: 'bg-sky-100 text-sky-800', icon: <Clock className="size-4 text-sky-600" /> },
}

const departments = ['All', 'Front Desk', 'Housekeeping', 'F&B', 'Maintenance', 'Spa', 'Security']

// Mock data
const today = new Date().toISOString().split('T')[0]
const mockAttendance: AttendanceRecord[] = [
  { id: '1', employeeName: 'Rajesh Sharma', department: 'Front Desk', date: today, clockIn: '05:58', clockOut: null, status: 'present', lateMinutes: 0 },
  { id: '2', employeeName: 'Priya Thapa', department: 'Housekeeping', date: today, clockIn: '06:00', clockOut: null, status: 'present', lateMinutes: 0 },
  { id: '3', employeeName: 'Anil Karki', department: 'F&B', date: today, clockIn: '14:15', clockOut: null, status: 'late', lateMinutes: 15 },
  { id: '4', employeeName: 'Deepa Gurung', department: 'Front Desk', date: today, clockIn: '06:10', clockOut: null, status: 'late', lateMinutes: 10 },
  { id: '5', employeeName: 'Krishna Adhikari', department: 'F&B', date: today, clockIn: '05:55', clockOut: null, status: 'present', lateMinutes: 0 },
  { id: '6', employeeName: 'Maya Tamang', department: 'Housekeeping', date: today, clockIn: '06:00', clockOut: null, status: 'present', lateMinutes: 0 },
  { id: '7', employeeName: 'Bikash Rai', department: 'Maintenance', date: today, clockIn: null, clockOut: null, status: 'absent', lateMinutes: 0 },
  { id: '8', employeeName: 'Nisha Lama', department: 'Spa', date: today, clockIn: '14:00', clockOut: null, status: 'present', lateMinutes: 0 },
  { id: '9', employeeName: 'Sita Magar', department: 'Security', date: today, clockIn: '22:25', clockOut: null, status: 'late', lateMinutes: 25 },
  { id: '10', employeeName: 'Sunil Basnet', department: 'Security', date: today, clockIn: '06:00', clockOut: null, status: 'half_day', lateMinutes: 0 },
  { id: '11', employeeName: 'Hari Poudel', department: 'F&B', date: today, clockIn: '05:45', clockOut: '14:05', status: 'present', lateMinutes: 0 },
  { id: '12', employeeName: 'Gita Newar', department: 'Housekeeping', date: today, clockIn: '06:30', clockOut: null, status: 'late', lateMinutes: 30 },
]

export function StaffAttendanceView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const [deptFilter, setDeptFilter] = useState('All')
  const [dateFilter, setDateFilter] = useState(today)

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['attendance', pid, dateFilter],
    queryFn: () => apiFetch<AttendanceResponse>(`/api/attendance?date=${dateFilter}`),
    retry: 1,
  })

  const records = data?.records ?? mockAttendance

  const filtered = useMemo(() => {
    return records.filter((r) =>
      deptFilter === 'All' || r.department === deptFilter
    )
  }, [records, deptFilter])

  // Summary stats
  const stats = useMemo(() => {
    const present = filtered.filter((r) => r.status === 'present').length
    const late = filtered.filter((r) => r.status === 'late').length
    const absent = filtered.filter((r) => r.status === 'absent').length
    const halfDay = filtered.filter((r) => r.status === 'half_day').length
    const missingCheckout = filtered.filter((r) => r.clockIn && !r.clockOut).length
    return { present, late, absent, halfDay, total: filtered.length, missingCheckout }
  }, [filtered])

  // Department summary for chart
  const deptSummary = useMemo(() => {
    const map = new Map<string, { present: number; late: number; absent: number }>()
    filtered.forEach((r) => {
      const d = map.get(r.department) ?? { present: 0, late: 0, absent: 0 }
      if (r.status === 'present' || r.status === 'half_day') d.present++
      else if (r.status === 'late') d.late++
      else d.absent++
      map.set(r.department, d)
    })
    return Array.from(map.entries()).map(([dept, data]) => ({ department: dept, ...data }))
  }, [filtered])

  if (isError) {
    return (
      <div className="p-6">
        <ErrorState
          message={(error as Error)?.message}
          onRetry={() => void refetch()}
        />
      </div>
    )
  }

  // ② Loading State — attendance query in flight (KPI cards + records table)
  if (isLoading) {
    return (
      <div className="p-6">
        <LoadingState variant="cards" count={4} label="Loading attendance…" />
      </div>
    )
  }

  const kpis = [
    { label: 'Present', value: stats.present, icon: UserCheck, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    { label: 'Late Arrivals', value: stats.late, icon: AlertTriangle, color: 'text-amber-600', bg: 'bg-amber-50' },
    { label: 'Absent', value: stats.absent, icon: UserX, color: 'text-rose-600', bg: 'bg-rose-50' },
    { label: 'Missing Check-out', value: stats.missingCheckout, icon: Clock, color: 'text-sky-600', bg: 'bg-sky-50' },
  ]

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Attendance</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Today&apos;s attendance tracking &amp; records
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm">
            <Download className="size-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="w-full sm:w-48">
            <Filter className="size-4 mr-2" />
            <SelectValue placeholder="Department" />
          </SelectTrigger>
          <SelectContent>
            {departments.map((d) => (
              <SelectItem key={d} value={d}>{d === 'All' ? 'All Departments' : d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="w-full sm:w-44"
        />
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
                  <p className="text-2xl font-bold mt-1">{kpi.value}</p>
                </div>
                <div className={cn('flex size-10 items-center justify-center rounded-xl', kpi.bg)}>
                  <kpi.icon className={cn('size-5', kpi.color)} />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Attendance Table */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Attendance Records</CardTitle>
          </CardHeader>
          <CardContent>
            {filtered.length === 0 ? (
              deptFilter !== 'All' ? (
                <NoResultsState
                  searchLabel="attendance records"
                  filterNote={`Department: ${deptFilter} · Date: ${dateFilter}`}
                  onClear={() => setDeptFilter('All')}
                  size="sm"
                />
              ) : (
                <EmptyState
                  icon={CalendarDays}
                  title="No attendance records"
                  description="Records will appear here as staff clock in and out."
                  size="sm"
                />
              )
            ) : (
            <ScrollArea className="max-h-96">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="hidden sm:table-cell">Department</TableHead>
                    <TableHead>Clock In</TableHead>
                    <TableHead className="hidden md:table-cell">Clock Out</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Late</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((record) => {
                    const config = statusConfig[record.status]
                    return (
                      <TableRow key={record.id}>
                        <TableCell className="font-medium text-sm">{record.employeeName}</TableCell>
                        <TableCell className="hidden sm:table-cell text-sm">{record.department}</TableCell>
                        <TableCell className="text-sm">
                          {record.clockIn ?? <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm">
                          {record.clockOut ?? (
                            record.clockIn ? (
                              <span className="text-amber-600 text-xs">Pending</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge className={cn('text-xs', config.color)}>
                            {record.status === 'half_day' ? 'Half Day' : record.status.charAt(0).toUpperCase() + record.status.slice(1)}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm">
                          {record.lateMinutes > 0 ? (
                            <span className="text-amber-600 font-medium">{record.lateMinutes} min</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </ScrollArea>
            )}
          </CardContent>
        </Card>

        {/* Department Chart */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Users className="size-5 text-sky-600" />
              Department Summary
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={deptSummary} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="department" tick={{ fontSize: 10 }} angle={-25} textAnchor="end" height={60} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="present" stackId="a" fill="#10b981" name="Present" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="late" stackId="a" fill="#f59e0b" name="Late" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="absent" stackId="a" fill="#ef4444" name="Absent" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
