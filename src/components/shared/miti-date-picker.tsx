'use client'

/*
 * MitiDatePicker — modern, typeable date fields for the whole project.
 *
 *  • AdDateField — a TYPEABLE input (shown as DD-MM-YYYY, e.g.
 *    28-12-2026) that opens a calendar popup the moment the user
 *    CLICKS anywhere on the field box (or the calendar icon). The
 *    popup itself carries a manual typing box, so the user can either
 *    pick a date from the grid (auto) or type it directly (manual) —
 *    both work at the same time while the popup is open.
 *  • BsDateField — same behaviour for the NEPALI STANDARD calendar
 *    (Bikram Sambat): Devanagari day digits, Nepali month names
 *    (बैशाख…चैत्र), आइत–शनि weekday header, Saturday column red,
 *    holiday dots with names, today ring, a working "आज · Today"
 *    button, and the matching AD date in the footer.
 *
 * Manual typing (user request — available in the field box AND inside
 * the popup):
 *   • AD accepts 28-12-2026 / 28/12/2026 / 28.12.2026 / 28 12 2026 /
 *     28122026 / 2026-12-28 (2-digit years get the 20xx century);
 *   • BS accepts 2083-09-13 / 2083/09/13 / 2083.09.13 / 20830913 /
 *     13-09-2083 (whichever token has 4 digits is the year).
 * Enter commits the typed date (and closes the popup); Escape reverts
 * and closes; blur commits when the text parses and reverts when it
 * does not. The calendar grid follows the typed draft live (month +
 * highlighted day). Both write back through the same onChange
 * contract the old inputs used (ISO "YYYY-MM-DD" for AD and BS), so
 * the AD ↔ BS bidirectional sync keeps working.
 */

import * as React from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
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

