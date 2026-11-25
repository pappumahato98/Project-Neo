# SPDX-License-Identifier: GPL-3.0-or-later
"""Nepal Compliance Settings (Single DocType controller."""

from __future__ import annotations

import frappe
from frappe import _
from frappe.model.document import Document

from nepal_compliance.utils.fiscal_year import normalize_fy_label


class NepalComplianceSettings(Document):
    def validate(self) -> None:
        if self.default_tax_fy:
            try:
                self.default_tax_fy = normalize_fy_label(self.default_tax_fy)
            except ValueError:
                frappe.throw(
                    _("Invalid fiscal year label {0} (expected e.g. 2082/83)").format(
                        self.default_tax_fy
                    )
                )
        if self.cbms_enabled and not (self.cbms_username and self.cbms_seller_pan):
            frappe.throw(
                _("CBMS username and Seller PAN are required when CBMS sync is enabled"),
                title=_("Nepal Compliance"),
            )

    @frappe.whitelist()
    def test_connection(self) -> dict:
        from nepal_compliance.utils.cbms.sync import test_cbms_connection

        return test_cbms_connection()
