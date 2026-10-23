'use client'

import { useMemo, useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { usePropertyStore, useNavigationStore } from '@/lib/store'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Users, UserPlus, Briefcase, TrendingUp, TrendingDown, Clock, DollarSign,
  Award, BarChart3, AlertTriangle, CheckCircle, UserX, CalendarDays,
  ArrowRight, FileText, UserCheck, RefreshCw, Star, Banknote,
} from 'lucide-react'
import { cn, formatNPR } from '@/lib/utils'

// ── Types ────────────────────────────────────────────────────
interface Employee {
  id: string
  firstName: string
  lastName: string
  email?: string
  phone?: string
  department: string
  position: string
  role: string
  gender?: string
  hireDate?: string
  salary?: number
  status: string
}

interface JobPosting {
  id: string
  position: string
  department: string
  status: string
  appliedCount: number
  screeningCount: number
  interviewCount: number
  offerCount: number
  createdAt: string
}

interface LeaveRequest {
  id: string
  employeeName: string
  leaveType: string
  startDate: string
  endDate: string
  status: string
}

interface EmployeesResponse {
  employees: Employee[]
  total: number
}

interface RecruitmentResponse {
  postings: JobPosting[]
  stats: {
    totalOpen: number
    totalApplicants: number
    byDepartment: Record<string, { open: number; total: number; hired: number }>
  }
}

interface LeaveResponse {
  requests: LeaveRequest[]
  stats: {
    totalPending: number
    totalApproved: number
    totalRejected: number
  }
}

interface AttendanceResponse {
  date: string
  attendance: Array<{
    id: string
    employeeId: string
    employeeName: string
    department: string
    status: string
    late: boolean
  }>
  summary: {
    present: number
    absent: number
    onLeave: number
    late: number
    total: number
  }
}

// ── API helpers ──────────────────────────────────────────────
function fetchEmployees() {

  return apiFetch<EmployeesResponse>('/api/employees')
}

function fetchRecruitment() {
  return apiFetch<RecruitmentResponse>('/api/recruitment')
}

function fetchLeaves() {
  return apiFetch<LeaveResponse>('/api/leave')
}

function fetchAttendance() {
  const today = new Date()
  const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return apiFetch<AttendanceResponse>(`/api/attendance?date=${dateStr}`)
}

// ── Constants ────────────────────────────────────────────────
const PIPELINE_STAGES = [
  { key: 'open', label: 'Open', color: 'bg-blue-500' },
  { key: 'screening', label: 'Screening', color: 'bg-amber-500' },
  { key: 'interview', label: 'Interview', color: 'bg-purple-500' },
  { key: 'offer', label: 'Offer', color: 'bg-green-500' },
  { key: 'hired', label: 'Hired', color: 'bg-emerald-600' },
] as const

const DEPARTMENT_COLORS: Record<string, string> = {
  'Front Office': 'bg-blue-500',
  'Housekeeping': 'bg-teal-500',
  'F&B': 'bg-orange-500',
  'Food & Beverage': 'bg-orange-500',
  'Kitchen': 'bg-amber-500',
  'Maintenance': 'bg-slate-500',
  'Engineering': 'bg-slate-500',
  'Security': 'bg-red-500',
  'HR': 'bg-purple-500',
  'Finance': 'bg-green-500',
  'Sales & Marketing': 'bg-pink-500',
  'IT': 'bg-cyan-500',
  'Spa': 'bg-rose-500',
  'Spa & Wellness': 'bg-rose-500',
  'Laundry': 'bg-lime-500',
  'Front Desk': 'bg-blue-500',
  'Events & Banquet': 'bg-pink-500',
}

