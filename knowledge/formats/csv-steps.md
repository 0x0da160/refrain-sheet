---
type: format-concept
title: CSV steps file
description: The .steps.json file that keeps the clean-up steps of a CSV file under a name, its versions and limits, and what running it does to the file.
sources:
  - resource: ../../src/core/csv/steps.ts
  - resource: ../../src/core/csv/steps-file.ts
  - resource: ../../src/core/csv/steps-plan.ts
status: stable
---

# CSV steps file

People who fix the same kind of CSV every month run the same Data > Clean Up
Values tools with the same settings each time. Saved steps keep those tools
under a name and run them again on the next file of the same shape. A steps
file (`<name>.steps.json`) carries them to a colleague or another computer.

## Decisions

1. **Saved afterwards.** Steps are chosen from the list of what was done to the
   open file, not recorded after pressing a button. A tool applied to a
   selected range is listed but cannot be saved, since the range means nothing
   in next month's file. Neither can a tool applied after columns were added or
   deleted, since the next file does not have those columns
   (`logColumnChange` in `src/app/csv-step-log.ts`).
2. **One Undo undoes the whole run.** The steps are planned without touching the
   file (`src/core/csv/steps-plan.ts`): each step sees the values the steps
   before it would leave and skips the rows they would delete. The result is one
   `HistoryEntry`: a `cells` operation, then a `csvRows` deletion. If a step is
   refused, nothing is applied and the message names the step.
3. **Columns by heading.** With a header row a column is named by its heading, so
   a file whose columns moved still matches. A heading that is empty or repeated
   in the file the step ran on is named by position instead. Headings compare
   exactly, ignoring only whitespace before and after; a missing or repeated
   heading is chosen by the user before anything runs. Nothing is guessed.
4. **Scope.** CSV files only: the clean-up tools, Remove Duplicate Rows and Remove
   Notes Above Table. Not cells edited by hand, sorting, deleting rows by a
   condition, or RSF workbooks. The CSV-only edition leaves saved steps out,
   because it has no Clean Up Values tools (`src/app/edition.ts`).

## The file

JSON with `type: "refrain-sheet.csv-steps"`, `version`, `name`, `headerRow` and
`steps`. Each step is a clean-up tool's settings as `CleanUpOptions`
(`src/core/clean-up.ts`) plus `columns`, `{ "tool": "removeDuplicateRows",
"columns": [...] }`, or `{ "tool": "removeLeadingNotes" }`. A column is
`{ "heading": "社員番号" }` or `{ "index": 2 }` (from 0).

A file is written as the oldest version that holds its content, so an older app
still reads what it can, and says a newer file is from a newer version instead
of calling it broken:

- **Version 1:** the clean-up tools and Remove Duplicate Rows.
- **Version 2:** also Remove Notes Above Table
  (`src/core/csv/leading-notes.ts`). It names no columns, deletes however many
  notes the file has, and can only be the first step: the steps after it start
  at the first row after the notes. A version 1 file holding it is refused.
- **Version 3:** also the optional keys of a routine, `match`, `check` and `save`
  ([check sheets and routines](csv-check-sheets.md), decision 9).

## Untrusted input

A steps file may come from someone else (`parseCsvStepsFile`):

- An unknown key, an unknown tool, a wrong type or a value over a limit refuses
  the whole file; nothing is read in part, dropped or defaulted.
- Limits: 256 KB of text, 50 steps, 256 columns a step, a name of 100
  characters, a heading of 1,024 characters, a search or replacement of
  `MAX_PATTERN_LENGTH` (1,024) characters, 1 to 30 digits for zero padding.
- Every clean-up step must pass `makeCleaner`, the same check the tool's dialog
  applies.
- Loaded steps never run by themselves: the UI shows every step, regular
  expressions included, as text first. A regular expression runs through the
  search code, with its length limit and time budget.
- A steps file holds headings and search text, which can be confidential; the
  export dialog says so.

## Where steps are kept

On this device under a name (`localStorage`, `src/app/saved-csv-steps.ts`), up to
50 sets, stored as steps-file text and read back through `parseCsvStepsFile`.
Opened from `file://`, where every local HTML file shares one storage, the app
keeps them in memory only and says so, so the steps file is the durable copy.
Steps are never written into the CSV or an RSF file.

A run changes nothing in the save path, so a save still rewrites only the changed
fields and drops only the deleted rows
([the preservation guarantee](../domains/csv-preservation-guarantee.md)). A run is
refused while a filter or a sort is on, and a protected file first asks to start
editing.
