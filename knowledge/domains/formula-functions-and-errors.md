---
type: domain-concept
title: Formula functions and errors
description: The 69-function inventory by group, criteria syntax for COUNTIF/SUMIF, lookup semantics, choosing among cases, SUMPRODUCT, subtotals of the rows on screen, cell positions, Unicode-code-point-safe text functions (including TEXTSPLIT and width conversion), dates as numbers, and the full error code list.
sources:
  - resource: ../../README.md
  - resource: ../../src/core/formula-functions.ts
  - resource: ../../src/core/formula-criteria.ts
  - resource: ../../src/core/formula-date.ts
  - resource: ../../src/core/formula-text.ts
  - resource: ../../src/core/formula-value.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Formula functions and errors

**This is not a claim of Excel or Google Sheets compatibility.** The
functions use familiar names and argument orders, and the great majority of
everyday formulas behave identically, but the differences documented here
are deliberate, not accidental.

## Function inventory

All 69 functions, grouped as they appear in the offline help
(**Help > Formula and Function Help**). `[square brackets]` mark optional
arguments. `src/core/formula/functions/index.ts`'s `FUNCTION_DEFS` is the single
shared source of truth for this list, the autocomplete metadata, and the
evaluator, so documented functions cannot drift from implemented ones — a
test enforces this.

| Group                      | Functions                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Aggregation                | `SUM` `AVERAGE` `MIN` `MAX` `COUNT` `COUNTA` `COUNTBLANK`                                                                   |
| Conditional aggregation    | `COUNTIF` `COUNTIFS` `SUMIF` `SUMIFS` `AVERAGEIF` `AVERAGEIFS`                                                              |
| Logical and error handling | `IF` `IFS` `SWITCH` `AND` `OR` `NOT` `IFERROR`                                                                              |
| Math and rounding          | `ROUND` `ROUNDUP` `ROUNDDOWN` `ABS` `MOD` `PRODUCT` `SUMPRODUCT` `SUBTOTAL`                                                 |
| Lookup and reference       | `XLOOKUP` `VLOOKUP` `INDEX` `MATCH` `ROW` `COLUMN`                                                                          |
| Text                       | `LEFT` `RIGHT` `MID` `LEN` `TRIM` `CONCAT` `TEXTJOIN` `SUBSTITUTE` `REPLACE` `UPPER` `LOWER` `TEXT` `TEXTSPLIT` `ASC` `JIS` |
| Date and time              | `TODAY` `NOW` `DATE` `YEAR` `MONTH` `DAY` `DATEDIF` `EDATE` `EOMONTH`                                                       |
| Statistics                 | `MEDIAN` `MODE.SNGL` `STDEV.S` `STDEV.P` `VAR.S` `VAR.P` `RANK.EQ`                                                          |
| Dynamic arrays             | `FILTER` `UNIQUE` `SORT` `SEQUENCE`                                                                                         |

Dynamic-array functions (`FILTER`, `UNIQUE`, `SORT`, `SEQUENCE`,
`TEXTSPLIT`, plus `XLOOKUP`/`INDEX`/`IFERROR` when asked for a whole row or
column and `ROW`/`COLUMN` when given a range of several rows or columns)
are covered in depth in
[dynamic-arrays-and-spilling.md](dynamic-arrays-and-spilling.md).

## Choosing among cases (`IFS`, `SWITCH`)

- `IFS` tests its conditions in order and returns the value paired with
  the first true one. When none is true it is `#N/A`; write `TRUE` as the
  last condition for a default. Conditions read as `IF`'s does: a number is
  true unless it is zero, text is `#VALUE!`, and an error propagates. An
  odd number of arguments is `#ERROR!`, like any wrong argument count.
- `SWITCH` compares its first argument with each case using the lookups'
  equality (below): text ignores case, a number never equals text, and a
  blank equals `""`. A last argument without a pair is the default; with
  none, no match is `#N/A`.
