# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for working-day based leave allocation (Labour Act 2074).

Home Leave accrues 1 day per 20 worked days (about 18 days a year); Sick
Leave 1 per 30 worked days. Accruals are usually rounded to the nearest
half day.
"""

import unittest
from types import SimpleNamespace

from nepal_compliance.utils.payroll import leave_allocation as la


def home_leave_rule(**overrides):
    """Home Leave rule: 1 day per 20 worked days, nearest-half rounding."""
    defaults = dict(
        leave_type="Home Leave",
        days_per=1,
        per_working_days=20,
        round_method="Nearest",
        max_annual=None,
        min_service_days=0,
    )
    defaults.update(overrides)
    return la.LeaveRule(**defaults)


class TestLeaveRuleDataclass(unittest.TestCase):
    def test_field_names(self):
        rule = home_leave_rule()
        self.assertEqual(rule.leave_type, "Home Leave")
        self.assertEqual(rule.days_per, 1)
        self.assertEqual(rule.per_working_days, 20)
        self.assertEqual(rule.round_method, "Nearest")
        self.assertIsNone(rule.max_annual)
        self.assertEqual(rule.min_service_days, 0)

    def test_defaults(self):
        rule = la.LeaveRule("Sick Leave")
        self.assertEqual(rule.days_per, 1.0)
        self.assertEqual(rule.per_working_days, 20)
        self.assertEqual(rule.round_method, "none")
        self.assertIsNone(rule.max_annual)
        self.assertEqual(rule.min_service_days, 0)

    def test_frozen(self):
        rule = home_leave_rule()
        with self.assertRaises(AttributeError):
            rule.days_per = 2

    def test_equality(self):
        self.assertEqual(home_leave_rule(), home_leave_rule())
        self.assertNotEqual(home_leave_rule(), home_leave_rule(days_per=2))


class TestMonthlyEntitlement(unittest.TestCase):
    """Home Leave 1/20 with nearest-half rounding."""

    def setUp(self):
        self.rule = home_leave_rule()

    def test_26_worked_days(self):
        # 26 / 20 = 1.3 -> nearest half = 1.5.
        self.assertEqual(la.monthly_entitlement(26, self.rule), 1.5)

    def test_20_worked_days(self):
        # Exactly 1.0.
        self.assertEqual(la.monthly_entitlement(20, self.rule), 1.0)

    def test_10_worked_days(self):
        # 10 / 20 = 0.5 exactly.
        self.assertEqual(la.monthly_entitlement(10, self.rule), 0.5)

    def test_9_worked_days_rounds_to_half(self):
        # 9 / 20 = 0.45 -> floor(0.45 * 2 + 0.5) / 2 = floor(1.4) / 2 = 0.5.
        self.assertEqual(la.monthly_entitlement(9, self.rule), 0.5)

    def test_8_worked_days_rounds_to_half(self):
        # 8 / 20 = 0.4 -> floor(1.3) / 2 = 0.5.
        self.assertEqual(la.monthly_entitlement(8, self.rule), 0.5)

    def test_5_worked_days_is_the_rounding_threshold(self):
        # 5 / 20 = 0.25 -> floor(1.0) / 2 = 0.5 (exactly half).
        self.assertEqual(la.monthly_entitlement(5, self.rule), 0.5)

    def test_4_worked_days_rounds_to_zero(self):
        # 4 / 20 = 0.2 -> floor(0.9) / 2 = 0.0.
        self.assertEqual(la.monthly_entitlement(4, self.rule), 0.0)

    def test_2_worked_days_rounds_to_zero(self):
        # 2 / 20 = 0.1 -> floor(0.7) / 2 = 0.0.
        self.assertEqual(la.monthly_entitlement(2, self.rule), 0.0)

    def test_zero_worked_days(self):
        self.assertEqual(la.monthly_entitlement(0, self.rule), 0.0)


class TestRoundingMethods(unittest.TestCase):
    def test_no_rounding_keeps_two_decimals(self):
        # 5 / 20 = 0.25 with round_method "none".
        rule = home_leave_rule(round_method="none")
        self.assertEqual(la.monthly_entitlement(5, rule), 0.25)

    def test_round_up(self):
        rule = home_leave_rule(round_method="up")
        # 5 / 20 = 0.25 -> up to 0.5.
        self.assertEqual(la.monthly_entitlement(5, rule), 0.5)

    def test_round_down(self):
        rule = home_leave_rule(round_method="down")
        # 9 / 20 = 0.45 -> floor half = 0.0.
        self.assertEqual(la.monthly_entitlement(9, rule), 0.0)

    def test_round_down_keeps_exact_half(self):
        rule = home_leave_rule(round_method="down")
        self.assertEqual(la.monthly_entitlement(10, rule), 0.5)

    def test_round_entitlement_direct(self):
        self.assertEqual(la.round_entitlement(0.45, "nearest"), 0.5)
        self.assertEqual(la.round_entitlement(0.45, "up"), 0.5)
        self.assertEqual(la.round_entitlement(0.45, "down"), 0.0)
        self.assertEqual(la.round_entitlement(0.444, "none"), 0.44)


class TestSickLeaveRule(unittest.TestCase):
    def test_one_per_thirty_worked_days(self):
        rule = la.LeaveRule("Sick Leave", days_per=1, per_working_days=30,
                            round_method="Nearest")
        # 30 / 30 = 1.0.
        self.assertEqual(la.monthly_entitlement(30, rule), 1.0)
        # 15 / 30 = 0.5.
        self.assertEqual(la.monthly_entitlement(15, rule), 0.5)


class TestCapsAndService(unittest.TestCase):
    def test_annual_cap_applied(self):
        rule = home_leave_rule(max_annual=18)
        # 400 / 20 = 20 -> capped at 18.
        self.assertEqual(la.monthly_entitlement(400, rule), 18.0)

    def test_entitlement_for_period_capped_at_18(self):
        rule = home_leave_rule(max_annual=18)
        # Full year of 30-day months: 360 / 20 = 18 -> at cap.
        self.assertEqual(la.entitlement_for_period(360, rule, months_elapsed=12), 18.0)

    def test_entitlement_for_period_over_cap(self):
        rule = home_leave_rule(max_annual=18)
        # 400 / 20 = 20 > 18 -> capped at 18.
        self.assertEqual(la.entitlement_for_period(400, rule, months_elapsed=12), 18.0)

    def test_cap_prorated_by_elapsed_months(self):
        rule = home_leave_rule(max_annual=18)
        # Half a year: cap 18 * 6 / 12 = 9; 200 / 20 = 10 -> capped at 9.
        self.assertEqual(la.entitlement_for_period(200, rule, months_elapsed=6), 9.0)

    def test_min_service_days_blocks_short_service(self):
        rule = home_leave_rule(min_service_days=20)
        self.assertEqual(la.monthly_entitlement(10, rule), 0.0)

    def test_min_service_days_allows_longer_service(self):
        rule = home_leave_rule(min_service_days=20)
        # 20 / 20 = 1.0.
        self.assertEqual(la.monthly_entitlement(20, rule), 1.0)

    def test_zero_per_working_days_raises(self):
        rule = home_leave_rule(per_working_days=0)
        with self.assertRaises(ValueError):
            la.monthly_entitlement(20, rule)


class TestRuleFromDoc(unittest.TestCase):
    def test_builds_rule_from_child_row(self):
        doc = SimpleNamespace(
            leave_type="Home Leave",
            days_per=1,
            per_working_days=20,
            round_method="Nearest",
            max_annual=18,
            min_service_days=0,
        )
        rule = la.rule_from_doc(doc)
        self.assertIsInstance(rule, la.LeaveRule)
        self.assertEqual(rule.leave_type, "Home Leave")
        self.assertEqual(rule.days_per, 1.0)
        self.assertEqual(rule.per_working_days, 20)
        self.assertEqual(rule.round_method, "Nearest")
        self.assertEqual(rule.max_annual, 18.0)
        self.assertEqual(rule.min_service_days, 0)

    def test_none_fields_fall_back_to_defaults(self):
        doc = SimpleNamespace(
            leave_type="Sick Leave",
            days_per=None,
            per_working_days=None,
            round_method=None,
            max_annual=None,
            min_service_days=None,
        )
        rule = la.rule_from_doc(doc)
        self.assertEqual(rule.days_per, 1.0)
        self.assertEqual(rule.per_working_days, 20)
        self.assertEqual(rule.round_method, "none")
        self.assertIsNone(rule.max_annual)
        self.assertEqual(rule.min_service_days, 0)

    def test_rule_from_doc_feeds_monthly_entitlement(self):
        doc = SimpleNamespace(
            leave_type="Home Leave",
            days_per=1,
            per_working_days=20,
            round_method="Nearest",
            max_annual=18,
            min_service_days=0,
        )
        rule = la.rule_from_doc(doc)
        self.assertEqual(la.monthly_entitlement(26, rule), 1.5)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
