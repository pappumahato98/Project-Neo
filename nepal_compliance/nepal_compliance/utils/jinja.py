# SPDX-License-Identifier: GPL-3.0-or-later
"""Jinja methods exposed to print formats via hooks.py.

Usage inside a print format::

    {{ nc_bs_date(doc.posting_date) }}          2082-08-09
    {{ nc_bs_date(doc.posting_date, "%d %B %Y") }}   09 Mangsir 2082
    {{ nc_fy_label(doc.posting_date) }}          2082/83
    {{ nc_print_copy_label(doc) }}               Copy 2 of Original
    {{ nc_money_in_words_npr(doc.grand_total) }}
    {{ nc_company_pan(doc.company) }}
    {{ nc_party_pan(doc.customer) }}
"""

from __future__ import annotations

from datetime import date

from nepal_compliance.utils.accounting.invoice_rules import print_copy_label
from nepal_compliance.utils.nepali_date import format_bs


def nc_bs_date(ad_date, fmt: str = "%Y-%m-%d") -> str:
    if not ad_date:
        return ""
    if isinstance(ad_date, str):
        ad_date = date.fromisoformat(ad_date[:10])
    return format_bs(ad_date, fmt)


def nc_fy_label(ad_date) -> str:
    from nepal_compliance.utils.fiscal_year import fy_label_for_ad

    if not ad_date:
        return ""
    if isinstance(ad_date, str):
        ad_date = date.fromisoformat(ad_date[:10])
    return fy_label_for_ad(ad_date)


def nc_print_copy_label(doc) -> str:
    """Increment the print counter and return the label for THIS print."""

    from nepal_compliance.utils.accounting.invoice import get_print_copy_number

    count = get_print_copy_number(doc.doctype, doc.name)
    try:
        from nepal_compliance.setup.install import get_settings

        fmt = get_settings().get("copy_label_format")
    except Exception:
        fmt = None
    return print_copy_label(count, fmt)


def nc_money_in_words_npr(amount) -> str:
    import frappe.utils

    return frappe.utils.money_in_words(float(amount or 0), currency="NPR")


def nc_company_pan(company: str) -> str:
    import frappe

    return frappe.db.get_value("Company", company, "custom_pan_number") or ""


def nc_party_pan(party: str) -> str:
    import frappe

    if not party:
        return ""
    for doctype in ("Customer", "Supplier"):
        name = frappe.db.get_value(doctype, {"name": party}, "name")
        if name:
            return (
                frappe.db.get_value(doctype, name, "custom_pan_number")
                or frappe.db.get_value(doctype, name, "tax_id")
                or ""
            )
    return ""


def get_jinja_methods() -> dict:
    return {
        "nc_bs_date": nc_bs_date,
        "nc_fy_label": nc_fy_label,
        "nc_print_copy_label": nc_print_copy_label,
        "nc_money_in_words_npr": nc_money_in_words_npr,
        "nc_company_pan": nc_company_pan,
        "nc_party_pan": nc_party_pan,
    }
