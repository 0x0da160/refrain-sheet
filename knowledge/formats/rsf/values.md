---
type: format-concept
title: RSF formula value model
description: Value kinds, the error set, and date-serial semantics (including the workbook-timezone and display-language dependence of TODAY/NOW/TEXT).
sources:
  - resource: ../../../src/core/formula/value.ts
  - resource: ../../../src/core/formula/date.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T12:09:14Z
---

# The formula value model

A formula value is one of: **blank**, **number** (always a finite double),
**text**, **boolean**, **error**, or — only where arrays are allowed — a
rectangular **array**. Coercion rules are stated exhaustively in
`src/core/formula/value.ts` and summarized in the offline help.

Dates are **not** a separate value kind; they are numbers on the serial
scale below. That is why `=A1+7` means "a week later" with no special
case, and why a date displays as its serial number in a cell without a date
format (`numberFormat.dateFormat` or `code`; see
[json-document.md](json-document.md#styles)). A date typed as text is a number
in a cell with one, and text in a cell without.

## The error set

| Error     | Meaning                                                                               |
| --------- | ------------------------------------------------------------------------------------- |
| `#ERROR!` | The formula does not parse.                                                           |
| `#NAME?`  | Unknown function or name.                                                             |
| `#VALUE!` | Wrong type, or wrong shape (a function was given ranges of different sizes).          |
| `#DIV/0!` | Division by zero, or an average/deviation with no eligible values.                    |
| `#REF!`   | A deleted or out-of-range reference.                                                  |
| `#CYCLE!` | A circular reference, detected across worksheets.                                     |
| `#N/A`    | A lookup found no match, or an array has no cell there.                               |
| `#NUM!`   | Out of range, or a result that is not a finite number.                                |
| `#SPILL!` | A dynamic array cannot write its result (see [dynamic-arrays.md](dynamic-arrays.md)). |
| `#CALC!`  | A dynamic array produced no values at all, or a `LAMBDA` is left as a result.         |
| `#NULL!`  | Two ranges with a space between them have no cell in common.                          |

Errors are values: they propagate through every operator and function
except `IFERROR`. An error code **typed literally into a cell** stays text
and never propagates — only the engine creates error values.

## Date serials

- Whole numbers are days; the fractional part is the time of day. Serial `61`
  is **1900-03-01T00:00:00Z**, and from there on the calendar is the proleptic
  Gregorian one, as in Excel and Google Sheets.
- The serials below are those spreadsheets share: `1` is 1900-01-01, `60` is a
  29 February 1900 that never was, and `0` reads as day 0 of January 1900.
  Up to version 0.13 serial `0` was 1899-12-30, so formulas over those 60 days
  gave results one day apart. Nothing stored in a file changes: dates are
  stored as they were typed or as numbers.
- Valid serials run from `0` to 9999-12-31; anything outside is `#NUM!`.
- **All conversions in the formula engine itself are UTC.** No function in
  `src/core/formula/date.ts` reads a timezone or a DST rule directly, so
  `DATE`, `YEAR`, `MONTH`, `DAY`, and `DATEDIF` return the same answer on
  every machine regardless of any setting.
- **`TODAY()` and `NOW()` read the workbook's own stored timezone**, not
  the opening machine's clock (see
  the `timezone` key in [json-document.md](json-document.md#workbook-top-level)).
  The workbook shifts the real host-clock instant by its stored IANA
  zone's offset before handing it to the UTC-only formula engine, so
  "today" means the current date in the workbook's own timezone. Because
  that timezone travels with the file, a `.rsf` file still computes the
  same `TODAY()`/`NOW()` wherever it is opened. A file with no stored
  timezone defaults to `UTC`, its exact original behavior.
- **`TEXT()`'s `ddd`/`dddd` weekday-name tokens read the workbook's own
  stored display language** (see
  the `language` key in [json-document.md](json-document.md#workbook-top-level)),
  not the opening machine's active UI language, for the same reason: the
  same formula renders identical text wherever the file is opened. A file
  with no stored display language, or an unrecognized value, defaults to
  `en`.

## Volatile formulas

`TODAY()`, `NOW()`, `RAND()` and `RANDBETWEEN()` depend on the clock rather
than on cells. The clock the whole workbook reads advances at exactly three moments:

1. when the workbook is created or loaded,
2. on any mutation (which invalidates the evaluation memo anyway),
3. when **Data > Recalculate** is chosen.

There is **no background timer**. An idle workbook never recalculates on
its own, so an open tab cannot burn CPU and a document cannot appear to
change by itself. Volatility is a property of the function, recorded in
the registry, and is not stored in the file.
