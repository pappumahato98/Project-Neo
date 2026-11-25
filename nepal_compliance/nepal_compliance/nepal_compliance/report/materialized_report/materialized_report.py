# SPDX-License-Identifier: GPL-3.0-or-later
"""Materialized Report (script report).

Stock materialization: opening, receipts, issues, stock-entry movements and closing per item/warehouse.

Engine: ``nepal_compliance.utils.accounting.registers.materialized_report``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import materialized_report

    return materialized_report(filters or {})
