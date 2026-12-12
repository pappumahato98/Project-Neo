'use client'

import { useState, useMemo, useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import {
  CalendarDays, Download, Sun, Moon, Coffee, Clock,
  ChevronLeft, ChevronRight, Save, CircleDot, Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { exportToExcel } from '@/lib/export-excel'
import { toDateOnly, formatDateShort } from '@/lib/format'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, ErrorState, LoadingState, NoResultsState } from '@/components/shared/states'

type ShiftType = 'morning' | 'evening' | 'night' | 'off' | 'leave'

interface ShiftEntry {
  employeeId: string
  name: string
  department: string
  position: string
  shifts: Record<string, ShiftType> // key = YYYY-MM-DD
}

interface SavedAssignment {
  id: string
  employeeId: string
  date: string
  shiftType: ShiftType
  employee: { id: string; firstName: string; lastName: string; department: string; position: string }
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

const SHIFT_CONFIG: Record<ShiftType, { label: string; time: string; color: string; icon: typeof Sun }> = {
  morning: { label: 'Morning', time: '06:00–14:00', color: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800', icon: Sun },
  evening: { label: 'Evening', time: '14:00–22:00', color: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300 border-orange-200 dark:border-orange-800', icon: Coffee },
  night: { label: 'Night', time: '22:00–06:00', color: 'bg-slate-700 text-white dark:bg-slate-600 dark:text-slate-100 border-border', icon: Moon },
  off: { label: 'Off', time: '—', color: 'bg-muted text-muted-foreground border-muted', icon: Clock },
  leave: { label: 'Leave', time: '—', color: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800', icon: Clock },
}

const SHIFT_OPTIONS: ShiftType[] = ['morning', 'evening', 'night', 'off', 'leave']

const DEPARTMENTS = [
  'All Departments',
  'Front Desk',
  'Housekeeping',
  'Food & Beverage',
  'Kitchen',
  'Engineering',
  'Security',
  'Spa & Wellness',
]

// ─── Employee type from API ───────────────────────────────
interface EmployeeRecord {
  id: string
  firstName: string
  lastName: string
  department: string
  position: string
  role: string
  status: string
}

// Deterministic hash from employee id for consistent shift generation (fallback)
function hashShift(seed: string, dayIndex: number): ShiftType {

  const SHIFT_POOL: ShiftType[] = ['morning', 'evening', 'night', 'off']
  let h = 0
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0
  }
  const idx = Math.abs(h + dayIndex * 7) % SHIFT_POOL.length
  return SHIFT_POOL[idx]
}

// Fetch employees
function fetchEmployees(department?: string): Promise<{ employees: EmployeeRecord[]; departmentBreakdown: Record<string, number> }> {
  const params = new URLSearchParams()
  if (department && department !== 'All Departments') params.set('department', department)
  return apiFetch(`/api/employees?${params.toString()}`)
}

// Fetch saved shift assignments
function fetchShiftAssignments(startDate: string, endDate: string, department?: string): Promise<{ assignments: SavedAssignment[] }> {
  const params = new URLSearchParams()
  params.set('startDate', startDate)
  params.set('endDate', endDate)
  if (department && department !== 'All Departments') params.set('department', department)
  return apiFetch(`/api/schedules?${params.toString()}`)
}


function ShiftBadge({ shift, isDirty }: { shift: ShiftType; isDirty?: boolean }) {
  const config = SHIFT_CONFIG[shift]
  const Icon = config.icon
  return (
    <div className={cn('relative flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium leading-none', config.color)}>
      <Icon className="h-3 w-3" />
      <span>{config.time}</span>
      {isDirty && (
        <CircleDot className="h-2.5 w-2.5 text-orange-500 absolute -top-1 -right-1" />
      )}
    </div>
  )
}

function ShiftLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(Object.entries(SHIFT_CONFIG) as [ShiftType, typeof SHIFT_CONFIG.morning][]).map(([key, config]) => (
        <div key={key} className="flex items-center gap-1 text-xs">
          <div className={cn('h-3 w-3 rounded border', config.color)} />
          <span>{config.label} ({config.time})</span>
        </div>
      ))}
    </div>
  )
}

export function SchedulesView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [filterDept, setFilterDept] = useState('All Departments')
  const [weekOffset, setWeekOffset] = useState(0)
  const [dirtyShifts, setDirtyShifts] = useState<Record<string, ShiftType>>({})
  const queryClient = useQueryClient()

  // Compute week boundaries from weekOffset only
  const weekInfo = useMemo(() => {
    const today = new Date()
    const currentDayOfWeek = today.getDay()
    const mondayOff = currentDayOfWeek === 0 ? -6 : 1 - currentDayOfWeek
    const monday = new Date(today)
    monday.setDate(today.getDate() + mondayOff + (weekOffset * 7))
    const sunday = new Date(monday)
    sunday.setDate(monday.getDate() + 6)

    const startStr = toDateOnly(monday)
    const endStr = toDateOnly(sunday)
    const label = `${formatDateShort(monday)} – ${formatDateShort(sunday)}`

    const [y, m, d] = startStr.split('-').map(Number)
    const base = new Date(y, (m || 1) - 1, d || 1)
    const dates = DAY_SHORT.map((_, i) => {
      const dayDate = new Date(base)
      dayDate.setDate(base.getDate() + i)
      return toDateOnly(dayDate)
    })

    return { startStr, endStr, label, dates, monday, sunday }
  }, [weekOffset])

  const weekStartDate = weekInfo.startStr
  const weekEndDate = weekInfo.endStr
  const weekLabel = weekInfo.label
  const weekDates = weekInfo.dates
  const mondayDate = weekInfo.monday

  // Fetch employees from API
  const { data: empData, isLoading: empLoading, isError: empError, error: empQueryError, refetch: refetchEmployees } = useQuery({
    queryKey: ['employees', pid, 'schedules', filterDept],
    queryFn: () => fetchEmployees(filterDept || undefined),
  })

  // Fetch saved shift assignments from API
  const { data: scheduleData, isLoading: scheduleLoading } = useQuery({
    queryKey: ['schedules', pid, weekStartDate, weekEndDate, filterDept],
    queryFn: () => fetchShiftAssignments(weekStartDate, weekEndDate, filterDept === 'All Departments' ? undefined : filterDept),
    enabled: !empLoading,
  })

  const isLoading = empLoading || scheduleLoading

  // Build a map of saved assignments: key = `${employeeId}_${dateStr}` → shiftType
  const savedMap = useMemo(() => {
    const map = new Map<string, ShiftType>()
    if (scheduleData?.assignments) {
      for (const a of scheduleData.assignments) {
        const dateStr = toDateOnly(new Date(a.date))
        map.set(`${a.employeeId}_${dateStr}`, a.shiftType as ShiftType)
      }
    }
    return map
  }, [scheduleData])

  // Build shift entries from employees + saved assignments + dirty overrides
  const allShiftEntries = useMemo(() => {
    if (!empData?.employees) return []

    return empData.employees
      .filter((e) => e.status === 'active')
      .map((e) => {
        const isSecurity = e.department.toLowerCase().includes('security')
        const shifts: Record<string, ShiftType> = {}

        for (let i = 0; i < 7; i++) {
          const dateStr = weekDates[i]
          const dirtyKey = `${e.id}_${dateStr}`
          // Priority: dirty override > saved assignment > deterministic fallback
          if (dirtyShifts[dirtyKey]) {
            shifts[dateStr] = dirtyShifts[dirtyKey]
          } else if (savedMap.has(dirtyKey)) {
            shifts[dateStr] = savedMap.get(dirtyKey)!
          } else {
            const fallback = hashShift(e.id, i)
            shifts[dateStr] = isSecurity && fallback === 'off' ? 'night' : fallback
          }
        }

        return {
          employeeId: e.id,
          name: `${e.firstName} ${e.lastName}`,
          department: e.department,
          position: e.position,
          shifts,
        } as ShiftEntry
      })
  }, [empData, savedMap, dirtyShifts, weekDates])

  // Filter by department (client-side)
  const filteredSchedule = useMemo(() => {
    if (filterDept === 'All Departments') return allShiftEntries
    return allShiftEntries.filter((s) => s.department === filterDept)
  }, [allShiftEntries, filterDept])

  // Build department list from API data, fall back to defaults
  const departments = useMemo(() => {
    if (empData?.departmentBreakdown) {
      return ['All Departments', ...Object.keys(empData.departmentBreakdown).sort()]
    }
    return DEPARTMENTS
  }, [empData])

  // Count shifts for summary
  const shiftCounts = filteredSchedule.reduce((acc, entry) => {
    for (const dateStr of weekDates) {
      const shift = entry.shifts[dateStr]
      if (shift) acc[shift] = (acc[shift] || 0) + 1
    }
    return acc
  }, {} as Record<string, number>)

  // Number of unsaved changes
  const dirtyCount = Object.keys(dirtyShifts).length

  // Handle shift change (local state)
  const handleShiftChange = useCallback((employeeId: string, dateStr: string, newShift: ShiftType) => {
    const key = `${employeeId}_${dateStr}`
    // Check if new value matches the saved/original value → remove from dirty
    const savedValue = savedMap.get(key)
    if (savedValue === newShift) {
      setDirtyShifts((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    } else {
      setDirtyShifts((prev) => ({ ...prev, [key]: newShift }))
    }
  }, [savedMap])

  // Save mutation: POST dirty shifts to API
  const saveMutation = useMutation({
    mutationFn: (assignments: { employeeId: string; date: string; shiftType: string }[]) =>
      apiFetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments }),
      }),
    onSuccess: () => {
      toast.success('Schedule saved successfully')
      setDirtyShifts({})
      queryClient.invalidateQueries({ queryKey: ['schedules', pid] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // Handle save
  function handleSave() {
    if (dirtyCount === 0) {
      toast.info('No changes to save')
      return
    }
    const assignments = Object.entries(dirtyShifts).map(([key, shiftType]) => {
      const [employeeId, date] = key.split('_')
      // Reconstruct full date from the week dates
      const fullDate = weekDates.find((d) => d.startsWith(date)) || date
      return { employeeId, date: fullDate, shiftType }
    })
    saveMutation.mutate(assignments)
  }

  // Handle discard
  function handleDiscard() {
    setDirtyShifts({})
    toast.info('Changes discarded')
  }

  async function handleExport() {
    const headers = ['Employee', 'Department', 'Position', ...DAYS]
    const rows = filteredSchedule.map((entry) => [
      entry.name,
      entry.department,
      entry.position,
      ...weekDates.map((dateStr) => {
        const shift = entry.shifts[dateStr]
        return SHIFT_CONFIG[shift]?.label ?? 'Off'
      }),
    ])
    await exportToExcel(headers, rows, `schedule-${weekLabel.replace(/\s/g, '-')}`)
    toast.success('Schedule exported as Excel')
  }

  // ② Loading State — employees/schedules queries in flight (weekly grid)
  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col p-6">
        <LoadingState variant="table" rows={8} columns={5} label="Loading schedules…" />
      </div>
    )
  }

  if (empError) {
    // ③ Error State — employees query failed (shared component with retry)
    return (
      <div className="flex flex-1 flex-col p-6">
        <ErrorState
          message={(empQueryError as Error)?.message}
          onRetry={() => void refetchEmployees()}
          retryLabel="Reload schedules"
        />
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Staff Schedules</h1>
          <p className="text-xs text-muted-foreground">Weekly shift planning and assignments</p>
        </div>
        <div className="flex items-center gap-2">
          {dirtyCount > 0 && (
            <Badge variant="outline" className="border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-300 text-[10px]">
              {dirtyCount} unsaved change{dirtyCount !== 1 ? 's' : ''}
            </Badge>
          )}
          <Button variant="outline" size="sm" className="gap-2" onClick={handleExport}>
            <Download className="h-4 w-4" />
            Export
          </Button>
          {dirtyCount > 0 && (
            <>
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={handleDiscard}>
                Discard
              </Button>
              <Button
                size="sm"
                className="gap-1.5 bg-green-600 hover:bg-green-700 text-white"
                onClick={handleSave}
                disabled={saveMutation.isPending}
              >
                {saveMutation.isPending ? (
                  <span className="flex items-center gap-1">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    Saving...
                  </span>
                ) : (
                  <>
                    <Save className="h-3.5 w-3.5" />
                    Save Schedule
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Week Navigator */}
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setWeekOffset((w) => w - 1)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-muted-foreground" />
          <span className="font-medium">{weekLabel}</span>
        </div>
        <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setWeekOffset((w) => w + 1)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        {weekOffset !== 0 && (
          <Button variant="ghost" size="sm" onClick={() => setWeekOffset(0)}>Today</Button>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg', SHIFT_CONFIG.morning.color.split(' ')[0])}>
              <Sun className="h-5 w-5 text-amber-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Morning Shifts</p>
              <p className="text-lg font-bold">{shiftCounts['morning'] ?? 0}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-100 dark:bg-orange-950">
              <Coffee className="h-5 w-5 text-orange-600" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Evening Shifts</p>
              <p className="text-lg font-bold">{shiftCounts['evening'] ?? 0}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-200 dark:bg-slate-700">
              <Moon className="h-5 w-5 text-slate-600 dark:text-slate-300" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Night Shifts</p>
              <p className="text-lg font-bold">{shiftCounts['night'] ?? 0}</p>
            </div>
          </div>
        </Card>
        <Card className="p-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
              <Clock className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Days Off / Leave</p>
              <p className="text-lg font-bold">{(shiftCounts['off'] ?? 0) + (shiftCounts['leave'] ?? 0)}</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters + Legend */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <select
          value={filterDept}
          onChange={(e) => setFilterDept(e.target.value)}
          className="h-7 rounded-md border border-input bg-background px-3 text-xs max-w-xs"
        >
          {departments.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <ShiftLegend />
      </div>

      {/* Schedule Grid */}
      <Card className="py-0">
        <CardContent className="p-0">
          <ScrollArea className="max-h-[600px]">
            {/* overflow-x-auto wrapper (codebase wide-grid pattern); the horizontal ScrollBar below is what makes the Radix viewport touch-scrollable */}
            <div className="overflow-x-auto">
            <div className="min-w-[900px]">
              {/* Day Headers */}
              <div className="grid grid-cols-[200px_repeat(7,1fr)] border-b border-border bg-muted/50 sticky top-0 z-10">
                <div className="p-3 text-xs font-medium text-muted-foreground flex items-center">Employee</div>
                {DAY_SHORT.map((day, i) => (
                  <div key={day} className="p-3 text-center">
                    <p className="text-xs font-medium text-muted-foreground">{day}</p>
                    <p className="text-xs text-muted-foreground/70">
                      {formatDateShort(new Date(mondayDate.getTime() + i * 86400000))}
                    </p>
                  </div>
                ))}
              </div>
              {/* Rows */}
              {filteredSchedule.length === 0 ? (
                filterDept !== 'All Departments' ? (
                  // ⑥ No Results — department filter matched nothing
                  <NoResultsState
                    searchLabel="staff"
                    filterNote={`Department: ${filterDept}`}
                    onClear={() => setFilterDept('All Departments')}
                  />
                ) : (
                  // ① Empty — no active staff to schedule
                  <EmptyState
                    icon={Users}
                    title="No active staff to schedule"
                    description="Active employees appear here once added to the directory."
                  />
                )
              ) : (
                filteredSchedule.map((entry) => (
                  <div key={entry.employeeId} className="grid grid-cols-[200px_repeat(7,1fr)] border-b border-border last:border-b-0 hover:bg-muted/30 transition-colors">
                    <div className="p-3 flex flex-col justify-center">
                      <p className="text-sm font-medium truncate">{entry.name}</p>
                      <p className="text-[10px] text-muted-foreground truncate">{entry.position}</p>
                    </div>
                    {weekDates.map((dateStr) => {
                      const currentShift = entry.shifts[dateStr]
                      const dirtyKey = `${entry.employeeId}_${dateStr}`
                      const isDirty = dirtyKey in dirtyShifts
                      return (
                        <div key={dateStr} className="p-2 flex items-center justify-center group relative">
                          <ShiftBadge shift={currentShift} isDirty={isDirty} />
                          <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity z-20 flex items-center justify-center">
                            <Select
                              value={currentShift}
                              onValueChange={(val) => handleShiftChange(entry.employeeId, dateStr, val as ShiftType)}
                            >
                              <SelectTrigger className="h-7 w-[80px] text-[10px] p-0 pl-1 border-dashed border-orange-400 bg-background shadow-sm">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {SHIFT_OPTIONS.map((opt) => (
                                  <SelectItem key={opt} value={opt} className="text-xs">
                                    {SHIFT_CONFIG[opt].label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))
              )}
            </div>
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
