# SPDX-License-Identifier: GPL-3.0-or-later
"""Frappe hooks for Nepal Compliance.

Wires the Nepalese compliance layer (Bikram Sambat dates, IRD CBMS sync,
VAT registers, Labour Act 2074 payroll and leave) into ERPNext and Frappe HR.
"""

app_name = "nepal_compliance"
app_title = "Nepal Compliance"
app_publisher = "Nepal Compliance Contributors"
app_description = (
    "Nepal compliance suite for ERPNext and Frappe HR: Bikram Sambat dates, "
    "IRD CBMS integration, VAT registers, Labour Act 2074 payroll and leave."
)
app_email = "opensource@nepalcompliance.example"
app_license = "GPL-3.0-or-later"

# ERPNext (accounts/stock) and Frappe HR (payroll/leave) are hard requirements.
required_apps = ["erpnext", "hrms"]

# --------------------------------------------------------------------------
# Client-side assets
# --------------------------------------------------------------------------
app_include_js = [
    "/assets/nepal_compliance/js/nepali_calendar_data.js",
    "/assets/nepal_compliance/js/nepali_date_converter.js",
    "/assets/nepal_compliance/js/nepali_date_control.js",
    "/assets/nepal_compliance/js/nepal_compliance.js",
]
app_include_css = "/assets/nepal_compliance/css/nepal_compliance.css"

doctype_js = {
    "Sales Invoice": "public/js/sales_invoice.js",
    "Purchase Invoice": "public/js/purchase_invoice.js",
    "Employee": "public/js/employee.js",
    "Leave Allocation": "public/js/leave_allocation.js",
    "Salary Slip": "public/js/salary_slip.js",
}

# --------------------------------------------------------------------------
# Jinja helpers usable inside print formats:
#   {{ nc_bs_date(doc.posting_date) }}
#   {{ nc_print_copy_label(doc) }}
# --------------------------------------------------------------------------
jinja = {
    "methods": "nepal_compliance.utils.jinja.get_jinja_methods",
}

extend_bootinfo = "nepal_compliance.utils.boot.extend_bootinfo"

# --------------------------------------------------------------------------
# Document events
# --------------------------------------------------------------------------
doc_events = {
    "Sales Invoice": {
        "validate": [
            "nepal_compliance.utils.accounting.invoice.sync_nepali_dates",
            "nepal_compliance.utils.accounting.invoice.validate_chronological_posting",
        ],
        "on_submit": [
            "nepal_compliance.utils.accounting.invoice.on_submit",
        ],
        "on_cancel": [
            "nepal_compliance.utils.accounting.invoice.on_cancel",
        ],
        "before_delete": [
            "nepal_compliance.utils.accounting.invoice.block_delete",
        ],
    },
    "Purchase Invoice": {
        "validate": [
            "nepal_compliance.utils.accounting.invoice.sync_nepali_dates_purchase",
        ],
        "on_cancel": [
            "nepal_compliance.utils.accounting.invoice.on_cancel_purchase",
        ],
        "before_delete": [
            "nepal_compliance.utils.accounting.invoice.block_delete",
        ],
    },
    "Employee": {
        "validate": [
            "nepal_compliance.utils.payroll.employee.validate_nepal_fields",
        ],
    },
    "Salary Slip": {
        "before_save": [
            "nepal_compliance.utils.payroll.hooks.apply_nepal_payroll",
        ],
    },
    "Leave Allocation": {
        "validate": [
            "nepal_compliance.utils.payroll.leave_allocation.validate_allocation",
        ],
    },
    "Fiscal Year": {
        "on_update": [
            "nepal_compliance.utils.fiscal_year.sync_fiscal_year_bs_fields",
        ],
    },
}

# --------------------------------------------------------------------------
# Scheduler
# --------------------------------------------------------------------------
scheduler_events = {
    "cron": {
        # CBMS retry queue: exponential backoff, at most every 5 minutes.
        "*/5 * * * *": [
            "nepal_compliance.utils.cbms.sync.process_retry_queue",
        ],
        # Nightly: pull bills from CBMS and reconcile against local invoices.
        "0 2 * * *": [
            "nepal_compliance.utils.cbms.sync.pull_midnight",
        ],
        # Just after midnight Nepal time: BS-month boundary jobs + FX refresh.
        "30 0 * * *": [
            "nepal_compliance.utils.payroll.leave_allocation.run_monthly_if_new_bs_month",
            "nepal_compliance.utils.accounting.multi_currency.refresh_rates_if_enabled",
        ],
    },
}

# SQL query audit logging is installed lazily per request/job when enabled in
# Nepal Compliance Settings (default off - it writes a log row per sampled query).
before_request = [
    "nepal_compliance.utils.audit.sql_query_log.install_sql_audit",
]

# --------------------------------------------------------------------------
# Fixtures shipped with the app
# --------------------------------------------------------------------------
# Print formats (Tax Invoice with Copy-N stamp, Balance Confirmation) and the
# app roles. Custom fields are applied programmatically in setup/install.py.
fixtures = ["Print Format", "Role"]

# --------------------------------------------------------------------------
# Overrides
# --------------------------------------------------------------------------
# none yet; the app intentionally extends ERPNext/HRMS via doc_events and
# custom fields instead of monkey-patching controllers.
