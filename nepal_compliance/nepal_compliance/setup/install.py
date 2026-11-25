# SPDX-License-Identifier: GPL-3.0-or-later
"""Install / uninstall hooks for the Nepal Compliance app."""

from __future__ import annotations

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

from nepal_compliance.setup.custom_fields import get_custom_fields

SETTINGS_DOCTYPE = "Nepal Compliance Settings"

DEFAULT_LEAVE_RULES = [
    # Labour Act 2074: home leave accrues at 1 day per 20 worked days,
    # sick leave at 1 day per 30 worked days (approx. 12/year, half-pay
    # handled by the leave type's salary treatment).
    dict(leave_type="Home Leave", days_per=1, per_working_days=20,
         round_method="Nearest", max_annual=18),
    dict(leave_type="Sick Leave", days_per=1, per_working_days=30,
         round_method="Nearest", max_annual=12),
]


def after_install() -> None:
    create_custom_fields(get_custom_fields(), ignore_validate=True, update=True)
    _create_settings()
    _create_roles()
    _hide_duplicate_marital_status_if_needed()
    frappe.db.commit()


def before_uninstall() -> None:
    pass


def after_uninstall() -> None:
    from frappe.custom.doctype.custom_field.custom_field import delete_custom_fields

    delete_custom_fields(get_custom_fields())


def _create_settings() -> None:
    if frappe.db.exists(SETTINGS_DOCTYPE, SETTINGS_DOCTYPE):
        return

    doc = frappe.new_doc(SETTINGS_DOCTYPE)
    doc.show_bs_hints = 1
    doc.show_bs_in_lists = 1
    doc.bs_date_format = "%Y-%m-%d"
    doc.cbms_mode = "Queued"
    doc.cbms_timeout = 30
    doc.cbms_max_attempts = 10
    doc.cbms_date_format = "%Y.%m.%d"
    doc.block_backdated_invoices = 1
    doc.require_cancel_reason = 1
    doc.copy_label_format = "Copy {n} of Original"
    doc.default_tax_fy = "2082/83"
    doc.enable_partial_month_proration = 1
    doc.proration_method = "Calendar Days"
    doc.auto_leave_allocation = 1
    doc.tds_component = "TDS"
    doc.sql_audit_sample_rate = 1.0
    doc.nrb_api_url = "https://www.nrb.org.np/api/index.php?c=forex"
    for rule in DEFAULT_LEAVE_RULES:
        doc.append("leave_rules", rule)
    doc.insert(ignore_permissions=True)


def _create_roles() -> None:
    for role, desk in (("Nepal Compliance Manager", 1), ("Nepal Compliance Auditor", 1)):
        if not frappe.db.exists("Role", role):
            frappe.get_doc(dict(doctype="Role", role_name=role, desk_access=desk)).insert(
                ignore_permissions=True
            )


def _hide_duplicate_marital_status_if_needed() -> None:
    """If ERPNext already ships a marital_status field on Employee, hide ours
    and mirror values so payroll resolves a single source."""
    try:
        meta = frappe.get_meta("Employee")
        if meta.has_field("marital_status"):
            frappe.make_property_setter(
                {
                    "doctype": "Employee",
                    "fieldname": "custom_marital_status",
                    "property": "hidden",
                    "value": 1,
                },
                validate_fields_for_doctype=False,
            )
    except Exception:
        frappe.log_error(
            title="Nepal Compliance: could not hide duplicate marital status",
            message=frappe.get_traceback(),
        )


def get_settings() -> "frappe._dict":
    """Cached settings accessor used across the app."""
    return frappe.get_cached_doc(SETTINGS_DOCTYPE, SETTINGS_DOCTYPE)
