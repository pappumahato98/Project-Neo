# SPDX-License-Identifier: GPL-3.0-or-later
"""Tests for the IRD CBMS client and payload builders.

The HTTP transport is replaced by a fake session so the client behaviour
(retries classification, error mapping, endpoint wiring) is tested without
network access.
"""

import unittest
from datetime import date

from nepal_compliance.utils.cbms import payload
from nepal_compliance.utils.cbms.client import (
    CBMSAuthError,
    CBMSClient,
    CBMSConfig,
    CBMSError,
    CBMSUnavailable,
    CBMSValidationError,
    next_retry_delay,
    response_ok,
)


# ---------------------------------------------------------------------------
# fakes
# ---------------------------------------------------------------------------
class FakeResponse:
    """Scripted HTTP response."""

    def __init__(self, status_code, json_data=None, text="not-json"):
        self.status_code = status_code
        self._json = json_data
        self.text = text

    def json(self):
        if self._json is None:
            raise ValueError("No JSON object could be decoded")
        return self._json


class FakeSession:
    """Records every request and replays a scripted response or exception."""

    def __init__(self, response=None, exc=None):
        self.calls = []
        self.response = response
        self.exc = exc

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        if self.exc is not None:
            raise self.exc
        return self.response


def make_config(**overrides):
    defaults = dict(
        base_url="https://cbms.example",
        username="u",
        password="p",
        seller_pan="999999999",
    )
    defaults.update(overrides)
    return CBMSConfig(**defaults)


# ---------------------------------------------------------------------------
# backoff + response interpretation
# ---------------------------------------------------------------------------
class TestNextRetryDelay(unittest.TestCase):
    def test_first_attempt(self):
        self.assertEqual(next_retry_delay(1), 300)

    def test_second_attempt(self):
        self.assertEqual(next_retry_delay(2), 600)

    def test_third_attempt(self):
        self.assertEqual(next_retry_delay(3), 1200)

    def test_capped_at_24_hours(self):
        self.assertEqual(next_retry_delay(10), 86400)
        self.assertEqual(next_retry_delay(20), 86400)

    def test_zero_attempts_treated_as_first(self):
        self.assertEqual(next_retry_delay(0), 300)

    def test_negative_attempts_treated_as_first(self):
        self.assertEqual(next_retry_delay(-4), 300)


class TestResponseOK(unittest.TestCase):
    def test_success_status(self):
        self.assertTrue(response_ok({"status": "Success"}))

    def test_case_insensitive(self):
        self.assertTrue(response_ok({"status": "success"}))

    def test_error_message_key(self):
        self.assertFalse(response_ok({"error_message": "x"}))

    def test_error_status(self):
        self.assertFalse(response_ok({"status": "Error"}))

    def test_empty_dict(self):
        self.assertFalse(response_ok({}))

    def test_non_dict_is_false(self):
        self.assertFalse(response_ok("Success"))
        self.assertFalse(response_ok([1, 2]))
        self.assertFalse(response_ok(None))

    def test_errors_list_is_failure(self):
        self.assertFalse(response_ok({"errors": ["bad pan"]}))

    def test_ok_status(self):
        self.assertTrue(response_ok({"status": "OK"}))


