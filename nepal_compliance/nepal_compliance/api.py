# SPDX-License-Identifier: GPL-3.0-or-later
"""Whitelisted API endpoints used by the client-side scripts."""

from __future__ import annotations

import frappe
from frappe import _

from nepal_compliance.utils.nepali_date import NepaliDate, parse_bs_to_ad


@frappe.whitelist()
def to_bs(ad_date: str) -> dict:
    """Gregorian -> Bikram Sambat."""
    from datetime import date as _date

    try:
        d = _date.fromisoformat(str(ad_date)[:10])
    except ValueError:
        frappe.throw(_("Invalid date {0}").format(ad_date))
    nd = NepaliDate.from_ad(d)
    return {
        "bs": nd.isoformat(),
        "bs_formatted": nd.strftime("%d %B %Y"),
        "bs_formatted_np": nd.strftime("%d") + " " + nd.month_name(nepali=True) + " " + nd.strftime("%Y"),
        "weekday": nd.day_name(),
    }


@frappe.whitelist()
def to_ad(bs_date: str) -> dict:
    """Bikram Sambat -> Gregorian."""
    try:
        nd = NepaliDate.parse(bs_date)
    except ValueError as e:
        frappe.throw(str(e))
    return {"ad": nd.to_ad().isoformat(), "bs": nd.isoformat()}


@frappe.whitelist()
def today_bs() -> dict:
    nd = NepaliDate.today()
    return {
        "bs": nd.isoformat(),
        "ad": nd.to_ad().isoformat(),
        "fy": _fy_label(nd),
        "bs_formatted": nd.strftime("%d %B %Y"),
    }


@frappe.whitelist()
def convert_date_range(from_bs: str, to_bs: str) -> dict:
    try:
        return {
            "from_ad": parse_bs_to_ad(from_bs).isoformat(),
            "to_ad": parse_bs_to_ad(to_bs).isoformat(),
        }
    except ValueError as e:
        frappe.throw(str(e))


@frappe.whitelist()
def fiscal_year_bounds(fiscal_year: str) -> dict:
    from nepal_compliance.utils.fiscal_year import fy_bounds_ad, normalize_fy_label

    try:
        label = normalize_fy_label(fiscal_year)
        start, end = fy_bounds_ad(label)
        return {"fiscal_year": label, "from_ad": start.isoformat(), "to_ad": end.isoformat()}
    except ValueError as e:
        frappe.throw(str(e))


@frappe.whitelist()
def preview_leave_entitlement(employee: str, leave_type: str, worked_days: float | None = None):
    from nepal_compliance.utils.payroll.leave_allocation import preview_entitlement

    return preview_entitlement(employee, leave_type, worked_days)


@frappe.whitelist()
def recalc_slip_tax(name: str) -> dict:
    """Salary Slip button: recompute the Nepal TDS in place."""
    slip = frappe.get_doc("Salary Slip", name)
    slip.run_method("before_save")
    slip.save(ignore_permissions=True)
    return {
        "tds": next(
            (
                d.amount
                for d in slip.deductions
                if d.salary_component == _tds_component()
            ),
            0,
        ),
        "note": slip.custom_tax_computation_note or "",
    }


@frappe.whitelist()
def get_print_copy_number(doctype: str, name: str) -> int:
    from nepal_compliance.utils.accounting.invoice import get_print_copy_number as _get

    return _get(doctype, name)


def _fy_label(nd: NepaliDate) -> str:
    from nepal_compliance.utils.fiscal_year import fy_label_for_bs_date

    return fy_label_for_bs_date(nd)


def _tds_component() -> str:
    try:
        from nepal_compliance.setup.install import get_settings

        return get_settings().get("tds_component") or "TDS"
    except Exception:
        return "TDS"
