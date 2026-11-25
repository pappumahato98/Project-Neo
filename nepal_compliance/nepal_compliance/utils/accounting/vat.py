# SPDX-License-Identifier: GPL-3.0-or-later
"""VAT engine for Nepal (pure Python).

VAT is 13%. The classifier maps invoice lines to the buckets used by the
Nepali VAT return and the monthly/annual registers:

* ``taxable``       - local supply attracting 13% VAT
* ``exempt``        - exempt goods/services (no VAT, not creditable)
* ``export``        - exports / sales to foreign buyers (zero-rated)
* ``capital_goods`` - purchase of fixed-asset items (creditable, separate
  disclosure on the VAT return)
* ``import``        - purchases from foreign suppliers (VAT paid at customs)

Rounding: money is rounded half-up to 2 decimals (paisa).
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable, Literal

VAT_RATE = 0.13

Bucket = Literal["taxable", "exempt", "export", "capital_goods", "import"]

BUCKET_TAXABLE: Bucket = "taxable"
BUCKET_EXEMPT: Bucket = "exempt"
BUCKET_EXPORT: Bucket = "export"
BUCKET_CAPITAL: Bucket = "capital_goods"
BUCKET_IMPORT: Bucket = "import"


def round_npr(x: float) -> float:
    """Round to paisa (2 decimals), half-up."""
    return float(Decimal(str(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def classify_line(
    item: dict,
    party_country: str = "Nepal",
    is_purchase: bool = False,
    is_fixed_asset_expense: bool = False,
) -> Bucket:
    """Classify one invoice line.

    ``item`` keys used (all optional):
      ``tax_rate``       - effective VAT rate on the line (float 0..1 or None)
      ``item_tax_rate``  - raw rate (e.g. "13" percent) as alternative
    """
    rate = item.get("tax_rate")
    if rate is None and item.get("item_tax_rate") is not None:
        try:
            rate = float(item["item_tax_rate"])
            if rate > 1:  # percent form
                rate = rate / 100.0
        except (TypeError, ValueError):
            rate = None
    rate = float(rate or 0.0)

    foreign_party = (party_country or "Nepal").strip().lower() not in {"", "nepal", "nep"}

    if is_purchase:
        if foreign_party:
            return BUCKET_IMPORT
        if is_fixed_asset_expense:
            return BUCKET_CAPITAL
        if rate <= 0:
            return BUCKET_EXEMPT
        return BUCKET_TAXABLE

    # sales side
    if foreign_party:
        return BUCKET_EXPORT
    if rate <= 0:
        return BUCKET_EXEMPT
    return BUCKET_TAXABLE


def summarize_invoice(
    lines: Iterable[dict],
    vat_amount: float = 0.0,
    party_country: str = "Nepal",
    is_purchase: bool = False,
) -> dict:
    """Aggregate invoice lines into a VAT summary row.

    ``vat_amount`` is the total VAT charged on the invoice (from the tax
    table); it is attributed to taxable buckets only.
    """
    summary = {
        "taxable": 0.0,
        "exempt": 0.0,
        "export": 0.0,
        "capital_goods": 0.0,
        "import": 0.0,
        "vat": round_npr(vat_amount),
        "total": 0.0,
    }
    for line in lines:
        bucket = classify_line(line, party_country, is_purchase, line.get("is_fixed_asset", False))
        amount = round_npr(float(line.get("net_amount") or 0.0))
        summary[bucket] += amount
        summary["total"] += amount
    for key in ("taxable", "exempt", "export", "capital_goods", "import", "total"):
        summary[key] = round_npr(summary[key])
    return summary


def vat_return_summary(
    sales_rows: Iterable[dict], purchase_rows: Iterable[dict]
) -> dict:
    """Aggregate register rows (as produced by ``summarize_invoice``) into a
    VAT return summary following the Nepali VAT return structure.

    Returns positive ``vat_payable`` when output tax exceeds input credit,
    else ``credit_carried``.
    """
    out = {
        "sales_taxable": 0.0,
        "sales_vat": 0.0,
        "sales_exempt": 0.0,
        "sales_export": 0.0,
        "purchase_taxable": 0.0,
        "purchase_vat": 0.0,
        "purchase_import": 0.0,
        "purchase_capital": 0.0,
        "vat_payable": 0.0,
        "credit_carried": 0.0,
    }
    for row in sales_rows:
        out["sales_taxable"] += row.get("taxable", 0.0)
        out["sales_vat"] += row.get("vat", 0.0)
        out["sales_exempt"] += row.get("exempt", 0.0)
        out["sales_export"] += row.get("export", 0.0)
    for row in purchase_rows:
        out["purchase_taxable"] += row.get("taxable", 0.0)
        out["purchase_vat"] += row.get("vat", 0.0)
        out["purchase_import"] += row.get("import", 0.0)
        out["purchase_capital"] += row.get("capital_goods", 0.0)

    out["sales_taxable"] = round_npr(out["sales_taxable"])
    out["sales_vat"] = round_npr(out["sales_vat"])
    out["sales_exempt"] = round_npr(out["sales_exempt"])
    out["sales_export"] = round_npr(out["sales_export"])
    out["purchase_taxable"] = round_npr(out["purchase_taxable"])
    out["purchase_vat"] = round_npr(out["purchase_vat"])
    out["purchase_import"] = round_npr(out["purchase_import"])
    out["purchase_capital"] = round_npr(out["purchase_capital"])

    net = round_npr(out["sales_vat"] - out["purchase_vat"])
    if net >= 0:
        out["vat_payable"] = net
    else:
        out["credit_carried"] = abs(net)
    return out


def vat_amount_for(taxable_amount: float, rate: float = VAT_RATE) -> float:
    return round_npr(float(taxable_amount) * float(rate))