- Both evaluate only what they need, as `IF` does: the value or result
  that is not chosen is never evaluated, so it may hold an error.

## `SUMPRODUCT`

Multiplies the cells at the same position in every array and adds the
products. The arrays must have the same shape, or the result is
`#VALUE!` (never truncated or recycled). A number counts as itself,
`TRUE`/`FALSE` as 1/0 (as they do inside `SUM`'s ranges), and text and
blanks as 0; an error propagates.

Because a comparison spreads over a range but arithmetic does not (see
[dynamic-arrays-and-spilling.md](dynamic-arrays-and-spilling.md)), a
condition is written as its own argument —
`=SUMPRODUCT(A1:A9="Tokyo", C1:C9)` — not multiplied in:
`(A1:A9="Tokyo")*C1:C9` is `#VALUE!`. Counting a boolean as 1 is a
deliberate difference from conventional spreadsheets, which count it as 0
here and need `--(…)` to convert it.

## The rows on screen (`SUBTOTAL`)

`=SUBTOTAL(9, B2:B20)` adds up the rows that are shown
(`src/core/formula/functions/subtotal.ts`). The first argument says what to
do: 1 `AVERAGE`, 2 `COUNT`, 3 `COUNTA`, 4 `MAX`, 5 `MIN`, 6 `PRODUCT`,
7 `STDEV.S`, 8 `STDEV.P`, 9 `SUM`, 10 `VAR.S`, 11 `VAR.P`. Each does with the
cells that are counted what the function of that name does with a range.

- Rows a filter hides are never counted. Rows a person hid are not counted
  when 100 is added to the number (`109`). Hidden columns are.
- A cell whose formula calls `SUBTOTAL` is not counted by another one, so a
  grand total can cover the totals of its groups. An error in a cell that is
  not counted does not matter.
- The other arguments are references. Anything else, and any other number,
  is `#VALUE!`.
- It is the one function whose result changes without a cell changing. A
  filter or hiding rows by hand recomputes the formulas that call it and what
  reads them (`RecalcEngine.shownRowsChanged`), and the clock of `TODAY` stays
  where it is.
- What a filter hides is what it hid when it was applied
  (`workbook/filter/filtered-rows.ts`). In a file just opened nobody has worked
  that out yet, so the engine does before the first formula is evaluated, once
  a formula of the workbook asks (`workbook/shown-rows.ts`).
- Turning on a filter, and Reapply, do not take the subtotals under a list
  for its data.

## Cell positions (`ROW`, `COLUMN`)

- With nothing between the brackets they report the formula's own cell,
  1-based, so they change when rows or columns are inserted above or to
  the left of it.
- With a reference they report where it points: `ROW(C5)` is 5,
  `COLUMN(C5)` is 3. A range of several rows (for `ROW`) or columns (for
  `COLUMN`) spills one number per row down a column, or per column along a
  row; a whole-column range covers the used rows.
- The reference is never read, so `=ROW(A1)` in `A1` is not a circular
  reference. Anything not written as a reference — `ROW(5)`, or the result
  of another function — is `#VALUE!`; no function here returns a
  reference.

## Errors

`#ERROR!` (does not parse), `#NAME?` (unknown function), `#VALUE!` (wrong
type or shape), `#DIV/0!`, `#REF!` (deleted or invalid reference),
`#CYCLE!` (circular reference — see
[formulas-and-references.md](formulas-and-references.md)), `#N/A` (lookup
found nothing), `#NUM!` (out of range or not a finite number), `#SPILL!` (a
dynamic array cannot write its result), and `#CALC!` (a dynamic array
produced no values). Errors propagate through every operator and function
except `IFERROR`.

## Criteria (`COUNTIF`, `SUMIF`, and friends)

A criterion is a value, or text beginning with a comparison operator:
`"apple"`, `"=apple"`, `"<>apple"`, `">10"`, `">=10"`, `"<5"`, `"<=5"`.

- Text comparison is **case-insensitive** and uses a fixed,
  locale-independent case fold, so results never depend on the host's
  language settings.
- `*` matches any run of characters and `?` matches exactly one Unicode
  code point. Write `~*`, `~?`, or `~~` for a literal one.
- An ordering comparison (`<`, `<=`, `>`, `>=`) with a numeric operand
  matches only numeric cells; with a text operand it matches only text
  cells — that is what stops `">10"` from counting the word `"zebra"`.
- `""` and `"="` match blank cells; `"<>"` matches non-blank ones.
- Every criteria range in one call must have the same shape; a mismatch is
  `#VALUE!` rather than a silently misaligned scan.
- Matching never compiles a regular expression. The wildcard matcher
  (`src/core/formula/criteria.ts`) is a hand-written, bounded scan whose
  worst case is proportional to pattern length × subject length, so no
  criterion can trigger catastrophic backtracking — see
  [`../operations/security-threat-model.md`](../operations/security-threat-model.md).

## Lookups

- `XLOOKUP` supports exact matching (`match_mode` 0, the default) and
  wildcard matching (2), searching first-to-last (`search_mode` 1, the
  default) or last-to-first (-1). The approximate modes (-1, 1) and the
  binary-search modes (2, -2) are **not implemented** and report
  `#VALUE!` — they are refused rather than silently downgraded to a
  different search.
- `VLOOKUP` and `MATCH` do offer approximate matching. It assumes the
  lookup column is sorted ascending (descending for `MATCH` with
  `match_type` -1); the scan is linear and forward, so unsorted input
  yields a defined but not meaningful answer, never a hang.
- Nothing found is `#N/A`, unless `XLOOKUP`'s `if_not_found` argument is
  given.
- Lookup arrays may live on another worksheet of the same workbook.

## Text and Unicode

`LEN`, `LEFT`, `RIGHT`, `MID`, `REPLACE`, and the `?` wildcard count
**Unicode code points**, never UTF-16 units and never grapheme clusters:

- Not UTF-16 units, so `LEFT` can never cut an emoji in half or emit a lone
  surrogate.
- Not grapheme clusters, because segmenting those depends on the host's
  bundled Unicode tables — and a `.rsf` file must compute the same values
  on every machine (see the determinism note in
  [`../operations/security-threat-model.md`](../operations/security-threat-model.md)).

So `LEN("日本語")` is 3 and `LEN("🍎")` is 1, while a combining accent
(`e` + U+0301) counts 2 and a three-person family emoji counts 5. `TRIM`
removes surrounding whitespace and collapses runs of ordinary spaces, but
never touches a line break or an ideographic space. Text results are capped
at 32,767 characters.

`TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty],
[match_mode], [pad_with])` splits at the row delimiters first, then each
row at the column delimiters, and returns the pieces as text:

- A delimiter argument may be a range naming several delimiters (there
  are no `{…}` array constants in formulas), up to 32 in all. Where two
  match at the same position the longer is used. An empty delimiter is
  ignored, and at least one non-empty one is needed (`#VALUE!` otherwise).
- `ignore_empty` `TRUE` drops empty pieces and empty rows; `match_mode` 1
  ignores case (0, the default, matches it exactly). Rows shorter than the
  widest are padded with `pad_with`, `#N/A` unless given. `text` must be a
  single value, and a result that would exceed the dynamic-array limits is
  `#NUM!`.

`ASC` makes text half-width and `JIS` full-width, with the same table as
**Data > Clean Up Values**' width tool (`convertWidth` in
`src/core/formula/text.ts`): ASCII letters, digits, symbols and the space
against their full-width forms (U+FF01–U+FF5E and U+3000), and katakana
against the half-width katakana block, where `ｶﾞ` and `ガ` correspond.
Kanji, hiragana and every other character are kept, and the punctuation
`「」。、` stays full-width under `ASC`, as in Clean Up. The table is fixed
in the code rather than asked of the host, so the result is the same on
every machine.

