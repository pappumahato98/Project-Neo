# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for the VAT engine: rounding, line classification, invoice
summarisation and the VAT return summary.

Nepal VAT is 13%; money is rounded half-up to paisa (2 decimals).
"""

import unittest

from nepal_compliance.utils.accounting import vat


class TestRoundNPR(unittest.TestCase):
    def test_half_up_not_bankers(self):
        self.assertEqual(vat.round_npr(2.675), 2.68)

    def test_plain_value(self):
        self.assertEqual(vat.round_npr(123.456), 123.46)

    def test_negative_half_up(self):
        self.assertEqual(vat.round_npr(-2.675), -2.68)

    def test_already_round(self):
        self.assertEqual(vat.round_npr(10.0), 10.0)


class TestVATAmountFor(unittest.TestCase):
    def test_thirteen_percent_of_1000(self):
        self.assertEqual(vat.vat_amount_for(1000), 130.0)

    def test_rounding_to_paisa(self):
        # 999.99 * 0.13 = 129.9987 -> 130.00.
        self.assertEqual(vat.vat_amount_for(999.99), 130.0)

    def test_custom_rate(self):
        self.assertEqual(vat.vat_amount_for(1000, rate=0.0), 0.0)

    def test_zero(self):
        self.assertEqual(vat.vat_amount_for(0), 0.0)


class TestClassifyLineSales(unittest.TestCase):
    def test_taxable_local_sale(self):
        self.assertEqual(vat.classify_line({"tax_rate": 0.13}), "taxable")

    def test_exempt_local_sale(self):
        self.assertEqual(vat.classify_line({"tax_rate": 0}), "exempt")

    def test_percent_form_item_tax_rate(self):
        # ERPNext item tax templates store "13" (percent), not 0.13.
        self.assertEqual(vat.classify_line({"item_tax_rate": "13"}), "taxable")

    def test_export_sale_to_foreign_party(self):
        self.assertEqual(vat.classify_line({"tax_rate": 0.13}, "India"), "export")

    def test_missing_rate_defaults_to_exempt(self):
        self.assertEqual(vat.classify_line({}), "exempt")

    def test_none_rate_is_exempt(self):
        self.assertEqual(vat.classify_line({"tax_rate": None}), "exempt")

    def test_country_case_insensitive(self):
        self.assertEqual(vat.classify_line({"tax_rate": 0.13}, "nepal"), "taxable")
        self.assertEqual(vat.classify_line({"tax_rate": 0.13}, "NEPAL"), "taxable")


class TestClassifyLinePurchases(unittest.TestCase):
    def test_import_from_foreign_supplier(self):
        self.assertEqual(
            vat.classify_line({"tax_rate": 0.13}, "India", is_purchase=True), "import"
        )

    def test_capital_goods_purchase(self):
        self.assertEqual(
            vat.classify_line(
                {"tax_rate": 0.13}, "Nepal",
                is_purchase=True, is_fixed_asset_expense=True,
            ),
            "capital_goods",
        )

    def test_exempt_local_purchase(self):
        self.assertEqual(
            vat.classify_line({"tax_rate": 0}, "Nepal", is_purchase=True), "exempt"
        )

    def test_taxable_local_purchase(self):
        self.assertEqual(
            vat.classify_line({"tax_rate": 0.13}, "Nepal", is_purchase=True), "taxable"
        )

    def test_import_takes_precedence_over_capital(self):
        # A fixed-asset import is an import (VAT paid at customs).
        self.assertEqual(
            vat.classify_line(
                {"tax_rate": 0.13}, "China",
                is_purchase=True, is_fixed_asset_expense=True,
            ),
            "import",
        )


class TestSummarizeInvoice(unittest.TestCase):
    def test_mixed_taxable_and_exempt(self):
        lines = [
            {"net_amount": 950, "tax_rate": 0.13},
            {"net_amount": 200, "tax_rate": 0},
        ]
        summary = vat.summarize_invoice(lines, vat_amount=123.5)
        self.assertEqual(summary["taxable"], 950.0)
        self.assertEqual(summary["exempt"], 200.0)
        self.assertEqual(summary["vat"], 123.5)
        self.assertEqual(summary["total"], 1150.0)
        self.assertEqual(summary["export"], 0.0)

    def test_export_invoice(self):
        lines = [{"net_amount": 500, "tax_rate": 0.13}]
        summary = vat.summarize_invoice(lines, vat_amount=65, party_country="China")
        self.assertEqual(summary["export"], 500.0)
        self.assertEqual(summary["taxable"], 0.0)
        self.assertEqual(summary["exempt"], 0.0)
        self.assertEqual(summary["vat"], 65.0)
        self.assertEqual(summary["total"], 500.0)

    def test_empty_invoice(self):
        summary = vat.summarize_invoice([], vat_amount=0)
        self.assertEqual(
            summary,
            {
                "taxable": 0.0,
                "exempt": 0.0,
                "export": 0.0,
                "capital_goods": 0.0,
                "import": 0.0,
                "vat": 0.0,
                "total": 0.0,
            },
        )

    def test_purchase_buckets(self):
        lines = [
            {"net_amount": 300, "tax_rate": 0.13, "is_fixed_asset": True},
            {"net_amount": 100, "tax_rate": 0},
        ]
        summary = vat.summarize_invoice(
            lines, vat_amount=39, is_purchase=True
        )
        self.assertEqual(summary["capital_goods"], 300.0)
        self.assertEqual(summary["exempt"], 100.0)
        self.assertEqual(summary["vat"], 39.0)

    def test_amounts_rounded_to_paisa(self):
        lines = [{"net_amount": 10.555, "tax_rate": 0.13}]
        summary = vat.summarize_invoice(lines)
        self.assertEqual(summary["taxable"], 10.56)


class TestVATReturnSummary(unittest.TestCase):
    def test_payable_when_output_exceeds_input(self):
        sales = [{"taxable": 1000, "vat": 130, "exempt": 50, "export": 200}]
        purchases = [{"taxable": 500, "vat": 65, "import": 100, "capital_goods": 0}]
        summary = vat.vat_return_summary(sales, purchases)
        self.assertEqual(summary["sales_vat"], 130.0)
        self.assertEqual(summary["purchase_vat"], 65.0)
        self.assertEqual(summary["vat_payable"], 65.0)
        self.assertEqual(summary["credit_carried"], 0.0)
        self.assertEqual(summary["sales_taxable"], 1000.0)
        self.assertEqual(summary["sales_exempt"], 50.0)
        self.assertEqual(summary["sales_export"], 200.0)
        self.assertEqual(summary["purchase_taxable"], 500.0)
        self.assertEqual(summary["purchase_import"], 100.0)
        self.assertEqual(summary["purchase_capital"], 0.0)

    def test_credit_carried_when_input_exceeds_output(self):
        sales = [{"taxable": 100, "vat": 13, "exempt": 0, "export": 0}]
        purchases = [{"taxable": 500, "vat": 65, "import": 0, "capital_goods": 0}]
        summary = vat.vat_return_summary(sales, purchases)
        self.assertEqual(summary["vat_payable"], 0.0)
        self.assertEqual(summary["credit_carried"], 52.0)

    def test_zero_rows(self):
        summary = vat.vat_return_summary([], [])
        self.assertEqual(summary["vat_payable"], 0.0)
        self.assertEqual(summary["credit_carried"], 0.0)
        self.assertEqual(summary["sales_vat"], 0.0)

    def test_multiple_rows_aggregate(self):
        sales = [
            {"taxable": 1000, "vat": 130, "exempt": 0, "export": 0},
            {"taxable": 500, "vat": 65, "exempt": 25, "export": 100},
        ]
        purchases = [
            {"taxable": 200, "vat": 26, "import": 0, "capital_goods": 50},
            {"taxable": 100, "vat": 13, "import": 40, "capital_goods": 0},
        ]
        summary = vat.vat_return_summary(sales, purchases)
        self.assertEqual(summary["sales_taxable"], 1500.0)
        self.assertEqual(summary["sales_vat"], 195.0)
        self.assertEqual(summary["sales_export"], 100.0)
        self.assertEqual(summary["purchase_vat"], 39.0)
        self.assertEqual(summary["purchase_import"], 40.0)
        self.assertEqual(summary["purchase_capital"], 50.0)
        self.assertEqual(summary["vat_payable"], 156.0)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
