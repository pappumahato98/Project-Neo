# SPDX-License-Identifier: GPL-3.0-or-later
"""Audit Trail Report (script report).

User activity trail: document changes, comments, views, logins and CBMS submissions.

Engine: ``nepal_compliance.utils.accounting.registers.audit_trail_report``.
"""

from __future__ import annotations



def execute(filters=None):
    from nepal_compliance.utils.accounting.registers import audit_trail_report

    return audit_trail_report(filters or {})
