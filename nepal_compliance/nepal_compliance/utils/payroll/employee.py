# SPDX-License-Identifier: GPL-3.0-or-later
"""Employee DocType validation for Nepalese mandatory fields.

Enforced only when enabled in Nepal Compliance Settings. The BS date display
fields (DOB / joining / probation in Bikram Sambat) are auto-filled here so
every HR form, list and report can render Nepali dates without extra queries.
"""

from __future__ import annotations

import frappe
from frappe import _

from nepal_compliance.utils.nepali_date import format_bs


def validate_nepal_fields(doc: "object", method: str | None = None) -> None:
    settings = _settings()
    if settings and settings.get("require_employee_nepal_fields"):
        _require(doc, "custom_citizenship_number", _("Citizenship Number"))
        _require(doc, "custom_pan_number", _("PAN (Taxpayer)"))

    _sync_bs_display_fields(doc)


def _require(doc, fieldname: str, label: str) -> None:
    if not (doc.get(fieldname) or "").strip():
        frappe.throw(
            _("{0} is mandatory for employees under Nepal compliance").format(label),
            title=_("Nepal Compliance: Missing Field"),
        )


def _sync_bs_display_fields(doc: "object") -> None:
    if getattr(doc, "date_of_birth", None):
        doc.custom_nepali_dob = format_bs(doc.date_of_birth, "%Y-%m-%d")
    if getattr(doc, "date_of_joining", None):
        doc.custom_date_of_joining_bs = format_bs(doc.date_of_joining, "%Y-%m-%d")
    if getattr(doc, "contract_end_date", None):
        doc.custom_probation_end_bs = format_bs(doc.contract_end_date, "%Y-%m-%d")


def _settings() -> dict:
    try:
        from nepal_compliance.setup.install import get_settings

        return get_settings().as_dict()
    except Exception:
        return {}
