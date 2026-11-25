# SPDX-License-Identifier: GPL-3.0-or-later
"""CBMS payload builders.

Maps ERPNext Sales Invoice fields to the CBMS JSON schema. The mapping core
(``build_register_payload`` et al.) accepts plain dicts so it is unit-testable
without Frappe; a convenience wrapper pulls a real document.
"""

from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any


def money(x: Any) -> float:
    """CBMS expects 2-decimal floats.

    Rounded half-up via ``Decimal(str(...))`` so amounts sent to CBMS match
    the VAT register / tax engine exactly (plain ``round()`` is banker's
    rounding on binary floats and would drift by a paisa on .xx5 values).
    """
    return float(
        Decimal(str(float(x or 0))).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
    )


def cbms_date(ad_date: date | str, fmt: str = "%Y.%m.%d") -> str:
    if isinstance(ad_date, str):
        ad_date = date.fromisoformat(ad_date[:10])
    return ad_date.strftime(fmt)


def build_register_payload(
    invoice: dict,
    config: "Any",
) -> dict:
    """Sales invoice -> CBMS /bill/register payload.

    ``invoice`` keys: name, posting_date, customer_name, customer_pan,
    taxable_amount, vat_amount, exempt_amount, discount, total_amount,
    remote_ip (optional).
    """
    return {
        "username": config.username,
        "password": config.password,
        "seller_pan": config.seller_pan,
        "buyer_pan": (invoice.get("customer_pan") or "")[:9] or "",
        "buyer_name": (invoice.get("customer_name") or "")[:100],
        "ref_id": invoice.get("name") or "",
        "invoice_date": cbms_date(invoice["posting_date"], config.date_format),
        "invoice_number": invoice.get("name") or "",
        "total_amount": money(invoice.get("total_amount")),
        "taxable_amount_vat": money(invoice.get("taxable_amount")),
        "vat": money(invoice.get("vat_amount")),
        "taxable_amount_nv": money(invoice.get("exempt_amount")),
        "excise_amount": 0.0,
        "discount": money(invoice.get("discount")),
        "remote_ip": invoice.get("remote_ip") or "",
    }


def build_return_payload(
    credit_note: dict,
    original_invoice: dict,
    config: "Any",
) -> dict:
    """Sales return (credit note) -> CBMS /bill/return payload."""
    payload = build_register_payload(credit_note, config)
    payload.update(
        {
            "ref_id": credit_note.get("name") or "",
            "credit_note_number": credit_note.get("name") or "",
            "credit_note_date": cbms_date(
                credit_note["posting_date"], config.date_format
            ),
            "original_invoice_number": original_invoice.get("name") or "",
            "original_invoice_date": cbms_date(
                original_invoice.get("posting_date"), config.date_format
            ),
        }
    )
    return payload


def build_cancel_payload(invoice: dict, reason: str, config: "Any") -> dict:
    """Cancellation notice -> CBMS /bill/cancellation payload."""
    return {
        "username": config.username,
        "password": config.password,
        "seller_pan": config.seller_pan,
        "ref_id": invoice.get("name") or "",
        "invoice_number": invoice.get("name") or "",
        "invoice_date": cbms_date(invoice["posting_date"], config.date_format),
        "cancellation_reason": (reason or "")[:250],
    }


def build_cancel_payload_with_date(
    name: str, posting_date: date | str, reason: str, config: "Any"
) -> dict:
    """Variant used by the sync layer where the doc is already cancelled."""
    return build_cancel_payload(
        {"name": name, "posting_date": posting_date}, reason, config
    )


# ---------------------------------------------------------------------------
# Frappe-bound convenience
# ---------------------------------------------------------------------------
def register_payload_from_doc(doc: "object", config: "Any") -> dict:
    """Build the register payload from a Sales Invoice document."""
    import frappe

    from nepal_compliance.utils.accounting.vat import summarize_invoice

    customer_pan = frappe.db.get_value(
        "Customer", doc.customer, ["custom_pan_number", "tax_id"], as_dict=True
    )
    lines = [
        {"net_amount": d.base_net_amount, "tax_rate": d.item_tax_rate}
        for d in doc.items
    ]
    summary = summarize_invoice(lines, 0.0, "Nepal", is_purchase=False)
    vat = doc.base_total_taxes_and_charges or 0

    return build_register_payload(
        {
            "name": doc.name,
            "posting_date": doc.posting_date,
            "customer_name": doc.customer_name,
            "customer_pan": (customer_pan.custom_pan_number or customer_pan.tax_id or ""),
            "taxable_amount": summary["taxable"],
            "vat_amount": vat,
            "exempt_amount": summary["exempt"],
            "discount": doc.base_discount_amount or 0,
            "total_amount": doc.base_grand_total or 0,
            "remote_ip": frappe.local.request.environ.get("REMOTE_ADDR", "")
            if getattr(frappe.local, "request", None)
            else "",
        },
        config,
    )
