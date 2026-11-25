# SPDX-License-Identifier: GPL-3.0-or-later
"""Custom fields added to ERPNext / Frappe HR DocTypes.

Applied programmatically via ``frappe.custom.doctype.custom_field.custom_field.
create_custom_fields`` during install (and re-applied idempotently by the
v1 patches), so the app stays a clean extension of the parent platforms.
"""

from __future__ import annotations


def get_custom_fields() -> dict[str, list[dict]]:
    """Return the full custom-field map keyed by DocType."""
    return {
        "Account": [
            dict(
                fieldname="custom_tax_type",
                label="Nepal Tax Type",
                fieldtype="Select",
                options="\nVAT\nExcise\nNone",
                default="None",
                insert_after="account_type",
                description="Used by VAT registers and the VAT Return Report to classify tax accounts (VAT 13%, excise, other).",
            ),
        ],
        "Company": [
            dict(
                fieldname="custom_pan_number",
                label="PAN (IRD)",
                fieldtype="Data",
                insert_after="tax_id",
                description="Company PAN registered with the Inland Revenue Department. Used on tax invoices and CBMS payloads.",
            ),
        ],
        "Customer": [
            dict(
                fieldname="custom_pan_number",
                label="PAN / VAT Number (IRD)",
                fieldtype="Data",
                insert_after="tax_id",
                description="Buyer PAN for IRD CBMS submissions and VAT registers.",
            ),
        ],
        "Supplier": [
            dict(
                fieldname="custom_pan_number",
                label="PAN / VAT Number (IRD)",
                fieldtype="Data",
                insert_after="tax_id",
                description="Supplier PAN for VAT registers and CBMS purchase records.",
            ),
        ],
        "Fiscal Year": [
            dict(
                fieldname="custom_is_nepal_fy",
                label="Nepali Fiscal Year (Shrawan-Ashadh)",
                fieldtype="Check",
                default="0",
                insert_after="year_end_date",
            ),
            dict(
                fieldname="custom_bs_start",
                label="Starts (BS)",
                fieldtype="Data",
                insert_after="custom_is_nepal_fy",
                read_only=1,
            ),
            dict(
                fieldname="custom_bs_end",
                label="Ends (BS)",
                fieldtype="Data",
                insert_after="custom_bs_start",
                read_only=1,
            ),
        ],
        "Sales Invoice": _invoice_fields("customer", "posting_date"),
        "Purchase Invoice": _invoice_fields("supplier", "posting_date"),
        "Employee": [
            dict(
                fieldname="custom_nepal_section",
                label="Nepal Compliance",
                fieldtype="Section Break",
                insert_after="date_of_joining",
                collapsible=1,
            ),
            dict(
                fieldname="custom_citizenship_number",
                label="Citizenship Number",
                fieldtype="Data",
                insert_after="custom_nepal_section",
            ),
            dict(
                fieldname="custom_pan_number",
                label="PAN (Taxpayer)",
                fieldtype="Data",
                insert_after="custom_citizenship_number",
            ),
            dict(
                fieldname="custom_ssf_number",
                label="SSF Number",
                fieldtype="Data",
                insert_after="custom_pan_number",
                description="Social Security Fund registration number. SSF contributors follow the SSF tax exclusion (11% + 20% up to limits).",
            ),
            dict(
                fieldname="custom_marital_status",
                label="Marital Status (Tax Filing)",
                fieldtype="Select",
                options="\nUnmarried\nMarried",
                insert_after="custom_ssf_number",
                description="Determines whether payroll tax uses the Individual or the Household slab.",
            ),
            dict(
                fieldname="custom_spouse_has_income",
                label="Spouse Has Income",
                fieldtype="Check",
                default="0",
                insert_after="custom_marital_status",
                description="If checked, tax is computed with the Individual slab even if married.",
            ),
            dict(
                fieldname="custom_is_single_woman",
                label="Single Woman (Tax Rebate)",
                fieldtype="Check",
                default="0",
                insert_after="custom_spouse_has_income",
                description="10% tax rebate for a single woman with only remuneration income (Income Tax Act).",
            ),
            dict(
                fieldname="custom_nepali_dob",
                label="Date of Birth (BS)",
                fieldtype="Data",
                insert_after="custom_is_single_woman",
                read_only=1,
            ),
            dict(
                fieldname="custom_date_of_joining_bs",
                label="Date of Joining (BS)",
                fieldtype="Data",
                insert_after="custom_nepali_dob",
                read_only=1,
            ),
            dict(
                fieldname="custom_probation_end_bs",
                label="Probation End (BS)",
                fieldtype="Data",
                insert_after="custom_date_of_joining_bs",
                read_only=1,
            ),
        ],
        "Salary Structure": [
            dict(
                fieldname="custom_auto_nepal_tax",
                label="Auto Nepal Tax (TDS)",
                fieldtype="Check",
                default="1",
                insert_after="is_active",
                description="Compute the TDS deduction on every salary slip with the Nepal slab engine (marital-status aware).",
            ),
            dict(
                fieldname="custom_filing_status",
                label="Filing Status Override",
                fieldtype="Select",
                options="From Employee\nIndividual\nHousehold",
                default="From Employee",
                insert_after="custom_auto_nepal_tax",
            ),
        ],
        "Salary Slip": [
            dict(
                fieldname="custom_filing_status",
                label="Filing Status",
                fieldtype="Select",
                options="Individual\nHousehold",
                insert_after="net_pay",
                read_only=1,
                no_copy=1,
            ),
            dict(
                fieldname="custom_ss_fund_employee",
                label="SSF Contribution (Employee 11%)",
                fieldtype="Currency",
                insert_after="custom_filing_status",
                read_only=1,
                no_copy=1,
            ),
            dict(
                fieldname="custom_ss_fund_employer",
                label="SSF Contribution (Employer 20%)",
                fieldtype="Currency",
                insert_after="custom_ss_fund_employee",
                read_only=1,
                no_copy=1,
            ),
            dict(
                fieldname="custom_ssf_deductible",
                label="SSF Deductible (Capped)",
                fieldtype="Currency",
                insert_after="custom_ss_fund_employer",
                read_only=1,
                no_copy=1,
            ),
            dict(
                fieldname="custom_tax_breakdown",
                label="Nepal Tax Breakdown",
                fieldtype="Code",
                options="JSON",
                insert_after="custom_ssf_deductible",
                read_only=1,
                no_copy=1,
                hidden=1,
            ),
            dict(
                fieldname="custom_tax_computation_note",
                label="Tax Computation Note",
                fieldtype="Small Text",
                insert_after="custom_tax_breakdown",
                read_only=1,
                no_copy=1,
            ),
        ],
        "Salary Component": [
            dict(
                fieldname="custom_prorate_on_lop",
                label="Prorate on Loss of Pay (BS days)",
                fieldtype="Check",
                default="0",
                insert_after="is_income_tax_component",
                description="Prorate this component by worked days over the actual Bikram Sambat month length (29-32 days) for partial months.",
            ),
        ],
        "Leave Allocation": [
            dict(
                fieldname="custom_leave_rule",
                label="Nepal Leave Rule",
                fieldtype="Link",
                options="Nepal Leave Rule",
                insert_after="new_leaves_allocated",
                read_only=1,
            ),
            dict(
                fieldname="custom_generated_from_working_days",
                label="Generated From Working Days",
                fieldtype="Check",
                default="0",
                insert_after="custom_leave_rule",
                read_only=1,
            ),
            dict(
                fieldname="custom_working_days_basis",
                label="Working Days Basis",
                fieldtype="Int",
                insert_after="custom_generated_from_working_days",
                read_only=1,
                description="Number of days worked used to compute this allocation (Labour Act 2074 working-day based accrual).",
            ),
        ],
        "Income Tax Slab": [
            dict(
                fieldname="custom_is_nepal_employment_slab",
                label="Nepal Employment Slab",
                fieldtype="Check",
                default="0",
                insert_after="enabled",
                description="Mark this slab as a Nepal employment-income slab. Slab amounts are annual; use 'From Amount' for the cumulative threshold.",
            ),
            dict(
                fieldname="custom_filing_status",
                label="Filing Status",
                fieldtype="Select",
                options="Any\nIndividual\nHousehold",
                default="Any",
                insert_after="custom_is_nepal_employment_slab",
            ),
        ],
    }


