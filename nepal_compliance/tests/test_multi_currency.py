# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for NRB multi-currency helpers: tolerant payload parsing, per-unit
rate picking, NPR conversion and FX gain/loss."""

import unittest

from nepal_compliance.utils.accounting import multi_currency as mc


class TestParseNRBPayload(unittest.TestCase):
    def test_current_api_shape(self):
        payload = {
            "date": "2025-08-01",
            "payload": [
                {"currency": {"en": "USD"}, "unit": 1, "buy": "134.50", "sell": "135.20"}
            ],
        }
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(len(rates), 1)
        self.assertEqual(rates[0]["currency"], "USD")
        self.assertEqual(rates[0]["unit"], 1.0)
        self.assertEqual(rates[0]["buy"], 134.5)
        self.assertEqual(rates[0]["sell"], 135.2)

    def test_older_api_shape_payload_data(self):
        payload = {
            "payload": {
                "data": [
                    {"currency": {"en": "USD"}, "unit": 1,
                     "buy": "134.50", "sell": "135.20"}
                ]
            }
        }
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(len(rates), 1)
        self.assertEqual(rates[0]["currency"], "USD")
        self.assertEqual(rates[0]["buy"], 134.5)

    def test_bare_list(self):
        payload = [{"currency": "USD", "unit": 1, "buy": "134.50", "sell": "135.20"}]
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(len(rates), 1)
        self.assertEqual(rates[0]["currency"], "USD")

    def test_currency_as_plain_string(self):
        payload = [{"currency": "EUR", "unit": 1, "buy": "145.00", "sell": "146.00"}]
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(rates[0]["currency"], "EUR")
        self.assertEqual(rates[0]["buy"], 145.0)

    def test_currency_uppercased(self):
        payload = [{"currency": "usd", "unit": 1, "buy": "134.50", "sell": "135.20"}]
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(rates[0]["currency"], "USD")

    def test_malformed_rows_skipped(self):
        payload = {
            "payload": [
                {"currency": {"en": "USD"}, "unit": 1,
                 "buy": "134.50", "sell": "135.20"},
                "junk-row",                                # not a dict
                {"unit": 1, "buy": "1", "sell": "2"},       # no currency
                {"currency": "EUR", "unit": 1,
                 "buy": "not-a-number", "sell": "2"},       # unparseable number
            ]
        }
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(len(rates), 1)
        self.assertEqual(rates[0]["currency"], "USD")

    def test_empty_payload(self):
        self.assertEqual(mc.parse_nrb_payload({}), [])
        self.assertEqual(mc.parse_nrb_payload({"payload": []}), [])
        self.assertEqual(mc.parse_nrb_payload(None), [])

    def test_buying_selling_aliases(self):
        payload = [
            {"currency": "GBP", "unit": 1, "buying": "180.10", "selling": "181.20"}
        ]
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(rates[0]["buy"], 180.1)
        self.assertEqual(rates[0]["sell"], 181.2)

    def test_unit_defaults_to_one(self):
        payload = [{"currency": "USD", "buy": "134.50", "sell": "135.20"}]
        rates = mc.parse_nrb_payload(payload)
        self.assertEqual(rates[0]["unit"], 1.0)


class TestPickRate(unittest.TestCase):
    def setUp(self):
        self.rates = mc.parse_nrb_payload(
            [{"currency": {"en": "USD"}, "unit": 1, "buy": "134.50", "sell": "135.20"}]
        )

    def test_buy_rate_case_insensitive(self):
        self.assertEqual(mc.pick_rate(self.rates, "usd", "buy"), 134.5)

    def test_sell_rate(self):
        self.assertEqual(mc.pick_rate(self.rates, "USD", "sell"), 135.2)

    def test_unit_100_scaling(self):
        # NRB quotes JPY per 100 units.
        rates = [{"currency": "JPY", "unit": 100, "buy": "118.50", "sell": "119.20"}]
        self.assertEqual(mc.pick_rate(rates, "JPY", "sell"), 1.192)
        self.assertEqual(mc.pick_rate(rates, "JPY", "buy"), 1.185)

    def test_unknown_currency_returns_none(self):
        self.assertIsNone(mc.pick_rate(self.rates, "XXX", "buy"))

    def test_default_direction_is_buy(self):
        self.assertEqual(mc.pick_rate(self.rates, "USD"), 134.5)

    def test_invalid_direction_falls_back_to_buy(self):
        self.assertEqual(mc.pick_rate(self.rates, "USD", "sideways"), 134.5)


class TestNPRAmount(unittest.TestCase):
    def test_conversion(self):
        self.assertEqual(mc.npr_amount(10, 134.5), 1345.0)

    def test_rounds_to_paisa(self):
        self.assertEqual(mc.npr_amount(10.555, 1.333), 14.07)

    def test_zero(self):
        self.assertEqual(mc.npr_amount(0, 134.5), 0.0)


class TestFXGainLoss(unittest.TestCase):
    def test_gain(self):
        self.assertEqual(
            mc.fx_gain_loss(13450, 13500), {"difference": 50.0, "type": "gain"}
        )

    def test_loss(self):
        self.assertEqual(
            mc.fx_gain_loss(13500, 13450), {"difference": -50.0, "type": "loss"}
        )

    def test_none(self):
        self.assertEqual(
            mc.fx_gain_loss(13450, 13450), {"difference": 0.0, "type": "none"}
        )

    def test_rounds_to_paisa(self):
        result = mc.fx_gain_loss(100.0, 100.555)
        self.assertEqual(result["difference"], 0.56)
        self.assertEqual(result["type"], "gain")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
