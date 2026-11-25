# Nepal payroll: employment tax, proration and leave

Nepal Compliance takes over two payroll areas of Frappe HR:

1. **Employment income tax (TDS)** - computed automatically on every Salary Slip
   with the Income Tax Act slab structure, filing-status aware, with SSF / EPF+CIT
   exclusions and the single-woman rebate.
2. **Leave accrual per the Labour Act 2074** - sick and home leave accrue by days
   actually worked, and monthly salary components prorate over the actual Bikram
   Sambat month (29-32 days).

Source files (under `nepal_compliance/utils/payroll/`):

- `tax.py` - slab engine, exclusions, rebate, annual projection (pure Python)
- `hooks.py` - `Salary Slip before_save`: the automatic TDS computation
- `partial_month.py` - BS-month proration (pure Python)
- `leave_allocation.py` - working-day accrual + monthly scheduler
- `employee.py` - Employee validation and BS date mirrors

## Employment tax slabs (FY 2079/80 - 2082/83)

Built-in presets (all four fiscal years share the same structure; see
`DEFAULT_TAX_PRESETS` in `tax.py`). Amounts are annual, in NPR:

| Slab | Individual rate | Household rate |
| --- | --- | --- |
| First 500,000 (individual) / 600,000 (household) | 1% | 1% |
| Next 200,000 | 10% | 10% |
| Next 300,000 | 20% | 20% |
| Next 1,000,000 | 30% | 30% |
| Remaining | 36% | 36% |

Worked example, FY 2082/83, NPR 1,500,000 taxable:

- **Individual**: 500,000 x 1% = 5,000; 200,000 x 10% = 20,000; 300,000 x 20% =
  60,000; 500,000 x 30% = 150,000 -> **NPR 235,000**
- **Household**: 600,000 x 1% = 6,000; 200,000 x 10% = 20,000; 300,000 x 20% =
  60,000; 400,000 x 30% = 120,000 -> **NPR 206,000**

Money is rounded half-up to 2 decimals (`round2`); bankers' rounding is never
used for tax.

### Filing status resolution

`resolve_filing_status(marital_status, spouse_has_income)`:

- **household** - married **and** the spouse has no income
- **individual** - everyone else (unmarried, or married with a spouse who also
  has income)

The values come from the Employee doctype (`custom_marital_status`,
`custom_spouse_has_income`; if ERPNext already ships a `marital_status` field,
the install routine hides the duplicate and payroll reads both). A Salary
Structure can override the resolution (`Filing Status Override`:
From Employee / Individual / Household).

## Exclusions

### SSF contributors (11% + 20%)

Social Security Fund contributors exclude the **combined** contribution -
11% employee + 20% employer (`SSF_EMPLOYEE_RATE`, `SSF_EMPLOYER_RATE`) - up to
the lower of **1/3 of remuneration** or **NPR 500,000**
(`ssf_deductible` in `tax.py`).

Worked example:

| Item | Amount (NPR) |
| --- | --- |
| Annual remuneration | 1,200,000 |
| Employee SSF (11%) | 132,000 |
| Employer SSF (20%) | 240,000 |
| Combined contribution | 372,000 |
| Cap = min(1,200,000 / 3, 500,000) | 400,000 |
| **Excludable (`custom_ssf_deductible`)** | **372,000** |
| Taxable income after exclusion | 828,000 |

A second scenario, with contributions below the cap (annual remuneration
1,200,000, employee share NPR 66,000, employer share NPR 120,000):

| Item | Amount (NPR) |
| --- | --- |
| Combined contribution | 66,000 + 120,000 = 186,000 |
| Cap = min(1,200,000 / 3, 500,000) | 400,000 |
| **Excludable** (combined is under the cap) | **186,000** |
| Taxable income after exclusion | 1,014,000 |

Employees are recognised as SSF contributors via the *SSF Number* field
(`Employee.custom_ssf_number`) and the SSF amounts mirrored on the Salary Slip
(`custom_ss_fund_employee`, `custom_ss_fund_employer`).

### EPF + CIT (non-SSF employees)

Employees outside the SSF exclude **EPF (employee share) + CIT** up to the lower
of 1/3 of remuneration or **NPR 300,000** (`epf_cit_deductible`).

### Single woman rebate

A 10% rebate on the computed tax (`single_woman_rebate`) applies when all of
these hold: the Employee flag *Single Woman (Tax Rebate)* is set
(`custom_is_single_woman`), her only income is remuneration, and the rebate is
enabled in Nepal Compliance Settings (default on).

## Monthly TDS: the annual projection method

The `Salary Slip before_save` hook (`apply_nepal_payroll`) runs whenever the
Salary Structure has *Auto Nepal Tax (TDS)* enabled (default on) and settings
have *Auto Nepal Tax* enabled. Flow:

1. Gather this slip's taxable earnings (components with `is_tax_applicable`)
   plus year-to-date (YTD) earnings and TDS from submitted slips of the same
   **Nepali fiscal year** (Shrawan-Ashadh, from `start_date`).
