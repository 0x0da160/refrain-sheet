---
type: format-concept
title: CSV check sheets and routines
description: The .check.json file that holds an import target's rules for a CSV file, how its values are counted, and routines, which keep a file's headings, steps, check sheet and save settings together.
sources:
  - resource: ../../src/core/csv/check.ts
  - resource: ../../src/core/csv/import-check.ts
  - resource: ../../src/core/csv/learn-check.ts
  - resource: ../../src/core/csv/routine.ts
status: stable
---

# CSV check sheets and routines

A **check sheet** (検品表) holds the rules of the system a CSV file goes into: the
encoding, the headings, required values, lengths, refused characters, number and
date formats. Data > Check Values > Check Import checks the open file against it. A
**routine** (型) keeps a file's headings, its [steps](csv-steps.md), its check
sheet and its save settings as one thing. Both only read the file, or change
values through paths that already exist.

## Decisions

1. **One rule set per import target, in its own file.** A check sheet is a JSON
   file with `type: "refrain-sheet.csv-check"`. A routine is a steps file of
   version 3, which may embed a check sheet's body.
2. **The rules.**
   - File: encoding, BOM, line endings, delimiter, headings (`exact` names and
     order, `anyOrder`, or `subset`: each heading is one of the names and any may
     be left out), number of columns, minimum and maximum number of data rows.
   - Rows: a **key** of one or more columns whose values together no two rows may
     share. A row whose key columns are all empty is not compared.
   - Column: required (not empty after trimming), unique, maximum characters,
     maximum half-width columns (`maxWidth`), maximum bytes, characters refused
     (the four kinds of Check Characters), format (`digits`, `number`, or `date`
     with one of a fixed list of patterns), a list of allowed values, a regular
     expression.
   - Not supported: checking against another CSV file, postal code and prefecture
     agreement, Japanese era dates, and rules between columns or rows other than
     the key.
3. **Bytes are counted on the value, in the check sheet's encoding, with the
   encoder a save uses** (`encodeText` in `src/core/csv/encoding.ts`), without the
   quotes a CSV field may carry. Half-width columns are counted without the
   encoding: U+0000 to U+007F or a half-width katakana takes one column, every
   other character two. Import specs use all three units, so none replaces
   another.
4. **Columns are found as steps find them:** by heading when there is a header row,
   by position otherwise, and a missing or repeated heading is chosen by the user.
   The header row is never checked against column rules.
5. **The check never changes the file.** Each failing cell is listed and goes to its
   cell. A rule that a Clean Up Values tool can fix offers **Fix**, which runs that
   tool on the failing cells only, as one undoable step.
6. **Three ways to get a check sheet:** learned from the open file
   (`src/core/csv/learn-check.ts`), made in a form, or opened from a file. Learning
   is deterministic, never AI: per column it proposes the format, the longest value
   in characters, width and bytes, the character kinds that never occur, and the
   allowed values when there are at most 20 and some value repeats. The limits start
   cleared, since this month's longest value is rarely the target's own limit.
7. **Kept like steps.** On this device under a name, up to 50, and as a file
   (`<name>.check.json`). A check sheet file is untrusted data: an unknown key, a
   wrong type or a value over a limit refuses the whole file. Limits: 64 KB, 256
   columns, 16 key columns, 1,000 allowed values a column, and
   `MAX_PATTERN_LENGTH` (1,024) characters a pattern; a regular expression runs
   through the search code with its time budget.
8. **The panel re-checks on every change** up to `LARGE_OP_CELLS` cells, and in
   slices with Check Again above that. Its character rules use the classifier of
   Check Characters (`src/core/csv/char-check.ts`), so the two never disagree.
9. **Routines** add three optional keys to the steps file: `match` (the headings
   that identify the file), `check` (a check sheet's body) and `save` (encoding, BOM
   and line endings). On opening a CSV whose headings equal a routine's `match`,
   ignoring whitespace around each and empty ones at the end, a bar offers to run
   it, only while the file is as it was opened. A routine never runs by itself, and
   the app first says what differs: headings added, removed or moved, another
   encoding or line ending.
10. **Run Steps on Several Files** (`src/app/commands/csv/steps-batch.ts`) runs
    saved steps or a routine on files the user picks, or on a folder in Chrome
    and Edge. The files picked are never changed: each result is a new file, and
    one table lists the results.
11. **Not done:** sending data to a checking service, AI, or fixing without the user
    pressing Fix.

## Examples

A check sheet:

```json
{
  "type": "refrain-sheet.csv-check",
  "version": 1,
  "name": "会計サービスの取り込み",
  "headerRow": true,
  "file": {
    "encoding": "shift_jis",
    "bom": false,
    "lineEndings": "crlf",
    "headings": { "names": ["受注番号", "受注日", "品名", "金額"], "match": "exact" },
    "rows": { "min": 1, "max": 10000 }
  },
  "columns": [
    {
      "column": { "heading": "受注番号" },
      "required": true,
      "unique": true,
      "format": { "kind": "digits", "length": 10 }
    },
    {
      "column": { "heading": "受注日" },
      "required": true,
      "format": { "kind": "date", "pattern": "yyyy/mm/dd" }
    },
    { "column": { "heading": "品名" }, "maxBytes": 40, "refuse": ["halfwidthKana", "vendor", "invisible"] },
    { "column": { "heading": "金額" }, "format": { "kind": "number", "decimals": 0, "negative": false } }
  ]
}
```

A routine (a steps file of version 3):

```json
{
  "type": "refrain-sheet.csv-steps",
  "version": 3,
  "name": "店舗売上の月次処理",
  "headerRow": true,
  "match": { "headings": ["店舗コード", "日付", "売上"] },
  "steps": [{ "tool": "zeroPad", "digits": 4, "columns": [{ "heading": "店舗コード" }] }],
  "check": { "file": { "encoding": "shift_jis" }, "columns": [] },
  "save": { "encoding": "shift_jis", "bom": false, "lineEndings": "crlf" }
}
```
