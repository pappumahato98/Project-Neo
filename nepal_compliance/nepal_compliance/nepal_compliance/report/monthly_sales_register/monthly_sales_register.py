# SPDX-License-Identifier: GPL-3.0-or-later
"""Monthly Sales Register (script report).

Sales aggregated by Nepali (Bikram Sambat) month.

Engine: ``nepal_compliance.utils.accounting.registers.monthly_sales_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import monthly_sales_register

    return monthly_sales_register(filters or {})
