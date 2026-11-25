# SPDX-License-Identifier: GPL-3.0-or-later
"""End-to-end invoice workflow tests (run on a bench test site).

Covers the golden paths required by Nepali tax law:

1. strictly chronological invoice numbering (backdating blocked)
2. cancellation with mandatory reason + audit trail (never deleted)
3. print copy counter ("Copy N of Original")
4. CBMS sync log lifecycle (with a mocked transport)

Run:  bench --site <test-site> run-tests --app nepal_compliance
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from unittest.mock import patch

import frappe
import frappe.tests.utils

from nepal_compliance.utils.accounting.invoice_rules import print_copy_label
from nepal_compliance.utils.nepali_date import NepaliDate


class TestInvoiceWorkflow(frappe.tests.utils.FrappeTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.company = frappe.defaults.get_global_default("company")
        if not cls.company:
            frappe.throw("A default company is required for invoice workflow tests")
        cls.customer = cls._ensure_customer()
        cls.item = cls._ensure_item()
        cls._enable_settings()

    # -- fixtures ---------------------------------------------------------
    @staticmethod
    def _ensure_customer() -> str:
        name = "NC Test Customer"
        if not frappe.db.exists("Customer", name):
            frappe.get_doc(
                {
                    "doctype": "Customer",
                    "customer_name": name,
                    "customer_type": "Individual",
                    "custom_pan_number": "123456789",
                }
            ).insert(ignore_permissions=True)
        return name

    @staticmethod
    def _ensure_item() -> str:
        name = "NC Test Item"
        if not frappe.db.exists("Item", name):
            frappe.get_doc(
                {
                    "doctype": "Item",
                    "item_code": name,
                    "item_name": name,
                    "item_group": "All Item Groups",
                    "stock_uom": "Nos",
                    "is_stock_item": 0,
                }
            ).insert(ignore_permissions=True)
        return name

    @staticmethod
    def _enable_settings() -> None:
        from nepal_compliance.setup.install import get_settings

        settings = get_settings()
        settings.db_set("block_backdated_invoices", 1)
        settings.db_set("require_cancel_reason", 1)
        settings.db_set("cbms_enabled", 0)  # workflow first; CBMS mocked below

    # -- helpers -----------------------------------------------------------
    def _make_invoice(self, posting_date: date | None = None) -> str:
        doc = frappe.get_doc(
            {
                "doctype": "Sales Invoice",
                "customer": self.customer,
                "company": self.company,
                "posting_date": posting_date or frappe.utils.today(),
                "currency": frappe.db.get_value("Company", self.company, "default_currency")
                or "NPR",
                "items": [
                    {
                        "item_code": self.item,
                        "qty": 1,
                        "rate": 1000,
                    }
                ],
            }
        )
        doc.insert()
        return doc.name

    # -- tests ---------------------------------------------------------------
    def test_bs_posting_date_mirror(self):
        name = self._make_invoice(posting_date=date(2025, 7, 17))
        bs = frappe.db.get_value("Sales Invoice", name, "custom_nepali_posting_date")
        self.assertEqual(bs, "2082-04-01")  # Shrawan 1, 2082

    def test_backdated_invoice_blocked(self):
        # submit an invoice dated today first
        name = self._make_invoice()
        si = frappe.get_doc("Sales Invoice", name)
        si.submit()

        with self.assertRaises(frappe.ValidationError):
            older = self._make_invoice(posting_date=si.posting_date - timedelta(days=1))
            older_doc = frappe.get_doc("Sales Invoice", older)
            older_doc.submit()

    def test_cancel_requires_reason_and_audits(self):
        name = self._make_invoice()
        si = frappe.get_doc("Sales Invoice", name)
        si.submit()

        # 1) cancel without reason must fail
        with self.assertRaises(frappe.ValidationError):
            si.cancel()

        # 2) cancel with reason succeeds and writes an audit comment
        si.reload()
        si.custom_cancellation_reason = "Test cancellation - wrong entry"
        si.cancel()
        comments = frappe.get_all(
            "Comment",
            filters={
                "reference_doctype": "Sales Invoice",
                "reference_name": name,
                "comment_type": "Info",
            },
            pluck="content",
        )
        self.assertTrue(any("Nepal Compliance" in c for c in comments))

        # 3) cancelled invoices can never be deleted
        with self.assertRaises(frappe.ValidationError):
            frappe.delete_doc("Sales Invoice", name)

    def test_print_copy_counter(self):
        from nepal_compliance.utils.accounting.invoice import (
            get_print_copy_number,
        )

        name = self._make_invoice()
        si = frappe.get_doc("Sales Invoice", name)
        si.submit()

        first = get_print_copy_number("Sales Invoice", name)
        self.assertEqual(first, 1)
        self.assertEqual(print_copy_label(first), "Original")

        second = get_print_copy_number("Sales Invoice", name)
        self.assertEqual(second, 2)
        self.assertEqual(print_copy_label(second), "Copy 2 of Original")

    def test_cbms_log_lifecycle(self):
        from nepal_compliance.utils.cbms.client import CBMSUnavailable
        from nepal_compliance.utils.cbms.sync import process_retry_queue

        frappe.db.set_single_value(
            "Nepal Compliance Settings", "cbms_enabled", 1
        )
        frappe.db.set_single_value("Nepal Compliance Settings", "cbms_mode", "Queued")
        try:
            name = self._make_invoice()
            si = frappe.get_doc("Sales Invoice", name)
            si.submit()

            log_name = frappe.db.exists(
                "CBMS Sync Log", {"sales_invoice": name, "bill_type": "Register"}
            )
            self.assertTrue(log_name, "CBMS sync log should be queued on submit")

            # transport failure -> retry scheduled
            def boom(*a, **kw):
                raise CBMSUnavailable("CBMS unreachable (test)")

            with patch(
                "nepal_compliance.utils.cbms.sync.CBMSClient.register_bill",
                side_effect=boom,
            ):
                process_retry_queue(limit=5)
            log = frappe.get_doc("CBMS Sync Log", log_name)
            self.assertEqual(log.status, "Failed")
            self.assertTrue(log.next_retry_at, "a retry must be scheduled")

            # transport success -> Sent + invoice flag
            with patch(
                "nepal_compliance.utils.cbms.sync.CBMSClient.register_bill",
                return_value={"status": "Success"},
            ):
                log.next_retry_at = frappe.utils.now()
                log.save(ignore_permissions=True)
                process_retry_queue(limit=5)
            log.reload()
            self.assertEqual(log.status, "Sent")
            self.assertEqual(
                frappe.db.get_value("Sales Invoice", name, "custom_cbms_status"),
                "Synced",
            )
        finally:
            frappe.db.set_single_value(
                "Nepal Compliance Settings", "cbms_enabled", 0
            )

    def test_cancellation_register_report(self):
        from nepal_compliance.utils.accounting.registers import (
            sales_cancellation_register,
        )

        name = self._make_invoice()
        si = frappe.get_doc("Sales Invoice", name)
        si.submit()
        si.reload()
        si.custom_cancellation_reason = "Register report test"
        si.cancel()

        columns, data = sales_cancellation_register(
            {
                "company": self.company,
                "from_bs": NepaliDate.today().add_months(-1).strftime("%Y-%m-%d"),
                "to_bs": NepaliDate.today().strftime("%Y-%m-%d"),
            }
        )
        self.assertTrue(any(row.invoice_no == name for row in data))
        reason_row = next(row for row in data if row.invoice_no == name)
        self.assertEqual(reason_row.reason, "Register report test")

    def test_json_payload_shape(self):
        from nepal_compliance.utils.cbms.client import CBMSConfig
        from nepal_compliance.utils.cbms.payload import build_register_payload

        config = CBMSConfig(
            username="testuser",
            password="secret",
            seller_pan="999999999",
            date_format="%Y.%m.%d",
        )
        payload = build_register_payload(
            {
                "name": "SAL-0001",
                "posting_date": date(2025, 8, 1),
                "customer_name": "Test Buyer",
                "customer_pan": "123456789",
                "taxable_amount": 1000.0,
                "vat_amount": 130.0,
                "exempt_amount": 0.0,
                "discount": 0.0,
                "total_amount": 1130.0,
            },
            config,
        )
        expected = {
            "username": "testuser",
            "seller_pan": "999999999",
            "buyer_pan": "123456789",
            "ref_id": "SAL-0001",
            "invoice_date": "2025.08.01",
            "taxable_amount_vat": 1000.0,
            "vat": 130.0,
            "total_amount": 1130.0,
        }
        for key, value in expected.items():
            self.assertEqual(payload[key], value, key)
        json.dumps(payload)  # must be JSON serializable
