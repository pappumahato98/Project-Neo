# SPDX-License-Identifier: GPL-3.0-or-later
"""Shared engines for the 15 Nepal compliance script reports.

Every report function returns ``(columns, data)`` in Frappe script-report
format. Period filters are expressed in Bikram Sambat (``from_bs`` /
``to_bs``) or via a fiscal-year label (``fiscal_year`` = e.g. ``2082/83``,
optionally narrowed with ``month_bs``), and converted to Gregorian bounds
for the underlying ERPNext queries.

VAT classification uses Account.custom_tax_type == 'VAT' (set on your VAT
accounts) plus customer/supplier country for exports and imports, and
Account.account_type == 'Fixed Asset' for capital-goods purchases.
"""

from __future__ import annotations

import json
from datetime import date

import frappe
from frappe import _

from nepal_compliance.utils.fiscal_year import (
    bs_month_bounds_in_fy,
    fy_bounds_ad,
    fy_label_for_ad,
    month_name_to_number,
    normalize_fy_label,
)
from nepal_compliance.utils.nepali_date import NepaliDate


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def col(label: str, fieldname: str, fieldtype: str = "Data", width: int = 120,
        options: str | None = None) -> dict:
    c = {"label": _(label), "fieldname": fieldname, "fieldtype": fieldtype, "width": width}
    if options:
        c["options"] = options
    return c


def money_col(label: str, fieldname: str, width: int = 130) -> dict:
    return col(label, fieldname, "Currency", width, options="NPR")


def parse_period(filters: dict) -> tuple[str | None, date, date, str]:
    """(company, from_ad, to_ad, fy_label) from BS/AD filter values."""
    filters = filters or {}
    company = filters.get("company")

    from_bs, to_bs = filters.get("from_bs"), filters.get("to_bs")
    fy_label = filters.get("fiscal_year")

    if from_bs and to_bs:
        start = NepaliDate.parse(from_bs).to_ad()
        end = NepaliDate.parse(to_bs).to_ad()
        fy_label = fy_label or fy_label_for_ad(start)
    elif fy_label:
        fy_label = normalize_fy_label(fy_label)
        if filters.get("month_bs"):
            month = month_name_to_number(str(filters["month_bs"]))
            m_start, m_end = bs_month_bounds_in_fy(fy_label, month)
            start, end = m_start.to_ad(), m_end.to_ad()
        else:
            start, end = fy_bounds_ad(fy_label)
    else:
        fy_label = fy_label_for_ad(date.today())
        start, end = fy_bounds_ad(fy_label)

    if start > end:
        frappe.throw(_("From date must not be after To date"))
    return company, start, end, normalize_fy_label(fy_label)


def _bs(ad_date) -> str:
    return NepaliDate.from_ad(ad_date).isoformat() if ad_date else ""


def _vat_accounts(company: str) -> set[str]:
    rows = frappe.db.get_all(
        "Account",
        filters={"company": company, "custom_tax_type": "VAT", "is_group": 0},
        pluck="name",
    )
    return set(rows)


def _foreign_parties(party_type: str) -> set[str]:
    """Parties whose address country is not Nepal (exports/imports)."""
    rows = frappe.db.sql(
        """
        select distinct dl.link_name
        from `tabDynamic Link` dl
        join `tabAddress` a on a.name = dl.parent
        where dl.parenttype = 'Address' and dl.link_doctype = %(party_type)s
          and ifnull(a.country, 'Nepal') not in ('Nepal', '')
        """,
        {"party_type": party_type},
        as_dict=True,
    )
    return {r.link_name for r in rows}


def _fixed_asset_accounts(company: str) -> set[str]:
    return set(
        frappe.db.get_all(
            "Account",
            filters={"company": company, "account_type": "Fixed Asset", "is_group": 0},
            pluck="name",
        )
    )


def _chunked(names: list[str], size: int = 200):
    for i in range(0, len(names), size):
        yield names[i : i + size]


