'use client'

/*
 * MitiDatePicker — modern date fields for the purchase form.
 *
 *  • AdDateField — an input-look button that opens a MODERN calendar
 *    popover (react-day-picker / shadcn Calendar, dropdown month+year,
 *    Today shortcut). Replaces the old native <input type="date">.
 *  • BsDateField — an input-look button that opens a NEPALI STANDARD
 *    calendar (Bikram Sambat): Devanagari day digits, Nepali month
 *    names (बैशाख…चैत्र), आइत–शनि weekday header, Saturday column red,
 *    holiday dots with names, today ring, and the matching AD date in
 *    the footer.
 *
 * Both open immediately on click and write back through the same
 * onChange contract the old inputs used (ISO for AD, "YYYY-MM-DD" for
 * BS) so the form's AD ↔ BS bidirectional sync keeps working.
 */

import * as React from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Calendar } from '@/components/ui/calendar'
import { cn } from '@/lib/utils'
import {
  BS_YEAR_MAX,
  BS_YEAR_MIN,
  adToBS,
  bsToAD,
  getBsMonthDays,
  getNepaliMonthEnglish,
  getNepaliMonthName,
  getNepaliDayNameShort,
  getNepaliHolidays,
  toNepaliDigits,
} from '@/lib/nepali-calendar'

const pad2 = (v: number) => String(v).padStart(2, '0')

interface BsDate {
  year: number
  month: number // 1–12
  day: number
}

function todayBs(): BsDate {
  const t = adToBS(new Date())
  return { year: t.year, month: t.month, day: t.day }
}

function parseMiti(miti: string): BsDate | null {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(miti.trim())
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < BS_YEAR_MIN || y > BS_YEAR_MAX || mo < 1 || mo > 12) return null
  if (d < 1 || d > getBsMonthDays(y, mo)) return null
  return { year: y, month: mo, day: d }
}

function bsToIsoAd(bs: BsDate): string {
  const ad = bsToAD(bs.year, bs.month, bs.day)
  return `${ad.getFullYear()}-${pad2(ad.getMonth() + 1)}-${pad2(ad.getDate())}`
}

// ── Nepali weekday header (Sunday-first, matches getDay()) ──────────
const BS_WEEKDAYS = ['आइत', 'सोम', 'मंगल', 'बुध', 'बिहि', 'शुक्र', 'शनि']

