# SPDX-License-Identifier: GPL-3.0-or-later
"""SQL Query Audit Log (script report).

Sampled SQL statements executed through frappe.db.sql (enable in Nepal Compliance Settings).

Engine: ``nepal_compliance.utils.accounting.registers.sql_query_audit_report``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import sql_query_audit_report

    return sql_query_audit_report(filters or {})
