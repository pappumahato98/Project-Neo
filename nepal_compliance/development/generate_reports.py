"""Generate the 15 Nepal compliance script reports from a single spec table.

Each report folder gets __init__.py, <name>.json and <name>.py. Re-run after
changing the spec; the shared engines live in utils/accounting/registers.py.
"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPORTS = HERE.parent / "nepal_compliance" / "nepal_compliance" / "report"

ACCOUNTS_ROLES = [
    {"role": "Accounts User"},
    {"role": "Accounts Manager"},
    {"role": "System Manager"},
    {"role": "Nepal Compliance Manager"},
    {"role": "Nepal Compliance Auditor"},
]
HR_ROLES = [
    {"role": "HR User"},
    {"role": "HR Manager"},
    {"role": "System Manager"},
    {"role": "Nepal Compliance Manager"},
]
AUDIT_ROLES = [
    {"role": "System Manager"},
    {"role": "Nepal Compliance Manager"},
    {"role": "Nepal Compliance Auditor"},
]

F_COMPANY = {"fieldname": "company", "label": "Company", "fieldtype": "Link",
             "options": "Company", "default": "", "mandatory": 1, "wildcard_filter": 0}
F_FROM_BS = {"fieldname": "from_bs", "label": "From (BS date)", "fieldtype": "Data",
             "default": "", "mandatory": 0, "wildcard_filter": 0,
             "description": "Bikram Sambat date, e.g. 2082-04-01"}
F_TO_BS = {"fieldname": "to_bs", "label": "To (BS date)", "fieldtype": "Data",
           "default": "", "mandatory": 0, "wildcard_filter": 0,
           "description": "Bikram Sambat date, e.g. 2083-03-32"}
F_FY = {"fieldname": "fiscal_year", "label": "Fiscal Year (BS)", "fieldtype": "Data",
        "default": "", "mandatory": 0, "wildcard_filter": 0,
        "description": "Nepali fiscal year, e.g. 2082/83"}
F_MONTH = {"fieldname": "month_bs", "label": "Month (BS)", "fieldtype": "Select",
           "options": ("\nBaishakh\nJestha\nAshadh\nShrawan\nBhadra\nAshwin\n"
                       "Kartik\nMangsir\nPoush\nMagh\nFalgun\nChaitra"),
           "default": "", "mandatory": 0, "wildcard_filter": 0}
F_AS_OF = {"fieldname": "as_of_bs", "label": "As of (BS date)", "fieldtype": "Data",
           "default": "", "mandatory": 1, "wildcard_filter": 0,
           "description": "Bikram Sambat date, e.g. 2082-08-15"}
F_PARTY_TYPE = {"fieldname": "party_type", "label": "Party Type", "fieldtype": "Select",
                "options": "\nCustomer\nSupplier", "default": "", "mandatory": 0,
                "wildcard_filter": 0}
F_PARTY = {"fieldname": "party", "label": "Party", "fieldtype": "Dynamic Link",
           "options": "party_type", "default": "", "mandatory": 0, "wildcard_filter": 0}
F_USER = {"fieldname": "user", "label": "User", "fieldtype": "Link", "options": "User",
          "default": "", "mandatory": 0, "wildcard_filter": 0}
F_DOCTYPE = {"fieldname": "doctype_filter", "label": "DocType", "fieldtype": "Data",
             "default": "", "mandatory": 0, "wildcard_filter": 0}
F_ITEM = {"fieldname": "item_code", "label": "Item", "fieldtype": "Link",
          "options": "Item", "default": "", "mandatory": 0, "wildcard_filter": 0}
F_WAREHOUSE = {"fieldname": "warehouse", "label": "Warehouse", "fieldtype": "Link",
               "options": "Warehouse", "default": "", "mandatory": 0, "wildcard_filter": 0}
F_QUERY_TEXT = {"fieldname": "query_text", "label": "Query contains", "fieldtype": "Data",
                "default": "", "mandatory": 0, "wildcard_filter": 0}

REPORTS_SPEC = [
    # (folder, title, ref_doctype, function, add_total_row, roles, filters, description)
    ("sales_vat_register", "Sales VAT Register", "Sales Invoice",
     "sales_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Sales invoices with taxable/exempt/export split and VAT, filterable by Bikram Sambat dates or fiscal year."),
    ("sales_return_vat_register", "Sales Return VAT Register", "Sales Invoice",
     "sales_return_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Credit notes (sales returns) with VAT detail."),
    ("purchase_vat_register", "Purchase VAT Register", "Purchase Invoice",
     "purchase_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Purchase invoices with local/import/capital-goods split and VAT credit."),
    ("purchase_return_vat_register", "Purchase Return VAT Register", "Purchase Invoice",
     "purchase_return_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Debit notes (purchase returns) with VAT detail."),
    ("party_wise_sales_register", "Party Wise Sales Register", "Sales Invoice",
     "party_wise_sales_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Sales aggregated per customer with PAN."),
    ("party_wise_purchase_register", "Party Wise Purchase Register", "Purchase Invoice",
     "party_wise_purchase_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Purchases aggregated per supplier with PAN."),
    ("monthly_sales_register", "Monthly Sales Register", "Sales Invoice",
     "monthly_sales_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FY, F_FROM_BS, F_TO_BS],
     "Sales aggregated by Nepali (Bikram Sambat) month."),
    ("monthly_purchase_register", "Monthly Purchase Register", "Purchase Invoice",
     "monthly_purchase_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FY, F_FROM_BS, F_TO_BS],
     "Purchases aggregated by Nepali (Bikram Sambat) month."),
    ("landing_cost_report", "Landing Cost Report", "Purchase Invoice",
     "landing_cost_report", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Landed cost vouchers: item-wise basic amount, landed charges and unit landed cost."),
    ("materialized_report", "Materialized Report", "Stock Entry",
     "materialized_report", 0, ACCOUNTS_ROLES,
     [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY, F_ITEM, F_WAREHOUSE],
     "Stock materialization: opening, receipts, issues, stock-entry movements and closing per item/warehouse."),
    ("vat_return_report", "VAT Return Report", "Sales Invoice",
     "vat_return_report", 0, ACCOUNTS_ROLES, [F_COMPANY, F_FY, F_MONTH],
     "VAT return summary (output tax, input credit, net payable) for a fiscal year or BS month."),
    ("balance_confirmation", "Balance Confirmation", "Customer",
     "balance_confirmation", 1, ACCOUNTS_ROLES,
     [F_COMPANY, F_AS_OF, F_PARTY_TYPE, F_PARTY],
     "Party balances (GL) as of a Bikram Sambat date, for confirmation letters."),
    ("sales_cancellation_register", "Sales Cancellation Register", "Sales Invoice",
     "sales_cancellation_register", 1, ACCOUNTS_ROLES, [F_COMPANY, F_FROM_BS, F_TO_BS, F_FY],
     "Cancelled invoices with reason, cancellation user and CBMS cancellation status - the IRD audit trail."),
    ("audit_trail_report", "Audit Trail Report", "Version",
     "audit_trail_report", 0, AUDIT_ROLES, [F_FROM_BS, F_TO_BS, F_USER, F_DOCTYPE],
     "User activity trail: document changes, comments, views, logins and CBMS submissions."),
    ("sql_query_audit_log", "SQL Query Audit Log", "SQL Query Log",
     "sql_query_audit_report", 0, AUDIT_ROLES, [F_FROM_BS, F_TO_BS, F_USER, F_QUERY_TEXT],
     "Sampled SQL statements executed through frappe.db.sql (enable in Nepal Compliance Settings)."),
]

JSON_TMPL = """{{
 "add_total_row": {add_total_row},
 "columns": [],
 "creation": "2025-01-01 00:00:00.000000",
 "disabled": 0,
 "docstatus": 0,
 "doctype": "Report",
 "filters": {filters},
 "idx": 0,
 "is_standard": "Yes",
 "letterhead": null,
 "modified": "2025-01-01 00:00:00.000000",
 "modified_by": "Administrator",
 "module": "Nepal Compliance",
 "name": "{title}",
 "owner": "Administrator",
 "prepared_report": 0,
 "ref_doctype": "{ref_doctype}",
 "report_name": "{title}",
 "report_type": "Script Report",
 "roles": {roles}
}}
"""

PY_TMPL = '''# SPDX-License-Identifier: GPL-3.0-or-later
"""{title} (script report).

{description}

Engine: ``nepal_compliance.utils.accounting.registers.{function}``.
"""

from __future__ import annotations

from frappe import _


def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import {function}

    return {function}(filters or {{}})
'''


def main() -> None:
    REPORTS.mkdir(parents=True, exist_ok=True)
    for folder, title, ref, fn, total_row, roles, filters, desc in REPORTS_SPEC:
        target = REPORTS / folder
        target.mkdir(parents=True, exist_ok=True)
        (target / "__init__.py").write_text("", encoding="utf-8")
        (target / f"{folder}.json").write_text(
            JSON_TMPL.format(
                add_total_row=total_row,
                filters=json.dumps(filters, indent=1),
                title=title,
                ref_doctype=ref,
                roles=json.dumps(roles, indent=1),
            ),
            encoding="utf-8",
        )
        (target / f"{folder}.py").write_text(
            PY_TMPL.format(title=title, description=desc, function=fn),
            encoding="utf-8",
        )
        print(f"wrote {target}")
    print(f"\n{len(REPORTS_SPEC)} reports generated")


if __name__ == "__main__":
    main()
