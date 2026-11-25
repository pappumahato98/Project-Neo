# IRD CBMS integration

Nepal's Inland Revenue Department (IRD) operates the **Central Billing
Management System (CBMS)**. Every VAT-registered seller must report bills -
sales invoices, sales returns (credit notes) and cancellations - to the IRD, in
real time for computerized billing. This app integrates ERPNext Sales Invoices
with the CBMS REST API: bills are submitted on invoice submission, cancellations
are reported on cancellation, and a nightly pull reconciles IRD's copy against
your books.

Source files (all under `nepal_compliance/utils/cbms/`):

- `client.py` - REST client, error taxonomy, retry backoff (pure Python, injectable transport)
- `payload.py` - ERPNext -> CBMS JSON payload builders (pure Python)
- `sync.py` - orchestration: queue, retries, nightly pull, reconciliation

Plus the `CBMS Sync Log` doctype that records every attempt.

## Credentials setup

All configuration lives in **Nepal Compliance Settings**, section *IRD CBMS
Integration*:

| Field | Notes |
| --- | --- |
| Enable CBMS Sync | master switch (`cbms_enabled`) |
| Sync Mode | `Realtime` or `Queued` (default) |
| CBMS Base URL | default `https://irdcbms.gov.np:8080`; point at the IRD UAT environment for testing |
| CBMS Username / CBMS Password | IRD-issued credentials; the password is a Frappe *Password* field (encrypted at rest, never returned to the client) |
| Seller PAN / VAT PAN | your company's PANs |
| Timeout (seconds) | default 30 |
| Verify SSL | default on - keep it on in production |
| CBMS Date Format | default `%Y.%m.%d` (CBMS wants `2025.08.01`) |
| Max Retry Attempts | default 10 |
| Auto Pull and Reconcile | nightly pull switch (default on) |
| Endpoint overrides | one field per endpoint, see below |

Use the **Test CBMS Connection** button on the settings form: it calls the
taxpayer-status endpoint with your seller PAN and reports whether the
credentials work (`nepal_compliance.utils.cbms.sync.test_cbms_connection`).

> Always develop and test against the IRD UAT environment first. Wrong
> credentials produce `AuthError` rows that are never retried automatically.

## The two sync modes

| Mode | Behaviour |
| --- | --- |
| **Queued** (default) | On submit, a `CBMS Sync Log` row (`status = Queued`) is created and the scheduler pushes it within 5 minutes. Safe for busy sites and IRD downtime. |
| **Realtime** | On submit the bill is pushed synchronously (the queue is processed immediately). The invoice stays submitted either way; on failure the sync log remains in the queue and the invoice shows `CBMS Status = Failed` on the form. |

In both modes the invoice's `custom_cbms_status` field tracks progress:
`Not Synced` -> `Queued` -> `Synced`, or `Failed`.

## Endpoints

Defaults follow the public CBMS API manual and can each be overridden in
settings (so IRD-side API revisions never need a code change):

| Operation | Default endpoint | HTTP | Used for |
| --- | --- | --- | --- |
| Register bill | `/api/bill/register` | POST | submitted sales invoices |
| Return bill | `/api/bill/return` | POST | sales returns / credit notes |
| Cancellation | `/api/bill/cancellation` | POST | cancelled invoices |
| Pull bills | `/api/bill/pull` | GET | nightly reconciliation |
| Taxpayer status | `/api/taxpayer/status` | GET | connection test / PAN lookup |

## Payload field mapping

`payload.py` maps ERPNext Sales Invoice values to the CBMS JSON schema:

| ERPNext source | CBMS JSON key | Notes |
| --- | --- | --- |
| settings username / password | `username`, `password` | per-request authentication |
| settings Seller PAN | `seller_pan` | |
| Customer `custom_pan_number` (or `tax_id`) | `buyer_pan` | truncated to 9 chars |
| `customer_name` | `buyer_name` | truncated to 100 chars |
| invoice `name` | `ref_id`, `invoice_number` | the ERPNext invoice number |
| `posting_date` | `invoice_date` | formatted with the CBMS date format (`2025.08.01`) |
| `base_grand_total` | `total_amount` | 2-decimal float |
| VAT-classified taxable amount | `taxable_amount_vat` | via `summarize_invoice` |
| `base_total_taxes_and_charges` | `vat` | |
| VAT-classified exempt amount | `taxable_amount_nv` | |
| `base_discount_amount` | `discount` | |
| request `REMOTE_ADDR` | `remote_ip` | when available |
| - | `excise_amount` | always `0.0` (no excise support yet) |

Returns (`/bill/return`) carry the same fields plus `credit_note_number`,
`credit_note_date`, `original_invoice_number` and `original_invoice_date`
(from `return_against`). Cancellations carry `invoice_number`,
`invoice_date` and `cancellation_reason` (truncated to 250 chars).

## Retry policy and error taxonomy

The scheduler processes the retry queue **every 5 minutes**
(`nepal_compliance.utils.cbms.sync.process_retry_queue`, cron `*/5 * * * *` in
`hooks.py`).

Error classes (`client.py`):

| Error | Trigger | Retried? |
| --- | --- | --- |
| `CBMSAuthError` | HTTP 401/403 (bad credentials) | **Never** - fix credentials first |
| `CBMSValidationError` | other HTTP 4xx (payload rejected) | **Never** - fix the invoice |
| `CBMSUnavailable` | HTTP 5xx, timeouts, connection errors | Yes, with backoff |
| `CBMSError` (other) | non-JSON response etc. | Yes, with backoff |
| Business rejection | CBMS answers with an error body (`response_ok` false) | No |

Backoff (`next_retry_delay`): exponential, `5 min * 2^(n-1)` capped at 24 hours
(attempt 1 after 5 min, 2 after 10, 3 after 20, ... 9+ after 24 h). After
*Max Retry Attempts* (default 10) the log row is marked `Failed` with
"manual intervention required" and the invoice shows `CBMS Status = Failed`.

Every attempt is visible on the `CBMS Sync Log` (request payload, response
body, attempt count, last attempt, next retry, error text).

## Nightly pull and reconciliation

At 02:00 (`pull_midnight`, cron `0 2 * * *`) the app pulls the current fiscal
year's bills from `/api/bill/pull` (from FY start to today) and compares each
against the local invoice:

- **Amount mismatch** - local `base_grand_total` vs IRD `total_amount`
  (tolerance NPR 0.05),
- **Cancelled locally but active at IRD** (and the reverse) - based on the
  bill's `is_bill_active` flag,
- **Missing locally** - a bill at IRD with no matching `ref_id`.

Mismatches are written to the Frappe error log titled
"Nepal Compliance: CBMS reconciliation mismatches" for follow-up.
`pull_and_reconcile(from_ad, to_ad, fiscal_year)` can also be invoked manually
for any period.

## Security notes

- The CBMS password is stored via a Frappe **Password** field (`get_password`),
  not as plain text.
- **Verify SSL** defaults to on; keep it on in production.
- Test credentials and payloads against the IRD **UAT** environment before
  pointing the base URL at production.
- Credentials are sent with every request (per the CBMS API design); restrict
  access to Nepal Compliance Settings with roles (the app ships
  *Nepal Compliance Manager* and *Nepal Compliance Auditor* roles).
- Rotate credentials when staff changes; the settings form is the single place
  to update them.
