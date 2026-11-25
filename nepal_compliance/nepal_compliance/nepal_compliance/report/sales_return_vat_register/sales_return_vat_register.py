# SPDX-License-Identifier: GPL-3.0-or-later
"""Sales Return VAT Register (script report).

Credit notes (sales returns) with VAT detail.

Engine: ``nepal_compliance.utils.accounting.registers.sales_return_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import sales_return_register

    return sales_return_register(filters or {})
