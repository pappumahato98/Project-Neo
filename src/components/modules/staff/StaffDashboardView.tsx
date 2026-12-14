'use client'

import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Users, UserCheck, UserX, Clock, AlertTriangle,
  CalendarDays, ArrowRight, Megaphone, RefreshCw,
  TrendingUp, Briefcase, Moon, CalendarClock, BellRing,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'

// ── Types ────────────────────────────────────────────────────
interface DashboardData {
  totalStaff: number
  onDutyToday: number
  onLeave: number
  lateToday: number
  departmentBreakdown: { department: string; count: number }[]
  shiftCoverage: { department: string; assigned: number; required: number; percentage: number }[]
  upcomingShifts: { id: string; name: string; shift: string; time: string; department: string }[]
  alerts: { id: string; type: string; message: string; time: string }[]
}

// ── Mock data (used when API returns empty) ──────────────────
const mockDashboard: DashboardData = {
  totalStaff: 87,
  onDutyToday: 52,
  onLeave: 8,
  lateToday: 3,
  departmentBreakdown: [
    { department: 'Front Desk', count: 18 },
    { department: 'Housekeeping', count: 22 },
    { department: 'F&B', count: 20 },
    { department: 'Maintenance', count: 8 },
    { department: 'Spa', count: 6 },
    { department: 'Security', count: 7 },
    { department: 'Admin', count: 6 },
  ],
  shiftCoverage: [
    { department: 'Front Desk', assigned: 6, required: 6, percentage: 100 },
    { department: 'Housekeeping', assigned: 14, required: 16, percentage: 87 },
    { department: 'F&B', assigned: 10, required: 12, percentage: 83 },
    { department: 'Maintenance', assigned: 3, required: 4, percentage: 75 },
    { department: 'Spa', assigned: 4, required: 4, percentage: 100 },
    { department: 'Security', assigned: 3, required: 4, percentage: 75 },
  ],
  upcomingShifts: [
    { id: '1', name: 'Rajesh Sharma', shift: 'Morning', time: '06:00 - 14:00', department: 'Front Desk' },
    { id: '2', name: 'Priya Thapa', shift: 'Morning', time: '06:00 - 14:00', department: 'Housekeeping' },
    { id: '3', name: 'Anil Karki', shift: 'Afternoon', time: '14:00 - 22:00', department: 'F&B' },
    { id: '4', name: 'Sita Magar', shift: 'Night', time: '22:00 - 06:00', department: 'Security' },
    { id: '5', name: 'Bikash Rai', shift: 'Morning', time: '06:00 - 14:00', department: 'Maintenance' },
    { id: '6', name: 'Nisha Lama', shift: 'Afternoon', time: '14:00 - 22:00', department: 'Spa' },
  ],
  alerts: [
    { id: '1', type: 'late', message: 'Sita Magar - Late arrival (25 min)', time: '08:25 AM' },
    { id: '2', type: 'no_show', message: 'Bikash Rai - No show for Morning shift', time: '07:00 AM' },
    { id: '3', type: 'overtime', message: 'Anil Karki - Overtime warning (2h extra)', time: '11:45 PM' },
    { id: '4', type: 'late', message: 'Deepa Gurung - Late arrival (10 min)', time: '08:10 AM' },
  ],
}

const alertTypeColors: Record<string, string> = {
  late: 'bg-amber-100 text-amber-800 border-amber-200',
  no_show: 'bg-rose-100 text-rose-800 border-rose-200',
  overtime: 'bg-orange-100 text-orange-800 border-orange-200',
}

const alertTypeIcons: Record<string, React.ReactNode> = {
  late: <Clock className="size-4 text-amber-600" />,
  no_show: <UserX className="size-4 text-rose-600" />,
  overtime: <AlertTriangle className="size-4 text-orange-600" />,
}