// ══════════════════════════════════════════════════════════════════
// AD date field — modern calendar popover
// ══════════════════════════════════════════════════════════════════
export function AdDateField({
  value,
  onChange,
  disabled,
  invalid,
  placeholder = 'Pick a date',
  'aria-label': ariaLabel,
  id,
}: {
  value: string // "yyyy-mm-dd"
  onChange: (iso: string) => void
  disabled?: boolean
  invalid?: boolean
  placeholder?: string
  id?: string
  'aria-label'?: string
}) {
  const [open, setOpen] = React.useState(false)
  const parsed = value ? new Date(`${value}T00:00:00`) : null
  const hasDate = !!parsed && !Number.isNaN(parsed.getTime())

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-label={ariaLabel}
          className={cn(
            'flex h-8 w-full items-center justify-between gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs text-foreground shadow-xs transition-colors outline-none hover:bg-background focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
            !hasDate && 'text-muted-foreground',
            invalid && 'border-red-400 focus-visible:ring-red-400/50',
          )}
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {hasDate
              ? parsed!.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
              : placeholder}
          </span>
          <CalendarDays className="size-3.5 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={hasDate ? parsed! : undefined}
          defaultMonth={hasDate ? parsed! : new Date()}
          captionLayout="dropdown"
          startMonth={new Date(1944, 0, 1)}
          endMonth={new Date(2042, 11, 31)}
          onSelect={(d) => {
            if (!d) return
            onChange(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`)
            setOpen(false)
          }}
          className="rounded-md border"
        />
        <div className="flex justify-center border-t border-border p-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => {
              const now = new Date()
              onChange(`${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`)
              setOpen(false)
            }}
          >
            Today
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ══════════════════════════════════════════════════════════════════
// Nepali standard calendar grid (Bikram Sambat)
// ══════════════════════════════════════════════════════════════════
export function BsCalendar({
  selected,
  onSelect,
}: {
  selected: BsDate | null
  onSelect: (bs: BsDate) => void
}) {
  const today = React.useMemo(() => todayBs(), [])
  const [view, setView] = React.useState(() => ({
    year: selected?.year ?? today.year,
    month: selected?.month ?? today.month,
  }))

  // follow the selection when it changes from outside
  React.useEffect(() => {
    if (selected) setView({ year: selected.year, month: selected.month })
  }, [selected])

  const step = (delta: number) => {
    setView((v) => {
      let m = v.month + delta
      let y = v.year
      if (m > 12) { m = 1; y = Math.min(BS_YEAR_MAX, y + 1) }
      if (m < 1) { m = 12; y = Math.max(BS_YEAR_MIN, y - 1) }
      return { year: y, month: m }
    })
  }

  const daysInMonth = getBsMonthDays(view.year, view.month)
  // weekday (0=Sunday) of BS day 1 — derive from the AD equivalent
  const firstWeekday = bsToAD(view.year, view.month, 1).getDay()

  const holidaysThisMonth = React.useMemo(() => {
    const map = new Map<number, { name: string; nameEn: string }>()
    for (const h of getNepaliHolidays(view.year)) {
      if (h.bsMonth === view.month) map.set(h.bsDay, { name: h.name, nameEn: h.nameEn })
    }
    return map
  }, [view])

  const cells: Array<{ day: number; weekday: number } | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1
      return { day, weekday: bsToAD(view.year, view.month, day).getDay() }
    }),
  ]

  const selectedBs = selected && selected.year === view.year && selected.month === view.month ? selected : null

  return (
    <div className="w-[276px] select-none" data-bs-calendar>
      {/* header — month / year dropdowns + prev / next */}
      <div className="mb-1 flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Previous month" onClick={() => step(-1)}>
          <ChevronLeft className="size-4" />
        </Button>
        <Select
          value={String(view.month)}
          onValueChange={(v) => setView((s) => ({ ...s, month: Number(v) }))}
        >
          <SelectTrigger size="sm" className="h-7 flex-1 text-xs" aria-label="Nepali month">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <SelectItem key={m} value={String(m)} className="text-xs">
                {getNepaliMonthName(m)} <span className="text-muted-foreground">· {getNepaliMonthEnglish(m)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={String(view.year)}
          onValueChange={(v) => setView((s) => ({ ...s, year: Number(v) }))}
        >
          <SelectTrigger size="sm" className="h-7 w-[92px] text-xs" aria-label="Bikram Sambat year">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-64">
            {Array.from({ length: BS_YEAR_MAX - BS_YEAR_MIN + 1 }, (_, i) => BS_YEAR_MIN + i)
              .reverse()
              .map((y) => (
                <SelectItem key={y} value={String(y)} className="text-xs">
                  {toNepaliDigits(y)} <span className="text-muted-foreground">({y})</span>
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Next month" onClick={() => step(1)}>
          <ChevronRight className="size-4" />
        </Button>
      </div>

      {/* weekday header — आइत … शनि (Sunday first) */}
      <div className="mb-1 grid grid-cols-7 text-center">
        {BS_WEEKDAYS.map((d, i) => (
          <span
            key={d}
            className={cn('py-1 text-[10px] font-medium', i === 6 ? 'text-red-500' : 'text-muted-foreground')}
          >
            {d}
          </span>
        ))}
      </div>

      {/* day grid */}
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((c, i) => {
          if (!c) return <span key={`blank-${i}`} />
          const isToday = today.year === view.year && today.month === view.month && today.day === c.day
          const isSel = selectedBs?.day === c.day
          const holiday = holidaysThisMonth.get(c.day)
          const isSaturday = c.weekday === 6
          return (
            <button
              key={c.day}
              type="button"
              title={[
                `${getNepaliDayNameShort(bsToAD(view.year, view.month, c.day))}bar`,
                holiday ? holiday.name : '',
              ].filter(Boolean).join(' · ')}
              aria-label={`BS ${view.year}-${pad2(view.month)}-${pad2(c.day)}`}
              aria-pressed={isSel}
              onClick={() => onSelect({ year: view.year, month: view.month, day: c.day })}
              className={cn(
                'relative flex h-9 flex-col items-center justify-center rounded-md text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                isSaturday && !isSel && 'text-red-600 dark:text-red-400',
                !isSaturday && !isSel && 'text-foreground',
                isToday && !isSel && 'bg-accent font-semibold ring-1 ring-border',
                'hover:bg-accent hover:text-accent-foreground',
                isSel && 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground font-semibold',
              )}
            >
              {toNepaliDigits(c.day)}
              {holiday && (
                <span
                  className={cn(
                    'absolute bottom-1 size-1 rounded-full',
                    isSel ? 'bg-primary-foreground/80' : 'bg-orange-500',
                  )}
                />
              )}
            </button>
          )
        })}
      </div>

      {/* footer — equivalent AD date of the selection (or today) */}
      <div className="mt-1.5 border-t border-border pt-1.5 text-center">
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          {(selectedBs ?? (today.year === view.year && today.month === view.month ? today : null)) ? (
            <>
              {(() => {
                const bs = selectedBs ?? today
                const ad = bsToAD(bs.year, bs.month, bs.day)
                return (
                  <>
                    <span className="font-medium text-foreground">
                      {ad.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} (AD)
                    </span>
                    {holidaysThisMonth.get(bs.day) && (
                      <span className="ml-1 text-orange-600 dark:text-orange-400">
                        · {holidaysThisMonth.get(bs.day)!.nameEn}
                      </span>
                    )}
                  </>
                )
              })()}
            </>
          ) : (
            `Today: ${toNepaliDigits(today.year)} ${getNepaliMonthName(today.month)} ${toNepaliDigits(today.day)}`
          )}
        </p>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════
// BS (miti) date field — opens the Nepali standard calendar
// ══════════════════════════════════════════════════════════════════
export function BsDateField({
  miti,
  onChange,
  disabled,
  invalid,
  placeholder = 'Pick a miti (BS)',
  'aria-label': ariaLabel,
  id,
}: {
  miti: string // "2082-02-15" (typed manually or set via calendar)
  onChange: (miti: string) => void
  disabled?: boolean
  invalid?: boolean
  placeholder?: string
  id?: string
  'aria-label'?: string
}) {
  const [open, setOpen] = React.useState(false)
  const parsed = parseMiti(miti)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-label={ariaLabel}
          className={cn(
            'flex h-8 w-full items-center justify-between gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs text-foreground shadow-xs transition-colors outline-none hover:bg-background focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
            !parsed && 'text-muted-foreground',
            invalid && 'border-red-400 focus-visible:ring-red-400/50',
          )}
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {parsed
              ? `${toNepaliDigits(parsed.year)} ${getNepaliMonthName(parsed.month)} ${toNepaliDigits(parsed.day)}`
              : (miti.trim() || placeholder)}
          </span>
          <CalendarDays className="size-3.5 shrink-0 text-amber-600/70" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3" align="start">
        <BsCalendar
          selected={parsed}
          onSelect={(bs) => {
            onChange(`${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}`)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
