'use client'

import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  TrendingUp, TrendingDown, Star, Award, AlertTriangle,
  Users, Target, BarChart3, CalendarDays, ArrowUpRight,
  Clock, ThumbsUp, UserX,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
} from 'recharts'

// ── Types ────────────────────────────────────────────────────
interface PerformanceRecord {
  id: string
  employeeId: string
  employeeName: string
  department: string
  avatarUrl?: string
  period: string
  attendanceRate: number
  taskCompletion: number
  guestRating: number
  overallScore: number
}

// Mock data
const mockPerformance: PerformanceRecord[] = [
  { id: '1', employeeId: '1', employeeName: 'Rajesh Sharma', department: 'Front Desk', period: '2026-09', attendanceRate: 98, taskCompletion: 92, guestRating: 4.8, overallScore: 94 },
  { id: '2', employeeId: '2', employeeName: 'Priya Thapa', department: 'Housekeeping', period: '2026-09', attendanceRate: 95, taskCompletion: 88, guestRating: 4.5, overallScore: 89 },
  { id: '3', employeeId: '3', employeeName: 'Anil Karki', department: 'F&B', period: '2026-09', attendanceRate: 82, taskCompletion: 85, guestRating: 4.3, overallScore: 82 },
  { id: '4', employeeId: '7', employeeName: 'Deepa Gurung', department: 'Front Desk', period: '2026-09', attendanceRate: 96, taskCompletion: 90, guestRating: 4.7, overallScore: 92 },
  { id: '5', employeeId: '8', employeeName: 'Krishna Adhikari', department: 'F&B', period: '2026-09', attendanceRate: 100, taskCompletion: 95, guestRating: 4.9, overallScore: 97 },
  { id: '6', employeeId: '6', employeeName: 'Nisha Lama', department: 'Spa', period: '2026-09', attendanceRate: 94, taskCompletion: 91, guestRating: 4.8, overallScore: 93 },
  { id: '7', employeeId: '5', employeeName: 'Bikash Rai', department: 'Maintenance', period: '2026-09', attendanceRate: 75, taskCompletion: 70, guestRating: 3.5, overallScore: 71 },
  { id: '8', employeeId: '4', employeeName: 'Sita Magar', department: 'Security', period: '2026-09', attendanceRate: 88, taskCompletion: 82, guestRating: 4.0, overallScore: 83 },
  { id: '9', employeeId: '10', employeeName: 'Sunil Basnet', department: 'Admin', period: '2026-09', attendanceRate: 97, taskCompletion: 93, guestRating: 4.6, overallScore: 94 },
]

const departments = ['All', 'Front Desk', 'Housekeeping', 'F&B', 'Maintenance', 'Spa', 'Security', 'Admin']

function getScoreColor(score: number): string {
  if (score >= 90) return 'text-emerald-600'
  if (score >= 80) return 'text-sky-600'
  if (score >= 70) return 'text-amber-600'
  return 'text-rose-600'
}

function getScoreBg(score: number): string {
  if (score >= 90) return 'bg-emerald-100 text-emerald-800'
  if (score >= 80) return 'bg-sky-100 text-sky-800'
  if (score >= 70) return 'bg-amber-100 text-amber-800'
  return 'bg-rose-100 text-rose-800'
}

