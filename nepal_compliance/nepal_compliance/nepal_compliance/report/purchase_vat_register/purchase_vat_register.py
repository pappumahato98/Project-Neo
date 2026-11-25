# SPDX-License-Identifier: GPL-3.0-or-later
"""Purchase VAT Register (script report).

Purchase invoices with local/import/capital-goods split and VAT credit.

Engine: ``nepal_compliance.utils.accounting.registers.purchase_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import purchase_register

    return purchase_register(filters or {})
