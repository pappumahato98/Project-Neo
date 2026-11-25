# VAT registers, reports and the VAT return

Nepal Compliance ships **15 script reports**, all sharing one engine
(`nepal_compliance/utils/accounting/registers.py`). Every report expresses its
period in **Bikram Sambat** and internally converts to Gregorian bounds for the
ERPNext queries. All reports are Script Reports in the *Nepal Compliance*
workspace/module and are visible to the *Accounts User*, *Accounts Manager*,
*System Manager*, *Nepal Compliance Manager* and *Nepal Compliance Auditor*
roles.

Find them in the desk under the **Nepal Compliance** workspace.

## The 15 reports

| # | Report | One-line purpose | Filters |
| --- | --- | --- | --- |
| 1 | Sales VAT Register | Line-per-invoice register of local sales with taxable / exempt / export split, VAT and CBMS status | Company (mandatory), From (BS date), To (BS date), Fiscal Year (BS) |
| 2 | Sales Return VAT Register | Same as above for sales returns (credit notes) | Company, From (BS), To (BS), Fiscal Year (BS) |
| 3 | Purchase VAT Register | Register of purchases with taxable / exempt / import / capital-goods split, VAT and CBMS status | Company, From (BS), To (BS), Fiscal Year (BS) |
| 4 | Purchase Return VAT Register | Same as above for purchase returns (debit notes) | Company, From (BS), To (BS), Fiscal Year (BS) |
| 5 | Party Wise Sales Register | Register totals grouped by customer, with PAN | Company, From (BS), To (BS), Fiscal Year (BS) |
| 6 | Party Wise Purchase Register | Register totals grouped by supplier, with PAN | Company, From (BS), To (BS), Fiscal Year (BS) |
| 7 | Monthly Sales Register | Register totals grouped by BS month | Company, Fiscal Year (BS), From (BS), To (BS) |
| 8 | Monthly Purchase Register | Register totals grouped by BS month | Company, Fiscal Year (BS), From (BS), To (BS) |
| 9 | Landing Cost Report | Landed Cost Vouchers: basic amount, landed charges, landed total and unit landed cost per item | Company, From (BS), To (BS), Fiscal Year (BS) |
| 10 | Materialized Report | Stock position per item and warehouse: opening / received / issued / closing quantity and value | Company, From (BS), To (BS), Fiscal Year (BS), Item Code, Warehouse |
| 11 | VAT Return Report | The VAT return in its 11-line structure (see below) | Company (mandatory), Fiscal Year (BS), Month (BS) |
| 12 | Balance Confirmation | Party balances (debit / credit / net) as of a BS date, with PAN | Company, As of (BS date), Party Type, Party |
| 13 | Sales Cancellation Register | Cancelled sales invoices with reason, cancelled by / on (BS and AD) and CBMS cancellation status | Company, From (BS), To (BS), Fiscal Year (BS) |
| 14 | Audit Trail Report | Combined timeline of Versions, Comments, View Logs, Logins and CBMS sync actions | From (BS), To (BS), User, DocType filter |
| 15 | SQL Query Audit Log | Recorded SQL statements with user and duration (see the audit section below) | From (BS), To (BS), User, query text |

### Period filters (all in Bikram Sambat)

`parse_period` (in `registers.py`) accepts either:

- **From (BS date) + To (BS date)** - e.g. `2082-04-01` to `2083-03-32` (yes,
  Ashadh 32 is a valid BS date), or
- **Fiscal Year (BS)** - e.g. `2082/83` for the whole Shrawan-Ashadh year,
  optionally narrowed with **Month (BS)** (Baishakh ... Chaitra).

If no period is given, the current Nepali fiscal year is used. The dates are
converted to Gregorian bounds for the underlying ERPNext queries; every report
also shows BS dates in its output columns.

## VAT classification logic

Classification is driven by the chart of accounts and party addresses - not by
hard-coded tax templates:

1. **VAT accounts** - any Account with *Nepal Tax Type* set to `VAT`
   (`Account.custom_tax_type`, a custom field added by this app). Set this on
   your 13% VAT accounts (output and input). The **VAT amount of an invoice**
   is the sum of tax-table rows pointing at these accounts.
2. **Line buckets** - an invoice line is:
   - **taxable** if its item tax template includes a VAT account,
   - **exempt** otherwise,
   - **capital goods** (purchases only) if its expense account has
     ERPNext account type *Fixed Asset* - capital goods are creditable but
     disclosed separately on the VAT return.
3. **Exports and imports** - a party whose address country is not Nepal
   (resolved through Dynamic Links on Address) makes a sale an **export**
   (zero-rated, VAT zeroed) and a purchase an **import** (VAT paid at customs).

The pure classifier (`classify_line` / `summarize_invoice` in
`utils/accounting/vat.py`, VAT rate 13%) implements the same buckets and is
used by the CBMS payload builder; the register engine re-implements the
classification in SQL for speed. Money is rounded half-up to paisa (2 decimals).

Register columns:

- Sales registers: Taxable (VATable) / Exempt / Export-Zero-rated / VAT / Total / CBMS status
- Purchase registers: Taxable (Local) / Exempt / Import / Capital Goods / VAT / Total / CBMS status

## The VAT Return structure

The **VAT Return Report** aggregates the four registers (sales, sales returns,
purchases, purchase returns) for the period into the Nepali VAT return layout:

| Line | Particulars |
| --- | --- |
| 1 | Taxable sales (local) |
| 2 | Exempt sales |
| 3 | Exports / zero-rated sales |
| 4 | Sales returns (credit notes) |
| 5 | **Output tax** (VAT on sales, net of returns) |
| 6 | Taxable purchases (local) |
| 7 | Imports (VAT at customs) |
| 8 | Capital goods purchases |
| 9 | **Input tax** (VAT credit, net of returns) |
| 10 | Net VAT payable |
| 11 | VAT credit carried forward |

The math (`vat_return_report` in `registers.py`, mirroring `vat_return_summary`
in `vat.py`):

```text
output tax = sales VAT          - sales return VAT
input tax  = purchase VAT       - purchase return VAT
net        = output tax - input tax
             net >= 0 -> line 10 (payable),  net < 0 -> line 11 (credit carried)
```

Because the return is built from the same register rows, register and return
can never disagree: if the return looks wrong, fix the classification (VAT
account flags, party countries, fixed-asset accounts) and the registers
follow.

## Audit reports

- **Sales Cancellation Register** lists every cancelled sales invoice
  (docstatus 2) in the period with the mandatory cancellation reason, who
  cancelled it and when (BS and AD), the amounts and the CBMS cancellation
  status - the paper trail Nepali tax law requires, since invoices are never
  deleted.
- **Audit Trail Report** merges `Version` (field changes), `Comment`,
  `View Log`, `Login Log` and `CBMS Sync Log` entries into one timeline
  (latest first, capped at 1,000 rows), filterable by user and DocType.
- **SQL Query Audit Log** reports rows of the `SQL Query Log` doctype written
  by the SQL audit hook (see [deployment notes](deployment.md#sql-query-audit-logging)).
