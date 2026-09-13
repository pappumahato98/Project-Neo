'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Users, UserPlus, Briefcase, TrendingUp, TrendingDown, Clock, DollarSign, Award, BarChart3,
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

interface RecruitmentPosition {
  id: string
  title: string
  department: string
  stage: 'open' | 'screening' | 'interview' | 'offer' | 'hired'
  applicantCount: number
  postedDate: string
}

interface LeaveRequest {
  id: string
  employeeName: string
  type: string
  startDate: string
  endDate: string
  status: 'pending' | 'approved' | 'rejected'
}

interface EmployeesResponse {
  employees: Employee[]
  total: number
}

interface RecruitmentResponse {
  positions: RecruitmentPosition[]
  total: number
}

interface LeaveResponse {
  requests: LeaveRequest[]
  total: number
}

// ── API helpers ──────────────────────────────────────────────
function fetchEmployees() {
  return apiFetch<EmployeesResponse>('/api/employees')
}

function fetchRecruitment() {
  return apiFetch<RecruitmentResponse>('/api/recruitment')
}

function fetchLeaves() {
  return apiFetch<LeaveResponse>('/api/leaves')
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
  'Kitchen': 'bg-amber-500',
  'Maintenance': 'bg-slate-500',
  'Security': 'bg-red-500',
  'HR': 'bg-purple-500',
  'Finance': 'bg-green-500',
  'Sales & Marketing': 'bg-pink-500',
  'IT': 'bg-cyan-500',
  'Spa': 'bg-rose-500',
  'Laundry': 'bg-lime-500',
}

