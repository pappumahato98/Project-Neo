# Nepal Compliance - Pure-Python Unit Tests

This directory contains the pure-Python test suite for the modules under
`nepal_compliance/utils/` that have **no Frappe dependency** (no `frappe`
import at module import time). The suite uses only the standard library
(`unittest`), so it runs both with the stdlib runner and under pytest.

## Running

From the repository root (`nepal_compliance/`):

```bash
python3 -m unittest discover -s tests -t . -v
```

or a single module:

```bash
python3 -m unittest tests.test_nepali_date -v
```

or with pytest (if installed):

```bash
python3 -m pytest tests -q
```

`python3 -m compileall -q tests` must stay clean (no syntax errors).

## What is covered

| File | Module under test | Coverage |
| --- | --- | --- |
| `test_calendar_data.py` | `utils/calendar_data.py` | Dataset integrity for 1975-2100 BS: 126 years, 12 months each, 28-32 day months, 361-367 day years, epoch anchors, known month lengths (2081/2082/2083), input validation. |
| `test_nepali_date.py` | `utils/nepali_date.py` | BS<->AD conversion anchors (Constitution Day, New Year, fiscal-year starts), AD->BS reversals, ordinal roundtrip property, `parse()` formats and error contract, `strftime` tokens, `add_days`/`add_months` clamping, `diff`, weekday/weekend, comparison/hash/immutability, `month_bounds`, `format_bs`/`parse_bs_to_ad`. |
| `test_fiscal_year.py` | `utils/fiscal_year.py` | Label normalisation and rejection, Shrawan-Ashadh fiscal-year AD bounds, FY labelling of BS/AD dates, quarter tiling, per-FY month bounds, month-name mapping (English/Nepali/abbrev/numeric), next/previous labels. |
| `test_payroll_tax.py` | `utils/payroll/tax.py` | Slab goldens for individual/household filing (FY 2079/80-2082/83), breakdown sum property, half-up `round2`, SSF and EPF+CIT deduction caps, single-woman rebate, filing-status resolution, annual tax projection, unknown-FY errors. |
| `test_partial_month.py` | `utils/payroll/partial_month.py` | Calendar-day proration on 29-32 day BS months, full-attendance/capped cases, `period_factor` clamping for joiners/exiters, working-day counting (Saturday weekend), component-wise proration, loss-of-pay conversion. |
| `test_leave_allocation.py` | `utils/payroll/leave_allocation.py` | Labour Act 2074 working-day accrual, rounding modes (nearest half/up/down/none), annual caps prorated by elapsed months, minimum service days, rule construction from doc-like objects. |
| `test_vat.py` | `utils/accounting/vat.py` | 13% VAT computation, paisa rounding, line classification (taxable/exempt/export/import/capital goods), invoice summarisation, VAT return summary with payable vs credit carried. |
| `test_invoice_rules.py` | `utils/accounting/invoice_rules.py` | IRD anti-backdating chronology rule (strings, dates, mixed), print-copy labels. |
| `test_multi_currency.py` | `utils/accounting/multi_currency.py` | NRB payload parsing (all known API shapes, malformed-row tolerance), per-unit rate picking with unit scaling, NPR conversion, FX gain/loss classification. |
| `test_cbms.py` | `utils/cbms/client.py`, `utils/cbms/payload.py` | Exponential backoff cap, response interpretation, CBMS client against a fake HTTP session (endpoint wiring, status-code to exception mapping, timeouts, non-JSON handling, pull), payload builders for register/return/cancellation. |

## Frappe-dependent tests

Tests that require a running bench/site (doc_events hooks, doc types,
reports, salary slip integration) live in
`nepal_compliance/nepal_compliance/tests/` and are executed with:

```bash
bench --site <site> run-tests --app nepal_compliance
```

## Conventions

- Every file carries an `SPDX-License-Identifier: GPL-3.0-or-later` header.
- Goldens (calendar anchors, tax slabs, fiscal-year bounds) were verified
  against official sources; if an engine change breaks one of them, the
  engine - not the test - is wrong.
- No external test dependencies; HTTP and Frappe interactions are faked.
