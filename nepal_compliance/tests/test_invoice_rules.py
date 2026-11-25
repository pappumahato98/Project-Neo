# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for IRD invoice rules: anti-backdating chronology and print-copy
labels."""

import unittest
from datetime import date

from nepal_compliance.utils.accounting import invoice_rules


class TestEnsureChronological(unittest.TestCase):
    def test_earlier_date_raises(self):
        with self.assertRaises(invoice_rules.ChronologyError):
            invoice_rules.ensure_chronological("2025-08-01", "2025-08-02")

    def test_equal_date_passes(self):
        invoice_rules.ensure_chronological("2025-08-02", "2025-08-02")

    def test_later_date_passes(self):
        invoice_rules.ensure_chronological("2025-08-03", "2025-08-02")

    def test_no_latest_issued_passes(self):
        invoice_rules.ensure_chronological("2025-08-01", None)

    def test_block_false_is_noop(self):
        invoice_rules.ensure_chronological("2025-08-01", "2025-08-02", block=False)

    def test_date_objects_accepted(self):
        with self.assertRaises(invoice_rules.ChronologyError):
            invoice_rules.ensure_chronological(date(2025, 8, 1), date(2025, 8, 2))
        invoice_rules.ensure_chronological(date(2025, 8, 2), date(2025, 8, 2))

    def test_mixed_date_and_string_accepted(self):
        with self.assertRaises(invoice_rules.ChronologyError):
            invoice_rules.ensure_chronological("2025-08-01", date(2025, 8, 2))
        with self.assertRaises(invoice_rules.ChronologyError):
            invoice_rules.ensure_chronological(date(2025, 8, 1), "2025-08-02")
        invoice_rules.ensure_chronological(date(2025, 8, 3), "2025-08-02")

    def test_datetime_iso_string_with_time_component(self):
        # Frappe sometimes hands over full ISO datetimes; only the first 10
        # chars are the date.
        with self.assertRaises(invoice_rules.ChronologyError):
            invoice_rules.ensure_chronological("2025-08-01 14:30:00", "2025-08-02")

    def test_error_is_value_error(self):
        self.assertTrue(issubclass(invoice_rules.ChronologyError, ValueError))


class TestPrintCopyLabel(unittest.TestCase):
    def test_first_print_is_original(self):
        self.assertEqual(invoice_rules.print_copy_label(1), "Original")

    def test_second_print(self):
        self.assertEqual(invoice_rules.print_copy_label(2), "Copy 2 of Original")

    def test_fifth_print(self):
        self.assertEqual(invoice_rules.print_copy_label(5), "Copy 5 of Original")

    def test_custom_format(self):
        self.assertEqual(
            invoice_rules.print_copy_label(3, "Reprint {n}"), "Reprint 3"
        )

    def test_zero_is_original(self):
        self.assertEqual(invoice_rules.print_copy_label(0), "Original")

    def test_negative_is_original(self):
        self.assertEqual(invoice_rules.print_copy_label(-3), "Original")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