## Dates and times

A date is a **number**, not a separate kind of value:

- Serial `0` is **1899-12-30**; whole numbers are days and the fraction is
  the time of day, so `=A1+7` means a week later.
- That epoch makes RSF serials identical to Excel and Google Sheets for
  every date from **1900-03-01 onward**. RSF deliberately does not
  reproduce Excel's fictitious 1900-02-29, so for the 60 days before that
  an RSF serial is one greater than the Excel serial.
- **Date arithmetic is UTC.** `DATE`, `YEAR`, `MONTH`, `DAY`, `DATEDIF`,
  `EDATE`, and `EOMONTH` have no timezone or DST input at all, so they return the same answer on
  every machine.
- **`TODAY()` and `NOW()` use the workbook's own timezone**, not the
  opening machine's clock. Every workbook stores an IANA timezone
  (**File > This File > Timezone…**; a new workbook defaults to the browser's local
  zone), so a `.rsf` file still computes the same `TODAY()`/`NOW()`
  wherever it is opened — the timezone travels with the file. Changing it
  recalculates the workbook immediately. A file saved before this setting
  existed has no stored timezone and defaults to UTC, its original
  behavior. `TODAY()`/`NOW()` are volatile: they change only when the
  workbook is edited or **Data > Recalculate** is chosen — there is
  deliberately no background recalculation timer.
