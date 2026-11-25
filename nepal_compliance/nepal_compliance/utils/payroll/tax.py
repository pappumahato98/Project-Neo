# SPDX-License-Identifier: GPL-3.0-or-later
"""Nepal employment income tax engine (pure Python).

Implements progressive tax slabs for salaried individuals per the Income Tax
Act, with the two filing statuses recognised for employment income:

* ``individual``  - unmarried / spouse also has income
* ``household``   - married filing jointly (only one spouse with income)

Slab presets are shipped for FY 2079/80 onwards (the 500,000 / 600,000
structure). For any other year, define slaves via the ERPNext ``Income Tax
Slab`` doctype (``custom_is_nepal_employment_slab``) and the payroll hook
will use them instead of the built-in preset.

SSF (Social Security Fund) contributors exclude the combined contribution
(11% employee + 20% employer) up to the lower of 1/3 of remuneration or
NPR 500,000. Non-SSF employees get EPF + CIT exclusions capped at NPR 300,000
(1/3 of remuneration). A 10% rebate applies to a single woman whose only
income is remuneration.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable, Literal, TypedDict

FilingStatus = Literal["individual", "household"]

SSF_EMPLOYEE_RATE = 0.11
SSF_EMPLOYER_RATE = 0.20
SSF_CAP = 500_000.0
EPF_CIT_CAP = 300_000.0
SINGLE_WOMAN_REBATE_RATE = 0.10

SlabRow = tuple[float | None, float]  # (width of slab; None = remaining, rate)


class SlabPreset(TypedDict):
    individual: list[SlabRow]
    household: list[SlabRow]


_PRESET_5_7_10_20_30_36: dict[str, list[SlabRow]] = {
    # FY 2079/80 through FY 2082/83 (budgets 2022/23 - 2025/26)
    "individual": [
        (500_000.0, 0.01),
        (200_000.0, 0.10),
        (300_000.0, 0.20),
        (1_000_000.0, 0.30),
        (None, 0.36),
    ],
    "household": [
        (600_000.0, 0.01),
        (200_000.0, 0.10),
        (300_000.0, 0.20),
        (1_000_000.0, 0.30),
        (None, 0.36),
    ],
}

DEFAULT_TAX_PRESETS: dict[str, SlabPreset] = {
    "2079/80": SlabPreset(_PRESET_5_7_10_20_30_36),  # type: ignore[arg-type]
    "2080/81": SlabPreset(_PRESET_5_7_10_20_30_36),  # type: ignore[arg-type]
    "2081/82": SlabPreset(_PRESET_5_7_10_20_30_36),  # type: ignore[arg-type]
    "2082/83": SlabPreset(_PRESET_5_7_10_20_30_36),  # type: ignore[arg-type]
}


def round2(x: float) -> float:
    """Round to 2 decimals, half-up (bankers' rounding must not be used for tax)."""
    return float(Decimal(str(x)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def resolve_filing_status(
    marital_status: str | None, spouse_has_income: bool = False
) -> FilingStatus:
    """Household filing requires marriage AND the spouse having no income."""
    married = (marital_status or "").strip().lower() in {"married", "household"}
    if married and not spouse_has_income:
        return "household"
    return "individual"


def _apply_slabs(taxable: float, slabs: Iterable[SlabRow]) -> tuple[float, list[dict]]:
    remaining = float(taxable)
    tax = 0.0
    breakdown: list[dict] = []
    for width, rate in slabs:
        if remaining <= 0:
            break
        portion = remaining if width is None else min(remaining, float(width))
        slab_tax = portion * float(rate)
        tax += slab_tax
        breakdown.append(
            {
                "portion": round2(portion),
                "rate": float(rate),
                "tax": round2(slab_tax),
            }
        )
        remaining -= portion
    return tax, breakdown


def get_preset(fy_label: str) -> SlabPreset:
    from nepal_compliance.utils.fiscal_year import normalize_fy_label

    label = normalize_fy_label(fy_label)
    if label not in DEFAULT_TAX_PRESETS:
        raise ValueError(
            f"no built-in tax preset for FY {label}; define an Income Tax Slab "
            f"with 'Nepal Employment Slab' enabled, or extend DEFAULT_TAX_PRESETS"
        )
    return DEFAULT_TAX_PRESETS[label]


def compute_tax(
    taxable_income: float,
    filing_status: FilingStatus = "individual",
    fy_label: str = "2082/83",
    presets: dict[str, SlabPreset] | None = None,
) -> float:
    """Annual employment tax for a taxable income under a filing status."""
    breakdown, tax = compute_tax_breakdown(taxable_income, filing_status, fy_label, presets)
    return tax


def compute_tax_breakdown(
    taxable_income: float,
    filing_status: FilingStatus = "individual",
    fy_label: str = "2082/83",
    presets: dict[str, SlabPreset] | None = None,
) -> tuple[list[dict], float]:
    """Return (slab-by-slab breakdown, total annual tax)."""
    from nepal_compliance.utils.fiscal_year import normalize_fy_label

    label = normalize_fy_label(fy_label)
    book = presets if presets is not None else DEFAULT_TAX_PRESETS
    if label not in book:
        raise ValueError(f"no tax preset for FY {label}")
    slabs = book[label][filing_status]
    tax, breakdown = _apply_slabs(max(0.0, float(taxable_income)), slabs)
    return breakdown, round2(tax)


def ssf_deductible(
    remuneration: float,
    employee_contribution: float,
    employer_contribution: float,
) -> float:
    """SSF exclusion: combined contributions capped at min(1/3 remuneration, 500k)."""
    combined = max(0.0, float(employee_contribution)) + max(0.0, float(employer_contribution))
    cap = min(float(remuneration) / 3.0, SSF_CAP)
    return round2(min(combined, cap))


def epf_cit_deductible(
    remuneration: float, epf_employee: float, cit: float
) -> float:
    """EPF + CIT exclusion for non-SSF employees: cap min(1/3 remuneration, 300k)."""
    combined = max(0.0, float(epf_employee)) + max(0.0, float(cit))
    cap = min(float(remuneration) / 3.0, EPF_CIT_CAP)
    return round2(min(combined, cap))


def single_woman_rebate(tax: float) -> float:
    """10% rebate for a single woman with only remuneration income."""
    return round2(max(0.0, float(tax)) * SINGLE_WOMAN_REBATE_RATE)


def annual_tax_projection(
    monthly_taxable: float,
    months_elapsed: int,
    ytd_taxable: float,
    filing_status: FilingStatus = "individual",
    fy_label: str = "2082/83",
    presets: dict[str, SlabPreset] | None = None,
) -> dict:
    """Project annual taxable income and split the annual tax evenly per month.

    Used by the Salary Slip hook: monthly TDS = annual tax / 12 minus TDS
    already deducted on earlier slips of the same fiscal year.
    """
    months_elapsed = max(0, int(months_elapsed))
    remaining = max(0, 12 - months_elapsed)
    projected_annual = float(ytd_taxable) + float(monthly_taxable) * remaining
    breakdown, annual_tax = compute_tax_breakdown(
        projected_annual, filing_status, fy_label, presets
    )
    monthly_tax = round2(annual_tax / 12.0)
    return {
        "projected_annual_taxable": round2(projected_annual),
        "annual_tax": annual_tax,
        "monthly_tax": monthly_tax,
        "breakdown": breakdown,
    }
