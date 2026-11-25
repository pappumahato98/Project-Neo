# SPDX-License-Identifier: GPL-3.0-or-later
"""Dataset integrity tests for the Bikram Sambat calendar data.

The CALENDAR table is the foundation of every BS<->AD conversion in the app,
so its structural invariants (year coverage, month counts, day ranges, year
lengths) and a set of hand-verified month lengths are pinned down here.
"""

import unittest
from datetime import date

from nepal_compliance.utils.calendar_data import (
    CALENDAR,
    EPOCH_AD,
    EPOCH_BS,
    MAX_BS_YEAR,
    MIN_BS_YEAR,
    days_in_month,
    total_days_in_year,
    validate_bs_date,
)


class TestDatasetStructure(unittest.TestCase):
    """The table must cover 1975..2100 BS with sane month/year lengths."""

    def test_supported_range_is_1975_to_2100(self):
        self.assertEqual(MIN_BS_YEAR, 1975)
        self.assertEqual(MAX_BS_YEAR, 2100)
        self.assertEqual(len(CALENDAR), 126)  # 2100 - 1975 + 1

    def test_years_are_contiguous(self):
        self.assertEqual(sorted(CALENDAR), list(range(1975, 2101)))

    def test_every_year_has_twelve_months(self):
        for year, months in CALENDAR.items():
            self.assertEqual(
                len(months), 12, f"year {year} has {len(months)} months"
            )

    def test_every_month_has_28_to_32_days(self):
        # Real BS months are 29-32 days; 28 is the tolerated floor.
        for year, months in CALENDAR.items():
            for month, days in enumerate(months, start=1):
                self.assertTrue(
                    28 <= days <= 32,
                    f"{year}-{month:02d} has {days} days (expected 28..32)",
                )

    def test_every_year_totals_361_to_367_days(self):
        for year in CALENDAR:
            total = total_days_in_year(year)
            self.assertTrue(
                361 <= total <= 367,
                f"year {year} totals {total} days (expected 361..367)",
            )

    def test_epoch_anchors(self):
        self.assertEqual(EPOCH_BS, (1975, 1, 1))
        # 1975-01-01 BS == 1918-04-13 AD
        self.assertEqual(EPOCH_AD, date(1918, 4, 13))


class TestKnownMonthLengths(unittest.TestCase):
    """Hand-verified month lengths for years the app's goldens depend on."""

    def test_year_2082_month_lengths(self):
        self.assertEqual(
            CALENDAR[2082],
            [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],  # Baishakh..Chaitra
        )

    def test_year_2082_totals_365_days(self):
        self.assertEqual(total_days_in_year(2082), 365)

    def test_year_2081_totals_366_days(self):
        self.assertEqual(total_days_in_year(2081), 366)

    def test_chaitra_2081_has_31_days(self):
        # 2081 ends on 2081-12-31 (Chaitra 31), i.e. 2082-01-01 is the next day.
        self.assertEqual(days_in_month(2081, 12), 31)

    def test_ashadh_2082_and_2083_have_32_days(self):
        self.assertEqual(days_in_month(2082, 3), 32)
        self.assertEqual(days_in_month(2083, 3), 32)

    def test_mangsir_2082_has_29_days(self):
        self.assertEqual(days_in_month(2082, 8), 29)


class TestDaysInMonth(unittest.TestCase):
    def test_days_in_month_known_values(self):
        self.assertEqual(days_in_month(2082, 1), 31)   # Baishakh
        self.assertEqual(days_in_month(2082, 3), 32)   # Ashadh
        self.assertEqual(days_in_month(2082, 4), 31)   # Shrawan

    def test_days_in_month_rejects_year_below_range(self):
        with self.assertRaises(ValueError):
            days_in_month(1974, 1)

    def test_days_in_month_rejects_year_above_range(self):
        with self.assertRaises(ValueError):
            days_in_month(2101, 1)

    def test_days_in_month_rejects_month_zero(self):
        with self.assertRaises(ValueError):
            days_in_month(2082, 0)

    def test_days_in_month_rejects_month_thirteen(self):
        with self.assertRaises(ValueError):
            days_in_month(2082, 13)

    def test_total_days_in_year_rejects_out_of_range_year(self):
        with self.assertRaises(ValueError):
            total_days_in_year(1974)
        with self.assertRaises(ValueError):
            total_days_in_year(2101)


class TestValidateBsDate(unittest.TestCase):
    def test_accepts_first_and_last_day_of_month(self):
        validate_bs_date(2082, 3, 1)
        validate_bs_date(2082, 3, 32)  # Ashadh 2082 has 32 days

    def test_accepts_ashadh_32_of_2083(self):
        validate_bs_date(2083, 3, 32)  # Ashadh 2083 also has 32 days

    def test_rejects_day_33_of_32_day_month(self):
        with self.assertRaises(ValueError):
            validate_bs_date(2082, 3, 33)

    def test_rejects_day_beyond_shorter_month(self):
        # Shrawan 2082 has 31 days.
        with self.assertRaises(ValueError):
            validate_bs_date(2082, 4, 32)

    def test_rejects_day_zero(self):
        with self.assertRaises(ValueError):
            validate_bs_date(2082, 1, 0)

    def test_rejects_month_out_of_range(self):
        with self.assertRaises(ValueError):
            validate_bs_date(2082, 0, 1)
        with self.assertRaises(ValueError):
            validate_bs_date(2082, 13, 1)

    def test_rejects_year_out_of_range(self):
        with self.assertRaises(ValueError):
            validate_bs_date(1974, 1, 1)
        with self.assertRaises(ValueError):
            validate_bs_date(2101, 1, 1)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
