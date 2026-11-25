# SPDX-License-Identifier: GPL-3.0-or-later
"""Multi-currency handling in a Nepalese context.

The Nepal Rastra Bank (NRB) publishes the reference exchange rate every
foreign-exchange day. Base currency is always NPR; foreign-currency
documents are booked at the NRB rate of the transaction date, and
settlement differences are posted to exchange gain/loss.

The NRB API shape (currency, unit, buy/sell per unit) is parsed tolerantly
because the endpoint moves occasionally; the URL is configurable in Nepal
Compliance Settings. Pure helpers are unit-testable without Frappe.
"""

from __future__ import annotations

from datetime import date
from typing import Any


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------
def parse_nrb_payload(payload: Any) -> list[dict]:
    """Normalize an NRB forex payload into [{currency, unit, buy, sell}].

    Tolerates the common shapes:
      * {"date": ..., "payload": [{"currency": {"en": "USD"}, ...}]}
      * {"payload": {"data": [...]}} (older API)
      * a bare list of rows
    """
    rows: list = []
    if isinstance(payload, dict):
        inner = payload.get("payload", payload.get("data", payload.get("rates")))
        if isinstance(inner, dict):
            inner = inner.get("data", [])
        rows = inner or []
    elif isinstance(payload, list):
        rows = payload

    out: list[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        currency = row.get("currency")
        if isinstance(currency, dict):
            currency = currency.get("en") or currency.get("np") or currency.get("iso3")
        if not currency:
            continue
        try:
            out.append(
                {
                    "currency": str(currency).strip().upper(),
                    "unit": float(row.get("unit") or 1),
                    "buy": float(row.get("buy") or row.get("buying") or 0),
                    "sell": float(row.get("sell") or row.get("selling") or 0),
                    "date": str(row.get("date") or row.get("published_on") or "")[:10],
                }
            )
        except (TypeError, ValueError):
            continue
    return out


def pick_rate(
    rates: list[dict], currency: str, direction: str = "buy"
) -> float | None:
    """Pick the NPR rate for 1 unit of ``currency`` (per-unit, not per-100)."""
    want = currency.strip().upper()
    for row in rates:
        if row.get("currency") == want:
            value = row.get(direction if direction in ("buy", "sell") else "buy")
            unit = float(row.get("unit") or 1)
            if value:
                return round(float(value) / unit, 4)
    return None


def npr_amount(foreign_amount: float, rate: float) -> float:
    """Convert a foreign amount to NPR at the given per-unit rate."""
    return round(float(foreign_amount) * float(rate), 2)


def fx_gain_loss(invoice_npr: float, settlement_npr: float) -> dict:
    """Signed exchange difference on settlement (positive = gain)."""
    diff = round(float(settlement_npr) - float(invoice_npr), 2)
    return {
        "difference": diff,
        "type": "gain" if diff > 0 else ("loss" if diff < 0 else "none"),
    }


# ---------------------------------------------------------------------------
# Frappe-bound helpers
# ---------------------------------------------------------------------------
def refresh_rates_if_enabled() -> None:
    """Scheduler entry: refresh Currency Exchange records from NRB."""
    settings = _settings()
    if not settings.get("auto_fx_refresh"):
        return
    refresh_rates()


def refresh_rates(url: str | None = None) -> list[dict]:
    """Fetch NRB rates and upsert ``Currency Exchange`` rows for today."""
    import frappe
    import frappe.utils

    settings = _settings()
    endpoint = url or settings.get("nrb_api_url")
    if not endpoint:
        return []

    import requests

    resp = requests.get(endpoint, timeout=30)
    resp.raise_for_status()
    rates = parse_nrb_payload(resp.json())
    if not rates:
        return []

    today = frappe.utils.today()
    company_currency = _company_currency()
    upserted = []
    for symbol in frappe.get_all("Currency", pluck="name"):
        if symbol == company_currency:
            continue
        rate = pick_rate(rates, symbol, "buy")
        if not rate:
            continue
        exists = frappe.db.exists(
            "Currency Exchange",
            {
                "from_currency": symbol,
                "to_currency": company_currency,
                "date": today,
                "exchange_rate": rate,
            },
        )
        if not exists:
            frappe.get_doc(
                {
                    "doctype": "Currency Exchange",
                    "from_currency": symbol,
                    "to_currency": company_currency,
                    "date": today,
                    "exchange_rate": rate,
                    "for_buying": 1,
                    "for_selling": 1,
                }
            ).insert(ignore_permissions=True)
            upserted.append({"currency": symbol, "rate": rate})
    frappe.db.commit()
    return upserted


def get_rate(currency: str, on: date | str | None = None) -> float | None:
    """Latest Currency Exchange rate <= ``on`` (default today)."""
    import frappe
    import frappe.utils

    if currency == _company_currency():
        return 1.0
    on = on or frappe.utils.today()
    return frappe.db.get_value(
        "Currency Exchange",
        {
            "from_currency": currency,
            "to_currency": _company_currency(),
            "date": ("<=", on),
        },
        "exchange_rate",
        order_by="date desc",
    )


def _settings() -> dict:
    try:
        from nepal_compliance.setup.install import get_settings

        return get_settings().as_dict()
    except Exception:
        return {}


def _company_currency() -> str:
    import frappe

    try:
        company = frappe.defaults.get_global_default("company")
        if company:
            return frappe.db.get_value("Company", company, "default_currency") or "NPR"
    except Exception:
        pass
    return "NPR"
