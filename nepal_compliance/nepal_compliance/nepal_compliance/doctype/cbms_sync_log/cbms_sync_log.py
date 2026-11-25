# SPDX-License-Identifier: GPL-3.0-or-later
"""CBMS Sync Log controller."""

from __future__ import annotations

import datetime

from frappe.model.document import Document

from nepal_compliance.utils.cbms.client import next_retry_delay


class CBMSSyncLog(Document):
    def before_insert(self) -> None:
        if not self.next_retry_at:
            self.next_retry_at = self.get_next_retry(self.attempts or 0)

    @staticmethod
    def get_next_retry(attempts: int) -> str:
        delay = next_retry_delay((attempts or 0) + 1)
        return (
            datetime.datetime.now() + datetime.timedelta(seconds=delay)
        ).strftime("%Y-%m-%d %H:%M:%S")