def _invoice_rows(
    company: str,
    start: date,
    end: date,
    book: str,
    is_return: bool | None = None,
) -> list[dict]:
    """Uniform register rows for Sales/Purchase Invoices with VAT split."""
    if book == "sales":
        invoice_table, item_table, tax_table, party_field, party_doctype = (
            "Sales Invoice", "Sales Invoice Item", "Sales Taxes and Charges",
            "customer", "Customer",
        )
        foreign = _foreign_parties("Customer")
    else:
        invoice_table, item_table, tax_table, party_field, party_doctype = (
            "Purchase Invoice", "Purchase Invoice Item", "Purchase Taxes and Charges",
            "supplier", "Supplier",
        )
        foreign = _foreign_parties("Supplier")

    vat_accounts = _vat_accounts(company)
    asset_accounts = _fixed_asset_accounts(company)

    conditions = ["company = %(company)s", "docstatus = 1",
                  "posting_date between %(start)s and %(end)s"]
    if is_return is not None:
        conditions.append("is_return = %(is_return)s")
    where = " and ".join(conditions)

    invoices = frappe.db.sql(
        f"""
        select name, posting_date, {party_field} as party, {party_field}_name as party_name,
               base_net_total, base_total_taxes_and_charges, base_grand_total,
               custom_cbms_status, owner, creation, modified, modified_by
        from `tab{invoice_table}`
        where {where}
        order by posting_date, name
        """,
        {"company": company, "start": start, "end": end, "is_return": bool(is_return)},
        as_dict=True,
    )
    if not invoices:
        return []

    names = [r.name for r in invoices]
    pans = {
        r.name: (r.custom_pan_number or r.tax_id or "")
        for r in frappe.get_all(
            party_doctype, filters={"name": ("in", names)},
            fields=["name", "custom_pan_number", "tax_id"],
        )
    }

    # VAT amounts per invoice from the tax table
    vat_map: dict[str, float] = {n: 0.0 for n in names}
    for chunk in _chunked(names):
        for r in frappe.db.sql(
            f"""
            select parent, sum(base_tax_amount) as vat
            from `tab{tax_table}`
            where parenttype = %(ptype)s and docstatus = 1
              and account_head in %(accounts)s and parent in %(names)s
            group by parent
            """,
            {"ptype": invoice_table, "accounts": tuple(vat_accounts) or ("__none__",),
             "names": tuple(chunk)},
            as_dict=True,
        ):
            vat_map[r.parent] = r.vat or 0.0

    # line-level taxable / exempt / capital split
    lines: dict[str, list[dict]] = {n: [] for n in names}
    for chunk in _chunked(names):
        fields = ["parent", "base_net_amount as net_amount", "item_tax_rate", "expense_account"]
        for r in frappe.db.sql(
            f"""
            select {', '.join(fields)}
            from `tab{item_table}`
            where docstatus = 1 and parent in %(names)s
            """,
            {"names": tuple(chunk)},
            as_dict=True,
        ):
            lines[r.parent].append(r)

    rows: list[dict] = []
    for inv in invoices:
        taxable = exempt = capital = 0.0
        is_foreign = inv.party in foreign
        for line in lines.get(inv.name, []):
            amount = float(line.net_amount or 0)
            rate_map = {}
            if line.item_tax_rate:
                try:
                    rate_map = json.loads(line.item_tax_rate)
                except (TypeError, ValueError):
                    rate_map = {}
            has_vat = any(acc in vat_accounts for acc in rate_map)
            if book == "purchase" and line.expense_account in asset_accounts:
                capital += amount
            elif has_vat:
                taxable += amount
            else:
                exempt += amount
        vat = float(vat_map.get(inv.name, 0.0) or 0.0)
        row = {
            "invoice_no": inv.name,
            "posting_date": inv.posting_date,
            "posting_date_bs": _bs(inv.posting_date),
            "party": inv.party,
            "party_name": inv.party_name,
            "pan": pans.get(inv.party, ""),
            "taxable": round(taxable, 2),
            "exempt": round(exempt, 2),
            "vat": round(vat, 2),
            "total": round(float(inv.base_grand_total or 0), 2),
            "cbms_status": inv.custom_cbms_status or "",
            "export": 0.0,
            "import": 0.0,
            "capital": round(capital, 2),
        }
        if is_foreign and book == "sales":
            row["export"] = round(taxable + exempt, 2)
            row["taxable"] = 0.0
            row["exempt"] = 0.0
            row["vat"] = 0.0
        if is_foreign and book == "purchase":
            row["import"] = round(taxable, 2)
            row["taxable"] = 0.0
            row["vat"] = 0.0
        rows.append(row)
    return rows


