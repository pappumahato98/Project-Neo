# SPDX-License-Identifier: GPL-3.0-or-later
"""Landing Cost Report (script report).

Landed cost vouchers: item-wise basic amount, landed charges and unit landed cost.

Engine: ``nepal_compliance.utils.accounting.registers.landing_cost_report``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import landing_cost_report

    return landing_cost_report(filters or {})
