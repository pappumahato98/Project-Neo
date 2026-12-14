'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Stethoscope, Home, Baby, User, HeartHandshake, Sparkles, CalendarCheck,
  Check, X, CalendarDays,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────

/** Base leave entitlement shared by all leave types */
interface LeaveAllocationInfo {
  leaveType: string
  annualEntitlement: number
  monthlyAllocation: number
  carryForward: boolean
  maxAccumulation: number // 0 = unlimited
  description: string
}

/** Annual leave with per-employment-type entitlements */
interface AnnualLeaveInfo extends LeaveAllocationInfo {
  byEmploymentType: {
    permanent: number
    contract: number
    temporary: number
    probation: number
  }
  currentEntitlement: number
}

/** Maternity leave with prenatal/postnatal breakdown */
interface MaternityLeaveInfo extends LeaveAllocationInfo {
  breakdown: {
    total: number
    prenatal: number
    postnatal: number
  }
}

/** Leave types granted as a fixed day count (paternity, bereavement) */
interface DaysLeaveInfo extends LeaveAllocationInfo {
  days: number
}

/** A Nepali public holiday */
interface PublicHoliday {
  bsMonth: number
  bsDay: number
  name: string
  nameEn: string
  adDate?: string
}

/** GET /api/nepal-compliance/leave-entitlement response */
interface LeaveEntitlementResponse {
  fiscalYear: string
  employmentType: string
  entitlements: {
    sick: LeaveAllocationInfo
    home: LeaveAllocationInfo
    annual: AnnualLeaveInfo
    maternity: MaternityLeaveInfo
    paternity: DaysLeaveInfo
    bereavement: DaysLeaveInfo
    special_women: LeaveAllocationInfo
    publicHolidays: PublicHoliday[]
  }
}

type EmploymentTypeFilter = 'all' | 'permanent' | 'contract' | 'temporary' | 'probation'

// ── Constants ────────────────────────────────────────────────

/** BS month number → English transliterated month name */
const BS_MONTHS: Record<number, string> = {
  1: 'Baishakh',
  2: 'Jestha',
  3: 'Ashadh',
  4: 'Shrawan',
  5: 'Bhadra',
  6: 'Ashwin',
  7: 'Kartik',
  8: 'Mangsir',
  9: 'Poush',
  10: 'Magh',
  11: 'Falgun',
  12: 'Chaitra',
}

const EMPLOYMENT_TYPE_LABELS: Record<Exclude<EmploymentTypeFilter, 'all'>, string> = {
  permanent: 'Permanent',
  contract: 'Contract',
  temporary: 'Temporary',
  probation: 'Probation',
}

/** Accent colour pair for a leave card icon */
interface Accent {
  bg: string
  text: string
}

const ACCENTS: Record<string, Accent> = {
  teal: { bg: 'bg-teal-100 dark:bg-teal-900/30', text: 'text-teal-600 dark:text-teal-400' },
  emerald: { bg: 'bg-emerald-100 dark:bg-emerald-900/30', text: 'text-emerald-600 dark:text-emerald-400' },
  rose: { bg: 'bg-rose-100 dark:bg-rose-900/30', text: 'text-rose-600 dark:text-rose-400' },
  amber: { bg: 'bg-amber-100 dark:bg-amber-900/30', text: 'text-amber-600 dark:text-amber-400' },
  orange: { bg: 'bg-orange-100 dark:bg-orange-900/30', text: 'text-orange-600 dark:text-orange-400' },
  violet: { bg: 'bg-violet-100 dark:bg-violet-900/30', text: 'text-violet-600 dark:text-violet-400' },
}

// ── Helpers ──────────────────────────────────────────────────

/** Format an AD date string as YYYY/MM/DD without timezone drift */
function formatAdDate(adDate: string | undefined): string {
  if (!adDate) return '—'
  const isoMatch = adDate.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) return `${isoMatch[1]}/${isoMatch[2]}/${isoMatch[3]}`
  const d = new Date(adDate)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Render "Kartik 15" style BS dates */
function formatBsDate(bsMonth: number, bsDay: number): string {
  const month = BS_MONTHS[bsMonth] ?? `Month ${bsMonth}`
  return `${month} ${bsDay}`
}

// ── Leave card ───────────────────────────────────────────────

