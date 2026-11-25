# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for the Nepal employment income tax engine.

Goldens follow the 500,000 (individual) / 600,000 (household) one-percent
slab structure with 10/20/30/36% progression, unchanged from FY 2079/80
through FY 2082/83.
"""

import unittest

from nepal_compliance.utils.payroll import tax


class TestRound2(unittest.TestCase):
    def test_half_up_not_bankers(self):
        # Python's round() would give 2.67 (banker's rounding); tax law
        # requires half-up.
        self.assertEqual(tax.round2(2.675), 2.68)

    def test_exact_half_stays(self):
        self.assertEqual(tax.round2(2.5), 2.5)

    def test_decimal_str_semantics(self):
        # 0.125 is exactly representable... via Decimal(str(0.125)) -> "0.125"
        # -> half-up -> 0.13.
        self.assertEqual(tax.round2(0.125), 0.13)

    def test_negative_uses_decimal_str(self):
        # Decimal(str(-1.005)) == Decimal("-1.005") -> half-up away from zero.
        self.assertEqual(tax.round2(-1.005), -1.01)

    def test_returns_float(self):
        self.assertIsInstance(tax.round2(1.005), float)


class TestComputeTaxIndividual(unittest.TestCase):
    """Goldens for FY 2082/83, individual (unmarried) filing."""

    def test_zero_income(self):
        self.assertEqual(tax.compute_tax(0, "individual"), 0.0)

    def test_one_lakh_in_first_slab(self):
        # 100,000 * 1% = 1,000.
        self.assertEqual(tax.compute_tax(100000, "individual"), 1000.0)

    def test_at_first_threshold(self):
        # 500,000 * 1% = 5,000.
        self.assertEqual(tax.compute_tax(500000, "individual"), 5000.0)

    def test_second_slab(self):
        # 5,000 + 200,000 * 10% = 25,000.
        self.assertEqual(tax.compute_tax(700000, "individual"), 25000.0)

    def test_third_slab(self):
        # 5,000 + 20,000 + 300,000 * 20% = 85,000.
        self.assertEqual(tax.compute_tax(1000000, "individual"), 85000.0)

    def test_fourth_slab(self):
        # 85,000 + 1,000,000 * 30% = 385,000.
        self.assertEqual(tax.compute_tax(2000000, "individual"), 385000.0)

    def test_top_slab(self):
        # 385,000 + 1,000,000 * 36% = 745,000.
        self.assertEqual(tax.compute_tax(3000000, "individual"), 745000.0)

    def test_negative_income_clamped_to_zero(self):
        self.assertEqual(tax.compute_tax(-50000, "individual"), 0.0)


class TestComputeTaxHousehold(unittest.TestCase):
    """Goldens for FY 2082/83, household (married filing jointly)."""

    def test_at_first_threshold(self):
        # 600,000 * 1% = 6,000.
        self.assertEqual(tax.compute_tax(600000, "household"), 6000.0)

    def test_second_slab(self):
        # 6,000 + 200,000 * 10% = 26,000.
        self.assertEqual(tax.compute_tax(800000, "household"), 26000.0)

    def test_third_slab(self):
        # 6,000 + 20,000 + 300,000 * 20% = 86,000.
        self.assertEqual(tax.compute_tax(1100000, "household"), 86000.0)

    def test_fourth_slab(self):
        # 86,000 + 1,000,000 * 30% = 386,000.
        self.assertEqual(tax.compute_tax(2100000, "household"), 386000.0)

    def test_top_slab(self):
        # 386,000 + 900,000 * 36% = 710,000.
        self.assertEqual(tax.compute_tax(3000000, "household"), 710000.0)


class TestPresetYears(unittest.TestCase):
    """FY 2079/80..2082/83 share identical slab presets."""

    def test_2080_81_individual_matches_2082_83(self):
        for income in (100000, 500000, 700000, 1000000, 2000000, 3000000):
            self.assertEqual(
                tax.compute_tax(income, "individual", "2080/81"),
                tax.compute_tax(income, "individual", "2082/83"),
                msg=f"individual {income}",
            )

    def test_2080_81_household_matches_2082_83(self):
        for income in (600000, 800000, 1100000, 2100000, 3000000):
            self.assertEqual(
                tax.compute_tax(income, "household", "2080/81"),
                tax.compute_tax(income, "household", "2082/83"),
                msg=f"household {income}",
            )

    def test_2079_80_golden(self):
        self.assertEqual(tax.compute_tax(500000, "individual", "2079/80"), 5000.0)
        self.assertEqual(tax.compute_tax(1100000, "household", "2079/80"), 86000.0)

    def test_all_four_supported_years(self):
        for fy in ("2079/80", "2080/81", "2081/82", "2082/83"):
            self.assertEqual(tax.compute_tax(1000000, "individual", fy), 85000.0)


class TestComputeTaxBreakdown(unittest.TestCase):
    def test_slab_taxes_sum_to_total(self):
        breakdown, total = tax.compute_tax_breakdown(1234567, "individual")
        self.assertEqual(
            tax.round2(sum(slab["tax"] for slab in breakdown)), total
        )
        self.assertEqual(total, 155370.1)

    def test_breakdown_structure(self):
        breakdown, total = tax.compute_tax_breakdown(700000, "individual")
        self.assertEqual(len(breakdown), 2)
        self.assertEqual(breakdown[0]["portion"], 500000.0)
        self.assertEqual(breakdown[0]["rate"], 0.01)
        self.assertEqual(breakdown[0]["tax"], 5000.0)
        self.assertEqual(breakdown[1]["portion"], 200000.0)
        self.assertEqual(breakdown[1]["rate"], 0.10)
        self.assertEqual(breakdown[1]["tax"], 20000.0)
        self.assertEqual(total, 25000.0)

    def test_breakdown_empty_below_threshold_zero(self):
        breakdown, total = tax.compute_tax_breakdown(0, "individual")
        self.assertEqual(breakdown, [])
        self.assertEqual(total, 0.0)

    def test_compute_tax_matches_breakdown_total(self):
        _, total = tax.compute_tax_breakdown(1234567, "individual")
        self.assertEqual(total, tax.compute_tax(1234567, "individual"))


class TestSSFDeductible(unittest.TestCase):
    def test_combined_contributions_below_caps(self):
        # 66,000 + 120,000 = 186,000; caps are 400,000 and 500,000.
        self.assertEqual(tax.ssf_deductible(1200000, 66000, 120000), 186000.0)

    def test_capped_at_one_third_of_remuneration(self):
        # 1,200,000 / 3 = 400,000 < 500,000; combined 650,000 -> 400,000.
        self.assertEqual(tax.ssf_deductible(1200000, 250000, 400000), 400000.0)

    def test_capped_at_500k_for_high_earner(self):
        # 3,000,000 / 3 = 1,000,000 > 500,000; combined 800,000 -> 500,000.
        self.assertEqual(tax.ssf_deductible(3000000, 300000, 500000), 500000.0)

    def test_negative_contributions_clamped(self):
        self.assertEqual(tax.ssf_deductible(1200000, -1000, 120000), 120000.0)


class TestEPFCITDeductible(unittest.TestCase):
    def test_combined_below_cap(self):
        # 60,000 + 100,000 = 160,000 < 300,000 and < 400,000.
        self.assertEqual(tax.epf_cit_deductible(1200000, 60000, 100000), 160000.0)

    def test_capped_at_300k(self):
        # Combined 400,000 -> 300,000 (1,200,000 / 3 = 400,000 > 300,000).
        self.assertEqual(tax.epf_cit_deductible(1200000, 200000, 200000), 300000.0)


class TestSingleWomanRebate(unittest.TestCase):
    def test_ten_percent(self):
        self.assertEqual(tax.single_woman_rebate(100000), 10000.0)

    def test_zero_tax_gives_zero_rebate(self):
        self.assertEqual(tax.single_woman_rebate(0), 0.0)

    def test_negative_tax_clamped(self):
        self.assertEqual(tax.single_woman_rebate(-50), 0.0)


class TestResolveFilingStatus(unittest.TestCase):
    def test_married_spouse_no_income_is_household(self):
        self.assertEqual(tax.resolve_filing_status("Married", False), "household")

    def test_married_spouse_with_income_is_individual(self):
        self.assertEqual(tax.resolve_filing_status("Married", True), "individual")

    def test_unmarried_is_individual(self):
        self.assertEqual(tax.resolve_filing_status("Unmarried", False), "individual")

    def test_none_status_is_individual(self):
        self.assertEqual(tax.resolve_filing_status(None, True), "individual")
        self.assertEqual(tax.resolve_filing_status(None, False), "individual")

    def test_case_insensitive(self):
        self.assertEqual(tax.resolve_filing_status("married", False), "household")
        self.assertEqual(tax.resolve_filing_status("MARRIED", False), "household")

    def test_divorced_is_individual(self):
        self.assertEqual(tax.resolve_filing_status("Divorced", False), "individual")

    def test_empty_string_is_individual(self):
        self.assertEqual(tax.resolve_filing_status("", False), "individual")


class TestAnnualTaxProjection(unittest.TestCase):
    def test_projection_from_year_start(self):
        result = tax.annual_tax_projection(
            monthly_taxable=100000,
            months_elapsed=0,
            ytd_taxable=0,
            filing_status="individual",
            fy_label="2082/83",
        )
        self.assertEqual(result["projected_annual_taxable"], 1200000.0)
        # 5,000 + 20,000 + 60,000 + 200,000 * 30% = 145,000.
        self.assertEqual(result["annual_tax"], 145000.0)
        self.assertEqual(
            result["annual_tax"], tax.compute_tax(1200000, "individual")
        )
        self.assertEqual(result["monthly_tax"], 12083.33)

    def test_projection_mid_year(self):
        # 6 months elapsed, 600,000 YTD + 6 * 100,000 = 1,200,000 projected.
        result = tax.annual_tax_projection(
            monthly_taxable=100000,
            months_elapsed=6,
            ytd_taxable=600000,
            filing_status="individual",
            fy_label="2082/83",
        )
        self.assertEqual(result["projected_annual_taxable"], 1200000.0)
        self.assertEqual(result["annual_tax"], 145000.0)

    def test_projection_includes_breakdown(self):
        result = tax.annual_tax_projection(100000, 0, 0, "individual", "2082/83")
        self.assertIn("breakdown", result)
        self.assertTrue(result["breakdown"])

    def test_projection_clamps_negative_months(self):
        result = tax.annual_tax_projection(100000, -3, 0, "individual", "2082/83")
        self.assertEqual(result["projected_annual_taxable"], 1200000.0)


class TestUnknownFiscalYear(unittest.TestCase):
    def test_compute_tax_raises_for_unknown_fy(self):
        with self.assertRaises(ValueError):
            tax.compute_tax(500000, "individual", "2070/71")

    def test_compute_tax_breakdown_raises_for_unknown_fy(self):
        with self.assertRaises(ValueError):
            tax.compute_tax_breakdown(500000, "individual", "2070/71")

    def test_get_preset_returns_preset_dict(self):
        preset = tax.get_preset("2082/83")
        self.assertIsInstance(preset, dict)
        self.assertIn("individual", preset)
        self.assertIn("household", preset)

    def test_get_preset_raises_for_unknown_fy(self):
        with self.assertRaises(ValueError):
            tax.get_preset("2070/71")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
