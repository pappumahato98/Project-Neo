# SPDX-License-Identifier: GPL-3.0-or-later
"""IRD Central Billing Management System (CBMS) API client.

The Inland Revenue Department's CBMS requires every VAT-registered seller to
sync bills (sales invoices, returns, cancellations) in real time. The REST
API is authenticated per-request with the seller's CBMS credentials, uses
JSON payloads and dot-separated AD dates (``2025.08.01``).

Endpoint paths follow the public CBMS API manual and are fully configurable
via Nepal Compliance Settings, so API revisions on the IRD side never
require a code change.

Transport is injected (``requests`` by default) to keep the client
unit-testable without network access.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

try:  # requests ships with Frappe; the fallback keeps the module importable
    import requests
except ImportError:  # pragma: no cover
    requests = None  # type: ignore[assignment]


class CBMSError(Exception):
    """Base class for CBMS integration errors."""


class CBMSAuthError(CBMSError):
    """401/403 - wrong credentials; never retry automatically."""


class CBMSValidationError(CBMSError):
    """4xx - payload rejected by CBMS; never retry automatically."""


class CBMSUnavailable(CBMSError):
    """5xx/timeout - transient; safe to retry with backoff."""


DEFAULT_ENDPOINTS = {
    "register": "/api/bill/register",
    "return": "/api/bill/return",
    "cancellation": "/api/bill/cancellation",
    "pull": "/api/bill/pull",
    "taxpayer_status": "/api/taxpayer/status",
}


@dataclass
class CBMSConfig:
    base_url: str = "https://irdcbms.gov.np:8080"
    username: str = ""
    password: str = ""
    seller_pan: str = ""
    vat_pan: str = ""
    timeout: int = 30
    verify_ssl: bool = True
    date_format: str = "%Y.%m.%d"
    endpoints: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_ENDPOINTS))


class CBMSClient:
    """Thin, resilient REST client for the IRD CBMS."""

    def __init__(self, config: CBMSConfig, session: Any | None = None) -> None:
        self.config = config
        if session is not None:
            self.session = session
        elif requests is not None:
            self.session = requests.Session()
        else:
            raise CBMSError("no HTTP transport available (install requests)")

    # ------------------------------------------------------------------
    # public API
    # ------------------------------------------------------------------
    def register_bill(self, payload: dict) -> dict:
        """Submit a sales bill (POST)."""
        return self._request("POST", self.config.endpoints["register"], json_body=payload)

    def register_return(self, payload: dict) -> dict:
        """Submit a sales return / credit note (POST)."""
        return self._request("POST", self.config.endpoints["return"], json_body=payload)

    def cancel_bill(self, payload: dict) -> dict:
        """Report a bill cancellation to CBMS (POST)."""
        return self._request("POST", self.config.endpoints["cancellation"], json_body=payload)

    def pull_bills(self, params: dict) -> list[dict]:
        """Pull bills recorded by IRD (GET) for reconciliation."""
        resp = self._request("GET", self.config.endpoints["pull"], params=params)
        if isinstance(resp, dict):
            return resp.get("bills") or resp.get("data") or []
        if isinstance(resp, list):
            return resp
        return []

    def taxpayer_status(self, pan: str) -> dict:
        """Check taxpayer details/status for a PAN (GET)."""
        params = {"pan": pan, "username": self.config.username,
                  "password": self.config.password}
        return self._request("GET", self.config.endpoints["taxpayer_status"], params=params)

    # ------------------------------------------------------------------
    # internals
    # ------------------------------------------------------------------
    def _url(self, path: str) -> str:
        return self.config.base_url.rstrip("/") + "/" + path.lstrip("/")

    def _request(
        self,
        method: str,
        path: str,
        json_body: dict | None = None,
        params: dict | None = None,
    ) -> dict:
        url = self._url(path)
        try:
            resp = self.session.request(
                method,
                url,
                json=json_body,
                params=params,
                timeout=self.config.timeout,
                verify=self.config.verify_ssl,
            )
        except Exception as e:  # requests timeouts / connection errors
            raise CBMSUnavailable(f"CBMS unreachable: {e}") from e

        if resp.status_code in (401, 403):
            raise CBMSAuthError(f"CBMS authentication failed ({resp.status_code})")
        if 400 <= resp.status_code < 500:
            raise CBMSValidationError(
                f"CBMS rejected payload ({resp.status_code}): {resp.text[:500]}"
            )
        if resp.status_code >= 500:
            raise CBMSUnavailable(
                f"CBMS server error ({resp.status_code}): {resp.text[:500]}"
            )

        try:
            return resp.json()
        except ValueError as e:
            raise CBMSError(f"CBMS returned non-JSON response: {resp.text[:500]}") from e


def next_retry_delay(attempts: int, base_minutes: int = 5, cap_hours: int = 24) -> int:
    """Exponential backoff in seconds: base * 2^(n-1), capped."""
    attempts = max(1, int(attempts))
    delay = int(base_minutes) * 60 * (2 ** (attempts - 1))
    return min(delay, int(cap_hours) * 3600)


def response_ok(response: dict) -> bool:
    """Interpret a CBMS JSON response body as success/failure."""
    if not isinstance(response, dict):
        return False
    status = str(response.get("status", "")).strip().lower()
    if status in {"success", "ok", "true"}:
        return True
    if status in {"error", "failed", "false"}:
        return False
    # some responses carry error lists instead of a status field
    if response.get("error_message") or response.get("errors"):
        return False
    return bool(response)