export function StaffDashboardView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['staff-dashboard', pid],
    queryFn: () => apiFetch<DashboardData>('/api/staff/dashboard'),
    retry: 1,
  })

  const dashboard = data ?? mockDashboard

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

  // ② Loading State — dashboard query in flight (KPI cards + panels)
  if (isLoading) {
    return (
      <div className="p-6">
        <LoadingState variant="cards" count={4} label="Loading staff dashboard…" />
      </div>
    )
  }

  const kpis = [
    { label: 'Total Staff', value: dashboard.totalStaff, icon: Users, color: 'text-sky-600', bg: 'bg-sky-50' },
    { label: 'On Duty Today', value: dashboard.onDutyToday, icon: UserCheck, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    { label: 'On Leave', value: dashboard.onLeave, icon: Briefcase, color: 'text-amber-600', bg: 'bg-amber-50' },
    { label: 'Late Today', value: dashboard.lateToday, icon: Clock, color: 'text-rose-600', bg: 'bg-rose-50' },
  ]

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Dashboard</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Operational overview for today&apos;s staff activities
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            <RefreshCw className="size-4 mr-2" />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label} className="relative overflow-hidden">
            <CardContent className="p-4 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">{kpi.label}</p>
                  <p className="text-3xl font-bold mt-1">{kpi.value}</p>
                </div>
                <div className={cn('flex size-12 items-center justify-center rounded-xl', kpi.bg)}>
                  <kpi.icon className={cn('size-6', kpi.color)} />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Department Breakdown Chart */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <TrendingUp className="size-5 text-sky-600" />
              Staff by Department
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dashboard.departmentBreakdown} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="department" tick={{ fontSize: 11 }} angle={-25} textAnchor="end" height={60} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="var(--info)" radius={[4, 4, 0, 0]} name="Staff" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Today's Shift Coverage */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <CalendarDays className="size-5 text-emerald-600" />
              Today&apos;s Shift Coverage
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ScrollArea className="max-h-64">
              <div className="space-y-4">
                {dashboard.shiftCoverage.map((dept) => (
                  <div key={dept.department} className="space-y-1.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium">{dept.department}</span>
                      <span className="text-muted-foreground">
                        {dept.assigned}/{dept.required} staff
                      </span>
                    </div>
                    <Progress
                      value={dept.percentage}
                      className={cn(
                        'h-2',
                        dept.percentage >= 100 ? '[&>div]:bg-emerald-500' :
                        dept.percentage >= 80 ? '[&>div]:bg-amber-500' :
                        '[&>div]:bg-rose-500'
                      )}
                    />
                    <div className="flex justify-end">
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-xs',
                          dept.percentage >= 100 ? 'border-emerald-300 text-emerald-700' :
                          dept.percentage >= 80 ? 'border-amber-300 text-amber-700' :
                          'border-rose-300 text-rose-700'
                        )}
                      >
                        {dept.percentage}%
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Quick Actions */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button className="w-full justify-start bg-sky-600 hover:bg-sky-700" size="sm">
              <Clock className="size-4 mr-2" />
              Clock In / Out
            </Button>
            <Button variant="outline" className="w-full justify-start" size="sm">
              <RefreshCw className="size-4 mr-2" />
              Request Shift Swap
            </Button>
            <Button variant="outline" className="w-full justify-start" size="sm">
              <Megaphone className="size-4 mr-2" />
              Send Announcement
            </Button>
            <Button variant="outline" className="w-full justify-start" size="sm">
              <Moon className="size-4 mr-2" />
              View Night Shift Report
            </Button>
          </CardContent>
        </Card>

        {/* Upcoming Shifts */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base font-semibold">Upcoming Shifts</CardTitle>
              <Button variant="ghost" size="sm" className="text-xs text-sky-600">
                View All <ArrowRight className="size-3 ml-1" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {dashboard.upcomingShifts.length === 0 ? (
              <EmptyState
                icon={CalendarClock}
                title="No upcoming shifts"
                description="Scheduled shifts for the coming days will appear here."
                size="sm"
              />
            ) : (
            <ScrollArea className="max-h-52">
              <div className="space-y-3">
                {dashboard.upcomingShifts.map((shift) => (
                  <div key={shift.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 transition-colors">
                    <div className={cn(
                      'flex size-8 items-center justify-center rounded-full text-xs font-bold text-white',
                      shift.shift === 'Morning' ? 'bg-amber-500' :
                      shift.shift === 'Afternoon' ? 'bg-sky-500' :
                      'bg-digital-blue-900'
                    )}>
                      {shift.name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{shift.name}</p>
                      <p className="text-xs text-muted-foreground">{shift.department} · {shift.time}</p>
                    </div>
                    <Badge variant="outline" className="text-xs shrink-0">
                      {shift.shift}
                    </Badge>
                  </div>
                ))}
              </div>
            </ScrollArea>
            )}
          </CardContent>
        </Card>

        {/* Staff Alerts */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-600" />
              Staff Alerts
            </CardTitle>
          </CardHeader>
          <CardContent>
            {dashboard.alerts.length === 0 ? (
              <EmptyState
                icon={BellRing}
                title="No staff alerts"
                description="Late arrivals, no-shows and overtime warnings will appear here."
                size="sm"
              />
            ) : (
            <ScrollArea className="max-h-52">
              <div className="space-y-2">
                {dashboard.alerts.map((alert) => (
                  <div key={alert.id} className={cn(
                    'flex items-start gap-3 p-2.5 rounded-lg border',
                    alertTypeColors[alert.type] ?? 'bg-muted/50 border-border'
                  )}>
                    <div className="mt-0.5 shrink-0">
                      {alertTypeIcons[alert.type] ?? <AlertTriangle className="size-4 text-muted-foreground" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium">{alert.message}</p>
                      <p className="text-xs opacity-70">{alert.time}</p>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