const DEPT_BAR_COLORS: Record<string, string> = {
  'Front Office': '#3b82f6',
  'Housekeeping': '#14b8a6',
  'F&B': '#f97316',
  'Food & Beverage': '#f97316',
  'Kitchen': '#f59e0b',
  'Maintenance': '#64748b',
  'Engineering': '#64748b',
  'Security': '#ef4444',
  'HR': '#a855f7',
  'Finance': '#22c55e',
  'Sales & Marketing': '#ec4899',
  'IT': '#06b6d4',
  'Spa': '#f43f5e',
  'Spa & Wellness': '#f43f5e',
  'Laundry': '#84cc16',
  'Front Desk': '#3b82f6',
  'Events & Banquet': '#ec4899',
}

// ── Payroll & Performance types for dashboard ───────────────
interface PayrollSummary {
  summary?: {
    totalNetPay: number
    totalBaseSalary: number
    employeeCount: number
  }
}

interface PerfSummary {
  stats?: {
    totalReviews: number
    avgScore: number
  }
}

// ── Component ────────────────────────────────────────────────
export function HrDashboardView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const { navigateTo } = useNavigationStore()
  const queryClient = useQueryClient()

  // ── Queries ─────────────────────────────────────────────────
  const { data: employeesData, isLoading: empLoading, error: empError } = useQuery({
    queryKey: ['employees', pid],
    queryFn: fetchEmployees,
    retry: 1,
  })

  const { data: recruitmentData, isLoading: recLoading, error: recError } = useQuery({
    queryKey: ['recruitment', pid],
    queryFn: fetchRecruitment,
    retry: 1,
  })

  const { data: leaveData, isLoading: leaveLoading, error: leaveError } = useQuery({
    queryKey: ['leaves', pid],
    queryFn: fetchLeaves,
    retry: 1,
  })

  const { data: attendanceData, isLoading: attLoading, error: attError } = useQuery({
    queryKey: ['attendance-today', pid],
    queryFn: fetchAttendance,
    retry: 1,
  })

  // Payroll summary for current month
  const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  const { data: payrollData, isLoading: payLoading } = useQuery<PayrollSummary>({
    queryKey: ['payroll-dashboard', pid, currentMonth],
    queryFn: () => apiFetch(`/api/payroll?month=${currentMonth}`),
    retry: 1,
  })

  // Performance summary
  const { data: perfData, isLoading: perfLoading } = useQuery<PerfSummary>({
    queryKey: ['performance-dashboard', pid],
    queryFn: () => apiFetch('/api/performance'),
    retry: 1,
  })

  // Refresh all dashboard data
  const handleRefresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['employees', pid] })
    queryClient.invalidateQueries({ queryKey: ['recruitment', pid] })
    queryClient.invalidateQueries({ queryKey: ['leaves', pid] })
    queryClient.invalidateQueries({ queryKey: ['attendance-today', pid] })
    queryClient.invalidateQueries({ queryKey: ['payroll-dashboard', pid] })
    queryClient.invalidateQueries({ queryKey: ['performance-dashboard', pid] })
  }, [queryClient, pid])

  const employees: Employee[] = employeesData?.employees || []
  const postings: JobPosting[] = recruitmentData?.postings || []
  const leaveRequests: LeaveRequest[] = (leaveData?.requests || []).map((r) => ({
    ...r,
    status: r.status?.toLowerCase() || '',
  }))

  const isLoading = empLoading || recLoading || leaveLoading || attLoading
  const hasError = empError || recError || leaveError || attError

  // ── Derived KPIs ────────────────────────────────────────────
  const kpis = useMemo(() => {
    const totalHeadcount = employees.filter((e) => e.status === 'active').length

    const now = new Date()
    const currentMonth = now.getMonth()
    const currentYear = now.getFullYear()
    const newHires = employees.filter((e) => {
      if (!e.hireDate) return false
      const d = new Date(e.hireDate)
      return d.getMonth() === currentMonth && d.getFullYear() === currentYear
    }).length

    const openPositions = recruitmentData?.stats?.totalOpen ?? postings.filter((p) => p.status === 'Open').length

    const totalEver = employees.length
    const inactive = employees.filter((e) => e.status !== 'active').length
    const turnoverRate = totalEver > 0 ? ((inactive / totalEver) * 100).toFixed(1) : '0.0'

    const activeWithHireDate = employees.filter((e) => e.status === 'active' && e.hireDate)
    const avgTenureMonths = activeWithHireDate.length > 0
      ? activeWithHireDate.reduce((sum, e) => {
          const diffMs = now.getTime() - new Date(e.hireDate!).getTime()
          return sum + diffMs / (1000 * 60 * 60 * 24 * 30.44)
        }, 0) / activeWithHireDate.length
      : 0

    const activeWithSalary = employees.filter((e) => e.status === 'active' && e.salary)
    const avgSalary = activeWithSalary.length > 0
      ? activeWithSalary.reduce((sum, e) => sum + (e.salary || 0), 0) / activeWithSalary.length
      : 0

    return { totalHeadcount, newHires, openPositions, turnoverRate, avgTenureMonths, avgSalary }
  }, [employees, postings, recruitmentData])

  // ── Department distribution ────────────────────────────────
  const departmentDistribution = useMemo(() => {
    const map = new Map<string, { count: number; totalSalary: number }>()
    employees
      .filter((e) => e.status === 'active')
      .forEach((e) => {
        const existing = map.get(e.department) || { count: 0, totalSalary: 0 }
        existing.count += 1
        existing.totalSalary += e.salary || 0
        map.set(e.department, existing)
      })
    return Array.from(map.entries())
      .map(([name, data]) => ({
        name,
        headcount: data.count,
        avgSalary: data.count > 0 ? Math.round(data.totalSalary / data.count) : 0,
      }))
      .sort((a, b) => b.headcount - a.headcount)
  }, [employees])

  const maxDeptHeadcount = useMemo(() => {
    return departmentDistribution.length > 0 ? departmentDistribution[0].headcount : 1
  }, [departmentDistribution])

  // ── Gender ratio ───────────────────────────────────────────
  const genderRatio = useMemo(() => {
    const active = employees.filter((e) => e.status === 'active')
    const male = active.filter((e) => e.gender?.toLowerCase() === 'male').length
    const female = active.filter((e) => e.gender?.toLowerCase() === 'female').length
    const other = active.length - male - female
    return { male, female, other, total: active.length }
  }, [employees])

  // ── Recent activity (latest hires/changes) ────────────────
  const recentActivity = useMemo(() => {
    return [...employees]
      .filter((e) => e.hireDate)
      .sort((a, b) => new Date(b.hireDate!).getTime() - new Date(a.hireDate!).getTime())
      .slice(0, 8)
      .map((e) => ({
        id: e.id,
        name: `${e.firstName} ${e.lastName}`,
        department: e.department,
        position: e.position,
        date: e.hireDate!,
        status: e.status,
      }))
  }, [employees])

  // ── Pending leave summaries by type ──────────────────────────
  const leaveSummary = useMemo(() => {
    const pending = leaveRequests.filter((r) => r.status === 'pending')
    const map = new Map<string, number>()
    pending.forEach((r) => {
      map.set(r.leaveType, (map.get(r.leaveType) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
  }, [leaveRequests])

  // ── Pipeline counts ────────────────────────────────────────
  const pipelineCounts = useMemo(() => {
    const counts: Record<string, number> = { open: 0, screening: 0, interview: 0, offer: 0, hired: 0 }
    postings.forEach((p) => {
      if (p.status === 'Open') counts.open++
      if (p.status === 'Filled') counts.hired++
      counts.screening += p.screeningCount || 0
      counts.interview += p.interviewCount || 0
      counts.offer += p.offerCount || 0
    })
    return counts
  }, [postings])

  // ── Attendance summary ────────────────────────────────────
  const attSummary = attendanceData?.summary

  // ── Loading state ──────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-64 mt-2" />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">HR Dashboard</h1>
          <p className="text-xs text-muted-foreground">Workforce overview, attendance, recruitment & leave summary</p>
        </div>
        <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1.5 text-muted-foreground hover:text-foreground" onClick={handleRefresh}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Error Banner */}
      {hasError && !isLoading && (
        <Card className="p-3 border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Some data failed to load. Showing available data.
            </p>
          </div>
        </Card>
      )}

      {/* ── KPI Cards ─────────────────────────────────────────── */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950">
              <Users className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Headcount</p>
              <p className="text-lg font-bold">{kpis.totalHeadcount}</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <UserPlus className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">New Hires (This Month)</p>
              <p className="text-lg font-bold text-green-600">{kpis.newHires}</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950">
              <Briefcase className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Open Positions</p>
              <p className="text-lg font-bold text-amber-600">{kpis.openPositions}</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950">
              {Number(kpis.turnoverRate) > 10
                ? <TrendingUp className="h-5 w-5 text-red-600" />
                : <TrendingDown className="h-5 w-5 text-red-600" />}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Turnover Rate</p>
              <p className="text-lg font-bold text-red-600">{kpis.turnoverRate}%</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950">
              <Clock className="h-5 w-5 text-purple-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Avg Tenure</p>
              <p className="text-lg font-bold">
                {kpis.avgTenureMonths >= 12
                  ? `${(kpis.avgTenureMonths / 12).toFixed(1)} yr`
                  : `${Math.round(kpis.avgTenureMonths)} mo`}
              </p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950">
              <DollarSign className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Avg Salary</p>
              <p className="text-lg font-bold">{formatNPR(kpis.avgSalary)}</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-950">
              <Banknote className="h-5 w-5 text-teal-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Monthly Payroll</p>
              <p className="text-lg font-bold">{payLoading ? '—' : formatNPR(payrollData?.summary?.totalNetPay ?? 0)}</p>
            </div>
          </div>
        </Card>

        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100 dark:bg-violet-950">
              <Star className="h-5 w-5 text-violet-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Avg Performance</p>
              <p className="text-lg font-bold">{perfLoading ? '—' : (perfData?.stats?.avgScore?.toFixed(1) ?? '—')}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* ── Today's Attendance Summary + Quick Actions ────────── */}
      <div className="grid gap-2 md:grid-cols-2">
        {/* Attendance Summary */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-green-500" />
                Today&apos;s Attendance
              </CardTitle>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px] gap-1 text-muted-foreground hover:text-foreground"
                onClick={() => navigateTo('hr', 'attendance')}
              >
                View All <ArrowRight className="h-3 w-3" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {attLoading ? (
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : attSummary ? (
              <div className="grid grid-cols-4 gap-2">
                <div className="flex flex-col items-center gap-1 p-2 rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800">
                  <CheckCircle className="h-4 w-4 text-green-600" />
                  <p className="text-lg font-bold text-green-700 dark:text-green-300">{attSummary.present}</p>
                  <p className="text-[10px] text-green-600 dark:text-green-400">Present</p>
                </div>
                <div className="flex flex-col items-center gap-1 p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800">
                  <UserX className="h-4 w-4 text-red-600" />
                  <p className="text-lg font-bold text-red-700 dark:text-red-300">{attSummary.absent}</p>
                  <p className="text-[10px] text-red-600 dark:text-red-400">Absent</p>
                </div>
                <div className="flex flex-col items-center gap-1 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <p className="text-lg font-bold text-amber-700 dark:text-amber-300">{attSummary.late}</p>
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">Late</p>
                </div>
                <div className="flex flex-col items-center gap-1 p-2 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                  <Clock className="h-4 w-4 text-blue-600" />
                  <p className="text-lg font-bold text-blue-700 dark:text-blue-300">{attSummary.onLeave}</p>
                  <p className="text-[10px] text-blue-600 dark:text-blue-400">On Leave</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground text-center py-4">No attendance data for today.</p>
            )}
            {/* Attendance progress bar */}
            {attSummary && attSummary.total > 0 && (
              <div className="mt-3 space-y-1">
                <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                  {attSummary.present > 0 && (
                    <div
                      className="bg-green-500"
                      style={{ width: `${(attSummary.present / attSummary.total) * 100}%` }}
                    />
                  )}
                  {attSummary.late > 0 && (
                    <div
                      className="bg-amber-500"
                      style={{ width: `${(attSummary.late / attSummary.total) * 100}%` }}
                    />
                  )}
                  {attSummary.absent > 0 && (
                    <div
                      className="bg-red-500"
                      style={{ width: `${(attSummary.absent / attSummary.total) * 100}%` }}
                    />
                  )}
                  {attSummary.onLeave > 0 && (
                    <div
                      className="bg-blue-500"
                      style={{ width: `${(attSummary.onLeave / attSummary.total) * 100}%` }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>
                    Attendance rate: <strong className="text-foreground">
                      {Math.round(((attSummary.present + attSummary.late) / attSummary.total) * 100)}%
                    </strong>
                  </span>
                  <span>{attSummary.total} total staff</span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Quick Actions */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Award className="h-4 w-4 text-purple-500" />
              Quick Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigateTo('hr', 'employees')}
                className="flex items-center gap-2 p-3 rounded-lg border bg-card hover:bg-muted/50 transition-colors text-left"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950 shrink-0">
                  <UserPlus className="h-4 w-4 text-blue-600" />
                </div>
                <div>
                  <p className="text-xs font-medium">Add Employee</p>
                  <p className="text-[10px] text-muted-foreground">Staff directory</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigateTo('hr', 'leave')}
                className="flex items-center gap-2 p-3 rounded-lg border bg-card hover:bg-muted/50 transition-colors text-left"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950 shrink-0">
                  <CalendarDays className="h-4 w-4 text-amber-600" />
                </div>
                <div>
                  <p className="text-xs font-medium">Apply Leave</p>
                  <p className="text-[10px] text-muted-foreground">
                    {leaveData?.stats?.totalPending ?? 0} pending
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigateTo('hr', 'payslip')}
                className="flex items-center gap-2 p-3 rounded-lg border bg-card hover:bg-muted/50 transition-colors text-left"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950 shrink-0">
                  <FileText className="h-4 w-4 text-green-600" />
                </div>
                <div>
                  <p className="text-xs font-medium">View Payslips</p>
                  <p className="text-[10px] text-muted-foreground">Payroll & payslips</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigateTo('hr', 'attendance')}
                className="flex items-center gap-2 p-3 rounded-lg border bg-card hover:bg-muted/50 transition-colors text-left"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950 shrink-0">
                  <UserCheck className="h-4 w-4 text-purple-600" />
                </div>
                <div>
                  <p className="text-xs font-medium">Mark Attendance</p>
                  <p className="text-[10px] text-muted-foreground">Clock in/out</p>
                </div>
              </button>
            </div>

            {/* Leave status quick view */}
            <div className="mt-3 flex items-center gap-2">
              {leaveData?.stats && (
                <>
                  <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300 text-[10px]">
                    {leaveData.stats.totalPending} Pending
                  </Badge>
                  <Badge variant="outline" className="bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300 text-[10px]">
                    {leaveData.stats.totalApproved} Approved
                  </Badge>
                  <Badge variant="outline" className="bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300 text-[10px]">
                    {leaveData.stats.totalRejected} Rejected
                  </Badge>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── Middle Row: Department Distribution + Hiring Pipeline ── */}
      <div className="grid gap-2 md:grid-cols-2">
        {/* Department Distribution with Bar Chart */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-blue-500" />
              Department Distribution
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {/* Visual bar chart */}
            {departmentDistribution.length > 0 && (
              <div className="mb-3 space-y-1.5">
                {departmentDistribution.slice(0, 8).map((dept) => {
                  const barWidth = maxDeptHeadcount > 0
                    ? Math.round((dept.headcount / maxDeptHeadcount) * 100)
                    : 0
                  const barColor = DEPT_BAR_COLORS[dept.name] || '#6b7280'
                  return (
                    <div key={dept.name} className="flex items-center gap-2">
                      <span className="w-24 text-[10px] text-muted-foreground truncate shrink-0">{dept.name}</span>
                      <div className="flex-1 h-5 bg-muted rounded overflow-hidden relative">
                        <div
                          className="h-full rounded transition-all"
                          style={{ width: `${barWidth}%`, backgroundColor: barColor }}
                        />
                        <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-white mix-blend-difference">
                          {dept.headcount}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {/* Table view */}
            <ScrollArea className="max-h-[200px]">
              {departmentDistribution.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">No active employees yet.</p>
              ) : (
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Department</TableHead>
                      <TableHead className="text-center">Headcount</TableHead>
                      <TableHead className="text-right">Avg Salary</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {departmentDistribution.map((dept) => (
                      <TableRow key={dept.name}>
                        <TableCell className="text-xs font-medium">
                          <div className="flex items-center gap-1.5">
                            <div
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{ backgroundColor: DEPT_BAR_COLORS[dept.name] || '#6b7280' }}
                            />
                            {dept.name}
                          </div>
                        </TableCell>
                        <TableCell className="text-center text-xs font-semibold">{dept.headcount}</TableCell>
                        <TableCell className="text-right text-xs">{formatNPR(dept.avgSalary)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Hiring Pipeline */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Award className="h-4 w-4 text-amber-500" />
              Hiring Pipeline
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {postings.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">No open positions in the pipeline.</p>
            ) : (
              <div className="space-y-4">
                {/* Pipeline stages visual */}
                <div className="flex items-center gap-1">
                  {PIPELINE_STAGES.map((stage) => (
                    <div key={stage.key} className="flex-1 flex flex-col items-center">
                      <div className={cn(
                        'w-full h-8 rounded-md flex items-center justify-center text-white text-xs font-bold',
                        stage.color,
                        pipelineCounts[stage.key] === 0 && 'opacity-30',
                      )}>
                        {pipelineCounts[stage.key] || 0}
                      </div>
                      <p className="text-[10px] text-muted-foreground mt-1 text-center">{stage.label}</p>
                    </div>
                  ))}
                </div>

                {/* Position list */}
                <ScrollArea className="max-h-[200px]">
                  <div className="space-y-1.5">
                    {postings.slice(0, 10).map((pos) => {
                      const stageKey = pos.status === 'Open' ? 'open' : pos.status === 'Filled' ? 'hired' : 'open'
                      const stageMeta = PIPELINE_STAGES.find((s) => s.key === stageKey)
                      return (
                        <div key={pos.id} className="flex items-center gap-2 p-2 rounded-lg border bg-card">
                          <div className={cn('h-2 w-2 rounded-full shrink-0', stageMeta?.color || 'bg-gray-400')} />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium truncate">{pos.position}</p>
                            <p className="text-[10px] text-muted-foreground">{pos.department}</p>
                          </div>
                          <Badge variant="secondary" className="text-[10px]">
                            {pos.appliedCount} applicants
                          </Badge>
                        </div>
                      )
                    })}
                  </div>
                </ScrollArea>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Bottom Row: Recent Activity + Leave Summary + Gender Ratio ── */}
      <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
        {/* Recent Activity */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Clock className="h-4 w-4 text-purple-500" />
              Recent Activity
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[260px]">
              {recentActivity.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">No recent employee activity.</p>
              ) : (
                <div className="space-y-2">
                  {recentActivity.map((activity) => (
                    <div key={activity.id} className="flex items-center gap-2 p-2 rounded-lg border bg-card">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950 shrink-0">
                        <Users className="h-3.5 w-3.5 text-blue-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium truncate">{activity.name}</p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {activity.position} &middot; {activity.department}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <Badge
                          variant={activity.status === 'active' ? 'default' : 'secondary'}
                          className="text-[10px]"
                        >
                          {activity.status}
                        </Badge>
                        <p className="text-[10px] text-muted-foreground mt-1">
                          {new Date(activity.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Leave Summary */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-500" />
              Leave Summary
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[260px]">
              {leaveSummary.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <Clock className="h-8 w-8 text-muted-foreground/40 mb-2" />
                  <p className="text-xs text-muted-foreground">No pending leave requests.</p>
                  <p className="text-[10px] text-muted-foreground/70 mt-1">Pending requests will appear here when submitted.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {leaveSummary.map((item) => (
                    <div key={item.type} className="flex items-center justify-between p-2 rounded-lg border bg-card">
                      <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-950 shrink-0">
                          <Clock className="h-3.5 w-3.5 text-amber-600" />
                        </div>
                        <span className="text-xs font-medium">{item.type}</span>
                      </div>
                      <Badge variant="secondary" className="text-[10px]">
                        {item.count} pending
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Gender Ratio */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Users className="h-4 w-4 text-green-500" />
              Gender Ratio
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {genderRatio.total === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">No active employees to display.</p>
            ) : (
              <div className="space-y-4">
                {/* Visual bar */}
                <div className="flex h-8 w-full overflow-hidden rounded-lg">
                  {genderRatio.male > 0 && (
                    <div
                      className="flex items-center justify-center bg-blue-500 text-white text-xs font-bold"
                      style={{ width: `${(genderRatio.male / genderRatio.total) * 100}%` }}
                    >
                      {Math.round((genderRatio.male / genderRatio.total) * 100)}%
                    </div>
                  )}
                  {genderRatio.female > 0 && (
                    <div
                      className="flex items-center justify-center bg-pink-500 text-white text-xs font-bold"
                      style={{ width: `${(genderRatio.female / genderRatio.total) * 100}%` }}
                    >
                      {Math.round((genderRatio.female / genderRatio.total) * 100)}%
                    </div>
                  )}
                  {genderRatio.other > 0 && (
                    <div
                      className="flex items-center justify-center bg-purple-500 text-white text-xs font-bold"
                      style={{ width: `${(genderRatio.other / genderRatio.total) * 100}%` }}
                    >
                      {Math.round((genderRatio.other / genderRatio.total) * 100)}%
                    </div>
                  )}
                </div>

                {/* Legend */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="flex flex-col items-center gap-1 p-2 rounded-lg border bg-card">
                    <div className="h-3 w-3 rounded-full bg-blue-500" />
                    <p className="text-[10px] text-muted-foreground">Male</p>
                    <p className="text-sm font-bold">{genderRatio.male}</p>
                  </div>
                  <div className="flex flex-col items-center gap-1 p-2 rounded-lg border bg-card">
                    <div className="h-3 w-3 rounded-full bg-pink-500" />
                    <p className="text-[10px] text-muted-foreground">Female</p>
                    <p className="text-sm font-bold">{genderRatio.female}</p>
                  </div>
                  <div className="flex flex-col items-center gap-1 p-2 rounded-lg border bg-card">
                    <div className="h-3 w-3 rounded-full bg-purple-500" />
                    <p className="text-[10px] text-muted-foreground">Other</p>
                    <p className="text-sm font-bold">{genderRatio.other}</p>
                  </div>
                </div>

                {/* Ratio text */}
                <p className="text-xs text-muted-foreground text-center">
                  Male : Female = {genderRatio.male} : {genderRatio.female}
                  {genderRatio.other > 0 && ` (+ ${genderRatio.other} other)`}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
