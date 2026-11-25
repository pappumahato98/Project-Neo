# SPDX-License-Identifier: GPL-3.0-or-later
"""Report engine tests (bench site): registers, VAT return, balance confirmation.

Run:  bench --site <test-site> run-tests --app nepal_compliance
"""

from __future__ import annotations


import frappe
import frappe.tests.utils

from nepal_compliance.utils.accounting.registers import (
    balance_confirmation,
    monthly_sales_register,
    parse_period,
    sales_register,
    vat_return_report,
)
from nepal_compliance.utils.nepali_date import NepaliDate


class TestRegisters(frappe.tests.utils.FrappeTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.company = frappe.defaults.get_global_default("company")

    def test_parse_period_from_bs(self):
        company, start, end, fy = parse_period(
            {"company": self.company, "from_bs": "2082-04-01", "to_bs": "2082-04-32"}
        )
        self.assertEqual(str(start), "2025-07-17")
        self.assertEqual(str(end), "2025-08-17")
        self.assertEqual(fy, "2082/83")

    def test_parse_period_fy_only(self):
        company, start, end, fy = parse_period(
            {"company": self.company, "fiscal_year": "2081/82"}
        )
        self.assertEqual(str(start), "2024-07-16")
        self.assertEqual(str(end), "2025-07-16")

    def test_parse_period_fy_with_month(self):
        company, start, end, fy = parse_period(
            {"company": self.company, "fiscal_year": "2082/83", "month_bs": "Mangsir"}
        )
        # Mangsir 2082 (29 days): 2025-11-17 .. 2025-12-15
        self.assertEqual(str(start), "2025-11-17")
        self.assertEqual(str(end), "2025-12-15")

    def test_sales_register_columns(self):
        columns, data = sales_register(
            {
                "company": self.company,
                "fiscal_year": "2082/83",
            }
        )
        fieldnames = {c["fieldname"] for c in columns}
        self.assertIn("posting_date_bs", fieldnames)
        self.assertIn("taxable", fieldnames)
        self.assertIn("export", fieldnames)

    def test_vat_return_report_shape(self):
        columns, data = vat_return_report(
            {"company": self.company, "fiscal_year": "2082/83"}
        )
        particulars = {row.particulars for row in data}
        self.assertIn("Output tax (VAT on sales, net of returns)", particulars)
        self.assertIn("Input tax (VAT credit, net of returns)", particulars)
        by_sn = {row.sn: row for row in data}
        output_tax = by_sn["5"].amount
        input_tax = by_sn["9"].amount
        payable = by_sn["10"].amount
        carried = by_sn["11"].amount
        self.assertEqual(round(output_tax - input_tax, 2), round(payable - carried, 2))

    def test_balance_confirmation_as_of_bs(self):
        columns, data = balance_confirmation(
            {
                "company": self.company,
                "as_of_bs": NepaliDate.today().strftime("%Y-%m-%d"),
            }
        )
        # structure check: every row has a BS as-of date
        for row in data:
            self.assertRegex(row.as_of_bs, r"^\d{4}-\d{2}-\d{2}$")

    def test_monthly_register_groups_by_bs_month(self):
        columns, data = monthly_sales_register(
            {"company": self.company, "fiscal_year": "2082/83"}
        )
        for row in data:
            # e.g. "Shrawan 2082"
            self.assertRegex(row.bs_month, r"^(Baishakh|Jestha|Ashadh|Shrawan|Bhadra|"
                            r"Ashwin|Kartik|Mangsir|Poush|Magh|Falgun|Chaitra) \d{4}$")
