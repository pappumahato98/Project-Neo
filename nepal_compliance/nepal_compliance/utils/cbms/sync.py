# SPDX-License-Identifier: GPL-3.0-or-later
"""CBMS sync orchestration (Frappe-bound).

Two modes (Nepal Compliance Settings):

* **Realtime** - on submit of a Sales Invoice the bill is pushed to CBMS
  synchronously; failure raises to the user but the invoice stays submitted
  and lands in the retry queue.
* **Queued** - on submit a CBMS Sync Log row is created and pushed by the
  scheduler every 5 minutes with exponential backoff.

Cancellations and returns follow the same paths. A nightly pull job
reconciles IRD's copy of the bills against local records.
"""

from __future__ import annotations

import json
from datetime import datetime

import frappe

from nepal_compliance.utils.cbms.client import (
    CBMSAuthError,
    CBMSClient,
    CBMSConfig,
    CBMSError,
    CBMSUnavailable,
    CBMSValidationError,
    next_retry_delay,
    response_ok,
)
from nepal_compliance.utils.cbms.payload import (
    build_cancel_payload_with_date,
    build_return_payload,
    register_payload_from_doc,
)
from nepal_compliance.utils.fiscal_year import fy_bounds_ad, fy_label_for_ad
from nepal_compliance.utils.nepali_date import NepaliDate


def get_config() -> CBMSConfig:
    from nepal_compliance.setup.install import get_settings

    s = get_settings()
    endpoints = {k: v for k, v in (
        ("register", s.get("cbms_endpoint_register")),
        ("return", s.get("cbms_endpoint_return")),
        ("cancellation", s.get("cbms_endpoint_cancellation")),
        ("pull", s.get("cbms_endpoint_pull")),
        ("taxpayer_status", s.get("cbms_endpoint_taxpayer")),
    ) if v}
    return CBMSConfig(
        base_url=s.get("cbms_base_url") or "https://irdcbms.gov.np:8080",
        username=s.get("cbms_username") or "",
        password=s.get_password("cbms_password") if hasattr(s, "get_password") else "",
        seller_pan=s.get("cbms_seller_pan") or "",
        vat_pan=s.get("cbms_vat_pan") or "",
        timeout=int(s.get("cbms_timeout") or 30),
        verify_ssl=bool(s.get("cbms_verify_ssl", 1)),
        date_format=s.get("cbms_date_format") or "%Y.%m.%d",
        endpoints=endpoints or None,
    )


def _client(config: CBMSConfig | None = None) -> CBMSClient:
    return CBMSClient(config or get_config())


# ---------------------------------------------------------------------------
# submit / cancel hooks
# ---------------------------------------------------------------------------
def sync_on_submit(doc: "object") -> None:
    """Called from invoice.py on_submit: queue or push the bill."""
    settings_ok = _enabled()
    if not settings_ok:
        doc.db_set("custom_cbms_status", "Not Synced")
        return

    if doc.is_return:
        _enqueue(doc, "Return")
    else:
        _enqueue(doc, "Register")

    if _mode() == "Realtime":
        process_retry_queue(limit=10)


def _enqueue(doc: "object", bill_type: str) -> None:
    if frappe.db.exists(
        "CBMS Sync Log", {"sales_invoice": doc.name, "bill_type": bill_type, "status": ("in", ("Queued", "Sent"))}
    ):
        return
    frappe.get_doc(
        {
            "doctype": "CBMS Sync Log",
            "sales_invoice": doc.name,
            "ref_id": doc.name,
            "bill_type": bill_type,
            "status": "Queued",
            "mode": _mode(),
            "request_payload": json.dumps(_build_payload(doc, bill_type), default=str),
        }
    ).insert(ignore_permissions=True)
    doc.db_set("custom_cbms_status", "Queued")


def _build_payload(doc: "object", bill_type: str) -> dict:
    config = get_config()
    if bill_type == "Register":
        return register_payload_from_doc(doc, config)
    if bill_type == "Return":
        original = None
        if doc.return_against:
            original = frappe.get_doc("Sales Invoice", doc.return_against)
        return build_return_payload(
            _invoice_dict(doc), _invoice_dict(original) if original else {}, config
        )
    raise ValueError(f"unknown bill type {bill_type}")


