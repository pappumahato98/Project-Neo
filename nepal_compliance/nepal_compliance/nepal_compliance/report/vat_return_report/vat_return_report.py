# SPDX-License-Identifier: GPL-3.0-or-later
"""VAT Return Report (script report).

VAT return summary (output tax, input credit, net payable) for a fiscal year or BS month.

Engine: ``nepal_compliance.utils.accounting.registers.vat_return_report``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import vat_return_report

    return vat_return_report(filters or {})
