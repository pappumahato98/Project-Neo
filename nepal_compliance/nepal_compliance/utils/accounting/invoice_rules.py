# SPDX-License-Identifier: GPL-3.0-or-later
"""Pure invoice-numbering and print-copy rules mandated by the IRD.

* Invoice numbers must be auto-incremented and strictly chronological:
  a new invoice cannot carry a posting date earlier than the latest issued
  invoice of the same series (anti-backdating rule).
* Re-prints must be labelled ``Copy N of Original``; only the first print is
  the original.
"""

from __future__ import annotations

from datetime import date

DEFAULT_COPY_FORMAT = "Copy {n} of Original"


class ChronologyError(ValueError):
    """Raised when an invoice would break strict chronological numbering."""


def ensure_chronological(
    proposed_date: date | str,
    latest_issued_date: date | str | None,
    block: bool = True,
) -> None:
    """Validate the IRD anti-backdating rule.

    ``latest_issued_date`` is the greatest posting date among already
    submitted invoices of the same series/company. ``proposed_date`` must not
    be earlier. When ``block`` is False the call is a no-op (setting toggles
    the behaviour at the doc_events layer).
    """
    if not block or latest_issued_date is None:
        return

    def _d(v: date | str) -> date:
        if isinstance(v, date):
            return v
        return date.fromisoformat(str(v)[:10])

    if _d(proposed_date) < _d(latest_issued_date):
        raise ChronologyError(
            f"Invoice date {proposed_date} is earlier than the latest issued "
            f"invoice ({latest_issued_date}). Nepali VAT rules require strictly "
            "chronological invoice numbering - backdating is not allowed."
        )


def print_copy_label(count: int, fmt: str | None = None) -> str:
    """Label for the Nth print of an invoice.

    ``count`` 1 -> 'Original'; count 2+ -> 'Copy 2 of Original' (fmt
    configurable from Nepal Compliance Settings).
    """
    n = int(count)
    if n <= 1:
        return "Original"
    return (fmt or DEFAULT_COPY_FORMAT).format(n=n)
