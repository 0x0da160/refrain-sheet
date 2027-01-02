---
type: ui-concept
title: Comparing two files
description: How two files are compared and shown — two files dropped together, the comparison's own tab, how rows and columns are matched, what counts as a change, values that went to other rows, differences in how the files are written, the list of what was found, the ways to show it on a computer and on a phone, and its limits.
sources:
  - resource: ../../src/core/compare/tables.ts
  - resource: ../../src/core/compare/row-keys.ts
  - resource: ../../src/core/compare/columns.ts
  - resource: ../../src/core/compare/lines.ts
  - resource: ../../src/core/compare/loose.ts
  - resource: ../../src/core/compare/moved-values.ts
  - resource: ../../src/core/compare/writing.ts
  - resource: ../../src/core/compare/findings.ts
  - resource: ../../src/core/compare/file-order.ts
  - resource: ../../src/app/state/comparisons.ts
  - resource: ../../src/app/commands/compare/index.ts
  - resource: ../../src/app/commands/compare/wording.ts
  - resource: ../../src/ui/compare/session.ts
  - resource: ../../src/ui/compare/index.ts
  - resource: ../../src/ui/compare/findings-panel.ts
  - resource: ../../src/ui/shell/drop-overlay.ts
status: stable
---

# Comparing two files

Two files are compared in a tab of their own. Nothing in it is edited or
saved, and neither file changes. The minimal edition leaves it out.

## Starting one

- **Two files dropped together.** While they are over the window it shows two
  places: a large one to compare them and a small one to open each. The place
  under the pointer decides (`DropOverlay`). One file dragged over an open one
  can be opened or compared with it, and over the home screen opened or
  [checked](checking-before-sending.md); three or more are opened. A browser that
  does not tell the number of files before the drop gets both places, and a
  single file dropped to be compared is opened with a note that two are needed.
- **Data > Compare Two Files…**, also a card of the home screen: a file for each
  side, open ones or files from the device. Two picked at once fill both sides. A
  phone has no dragging of files, so this is the way there.
- **From a ZIP or gz file.** One picked or dropped for a side gives the file in it,
  or a list of its files to pick one from (`src/app/commands/packed-open.ts`).

The earlier file goes on the left, as **Before**. What tells them apart, in
this order: the number of a copy (`report (2)`), a date or number in the name,
a word such as `old` or 新, and the time of the last change. What decided it
stands beside the result, with a button that swaps the sides.

## Where it lives

`AppState.comparisons` holds them apart from the files. One is in front exactly
while `activeTabId` is null, so every command that needs a file is off without
knowing about comparisons. A file that was only dropped is read
(`loadToCompare`) but not opened; pressing its name opens it at the row in
front. An open file that is edited is compared again when the comparison comes
back to the front, at the change that was in front before.

`CompareSession` has the result, the folded rows, the hidden kinds and the
change in front, without a DOM. Each way to show it reads the same rows from
there, so switching keeps the place.

## Table or text

CSV, TSV and JSONL files can be compared as tables or as text, and a switch is
in the bar. A worksheet of a workbook is a table, by its computed values as they
are shown; Markdown, JSON, YAML and text files are text. A table and a text are
refused with a message.

## Which row belongs to which

In a table, a row is matched by what names it:

1. A column whose values do not repeat, or two or three together
   (`findRowKeys`). Codes and names count for more than plain numbers. A column
   that only counts the rows is used while it counts the same ones, and dropped
   when a row was put in and the rest numbered again.
2. With no such column, by what the rows hold: equal rows first, then those
   that are more alike than not.
3. Or as the user says in the settings: by columns they pick, or by order.

Columns are matched by heading, then by values for one that was renamed. Notes
above the headings are left out and counted apart. What was decided (the columns
the rows were matched by, the row taken for the headings) is said beside the
result, since everything in it rests on that.

## What counts as a change

