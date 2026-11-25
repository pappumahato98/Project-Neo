# Testing strategy

The test suite has three tiers. Pure engines (BS dates, tax, VAT classification,
CBMS payloads) are deliberately free of Frappe imports so they can be tested
without a site; everything that touches the database runs as bench site tests.

| Tier | What | Command |
| --- | --- | --- |
| 1 | Pure unit tests (no site) | `python3 -m unittest discover -s tests -t .` (from the app root) |
| 2 | Bench site integration tests | `bench --site <test-site> run-tests --app nepal_compliance` |
| 3 | Manual end-to-end checklist | see below |

CI (`.github/workflows/ci.yml`) runs tier 1 plus a syntax/undefined-name lint
on every push and pull request.

## Tier 1: pure unit tests

Location: `tests/` at the app root. They import only the pure modules
(`nepal_compliance.utils.nepali_date`, `...calendar_data`, `...fiscal_year`,
`...payroll.tax`, `...payroll.partial_month`, `...payroll.leave_allocation`,
`...accounting.vat`, `...accounting.invoice_rules`, `...cbms.client`,
`...cbms.payload`) - no Frappe, no database, no network.

```bash
cd nepal_compliance
python3 -m unittest discover -s tests -t .
```

(`requests` is the only third-party import; `pip install requests` if your
environment does not already provide it.)

### Coverage

- **BS date engine** - conversions in both directions, the eight historical
  anchors, month/year bounds, arithmetic (`add_days`, `add_months`, `diff`),
  parsing and formatting tokens, immutability and comparison semantics,
  invalid-date errors.
- **Fiscal years** - label normalization, Shrawan-Ashadh bounds (e.g.
  FY 2082/83 = 2025-07-17 .. 2026-07-16 AD), quarters, BS-month bounds in a FY.
- **Employment tax** - filing-status resolution, slab goldens for FY 2079/80 -
  2082/83 (both filing statuses), SSF and EPF+CIT exclusion caps, single-woman
  rebate, the annual projection helper.
- **Partial-month proration** - BS month lengths, worked-day proration, the
  32-day Ashadh example, joiner/exit period factors, LOP conversion.
- **Leave accrual** - accrual math, rounding to half days, annual caps,
  min-service thresholds.
- **VAT engine** - line classification (taxable / exempt / export / capital
  goods / import), invoice summaries, the VAT return summary.
- **Invoice rules** - chronological numbering (`ensure_chronological`), print
  copy labels (`print_copy_label`).
- **CBMS** - client error taxonomy (auth/validation/unavailable), retry delay
  schedule (5 min x 2^(n-1), capped at 24 h), `response_ok` interpretation,
  and the register / return / cancellation payload builders (with a fake
  transport - no network).

### Golden-value methodology

Goldens are computed from authoritative sources, never from the code itself:

- **Calendar anchors** - historical events with indisputable dates: the
  Constitution of Nepal (2072-06-03 BS = 2015-09-20 AD), New Year dates
  published in Nepali calendars (2081-01-01 = 2024-04-13, 2082-01-01 =
  2025-04-14), and fiscal-year starts (2081-04-01 = 2024-07-16,
  2082-04-01 = 2025-07-17). The same anchors gate
  `development/generate_calendar_data.py`.
- **Tax numbers** - the published slab structure (1% to 500,000 / 600,000,
  10% to 700,000 / 800,000, 20% to 1,000,000 / 1,100,000, 30% to 2,000,000 /
  2,100,000, 36% above), e.g. an individual with NPR 1,000,000 taxable pays
  exactly NPR 85,000; a household NPR 600,000 pays NPR 6,000.
- **Fiscal-year bounds** - AD equivalents of Shrawan 1 / Ashadh end for
  several years.

When the law changes (new slabs, new CBMS endpoints), add new goldens from the
published source first, then make the code match.

## Tier 2: bench site integration tests

