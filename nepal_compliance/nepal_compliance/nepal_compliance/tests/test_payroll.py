# SPDX-License-Identifier: GPL-3.0-or-later
"""Payroll compliance tests (bench site): filing status + tax on salary slips.

Run:  bench --site <test-site> run-tests --app nepal_compliance
"""

from __future__ import annotations

import frappe
import frappe.tests.utils

from nepal_compliance.utils.payroll import tax as tax_engine


class TestPayrollCompliance(frappe.tests.utils.FrappeTestCase):
    def test_filing_status_resolution(self):
        self.assertEqual(tax_engine.resolve_filing_status("Married", False), "household")
        self.assertEqual(tax_engine.resolve_filing_status("Married", True), "individual")
        self.assertEqual(tax_engine.resolve_filing_status("Unmarried", False), "individual")
        self.assertEqual(tax_engine.resolve_filing_status(None, False), "individual")
        self.assertEqual(tax_engine.resolve_filing_status("married", False), "household")

    def test_slab_goldens_fy_2082_83(self):
        # unmarried / individual
        cases_i = [
            (500_000, 5_000.0),
            (700_000, 25_000.0),
            (1_000_000, 85_000.0),
            (2_000_000, 385_000.0),
            (3_000_000, 745_000.0),
        ]
        for income, expected in cases_i:
            self.assertAlmostEqual(
                tax_engine.compute_tax(income, "individual", "2082/83"),
                expected,
                places=2,
                msg=f"individual tax for {income}",
            )
        # married / household
        cases_h = [
            (600_000, 6_000.0),
            (2_100_000, 386_000.0),
            (3_000_000, 710_000.0),
        ]
        for income, expected in cases_h:
            self.assertAlmostEqual(
                tax_engine.compute_tax(income, "household", "2082/83"),
                expected,
                places=2,
                msg=f"household tax for {income}",
            )

    def test_employee_mandatory_fields(self):
        from nepal_compliance.setup.install import get_settings
        from nepal_compliance.utils.payroll.employee import validate_nepal_fields

        settings = get_settings()
        settings.db_set("require_employee_nepal_fields", 1)

        doc = frappe.get_doc(
            {
                "doctype": "Employee",
                "first_name": "NC Payroll Test",
                "status": "Active",
                "date_of_joining": "2025-07-17",
            }
        )
        with self.assertRaises(frappe.ValidationError):
            validate_nepal_fields(doc)

        doc.custom_citizenship_number = "12-01-70-12345"
        doc.custom_pan_number = "987654321"
        validate_nepal_fields(doc)
        self.assertEqual(doc.custom_date_of_joining_bs, "2082-04-01")

        settings.db_set("require_employee_nepal_fields", 0)

    def test_bs_dates_auto_filled_on_employee(self):
        from nepal_compliance.utils.payroll.employee import validate_nepal_fields

        doc = frappe.get_doc(
            {
                "doctype": "Employee",
                "first_name": "NC BS Fields",
                "status": "Active",
                "date_of_birth": "1990-04-14",
                "date_of_joining": "2025-04-14",
            }
        )
        validate_nepal_fields(doc)
        self.assertEqual(doc.custom_nepali_dob, "2047-01-01")
        self.assertEqual(doc.custom_date_of_joining_bs, "2082-01-01")
