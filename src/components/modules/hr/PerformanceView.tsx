'use client'

import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  TrendingUp, UserCheck, Clock, Star, Award, Target,
  BarChart3, Plus, Users, Building2, Eye, CheckCircle,
  Download, Send,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatDateShort } from '@/lib/format'
import { exportToExcel } from '@/lib/export-excel'
import { usePropertyStore } from '@/lib/store'

// ── Types ────────────────────────────────────────────────────
interface Review {
  id: string
  employeeId: string
  employeeName: string
  department: string
  position: string
  reviewPeriod: string
  reviewDate: string
  reviewerName: string
  attendanceScore: number
  taskScore: number
  guestSatScore: number
  punctualityScore: number
  overallScore: number
  strengths: string | null
  improvements: string | null
  goals: string | null
  status: string
  notes?: string | null
}

interface Employee {
  id: string
  firstName: string
  lastName: string
  department: string
  position: string
}

interface PerfStats {
  totalReviews: number
  avgScore: number
  byDepartment: Record<string, { count: number; avgScore: number }>
}

const DEPARTMENTS = ['All Departments', 'Front Desk', 'Housekeeping', 'Food & Beverage', 'Kitchen', 'Engineering', 'Security', 'Spa & Wellness']
const REVIEW_PERIODS = ['All Periods', '2025-Q1', '2025-Q2', '2025-Q3', '2025-Q4', '2025-H1', '2025-H2', '2025']
const SCORE_CATEGORIES = [
  { key: 'attendance', label: 'Attendance' },
  { key: 'tasks', label: 'Task Completion' },
  { key: 'guestSat', label: 'Guest Satisfaction' },
  { key: 'punctuality', label: 'Punctuality' },
]

function getScoreColor(score: number): string {

  if (score >= 90) return 'text-emerald-600 dark:text-emerald-400'
  if (score >= 80) return 'text-teal-600 dark:text-teal-400'
  if (score >= 70) return 'text-amber-600 dark:text-amber-400'
  return 'text-red-600 dark:text-red-400'
}

function getScoreBg(score: number): string {
  if (score >= 90) return 'bg-emerald-500'
  if (score >= 80) return 'bg-teal-500'
  if (score >= 70) return 'bg-amber-500'
  return 'bg-red-500'
}

function StatusBadge({ status }: { status: string }) {
  const variant = status === 'Approved'
    ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
    : status === 'Submitted'
      ? 'bg-amber-100 text-amber-700 border-amber-200'
      : 'bg-slate-100 text-slate-600 border-slate-200'
  return <Badge variant="outline" className={cn('font-medium text-xs', variant)}>{status}</Badge>
}

function PerformanceBar({ label, score }: { label: string; score: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground w-28 truncate text-right">{label}</span>
      <div className="flex-1 h-5 bg-muted rounded-md overflow-hidden">
        <div
          className={cn('h-full rounded-md flex items-center px-2', getScoreBg(score))}
          style={{ width: `${Math.max(score, 5)}%` }}
        >
          <span className="text-[10px] font-medium text-white ml-auto">{score}</span>
        </div>
      </div>
    </div>
  )
}

