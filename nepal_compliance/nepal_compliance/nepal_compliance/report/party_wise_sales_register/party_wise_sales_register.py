# SPDX-License-Identifier: GPL-3.0-or-later
"""Party Wise Sales Register (script report).

Sales aggregated per customer with PAN.

Engine: ``nepal_compliance.utils.accounting.registers.party_wise_sales_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import party_wise_sales_register

    return party_wise_sales_register(filters or {})
