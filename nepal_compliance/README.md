# Nepal Compliance

An open-source [Frappe](https://frappe.io) app (v15) that extends **ERPNext** and
**Frappe HR (hrms)** with everything a Nepali business needs to stay compliant:
Bikram Sambat dates everywhere, IRD CBMS real-time billing sync, VAT registers
and the VAT return, Labour Act 2074 payroll (marital-status tax slabs, SSF/EPF/CIT
exclusions, working-day leave accrual, BS-month proration), strictly chronological
IRD invoicing with cancellation audit trails, and audit reporting.

- Platform: Frappe v15, ERPNext v15, Frappe HR (hrms) v15
- Python 3.10+
- License: GPL-3.0-or-later (see [license.txt](license.txt))

| Docs | Topic |
| --- | --- |
| [docs/nepali_date.md](docs/nepali_date.md) | Bikram Sambat date engine (1975-2100) |
| [docs/cbms_integration.md](docs/cbms_integration.md) | IRD CBMS integration |
| [docs/payroll_nepal.md](docs/payroll_nepal.md) | Nepal payroll, TDS and leave |
| [docs/vat_reports.md](docs/vat_reports.md) | VAT registers, reports and the VAT return |
| [docs/testing.md](docs/testing.md) | Test strategy and how to run tests |
| [docs/deployment.md](docs/deployment.md) | Production deployment notes, Docker stack |

## Compliance matrix

| Requirement | Implementation | Where |
| --- | --- | --- |
| Nepali (Bikram Sambat) date system everywhere | BS engine over a verified 1975-2100 dataset; BS mirrors on documents, client-side picker and list-view hints | `nepal_compliance/utils/nepali_date.py`, `utils/calendar_data.py`, `public/js/nepali_date_converter.js` |
| Fiscal year Shrawan-Ashadh (e.g. 2082/83) | FY labels, bounds, quarters; `Fiscal Year` flagged as Nepali with BS bounds kept in sync | `utils/fiscal_year.py`, `Fiscal Year` custom fields |
| Invoice cancellation with audit trail (never deleted) | Cancellation reason mandatory, info comment written, deletion of submitted/cancelled invoices blocked | `utils/accounting/invoice.py` (`on_cancel`, `block_delete`) |
| Sales Cancellation Register | Cancelled invoices with reason, who/when and CBMS status | report `Sales Cancellation Register` |
| "Copy N of Original" re-prints | Atomic print counter; first print is "Original", re-prints stamped "Copy N of Original" | `invoice.py` (`get_print_copy_number`), `invoice_rules.py` (`print_copy_label`), print format `Tax Invoice (Nepal)` |
| Strictly chronological invoice numbering | Backdated invoices blocked against the latest submitted invoice of the company | `invoice.py` (`validate_chronological_posting`), `invoice_rules.py` (`ensure_chronological`) |
| IRD CBMS sync: register / return / cancel / pull, retry with backoff | REST client with configurable endpoints, queued or realtime mode, exponential backoff, nightly reconciliation pull | `utils/cbms/client.py`, `utils/cbms/payload.py`, `utils/cbms/sync.py`, doctype `CBMS Sync Log` |
| Sales / Sales Return / Purchase / Purchase Return VAT Registers | VAT-classified registers over BS periods | reports `Sales VAT Register`, `Sales Return VAT Register`, `Purchase VAT Register`, `Purchase Return VAT Register` |
| Party-wise Sales & Purchase Registers | Register totals grouped per customer / supplier | reports `Party Wise Sales Register`, `Party Wise Purchase Register` |
| Monthly Sales & Purchase Registers | Register totals grouped per BS month | reports `Monthly Sales Register`, `Monthly Purchase Register` |
| Landing Cost Report | Landed cost vouchers with basic amount, charges, landed total and unit landed cost | report `Landing Cost Report` |
| Materialized (stock) Report | Opening / received / issued / closing stock per item and warehouse from the stock ledger | report `Materialized Report` |
| VAT Return Report | Output tax net of returns minus input credit, in the Nepali VAT return line structure | report `VAT Return Report`, `utils/accounting/vat.py` (`vat_return_summary`) |
| Balance Confirmation | Party balances as of a BS date, with a matching confirmation letter print format | report `Balance Confirmation`, print format `Balance Confirmation (Nepal)` |
| Audit Trail Report | Versions, comments, view logs, logins and CBMS sync actions in one timeline | report `Audit Trail Report` |
| SQL Query Audit Log | Sampled, optionally slow-only logging of every SQL statement with user and duration | `utils/audit/sql_query_log.py`, doctype `SQL Query Log`, report `SQL Query Audit Log` |
| Labour Act 2074 leave accrual by working days | 1 day home leave per 20 worked days and 1 day sick leave per 30 worked days by default, fully configurable; monthly scheduler on the BS month boundary | `utils/payroll/leave_allocation.py`, settings child table `Nepal Leave Rule` |
| Partial-month payroll proration on BS month lengths | Monthly components prorated over the actual 29-32 day BS month | `utils/payroll/partial_month.py` |
| Marital-status tax slabs (individual vs household) | Two filing statuses; household = married with a spouse without income | `utils/payroll/tax.py` |
| SSF exclusion (11% employee + 20% employer) | Combined contribution excluded up to min(1/3 of remuneration, NPR 500,000) | `tax.py` (`ssf_deductible`) |
| EPF + CIT exclusion | Combined exclusion capped at min(1/3 of remuneration, NPR 300,000) | `tax.py` (`epf_cit_deductible`) |
| Single woman 10% rebate | 10% tax rebate for a single woman with only remuneration income | `tax.py` (`single_woman_rebate`) |
| NRB FX rate integration | Nepal Rastra Bank reference rates fetched and upserted daily as `Currency Exchange` rows | `utils/accounting/multi_currency.py` |

## Architecture

Nepal Compliance is a clean extension of ERPNext and Frappe HR: it does not
monkey-patch any controllers. All integration happens through Frappe's standard
extension points.

```text
nepal_compliance/
├── nepal_compliance/                 # the Frappe app package
│   ├── hooks.py                      # doc_events, scheduler, fixtures, JS includes
│   ├── api.py                        # whitelisted endpoints (BS conversion, TDS recalc, print counter)
│   ├── setup/
│   │   ├── install.py                # install/uninstall: settings, roles, custom fields
│   │   └── custom_fields.py          # all custom field definitions (programmatic, not fixtures)
│   ├── utils/
│   │   ├── nepali_date.py            # Bikram Sambat date engine (pure Python)
│   │   ├── calendar_data.py          # verified 1975-2100 BS dataset (generated)
│   │   ├── fiscal_year.py            # Shrawan-Ashadh fiscal years, quarters, bounds
│   │   ├── jinja.py                  # print-format helpers (nc_bs_date, nc_print_copy_label, ...)
│   │   ├── boot.py                   # exposes settings to the desk client
│   │   ├── accounting/
│   │   │   ├── vat.py                # VAT classification engine (13%, buckets, return summary)
│   │   │   ├── registers.py          # shared engine behind the 15 reports
│   │   │   ├── invoice.py            # Sales/Purchase Invoice doc_events
│   │   │   ├── invoice_rules.py      # chronology + print-copy rules (pure)
│   │   │   └── multi_currency.py     # NRB forex rates
│   │   ├── payroll/
│   │   │   ├── tax.py                # employment tax slabs, SSF/EPF/CIT, rebate (pure)
│   │   │   ├── partial_month.py      # BS-month proration (pure)
│   │   │   ├── leave_allocation.py   # Labour Act 2074 working-day accrual
│   │   │   ├── hooks.py              # Salary Slip before_save: automatic TDS
│   │   │   └── employee.py           # Employee validation + BS date mirrors
│   │   ├── cbms/
│   │   │   ├── client.py             # IRD CBMS REST client (pure, injectable transport)
│   │   │   ├── payload.py            # ERPNext -> CBMS JSON payload builders (pure)
│   │   │   └── sync.py               # queue, retries, nightly pull and reconciliation
│   │   └── audit/
│   │       └── sql_query_log.py      # SQL query audit logging (default off)
│   ├── nepal_compliance/             # the module
│   │   ├── doctype/                  # Nepal Compliance Settings, Nepal Leave Rule,
│   │   │                             # CBMS Sync Log, SQL Query Log
│   │   ├── report/                   # the 15 script reports
│   │   ├── tests/                    # bench site integration tests
│   │   └── workspace/nepal_compliance/
│   ├── fixtures/                     # print formats (Tax Invoice, Balance Confirmation) + roles
│   ├── patches.txt                   # v1.0 patch re-applies settings/custom fields on migrate
│   └── public/js|css                 # client-side BS calendar, date controls, form scripts
├── development/
│   ├── calendar_bs.csv               # source dataset (vendored from nepali-datetime, MIT)
│   └── generate_calendar_data.py     # regenerates utils/calendar_data.py + public/js data
├── tests/                            # pure unit tests (no Frappe site needed)
├── docs/                             # the docs linked above
├── Dockerfile                        # custom image: erpnext:v15 + hrms + nepal_compliance
├── compose.yaml                      # standalone production-style Docker stack
├── .github/workflows/ci.yml          # CI (unit tests + lint)
├── pyproject.toml
└── license.txt                       # GPL-3.0-or-later
```

### How the app extends the platform

- **Custom fields** are applied programmatically (not via fixtures) in
  `nepal_compliance/setup/custom_fields.py`, idempotently re-applied on every
  `bench migrate` by the `nepal_compliance.patches.v1_0.init_settings` patch.
- **doc_events** (see `hooks.py`):
  - `Sales Invoice`: `validate` (BS date mirror, chronology check), `on_submit`
    (CBMS queue/register), `on_cancel` (mandatory reason, audit comment, CBMS
    cancellation), `before_delete` (deletion blocked)
  - `Purchase Invoice`: `validate` (BS date mirror), `on_cancel`, `before_delete`
  - `Employee`: `validate` (Nepal fields, BS mirrors for DOB/joining/probation)
  - `Salary Slip`: `before_save` (automatic Nepal TDS via the annual projection method)
  - `Leave Allocation`: `validate` (manual edits to auto-generated allocations blocked)
  - `Fiscal Year`: `on_update` (Nepali FY detection, BS bounds sync)
- **Scheduler** (cron, site time should be Asia/Kathmandu):
  - `*/5 * * * *` - process the CBMS retry queue (exponential backoff)
  - `0 2 * * *` - nightly CBMS pull and reconciliation
  - `30 0 * * *` - BS-month boundary: Labour Act leave accrual + NRB FX refresh
- **Fixtures**: `Print Format` (Tax Invoice (Nepal), Balance Confirmation (Nepal))
  and `Role` (Nepal Compliance Manager, Nepal Compliance Auditor).
- **Client-side assets**: a JS mirror of the BS calendar and converters
  (`nepali_calendar_data.js`, `nepali_date_converter.js`, `nepali_date_control.js`)
  plus small form scripts for Sales/Purchase Invoice, Employee, Leave Allocation
  and Salary Slip.
- **Jinja print helpers** registered in `hooks.py`: `nc_bs_date`,
  `nc_fy_label`, `nc_print_copy_label`, `nc_money_in_words_npr`,
  `nc_company_pan`, `nc_party_pan`.

## Installation (existing bench)

Prerequisites: a Frappe v15 bench with a site that already has **erpnext** and
**hrms** installed (both are hard requirements, `required_apps = ["erpnext", "hrms"]`),
and Python 3.10+.

```bash
cd frappe-bench

# Once the app lives in its own repository:
bench get-app https://github.com/<your-org>/nepal_compliance

# From a checkout of this repository (the app currently ships inside the
# Project-Neo monorepo under nepal_compliance/):
bench get-app --soft-link /path/to/Project-Neo/nepal_compliance
# (or copy the folder to apps/nepal_compliance, then
#  bench pip install -e apps/nepal_compliance && bench build --app nepal_compliance)

bench --site sitename install-app nepal_compliance
bench --site sitename migrate
bench --site sitename clear-cache
```

`bench migrate` applies the app's custom fields and creates the default
`Nepal Compliance Settings` record (both idempotent), and syncs the fixtures.

## Post-install setup checklist

Open **Nepal Compliance Settings** (single settings doctype) and work through
this checklist:

1. **Company PAN** - on each `Company`, fill *PAN (IRD)* (`custom_pan_number`).
   It is used on tax invoices and CBMS payloads.
2. **VAT accounts** - on every VAT account in your chart of accounts, set
   *Nepal Tax Type* (`Account.custom_tax_type`) to `VAT`. The registers and the
   VAT Return Report classify tax from these accounts. Fixed Asset expense
   accounts (ERPNext `account_type = Fixed Asset`) are treated as capital goods
   automatically.
3. **Party PANs** - fill *PAN / VAT Number (IRD)* on Customers and Suppliers;
   buyer PAN is required for CBMS submissions and shown in the registers.
4. **Leave rules** - verify the *Leave Rules* child table (defaults: Home Leave
   1 day / 20 worked days, max 18/year; Sick Leave 1 day / 30 worked days,
   max 12/year, rounded to the nearest half day). Create the matching Leave
   Types if they do not exist yet, and keep *Auto Leave Allocation from Working
   Days* enabled if you want the monthly scheduler to accrue.
5. **CBMS credentials** - enable *CBMS Sync*, enter the IRD-issued username /
   password (stored as a Frappe Password field), seller PAN and VAT PAN, pick
   the mode (Queued by default) and use the *Test CBMS Connection* button
   (calls the taxpayer status endpoint). Always test against the IRD UAT
   environment first. See [docs/cbms_integration.md](docs/cbms_integration.md).
6. **Naming series** - keep invoice numbering strictly chronological, e.g. set
   the Sales Invoice naming series to `SAL-2082-.####` (prefix with the BS
   fiscal year, zero-padded counter). Never reset the counter mid-year; the
   anti-backdating rule blocks invoices dated before the latest issued one.
7. **Scheduler** - make sure the site scheduler is running
   (`bench --site sitename enable-scheduler`); the CBMS retry queue, nightly
   reconciliation and monthly leave accrual all run on it.
8. **Optional** - enable the SQL Query Audit Log only when needed (it is off by
   default), and enable *Auto Refresh Rates* for the NRB forex integration.

## Quickstart with Docker

The repository ships a self-contained, production-style stack
(`compose.yaml`, based on the official frappe_docker conventions) with MariaDB,
three Redis instances, configurator, site creation job, backend, websocket,
frontend (nginx), background workers and scheduler.

```bash
# Build the custom image (contains erpnext v15 + hrms + nepal_compliance).
# The build clones Frappe HR from GitHub and therefore needs network access.
docker build -t nepal_compliance:v15 -f nepal_compliance/Dockerfile nepal_compliance/

# Start the stack
cd nepal_compliance
SITE_NAME=erp.localhost DB_ROOT_PASSWORD=admin ADMIN_PASSWORD=admin docker compose up -d

# Create the site (one-off job; installs erpnext, hrms and nepal_compliance)
docker compose run --rm create-site
```

(Or put `SITE_NAME`, `DB_ROOT_PASSWORD` and `ADMIN_PASSWORD` in a `.env` file
next to `compose.yaml` and simply run `docker compose up -d` followed by
`docker compose run --rm create-site`.)

Then open `http://localhost:8080` and log in as `Administrator`. See
[docs/deployment.md](docs/deployment.md) for production hardening
(HTTPS, backups, CBMS credential rotation, upgrades).

## Testing

Three tiers (details in [docs/testing.md](docs/testing.md)):

1. **Pure unit tests** - no Frappe site needed (351 tests); they cover the BS
   date engine against historical anchors and the tax/VAT engines against
   published slabs:

   ```bash
   cd nepal_compliance
   python3 -m unittest discover -s tests -t .
   ```

2. **Bench site integration tests** - invoice workflow, payroll and reports,
   run against a test site with `bench --site <test-site> run-tests --app nepal_compliance`.
3. **CI** - `.github/workflows/ci.yml` runs the unit tests and a syntax /
   undefined-name lint (`ruff check --select E9,F821`) on every push and pull
   request touching `nepal_compliance/**`.

## Contributing

Contributions are welcome. Please:

- keep pure engines (dates, tax, VAT, payload builders) free of Frappe imports
  so they stay unit-testable without a site,
- add or extend unit tests for any change to date, tax, VAT or CBMS logic
  (golden values against published slabs and historical anchors),
- run `python3 -m unittest discover -s tests -t .` and
  `ruff check nepal_compliance/nepal_compliance` before submitting,
- follow the existing code style (4-space indent, 100-char line length,
  `ruff` config in `pyproject.toml`).

## License

GPL-3.0-or-later. The full license text is in [license.txt](license.txt).
The vendored Bikram Sambat dataset (`development/calendar_bs.csv`) originates
from the MIT-licensed [nepali-datetime](https://github.com/dxhler/nepali-datetime)
project.