// ── Main View ────────────────────────────────────────────────
export function PerformanceView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState('reviews')
  const [filterDept, setFilterDept] = useState('All Departments')
  const [reviewPeriod, setReviewPeriod] = useState('All Periods')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [detailReview, setDetailReview] = useState<Review | null>(null)

  // Form state
  const [formEmployeeId, setFormEmployeeId] = useState('')
  const [formPeriod, setFormPeriod] = useState('')
  const [formReviewer, setFormReviewer] = useState('')
  const [formAttendance, setFormAttendance] = useState(0)
  const [formTasks, setFormTasks] = useState(0)
  const [formGuestSat, setFormGuestSat] = useState(0)
  const [formPunctuality, setFormPunctuality] = useState(0)
  const [formStrengths, setFormStrengths] = useState('')
  const [formImprovements, setFormImprovements] = useState('')
  const [formGoals, setFormGoals] = useState('')

  // Fetch performance data
  const { data, isLoading } = useQuery<{ reviews: Review[]; stats: PerfStats }>({
    queryKey: ['performance', pid, filterDept, reviewPeriod],
    queryFn: () =>
      apiFetch(`/api/performance?department=${filterDept === 'All Departments' ? '' : filterDept}&reviewPeriod=${reviewPeriod === 'All Periods' ? '' : reviewPeriod}`),
  })

  // Fetch employees for dialog
  const { data: empData } = useQuery<{ employees: Employee[] }>({
    queryKey: ['employees', pid],
    queryFn: () => apiFetch('/api/employees'),
  })

  const employees = empData?.employees ?? []

  // Create mutation
  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/api/performance', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['performance', pid] })
      toast.success('Performance review created successfully')
      setDialogOpen(false)
      resetForm()
    },
    onError: () => toast.error('Failed to create review'),
  })

  // Approve mutation
  const approveMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/performance', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Approved' }),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['performance', pid] })
      toast.success('Review approved')
    },
    onError: () => toast.error('Failed to approve review'),
  })

  // Submit mutation (Draft → Submitted)
  const submitMutation = useMutation({
    mutationFn: (id: string) => apiFetch('/api/performance', {
      method: 'PATCH',
      body: JSON.stringify({ id, status: 'Submitted' }),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['performance', pid] })
      toast.success('Review submitted for approval')
    },
    onError: () => toast.error('Failed to submit review'),
  })

  const reviews = data?.reviews ?? []
  const stats = data?.stats

  // Ranked reviews
  const rankedReviews = useMemo(() => {
    return [...reviews]
      .filter((r) => r.status === 'Approved')
      .sort((a, b) => b.overallScore - a.overallScore)
  }, [reviews])

  // Review cycles
  const reviewCycles = useMemo(() => {
    const cycles = new Map<string, { period: string; count: number; avgScore: number; totalScore: number; statuses: Record<string, number> }>()
    reviews.forEach((r) => {
      if (!cycles.has(r.reviewPeriod)) {
        cycles.set(r.reviewPeriod, { period: r.reviewPeriod, count: 0, avgScore: 0, totalScore: 0, statuses: {} })
      }
      const cycle = cycles.get(r.reviewPeriod)!
      cycle.count++
      cycle.totalScore += r.overallScore
      cycle.statuses[r.status] = (cycle.statuses[r.status] || 0) + 1
    })
    return Array.from(cycles.values())
      .map((c) => ({ ...c, avgScore: Math.round((c.totalScore / c.count) * 100) / 100 }))
      .sort((a, b) => b.period.localeCompare(a.period))
  }, [reviews])

  // Goals tracking from reviews that have goals
  const goalsTracking = useMemo(() => {
    return reviews
      .filter((r) => r.goals && r.status === 'Approved')
      .map((r) => ({
        id: r.id,
        employeeName: r.employeeName,
        department: r.department,
        period: r.reviewPeriod,
        goals: r.goals!,
        overallScore: r.overallScore,
        improvements: r.improvements,
      }))
      .sort((a, b) => b.overallScore - a.overallScore)
  }, [reviews])

  // Department summary
  const deptSummary = useMemo(() => {
    if (!stats?.byDepartment) return []
    return Object.entries(stats.byDepartment)
      .map(([dept, data]) => ({ department: dept, count: data.count, avgScore: data.avgScore }))
      .sort((a, b) => b.avgScore - a.avgScore)
  }, [stats])

  // Export reviews
  const handleExportReviews = async () => {
    if (reviews.length === 0) { toast.error('No reviews to export'); return }
    const headers = ['Employee', 'Department', 'Period', 'Reviewer', 'Attendance', 'Tasks', 'Guest Sat', 'Punctuality', 'Overall', 'Status']
    const rows = reviews.map((r) => [
      r.employeeName, r.department, r.reviewPeriod, r.reviewerName,
      r.attendanceScore, r.taskScore, r.guestSatScore, r.punctualityScore,
      Math.round(r.overallScore), r.status,
    ])
    await exportToExcel(headers, rows, 'performance-reviews', { title: 'Performance Reviews Report' })
    toast.success('Reviews exported as Excel')
  }

  function resetForm() {
    setFormEmployeeId('')
    setFormPeriod('')
    setFormReviewer('')
    setFormAttendance(0)
    setFormTasks(0)
    setFormGuestSat(0)
    setFormPunctuality(0)
    setFormStrengths('')
    setFormImprovements('')
    setFormGoals('')
  }

  function handleCreate() {
    const emp = employees.find((e) => e.id === formEmployeeId)
    if (!emp || !formPeriod || !formReviewer) {
      toast.error('Please fill in all required fields')
      return
    }
    createMutation.mutate({
      employeeId: emp.id,
      employeeName: `${emp.firstName} ${emp.lastName}`,
      department: emp.department,
      position: emp.position,
      reviewPeriod: formPeriod,
      reviewerName: formReviewer,
      attendanceScore: formAttendance,
      taskScore: formTasks,
      guestSatScore: formGuestSat,
      punctualityScore: formPunctuality,
      strengths: formStrengths || null,
      improvements: formImprovements || null,
      goals: formGoals || null,
      status: 'Draft',
    })
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Performance Reviews</h1>
          <p className="text-xs text-muted-foreground">Track, evaluate, and improve employee performance</p>
        </div>
        <Button size="sm" className="h-7 text-[11px] gap-1" onClick={() => setDialogOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> New Review
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={handleExportReviews} disabled={reviews.length === 0}>
          <Download className="h-3.5 w-3.5" /> Export
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 dark:bg-blue-950"><BarChart3 className="h-4 w-4 text-blue-600" /></div>
            <div><p className="text-[10px] text-muted-foreground">Total Reviews</p><p className="text-lg font-bold">{stats?.totalReviews ?? '—'}</p></div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-100 dark:bg-green-950"><TrendingUp className="h-4 w-4 text-green-600" /></div>
            <div><p className="text-[10px] text-muted-foreground">Avg Score</p><p className={cn('text-lg font-bold', getScoreColor(stats?.avgScore ?? 0))}>{stats?.avgScore ?? '—'}</p></div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950"><Award className="h-4 w-4 text-amber-600" /></div>
            <div><p className="text-[10px] text-muted-foreground">Top Score</p><p className={cn('text-lg font-bold', getScoreColor(rankedReviews[0]?.overallScore ?? 0))}>{rankedReviews[0]?.overallScore ?? '—'}</p></div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950"><Building2 className="h-4 w-4 text-purple-600" /></div>
            <div><p className="text-[10px] text-muted-foreground">Departments</p><p className="text-lg font-bold">{deptSummary.length}</p></div>
          </div>
        </Card>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-7">
          <TabsTrigger value="reviews" className="text-[11px] h-5 px-3">Reviews</TabsTrigger>
          <TabsTrigger value="cycles" className="text-[11px] h-5 px-3">Review Cycles</TabsTrigger>
          <TabsTrigger value="goals" className="text-[11px] h-5 px-3">Goals & Improvements</TabsTrigger>
          <TabsTrigger value="ranking" className="text-[11px] h-5 px-3">Rankings</TabsTrigger>
        </TabsList>

        {/* ── Reviews Tab ──────────────────────────────────── */}
        <TabsContent value="reviews" className="mt-2 space-y-2">
          {/* Filters */}
          <Card className="p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={filterDept} onValueChange={setFilterDept}>
                <SelectTrigger className="w-[150px] h-7 text-[11px]"><SelectValue /></SelectTrigger>
                <SelectContent>{DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={reviewPeriod} onValueChange={setReviewPeriod}>
                <SelectTrigger className="w-[130px] h-7 text-[11px]"><SelectValue /></SelectTrigger>
                <SelectContent>{REVIEW_PERIODS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </Card>

          {/* Department Performance Chart */}
          {deptSummary.length > 0 && (
            <Card className="p-3">
              <p className="text-xs font-medium text-muted-foreground mb-2">Average Score by Department</p>
              <div className="space-y-1.5">
                {deptSummary.map((d) => (
                  <div key={d.department} className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-foreground w-28 truncate text-right">{d.department}</span>
                    <div className="flex-1 h-5 bg-muted rounded-md overflow-hidden">
                      <div className={cn('h-full rounded-md', getScoreBg(d.avgScore))} style={{ width: `${Math.max(d.avgScore, 5)}%` }} />
                    </div>
                    <span className={cn('text-[10px] font-medium w-8 text-right', getScoreColor(d.avgScore))}>{d.avgScore}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Review Table */}
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-sm">Performance Reviews</CardTitle></CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[400px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="hidden md:table-cell">Period</TableHead>
                      <TableHead className="hidden md:table-cell">Reviewer</TableHead>
                      <TableHead className="text-center">Score</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? Array.from({ length: 6 }).map((_, i) => (<TableRow key={i}>{Array.from({ length: 6 }).map((_, j) => (<TableCell key={j}><Skeleton className="h-4 w-[80px]" /></TableCell>))}</TableRow>))
                      : reviews.length === 0 ? (
                        <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground text-xs">No reviews found.</TableCell></TableRow>
                      ) : reviews.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell className="font-medium text-xs">{r.employeeName}</TableCell>
                          <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{r.reviewPeriod}</TableCell>
                          <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{r.reviewerName}</TableCell>
                          <TableCell className="text-center"><span className={cn('text-xs font-bold', getScoreColor(r.overallScore))}>{Math.round(r.overallScore)}</span></TableCell>
                          <TableCell><StatusBadge status={r.status} /></TableCell>
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Button variant="ghost" size="icon" className="size-7 text-blue-600 hover:text-blue-700 hover:bg-blue-50" onClick={() => setDetailReview(r)}>
                                <Eye className="size-3.5" />
                              </Button>
                              {r.status === 'Draft' && (
                                <Button variant="ghost" size="icon" className="size-7 text-amber-600 hover:text-amber-700 hover:bg-amber-50" onClick={() => submitMutation.mutate(r.id)} disabled={submitMutation.isPending} title="Submit for approval">
                                  <Send className="size-3.5" />
                                </Button>
                              )}
                              {(r.status === 'Draft' || r.status === 'Submitted') && (
                                <Button variant="ghost" size="icon" className="size-7 text-green-600 hover:text-green-700 hover:bg-green-50" onClick={() => approveMutation.mutate(r.id)} disabled={approveMutation.isPending} title="Approve review">
                                  <CheckCircle className="size-3.5" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Review Cycles Tab ────────────────────────────── */}
        <TabsContent value="cycles" className="mt-2">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {reviewCycles.length === 0 ? (
              <Card className="col-span-full"><CardContent className="py-8 text-center text-xs text-muted-foreground">No review cycles found.</CardContent></Card>
            ) : reviewCycles.map((cycle) => (
              <Card key={cycle.period} className="flex flex-col">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold">{cycle.period}</CardTitle>
                    <Badge variant="outline" className="text-[10px]">{cycle.count} reviews</Badge>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 flex-1">
                  {/* Average score */}
                  <div className="flex items-center gap-2">
                    <Star className="h-4 w-4 text-amber-500" />
                    <span className="text-xs text-muted-foreground">Average Score</span>
                    <span className={cn('text-sm font-bold ml-auto', getScoreColor(cycle.avgScore))}>{cycle.avgScore}</span>
                  </div>
                  {/* Score bar */}
                  <div className="h-2 w-full rounded-full bg-muted">
                    <div className={cn('h-2 rounded-full', getScoreBg(cycle.avgScore))} style={{ width: `${Math.max(cycle.avgScore, 2)}%` }} />
                  </div>
                  {/* Status breakdown */}
                  <div className="flex items-center gap-2 text-[10px]">
                    {Object.entries(cycle.statuses).map(([status, count]) => (
                      <Badge key={status} variant="outline" className={cn('text-[10px]',
                        status === 'Approved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                        status === 'Submitted' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                        'bg-slate-50 text-slate-600 border-slate-200'
                      )}>{count} {status}</Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* ── Goals & Improvements Tab ──────────────────────── */}
        <TabsContent value="goals" className="mt-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Target className="h-4 w-4 text-purple-500" />
                Goals & Improvement Areas
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[500px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead className="hidden md:table-cell">Period</TableHead>
                      <TableHead className="text-center">Score</TableHead>
                      <TableHead className="hidden lg:table-cell">Goals</TableHead>
                      <TableHead className="hidden lg:table-cell">Improvements</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {goalsTracking.length === 0 ? (
                      <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground text-xs">No goals tracking data.</TableCell></TableRow>
                    ) : goalsTracking.map((g) => (
                      <TableRow key={g.id}>
                        <TableCell className="font-medium text-xs">{g.employeeName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{g.department}</TableCell>
                        <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{g.period}</TableCell>
                        <TableCell className="text-center"><span className={cn('text-xs font-bold', getScoreColor(g.overallScore))}>{Math.round(g.overallScore)}</span></TableCell>
                        <TableCell className="hidden lg:table-cell text-xs text-muted-foreground max-w-[200px] truncate">{g.goals}</TableCell>
                        <TableCell className="hidden lg:table-cell text-xs text-muted-foreground max-w-[200px] truncate">{g.improvements || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Rankings Tab ─────────────────────────────────── */}
        <TabsContent value="ranking" className="mt-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Award className="h-4 w-4 text-amber-500" />
                Performance Rankings (Approved Reviews)
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="max-h-[500px]">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                    <TableRow>
                      <TableHead className="text-center">Rank</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead className="hidden md:table-cell">Period</TableHead>
                      <TableHead className="text-center">Overall</TableHead>
                      <TableHead className="hidden lg:table-cell text-center">Attendance</TableHead>
                      <TableHead className="hidden lg:table-cell text-center">Tasks</TableHead>
                      <TableHead className="hidden lg:table-cell text-center">Guest Sat</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rankedReviews.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="h-24 text-center text-muted-foreground text-xs">No approved reviews to rank.</TableCell></TableRow>
                    ) : rankedReviews.map((r, idx) => (
                      <TableRow key={r.id}>
                        <TableCell className="text-center">
                          {idx === 0 ? <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-200 text-[10px]">🥇</Badge>
                            : idx === 1 ? <Badge className="bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border-slate-300 text-[10px]">🥈</Badge>
                            : idx === 2 ? <Badge className="bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300 border-orange-200 text-[10px]">🥉</Badge>
                            : <span className="text-xs text-muted-foreground">#{idx + 1}</span>}
                        </TableCell>
                        <TableCell className="font-medium text-xs">{r.employeeName}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{r.department}</TableCell>
                        <TableCell className="hidden md:table-cell text-xs text-muted-foreground">{r.reviewPeriod}</TableCell>
                        <TableCell className="text-center"><span className={cn('text-xs font-bold', getScoreColor(r.overallScore))}>{Math.round(r.overallScore)}</span></TableCell>
                        <TableCell className="hidden lg:table-cell text-center text-xs">{r.attendanceScore}</TableCell>
                        <TableCell className="hidden lg:table-cell text-center text-xs">{r.taskScore}</TableCell>
                        <TableCell className="hidden lg:table-cell text-center text-xs">{r.guestSatScore}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Review Detail Dialog ────────────────────────────── */}
      <Dialog open={!!detailReview} onOpenChange={(open) => { if (!open) setDetailReview(null) }}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">Performance Review Details</DialogTitle>
            <DialogDescription>{detailReview?.employeeName} — {detailReview?.reviewPeriod}</DialogDescription>
          </DialogHeader>
          {detailReview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-[10px] text-muted-foreground">Employee</p><p className="text-xs font-medium">{detailReview.employeeName}</p></div>
                <div><p className="text-[10px] text-muted-foreground">Department</p><p className="text-xs font-medium">{detailReview.department}</p></div>
                <div><p className="text-[10px] text-muted-foreground">Reviewer</p><p className="text-xs font-medium">{detailReview.reviewerName}</p></div>
                <div><p className="text-[10px] text-muted-foreground">Status</p><StatusBadge status={detailReview.status} /></div>
              </div>
              <Separator />
              {/* Score bars */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Scores</p>
                <PerformanceBar label="Attendance" score={detailReview.attendanceScore} />
                <PerformanceBar label="Task Completion" score={detailReview.taskScore} />
                <PerformanceBar label="Guest Satisfaction" score={detailReview.guestSatScore} />
                <PerformanceBar label="Punctuality" score={detailReview.punctualityScore} />
                <div className="flex items-center gap-2 mt-2 pt-2 border-t">
                  <span className="text-xs font-semibold w-28 text-right">Overall</span>
                  <div className="flex-1 h-6 bg-muted rounded-md overflow-hidden">
                    <div className={cn('h-full rounded-md flex items-center px-2', getScoreBg(detailReview.overallScore))} style={{ width: `${Math.max(detailReview.overallScore, 5)}%` }}>
                      <span className="text-xs font-bold text-white ml-auto">{Math.round(detailReview.overallScore)}</span>
                    </div>
                  </div>
                </div>
              </div>
              {(detailReview.strengths || detailReview.improvements || detailReview.goals) && (
                <>
                  <Separator />
                  <div className="space-y-3">
                    {detailReview.strengths && <div><p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Strengths</p><p className="text-xs">{detailReview.strengths}</p></div>}
                    {detailReview.improvements && <div><p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Areas for Improvement</p><p className="text-xs">{detailReview.improvements}</p></div>}
                    {detailReview.goals && <div><p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Goals</p><p className="text-xs">{detailReview.goals}</p></div>}
                  </div>
                </>
              )}
              {/* Action buttons in detail */}
              <Separator />
              <div className="flex items-center gap-2">
                {detailReview.status === 'Draft' && (
                  <Button size="sm" className="h-7 text-[11px] gap-1" onClick={() => { submitMutation.mutate(detailReview.id); setDetailReview(null) }} disabled={submitMutation.isPending}>
                    <Send className="h-3.5 w-3.5" /> Submit for Approval
                  </Button>
                )}
                {(detailReview.status === 'Draft' || detailReview.status === 'Submitted') && (
                  <Button size="sm" className="h-7 text-[11px] gap-1 bg-green-600 hover:bg-green-700" onClick={() => { approveMutation.mutate(detailReview.id); setDetailReview(null) }} disabled={approveMutation.isPending}>
                    <CheckCircle className="h-3.5 w-3.5" /> Approve
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Create Review Dialog ────────────────────────────── */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) { setDialogOpen(false); resetForm() } }}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">New Performance Review</DialogTitle>
            <DialogDescription>Fill in scores (0–100) for each category</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Employee *</Label>
                <Select value={formEmployeeId} onValueChange={(v) => setFormEmployeeId(v)}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select employee" /></SelectTrigger>
                  <SelectContent>
                    {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.firstName} {e.lastName}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Review Period *</Label>
                <Select value={formPeriod} onValueChange={setFormPeriod}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select period" /></SelectTrigger>
                  <SelectContent>
                    {REVIEW_PERIODS.filter((p) => p !== 'All Periods').map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Reviewer Name *</Label>
              <Input value={formReviewer} onChange={(e) => setFormReviewer(e.target.value)} className="h-8 text-xs" placeholder="e.g. John Smith" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              {SCORE_CATEGORIES.map((cat) => (
                <div key={cat.key} className="space-y-1.5">
                  <Label className="text-xs">{cat.label} (0–100)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={
                      cat.key === 'attendance' ? formAttendance :
                      cat.key === 'tasks' ? formTasks :
                      cat.key === 'guestSat' ? formGuestSat :
                      formPunctuality
                    }
                    onChange={(e) => {
                      const val = Math.min(100, Math.max(0, Number(e.target.value) || 0))
                      if (cat.key === 'attendance') setFormAttendance(val)
                      else if (cat.key === 'tasks') setFormTasks(val)
                      else if (cat.key === 'guestSat') setFormGuestSat(val)
                      else setFormPunctuality(val)
                    }}
                    className="h-8 text-xs"
                  />
                </div>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Strengths</Label>
              <Textarea value={formStrengths} onChange={(e) => setFormStrengths(e.target.value)} className="text-xs min-h-[50px]" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Areas for Improvement</Label>
              <Textarea value={formImprovements} onChange={(e) => setFormImprovements(e.target.value)} className="text-xs min-h-[50px]" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Goals</Label>
              <Textarea value={formGoals} onChange={(e) => setFormGoals(e.target.value)} className="text-xs min-h-[50px]" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => { setDialogOpen(false); resetForm() }}>Cancel</Button>
            <Button size="sm" className="h-7 text-xs" onClick={handleCreate} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create Review'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
