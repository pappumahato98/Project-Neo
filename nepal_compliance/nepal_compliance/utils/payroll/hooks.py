# SPDX-License-Identifier: GPL-3.0-or-later
"""Salary Slip integration: automatic Nepal TDS computation.

Runs on ``before_save`` of every Salary Slip whose Salary Structure has
``custom_auto_nepal_tax`` enabled. The computed TDS replaces the amount of
the deduction component named in Nepal Compliance Settings
(``tds_component``, default ``TDS``).

Computation flow (annual projection method):

1. Gather taxable earnings (components with ``is_tax_applicable``) for the
   slip, plus YTD earnings from earlier submitted slips of the same fiscal
   year and the TDS already deducted on them.
2. Add SSF exclusions (employee 11% + employer 20%, capped) for SSF
   employees, or EPF/CIT exclusions otherwise.
3. Project the annual taxable income and apply the filing-status slab.
4. Monthly TDS = annual tax / 12 - TDS already deducted YTD.
"""

from __future__ import annotations

import json

import frappe

from nepal_compliance.utils.fiscal_year import fy_label_for_ad
from nepal_compliance.utils.nepali_date import NepaliDate
from nepal_compliance.utils.payroll import tax as tax_engine


def apply_nepal_payroll(doc: "object", method: str | None = None) -> None:
    if doc.docstatus == 2:
        return
    settings = _settings()
    if not settings.get("enable_auto_tax", 1):
        return
    structure = _structure_for(doc)
    if not structure or not structure.get("custom_auto_nepal_tax"):
        return

    filing_status = _resolve_filing_status(doc, structure)
    fy_label = fy_label_for_ad(
        NepaliDate.from_ad(doc.start_date).to_ad() if hasattr(doc, "start_date") else doc.posting_date
    )
    if fy_label not in tax_engine.DEFAULT_TAX_PRESETS:
        _try_custom_slab(doc, filing_status, fy_label, settings)
        return

    taxable, ytd_taxable, ytd_tds, months_elapsed = _gather_taxable_history(doc)
    ssf_employee = float(doc.get("custom_ss_fund_employee") or 0)
    ssf_employer = float(doc.get("custom_ss_fund_employer") or 0)
    remuneration = taxable + ytd_taxable
    if ssf_employee or ssf_employer:
        deductible = tax_engine.ssf_deductible(remuneration, ssf_employee, ssf_employer)
    else:
        deductible = 0.0

    projection = tax_engine.annual_tax_projection(
        monthly_taxable=taxable,
        months_elapsed=months_elapsed,
        ytd_taxable=ytd_taxable,
        filing_status=filing_status,
        fy_label=fy_label,
    )
    # exclusions reduce the projection as well
    projection["projected_annual_taxable"] = tax_engine.round2(
        max(0.0, projection["projected_annual_taxable"] - deductible)
    )
    _breakdown, annual_tax = tax_engine.compute_tax_breakdown(
        projection["projected_annual_taxable"], filing_status, fy_label
    )
    if settings.get("single_woman_rebate") and _is_single_woman(doc):
        annual_tax -= tax_engine.single_woman_rebate(annual_tax)

    monthly_tax = tax_engine.round2(annual_tax / 12.0)
    tds = max(0.0, tax_engine.round2(monthly_tax - ytd_tds / max(1, months_elapsed)))

    _set_tds_component(doc, settings.get("tds_component") or "TDS", tds)
    doc.custom_filing_status = filing_status.title()
    doc.custom_ssf_deductible = deductible
    doc.custom_tax_breakdown = json.dumps(
        {
            "filing_status": filing_status,
            "fy": fy_label,
            "projected_annual_taxable": projection["projected_annual_taxable"],
            "annual_tax": annual_tax,
            "monthly_tax": monthly_tax,
            "ytd_taxable": ytd_taxable,
            "ytd_tds": ytd_tds,
            "ssf_deductible": deductible,
            "slabs": projection["breakdown"],
        },
        indent=1,
    )
    doc.custom_tax_computation_note = (
        f"FY {fy_label} | {filing_status.title()} slab | projected annual taxable "
        f"NPR {projection['projected_annual_taxable']:,.2f} -> annual tax NPR "
        f"{annual_tax:,.2f} -> monthly NPR {monthly_tax:,.2f} (YTD TDS {ytd_tds:,.2f})"
    )


def _settings() -> dict:
    from nepal_compliance.setup.install import get_settings

    try:
        s = get_settings().as_dict()
    except Exception:
        return {}
    s.setdefault("enable_auto_tax", 1)
    s.setdefault("tds_component", "TDS")
    s.setdefault("single_woman_rebate", 1)
    return s


