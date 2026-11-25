# Bikram Sambat (BS) date engine

Nepal runs its official calendar on Bikram Sambat, with New Year on the 1st of
Baishakh and fiscal years running Shrawan 1 to the end of Ashadh. There is no
closed formula for the BS calendar - month lengths are irregular (29-32 days)
and must come from a lookup table. This app ships a **verified dataset covering
1975-2100 BS** and does all conversions with simple ordinal arithmetic on top
of it.

Source files:

- `nepal_compliance/utils/calendar_data.py` - the dataset (generated, do not edit)
- `nepal_compliance/utils/nepali_date.py` - the `NepaliDate` class and helpers (pure Python, no Frappe import)
- `nepal_compliance/utils/fiscal_year.py` - fiscal years, quarters and month bounds
- `nepal_compliance/public/js/nepali_calendar_data.js` - client-side mirror of the dataset
- `development/calendar_bs.csv` + `development/generate_calendar_data.py` - provenance and regeneration

## How the engine works

1. **Dataset** - `calendar_data.py` holds `CALENDAR: {year: [days in Baishakh ... Chaitra]}` for
   1975-2100 BS, plus month and weekday name lists. `days_in_month`, `total_days_in_year` and
   `validate_bs_date` validate against it.
2. **Epoch** - the ordinal zero point is `1975-01-01 BS = 1918-04-13 AD` (`EPOCH_BS`, `EPOCH_AD`).
3. **Ordinal arithmetic** - `_YEAR_START[year]` (built once at import) maps every year to its
   ordinal offset. Then:
   - `bs_to_ordinal(y, m, d) = _YEAR_START[y] + sum(months before m) + d - 1`
   - `ordinal_to_bs` walks the year table back down.
   - AD conversion is just `(ad_date - EPOCH_AD).days`, so a `NepaliDate` and a
     `datetime.date` always agree.
4. **Immutability** - `NepaliDate` is an immutable, hashable, fully comparable value object
   (slots-based, `__setattr__` raises).

Because everything is table arithmetic, conversions are O(1)-ish, exact and
testable without a Frappe site.

### Verified historical anchors

`development/generate_calendar_data.py` refuses to emit data unless **all eight**
of these hold, and the unit tests re-check them:

| BS date | AD date | Event |
| --- | --- | --- |
| 2000-01-01 | 1943-04-14 | New Year 2000 BS |
| 2072-06-03 | 2015-09-20 | Constitution of Nepal (Ashoj 3, 2072) |
| 2075-01-01 | 2018-04-14 | New Year 2075 BS |
| 2077-01-01 | 2020-04-13 | New Year 2077 BS |
| 2081-01-01 | 2024-04-13 | New Year 2081 BS |
| 2082-01-01 | 2025-04-14 | New Year 2082 BS |
| 2081-04-01 | 2024-07-16 | Shrawan 1, 2081 (start of FY 2081/82) |
| 2082-04-01 | 2025-07-17 | Shrawan 1, 2082 (start of FY 2082/83) |

The generator also sanity-checks every year: 12 months, month lengths 28-32
days, year lengths 361-367 days.

## The `NepaliDate` API

```python
from datetime import date
from nepal_compliance.utils.nepali_date import NepaliDate

NepaliDate(2082, 4, 1).to_ad()            # datetime.date(2025, 7, 17)
NepaliDate.from_ad(date(2025, 7, 17))     # NepaliDate(2082, 4, 1)
NepaliDate.parse("2082-04-01")            # also "2082/04/01", "2082.04.01", compact "20820401"
NepaliDate.today()                        # today in Asia/Kathmandu (UTC+05:45)
NepaliDate(2082, 3, 32)                   # valid: Ashadh 2082 has 32 days
NepaliDate(2082, 3, 33)                   # raises NepaliDateError (ValueError)
```

### Constructors

| Constructor | Description |
| --- | --- |
| `NepaliDate(year, month, day)` | validated against the dataset; raises `NepaliDateError` (a `ValueError`) |
| `NepaliDate.from_ad(d)` | from `datetime.date` (or `datetime`) |
| `NepaliDate.from_datetime(dt)` | from `datetime` |
| `NepaliDate.from_ordinal(n)` | days since 1975-01-01 BS |
| `NepaliDate.today(tz=None)` | today; defaults to `Asia/Kathmandu` (`KATHMANDU_TZ`) |
| `NepaliDate.parse(s)` | `2082-04-01`, `2082/4/1`, `2082.4.1` or compact `20820401` |

### Calendar facts

| Member | Description |
| --- | --- |
| `.year`, `.month`, `.day` | BS components |
| `.days_in_month()` | 29-32 depending on year/month |
| `.day_of_year()` | 1-based |
| `.weekday()` / `.isoweekday()` | Monday == 0 (matches `datetime.date`) |
| `.is_weekend()` | True on Saturday (the weekly holiday in Nepal) |
| `.day_name(nepali=False)` | English or Devanagari weekday name |
| `.month_name(nepali=False)` / `.month_name_abbr()` | e.g. `Shrawan` / `Shr` (or `साउन`) |
| `.to_ad()`, `.to_datetime()`, `.to_ordinal()` | conversions out |

### Arithmetic

