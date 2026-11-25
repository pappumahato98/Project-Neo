# SPDX-License-Identifier: GPL-3.0-or-later
"""Monthly Purchase Register (script report).

Purchases aggregated by Nepali (Bikram Sambat) month.

Engine: ``nepal_compliance.utils.accounting.registers.monthly_purchase_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import monthly_purchase_register

    return monthly_purchase_register(filters or {})
