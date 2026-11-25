# SPDX-License-Identifier: GPL-3.0-or-later
"""Nepali fiscal year utilities (Shrawan 1 - Ashadh end).

Fiscal years are labelled ``"2082/83"``. All pure helpers accept/return
:class:`NepaliDate` or :class:`datetime.date`; Frappe-bound helpers lazily
import ``frappe`` so the module stays unit-testable without a site.

Frappe-bound helpers create/lookup ERPNext ``Fiscal Year`` records and keep
the custom BS fields (``custom_bs_start`` etc.) in sync.
"""

from __future__ import annotations

import re
from datetime import date

from nepal_compliance.utils.nepali_date import NepaliDate, days_in_month

FY_START_MONTH = 4  # Shrawan
FY_END_MONTH = 3  # Ashadh

_LABEL_RE = re.compile(r"^(\d{4})\s*[-/]\s*(\d{2}|\d{4})$")

QUARTERS = (
    ("Q1", (4, 5, 6)),   # Shrawan - Ashwin
    ("Q2", (7, 8, 9)),   # Kartik - Poush
    ("Q3", (10, 11, 12)),  # Magh - Chaitra
    ("Q4", (1, 2, 3)),   # Baishakh - Ashadh
)


def normalize_fy_label(label: str) -> str:
    """Normalize ``2082-83`` / ``2082/2083`` / ``2082/83`` to ``"2082/83"``."""
    m = _LABEL_RE.match(str(label).strip())
    if not m:
        raise ValueError(f"invalid fiscal year label {label!r} (expected 2082/83)")
    start = int(m.group(1))
    end = int(m.group(2))
    if end < 100:
        # Two-digit suffix must be the tail of start + 1 ("2082/83"), never a
        # different year ("2082/84") - otherwise the label is silently
        # rewritten to a year the user did not type.
        if end != (start + 1) % 100:
            raise ValueError(f"fiscal year must span exactly one year, got {label!r}")
        end = start + 1
    if end != start + 1:
        raise ValueError(f"fiscal year must span exactly one year, got {label!r}")
    return f"{start}/{end % 100:02d}"


def fy_label_for_bs_date(nd: NepaliDate | tuple[int, int, int]) -> str:
    """Fiscal year label containing the given BS date."""
    if isinstance(nd, tuple):
        nd = NepaliDate(*nd)
    if not isinstance(nd, NepaliDate):
        raise TypeError("expected NepaliDate")
    if nd.month >= FY_START_MONTH:
        start = nd.year
    else:
        start = nd.year - 1
    return f"{start}/{(start + 1) % 100:02d}"


def fy_label_for_ad(ad: date) -> str:
    return fy_label_for_bs_date(NepaliDate.from_ad(ad))


def fy_bounds_bs(label: str) -> tuple[NepaliDate, NepaliDate]:
    """(Shrawan 1 of start year, last day of Ashadh of end year)."""
    label = normalize_fy_label(label)
    start_year = int(label[:4])
    end_year = start_year + 1
    first = NepaliDate(start_year, FY_START_MONTH, 1)
    last = NepaliDate(end_year, FY_END_MONTH, days_in_month(end_year, FY_END_MONTH))
    return first, last


def fy_bounds_ad(label: str) -> tuple[date, date]:
    first, last = fy_bounds_bs(label)
    return first.to_ad(), last.to_ad()


def fy_quarters(label: str) -> list[dict]:
    """Quarters with BS and AD bounds (Nepali quarter convention)."""
    label = normalize_fy_label(label)
    start_year = int(label[:4])
    end_year = start_year + 1
    out = []
    for name, months in QUARTERS:
        year = start_year if months[0] >= FY_START_MONTH else end_year
        q_start = NepaliDate(year, months[0], 1)
        q_end = NepaliDate(year, months[2], days_in_month(year, months[2]))
        out.append(
            {
                "quarter": name,
                "bs_start": q_start.isoformat(),
                "bs_end": q_end.isoformat(),
                "ad_start": q_start.to_ad().isoformat(),
                "ad_end": q_end.to_ad().isoformat(),
            }
        )
    return out


