# SPDX-License-Identifier: GPL-3.0-or-later
"""Sales/Purchase Invoice doc_events (Frappe-bound).

Implements the IRD invoicing rules:

* ``sync_nepali_dates``            - keep the BS posting date mirror fresh
* ``validate_chronological_posting`` - block backdated invoices (setting)
* ``on_submit``                    - queue/register the bill with CBMS
* ``on_cancel``                    - mandatory reason + audit trail + CBMS
  cancellation; the invoice is marked cancelled, never deleted
* ``block_delete``                 - submitted/cancelled invoices are never
  deleted, preserving the numbering sequence and audit trail
* ``get_print_copy_number``        - atomic increment of the print counter so
  re-prints carry "Copy N of Original"
"""

from __future__ import annotations


import frappe
from frappe import _

from nepal_compliance.utils.accounting.invoice_rules import (
    ChronologyError,
    ensure_chronological,
)
from nepal_compliance.utils.nepali_date import format_bs


def _settings() -> "frappe._dict":
    from nepal_compliance.setup.install import get_settings

    try:
        return get_settings()
    except Exception:
        return frappe._dict()


# ---------------------------------------------------------------------------
# Sales Invoice
# ---------------------------------------------------------------------------
def sync_nepali_dates(doc: "object", method: str | None = None) -> None:
    doc.custom_nepali_posting_date = format_bs(doc.posting_date, "%Y-%m-%d")


def validate_chronological_posting(doc: "object", method: str | None = None) -> None:
    settings = _settings()
    if not settings.get("block_backdated_invoices", 1):
        return
    if doc.docstatus == 2 or doc.get("__islocal"):
        return
    latest = frappe.db.sql(
        """
        select posting_date from `tabSales Invoice`
        where company = %(company)s and docstatus = 1
          and name != %(name)s
        order by posting_date desc, creation desc limit 1
        """,
        {"company": doc.company, "name": doc.name or ""},
    )
    try:
        ensure_chronological(
            doc.posting_date,
            latest[0][0] if latest else None,
            block=True,
        )
    except ChronologyError as e:
        frappe.throw(str(e), title=_("Nepal Compliance: Backdated Invoice"))


def on_submit(doc: "object", method: str | None = None) -> None:
    from nepal_compliance.utils.cbms.sync import sync_on_submit

    doc.db_set("custom_cbms_status", "Queued" if _settings().get("cbms_mode") == "Queued" else "Not Synced")
    sync_on_submit(doc)


def on_cancel(doc: "object", method: str | None = None) -> None:
    settings = _settings()
    if settings.get("require_cancel_reason", 1) and not (doc.get("custom_cancellation_reason") or "").strip():
        frappe.throw(
            _("A cancellation reason is mandatory. Cancelled invoices stay in the "
              "Sales Cancellation Register for the IRD audit trail."),
            title=_("Nepal Compliance: Reason Required"),
        )

    reason = doc.get("custom_cancellation_reason") or "-"
    frappe.get_doc(
        {
            "doctype": "Comment",
            "comment_type": "Info",
            "reference_doctype": doc.doctype,
            "reference_name": doc.name,
            "content": (
                f"Nepal Compliance: invoice cancelled by {frappe.session.user}. "
                f"Reason: {reason}"
            ),
        }
    ).insert(ignore_permissions=True)

    from nepal_compliance.utils.cbms.sync import cancel_at_cbms

    cancel_at_cbms(doc, reason)


def block_delete(doc: "object", method: str | None = None) -> None:
    if doc.docstatus in (1, 2):
        frappe.throw(
            _("{0} {1} cannot be deleted - Nepali tax law requires cancelled "
              "invoices to remain on record.").format(_(doc.doctype), doc.name),
            title=_("Nepal Compliance: Deletion Blocked"),
        )


# ---------------------------------------------------------------------------
# Purchase Invoice
# ---------------------------------------------------------------------------
def sync_nepali_dates_purchase(doc: "object", method: str | None = None) -> None:
    doc.custom_nepali_posting_date = format_bs(doc.posting_date, "%Y-%m-%d")


def on_cancel_purchase(doc: "object", method: str | None = None) -> None:
    if _settings().get("require_cancel_reason", 1) and not (
        doc.get("custom_cancellation_reason") or ""
    ).strip():
        frappe.throw(
            _("A cancellation reason is mandatory for purchase invoices too."),
            title=_("Nepal Compliance: Reason Required"),
        )
    frappe.get_doc(
        {
            "doctype": "Comment",
            "comment_type": "Info",
            "reference_doctype": "Purchase Invoice",
            "reference_name": doc.name,
            "content": (
                f"Nepal Compliance: purchase invoice cancelled by {frappe.session.user}. "
                f"Reason: {doc.get('custom_cancellation_reason') or '-'}"
            ),
        }
    ).insert(ignore_permissions=True)


# ---------------------------------------------------------------------------
# Print copy counter (used by the Tax Invoice print format)
# ---------------------------------------------------------------------------
@frappe.whitelist()
def get_print_copy_number(doctype: str, name: str) -> int:
    """Atomically increment and return the print counter."""
    tables = {"Sales Invoice": "`tabSales Invoice`", "Purchase Invoice": "`tabPurchase Invoice`"}
    table = tables.get(doctype)
    if not table:
        frappe.throw(_("Print counter only applies to invoices"))
    if not frappe.has_permission(doctype, "read", name):
        frappe.throw(_("Not permitted"), frappe.PermissionError)

    frappe.db.sql(
        f"update {table} set custom_print_count = coalesce(custom_print_count, 0) + 1 "
        "where name = %s",
        (name,),
    )
    frappe.db.commit()
    return int(frappe.db.get_value(doctype, name, "custom_print_count") or 1)


def current_copy_label(doctype: str, name: str) -> str:
    """Read-only label for the current counter (no increment)."""
    from nepal_compliance.utils.accounting.invoice_rules import print_copy_label

    count = int(frappe.db.get_value(doctype, name, "custom_print_count") or 0)
    settings = _settings()
    return print_copy_label(count + 1, settings.get("copy_label_format"))