```python
nd = NepaliDate(2082, 4, 1)     # Shrawan 1, 2082

nd.add_days(31)                 # NepaliDate(2082, 5, 1)
nd.add_months(11)               # NepaliDate(2083, 3, 1) - day clamped to month length
nd.add_years(1)                 # NepaliDate(2083, 4, 1)
nd.replace(day=15)              # NepaliDate(2082, 4, 15)
nd.diff(NepaliDate(2083, 3, 32))
# {'years': 0, 'months': 11, 'days': 31} - relativedelta-style dict (other - self)
NepaliDate(2082, 4, 1) < NepaliDate(2082, 4, 2)      # comparisons and hashing work
```

### Formatting tokens

`NepaliDate.strftime(fmt)` supports:

| Token | Meaning | Example |
| --- | --- | --- |
| `%Y` | 4-digit BS year | `2082` |
| `%y` | 2-digit BS year | `82` |
| `%m` | 2-digit month | `04` |
| `%d` | 2-digit day | `01` |
| `%B` | full BS month name | `Shrawan` |
| `%b` | abbreviated month name | `Shr` |
| `%A` | full weekday name | `Thursday` |
| `%a` | 3-letter weekday name | `Thu` |
| `%j` | day of year, zero padded | `095` (Shrawan 1, 2082) |
| `%F` | ISO-like `%Y-%m-%d` | `2082-04-01` |

### Module-level helpers

| Helper | Description |
| --- | --- |
| `ad_to_bs(d)` / `bs_to_ad(nd)` | quick conversions |
| `format_bs(ad_date, fmt="%Y-%m-%d")` | format a Gregorian date as a BS string |
| `parse_bs_to_ad("2082-04-01")` | BS string to `datetime.date` |
| `month_bounds(y, m)` / `year_bounds(y)` | first and last `NepaliDate` of a BS month / year |
| `iter_days(a, b)` | iterate `[a, b]` inclusive |
| `nepali_period_text(a, b)` | `"X years, Y months, Z days"` |
| `today_bs(tz=None)` | `NepaliDate.today()` |

### Whitelisted HTTP API (`nepal_compliance.api`)

| Endpoint | Description |
| --- | --- |
| `to_bs(ad_date)` | AD -> BS (`bs`, `bs_formatted`, `bs_formatted_np`, `weekday`) |
| `to_ad(bs_date)` | BS -> AD |
| `today_bs()` | today BS + fiscal year label |
| `convert_date_range(from_bs, to_bs)` | BS range -> AD range |
| `fiscal_year_bounds("2082/83")` | FY label -> AD bounds |

## Fiscal years (Shrawan - Ashadh)

`nepal_compliance/utils/fiscal_year.py`:

- Labels look like `2082/83` (`normalize_fy_label` also accepts `2082-83`, `2082/2083`).
- `fy_label_for_bs_date(nd)` - a date in Shrawan onwards belongs to the FY starting that
  BS year; Baishakh-Ashadh belong to the FY that started the previous year.
- `fy_bounds_bs` / `fy_bounds_ad` - (Shrawan 1 of start year, last day of Ashadh of end year).
- Quarters follow the Nepali convention (`fy_quarters`): Q1 Shrawan-Ashwin, Q2 Kartik-Poush,
  Q3 Magh-Chaitra, Q4 Baishakh-Ashadh.

```python
from nepal_compliance.utils.fiscal_year import fy_bounds_ad, fy_quarters

fy_bounds_ad("2082/83")   # (date(2025, 7, 17), date(2026, 7, 16)) - 365 days
fy_bounds_ad("2081/82")   # (date(2024, 7, 16), date(2025, 7, 16)) - 366 days
```

ERPNext integration: `ensure_fiscal_years(start_label, end_label)` creates `Fiscal Year`
records with `custom_is_nepal_fy`, `custom_bs_start` and `custom_bs_end` filled; the
`Fiscal Year on_update` doc event (`sync_fiscal_year_bs_fields`) flags and fills the BS
bounds automatically for any fiscal year that matches the Shrawan-Ashadh pattern.

## Regenerating the calendar data

The dataset is vendored from the MIT-licensed
[nepali-datetime](https://github.com/dxhler/nepali-datetime) project
(`development/calendar_bs.csv`). Never edit the generated files by hand; instead:

```bash
python3 development/generate_calendar_data.py
```

The script verifies the eight anchors (it aborts if any fails), then writes:

- `nepal_compliance/utils/calendar_data.py` (Python dataset), and
- `nepal_compliance/public/js/nepali_calendar_data.js` (client-side mirror)

and prints golden values for the current fiscal years (useful for tests).

## Client-side mirror

The desk client needs BS dates without a server round-trip. The app includes
(see `app_include_js` in `hooks.py`):

1. `nepali_calendar_data.js` - exposes `window.NEPAL_BS_CALENDAR` (year -> month lengths),
   `window.NEPAL_BS_EPOCH`, `window.NEPAL_BS_MONTHS_EN` / `NEPAL_BS_MONTHS_NP` and the
   supported year range - the same data as the Python module, generated by the same script.
2. `nepali_date_converter.js` - AD <-> BS conversion in the browser, using the mirror dataset.
3. `nepali_date_control.js` - shows BS date hints next to date fields and in list views,
   controlled by the *Show BS Date Hints on Forms* / *Show BS Dates in List Views* /
   *BS Date Format* settings (delivered to the client via `extend_bootinfo`).

Both sides are generated from one CSV, so server and client can never disagree.
