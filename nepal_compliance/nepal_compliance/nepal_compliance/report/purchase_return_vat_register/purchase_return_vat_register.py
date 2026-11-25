# SPDX-License-Identifier: GPL-3.0-or-later
"""Purchase Return VAT Register (script report).

Debit notes (purchase returns) with VAT detail.

Engine: ``nepal_compliance.utils.accounting.registers.purchase_return_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import purchase_return_register

    return purchase_return_register(filters or {})
