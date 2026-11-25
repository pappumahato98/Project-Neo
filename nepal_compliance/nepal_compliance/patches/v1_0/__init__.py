# SPDX-License-Identifier: GPL-3.0-or-later
"""v1.0 patches."""

from __future__ import annotations


def init_settings() -> None:
    """Create default settings + custom fields (idempotent, for upgrades)."""
    from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

    from nepal_compliance.setup.custom_fields import get_custom_fields
    from nepal_compliance.setup.install import _create_settings

    create_custom_fields(get_custom_fields(), ignore_validate=True, update=True)
    _create_settings()
