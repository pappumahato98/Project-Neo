# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for Nepali fiscal-year helpers (Shrawan 1 to Ashadh end).

Fiscal years are labelled like "2082/83". FY 2082/83 runs Shrawan 1, 2082
(2025-07-17 AD) through Ashadh 32, 2083 (2026-07-16 AD).
"""

import unittest
from datetime import date, timedelta

from nepal_compliance.utils.fiscal_year import (
    bs_month_bounds_in_fy,
    fy_bounds_ad,
    fy_bounds_bs,
    fy_label_for_ad,
    fy_label_for_bs_date,
    fy_quarters,
    month_name_to_number,
    next_fy_label,
    normalize_fy_label,
    previous_fy_label,
)
from nepal_compliance.utils.nepali_date import NepaliDate


class TestNormalizeFyLabel(unittest.TestCase):
    def test_accepted_forms(self):
        for raw in ("2082/83", "2082-83", "2082/2083", " 2082 / 83 "):
            self.assertEqual(normalize_fy_label(raw), "2082/83", msg=raw)

    def test_span_of_more_than_one_year_raises(self):
        with self.assertRaises(ValueError):
            normalize_fy_label("2082/84")

    def test_garbage_raises(self):
        with self.assertRaises(ValueError):
            normalize_fy_label("garbage")

    def test_non_numeric_raises(self):
        with self.assertRaises(ValueError):
            normalize_fy_label("20x2/83")

    def test_full_year_form_must_span_exactly_one_year(self):
        with self.assertRaises(ValueError):
            normalize_fy_label("2082/2084")

    def test_century_boundary_two_digit_form(self):
        # 2099/00 and its four-digit equivalent both normalize to "2099/00".
        self.assertEqual(normalize_fy_label("2099/00"), "2099/00")
        self.assertEqual(normalize_fy_label("2099/2100"), "2099/00")


class TestFYBounds(unittest.TestCase):
    def test_fy_2081_82(self):
        self.assertEqual(fy_bounds_ad("2081/82"), (date(2024, 7, 16), date(2025, 7, 16)))

    def test_fy_2082_83(self):
        self.assertEqual(fy_bounds_ad("2082/83"), (date(2025, 7, 17), date(2026, 7, 16)))

    def test_fy_2083_84(self):
        self.assertEqual(fy_bounds_ad("2083/84"), (date(2026, 7, 17), date(2027, 7, 16)))

    def test_bounds_bs_are_shrawan1_to_ashadh_end(self):
        first, last = fy_bounds_bs("2082/83")
        self.assertEqual(first, NepaliDate(2082, 4, 1))
        self.assertEqual(last, NepaliDate(2083, 3, 32))  # Ashadh 2083 has 32 days

    def test_bounds_accept_unnormalized_labels(self):
        self.assertEqual(fy_bounds_ad("2082-83"), fy_bounds_ad("2082/83"))


class TestFYLabelForDates(unittest.TestCase):
    def test_shrawan_1_2082_starts_fy_2082_83(self):
        self.assertEqual(fy_label_for_bs_date(NepaliDate(2082, 4, 1)), "2082/83")

    def test_ashadh_end_2082_is_previous_fy(self):
        # Ashadh 32, 2082 is the last day of FY 2081/82.
        self.assertEqual(fy_label_for_bs_date(NepaliDate(2082, 3, 32)), "2081/82")

    def test_baishakh_1_2083_is_still_fy_2082_83(self):
        self.assertEqual(fy_label_for_bs_date(NepaliDate(2083, 1, 1)), "2082/83")

    def test_label_for_ad(self):
        self.assertEqual(fy_label_for_ad(date(2025, 11, 25)), "2082/83")

    def test_label_for_ad_at_fy_boundary(self):
        self.assertEqual(fy_label_for_ad(date(2025, 7, 16)), "2081/82")
        self.assertEqual(fy_label_for_ad(date(2025, 7, 17)), "2082/83")

    def test_tuple_input_supported(self):
        self.assertEqual(fy_label_for_bs_date((2082, 4, 1)), "2082/83")

    def test_rejects_non_nepalidate(self):
        with self.assertRaises(TypeError):
            fy_label_for_bs_date("2082-04-01")


class TestFYQuarters(unittest.TestCase):
    def setUp(self):
        self.quarters = fy_quarters("2082/83")

    def test_four_quarters_in_order(self):
        self.assertEqual([q["quarter"] for q in self.quarters], ["Q1", "Q2", "Q3", "Q4"])

    def test_q1_bounds(self):
        # Q1 = Shrawan + Bhadra + Ashwin 2082 (31 + 31 + 31 = 93 days).
        self.assertEqual(
            self.quarters[0],
            {
                "quarter": "Q1",
                "bs_start": "2082-04-01",
                "bs_end": "2082-06-31",  # Ashwin 2082 has 31 days
                "ad_start": "2025-07-17",
                "ad_end": "2025-10-17",
            },
        )

    def test_q4_bounds(self):
        # Q4 = Baishakh..Ashadh of 2083, starting 2026-04-14 AD.
        self.assertEqual(
            self.quarters[3],
            {
                "quarter": "Q4",
                "bs_start": "2083-01-01",
                "bs_end": "2083-03-32",  # Ashadh 2083 has 32 days
                "ad_start": "2026-04-14",
                "ad_end": "2026-07-16",
            },
        )

    def test_quarters_tile_the_fiscal_year_contiguously(self):
        fy_start, fy_end = fy_bounds_ad("2082/83")
        self.assertEqual(date.fromisoformat(self.quarters[0]["ad_start"]), fy_start)
        self.assertEqual(date.fromisoformat(self.quarters[-1]["ad_end"]), fy_end)
        for prev, cur in zip(self.quarters, self.quarters[1:]):
            expected_next = date.fromisoformat(prev["ad_end"]) + timedelta(days=1)
            self.assertEqual(date.fromisoformat(cur["ad_start"]), expected_next)


class TestBSMonthBoundsInFY(unittest.TestCase):
    def test_mangsir_in_fy_2082_83(self):
        first, last = bs_month_bounds_in_fy("2082/83", 8)
        self.assertEqual((first, last), (NepaliDate(2082, 8, 1), NepaliDate(2082, 8, 29)))

    def test_mangsir_ad_bounds(self):
        first, last = bs_month_bounds_in_fy("2082/83", 8)
        self.assertEqual(first.to_ad(), date(2025, 11, 17))
        self.assertEqual(last.to_ad(), date(2025, 12, 15))

    def test_ashadh_belongs_to_end_year_of_fy(self):
        # Month 3 of FY 2082/83 is Ashadh 2083, not 2082.
        first, last = bs_month_bounds_in_fy("2082/83", 3)
        self.assertEqual((first, last), (NepaliDate(2083, 3, 1), NepaliDate(2083, 3, 32)))


class TestMonthNameToNumber(unittest.TestCase):
    def test_english_full_name(self):
        self.assertEqual(month_name_to_number("Shrawan"), 4)

    def test_nepali_name(self):
        self.assertEqual(month_name_to_number("मंसिर"), 8)

    def test_english_abbreviation(self):
        self.assertEqual(month_name_to_number("Man"), 8)

    def test_numeric_string(self):
        self.assertEqual(month_name_to_number("12"), 12)

    def test_case_insensitive(self):
        self.assertEqual(month_name_to_number("shrawan"), 4)
        self.assertEqual(month_name_to_number("BHADRA"), 5)

    def test_unknown_name_raises(self):
        with self.assertRaises(ValueError):
            month_name_to_number("Foo")

    def test_all_twelve_months_round_trip(self):
        from nepal_compliance.utils.calendar_data import BS_MONTHS_EN

        for idx, name in enumerate(BS_MONTHS_EN, start=1):
            self.assertEqual(month_name_to_number(name), idx)


class TestNextPreviousLabels(unittest.TestCase):
    def test_next(self):
        self.assertEqual(next_fy_label("2082/83"), "2083/84")

    def test_previous(self):
        self.assertEqual(previous_fy_label("2082/83"), "2081/82")

    def test_roundtrip(self):
        self.assertEqual(next_fy_label(previous_fy_label("2082/83")), "2082/83")

    def test_invalid_label_raises(self):
        with self.assertRaises(ValueError):
            next_fy_label("nope")
        with self.assertRaises(ValueError):
            previous_fy_label("nope")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