def bs_month_bounds_in_fy(label: str, month: int) -> tuple[NepaliDate, NepaliDate]:
    """Bounds of a BS month as it falls inside the given fiscal year."""
    label = normalize_fy_label(label)
    start_year = int(label[:4])
    end_year = start_year + 1
    year = start_year if month >= FY_START_MONTH else end_year
    return NepaliDate(year, month, 1), NepaliDate(year, month, days_in_month(year, month))


def month_name_to_number(name: str) -> int:
    """Map a BS month name (English or Nepali, full or 3-letter) to 1-12."""
    from nepal_compliance.utils.calendar_data import (
        BS_MONTHS_ABBR_EN,
        BS_MONTHS_EN,
        BS_MONTHS_NP,
    )

    key = str(name).strip().lower()
    for idx, (en, np_, ab) in enumerate(
        zip(BS_MONTHS_EN, BS_MONTHS_NP, BS_MONTHS_ABBR_EN)
    ):
        if key in (en.lower(), np_, ab.lower(), f"{idx + 1:02d}", str(idx + 1)):
            return idx + 1
    raise ValueError(f"unknown BS month name {name!r}")


def current_fy_label(today: NepaliDate | None = None) -> str:
    return fy_label_for_bs_date(today or NepaliDate.today())


def next_fy_label(label: str) -> str:
    label = normalize_fy_label(label)
    start = int(label[:4]) + 1
    return f"{start}/{(start + 1) % 100:02d}"


def previous_fy_label(label: str) -> str:
    label = normalize_fy_label(label)
    start = int(label[:4]) - 1
    return f"{start}/{(start + 1) % 100:02d}"


# ---------------------------------------------------------------------------
# Frappe-bound helpers (lazy imports keep this module unit-testable)
# ---------------------------------------------------------------------------
def ensure_fiscal_years(start_label: str, end_label: str, company: str | None = None) -> list[str]:
    """Create ERPNext Fiscal Year records for the inclusive label range.

    Each fiscal year gets ``custom_is_nepal_fy`` set and BS bounds filled.
    Returns the list of handled labels.
    """
    import frappe

    start_label = normalize_fy_label(start_label)
    end_label = normalize_fy_label(end_label)

    labels: list[str] = []
    cur = start_label
    while True:
        labels.append(cur)
        if cur == end_label:
            break
        cur = next_fy_label(cur)
        if len(labels) > 50:
            raise ValueError("fiscal year range too large (max 50)")

    created: list[str] = []
    for label in labels:
        first, last = fy_bounds_bs(label)
        name = f"{label.replace('/', '-')} (BS)"
        if not frappe.db.exists("Fiscal Year", name):
            fy = frappe.get_doc(
                {
                    "doctype": "Fiscal Year",
                    "year": name,
                    "year_start_date": first.to_ad(),
                    "year_end_date": last.to_ad(),
                    "custom_is_nepal_fy": 1,
                    "custom_bs_start": first.isoformat(),
                    "custom_bs_end": last.isoformat(),
                }
            )
            fy.insert(ignore_permissions=True)
            created.append(label)
        else:
            fy = frappe.get_doc("Fiscal Year", name)
            fy.db_set("custom_is_nepal_fy", 1)
            fy.db_set("custom_bs_start", first.isoformat())
            fy.db_set("custom_bs_end", last.isoformat())
    return created


def get_fiscal_year_for_date(ad_date: date | str, company: str | None = None) -> str | None:
    """Return the ERPNext Fiscal Year name for a Gregorian date."""
    import frappe

    if isinstance(ad_date, str):
        ad_date = date.fromisoformat(ad_date)
    return frappe.db.get_value(
        "Fiscal Year",
        {
            "year_start_date": ("<=", ad_date),
            "year_end_date": (">=", ad_date),
            "disabled": 0,
        },
        "name",
    )


def sync_fiscal_year_bs_fields(doc: "object", method: str | None = None) -> None:
    """doc_events hook: Fiscal Year on_update - fill BS bounds when Nepali."""
    first = NepaliDate.from_ad(doc.year_start_date)
    last = NepaliDate.from_ad(doc.year_end_date)
    expected_first, expected_last = fy_bounds_bs(fy_label_for_bs_date(first))
    if (first, last) == (expected_first, expected_last):
        doc.db_set("custom_is_nepal_fy", 1)
        doc.db_set("custom_bs_start", first.isoformat())
        doc.db_set("custom_bs_end", last.isoformat())
    else:
        doc.db_set("custom_is_nepal_fy", 0)