export function StaffPerformanceView() {
  const [deptFilter, setDeptFilter] = useState('All')
  const [periodFilter, setPeriodFilter] = useState('2026-09')

  const filtered = useMemo(() => {
    return mockPerformance.filter((p) =>
      deptFilter === 'All' || p.department === deptFilter
    )
  }, [deptFilter])

  // Top performers
  const topPerformers = useMemo(() => {
    return [...filtered].sort((a, b) => b.overallScore - a.overallScore).slice(0, 5)
  }, [filtered])

  // Performance alerts
  const alerts = useMemo(() => {
    return filtered.filter((p) => p.overallScore < 75 || p.attendanceRate < 80)
  }, [filtered])

  // Department comparison
  const deptComparison = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>()
    filtered.forEach((p) => {
      const d = map.get(p.department) ?? { total: 0, count: 0 }
      d.total += p.overallScore
      d.count += 1
      map.set(p.department, d)
    })
    return Array.from(map.entries()).map(([dept, data]) => ({
      department: dept,
      avgScore: Math.round(data.total / data.count),
    }))
  }, [filtered])

  // Radar chart data for top performer
  const radarData = topPerformers[0] ? [
    { metric: 'Attendance', value: topPerformers[0].attendanceRate },
    { metric: 'Tasks', value: topPerformers[0].taskCompletion },
    { metric: 'Guest Rating', value: topPerformers[0].guestRating * 20 },
    { metric: 'Overall', value: topPerformers[0].overallScore },
  ] : []

  // Summary KPIs
  const avgScore = filtered.length > 0 ? Math.round(filtered.reduce((sum, p) => sum + p.overallScore, 0) / filtered.length) : 0
  const avgAttendance = filtered.length > 0 ? Math.round(filtered.reduce((sum, p) => sum + p.attendanceRate, 0) / filtered.length) : 0
  const highPerformers = filtered.filter((p) => p.overallScore >= 90).length
  const lowPerformers = filtered.filter((p) => p.overallScore < 75).length

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Performance</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track and evaluate staff performance metrics
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={periodFilter} onValueChange={setPeriodFilter}>
            <SelectTrigger className="w-36">
              <CalendarDays className="size-4 mr-2" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2026-09">Sep 2026</SelectItem>
              <SelectItem value="2026-08">Aug 2026</SelectItem>
              <SelectItem value="2026-07">Jul 2026</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <Select value={deptFilter} onValueChange={setDeptFilter}>
          <SelectTrigger className="w-full sm:w-48">
            <SelectValue placeholder="Department" />
          </SelectTrigger>
          <SelectContent>
            {departments.map((d) => (
              <SelectItem key={d} value={d}>{d === 'All' ? 'All Departments' : d}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Avg Performance</p>
            <p className={cn('text-2xl font-bold mt-1', getScoreColor(avgScore))}>{avgScore}</p>
            <div className="flex items-center gap-1 mt-1 text-xs text-emerald-600">
              <TrendingUp className="size-3" /> +3 from last month
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Avg Attendance</p>
            <p className={cn('text-2xl font-bold mt-1', avgAttendance >= 90 ? 'text-emerald-600' : 'text-amber-600')}>{avgAttendance}%</p>
            <Progress value={avgAttendance} className="mt-2 h-1.5" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">High Performers</p>
            <p className="text-2xl font-bold text-emerald-600 mt-1">{highPerformers}</p>
            <p className="text-xs text-muted-foreground mt-1">Score ≥ 90</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Needs Attention</p>
            <p className={cn('text-2xl font-bold mt-1', lowPerformers > 0 ? 'text-rose-600' : 'text-emerald-600')}>{lowPerformers}</p>
            <p className="text-xs text-muted-foreground mt-1">Score &lt; 75</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Performers */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Award className="size-5 text-amber-600" />
              Top Performers This Month
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {topPerformers.map((p, i) => (
                <div key={p.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 transition-colors">
                  <div className={cn(
                    'flex size-8 items-center justify-center rounded-full text-sm font-bold',
                    i === 0 ? 'bg-amber-100 text-amber-800' :
                    i === 1 ? 'bg-slate-200 text-slate-800' :
                    i === 2 ? 'bg-orange-100 text-orange-800' :
                    'bg-muted text-muted-foreground'
                  )}>
                    {i + 1}
                  </div>
                  <Avatar className="size-8">
                    <AvatarImage src={p.avatarUrl} />
                    <AvatarFallback className="text-xs bg-sky-100 text-sky-700">
                      {p.employeeName.split(' ').map((n) => n[0]).join('')}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{p.employeeName}</p>
                    <p className="text-xs text-muted-foreground">{p.department}</p>
                  </div>
                  <div className="text-right">
                    <p className={cn('text-lg font-bold', getScoreColor(p.overallScore))}>{p.overallScore}</p>
                    <div className="flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, si) => (
                        <Star key={si} className={cn('size-3', si < Math.round(p.guestRating) ? 'fill-amber-400 text-amber-400' : 'text-slate-200')} />
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Department Comparison */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <BarChart3 className="size-5 text-sky-600" />
              Department Performance
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={deptComparison} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="department" tick={{ fontSize: 11 }} angle={-25} textAnchor="end" height={60} />
                  <YAxis tick={{ fontSize: 12 }} domain={[0, 100]} />
                  <Tooltip />
                  <Bar dataKey="avgScore" fill="#0ea5e9" radius={[4, 4, 0, 0]} name="Avg Score" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Performance Alerts */}
      {alerts.length > 0 && (
        <Card className="border-amber-200">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-600" />
              Performance Alerts
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {alerts.map((p) => (
                <div key={p.id} className="flex items-center gap-3 p-2 rounded-lg bg-amber-50/50">
                  <AlertTriangle className="size-4 text-amber-600 shrink-0" />
                  <div className="flex-1">
                    <p className="text-sm font-medium">{p.employeeName}</p>
                    <p className="text-xs text-muted-foreground">
                      {p.overallScore < 75 && <span className="text-rose-600">Low score ({p.overallScore})</span>}
                      {p.overallScore < 75 && p.attendanceRate < 80 && <span> · </span>}
                      {p.attendanceRate < 80 && <span className="text-amber-600">Poor attendance ({p.attendanceRate}%)</span>}
                    </p>
                  </div>
                  <Badge className={cn('text-xs', getScoreBg(p.overallScore))}>{p.overallScore}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Full Performance Table */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">All Staff Performance</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="max-h-72">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="hidden sm:table-cell">Department</TableHead>
                  <TableHead>Attendance</TableHead>
                  <TableHead className="hidden md:table-cell">Tasks</TableHead>
                  <TableHead className="hidden md:table-cell">Guest Rating</TableHead>
                  <TableHead>Overall</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.sort((a, b) => b.overallScore - a.overallScore).map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium text-sm">{p.employeeName}</TableCell>
                    <TableCell className="hidden sm:table-cell text-sm">{p.department}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={p.attendanceRate} className="h-1.5 w-16" />
                        <span className="text-xs text-muted-foreground">{p.attendanceRate}%</span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm">{p.taskCompletion}%</TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex items-center gap-1">
                        <Star className="size-3 fill-amber-400 text-amber-400" />
                        <span className="text-sm">{p.guestRating}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge className={cn('text-xs', getScoreBg(p.overallScore))}>{p.overallScore}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
