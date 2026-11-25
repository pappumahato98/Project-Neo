# SPDX-License-Identifier: GPL-3.0-or-later
"""Bikram Sambat (BS) date engine - pure Python, no Frappe dependency.

The BS calendar is data-driven (see ``calendar_data.py``); there is no closed
formula, so conversions are ordinal arithmetic against a verified dataset
covering 1975-2100 BS.

Nepali fiscal years run Shrawan 1 to Ashadh end (e.g. FY 2082/83 =
Shrawan 1, 2082 .. Ashadh 32, 2083). See ``fiscal_year.py``.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Iterator
from zoneinfo import ZoneInfo

from nepal_compliance.utils.calendar_data import (
    BS_MONTHS_ABBR_EN,
    BS_MONTHS_EN,
    BS_MONTHS_NP,
    CALENDAR,
    EPOCH_AD,
    MAX_BS_YEAR,
    MIN_BS_YEAR,
    WEEKDAYS_EN,
    WEEKDAYS_NP,
    days_in_month,
    total_days_in_year,
    validate_bs_date,
)

KATHMANDU_TZ = ZoneInfo("Asia/Kathmandu")  # UTC+05:45

_ISO_LIKE = re.compile(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$")
_COMPACT = re.compile(r"^(\d{4})(\d{2})(\d{2})$")


class NepaliDateError(ValueError):
    """Raised for invalid Bikram Sambat dates or unparseable input."""


# ---------------------------------------------------------------------------
# ordinals: days since 1975-01-01 BS
# ---------------------------------------------------------------------------
_YEAR_START: dict[int, int] = {}


def _build_year_start() -> None:
    od = 0
    for year in range(MIN_BS_YEAR, MAX_BS_YEAR + 1):
        _YEAR_START[year] = od
        od += total_days_in_year(year)


_build_year_start()


def bs_to_ordinal(year: int, month: int, day: int) -> int:
    validate_bs_date(year, month, day)
    return _YEAR_START[year] + sum(CALENDAR[year][: month - 1]) + day - 1


def ordinal_to_bs(ordinal: int) -> tuple[int, int, int]:
    if ordinal < 0 or ordinal > bs_to_ordinal(MAX_BS_YEAR, 12, CALENDAR[MAX_BS_YEAR][11]):
        raise NepaliDateError(f"BS ordinal {ordinal} outside supported range")
    year = MAX_BS_YEAR
    for y in range(MIN_BS_YEAR, MAX_BS_YEAR + 1):
        if _YEAR_START[y] <= ordinal:
            year = y
        else:
            break
    rem = ordinal - _YEAR_START[year]
    month = 1
    while rem >= CALENDAR[year][month - 1]:
        rem -= CALENDAR[year][month - 1]
        month += 1
    return year, month, rem + 1


# ---------------------------------------------------------------------------
# NepaliDate
# ---------------------------------------------------------------------------
class NepaliDate:
    """An immutable Bikram Sambat date. Comparable, hashable, convertible.

    >>> NepaliDate(2082, 4, 1).to_ad()
    datetime.date(2025, 7, 17)
    >>> NepaliDate.from_ad(date(2025, 7, 17))
    NepaliDate(2082, 4, 1)
    """

    __slots__ = ("_year", "_month", "_day")

    def __init__(self, year: int, month: int, day: int) -> None:
        validate_bs_date(year, month, day)
        object.__setattr__(self, "_year", int(year))
        object.__setattr__(self, "_month", int(month))
        object.__setattr__(self, "_day", int(day))

    # -- constructors ------------------------------------------------------
    @classmethod
    def from_ad(cls, d: date) -> "NepaliDate":
        if isinstance(d, datetime):
            d = d.date()
        if not isinstance(d, date):
            raise NepaliDateError(f"expected datetime.date, got {type(d).__name__}")
        return cls.from_ordinal((d - EPOCH_AD).days)

    @classmethod
    def from_datetime(cls, dt: datetime) -> "NepaliDate":
        return cls.from_ad(dt.date())

    @classmethod
    def from_ordinal(cls, ordinal: int) -> "NepaliDate":
        y, m, d = ordinal_to_bs(int(ordinal))
        return cls(y, m, d)

    @classmethod
    def today(cls, tz: ZoneInfo | None = None) -> "NepaliDate":
        return cls.from_ad(datetime.now(tz or KATHMANDU_TZ).date())

    @classmethod
    def parse(cls, value: str) -> "NepaliDate":
        """Parse ``2082-04-15`` (also ``/`` ``.`` separators, or ``20820415``).

        Raises :class:`NepaliDateError` for anything else.
        """
        if isinstance(value, NepaliDate):
            return value
        if not isinstance(value, str):
            raise NepaliDateError(f"cannot parse BS date from {value!r}")
        s = value.strip()
        m = _ISO_LIKE.match(s)
        if not m:
            m = _COMPACT.match(s)
        if m:
            try:
                return cls(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            except ValueError as e:
                # Well-formed string, invalid date (e.g. "2082-13-01"):
                # re-raise under the documented exception type. NepaliDateError
                # subclasses ValueError, so existing handlers keep working.
                raise NepaliDateError(str(e)) from e
        raise NepaliDateError(f"unparseable BS date {value!r} (expected YYYY-MM-DD)")

    # -- properties --------------------------------------------------------
    @property
    def year(self) -> int:
        return self._year

    @property
    def month(self) -> int:
        return self._month

    @property
    def day(self) -> int:
        return self._day

    # -- conversion --------------------------------------------------------
    def to_ad(self) -> date:
        return EPOCH_AD + timedelta(days=self.to_ordinal())

    def to_datetime(self) -> datetime:
        return datetime.combine(self.to_ad(), datetime.min.time())

    def to_ordinal(self) -> int:
        return bs_to_ordinal(self._year, self._month, self._day)

    # -- calendar facts ------------------------------------------------------
    def days_in_month(self) -> int:
        return days_in_month(self._year, self._month)

    def day_of_year(self) -> int:
        return (
            sum(CALENDAR[self._year][: self._month - 1]) + self._day
        )

    def weekday(self) -> int:
        """Monday == 0, matching :meth:`datetime.date.weekday`."""
        return self.to_ad().weekday()

    def isoweekday(self) -> int:
        return self.weekday() + 1

    def is_weekend(self) -> bool:
        """Saturday is the weekly holiday in Nepal."""
        return self.weekday() == 5

    def day_name(self, nepali: bool = False) -> str:
        return (WEEKDAYS_NP if nepali else WEEKDAYS_EN)[self.weekday()]

    def month_name(self, nepali: bool = False) -> str:
        return (BS_MONTHS_NP if nepali else BS_MONTHS_EN)[self._month - 1]

    def month_name_abbr(self) -> str:
        return BS_MONTHS_ABBR_EN[self._month - 1]

    # -- arithmetic ----------------------------------------------------------
    def add_days(self, days: int) -> "NepaliDate":
        return NepaliDate.from_ordinal(self.to_ordinal() + int(days))

    def add_months(self, months: int) -> "NepaliDate":
        total = self._year * 12 + (self._month - 1) + int(months)
        year, month = divmod(total, 12)
        month += 1
        if year not in CALENDAR:
            raise NepaliDateError(f"resulting BS year {year} outside supported range")
        day = min(self._day, days_in_month(year, month))
        return NepaliDate(year, month, day)

    def add_years(self, years: int) -> "NepaliDate":
        year = self._year + int(years)
        if year not in CALENDAR:
            raise NepaliDateError(f"resulting BS year {year} outside supported range")
        day = min(self._day, days_in_month(year, self._month))
        return NepaliDate(year, self._month, day)

    def replace(
        self, year: int | None = None, month: int | None = None, day: int | None = None
    ) -> "NepaliDate":
        return NepaliDate(
            self._year if year is None else year,
            self._month if month is None else month,
            self._day if day is None else day,
        )

    def diff(self, other: "NepaliDate") -> dict[str, int]:
        """Calendar-aware difference ``other - self`` as years/months/days.

        Mirrors the semantics of ``dateutil.relativedelta``.
        """
        if not isinstance(other, NepaliDate):
            raise NepaliDateError("diff expects a NepaliDate")
        sign = 1
        lo, hi = self, other
        if self > other:
            lo, hi = other, self
            sign = -1
        years = hi.year - lo.year
        months = hi.month - lo.month
        days = hi.day - lo.day
        if days < 0:
            months -= 1
            prev_month = hi.add_months(-1)
            days += prev_month.days_in_month()
        if months < 0:
            years -= 1
            months += 12
        return {"years": sign * years, "months": sign * months, "days": sign * days}

    # -- formatting -----------------------------------------------------------
    def strftime(self, fmt: str) -> str:
        """Format with tokens: %Y %y %m %d %B %b %A %a %j %F.

        ``%B``/``%b`` render BS month names; ``%A``/``%a`` weekday names.
        """
        out = fmt
        out = out.replace("%Y", f"{self._year:04d}")
        out = out.replace("%y", f"{self._year % 100:02d}")
        out = out.replace("%m", f"{self._month:02d}")
        out = out.replace("%d", f"{self._day:02d}")
        out = out.replace("%B", self.month_name())
        out = out.replace("%b", self.month_name_abbr())
        out = out.replace("%A", self.day_name())
        out = out.replace("%a", self.day_name()[:3])
        out = out.replace("%j", f"{self.day_of_year():03d}")
        out = out.replace("%F", self.isoformat())
        return out

    def isoformat(self) -> str:
        return f"{self._year:04d}-{self._month:02d}-{self._day:02d}"

    __str__ = isoformat

    # -- comparisons ------------------------------------------------------------
    def __repr__(self) -> str:
        return f"NepaliDate({self._year}, {self._month}, {self._day})"

    def __eq__(self, other: object) -> bool:
        if isinstance(other, NepaliDate):
            return (
                self._year == other._year
                and self._month == other._month
                and self._day == other._day
            )
        return NotImplemented

    def __hash__(self) -> int:
        return hash((self._year, self._month, self._day))

    def __lt__(self, other: "NepaliDate") -> bool:
        return self._cmp(other) < 0

    def __le__(self, other: "NepaliDate") -> bool:
        return self._cmp(other) <= 0

    def __gt__(self, other: "NepaliDate") -> bool:
        return self._cmp(other) > 0

    def __ge__(self, other: "NepaliDate") -> bool:
        return self._cmp(other) >= 0

    def _cmp(self, other: "NepaliDate") -> int:
        if not isinstance(other, NepaliDate):
            return NotImplemented
        a = (self._year, self._month, self._day)
        b = (other._year, other._month, other._day)
        return (a > b) - (a < b)

    # prevent mutation through slots
    def __setattr__(self, name: str, value: object) -> None:
        raise AttributeError("NepaliDate is immutable")


# ---------------------------------------------------------------------------
# module-level helpers
# ---------------------------------------------------------------------------
def ad_to_bs(d: date) -> NepaliDate:
    return NepaliDate.from_ad(d)


def bs_to_ad(nd: NepaliDate) -> date:
    return nd.to_ad()


def format_bs(ad_date: date, fmt: str = "%Y-%m-%d") -> str:
    """Format a Gregorian date as a Bikram Sambat string."""
    return NepaliDate.from_ad(ad_date).strftime(fmt)


def parse_bs_to_ad(value: str) -> date:
    """Parse a BS date string to a Gregorian date."""
    return NepaliDate.parse(value).to_ad()


def month_bounds(year: int, month: int) -> tuple[NepaliDate, NepaliDate]:
    """First and last day of a BS month."""
    first = NepaliDate(year, month, 1)
    return first, NepaliDate(year, month, first.days_in_month())


def year_bounds(year: int) -> tuple[NepaliDate, NepaliDate]:
    return NepaliDate(year, 1, 1), NepaliDate(year, 12, days_in_month(year, 12))


def iter_days(start: NepaliDate, end: NepaliDate) -> Iterator[NepaliDate]:
    """Iterate [start, end] inclusive."""
    cur = start
    while cur <= end:
        yield cur
        cur = cur.add_days(1)


def nepali_period_text(a: NepaliDate, b: NepaliDate) -> str:
    d = a.diff(b)
    return f"{d['years']} years, {d['months']} months, {d['days']} days"


def today_bs(tz: ZoneInfo | None = None) -> NepaliDate:
    return NepaliDate.today(tz)