- **`TEXT()`'s date format codes** support years (`yyyy`, `yy`), months
  (`m`, `mm`, `mmm`, `mmmm`), days (`d`, `dd`), weekdays (`ddd`, `dddd`,
  and the Japanese `aaa`, `aaaa`), the Japanese era (`g`–`ggg` with `e`),
  hours, minutes and seconds (`h`, `mm`, `ss`, `AM/PM`) and durations
  (`[h]:mm`), each usable at most once. Between them go `-`, `/`, `.`,
  `:`, `,`, a space, `年月日時分秒`, brackets, and text in quotes (matching
  is case-insensitive, like Excel's own format codes). The exact list is
  the header of `src/core/formula/text-format.ts`. Any other format code is
  outside this documented subset and `TEXT()` returns `#VALUE!` rather than
  guessing. Number codes are `0` and `#,##0` with fixed decimals and `%`;
  several `0`s pad with zeros (`000`).
- **`ddd`/`dddd` render in the workbook's own stored display language**
  (**File > This File > Date and Weekday Language…**; a new workbook defaults to the
  application's current menu language), not the opening machine's UI
  language, for the same reproducibility reason as the timezone above. It
  is independent of the application's own English/日本語 menu-language
  toggle. A file saved before this setting existed has no stored display
  language and defaults to English.
- `DATE` rolls month and day overflow into neighbouring months and years,
  so `DATE(2020, 3, 0)` is 29 February 2020 and `DATE(2020, 13, 1)` is
  1 January 2021. A year of 0–1899 means 1900 + year.
- `EDATE` moves a date by whole months, keeping its day of the month or
  using the target month's last day when that month is shorter: one month
  after 31 January 2024 is 29 February 2024. `EOMONTH` gives the last day
  of the month that many months away. Both drop the time of day, truncate
  the month count toward zero, and work in UTC like `DATE`.
- `DATEDIF` supports `"Y"`, `"M"`, `"D"`, `"YM"`, `"YD"`, and `"MD"`. `YD`
  and `MD` advance the start date to its last anniversary on or before the
  end date, so they never return the negative values Excel's `MD` is known
  for. A reversed range or an unknown unit is an error, not a guess.
- **Dates display as their serial number** unless the cell has a date
  format: **Format > Number Format > Number Format…**'s Date kind draws the
  serial with `TEXT()`'s date codes (`yyyy/mm/dd` and seven others), and
  also redraws text that is a date alone (`2026/12/08`). The value stays the
  serial (or the text), so formulas see it unchanged; `TEXT()` gives the
  same spelling as a value.