/** ISO "2026-12-28" → display "28-12-2026" (DD-MM-YYYY). */
function fmtAd(iso: string): string {
  if (!iso) return ''
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`
}

/** "28-12-2026" · "28/12/2026" · "28.12.2026" · "28 12 2026" · "28122026"
 *  · "2026-12-28" · 2-digit years → ISO "2026-12-28", or null. */
function parseAd(text: string): string | null {
  const t = text.trim()
  if (!t) return null
  let toks: string[]
  if (/^\d{8}$/.test(t)) toks = [t.slice(0, 2), t.slice(2, 4), t.slice(4)]
  else toks = t.split(/[-/. ]+/)
  if (toks.length !== 3 || toks.some((x) => !/^\d+$/.test(x))) return null
  let dayT = toks[0], monthT = toks[1], yearT = toks[2]
  if (toks[0].length === 4) { // typed as YYYY-MM-DD → flip
    yearT = toks[0]; monthT = toks[1]; dayT = toks[2]
  }
  const day = Number(dayT)
  const month = Number(monthT)
  const year = yearT.length <= 2 ? 2000 + Number(yearT) : Number(yearT)
  if (!Number.isInteger(year) || year < 1944 || year > 2099) return null
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** BS text — "2083-09-13" (or / . space separators, 8-digit compact
 *  20830913, or reversed 13-09-2083) → BsDate, or null when invalid. */
function parseBsFlexible(text: string): BsDate | null {
  const t = text.trim()
  if (!t) return null
  let toks: string[]
  if (/^\d{8}$/.test(t)) toks = [t.slice(0, 4), t.slice(4, 6), t.slice(6)]
  else toks = t.split(/[-/. ]+/)
  if (toks.length !== 3 || toks.some((x) => !/^\d+$/.test(x))) return null
  let y = '', m = '', d = ''
  if (toks[0].length === 4) { y = toks[0]; m = toks[1]; d = toks[2] }
  else if (toks[2].length === 4) { d = toks[0]; m = toks[1]; y = toks[2] }
  else return null
  return parseMiti(`${Number(y)}-${Number(m)}-${Number(d)}`)
}

/** The typing box shown at the top of every date popup — manual entry
 *  next to the grid pick, with live parse feedback. */
function PopupTypeBox({
  value,
  onChange,
  onCommit,
  onClear,
  onEscape,
  invalid,
  placeholder,
  ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  onClear?: () => void
  onEscape: () => void
  invalid: boolean
  placeholder: string
  ariaLabel: string
}) {
  return (
    <div className="flex items-center gap-1 border-b border-border p-1.5">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); onCommit() }
          else if (e.key === 'Escape') { e.preventDefault(); onEscape() }
        }}
        className={cn(
          'h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-xs text-foreground caret-primary outline-none placeholder:text-muted-foreground',
          invalid ? 'border-red-400 focus-visible:ring-[3px] focus-visible:ring-red-400/50' : 'border-transparent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        )}
      />
      {onClear && (
        <button
          type="button" aria-label="Clear date" title="Clear date"
          onClick={onClear}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-red-500"
        >
          <X className="size-3.5" />
        </button>
      )}
      <button
        type="button" aria-label="Apply typed date" title="Apply (Enter)"
        onClick={onCommit} disabled={invalid}
        className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        <Check className="size-3.5" />
      </button>
    </div>
  )
}

// ── Nepali weekday header (Sunday-first, matches getDay()) ──────────
const BS_WEEKDAYS = ['आइत', 'सोम', 'मंगल', 'बुध', 'बिहि', 'शुक्र', 'शनि']

// ══════════════════════════════════════════════════════════════════
// AD date field — typeable DD-MM-YYYY box + modern calendar popup.
// Clicking ANYWHERE on the field opens the popup (user request); the
// box keeps taking manual typing while the popup is open.
// ══════════════════════════════════════════════════════════════════
export function AdDateField({
  value,
  onChange,
  disabled,
  invalid,
  placeholder = 'DD-MM-YYYY',
  className,
  'aria-label': ariaLabel,
  id,
}: {
  value: string // "yyyy-mm-dd"
  onChange: (iso: string) => void
  disabled?: boolean
  invalid?: boolean
  placeholder?: string
  className?: string
  id?: string
  'aria-label'?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const wrapRef = React.useRef<HTMLDivElement>(null)

  const parsed = value ? new Date(`${value}T00:00:00`) : null
  const hasDate = !!parsed && !Number.isNaN(parsed.getTime())
  // while editing, the box shows the typed draft; otherwise the formatted date
  const display = draft ?? fmtAd(value)
  // the popup typing box shares the same draft (null → mirror the value)
  const popupText = draft ?? fmtAd(value)
  const popupInvalid = popupText.trim() !== '' && !parseAd(popupText)
  // the calendar follows the typed draft live, else the committed value
  const draftIso = draft !== null ? parseAd(draft) : null

  /** Commit the typed text: valid → onChange(ISO) · empty → clear ·
   *  garbage → revert to the last valid value. */
  const commit = () => {
    if (draft === null) return
    const t = draft.trim()
    if (t === '') onChange('')
    else {
      const iso = parseAd(t)
      if (iso) onChange(iso)
    }
    setDraft(null)
  }

  // month the grid should show — synced to the typed draft / value
  const [viewMonth, setViewMonth] = React.useState<Date>(() => (hasDate ? parsed! : new Date()))
  React.useEffect(() => {
    const iso = draft !== null ? parseAd(draft) : value
    if (!iso) return
    const target = new Date(`${iso}T00:00:00`)
    if (Number.isNaN(target.getTime())) return
    setViewMonth((m) => (m.getFullYear() === target.getFullYear() && m.getMonth() === target.getMonth() ? m : target))
  }, [draft, value])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div
        ref={wrapRef}
        className={cn(
          'flex h-8 w-full items-stretch rounded-md border border-input bg-background text-xs text-foreground shadow-xs transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
          invalid && 'border-red-400 focus-within:ring-red-400/50',
          className,
        )}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={display}
          // click on the field box → the calendar pops up immediately
          // (the box itself stays typeable while the popup is open)
          onClick={() => { if (!disabled) setOpen(true) }}
          onFocus={(e) => {
            if (disabled) return
            if (draft === null) {
              setDraft(fmtAd(value))
              // select-all so typing a fresh date replaces instantly
              requestAnimationFrame(() => e.target.select())
            }
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
              setOpen(false)
              inputRef.current?.blur()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setDraft(null)
              setOpen(false)
              inputRef.current?.blur()
            }
          }}
          className="h-full min-w-0 flex-1 rounded-l-md bg-transparent px-2.5 text-xs text-foreground caret-primary outline-none placeholder:text-muted-foreground"
        />
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`${ariaLabel ?? 'Date'} — open calendar`}
            className="flex w-7 shrink-0 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CalendarDays className="size-3.5 opacity-60" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        className="w-auto p-0"
        align="start"
        // keep the caret in the field box / popup typing box — never
        // steal focus to the popup content itself
        onOpenAutoFocus={(e) => e.preventDefault()}
        // clicking back into the field box must NOT close the popup
        onInteractOutside={(e) => {
          if (wrapRef.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        {/* manual typing inside the popup — type directly or pick */}
        <PopupTypeBox
          ariaLabel={`${ariaLabel ?? 'Date'} — type manually`}
          placeholder="Type 28-12-2026…"
          value={popupText}
          invalid={popupInvalid}
          onChange={(v) => setDraft(v)}
          onCommit={() => {
            const iso = parseAd(popupText)
            if (iso) { setDraft(null); onChange(iso) }
            else if (popupText.trim() === '') { setDraft(null); onChange('') }
            else setDraft(fmtAd(value))
            setOpen(false)
          }}
          onEscape={() => { setDraft(null); setOpen(false) }}
          onClear={() => { setDraft(null); onChange(''); setOpen(false) }}
        />
        <Calendar
          mode="single"
          month={viewMonth}
          onMonthChange={setViewMonth}
          selected={draftIso ? new Date(`${draftIso}T00:00:00`) : (hasDate ? parsed! : undefined)}
          defaultMonth={hasDate ? parsed! : new Date()}
          captionLayout="dropdown"
          startMonth={new Date(1944, 0, 1)}
          endMonth={new Date(2042, 11, 31)}
          onSelect={(d) => {
            if (!d) return
            setDraft(null)
            onChange(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`)
            setOpen(false)
          }}
          className="rounded-md border-0"
        />
        <div className="flex justify-center border-t border-border p-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => {
              const now = new Date()
              setDraft(null)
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

  // follow the selection when it changes from outside (compare values
  // so identical months don't trigger extra renders)
  React.useEffect(() => {
    if (selected) {
      setView((v) => (v.year === selected.year && v.month === selected.month ? v : { year: selected.year, month: selected.month }))
    }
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

      {/* footer — working आज / Today button + the equivalent AD date */}
      <div className="mt-1.5 flex items-center justify-between gap-1 border-t border-border pt-1.5">
        <button
          type="button"
          onClick={() => { setView({ year: today.year, month: today.month }); onSelect({ ...today }) }}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/50"
          aria-label="Select today in Bikram Sambat"
          title={`आज · Today — BS ${today.year}-${pad2(today.month)}-${pad2(today.day)}`}
        >
          <span aria-hidden>आज</span> · Today
        </button>
        <p className="truncate text-[10px] leading-relaxed text-muted-foreground">
          {(() => {
            const bs = selectedBs ?? (today.year === view.year && today.month === view.month ? today : null)
            if (!bs) return `Today: ${toNepaliDigits(today.year)} ${getNepaliMonthName(today.month)} ${toNepaliDigits(today.day)}`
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
        </p>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════
// BS (miti) date field — typeable YYYY-MM-DD box + Nepali calendar.
// Clicking ANYWHERE on the field opens the popup; the box keeps
// taking manual typing while the popup is open.
// ══════════════════════════════════════════════════════════════════
export function BsDateField({
  miti,
  onChange,
  disabled,
  invalid,
  placeholder = 'YYYY-MM-DD',
  className,
  'aria-label': ariaLabel,
  id,
}: {
  miti: string // "2082-02-15" (typed manually or set via calendar)
  onChange: (miti: string) => void
  disabled?: boolean
  invalid?: boolean
  placeholder?: string
  className?: string
  id?: string
  'aria-label'?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const wrapRef = React.useRef<HTMLDivElement>(null)
  const parsed = parseMiti(miti)

  // while editing the box shows the typed draft; otherwise the normalized
  // "YYYY-MM-DD" (or the raw invalid text so the user can fix it)
  const normalized = parsed ? `${parsed.year}-${pad2(parsed.month)}-${pad2(parsed.day)}` : miti.trim()
  const display = draft ?? normalized
  const popupText = draft ?? normalized
  const popupInvalid = popupText.trim() !== '' && !parseBsFlexible(popupText)
  // the calendar follows the typed draft live, else the committed miti
  const draftBs = draft !== null ? parseBsFlexible(draft) : null

  /** Commit the typed text: parseable → normalized "YYYY-MM-DD" (both
   *  orientations accepted); unparseable → pass the raw text through so
   *  the form's "Valid BS date" error shows; empty → clear. */
  const commit = () => {
    if (draft === null) return
    const t = draft.trim()
    if (t === '') {
      onChange('')
    } else {
      const bs = parseBsFlexible(t)
      onChange(bs ? `${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}` : t)
    }
    setDraft(null)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div
        ref={wrapRef}
        className={cn(
          'flex h-8 w-full items-stretch rounded-md border border-input bg-background text-xs text-foreground shadow-xs transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
          invalid && 'border-red-400 focus-within:ring-red-400/50',
          className,
        )}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={display}
          title={parsed
            ? `${getNepaliMonthName(parsed.month)} ${toNepaliDigits(parsed.day)}, ${toNepaliDigits(parsed.year)} BS · ${bsToIsoAd(parsed).split('-').reverse().join('-')}`
            : undefined}
          // click on the field box → the Nepali calendar pops up
          // immediately (the box itself stays typeable)
          onClick={() => { if (!disabled) setOpen(true) }}
          onFocus={(e) => {
            if (disabled) return
            if (draft === null) {
              setDraft(normalized)
              requestAnimationFrame(() => e.target.select())
            }
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
              setOpen(false)
              inputRef.current?.blur()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setDraft(null)
              setOpen(false)
              inputRef.current?.blur()
            }
          }}
          className="h-full min-w-0 flex-1 rounded-l-md bg-transparent px-2.5 text-xs text-foreground caret-primary outline-none placeholder:text-muted-foreground"
        />
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`${ariaLabel ?? 'Miti'} — open Nepali calendar`}
            className="flex w-7 shrink-0 items-center justify-center rounded-r-md text-amber-600/80 transition-colors hover:text-amber-600 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CalendarDays className="size-3.5" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        className="w-auto p-1.5"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (wrapRef.current?.contains(e.target as Node)) e.preventDefault()
        }}
      >
        {/* manual typing inside the popup — type directly or pick */}
        <PopupTypeBox
          ariaLabel={`${ariaLabel ?? 'Miti'} — type manually`}
          placeholder="Type 2083-09-13…"
          value={popupText}
          invalid={popupInvalid}
          onChange={(v) => setDraft(v)}
          onCommit={() => {
            const bs = parseBsFlexible(popupText)
            if (bs) { setDraft(null); onChange(`${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}`) }
            else if (popupText.trim() === '') { setDraft(null); onChange('') }
            else setDraft(normalized)
            setOpen(false)
          }}
          onEscape={() => { setDraft(null); setOpen(false) }}
          onClear={() => { setDraft(null); onChange(''); setOpen(false) }}
        />
        <BsCalendar
          selected={draftBs ?? parsed}
          onSelect={(bs) => {
            setDraft(null)
            onChange(`${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}`)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