| Sign | Kind         | Meaning                                                                                  |
| ---- | ------------ | ---------------------------------------------------------------------------------------- |
| ≠    | Changed      | A value differs. Missing zeros in front (`007`, `7`) always count, and are listed apart. |
| ＋   | Added        | The row is only in the later file.                                                       |
| −    | Removed      | The row is only in the earlier file.                                                     |
| ⇅    | Moved        | The same row in another place.                                                           |
| ≈    | Writing only | Spaces, width, case, separators, date style: the same value for most                     |

Every kind has a sign beside its colour, and a second pair of colours, blue and
orange, is in the settings. Two kinds start hidden when they would bury the
rest: moves in a table that was sorted again, and rows that differ only in
writing when more than half do. They are in the list of what was found all the
same, with a button that shows them.

The result never says more than is known. "Identical" is said only when every
byte is. "All values are the same" is said only when all of them were compared:
a column that was left out, and rows past the limit, are named with the result.

### Values that went to other rows

A cell deleted in one column moves the rest of that column up by a row, and a
table sorted without one of its columns leaves that one behind. Row by row that
looks like many changes, though every value is still there, next to the wrong
name. So each column is also looked at as a whole (`findMovedValues`): with five
rows changed or more, whether nearly all their values came from the same distance,
or all stood in those rows before. The result names the column first, as an
accident and not as edits.

It is a judgment, kept strict so that ordinary edits never set it off. Numbers
and dates need more than text does, since a new amount is often the old one of
another row. A column whose values repeat too much is not judged, and its
entry says that it cannot be told.

### How the files are written

Two CSV files are also compared by what the values do not show
(`compareWriting`): the encoding, the BOM, the delimiter, the line endings, the
last one, quotes around a value, `""` and nothing for an empty cell, spaces
outside the quotes, rows that end early. Each is listed with what each file has,
how many cells it is about and where the first is, also when values differ. What
none of these explains is told by the first byte that differs, so two files
that are not the same bytes are never called the same.

## What was found

The panel beside the comparison (`findings-panel.ts`) has the result in a
sentence, what it rests on, and everything that differs as a list: values that
went to other rows, other values, rows, columns, writing, and what was not
compared, each by column and with its number. A press on one shows its rows
alone; a second press shows all again. A pressed entry also offers to leave its
column out. That is never suggested beside the result, and the columns left out
stay in the list with a button that compares them again.

At its end stands what the result is handed on with: a change record
([csv-change-record.md](../formats/csv-change-record.md)), the result as text for
a message, without any value of the files, and the changes as a CSV file. Where
there is no room for two columns, the panel is above the comparison with its
list folded.

## Ways to show it

| Way             | What it is                                                           |
| --------------- | -------------------------------------------------------------------- |
| Side by side    | One scroller moves both, so a row always stands beside its other one |
| One table       | Before and after in the same cell                                    |
| List of changes | A line for each changed value                                        |
| Flip            | One file at a time in the same place                                 |

A stretch of unchanged rows is folded, with three left around a change. Alt+↓
and Alt+↑ go to the next and the previous change; rows added or removed
together are one. The line under the table says the change in words, which a
screen reader reads. A long value is shown from where it differs. A heading
stands at the right when most of its column's values are amounts, as they do.
Rows and cards lie on the sheet's paper, which the hybrid theme keeps light, so
what is in them takes the light look's colours (`src/styles/compare.css`).

At a phone's width there is no room for two tables: it starts with a card for
each changed row, before above after, with only the columns that changed. One
table and flip are in the settings, and the buttons for the next change stand at
the bottom.

## Limits

- Up to 5,000,000 cells of each file are read (`MAX_COMPARED_CELLS`); a longer
  table is compared up to there and the result says so.
- The work is cut into slices (`sliceTimer`), and a newer comparison stops the
  one before it. Only the rows and columns in view are drawn.
- Values are compared, not formulas or formats. Editing in the comparison and
  taking over a change are not there.