def _structure_for(doc) -> dict | None:
    name = doc.salary_structure or frappe.db.get_value(
        "Salary Structure Assignment",
        {"employee": doc.employee, "docstatus": 1, "from_date": ("<=", doc.start_date)},
        "salary_structure",
        order_by="from_date desc",
    )
    if not name:
        return None
    return frappe.db.get_value(
        "Salary Structure", name, ["custom_auto_nepal_tax", "custom_filing_status"], as_dict=True
    )


def _resolve_filing_status(doc, structure) -> tax_engine.FilingStatus:
    override = (structure.get("custom_filing_status") or "From Employee").strip()
    if override in {"Individual", "Household"}:
        return override.lower()  # type: ignore[return-value]
    employee = frappe.db.get_value(
        "Employee",
        doc.employee,
        [
            "marital_status",
            "custom_marital_status",
            "custom_spouse_has_income",
        ],
        as_dict=True,
    )
    marital = (employee.custom_marital_status or employee.marital_status or "").strip()
    spouse_income = bool(employee.custom_spouse_has_income)
    return tax_engine.resolve_filing_status(marital, spouse_income)


def _is_single_woman(doc) -> bool:
    return bool(frappe.db.get_value("Employee", doc.employee, "custom_is_single_woman"))


def _gather_taxable_history(doc) -> tuple[float, float, float, int]:
    """(this slip taxable, YTD taxable, YTD TDS, months already processed)."""
    fy_label = fy_label_for_ad(doc.start_date)
    from nepal_compliance.utils.fiscal_year import fy_bounds_ad

    fy_start, fy_end = fy_bounds_ad(fy_label)

    taxable = 0.0
    for earning in doc.earnings or []:
        component = frappe.db.get_value(
            "Salary Component", earning.salary_component, "is_tax_applicable"
        )
        if component:
            taxable += float(earning.amount or 0)

    rows = frappe.db.get_all(
        "Salary Slip",
        filters={
            "employee": doc.employee,
            "docstatus": 1,
            "start_date": (">=", fy_start),
            "end_date": ("<=", fy_end),
            "name": ("!=", doc.name or ""),
        },
        pluck="name",
    )
    ytd_taxable = 0.0
    ytd_tds = 0.0
    tds_component = (_settings().get("tds_component") or "TDS").strip()
    for name in rows:
        for e in frappe.db.get_all(
            "Salary Detail",
            filters={"parent": name, "parentfield": "earnings"},
            fields=["salary_component", "amount"],
        ):
            if frappe.db.get_value("Salary Component", e.salary_component, "is_tax_applicable"):
                ytd_taxable += float(e.amount or 0)
        for d in frappe.db.get_all(
            "Salary Detail",
            filters={"parent": name, "parentfield": "deductions"},
            fields=["salary_component", "amount"],
        ):
            if d.salary_component == tds_component:
                ytd_tds += float(d.amount or 0)
    months_elapsed = len(rows)
    return tax_engine.round2(taxable), tax_engine.round2(ytd_taxable), tax_engine.round2(ytd_tds), months_elapsed


def _set_tds_component(doc, component_name: str, amount: float) -> None:
    for d in doc.deductions or []:
        if d.salary_component == component_name:
            d.amount = amount
            return
    doc.append(
        "deductions",
        {"salary_component": component_name, "amount": amount},
    )


def _try_custom_slab(doc, filing_status, fy_label, settings) -> None:
    """Apply slabs defined via Income Tax Slab rows when no preset exists.

    Income Tax Slab rows carry cumulative ``from_amount`` thresholds; convert
    them to slab widths before reuse.
    """
    slab_name = frappe.db.get_value(
        "Income Tax Slab",
        {
            "custom_is_nepal_employment_slab": 1,
            "enabled": 1,
            "custom_filing_status": ("in", ["Any", filing_status.title()]),
        },
        "name",
        order_by="custom_filing_status desc",
    )
    if not slab_name:
        return
    rows = frappe.get_all(
        "Income Tax Slab Detail",
        filters={"parent": slab_name, "parentfield": "slabs"},
        fields=["from_amount", "percent_deduction_of_total_taxable_income"],
        order_by="from_amount asc",
    )
    if not rows:
        return
    widths: list = []
    prev_threshold = 0.0
    for r in rows:
        threshold = float(r.from_amount or 0)
        rate = float(r.percent_deduction_of_total_taxable_income or 0) / 100.0
        widths.append((threshold - prev_threshold, rate))
        prev_threshold = threshold
    widths.append((None, widths[-1][1]))

    taxable, ytd_taxable, ytd_tds, months_elapsed = _gather_taxable_history(doc)
    preset = {fy_label: {filing_status: widths}}
    projection = tax_engine.annual_tax_projection(
        taxable, months_elapsed, ytd_taxable, filing_status, fy_label, presets=preset
    )
    _set_tds_component(doc, settings.get("tds_component") or "TDS", projection["monthly_tax"])
    doc.custom_filing_status = filing_status.title()
