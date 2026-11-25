# SPDX-License-Identifier: GPL-3.0-or-later
"""SQL Query Audit Log.

When enabled in Nepal Compliance Settings (default **off**), every SQL
statement executed through ``frappe.db.sql`` is recorded with the executing
user, duration and a normalized query text, giving the accountability
trail required for Nepali bookkeeping audits. Sampling and slow-only
thresholds keep the overhead configurable.

The patch wraps ``frappe.database.database.Database.sql`` on the first
request/job after each worker boot and is re-entrant safe.
"""

from __future__ import annotations

import time

import frappe

_PATCH_FLAG = "_nepal_compliance_sql_audit"

_STATE = {"installed": False}


def install_sql_audit() -> None:
    """before_request / scheduler entry point - installs the wrapper once."""
    if _STATE["installed"]:
        return
    settings = _settings()
    if not settings.get("enable_sql_audit"):
        return
    try:
        from frappe.database.database import Database
    except ImportError:
        return

    original = Database.sql

    if getattr(original, _PATCH_FLAG, False):
        _STATE["installed"] = True
        return

    def sql_with_audit(self, query=None, values=None, *args, **kwargs):  # noqa: ANN001
        if query is None:
            return original(self, None, values, *args, **kwargs)
        started = time.perf_counter()
        try:
            return original(self, query, values, *args, **kwargs)
        finally:
            try:
                elapsed_ms = (time.perf_counter() - started) * 1000.0
                maybe_log_query(query, values, elapsed_ms)
            except Exception:
                pass  # auditing must never break the query

    setattr(sql_with_audit, _PATCH_FLAG, True)
    Database.sql = sql_with_audit
    _STATE["installed"] = True


def maybe_log_query(query, values, elapsed_ms: float) -> None:
    if getattr(frappe.local, "in_sql_audit", False):
        return  # never audit the audit insert
    settings = _settings()
    if not settings.get("enable_sql_audit"):
        return

    sample_rate = float(settings.get("sql_audit_sample_rate") or 1.0)
    if sample_rate < 1.0 and (hash(_normalize(query)) % 10000) / 10000.0 > sample_rate:
        return

    slow_only_ms = float(settings.get("sql_audit_slow_only_ms") or 0)
    if slow_only_ms and elapsed_ms < slow_only_ms:
        return

    if _is_noise(query):
        return

    frappe.local.in_sql_audit = True
    try:
        frappe.get_doc(
            {
                "doctype": "SQL Query Log",
                "query": _normalize(query)[:10000],
                "params": _stringify_values(values)[:2000],
                "user": frappe.session.user if getattr(frappe, "session", None) else "Administrator",
                "duration_ms": round(elapsed_ms, 3),
            }
        ).insert(ignore_permissions=True, ignore_links=True)
        frappe.db.commit()
    finally:
        frappe.local.in_sql_audit = False


def _is_noise(query) -> bool:
    q = _normalize(query)
    if not q:
        return True
    skip = (
        "select `name` from `tabsessions`",
        "update `tabsessions`",
        "from `tabsql query log`",
        "__auth",
        "password",
    )
    return any(s in q for s in skip)


def _normalize(query) -> str:
    return " ".join(str(query).split())


def _stringify_values(values) -> str:
    if values in (None, {}, []):
        return ""
    if isinstance(values, (list, tuple)):
        return ", ".join(repr(v)[:200] for v in values)
    if isinstance(values, dict):
        return ", ".join(f"{k}={v!r}"[:200] for k, v in list(values.items())[:20])
    return str(values)[:2000]


def _settings() -> "frappe._dict":
    try:
        from nepal_compliance.setup.install import get_settings

        return get_settings()
    except Exception:
        return frappe._dict()