// ── Component ────────────────────────────────────────────────
export function HrDashboardView() {
  // ── Queries ─────────────────────────────────────────────────
  const { data: employeesData, isLoading: empLoading } = useQuery({
    queryKey: ['employees'],
    queryFn: fetchEmployees,
  })

  const { data: recruitmentData, isLoading: recLoading } = useQuery({
    queryKey: ['recruitment'],
    queryFn: fetchRecruitment,
  })

  const { data: leaveData, isLoading: leaveLoading } = useQuery({
    queryKey: ['leaves'],
    queryFn: fetchLeaves,
  })

  const employees: Employee[] = employeesData?.employees || []
  const positions: RecruitmentPosition[] = recruitmentData?.positions || []
  const leaveRequests: LeaveRequest[] = leaveData?.requests || []

  const isLoading = empLoading || recLoading || leaveLoading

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

    const openPositions = positions.filter((p) => p.stage !== 'hired').length

    // Simplified turnover: inactive / total * 100
    const totalEver = employees.length
    const inactive = employees.filter((e) => e.status !== 'active').length
    const turnoverRate = totalEver > 0 ? ((inactive / totalEver) * 100).toFixed(1) : '0.0'

    // Average tenure in years for active employees
    const activeWithHireDate = employees.filter((e) => e.status === 'active' && e.hireDate)
    const avgTenureMonths = activeWithHireDate.length > 0
      ? activeWithHireDate.reduce((sum, e) => {
          const diffMs = now.getTime() - new Date(e.hireDate!).getTime()
          return sum + diffMs / (1000 * 60 * 60 * 24 * 30.44)
        }, 0) / activeWithHireDate.length
      : 0

    // Average salary for active employees
    const activeWithSalary = employees.filter((e) => e.status === 'active' && e.salary)
    const avgSalary = activeWithSalary.length > 0
      ? activeWithSalary.reduce((sum, e) => sum + (e.salary || 0), 0) / activeWithSalary.length
      : 0

    return { totalHeadcount, newHires, openPositions, turnoverRate, avgTenureMonths, avgSalary }
  }, [employees, positions])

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

  // ── Pending leave summary by type ──────────────────────────
  const leaveSummary = useMemo(() => {
    const pending = leaveRequests.filter((r) => r.status === 'pending')
    const map = new Map<string, number>()
    pending.forEach((r) => {
      map.set(r.type, (map.get(r.type) || 0) + 1)
    })
    return Array.from(map.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
  }, [leaveRequests])

  // ── Pipeline counts ────────────────────────────────────────
  const pipelineCounts = useMemo(() => {
    const counts: Record<string, number> = { open: 0, screening: 0, interview: 0, offer: 0, hired: 0 }
    positions.forEach((p) => {
      counts[p.stage] = (counts[p.stage] || 0) + 1
    })
    return counts
  }, [positions])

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
          <p className="text-xs text-muted-foreground">Workforce overview, recruitment pipeline & leave summary</p>
        </div>
      </div>

      {/* ── KPI Cards ─────────────────────────────────────────── */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
      </div>

      {/* ── Middle Row: Department Distribution + Hiring Pipeline ── */}
      <div className="grid gap-2 md:grid-cols-2">
        {/* Department Distribution */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-blue-500" />
              Department Distribution
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            <ScrollArea className="max-h-[300px]">
              {departmentDistribution.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">No active employees yet.</p>
              ) : (
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Department</TableHead>
                      <TableHead className="text-center">Headcount</TableHead>
                      <TableHead className="text-right">Avg Salary</TableHead>
                      <TableHead className="w-[80px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {departmentDistribution.map((dept) => {
                      const barWidth = maxDeptHeadcount > 0
                        ? Math.round((dept.headcount / maxDeptHeadcount) * 100)
                        : 0
                      const barColor = DEPARTMENT_COLORS[dept.name] || 'bg-gray-500'
                      return (
                        <TableRow key={dept.name}>
                          <TableCell className="text-xs font-medium">{dept.name}</TableCell>
                          <TableCell className="text-center text-xs font-semibold">{dept.headcount}</TableCell>
                          <TableCell className="text-right text-xs">{formatNPR(dept.avgSalary)}</TableCell>
                          <TableCell className="w-[80px]">
                            <div className="h-2 w-full rounded-full bg-muted">
                              <div
                                className={cn('h-2 rounded-full', barColor)}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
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
            {positions.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">No open positions in the pipeline.</p>
            ) : (
              <div className="space-y-4">
                {/* Pipeline stages visual */}
                <div className="flex items-center gap-1">
                  {PIPELINE_STAGES.map((stage, idx) => (
                    <div key={stage.key} className="flex-1 flex flex-col items-center">
                      <div className={cn(
                        'w-full h-8 rounded-md flex items-center justify-center text-white text-xs font-bold',
                        stage.color,
                        pipelineCounts[stage.key] === 0 && 'opacity-30',
                      )}>
                        {pipelineCounts[stage.key] || 0}
                      </div>
                      <p className="text-[10px] text-muted-foreground mt-1 text-center">{stage.label}</p>
                      {idx < PIPELINE_STAGES.length - 1 && (
                        <div className="hidden" />
                      )}
                    </div>
                  ))}
                </div>

                {/* Pipeline arrows */}
                <div className="flex items-center justify-between px-2">
                  {PIPELINE_STAGES.slice(0, -1).map((stage) => (
                    <div key={stage.key} className="flex-1 flex justify-center">
                      <div className="h-0.5 w-8 bg-muted-foreground/20" />
                    </div>
                  ))}
                </div>

                {/* Position list */}
                <ScrollArea className="max-h-[180px]">
                  <div className="space-y-1.5">
                    {positions.slice(0, 10).map((pos) => {
                      const stageMeta = PIPELINE_STAGES.find((s) => s.key === pos.stage)
                      return (
                        <div key={pos.id} className="flex items-center gap-2 p-2 rounded-lg border bg-card">
                          <div className={cn('h-2 w-2 rounded-full shrink-0', stageMeta?.color || 'bg-gray-400')} />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium truncate">{pos.title}</p>
                            <p className="text-[10px] text-muted-foreground">{pos.department}</p>
                          </div>
                          <Badge variant="secondary" className="text-[10px]">
                            {pos.applicantCount} applicants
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
