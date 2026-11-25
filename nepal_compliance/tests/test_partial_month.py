# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for BS-calendar partial-month payroll proration.

BS months run 29-32 days (Ashadh frequently 32), so proration denominators
are the real month lengths, not a fixed 30.
"""

import unittest
from datetime import date, timedelta

from nepal_compliance.utils.payroll import partial_month
from nepal_compliance.utils.nepali_date import month_bounds


class TestProrateComponent(unittest.TestCase):
    def test_joiner_mid_32_day_ashadh(self):
        # 20 of 32 days worked: 32,000 * 20 / 32 = 20,000.
        self.assertEqual(partial_month.prorate_component(32000, 32, 20), 20000.0)

    def test_full_attendance_pays_full_month(self):
        # Full attendance in a 32-day month still pays the monthly amount.
        self.assertEqual(partial_month.prorate_component(32000, 32, 32), 32000.0)

    def test_overtime_capped_at_full_month(self):
        self.assertEqual(partial_month.prorate_component(32000, 32, 40), 32000.0)

    def test_half_of_30_day_month(self):
        self.assertEqual(partial_month.prorate_component(32000, 30, 15), 16000.0)

    def test_zero_worked_days_pays_zero(self):
        self.assertEqual(partial_month.prorate_component(32000, 32, 0), 0.0)

    def test_fractional_result_rounds_to_paisa(self):
        # 1,000 / 3 * 2 = 666.666... -> 666.67.
        self.assertEqual(partial_month.prorate_component(1000, 3, 2), 666.67)

    def test_zero_days_raises(self):
        with self.assertRaises(ValueError):
            partial_month.prorate_component(32000, 0, 20)

    def test_negative_days_raises(self):
        with self.assertRaises(ValueError):
            partial_month.prorate_component(32000, -5, 2)

    def test_daily_rate_zero_days_raises(self):
        with self.assertRaises(ValueError):
            partial_month.daily_rate(32000, 0)

    def test_bs_month_days(self):
        self.assertEqual(partial_month.bs_month_days(2082, 3), 32)
        self.assertEqual(partial_month.bs_month_days(2082, 8), 29)


class TestPeriodFactor(unittest.TestCase):
    def test_joiner_mid_ashadh(self):
        # Employed 2082-03-15..2082-03-32 in Ashadh 2082 (32 days):
        # 18 covered days -> 18/32 = 0.5625.
        self.assertEqual(
            partial_month.period_factor("2082-03-15", "2082-03-32", 2082, 3), 0.5625
        )

    def test_interval_entirely_outside_month_is_zero(self):
        # Shrawan dates have no overlap with Ashadh (month 3).
        self.assertEqual(
            partial_month.period_factor("2082-04-10", "2082-04-20", 2082, 3), 0.0
        )

    def test_interval_covering_whole_month_is_one(self):
        self.assertEqual(
            partial_month.period_factor("2082-03-01", "2082-03-32", 2082, 3), 1.0
        )

    def test_clamping_of_early_start(self):
        # Interval starts before the month; only 2082-03-01..03-10 count:
        # 10 / 32 = 0.3125.
        self.assertEqual(
            partial_month.period_factor("2081-12-01", "2082-03-10", 2082, 3), 0.3125
        )

    def test_clamping_of_late_end(self):
        # Interval ends after the month: full Ashadh coverage -> 1.0.
        self.assertEqual(
            partial_month.period_factor("2082-03-01", "2082-06-30", 2082, 3), 1.0
        )

    def test_accepts_nepalidate_objects(self):
        from nepal_compliance.utils.nepali_date import NepaliDate

        self.assertEqual(
            partial_month.period_factor(
                NepaliDate(2082, 3, 15), NepaliDate(2082, 3, 32), 2082, 3
            ),
            0.5625,
        )

    def test_accepts_ad_date_objects(self):
        # 2025-06-29 AD == 2082-03-15 BS and 2025-07-15 AD == 2082-03-31 BS,
        # so both forms must agree.
        self.assertEqual(
            partial_month.period_factor(date(2025, 6, 29), date(2025, 7, 15), 2082, 3),
            partial_month.period_factor("2082-03-15", "2082-03-31", 2082, 3),
        )


class TestWorkingDaysInMonth(unittest.TestCase):
    def test_shrawan_2082_has_26_working_days(self):
        # Shrawan 2082 = 2025-07-17..2025-08-16 (31 days); Saturdays are
        # Jul 19, 26 and Aug 2, 9, 16 -> 31 - 5 = 26 working days.
        self.assertEqual(partial_month.working_days_in_month(2082, 4), 26)

    def test_cross_check_with_stdlib_dates(self):
        # Independent verification: count non-Saturdays over the AD window
        # using only the stdlib datetime module.
        first, last = month_bounds(2082, 4)
        cur, count = first.to_ad(), 0
        while cur <= last.to_ad():
            if cur.weekday() != 5:  # 5 == Saturday
                count += 1
            cur += timedelta(days=1)
        self.assertEqual(partial_month.working_days_in_month(2082, 4), count)

    def test_holidays_reduce_working_days(self):
        holidays = {"2082-04-05"}
        self.assertEqual(
            partial_month.working_days_in_month(2082, 4, holidays=holidays),
            25,
        )

    def test_ashadh_2082_has_32_days_worth_of_bounds(self):
        first, last = month_bounds(2082, 3)
        self.assertEqual((first.isoformat(), last.isoformat()), ("2082-03-01", "2082-03-32"))


class TestComputePartialMonth(unittest.TestCase):
    def test_prorates_every_component(self):
        result = partial_month.compute_partial_month(
            {"Basic": 32000, "Allowance": 8000}, 16, 2082, 3
        )
        self.assertEqual(
            result, {"Basic": 16000.0, "Allowance": 4000.0}
        )

    def test_full_attendance_unchanged(self):
        result = partial_month.compute_partial_month(
            {"Basic": 32000, "Allowance": 8000}, 32, 2082, 3
        )
        self.assertEqual(result, {"Basic": 32000.0, "Allowance": 8000.0})

    def test_empty_components(self):
        self.assertEqual(partial_month.compute_partial_month({}, 16, 2082, 3), {})


class TestLOPDaysToFactor(unittest.TestCase):
    def test_two_lop_days_in_ashadh(self):
        # 32 - 2 = 30 worked days figure.
        self.assertEqual(partial_month.lop_days_to_factor(2, 2082, 3), 30.0)

    def test_zero_lop(self):
        self.assertEqual(partial_month.lop_days_to_factor(0, 2082, 3), 32.0)

    def test_excess_lop_clamped_at_zero(self):
        self.assertEqual(partial_month.lop_days_to_factor(40, 2082, 3), 0.0)

    def test_feeds_proration_correctly(self):
        worked = partial_month.lop_days_to_factor(2, 2082, 3)
        self.assertEqual(
            partial_month.prorate_component(32000, 32, worked), 30000.0
        )


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