def _invoice_fields(party_field: str, date_field: str) -> list[dict]:
    """Fields shared by Sales Invoice and Purchase Invoice."""
    return [
        dict(
            fieldname="custom_nepali_posting_date",
            label="Posting Date (BS)",
            fieldtype="Data",
            insert_after=date_field,
            read_only=1,
            allow_on_submit=1,
            in_list_view=0,
            in_standard_filter=0,
            translatable=0,
        ),
        dict(
            fieldname="custom_cancellation_reason",
            label="Cancellation Reason",
            fieldtype="Small Text",
            insert_after="custom_nepali_posting_date",
            allow_on_submit=1,
            no_copy=1,
            description="Mandatory when cancelling. Kept forever for the IRD audit trail - invoices are never deleted.",
        ),
        dict(
            fieldname="custom_print_count",
            label="Print Count",
            fieldtype="Int",
            default="0",
            insert_after="custom_cancellation_reason",
            read_only=1,
            no_copy=1,
            hidden=1,
            allow_on_submit=1,
        ),
        dict(
            fieldname="custom_cbms_status",
            label="CBMS Status",
            fieldtype="Select",
            options="Not Synced\nQueued\nSynced\nFailed",
            default="Not Synced",
            insert_after="custom_print_count",
            read_only=1,
            no_copy=1,
            allow_on_submit=1,
            in_list_view=0,
            in_standard_filter=1,
        ),
        dict(
            fieldname="custom_cbms_synced_on",
            label="CBMS Synced On",
            fieldtype="Datetime",
            insert_after="custom_cbms_status",
            read_only=1,
            no_copy=1,
            allow_on_submit=1,
            hidden=1,
        ),
    ]
