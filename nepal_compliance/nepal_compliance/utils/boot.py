# SPDX-License-Identifier: GPL-3.0-or-later
"""Boot extensions: expose Nepal Compliance settings to the desk client."""

from __future__ import annotations


def extend_bootinfo(bootinfo: "object") -> None:
    try:
        from nepal_compliance.setup.install import get_settings

        settings = get_settings()
    except Exception:
        return

    bootinfo.nepal_compliance = {
        "show_bs_hints": bool(settings.get("show_bs_hints", 1)),
        "show_bs_in_lists": bool(settings.get("show_bs_in_lists", 1)),
        "bs_date_format": settings.get("bs_date_format") or "%Y-%m-%d",
    }