function LeaveCard({
  icon: Icon,
  title,
  days,
  monthlyAllocation,
  carryForward,
  maxAccumulation,
  description,
  accent,
  note,
  footer,
}: {
  icon: LucideIcon
  title: string
  days: number
  monthlyAllocation: number
  carryForward: boolean
  maxAccumulation: number
  description: string
  accent: Accent
  note?: string
  footer?: React.ReactNode
}) {
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className={cn('rounded-full p-2', accent.bg)}>
          <Icon className={cn('h-4 w-4', accent.text)} aria-hidden="true" />
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold leading-none">{days}</p>
          <p className="text-[11px] text-muted-foreground">days / year</p>
        </div>
      </div>
      <h3 className="mt-3 text-sm font-semibold">{title}</h3>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {monthlyAllocation > 0 && (
          <Badge variant="outline" className="text-[10px]">
            {monthlyAllocation} day{monthlyAllocation === 1 ? '' : 's'} / month
          </Badge>
        )}
        {carryForward ? (
          <Badge variant="outline" className="gap-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
            <Check className="h-2.5 w-2.5" aria-hidden="true" />Carries forward
          </Badge>
        ) : (
          <Badge variant="outline" className="gap-0.5 text-[10px] text-muted-foreground">
            <X className="h-2.5 w-2.5" aria-hidden="true" />No carry-forward
          </Badge>
        )}
        <Badge variant="outline" className="text-[10px]">
          {maxAccumulation === 0 ? 'No cap' : `Caps at ${maxAccumulation} days`}
        </Badge>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{description}</p>
      {footer}
    </Card>
  )
}

// ── Component ────────────────────────────────────────────────

