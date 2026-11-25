# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for the Bikram Sambat date engine (nepali_date.NepaliDate).

All AD anchors below were verified against official/historical sources:
Constitution Day 2015-09-20 == 2072-06-03 BS, New Year 2082-01-01 ==
2025-04-14, fiscal-year start Shrawan 1 2082 == 2025-07-17, etc.
"""

import unittest
from datetime import date

from nepal_compliance.utils.calendar_data import MAX_BS_YEAR, CALENDAR
from nepal_compliance.utils.nepali_date import (
    NepaliDate,
    NepaliDateError,
    bs_to_ordinal,
    format_bs,
    month_bounds,
    parse_bs_to_ad,
)


class TestToADAnchors(unittest.TestCase):
    """BS -> AD conversion against verified historical anchors."""

    def test_1975_epoch(self):
        self.assertEqual(NepaliDate(1975, 1, 1).to_ad(), date(1918, 4, 13))

    def test_2000_01_01(self):
        self.assertEqual(NepaliDate(2000, 1, 1).to_ad(), date(1943, 4, 14))

    def test_constitution_day_2072(self):
        # Constitution of Nepal, promulgated 2015-09-20 AD.
        self.assertEqual(NepaliDate(2072, 6, 3).to_ad(), date(2015, 9, 20))

    def test_new_year_2075(self):
        self.assertEqual(NepaliDate(2075, 1, 1).to_ad(), date(2018, 4, 14))

    def test_new_year_2077(self):
        self.assertEqual(NepaliDate(2077, 1, 1).to_ad(), date(2020, 4, 13))

    def test_new_year_2081(self):
        self.assertEqual(NepaliDate(2081, 1, 1).to_ad(), date(2024, 4, 13))

    def test_new_year_2082(self):
        self.assertEqual(NepaliDate(2082, 1, 1).to_ad(), date(2025, 4, 14))

    def test_fy_start_2082(self):
        # Shrawan 1, 2082 - start of FY 2082/83.
        self.assertEqual(NepaliDate(2082, 4, 1).to_ad(), date(2025, 7, 17))

    def test_fy_start_2081(self):
        self.assertEqual(NepaliDate(2081, 4, 1).to_ad(), date(2024, 7, 16))

    def test_new_year_2083(self):
        self.assertEqual(NepaliDate(2083, 1, 1).to_ad(), date(2026, 4, 14))


class TestFromAD(unittest.TestCase):
    """AD -> BS conversion (reverse direction)."""

    def test_2025_11_25(self):
        self.assertEqual(NepaliDate.from_ad(date(2025, 11, 25)), NepaliDate(2082, 8, 9))

    def test_first_of_mangsir_2082(self):
        self.assertEqual(NepaliDate.from_ad(date(2025, 11, 17)), NepaliDate(2082, 8, 1))

    def test_last_of_mangsir_2082(self):
        # Mangsir 2082 has 29 days.
        self.assertEqual(NepaliDate.from_ad(date(2025, 12, 15)), NepaliDate(2082, 8, 29))

    def test_from_datetime_accepted(self):
        from datetime import datetime

        self.assertEqual(
            NepaliDate.from_datetime(datetime(2025, 7, 17, 10, 30)),
            NepaliDate(2082, 4, 1),
        )

    def test_from_ad_rejects_non_date(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate.from_ad("2025-07-17")


class TestRoundtripProperty(unittest.TestCase):
    """from_ordinal -> to_ad -> from_ad must be the identity, sampled."""

    def test_roundtrip_every_37th_ordinal(self):
        max_ordinal = bs_to_ordinal(MAX_BS_YEAR, 12, CALENDAR[MAX_BS_YEAR][11])
        for ordinal in range(0, max_ordinal + 1, 37):
            nd = NepaliDate.from_ordinal(ordinal)
            self.assertEqual(NepaliDate.from_ad(nd.to_ad()), nd)

    def test_ordinal_bounds_rejected(self):
        max_ordinal = bs_to_ordinal(MAX_BS_YEAR, 12, CALENDAR[MAX_BS_YEAR][11])
        with self.assertRaises(NepaliDateError):
            NepaliDate.from_ordinal(-1)
        with self.assertRaises(NepaliDateError):
            NepaliDate.from_ordinal(max_ordinal + 1)


class TestParse(unittest.TestCase):
    def test_iso_with_dashes(self):
        self.assertEqual(NepaliDate.parse("2082-04-15"), NepaliDate(2082, 4, 15))

    def test_slash_separator(self):
        self.assertEqual(NepaliDate.parse("2082/4/15"), NepaliDate(2082, 4, 15))

    def test_dot_separator(self):
        self.assertEqual(NepaliDate.parse("2082.04.15"), NepaliDate(2082, 4, 15))

    def test_compact_eight_digits(self):
        self.assertEqual(NepaliDate.parse("20820415"), NepaliDate(2082, 4, 15))

    def test_passthrough_of_nepalidate(self):
        nd = NepaliDate(2082, 4, 15)
        self.assertEqual(NepaliDate.parse(nd), nd)

    def test_invalid_month_raises(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate.parse("2082-13-01")

    def test_invalid_day_raises(self):
        # Shrawan 2082 has 31 days.
        with self.assertRaises(NepaliDateError):
            NepaliDate.parse("2082-04-32")

    def test_garbage_raises(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate.parse("garbage")

    def test_none_raises(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate.parse(None)

    def test_error_is_value_error(self):
        self.assertTrue(issubclass(NepaliDateError, ValueError))


class TestStrftime(unittest.TestCase):
    def test_full_format(self):
        self.assertEqual(
            NepaliDate(2082, 4, 1).strftime("%Y %B %d, %A"),
            "2082 Shrawan 01, Thursday",
        )

    def test_abbreviated_format(self):
        self.assertEqual(NepaliDate(2082, 4, 1).strftime("%d %b %y"), "01 Shr 82")

    def test_day_of_year(self):
        # Baishakh 31 + Jestha 31 + Ashadh 32 + 1 = 95.
        self.assertEqual(NepaliDate(2082, 4, 1).strftime("%j"), "095")

    def test_day_of_year_matches_method(self):
        nd = NepaliDate(2082, 4, 1)
        self.assertEqual(nd.day_of_year(), 95)

    def test_iso_and_str(self):
        nd = NepaliDate(2082, 8, 9)
        self.assertEqual(nd.isoformat(), "2082-08-09")
        self.assertEqual(str(nd), "2082-08-09")
        self.assertEqual(nd.strftime("%F"), "2082-08-09")


class TestAddDays(unittest.TestCase):
    def test_rollover_from_ashadh_32(self):
        self.assertEqual(NepaliDate(2082, 3, 32).add_days(1), NepaliDate(2082, 4, 1))

    def test_rollover_from_year_end_2081(self):
        self.assertEqual(NepaliDate(2081, 12, 31).add_days(1), NepaliDate(2082, 1, 1))

    def test_add_31_days_crosses_shrawan(self):
        # Shrawan 2082 has 31 days, so +31 lands on Bhadra 1.
        self.assertEqual(NepaliDate(2082, 4, 1).add_days(31), NepaliDate(2082, 5, 1))

    def test_subtract_days(self):
        self.assertEqual(NepaliDate(2082, 4, 1).add_days(-1), NepaliDate(2082, 3, 32))

    def test_add_zero(self):
        self.assertEqual(NepaliDate(2082, 4, 1).add_days(0), NepaliDate(2082, 4, 1))


class TestAddMonths(unittest.TestCase):
    """add_months clamps the day to the target month length."""

    def test_no_clamp_needed_into_31_day_month(self):
        # Shrawan 2082 has 31 days, so Ashadh 31 + 1 month stays day 31.
        self.assertEqual(
            NepaliDate(2082, 3, 31).add_months(1), NepaliDate(2082, 4, 31)
        )

    def test_no_clamp_from_shrawan_31_into_bhadra(self):
        # Bhadra 2082 also has 31 days.
        self.assertEqual(
            NepaliDate(2082, 4, 31).add_months(1), NepaliDate(2082, 5, 31)
        )

    def test_clamp_into_30_day_month(self):
        # Kartik 2082 has 30 days: Ashwin 31 + 1 month clamps to Kartik 30.
        self.assertEqual(
            NepaliDate(2082, 6, 31).add_months(1), NepaliDate(2082, 7, 30)
        )

    def test_clamp_into_29_day_month(self):
        # Mangsir 2082 has 29 days.
        self.assertEqual(
            NepaliDate(2082, 7, 30).add_months(1), NepaliDate(2082, 8, 29)
        )

    def test_crosses_year_boundary_without_clamp(self):
        # Baishakh 2083 has 31 days, so Chaitra 30 + 1 month stays day 30.
        self.assertEqual(
            NepaliDate(2082, 12, 30).add_months(1), NepaliDate(2083, 1, 30)
        )

    def test_negative_months(self):
        self.assertEqual(
            NepaliDate(2082, 4, 1).add_months(-1), NepaliDate(2082, 3, 1)
        )

    def test_out_of_range_result_raises(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate(2100, 12, 30).add_months(1)


class TestAddYears(unittest.TestCase):
    def test_add_year_same_date(self):
        self.assertEqual(NepaliDate(2082, 4, 1).add_years(1), NepaliDate(2083, 4, 1))

    def test_out_of_range_raises(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate(2100, 1, 1).add_years(1)


class TestDiff(unittest.TestCase):
    def test_whole_year(self):
        self.assertEqual(
            NepaliDate(2082, 1, 1).diff(NepaliDate(2083, 1, 1)),
            {"years": 1, "months": 0, "days": 0},
        )

    def test_three_months_fifteen_days(self):
        self.assertEqual(
            NepaliDate(2082, 1, 1).diff(NepaliDate(2082, 4, 16)),
            {"years": 0, "months": 3, "days": 15},
        )

    def test_reverse_direction_negates(self):
        self.assertEqual(
            NepaliDate(2083, 1, 1).diff(NepaliDate(2082, 1, 1)),
            {"years": -1, "months": 0, "days": 0},
        )
        self.assertEqual(
            NepaliDate(2082, 4, 16).diff(NepaliDate(2082, 1, 1)),
            {"years": 0, "months": -3, "days": -15},
        )

    def test_same_date_is_zero(self):
        nd = NepaliDate(2082, 4, 16)
        self.assertEqual(nd.diff(nd), {"years": 0, "months": 0, "days": 0})

    def test_rejects_non_nepalidate(self):
        with self.assertRaises(NepaliDateError):
            NepaliDate(2082, 1, 1).diff(date(2025, 1, 1))


class TestWeekdayAndWeekend(unittest.TestCase):
    def test_shrawan_1_2082_is_thursday(self):
        # Monday == 0, so Thursday == 3.
        self.assertEqual(NepaliDate(2082, 4, 1).weekday(), 3)

    def test_isoweekday_matches(self):
        self.assertEqual(NepaliDate(2082, 4, 1).isoweekday(), 4)

    def test_saturday_is_weekend(self):
        # 2025-07-19 AD is a Saturday -> 2082-04-03 BS.
        saturday = NepaliDate.from_ad(date(2025, 7, 19))
        self.assertEqual(saturday, NepaliDate(2082, 4, 3))
        self.assertEqual(saturday.weekday(), 5)
        self.assertTrue(saturday.is_weekend())

    def test_thursday_is_not_weekend(self):
        self.assertFalse(NepaliDate(2082, 4, 1).is_weekend())

    def test_day_name(self):
        self.assertEqual(NepaliDate(2082, 4, 1).day_name(), "Thursday")
        self.assertEqual(NepaliDate(2082, 4, 1).strftime("%a"), "Thu")

    def test_month_names(self):
        nd = NepaliDate(2082, 4, 1)
        self.assertEqual(nd.month_name(), "Shrawan")
        self.assertEqual(nd.month_name(nepali=True), "साउन")
        self.assertEqual(nd.month_name_abbr(), "Shr")


class TestComparisonAndHashing(unittest.TestCase):
    def test_equality(self):
        self.assertEqual(NepaliDate(2082, 4, 1), NepaliDate(2082, 4, 1))
        self.assertNotEqual(NepaliDate(2082, 4, 1), NepaliDate(2082, 4, 2))

    def test_equality_with_other_type_is_false(self):
        self.assertNotEqual(NepaliDate(2082, 4, 1), "2082-04-01")
        self.assertNotEqual(NepaliDate(2082, 4, 1), date(2025, 7, 17))

    def test_ordering(self):
        a = NepaliDate(2082, 3, 32)
        b = NepaliDate(2082, 4, 1)
        c = NepaliDate(2083, 1, 1)
        self.assertTrue(a < b < c)
        self.assertTrue(c > b > a)
        self.assertTrue(a <= a)
        self.assertTrue(a >= a)

    def test_sorting(self):
        dates = [
            NepaliDate(2083, 1, 1),
            NepaliDate(2082, 3, 32),
            NepaliDate(2082, 1, 1),
            NepaliDate(2082, 4, 1),
        ]
        self.assertEqual(
            sorted(dates),
            [
                NepaliDate(2082, 1, 1),
                NepaliDate(2082, 3, 32),
                NepaliDate(2082, 4, 1),
                NepaliDate(2083, 1, 1),
            ],
        )

    def test_hash_consistent_with_equality(self):
        a = NepaliDate(2082, 4, 1)
        b = NepaliDate(2082, 4, 1)
        self.assertEqual(hash(a), hash(b))
        self.assertEqual(len({a, b}), 1)
        self.assertIn(a, {b})

    def test_repr(self):
        self.assertEqual(repr(NepaliDate(2082, 4, 1)), "NepaliDate(2082, 4, 1)")


class TestImmutability(unittest.TestCase):
    def test_setattr_public_property_raises(self):
        nd = NepaliDate(2082, 4, 1)
        with self.assertRaises(AttributeError):
            nd.year = 2083

    def test_setattr_slot_raises(self):
        nd = NepaliDate(2082, 4, 1)
        with self.assertRaises(AttributeError):
            nd._year = 2083

    def test_replace_returns_new_instance(self):
        nd = NepaliDate(2082, 4, 1)
        replaced = nd.replace(day=15)
        self.assertEqual(replaced, NepaliDate(2082, 4, 15))
        self.assertEqual(nd, NepaliDate(2082, 4, 1))  # original untouched


class TestMonthBounds(unittest.TestCase):
    def test_ashadh_2082_bounds(self):
        first, last = month_bounds(2082, 3)
        self.assertEqual(first, NepaliDate(2082, 3, 1))
        self.assertEqual(last, NepaliDate(2082, 3, 32))

    def test_mangsir_2082_bounds(self):
        first, last = month_bounds(2082, 8)
        self.assertEqual((first, last), (NepaliDate(2082, 8, 1), NepaliDate(2082, 8, 29)))


class TestModuleHelpers(unittest.TestCase):
    def test_format_bs(self):
        self.assertEqual(format_bs(date(2025, 11, 25)), "2082-08-09")

    def test_format_bs_custom_format(self):
        self.assertEqual(
            format_bs(date(2025, 7, 17), "%Y-%m-%d"), "2082-04-01"
        )

    def test_parse_bs_to_ad(self):
        self.assertEqual(parse_bs_to_ad("2082-08-09"), date(2025, 11, 25))

    def test_constructor_rejects_invalid_date(self):
        with self.assertRaises(ValueError):
            NepaliDate(2082, 4, 32)  # Shrawan has 31 days

    def test_days_in_month_helper(self):
        self.assertEqual(NepaliDate(2082, 3, 1).days_in_month(), 32)
        self.assertEqual(NepaliDate(2082, 8, 1).days_in_month(), 29)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