Location: `nepal_compliance/nepal_compliance/tests/` (inside the module, so
Frappe's test runner discovers them). Run against a dedicated test site with
erpnext and hrms installed:

```bash
bench --site <test-site> run-tests --app nepal_compliance
```

| File | Covers |
| --- | --- |
| `test_invoice_workflow.py` | The golden invoice paths: BS posting-date mirror; backdated invoices blocked; cancellation requires a reason and writes the audit comment; deletion blocked; the print copy counter ("Original" then "Copy 2 of Original"); the CBMS sync log lifecycle with a mocked transport (Queued -> Sent, and the failure path); the Sales Cancellation Register; the CBMS JSON payload shape. |
| `test_payroll.py` | Filing-status resolution; slab goldens for FY 2082/83 for both filing statuses; mandatory Nepal fields on Employee (when the setting is on); BS mirrors auto-filled on Employee (DOB, joining, probation). |
| `test_reports.py` | `parse_period` BS -> AD conversion (BS range, fiscal-year label, fiscal year + BS month); Sales VAT Register columns and data; VAT Return Report line structure; Balance Confirmation as-of-BS date; monthly registers grouped by BS month. |

The tests create their own fixtures (a test customer with PAN, a test item,
settings) in `setUpClass`, so they can run repeatedly on the same site.

## Tier 3: manual end-to-end checklist

Run this after installing on a staging site (CBMS pointed at the IRD UAT
environment or disabled):

1. **Settings** - open Nepal Compliance Settings; defaults are pre-filled
   (BS date format, copy label format `Copy {n} of Original`, default tax FY,
   leave rules). Save.
2. **Chart of accounts** - mark the VAT accounts (`Nepal Tax Type = VAT`),
   set the Company PAN, add PANs to one customer and supplier.
3. **Create a sales invoice** with a VAT-templated item; the *Posting Date (BS)*
   field mirrors automatically. Submit it.
4. **CBMS queued** - with CBMS enabled in Queued mode, the invoice shows
   `CBMS Status = Queued`; a CBMS Sync Log row exists with the built payload.
   (With the scheduler running it is pushed within 5 minutes; with the
   connection mocked/off it stays queued - both are valid outcomes here.)
5. **Registers** - open the Sales VAT Register for the fiscal year: the invoice
   appears with taxable amount, VAT, PAN and CBMS status. The VAT Return
   Report shows the VAT on the output side.
6. **Cancel with reason** - cancel the invoice; you must enter a cancellation
   reason. It now appears in the Sales Cancellation Register with reason,
   user, timestamp and CBMS status.
7. **Re-print shows Copy 2** - print the Tax Invoice (Nepal) print format
   twice: the first print is stamped *Original*, the second *Copy 2 of
   Original* (the counter is stored on the invoice).
8. **Payroll** - create an Employee with marital status set; run a salary slip
   for a BS month; the TDS deduction is computed and the *Tax Computation Note*
   explains the projection. Try a 32-day Ashadh with loss-of-pay days to see
   proration.
9. **Leave** - with the leave rules configured, check the scheduler's monthly
   run (or the *Calculate from Working Days* preview) accrues from attendance.
10. **Dates** - every date field shows a BS hint; list views show BS dates when
    enabled in settings.

## Adding tests

- **Pure logic** belongs in `tests/` as `unittest.TestCase` files
  (`test_*.py`). Keep the module under test Frappe-free; inject transports
  (the CBMS client accepts a `session`) and pass plain dicts.
- **Database/workflow** behaviour belongs in
  `nepal_compliance/nepal_compliance/tests/` as `frappe.tests.utils.FrappeTestCase`
  classes; create fixtures in `setUpClass` and clean up or make them idempotent.
- Add a golden from a published source whenever you touch dates, slabs or the
  VAT buckets - regressions in these areas are compliance bugs, not just code
  bugs.
- Run all three tiers before submitting: unit tests locally, site tests on your
  bench, and the manual checklist for anything that changes the invoice,
  print or CBMS flow.