2. Subtract the SSF or EPF+CIT exclusion (see above).
3. Project the annual taxable income:
   `projected = YTD taxable + monthly taxable * (12 - months elapsed)`, minus exclusions.
4. Compute the annual tax with the filing-status slab.
5. Monthly TDS = `max(0, annual tax / 12 - YTD TDS / months elapsed)`, written
   to the deduction component named in settings (`tds_component`, default `TDS`).

Worked example (individual, FY 2082/83, no exclusions): monthly taxable
NPR 100,000, 3 slips already processed with YTD taxable 300,000 and YTD TDS
18,000:

- Projected annual taxable = 300,000 + 100,000 x 9 = **1,200,000**
- Annual tax = 5,000 + 20,000 + 60,000 + 200,000 x 30% = **145,000**
- Monthly tax = 145,000 / 12 = **12,083.33**
- TDS on this slip = 12,083.33 - 18,000 / 3 = **NPR 6,083.33**

The full computation (slab-by-slab breakdown, projection, YTD figures) is
stored on the slip in `custom_tax_breakdown` (JSON) and summarized in the
*Tax Computation Note* field; the *Recalculate Nepal Tax* button on the slip
triggers `nepal_compliance.api.recalc_slip_tax`.

### Custom slabs for other fiscal years

For fiscal years without a built-in preset (from FY 2083/84 onwards, until new
presets ship), create an **Income Tax Slab** record:

- enable *Nepal Employment Slab* (`custom_is_nepal_employment_slab`),
- set *Filing Status* to Any / Individual / Household (`custom_filing_status`),
- define rows with **cumulative** `from_amount` thresholds and
  `percent_deduction_of_total_taxable_income` percentages.

The payroll hook converts the cumulative thresholds into slab widths
automatically and uses them for that fiscal year.

## Partial-month proration on the BS calendar

BS months have 29-32 days (Ashadh frequently 32), so a "monthly" salary must be
prorated against the actual month length. `partial_month.py` provides:

- `bs_month_days(y, m)` - actual length of the BS month,
- `working_days_in_month(y, m, holidays, weekend_days=(5,))` - working days
  (Saturday off by default, plus holiday BS dates),
- `prorate_component(amount, days_in_period, worked_days, method)` - the core
  proration,
- `period_factor(start, end, y, m)` - fraction of a BS month covered by an
  employment interval (mid-month joiners/exiters),
- `lop_days_to_factor(lop_days, y, m)` - convert loss-of-pay days to worked days.

Two methods (setting *Proration Method*, default *Calendar Days*):
`calendar` divides by the BS month length, `working` by the configured working
days. Components opt in with *Prorate on Loss of Pay (BS days)*
(`Salary Component.custom_prorate_on_lop`).

Worked example (calendar method): basic salary NPR 32,000, Ashadh 2083 has
**32 days**, employee worked **20 days**:

```text
daily rate   = 32,000 / 32     = 1,000
prorated pay = 1,000 x 20      = NPR 20,000
```

A full-attendance Ashadh still pays the full monthly amount, because the
denominator is the month's actual length. With the working-days method the
denominator would be the month's working days (Ashadh 2083 has 28 working days).

## Leave accrual per the Labour Act 2074

Sick and home leave are not fixed annual quotas: they accrue **per day actually
worked**. Defaults created on install (Nepal Compliance Settings, *Leave Rules*
child table - doctype *Nepal Leave Rule*):

| Rule | Accrual | Annual cap | Rounding |
| --- | --- | --- | --- |
| Home Leave | 1 day per **20** worked days | 18 days | nearest half day |
| Sick Leave | 1 day per **30** worked days | 12 days | nearest half day |

Everything is configurable per rule: *Days Accrued*, *Per Working Days*,
*Rounding* (none / nearest / up / down), *Max Annual Days* and
*Min Service Days*. Examples with the defaults: 26 worked days accrue
**1.5** home-leave days (26/20 = 1.3 -> nearest half) and **1.0** sick-leave
days (26/30 = 0.87 -> nearest half).

Mechanics:

- **Worked days** come from submitted Attendance in the BS month: *Present* and
  *Work From Home* count 1.0, *Half Day* counts 0.5
  (`worked_days_from_attendance`).
- A scheduler job runs daily at 00:30 but only acts on the **1st day of a BS
  month** (`run_monthly_if_new_bs_month`): it allocates the previous BS month's
  accrual to every active employee as a submitted `Leave Allocation`
  (flagged *Generated From Working Days* with the worked-day basis recorded).
- Manual edits to auto-generated allocations are blocked by the
  `Leave Allocation validate` hook - cancel and let the scheduler regenerate.
- The *Calculate from Working Days* button on Leave Allocation previews an
  entitlement (`nepal_compliance.api.preview_leave_entitlement`).
- `entitlement_for_period` prorates the annual cap across elapsed months
  (e.g. for first-year employees) when you drive it programmatically.