def _invoice_dict(doc: "object") -> dict:
    return {
        "name": doc.name,
        "posting_date": doc.posting_date,
        "customer_name": doc.customer_name,
        "customer_pan": frappe.db.get_value("Customer", doc.customer, "custom_pan_number") or "",
        "taxable_amount": doc.base_net_total or 0,
        "vat_amount": doc.base_total_taxes_and_charges or 0,
        "exempt_amount": 0,
        "discount": doc.base_discount_amount or 0,
        "total_amount": doc.base_grand_total or 0,
    }


def cancel_at_cbms(doc: "object", reason: str) -> None:
    """Called from invoice.py on_cancel: notify CBMS about the cancellation."""
    if not _enabled():
        return
    if frappe.db.exists(
        "CBMS Sync Log",
        {"sales_invoice": doc.name, "bill_type": "Cancellation", "status": ("in", ("Queued", "Sent"))},
    ):
        return
    config = get_config()
    payload = build_cancel_payload_with_date(doc.name, doc.posting_date, reason, config)
    frappe.get_doc(
        {
            "doctype": "CBMS Sync Log",
            "sales_invoice": doc.name,
            "ref_id": doc.name,
            "bill_type": "Cancellation",
            "status": "Queued",
            "mode": _mode(),
            "request_payload": json.dumps(payload, default=str),
        }
    ).insert(ignore_permissions=True)
    if _mode() == "Realtime":
        process_retry_queue(limit=10)


# ---------------------------------------------------------------------------
# queue processing
# ---------------------------------------------------------------------------
def process_retry_queue(limit: int = 50) -> list[dict]:
    """Process due CBMS Sync Log rows (status Queued/Failed, next_retry_at due)."""
    if not _enabled():
        return []
    now = frappe.utils.now()
    logs = frappe.get_all(
        "CBMS Sync Log",
        filters={
            "status": ("in", ("Queued", "Failed")),
            "next_retry_at": ("<=", now),
        },
        order_by="creation asc",
        limit=limit,
        pluck="name",
    )
    results = []
    for name in logs:
        results.append(_process_log(name))
    return results


def _process_log(name: str) -> dict:
    log = frappe.get_doc("CBMS Sync Log", name)
    settings = _settings()
    max_attempts = int(settings.get("cbms_max_attempts") or 10)

    if log.attempts >= max_attempts:
        log.status = "Failed"
        log.error_text = "Max attempts reached; manual intervention required"
        log.save(ignore_permissions=True)
        _set_invoice_status(log, "Failed")
        return {"log": name, "status": "Failed"}

    client = _client()
    payload = json.loads(log.request_payload or "{}")
    log.attempts += 1
    log.last_attempt_on = frappe.utils.now()
    log.status = "In Progress"
    log.save(ignore_permissions=True)

    try:
        if log.bill_type == "Register":
            response = client.register_bill(payload)
        elif log.bill_type == "Return":
            response = client.register_return(payload)
        else:
            response = client.cancel_bill(payload)
    except CBMSUnavailable as e:
        _record_failure(log, str(e), retry=True)
        return {"log": name, "status": "Retry"}
    except CBMSAuthError as e:
        _record_failure(log, str(e), retry=False)
        _set_invoice_status(log, "Failed")
        return {"log": name, "status": "AuthError"}
    except CBMSValidationError as e:
        _record_failure(log, str(e), retry=False)
        _set_invoice_status(log, "Failed")
        return {"log": name, "status": "Rejected"}
    except CBMSError as e:
        _record_failure(log, str(e), retry=True)
        return {"log": name, "status": "Retry"}

    log.response_text = json.dumps(response, default=str)[:10000]
    if response_ok(response):
        log.status = "Sent"
        log.synced_at = frappe.utils.now()
        log.next_retry_at = None
        log.error_text = None
        log.save(ignore_permissions=True)
        _set_invoice_status(log, "Synced")
        return {"log": name, "status": "Sent"}

    message = json.dumps(response, default=str)[:500]
    # business rejections are not retried
    _record_failure(log, message, retry=False)
    _set_invoice_status(log, "Failed")
    return {"log": name, "status": "Rejected"}