def _register_columns(book: str) -> list[dict]:
    columns = [
        col("Invoice No", "invoice_no", width=150),
        col("Date (AD)", "posting_date", "Date", 100),
        col("Date (BS)", "posting_date_bs", width=100),
        col("Party", "party_name", width=180),
        col("PAN", "pan", width=110),
    ]
    if book == "sales":
        columns += [
            money_col("Taxable (VATable)", "taxable"),
            money_col("Exempt", "exempt"),
            money_col("Export / Zero-rated", "export"),
        ]
    else:
        columns += [
            money_col("Taxable (Local)", "taxable"),
            money_col("Exempt", "exempt"),
            money_col("Import", "import"),
            money_col("Capital Goods", "capital"),
        ]
    columns += [money_col("VAT", "vat"), money_col("Total", "total"),
                col("CBMS", "cbms_status", width=90)]
    return columns


# ---------------------------------------------------------------------------
# 1-4: VAT registers
# ---------------------------------------------------------------------------
def sales_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    return _register_columns("sales"), _invoice_rows(company, start, end, "sales", is_return=False)


def sales_return_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = _invoice_rows(company, start, end, "sales", is_return=True)
    return _register_columns("sales"), rows


def purchase_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    return _register_columns("purchase"), _invoice_rows(company, start, end, "purchase", is_return=False)


def purchase_return_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    return _register_columns("purchase"), _invoice_rows(company, start, end, "purchase", is_return=True)


# ---------------------------------------------------------------------------
# 5-6: party-wise registers
# ---------------------------------------------------------------------------
def _party_wise(rows: list[dict], party_label: str) -> tuple[list[dict], list[dict]]:
    agg: dict[str, dict] = {}
    for r in rows:
        a = agg.setdefault(
            r["party"],
            {"party": r["party"], "party_name": r["party_name"], "pan": r["pan"],
             "invoices": 0, "taxable": 0.0, "exempt": 0.0, "export": 0.0,
             "import": 0.0, "capital": 0.0, "vat": 0.0, "total": 0.0},
        )
        a["invoices"] += 1
        for key in ("taxable", "exempt", "export", "import", "capital", "vat", "total"):
            a[key] = round(a[key] + (r.get(key) or 0.0), 2)
    columns = [
        col(party_label, "party_name", width=200),
        col("PAN", "pan", width=110),
        col("Invoices", "invoices", "Int", 90),
        money_col("Taxable", "taxable"),
        money_col("Exempt", "exempt"),
    ]
    if any(r.get("export") for r in rows):
        columns.append(money_col("Export", "export"))
    if any(r.get("import") for r in rows):
        columns.append(money_col("Import", "import"))
        columns.append(money_col("Capital Goods", "capital"))
    columns += [money_col("VAT", "vat"), money_col("Total", "total")]
    return columns, list(agg.values())


def party_wise_sales_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = _invoice_rows(company, start, end, "sales")
    return _party_wise(rows, "Customer")


def party_wise_purchase_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = _invoice_rows(company, start, end, "purchase")
    return _party_wise(rows, "Supplier")


