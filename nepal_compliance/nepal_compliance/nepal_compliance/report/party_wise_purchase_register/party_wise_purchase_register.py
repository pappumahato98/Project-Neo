# SPDX-License-Identifier: GPL-3.0-or-later
"""Party Wise Purchase Register (script report).

Purchases aggregated per supplier with PAN.

Engine: ``nepal_compliance.utils.accounting.registers.party_wise_purchase_register``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import party_wise_purchase_register

    return party_wise_purchase_register(filters or {})