# ---------------------------------------------------------------------------
# client
# ---------------------------------------------------------------------------
class TestCBMSClient(unittest.TestCase):
    def test_register_bill_posts_to_register_endpoint(self):
        session = FakeSession(FakeResponse(200, {"status": "Success"}))
        client_ = CBMSClient(make_config(), session=session)
        out = client_.register_bill({"ref_id": "SAL-0001"})
        self.assertEqual(out, {"status": "Success"})
        self.assertEqual(len(session.calls), 1)
        method, url, kwargs = session.calls[0]
        self.assertEqual(method, "POST")
        self.assertEqual(url, "https://cbms.example/api/bill/register")
        self.assertEqual(kwargs["json"], {"ref_id": "SAL-0001"})

    def test_request_passes_timeout_and_ssl_verification(self):
        session = FakeSession(FakeResponse(200, {"status": "Success"}))
        config = make_config(timeout=45, verify_ssl=False)
        CBMSClient(config, session=session).register_bill({"ref_id": "X"})
        _, _, kwargs = session.calls[0]
        self.assertEqual(kwargs["timeout"], 45)
        self.assertFalse(kwargs["verify"])

    def test_401_raises_auth_error(self):
        session = FakeSession(FakeResponse(401, text="unauthorized"))
        with self.assertRaises(CBMSAuthError):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_403_raises_auth_error(self):
        session = FakeSession(FakeResponse(403, text="forbidden"))
        with self.assertRaises(CBMSAuthError):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_400_raises_validation_error(self):
        session = FakeSession(FakeResponse(400, text="bad request"))
        with self.assertRaises(CBMSValidationError):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_422_raises_validation_error(self):
        session = FakeSession(FakeResponse(422, text="unprocessable"))
        with self.assertRaises(CBMSValidationError):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_500_raises_unavailable(self):
        session = FakeSession(FakeResponse(500, text="server error"))
        with self.assertRaises(CBMSUnavailable):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_503_raises_unavailable(self):
        session = FakeSession(FakeResponse(503, text="overloaded"))
        with self.assertRaises(CBMSUnavailable):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_timeout_raises_unavailable(self):
        session = FakeSession(exc=TimeoutError("connection timed out"))
        with self.assertRaises(CBMSUnavailable):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_non_json_success_raises_cbms_error(self):
        session = FakeSession(FakeResponse(200, None, text="<html>oops</html>"))
        with self.assertRaises(CBMSError):
            CBMSClient(make_config(), session=session).register_bill({})

    def test_pull_bills_returns_bills_list(self):
        bills = [{"ref_id": "SAL-0001"}, {"ref_id": "SAL-0002"}]
        session = FakeSession(FakeResponse(200, {"bills": bills}))
        out = CBMSClient(make_config(), session=session).pull_bills(
            {"username": "u", "password": "p"}
        )
        self.assertEqual(out, bills)
        method, url, kwargs = session.calls[0]
        self.assertEqual(method, "GET")
        self.assertEqual(url, "https://cbms.example/api/bill/pull")
        self.assertEqual(kwargs["params"], {"username": "u", "password": "p"})

    def test_pull_bills_falls_back_to_data_key(self):
        session = FakeSession(FakeResponse(200, {"data": [{"ref_id": "X"}]}))
        out = CBMSClient(make_config(), session=session).pull_bills({})
        self.assertEqual(out, [{"ref_id": "X"}])

    def test_cancel_bill_posts_to_cancellation_endpoint(self):
        session = FakeSession(FakeResponse(200, {"status": "Success"}))
        CBMSClient(make_config(), session=session).cancel_bill({"ref_id": "SAL-0001"})
        method, url, _ = session.calls[0]
        self.assertEqual(method, "POST")
        self.assertEqual(url, "https://cbms.example/api/bill/cancellation")

    def test_register_return_posts_to_return_endpoint(self):
        session = FakeSession(FakeResponse(200, {"status": "Success"}))
        CBMSClient(make_config(), session=session).register_return({"ref_id": "CRN-1"})
        method, url, _ = session.calls[0]
        self.assertEqual(method, "POST")
        self.assertEqual(url, "https://cbms.example/api/bill/return")

    def test_error_hierarchy(self):
        # Auth/Validation/Unavailable are all CBMSError; retry logic keys
        # off these classes.
        for exc in (CBMSAuthError, CBMSValidationError, CBMSUnavailable):
            self.assertTrue(issubclass(exc, CBMSError))


# ---------------------------------------------------------------------------
# payload helpers
# ---------------------------------------------------------------------------
class TestPayloadMoneyAndDate(unittest.TestCase):
    def test_money_rounds_half_up(self):
        self.assertEqual(payload.money(1234.567), 1234.57)

    def test_money_none_is_zero(self):
        self.assertEqual(payload.money(None), 0.0)

    def test_money_string_input(self):
        self.assertEqual(payload.money("1234.5"), 1234.5)

    def test_cbms_date_from_date_object(self):
        self.assertEqual(payload.cbms_date(date(2025, 8, 1), "%Y.%m.%d"), "2025.08.01")

    def test_cbms_date_from_iso_string(self):
        self.assertEqual(payload.cbms_date("2025-08-01"), "2025.08.01")

    def test_cbms_date_default_format_is_dotted(self):
        self.assertEqual(payload.cbms_date(date(2025, 8, 1)), "2025.08.01")