export function LeaveComplianceView() {
  const [employmentType, setEmploymentType] = useState<EmploymentTypeFilter>('all')

  const { data, isLoading, error, refetch, isFetching } = useQuery<LeaveEntitlementResponse>({
    queryKey: ['nepal-compliance', 'leave-entitlement', employmentType],
    queryFn: () => apiFetch(
      employmentType === 'all'
        ? '/api/nepal-compliance/leave-entitlement'
        : `/api/nepal-compliance/leave-entitlement?employmentType=${employmentType}`,
    ),
  })

  const entitlements = data?.entitlements
  const isAllTypes = employmentType === 'all'

  const holidays = [...(entitlements?.publicHolidays ?? [])].sort(
    (a, b) => a.bsMonth - b.bsMonth || a.bsDay - b.bsDay,
  )

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
            Leave &amp; Holidays
          </h1>
          <p className="text-xs text-muted-foreground">
            Labour Act 2074 BS entitlements and public holidays
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={employmentType}
            onValueChange={(v) => setEmploymentType(v as EmploymentTypeFilter)}
          >
            <SelectTrigger className="h-8 w-40 text-xs" aria-label="Employment type filter">
              <SelectValue placeholder="Employment type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              <SelectItem value="permanent">Permanent</SelectItem>
              <SelectItem value="contract">Contract</SelectItem>
              <SelectItem value="temporary">Temporary</SelectItem>
              <SelectItem value="probation">Probation</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <LoadingState variant="cards" count={6} className="grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3" />
      ) : error ? (
        <ErrorState
          message={(error as Error | null)?.message ?? 'Failed to load leave entitlements.'}
          onRetry={() => void refetch()}
          title="Failed to load entitlements"
        />
      ) : !entitlements ? (
        <EmptyState
          icon={CalendarCheck}
          title="No leave entitlements available"
          description="Leave entitlement data for the current fiscal year could not be found."
        />
      ) : (
        <>
          {/* Entitlement cards */}
          <section aria-label="Leave entitlements" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <LeaveCard
              icon={Stethoscope}
              title="Sick Leave"
              days={entitlements.sick.annualEntitlement}
              monthlyAllocation={entitlements.sick.monthlyAllocation}
              carryForward={entitlements.sick.carryForward}
              maxAccumulation={entitlements.sick.maxAccumulation}
              description={entitlements.sick.description}
              accent={ACCENTS.teal}
            />

            <LeaveCard
              icon={Home}
              title="Home / Casual Leave"
              days={entitlements.home.annualEntitlement}
              monthlyAllocation={entitlements.home.monthlyAllocation}
              carryForward={entitlements.home.carryForward}
              maxAccumulation={entitlements.home.maxAccumulation}
              description={entitlements.home.description}
              accent={ACCENTS.emerald}
            />

            <LeaveCard
              icon={CalendarCheck}
              title="Annual Leave"
              days={isAllTypes
                ? entitlements.annual.byEmploymentType.permanent
                : entitlements.annual.currentEntitlement}
              monthlyAllocation={entitlements.annual.monthlyAllocation}
              carryForward={entitlements.annual.carryForward}
              maxAccumulation={entitlements.annual.maxAccumulation}
              description={entitlements.annual.description}
              accent={ACCENTS.violet}
              note={isAllTypes
                ? undefined
                : `${EMPLOYMENT_TYPE_LABELS[employmentType]} employees: ${entitlements.annual.currentEntitlement} days`}
              footer={isAllTypes ? (
                <dl className="mt-3 space-y-1 rounded-md bg-muted/30 p-2 text-xs">
                  {(Object.keys(EMPLOYMENT_TYPE_LABELS) as Array<Exclude<EmploymentTypeFilter, 'all'>>).map((type) => (
                    <div key={type} className="flex items-center justify-between">
                      <dt className="text-muted-foreground">{EMPLOYMENT_TYPE_LABELS[type]}</dt>
                      <dd className="font-semibold">{entitlements.annual.byEmploymentType[type]} days</dd>
                    </div>
                  ))}
                </dl>
              ) : undefined}
            />

            <LeaveCard
              icon={Baby}
              title="Maternity Leave"
              days={entitlements.maternity.annualEntitlement}
              monthlyAllocation={entitlements.maternity.monthlyAllocation}
              carryForward={entitlements.maternity.carryForward}
              maxAccumulation={entitlements.maternity.maxAccumulation}
              description={entitlements.maternity.description}
              accent={ACCENTS.rose}
              note="Female employees only"
              footer={
                <p className="mt-3 rounded-md bg-muted/30 p-2 text-xs text-muted-foreground">
                  {entitlements.maternity.breakdown.prenatal} days prenatal +{' '}
                  {entitlements.maternity.breakdown.postnatal} days postnatal ={' '}
                  <span className="font-semibold text-foreground">
                    {entitlements.maternity.breakdown.total} days
                  </span>
                </p>
              }
            />

            <LeaveCard
              icon={User}
              title="Paternity Leave"
              days={entitlements.paternity.days}
              monthlyAllocation={entitlements.paternity.monthlyAllocation}
              carryForward={entitlements.paternity.carryForward}
              maxAccumulation={entitlements.paternity.maxAccumulation}
              description={entitlements.paternity.description}
              accent={ACCENTS.amber}
              note="Male employees only"
            />

            <LeaveCard
              icon={HeartHandshake}
              title="Bereavement Leave"
              days={entitlements.bereavement.days}
              monthlyAllocation={entitlements.bereavement.monthlyAllocation}
              carryForward={entitlements.bereavement.carryForward}
              maxAccumulation={entitlements.bereavement.maxAccumulation}
              description={entitlements.bereavement.description}
              accent={ACCENTS.orange}
              note="Immediate family bereavement"
            />

            <LeaveCard
              icon={Sparkles}
              title="Special Leave (Women)"
              days={entitlements.special_women.annualEntitlement}
              monthlyAllocation={entitlements.special_women.monthlyAllocation}
              carryForward={entitlements.special_women.carryForward}
              maxAccumulation={entitlements.special_women.maxAccumulation}
              description={entitlements.special_women.description}
              accent={ACCENTS.rose}
              note="Female employees only"
            />
          </section>

          {/* Public holidays */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <CalendarDays className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    Public Holidays (BS 2082)
                  </CardTitle>
                  <CardDescription>
                    Statutory holidays published for the Bikram Sambat year 2082
                  </CardDescription>
                </div>
                <Badge variant="outline" className="shrink-0 text-xs">
                  {holidays.length} holidays
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {isFetching && holidays.length === 0 ? (
                <LoadingState variant="table" rows={8} columns={3} />
              ) : holidays.length === 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  title="No public holidays listed"
                  description="The BS 2082 holiday calendar has not been published yet."
                />
              ) : (
                <div className="rounded-lg overflow-hidden">
                  <Table scrollClassName="max-h-96 overflow-y-auto">
                    <TableHeader>
                      <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                        <TableHead className="text-xs h-8">BS Date</TableHead>
                        <TableHead className="text-xs h-8">Holiday</TableHead>
                        <TableHead className="text-xs h-8 text-right">AD Date</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {holidays.map((h, i) => (
                        <TableRow key={`${h.bsMonth}-${h.bsDay}-${h.nameEn}-${i}`} className="text-xs">
                          <TableCell className="py-1.5 whitespace-nowrap font-medium">
                            {formatBsDate(h.bsMonth, h.bsDay)}
                          </TableCell>
                          <TableCell className="py-1.5">
                            <span className="font-medium">{h.nameEn}</span>
                            <span className="ml-2 text-muted-foreground" lang="ne">{h.name}</span>
                          </TableCell>
                          <TableCell className="py-1.5 text-right text-muted-foreground whitespace-nowrap">
                            {formatAdDate(h.adDate)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