# ---------------------------------------------------------------------------
# 7-8: monthly registers
# ---------------------------------------------------------------------------
def _monthly(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    agg: dict[str, dict] = {}
    for r in rows:
        nd = NepaliDate.from_ad(r["posting_date"])
        key = f"{nd.year}-{nd.month:02d}"
        a = agg.setdefault(
            key,
            {"bs_month": f"{nd.month_name()} {nd.year}", "invoices": 0,
             "taxable": 0.0, "exempt": 0.0, "export": 0.0, "import": 0.0,
             "capital": 0.0, "vat": 0.0, "total": 0.0},
        )
        a["invoices"] += 1
        for k in ("taxable", "exempt", "export", "import", "capital", "vat", "total"):
            a[k] = round(a[k] + (r.get(k) or 0.0), 2)
    columns = [
        col("Month (BS)", "bs_month", width=150),
        col("Invoices", "invoices", "Int", 90),
        money_col("Taxable", "taxable"),
        money_col("Exempt", "exempt"),
        money_col("Export", "export"),
        money_col("VAT", "vat"),
        money_col("Total", "total"),
    ]
    data = [agg[k] for k in sorted(agg)]
    return columns, data


def monthly_sales_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = _invoice_rows(company, start, end, "sales", is_return=False)
    return _monthly(rows)


def monthly_purchase_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = _invoice_rows(company, start, end, "purchase", is_return=False)
    return _monthly(rows)


# ---------------------------------------------------------------------------
# 9: landing cost report
# ---------------------------------------------------------------------------
def landing_cost_report(filters: dict):
    company, start, end, fy = parse_period(filters)
    vouchers = frappe.db.sql(
        """
        select name, posting_date from `tabLanded Cost Voucher`
        where company = %(company)s and docstatus = 1
          and posting_date between %(start)s and %(end)s
        order by posting_date
        """,
        {"company": company, "start": start, "end": end},
        as_dict=True,
    )
    if not vouchers:
        return [], []

    names = [v.name for v in vouchers]
    items = frappe.get_all(
        "Landed Cost Item",
        filters={"parent": ("in", names), "parenttype": "Landed Cost Voucher"},
        fields=["parent", "receipt_document_type", "receipt_document",
                "item_code", "qty", "amount", "applicable_charges"],
    )
    taxes = frappe.get_all(
        "Landed Cost Taxes",
        filters={"parent": ("in", names), "parenttype": "Landed Cost Voucher"},
        fields=["parent", "expense_account", "description", "amount"],
        order_by="idx",
    )
    taxes_by_parent: dict[str, list] = {}
    for t in taxes:
        taxes_by_parent.setdefault(t.parent, []).append(t)

    columns = [
        col("Voucher", "voucher", width=140),
        col("Date (AD)", "posting_date", "Date", 100),
        col("Date (BS)", "posting_date_bs", width=100),
        col("Receipt Document", "receipt_document", width=160),
        col("Item", "item_code", width=160),
        col("Qty", "qty", "Float", 90),
        money_col("Basic Amount", "basic_amount"),
        money_col("Landed Charges", "charges"),
        money_col("Landed Total", "landed_total"),
        money_col("Unit Landed Cost", "unit_landed"),
    ]
    data = []
    by_voucher = {v.name: v for v in vouchers}
    for item in items:
        v = by_voucher[item.parent]
        basic = float(item.amount or 0)
        charges = float(item.applicable_charges or 0)
        total = basic + charges
        qty = float(item.qty or 0)
        data.append(
            {
                "voucher": item.parent,
                "posting_date": v.posting_date,
                "posting_date_bs": _bs(v.posting_date),
                "receipt_document": f"{item.receipt_document_type}: {item.receipt_document}",
                "item_code": item.item_code,
                "qty": qty,
                "basic_amount": round(basic, 2),
                "charges": round(charges, 2),
                "landed_total": round(total, 2),
                "unit_landed": round(total / qty, 2) if qty else 0.0,
            }
        )
    return columns, data


# ---------------------------------------------------------------------------
# 10: materialized (stock) report
# ---------------------------------------------------------------------------
def materialized_report(filters: dict):
    company, start, end, fy = parse_period(filters)
    item_code = filters.get("item_code")
    warehouse = filters.get("warehouse")

    conds = ["company = %(company)s", "is_cancelled = 0"]
    params: dict = {"company": company, "start": start, "end": end}
    if item_code:
        conds.append("item_code = %(item_code)s")
        params["item_code"] = item_code
    if warehouse:
        conds.append("warehouse = %(warehouse)s")
        params["warehouse"] = warehouse
    where = " and ".join(conds)

    opening = frappe.db.sql(
        f"""
        select item_code, warehouse, sum(actual_qty) as qty, sum(stock_value_difference) as value
        from `tabStock Ledger Entry`
        where {where} and posting_date < %(start)s
        group by item_code, warehouse
        """,
        params,
        as_dict=True,
    )
    movements = frappe.db.sql(
        f"""
        select item_code, warehouse, voucher_type,
               sum(actual_qty) as qty, sum(stock_value_difference) as value
        from `tabStock Ledger Entry`
        where {where} and posting_date between %(start)s and %(end)s
        group by item_code, warehouse, voucher_type
        """,
        params,
        as_dict=True,
    )

    RECEIPT = {"Purchase Receipt", "Purchase Invoice"}
    ISSUE = {"Delivery Note", "Sales Invoice"}

    keys: set[tuple[str, str]] = set()
    agg: dict[tuple[str, str], dict] = {}
    for r in opening:
        key = (r.item_code, r.warehouse)
        keys.add(key)
        agg.setdefault(key, {"item_code": r.item_code, "warehouse": r.warehouse,
                             "opening_qty": 0.0, "opening_value": 0.0,
                             "received_qty": 0.0, "received_value": 0.0,
                             "issued_qty": 0.0, "issued_value": 0.0,
                             "entry_qty": 0.0, "entry_value": 0.0})
        agg[key]["opening_qty"] += float(r.qty or 0)
        agg[key]["opening_value"] += float(r.value or 0)
    for r in movements:
        key = (r.item_code, r.warehouse)
        keys.add(key)
        a = agg.setdefault(key, {"item_code": r.item_code, "warehouse": r.warehouse,
                                 "opening_qty": 0.0, "opening_value": 0.0,
                                 "received_qty": 0.0, "received_value": 0.0,
                                 "issued_qty": 0.0, "issued_value": 0.0,
                                 "entry_qty": 0.0, "entry_value": 0.0})
        qty, value = float(r.qty or 0), float(r.value or 0)
        if r.voucher_type in RECEIPT:
            a["received_qty"] += qty
            a["received_value"] += value
        elif r.voucher_type in ISSUE:
            a["issued_qty"] += qty
            a["issued_value"] += value
        else:
            a["entry_qty"] += qty
            a["entry_value"] += value

    columns = [
        col("Item", "item_code", width=160),
        col("Warehouse", "warehouse", width=160),
        col("Opening Qty", "opening_qty", "Float", 110),
        money_col("Opening Value", "opening_value"),
        col("Received Qty", "received_qty", "Float", 110),
        money_col("Received Value", "received_value"),
        col("Issued Qty", "issued_qty", "Float", 110),
        money_col("Issued Value", "issued_value"),
        col("Stock Entry (net) Qty", "entry_qty", "Float", 130),
        money_col("Stock Entry (net) Value", "entry_value"),
        col("Closing Qty", "closing_qty", "Float", 110),
        money_col("Closing Value", "closing_value"),
    ]
    data = []
    for key in sorted(keys):
        a = agg[key]
        a["closing_qty"] = round(
            a["opening_qty"] + a["received_qty"] - a["issued_qty"] + a["entry_qty"], 3)
        a["closing_value"] = round(
            a["opening_value"] + a["received_value"] - a["issued_value"] + a["entry_value"], 2)
        for k in ("opening_qty", "received_qty", "issued_qty", "entry_qty"):
            a[k] = round(a[k], 3)
        for k in ("opening_value", "received_value", "issued_value", "entry_value"):
            a[k] = round(a[k], 2)
        data.append(a)
    return columns, data


# ---------------------------------------------------------------------------
# 11: VAT return report
# ---------------------------------------------------------------------------
def vat_return_report(filters: dict):
    company, start, end, fy = parse_period(filters)
    sales = _invoice_rows(company, start, end, "sales", is_return=False)
    sales_returns = _invoice_rows(company, start, end, "sales", is_return=True)
    purchases = _invoice_rows(company, start, end, "purchase", is_return=False)
    purchase_returns = _invoice_rows(company, start, end, "purchase", is_return=True)

    def total(rows: list[dict], key: str) -> float:
        return round(sum(float(r.get(key) or 0.0) for r in rows), 2)

    buckets = {
        "sales_taxable": total(sales, "taxable"),
        "sales_exempt": total(sales, "exempt"),
        "sales_export": total(sales, "export"),
        "sales_vat": total(sales, "vat"),
        "sales_return_taxable": total(sales_returns, "taxable"),
        "sales_return_vat": total(sales_returns, "vat"),
        "purchase_taxable": total(purchases, "taxable"),
        "purchase_import": total(purchases, "import"),
        "purchase_capital": total(purchases, "capital"),
        "purchase_vat": total(purchases, "vat"),
        "purchase_return_vat": total(purchase_returns, "vat"),
    }
    output_tax = round(buckets["sales_vat"] - buckets["sales_return_vat"], 2)
    input_tax = round(buckets["purchase_vat"] - buckets["purchase_return_vat"], 2)
    net = round(output_tax - input_tax, 2)

    rows = [
        ("1", "Taxable sales (local)", buckets["sales_taxable"]),
        ("2", "Exempt sales", buckets["sales_exempt"]),
        ("3", "Exports / zero-rated sales", buckets["sales_export"]),
        ("4", "Sales returns (credit notes)", buckets["sales_return_taxable"]),
        ("5", "Output tax (VAT on sales, net of returns)", output_tax),
        ("6", "Taxable purchases (local)", buckets["purchase_taxable"]),
        ("7", "Imports (VAT at customs)", buckets["purchase_import"]),
        ("8", "Capital goods purchases", buckets["purchase_capital"]),
        ("9", "Input tax (VAT credit, net of returns)", input_tax),
        ("10", "Net VAT payable" if net >= 0 else "Net VAT payable (nil)", max(net, 0.0)),
        ("11", "VAT credit carried forward", max(-net, 0.0)),
    ]

    columns = [
        col("SN", "sn", width=50),
        col("Particulars", "particulars", width=320),
        money_col("Amount (NPR)", "amount", 160),
    ]
    data = [
        {"sn": sn, "particulars": label, "amount": amount} for sn, label, amount in rows
    ]
    return columns, data


# ---------------------------------------------------------------------------
# 12: balance confirmation
# ---------------------------------------------------------------------------
def balance_confirmation(filters: dict):
    filters = filters or {}
    company, start, end, fy = parse_period(filters)
    as_of_bs = filters.get("as_of_bs")
    as_of = (
        NepaliDate.parse(as_of_bs).to_ad() if as_of_bs else end
    )
    party_type = filters.get("party_type") or None
    party = filters.get("party") or None

    conds = ["company = %(company)s", "is_cancelled = 0", "posting_date <= %(as_of)s",
             "party_type in ('Customer', 'Supplier')"]
    params = {"company": company, "as_of": as_of}
    if party_type:
        conds.append("party_type = %(party_type)s")
        params["party_type"] = party_type
    if party:
        conds.append("party = %(party)s")
        params["party"] = party

    balances = frappe.db.sql(
        f"""
        select party, party_type, sum(debit) as debit, sum(credit) as credit,
               sum(debit - credit) as balance
        from `tabGL Entry`
        where {' and '.join(conds)}
        group by party, party_type
        having abs(sum(debit - credit)) > 0.009
        order by party_type, party
        """,
        params,
        as_dict=True,
    )
    names_by_type: dict[str, list[str]] = {"Customer": [], "Supplier": []}
    for b in balances:
        names_by_type.setdefault(b.party_type, []).append(b.party)
    party_names: dict[str, str] = {}
    pans: dict[str, str] = {}
    for ptype, pnames in names_by_type.items():
        if not pnames:
            continue
        for r in frappe.get_all(
            ptype, filters={"name": ("in", pnames)},
            fields=[
                ("customer_name" if ptype == "Customer" else "supplier_name") + " as display_name",
                "custom_pan_number",
                "name",
            ],
        ):
            party_names[r.name] = r.display_name
            pans[r.name] = r.custom_pan_number or ""

    columns = [
        col("Party Type", "party_type", width=100),
        col("Party", "party_name", width=200),
        col("Party ID", "party", width=140),
        col("PAN", "pan", width=110),
        money_col("Total Debit", "debit"),
        money_col("Total Credit", "credit"),
        money_col("Balance (Dr/(Cr))", "balance"),
        col("As of (BS)", "as_of_bs", width=110),
    ]
    data = [
        {
            "party_type": b.party_type,
            "party_name": party_names.get(b.party, b.party),
            "party": b.party,
            "pan": pans.get(b.party, ""),
            "debit": round(float(b.debit or 0), 2),
            "credit": round(float(b.credit or 0), 2),
            "balance": round(float(b.balance or 0), 2),
            "as_of_bs": _bs(as_of),
        }
        for b in balances
    ]
    return columns, data


# ---------------------------------------------------------------------------
# 13: sales cancellation register
# ---------------------------------------------------------------------------
def sales_cancellation_register(filters: dict):
    company, start, end, fy = parse_period(filters)
    rows = frappe.db.sql(
        """
        select name, posting_date, customer, customer_name, base_net_total,
               base_grand_total, custom_cancellation_reason, custom_cbms_status,
               modified, modified_by
        from `tabSales Invoice`
        where company = %(company)s and docstatus = 2
          and modified between %(start)s and %(end)s
        order by modified
        """,
        {"company": company, "start": f"{start} 00:00:00", "end": f"{end} 23:59:59"},
        as_dict=True,
    )
    columns = [
        col("Invoice No", "invoice_no", width=150),
        col("Invoice Date (AD)", "posting_date", "Date", 110),
        col("Invoice Date (BS)", "posting_date_bs", width=110),
        col("Cancelled On (AD)", "cancelled_on", "Datetime", 150),
        col("Cancelled On (BS)", "cancelled_on_bs", width=110),
        col("Cancelled By", "modified_by", width=160),
        col("Customer", "customer_name", width=180),
        money_col("Taxable Amount", "net_total"),
        money_col("Total (incl. VAT)", "grand_total"),
        col("Cancellation Reason", "reason", width=260),
        col("CBMS Cancellation", "cbms_status", width=110),
    ]
    data = [
        {
            "invoice_no": r.name,
            "posting_date": r.posting_date,
            "posting_date_bs": _bs(r.posting_date),
            "cancelled_on": r.modified,
            "cancelled_on_bs": _bs(r.modified.date()) if hasattr(r.modified, "date") else _bs(r.modified),
            "modified_by": r.modified_by,
            "customer_name": r.customer_name,
            "net_total": round(float(r.base_net_total or 0), 2),
            "grand_total": round(float(r.base_grand_total or 0), 2),
            "reason": r.custom_cancellation_reason or "",
            "cbms_status": r.custom_cbms_status or "",
        }
        for r in rows
    ]
    return columns, data


# ---------------------------------------------------------------------------
# 14: audit trail report
# ---------------------------------------------------------------------------
def audit_trail_report(filters: dict):
    filters = filters or {}
    company, start, end, fy = parse_period(filters)
    user = filters.get("user") or None
    doc_filter = (filters.get("doctype_filter") or "").strip()

    params = {"start": f"{start} 00:00:00", "end": f"{end} 23:59:59"}
    user_cond = ""
    if user:
        params["user"] = user
        user_cond = " and owner = %(user)s"

    queries = [
        f"""
        select 'Change (Version)' as action, ref_doctype as ref_type, doc_name as ref_name,
               owner as user, modified as timestamp, left(data, 300) as details, '' as ip
        from `tabVersion`
        where modified between %(start)s and %(end)s{user_cond}
        """,
        f"""
        select concat('Comment (', comment_type, ')') as action,
               reference_doctype as ref_type, reference_name as ref_name,
               owner as user, modified as timestamp, left(content, 300) as details, '' as ip
        from `tabComment`
        where modified between %(start)s and %(end)s{user_cond}
        """,
        """
        select 'Viewed' as action, document_type as ref_type, document_name as ref_name,
               viewed_by as user, modified as timestamp, '' as details, ifnull(ip_address, '') as ip
        from `tabView Log`
        where modified between %(start)s and %(end)s
        """
        + (" and viewed_by = %(user)s" if user else ""),
        """
        select 'Login' as action, '' as ref_type, '' as ref_name, user as user,
               login_time as timestamp, status as details, ifnull(ip_address, '') as ip
        from `tabLogin Log`
        where login_time between %(start)s and %(end)s
        """
        + (" and user = %(user)s" if user else ""),
        """
        select concat('CBMS ', bill_type, ' (', status, ')') as action,
               'Sales Invoice' as ref_type, sales_invoice as ref_name,
               owner as user, modified as timestamp, left(ifnull(error_text, ''), 300) as details, '' as ip
        from `tabCBMS Sync Log`
        where modified between %(start)s and %(end)s
        """
        + (" and owner = %(user)s" if user else ""),
    ]

    rows = []
    for q in queries:
        try:
            rows.extend(frappe.db.sql(q, params, as_dict=True))
        except Exception:
            continue  # a log table may not exist on very old sites
    rows.sort(key=lambda r: r.timestamp or "", reverse=True)
    if doc_filter:
        rows = [r for r in rows if (r.ref_type or "") == doc_filter]
    rows = rows[:1000]

    columns = [
        col("Timestamp", "timestamp", "Datetime", 160),
        col("User", "user", "Link", 140, options="User"),
        col("Action", "action", width=180),
        col("DocType", "ref_type", width=140),
        col("Document", "ref_name", width=180),
        col("Details", "details", width=320),
        col("IP", "ip", width=120),
    ]
    return columns, rows


# ---------------------------------------------------------------------------
# 15: SQL query audit log report
# ---------------------------------------------------------------------------
def sql_query_audit_report(filters: dict):
    filters = filters or {}
    company, start, end, fy = parse_period(filters)
    user = filters.get("user") or None
    query_text = (filters.get("query_text") or "").strip()

    conds = ["query_time between %(start)s and %(end)s"]
    params = {"start": f"{start} 00:00:00", "end": f"{end} 23:59:59"}
    if user:
        conds.append("user = %(user)s")
        params["user"] = user
    if query_text:
        conds.append("query like %(q)s")
        params["q"] = f"%{query_text}%"

    rows = frappe.db.sql(
        f"""
        select query, params, user, duration_ms, query_time
        from `tabSQL Query Log`
        where {' and '.join(conds)}
        order by query_time desc
        limit 500
        """,
        params,
        as_dict=True,
    )
    columns = [
        col("Query Time", "query_time", "Datetime", 160),
        col("User", "user", "Link", 140, options="User"),
        col("Duration (ms)", "duration_ms", "Float", 110),
        col("Query", "query", width=480),
        col("Parameters", "params", width=200),
    ]
    return columns, rows
