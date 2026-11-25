# SPDX-License-Identifier: GPL-3.0-or-later
"""Partial-month payroll proration on the Bikram Sambat calendar.

BS months have 29-32 days (Ashadh frequently 32), so "monthly" salary must be
prorated against the *actual* month length. Two methods are supported:

* ``calendar`` - daily rate = amount / days in the BS month
* ``working``  - daily rate = amount / configured working days in the month
  (weekends + holidays excluded)

Joiners and exiters are handled through ``period_factor`` which returns the
fraction of the BS month covered by an employment interval.
"""

from __future__ import annotations

from datetime import date

from nepal_compliance.utils.nepali_date import NepaliDate, days_in_month, month_bounds

ProrationMethod = str  # "calendar" | "working"


def bs_month_days(year: int, month: int) -> int:
    return days_in_month(year, month)


def working_days_in_month(
    year: int,
    month: int,
    holidays: set[str] | None = None,
    weekend_days: tuple[int, ...] = (5,),
) -> int:
    """Working days in a BS month (Saturday off by default, plus holiday dates
    given as BS ISO strings)."""
    first, last = month_bounds(year, month)
    holidays = holidays or set()
    count = 0
    cur = first
    while cur <= last:
        if cur.weekday() not in weekend_days and cur.isoformat() not in holidays:
            count += 1
        cur = cur.add_days(1)
    return count


def daily_rate(amount: float, days: int, method: ProrationMethod = "calendar") -> float:
    if days <= 0:
        raise ValueError("days must be positive")
    return float(amount) / days


def prorate_component(
    amount: float,
    days_in_period: int,
    worked_days: float,
    method: ProrationMethod = "calendar",
) -> float:
    """Prorate a monthly component by worked days.

    With ``method='calendar'`` the denominator is the BS month length, so a
    full-attendance Ashadh (32 days) still pays the full monthly amount.
    """
    if days_in_period <= 0:
        # Guard here as well: the full-attendance early return below would
        # otherwise bypass daily_rate's validation and pay a full month
        # against a nonsensical zero/negative denominator.
        raise ValueError("days must be positive")
    if worked_days >= days_in_period:
        return round(float(amount), 2)
    rate = daily_rate(amount, days_in_period, method)
    return round(rate * float(worked_days), 2)


def period_factor(
    start: NepaliDate | date | str,
    end: NepaliDate | date | str,
    year: int,
    month: int,
) -> float:
    """Fraction (0..1) of a BS month covered by [start, end] (inclusive).

    Used for mid-month joiners/exiters; days outside the month clamp to the
    month bounds.
    """
    def to_nd(v: NepaliDate | date | str) -> NepaliDate:
        if isinstance(v, NepaliDate):
            return v
        if isinstance(v, date):
            return NepaliDate.from_ad(v)
        if isinstance(v, str):
            try:
                return NepaliDate.parse(v)
            except Exception:
                return NepaliDate.from_ad(date.fromisoformat(v))
        raise TypeError(f"cannot coerce {v!r} to NepaliDate")

    m_first, m_last = month_bounds(year, month)
    s = max(to_nd(start), m_first)
    e = min(to_nd(end), m_last)
    if s > e:
        return 0.0
    covered = e.to_ordinal() - s.to_ordinal() + 1
    return round(covered / m_last.day, 6)


def compute_partial_month(
    components: dict[str, float],
    worked_days: float,
    year: int,
    month: int,
    method: ProrationMethod = "calendar",
) -> dict[str, float]:
    """Prorate every component by the same worked-day ratio."""
    total_days = bs_month_days(year, month)
    return {
        name: prorate_component(amount, total_days, worked_days, method)
        for name, amount in components.items()
    }


def lop_days_to_factor(
    lop_days: float, year: int, month: int, method: ProrationMethod = "calendar"
) -> float:
    """Convert loss-of-pay days to a worked-days figure for proration."""
    total = bs_month_days(year, month)
    return max(0.0, total - float(lop_days))
