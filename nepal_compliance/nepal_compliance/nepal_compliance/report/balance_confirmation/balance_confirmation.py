# SPDX-License-Identifier: GPL-3.0-or-later
"""Balance Confirmation (script report).

Party balances (GL) as of a Bikram Sambat date, for confirmation letters.

Engine: ``nepal_compliance.utils.accounting.registers.balance_confirmation``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import balance_confirmation

    return balance_confirmation(filters or {})