def _record_failure(log: "object", message: str, retry: bool) -> None:
    log.error_text = message[:5000]
    if retry:
        log.status = "Failed"
        log.next_retry_at = datetime.fromtimestamp(
            datetime.now().timestamp() + next_retry_delay(log.attempts)
        ).strftime("%Y-%m-%d %H:%M:%S")
    else:
        log.status = "Failed"
        log.next_retry_at = None
    log.save(ignore_permissions=True)


def _set_invoice_status(log: "object", status: str) -> None:
    if log.sales_invoice:
        try:
            frappe.db.set_value(
                "Sales Invoice", log.sales_invoice, "custom_cbms_status", status
            )
        except Exception:
            pass


# ---------------------------------------------------------------------------
# nightly pull & reconciliation
# ---------------------------------------------------------------------------
def pull_midnight() -> None:
    """Scheduler entry: pull yesterday's bills from CBMS and reconcile."""
    settings = _settings()
    if not _enabled() or not settings.get("cbms_auto_pull", 1):
        return
    today = NepaliDate.today().to_ad()
    fy_label = fy_label_for_ad(today)
    fy_start, _ = fy_bounds_ad(fy_label)
    pull_and_reconcile(from_ad=fy_start, to_ad=today)


def pull_and_reconcile(
    from_ad=None, to_ad=None, fiscal_year: str | None = None
) -> list[dict]:
    """Pull bills from CBMS and flag mismatches against local invoices."""
    config = get_config()
    client = _client(config)
    fy_label = fiscal_year or fy_label_for_ad(to_ad or NepaliDate.today().to_ad())
    fy_start, fy_end = fy_bounds_ad(fy_label)
    from_ad = from_ad or fy_start
    to_ad = to_ad or fy_end

    params = {
        "username": config.username,
        "password": config.password,
        "seller_pan": config.seller_pan,
        "fiscal_year": fy_label.replace("/", "-"),
        "fromDate": from_ad.strftime("%Y.%m.%d"),
        "toDate": to_ad.strftime("%Y.%m.%d"),
    }
    bills = client.pull_bills(params)

    mismatches = []
    for bill in bills:
        ref_id = bill.get("ref_id") or bill.get("invoice_number")
        if not ref_id:
            continue
        local = frappe.db.get_value(
            "Sales Invoice",
            ref_id,
            ["docstatus", "base_grand_total", "custom_cbms_status"],
            as_dict=True,
        )
        if not local:
            mismatches.append({"ref_id": ref_id, "issue": "missing locally"})
            continue
        ird_total = float(bill.get("total_amount") or 0)
        if abs(float(local.base_grand_total or 0) - ird_total) > 0.05:
            mismatches.append(
                {"ref_id": ref_id, "issue": f"amount mismatch: local {local.base_grand_total} vs IRD {ird_total}"}
            )
        is_active = str(bill.get("is_bill_active", "")).lower() in {"y", "yes", "true", "1"}
        if (local.docstatus == 2) and is_active:
            mismatches.append({"ref_id": ref_id, "issue": "cancelled locally but active at IRD"})
        if (local.docstatus == 1) and not is_active:
            mismatches.append({"ref_id": ref_id, "issue": "active locally but cancelled at IRD"})
    if mismatches:
        frappe.log_error(
            title="Nepal Compliance: CBMS reconciliation mismatches",
            message=json.dumps(mismatches, indent=1),
        )
    return mismatches


# ---------------------------------------------------------------------------
# settings helpers
# ---------------------------------------------------------------------------
def _settings() -> "frappe._dict":
    from nepal_compliance.setup.install import get_settings

    try:
        return get_settings()
    except Exception:
        return frappe._dict()


def _enabled() -> bool:
    s = _settings()
    return bool(s.get("cbms_enabled"))


def _mode() -> str:
    s = _settings()
    return s.get("cbms_mode") or "Queued"


@frappe.whitelist()
def test_cbms_connection() -> dict:
    """Settings button: verify credentials by checking the seller PAN status."""
    config = get_config()
    client = _client(config)
    try:
        status = client.taxpayer_status(config.seller_pan)
        return {"ok": True, "response": status}
    except CBMSError as e:
        return {"ok": False, "error": str(e)}
