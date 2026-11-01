'use client'

import { useState, useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  CalendarDays, ChevronLeft, ChevronRight, Users, AlertTriangle,
  Sun, Sunset, Moon, GripVertical, Eye, EyeOff, Check, X,
  Clock, RefreshCw, CalendarCheck,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { EmptyState, NoResultsState, SuccessDialog } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────
interface ShiftAssignment {
  id: string
  employeeName: string
  department: string
  shiftType: string
  date: string
  startTime: string
  endTime: string
  status: string
}

const shiftColors: Record<string, { bg: string; text: string; border: string }> = {
  Morning: { bg: 'bg-amber-100', text: 'text-amber-800', border: 'border-amber-300' },
  Afternoon: { bg: 'bg-sky-100', text: 'text-sky-800', border: 'border-sky-300' },
  Night: { bg: 'bg-slate-200', text: 'text-slate-800', border: 'border-slate-400' },
  Split: { bg: 'bg-violet-100', text: 'text-violet-800', border: 'border-violet-300' },
}

const shiftIcons: Record<string, React.ReactNode> = {
  Morning: <Sun className="size-4 text-amber-600" />,
  Afternoon: <Sunset className="size-4 text-sky-600" />,
  Night: <Moon className="size-4 text-slate-600" />,
  Split: <RefreshCw className="size-4 text-violet-600" />,
}

const departments = ['All', 'Front Desk', 'Housekeeping', 'F&B', 'Maintenance', 'Spa', 'Security']

// Generate mock shift data for the current week
function generateMockShifts(): ShiftAssignment[] {
  const employees = [
    { name: 'Rajesh Sharma', dept: 'Front Desk' },
    { name: 'Priya Thapa', dept: 'Housekeeping' },
    { name: 'Anil Karki', dept: 'F&B' },
    { name: 'Deepa Gurung', dept: 'Front Desk' },
    { name: 'Krishna Adhikari', dept: 'F&B' },
    { name: 'Maya Tamang', dept: 'Housekeeping' },
    { name: 'Bikash Rai', dept: 'Maintenance' },
    { name: 'Nisha Lama', dept: 'Spa' },
    { name: 'Sita Magar', dept: 'Security' },
    { name: 'Sunil Basnet', dept: 'Security' },
  ]
  const shifts = ['Morning', 'Afternoon', 'Night']
  const times: Record<string, [string, string]> = {
    Morning: ['06:00', '14:00'],
    Afternoon: ['14:00', '22:00'],
    Night: ['22:00', '06:00'],
  }
  const result: ShiftAssignment[] = []
  const today = new Date()
  const weekStart = new Date(today)
  weekStart.setDate(today.getDate() - today.getDay())

  for (let d = 0; d < 7; d++) {
    const date = new Date(weekStart)
    date.setDate(weekStart.getDate() + d)
    const dateStr = date.toISOString().split('T')[0]
    employees.forEach((emp, i) => {
      const shiftIdx = (i + d) % 3
      const shiftType = shifts[shiftIdx]
      const [start, end] = times[shiftType]
      result.push({
        id: `${dateStr}-${i}`,
        employeeName: emp.name,
        department: emp.dept,
        shiftType,
        date: dateStr,
        startTime: start,
        endTime: end,
        status: d < new Date().getDay() ? 'completed' : 'assigned',
      })
    })
  }
  return result
}

const mockShifts = generateMockShifts()

function getDayName(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('en-US', { weekday: 'short' })
}

function getDayNum(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  return d.getDate().toString()
}

export function StaffSchedulingView() {
  const [deptFilter, setDeptFilter] = useState('All')
  const [viewMode, setViewMode] = useState<'weekly' | 'monthly'>('weekly')
  const [weekOffset, setWeekOffset] = useState(0)
  const [isPublished, setIsPublished] = useState(false)
  const [showAvailability, setShowAvailability] = useState(false)
  // ⑩ end-of-flow success dialog — schedule published & staff notified
  const [publishSuccess, setPublishSuccess] = useState<{ assignments: number; conflicts: number } | null>(null)

  const filtered = useMemo(() => {
    return mockShifts.filter((s) =>
      deptFilter === 'All' || s.department === deptFilter
    )
  }, [deptFilter])

  // Group by date
  const byDate = useMemo(() => {
    const map = new Map<string, ShiftAssignment[]>()
    filtered.forEach((s) => {
      const list = map.get(s.date) ?? []
      list.push(s)
      map.set(s.date, list)
    })
    return map
  }, [filtered])

  const dates = Array.from(byDate.keys()).sort()

  const todayAssignments = useMemo(
    () => filtered.filter((s) => s.date === new Date().toISOString().split('T')[0]),
    [filtered],
  )

  // Conflict detection
  const conflicts = useMemo(() => {
    const issues: string[] = []
    const empShiftMap = new Map<string, ShiftAssignment[]>()
    filtered.forEach((s) => {
      const key = `${s.employeeName}-${s.date}`
      const list = empShiftMap.get(key) ?? []
      list.push(s)
      empShiftMap.set(key, list)
    })
    empShiftMap.forEach((shifts, key) => {
      if (shifts.length > 1) {
        const name = key.split('-')[0]
        issues.push(`${name} has ${shifts.length} shifts on ${shifts[0].date}`)
      }
    })
    return issues
  }, [filtered])

  const shiftTemplates = [
    { name: 'Morning (6-14)', type: 'Morning', time: '06:00 - 14:00' },
    { name: 'Afternoon (14-22)', type: 'Afternoon', time: '14:00 - 22:00' },
    { name: 'Night (22-6)', type: 'Night', time: '22:00 - 06:00' },
    { name: 'Split Shift', type: 'Split', time: '06:00-10:00 & 16:00-20:00' },
  ]

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Scheduling</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Assign and manage staff shifts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAvailability(!showAvailability)}
          >
            {showAvailability ? <EyeOff className="size-4 mr-2" /> : <Eye className="size-4 mr-2" />}
            Availability
          </Button>
          <Button
            size="sm"
            className={isPublished ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-sky-600 hover:bg-sky-700'}
            onClick={() => {
              setIsPublished(!isPublished)
              if (!isPublished) {
                // ⑩ capture a summary for the success dialog
                setPublishSuccess({ assignments: filtered.length, conflicts: conflicts.length })
              }
              toast.success(isPublished ? 'Schedule unpublished' : 'Schedule published — staff notified')
            }}
          >
            {isPublished ? <><Check className="size-4 mr-2" /> Published</> : <><Eye className="size-4 mr-2" /> Publish Schedule</>}
          </Button>
        </div>
      </div>

      {/* Controls */}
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
        <Tabs value={viewMode} onValueChange={(v) => setViewMode(v as 'weekly' | 'monthly')}>
          <TabsList>
            <TabsTrigger value="weekly">Weekly</TabsTrigger>
            <TabsTrigger value="monthly">Monthly</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2 ml-auto">
          <Button variant="outline" size="icon" className="size-8" onClick={() => setWeekOffset(weekOffset - 1)}>
            <ChevronLeft className="size-4" />
          </Button>
          <span className="text-sm font-medium px-2">This Week</span>
          <Button variant="outline" size="icon" className="size-8" onClick={() => setWeekOffset(weekOffset + 1)}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      {/* Conflicts Alert */}
      {conflicts.length > 0 && (
        <Card className="border-rose-200 bg-rose-50">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="size-5 text-rose-600 mt-0.5" />
              <div>
                <p className="font-semibold text-rose-800">Scheduling Conflicts Detected</p>
                <ul className="mt-1 space-y-1">
                  {conflicts.map((c, i) => (
                    <li key={i} className="text-sm text-rose-700">• {c}</li>
                  ))}
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Calendar Grid */}
      <Card>
        <CardContent className="p-4 overflow-x-auto">
          {filtered.length === 0 ? (
            <NoResultsState
              searchLabel="shifts"
              filterNote={`Department: ${deptFilter}`}
              onClear={() => setDeptFilter('All')}
            />
          ) : (
          <div className="min-w-[700px]">
            {/* Day Headers */}
            <div className="grid grid-cols-7 gap-2 mb-3">
              {dates.map((date) => (
                <div key={date} className="text-center">
                  <p className="text-xs text-muted-foreground">{getDayName(date)}</p>
                  <p className="text-lg font-bold">{getDayNum(date)}</p>
                </div>
              ))}
            </div>
            {/* Shift Blocks */}
            <div className="grid grid-cols-7 gap-2">
              {dates.map((date) => {
                const dayShifts = byDate.get(date) ?? []
                const morning = dayShifts.filter((s) => s.shiftType === 'Morning')
                const afternoon = dayShifts.filter((s) => s.shiftType === 'Afternoon')
                const night = dayShifts.filter((s) => s.shiftType === 'Night')
                return (
                  <div key={date} className="space-y-1.5 min-h-[120px]">
                    {morning.length > 0 && (
                      <div className={cn('rounded-md border p-1.5', shiftColors.Morning.bg, shiftColors.Morning.border)}>
                        <div className="flex items-center gap-1 text-xs font-medium text-amber-800">
                          <Sun className="size-3" /> {morning.length}
                        </div>
                        <p className="text-[10px] text-amber-700 mt-0.5">6:00-14:00</p>
                      </div>
                    )}
                    {afternoon.length > 0 && (
                      <div className={cn('rounded-md border p-1.5', shiftColors.Afternoon.bg, shiftColors.Afternoon.border)}>
                        <div className="flex items-center gap-1 text-xs font-medium text-sky-800">
                          <Sunset className="size-3" /> {afternoon.length}
                        </div>
                        <p className="text-[10px] text-sky-700 mt-0.5">14:00-22:00</p>
                      </div>
                    )}
                    {night.length > 0 && (
                      <div className={cn('rounded-md border p-1.5', shiftColors.Night.bg, shiftColors.Night.border)}>
                        <div className="flex items-center gap-1 text-xs font-medium text-slate-800">
                          <Moon className="size-3" /> {night.length}
                        </div>
                        <p className="text-[10px] text-slate-700 mt-0.5">22:00-6:00</p>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
          )}
        </CardContent>
      </Card>

      {/* Shift Templates & Staff List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Shift Templates */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Clock className="size-5 text-sky-600" />
              Shift Templates
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {shiftTemplates.map((t) => {
                const colors = shiftColors[t.type]
                return (
                  <div key={t.name} className={cn(
                    'flex items-center gap-3 p-3 rounded-lg border',
                    colors.bg, colors.border
                  )}>
                    <div className="shrink-0">
                      {shiftIcons[t.type]}
                    </div>
                    <div className="flex-1">
                      <p className={cn('text-sm font-medium', colors.text)}>{t.name}</p>
                      <p className="text-xs opacity-70">{t.time}</p>
                    </div>
                    <Button variant="ghost" size="sm" className="text-xs">Apply</Button>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* Today's Assignments Detail */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Users className="size-5 text-emerald-600" />
              Today&apos;s Assignments
            </CardTitle>
          </CardHeader>
          <CardContent>
            {todayAssignments.length === 0 ? (
              <EmptyState
                icon={CalendarCheck}
                title="No assignments today"
                description="Shifts assigned to today’s date will be listed here."
                size="sm"
              />
            ) : (
            <ScrollArea className="max-h-64">
              <div className="space-y-2">
                {todayAssignments.map((shift) => {
                    const colors = shiftColors[shift.shiftType]
                    return (
                      <div key={shift.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 transition-colors">
                        <GripVertical className="size-4 text-muted-foreground cursor-grab" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{shift.employeeName}</p>
                          <p className="text-xs text-muted-foreground">{shift.department}</p>
                        </div>
                        <Badge className={cn('text-xs', colors.bg, colors.text, colors.border)}>
                          {shift.shiftType}
                        </Badge>
                      </div>
                    )
                  })}
              </div>
            </ScrollArea>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ⑩ Success Dialog — schedule published */}
      <SuccessDialog
        open={!!publishSuccess}
        onOpenChange={(o) => !o && setPublishSuccess(null)}
        title="Schedule published"
        description="Staff have been notified of their assigned shifts."
        details={[
          { label: 'Assignments', value: publishSuccess?.assignments ?? 0 },
          { label: 'Conflicts detected', value: publishSuccess?.conflicts ?? 0 },
        ]}
      />
    </div>
  )
}
