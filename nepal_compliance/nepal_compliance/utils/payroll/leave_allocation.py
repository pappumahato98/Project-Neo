# SPDX-License-Identifier: GPL-3.0-or-later
"""Working-day based leave allocation (Labour Act 2074).

Instead of a fixed annual quota, sick and home leaves accrue per days
actually worked, e.g.:

* Home Leave: 1 day per 20 worked days (approximately 18 days a year)
* Sick Leave: 1 day per 30 worked days (approximately 12 days a year)

Rules are configured on Nepal Compliance Settings (child table *Nepal Leave
Rule*). A scheduler job runs on the 1st of every BS month and adds the prior
month's accrual to each employee's Leave Allocation via a Leave Ledger Entry.

Pure helpers are unit-testable without Frappe; the orchestrators lazily
import frappe.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from nepal_compliance.utils.nepali_date import NepaliDate

RoundMethod = Literal["none", "nearest", "up", "down"]


@dataclass(frozen=True)
class LeaveRule:
    leave_type: str
    days_per: float = 1.0
    per_working_days: int = 20
    round_method: RoundMethod = "none"
    max_annual: float | None = None
    min_service_days: int = 0


def round_entitlement(days: float, method: RoundMethod = "none") -> float:
    """Round an accrual - Nepali practice is usually to the nearest half day."""
    if method == "none":
        return round(float(days), 2)
    if method == "up":
        import math

        return float(math.ceil(round(float(days), 6) * 2) / 2)
    if method == "down":
        import math

        return float(math.floor(round(float(days), 6) * 2) / 2)
    # nearest half day
    import math

    return float(math.floor(float(days) * 2 + 0.5) / 2)


def monthly_entitlement(worked_days: int | float, rule: LeaveRule) -> float:
    """Accrual for a number of worked days, respecting the annual cap."""
    if rule.per_working_days <= 0:
        raise ValueError("per_working_days must be positive")
    if rule.min_service_days and worked_days < rule.min_service_days:
        return 0.0
    raw = float(worked_days) * float(rule.days_per) / float(rule.per_working_days)
    if rule.max_annual is not None:
        raw = min(raw, float(rule.max_annual))
    return round_entitlement(raw, rule.round_method)


def entitlement_for_period(
    worked_days: int | float, rule: LeaveRule, months_elapsed: int = 12
) -> float:
    """Prorate the annual cap across elapsed months and apply it."""
    if rule.max_annual is not None and months_elapsed > 0:
        capped_rule = LeaveRule(
            leave_type=rule.leave_type,
            days_per=rule.days_per,
            per_working_days=rule.per_working_days,
            round_method=rule.round_method,
            max_annual=round(float(rule.max_annual) * months_elapsed / 12.0, 2),
            min_service_days=rule.min_service_days,
        )
        return monthly_entitlement(worked_days, capped_rule)
    return monthly_entitlement(worked_days, rule)


def rule_from_doc(doc: "object") -> LeaveRule:
    """Build a LeaveRule from a Nepal Leave Rule child row."""
    return LeaveRule(
        leave_type=doc.leave_type,
        days_per=float(doc.days_per or 1.0),
        per_working_days=int(doc.per_working_days or 20),
        round_method=(doc.round_method or "none"),
        max_annual=float(doc.max_annual) if doc.max_annual else None,
        min_service_days=int(doc.min_service_days or 0),
    )


# ---------------------------------------------------------------------------
# Frappe-bound orchestrators
# ---------------------------------------------------------------------------
def worked_days_from_attendance(
    employee: str, start: NepaliDate | str, end: NepaliDate | str
) -> int:
    """Count Present + Work From Home days (half days count 0.5) in a BS window."""
    import frappe

    s = start.to_ad().isoformat() if isinstance(start, NepaliDate) else str(start)
    e = end.to_ad().isoformat() if isinstance(end, NepaliDate) else str(end)
    rows = frappe.db.get_all(
        "Attendance",
        filters={
            "employee": employee,
            "attendance_date": ("between", [s, e]),
            "docstatus": 1,
            "status": ("in", ["Present", "Work From Home", "Half Day"]),
        },
        pluck="status",
    )
    return int(sum(0.5 if r == "Half Day" else 1.0 for r in rows))


def run_monthly_allocation(dry_run: bool = False) -> list[dict]:
    """Allocate leave for the previous BS month for every eligible employee.

    Returns a summary list (also used by the dry-run preview button).
    """
    import frappe

    from nepal_compliance.setup.install import get_settings

    settings = get_settings()
    if not settings.auto_leave_allocation or not settings.leave_rules:
        return []

    today = NepaliDate.today()
    prev_month = today.add_months(-1)
    from nepal_compliance.utils.nepali_date import month_bounds

    first, last = month_bounds(prev_month.year, prev_month.month)

    results: list[dict] = []
    employees = frappe.get_all(
        "Employee", filters={"status": "Active"}, pluck="name"
    )
    for rule_row in settings.leave_rules:
        rule = rule_from_doc(rule_row)
        for employee in employees:
            worked = worked_days_from_attendance(employee, first, last)
            if worked <= 0:
                continue
            entitlement = monthly_entitlement(worked, rule)
            if entitlement <= 0:
                continue
            if not dry_run:
                _upsert_leave_allocation(employee, rule, entitlement, worked, first, last)
            results.append(
                {
                    "employee": employee,
                    "leave_type": rule.leave_type,
                    "worked_days": worked,
                    "period": f"{first.isoformat()}..{last.isoformat()}",
                    "allocated": entitlement,
                }
            )
    return results


def _dim(year: int, month: int) -> int:
    from nepal_compliance.utils.nepali_date import days_in_month

    return days_in_month(year, month)


def _upsert_leave_allocation(
    employee: str,
    rule: LeaveRule,
    entitlement: float,
    worked_days: int,
    first: NepaliDate,
    last: NepaliDate,
) -> None:
    import frappe

    existing = frappe.db.exists(
        "Leave Allocation",
        {
            "employee": employee,
            "leave_type": rule.leave_type,
            "from_date": first.to_ad(),
            "to_date": last.to_ad(),
            "docstatus": 1,
        },
    )
    if existing:
        return
    doc = frappe.get_doc(
        {
            "doctype": "Leave Allocation",
            "employee": employee,
            "leave_type": rule.leave_type,
            "from_date": first.to_ad(),
            "to_date": last.to_ad(),
            "new_leaves_allocated": entitlement,
            "custom_generated_from_working_days": 1,
            "custom_working_days_basis": worked_days,
        }
    )
    doc.insert(ignore_permissions=True)
    doc.submit()


def run_monthly_if_new_bs_month() -> None:
    """Scheduler entry: run only on the 1st day of a BS month."""
    if NepaliDate.today().day == 1:
        run_monthly_allocation()


def validate_allocation(doc: "object", method: str | None = None) -> None:
    """doc_events hook: block manual edits to auto-generated allocations."""
    import frappe

    if doc.has_value("custom_generated_from_working_days") and doc.get(
        "custom_generated_from_working_days"
    ):
        if doc.flags.in_cancel:
            return
        if not doc.flags.nepal_compliance_batch:
            frappe.throw(
                "This allocation was generated from working days (Labour Act 2074 "
                "accrual). Cancel it and let the monthly scheduler regenerate, or "
                "use the Nepal Compliance > Recalculate Leave tool."
            )


def preview_entitlement(employee: str, leave_type: str, worked_days: float | None = None):
    """Whitelisted helper backing the 'Calculate from Working Days' button."""

    from nepal_compliance.setup.install import get_settings

    settings = get_settings()
    for row in settings.leave_rules:
        if row.leave_type == leave_type:
            rule = rule_from_doc(row)
            if worked_days is None:
                today = NepaliDate.today()
                prev = today.add_months(-1)
                worked_days = worked_days_from_attendance(
                    employee,
                    NepaliDate(prev.year, prev.month, 1),
                    NepaliDate(prev.year, prev.month, _dim(prev.year, prev.month)),
                )
            return {
                "worked_days": worked_days,
                "entitlement": monthly_entitlement(worked_days, rule),
                "leave_type": leave_type,
            }
    return {"worked_days": worked_days or 0, "entitlement": 0, "leave_type": leave_type}
