# SPDX-License-Identifier: GPL-3.0-or-later
"""Sales VAT Register (script report).

Sales invoices with taxable/exempt/export split and VAT, filterable by Bikram Sambat dates or fiscal year.

Engine: ``nepal_compliance.utils.accounting.registers.sales_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import sales_register

    return sales_register(filters or {})
