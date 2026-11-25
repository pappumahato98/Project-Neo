# SPDX-License-Identifier: GPL-3.0-or-later
"""Sales Cancellation Register (script report).

Cancelled invoices with reason, cancellation user and CBMS cancellation status - the IRD audit trail.

Engine: ``nepal_compliance.utils.accounting.registers.sales_cancellation_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import sales_cancellation_register

    return sales_cancellation_register(filters or {})