class TestBuildRegisterPayload(unittest.TestCase):
    def setUp(self):
        self.config = make_config(date_format="%Y.%m.%d")
        self.invoice = {
            "name": "SAL-0001",
            "posting_date": date(2025, 8, 1),
            "customer_name": "Test Buyer",
            "customer_pan": "123456789",
            "taxable_amount": 1000,
            "vat_amount": 130,
            "exempt_amount": 0,
            "discount": 0,
            "total_amount": 1130,
        }

    def test_expected_payload(self):
        out = payload.build_register_payload(self.invoice, self.config)
        self.assertEqual(out["username"], "u")
        self.assertEqual(out["password"], "p")
        self.assertEqual(out["seller_pan"], "999999999")
        self.assertEqual(out["buyer_pan"], "123456789")
        self.assertEqual(out["buyer_name"], "Test Buyer")
        self.assertEqual(out["ref_id"], "SAL-0001")
        self.assertEqual(out["invoice_number"], "SAL-0001")
        self.assertEqual(out["invoice_date"], "2025.08.01")
        self.assertEqual(out["taxable_amount_vat"], 1000.0)
        self.assertEqual(out["vat"], 130.0)
        self.assertEqual(out["taxable_amount_nv"], 0.0)
        self.assertEqual(out["excise_amount"], 0.0)
        self.assertEqual(out["discount"], 0.0)
        self.assertEqual(out["total_amount"], 1130.0)

    def test_money_values_are_floats(self):
        out = payload.build_register_payload(self.invoice, self.config)
        for key in ("taxable_amount_vat", "vat", "total_amount", "excise_amount"):
            self.assertIsInstance(out[key], float, msg=key)

    def test_missing_customer_pan_becomes_empty(self):
        invoice = dict(self.invoice, customer_pan=None)
        out = payload.build_register_payload(invoice, self.config)
        self.assertEqual(out["buyer_pan"], "")

    def test_buyer_pan_truncated_to_nine_digits(self):
        invoice = dict(self.invoice, customer_pan="1234567890123")
        out = payload.build_register_payload(invoice, self.config)
        self.assertEqual(out["buyer_pan"], "123456789")

    def test_amounts_rounded_to_two_decimals(self):
        invoice = dict(
            self.invoice,
            taxable_amount=1000.555,
            vat_amount=130.004,
            total_amount=1130.999,
        )
        out = payload.build_register_payload(invoice, self.config)
        self.assertEqual(out["taxable_amount_vat"], 1000.56)
        self.assertEqual(out["vat"], 130.0)
        self.assertEqual(out["total_amount"], 1131.0)


class TestBuildCancelPayload(unittest.TestCase):
    def test_cancellation_payload(self):
        config = make_config()
        out = payload.build_cancel_payload(
            {"name": "SAL-0001", "posting_date": date(2025, 8, 1)},
            "wrong buyer",
            config,
        )
        self.assertEqual(out["username"], "u")
        self.assertEqual(out["seller_pan"], "999999999")
        self.assertEqual(out["invoice_number"], "SAL-0001")
        self.assertEqual(out["ref_id"], "SAL-0001")
        self.assertEqual(out["invoice_date"], "2025.08.01")
        self.assertEqual(out["cancellation_reason"], "wrong buyer")

    def test_reason_truncated_to_250_chars(self):
        config = make_config()
        out = payload.build_cancel_payload(
            {"name": "SAL-0001", "posting_date": date(2025, 8, 1)},
            "x" * 300,
            config,
        )
        self.assertEqual(len(out["cancellation_reason"]), 250)


class TestBuildReturnPayload(unittest.TestCase):
    def test_return_payload(self):
        config = make_config()
        credit_note = {
            "name": "CRN-0001",
            "posting_date": date(2025, 8, 5),
            "customer_name": "Test Buyer",
            "customer_pan": "123456789",
            "taxable_amount": 1000,
            "vat_amount": 130,
            "exempt_amount": 0,
            "discount": 0,
            "total_amount": 1130,
        }
        original = {"name": "SAL-0001", "posting_date": date(2025, 8, 1)}
        out = payload.build_return_payload(credit_note, original, config)
        self.assertEqual(out["credit_note_number"], "CRN-0001")
        self.assertEqual(out["ref_id"], "CRN-0001")
        self.assertEqual(out["credit_note_date"], "2025.08.05")
        self.assertEqual(out["original_invoice_number"], "SAL-0001")
        self.assertEqual(out["original_invoice_date"], "2025.08.01")
        # Register fields are inherited too.
        self.assertEqual(out["seller_pan"], "999999999")
        self.assertEqual(out["buyer_pan"], "123456789")
        self.assertEqual(out["total_amount"], 1130.0)

    def test_cancel_payload_with_date_variant(self):
        config = make_config()
        out = payload.build_cancel_payload_with_date(
            "SAL-0001", date(2025, 8, 1), "duplicate", config
        )
        self.assertEqual(out["invoice_number"], "SAL-0001")
        self.assertEqual(out["cancellation_reason"], "duplicate")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
