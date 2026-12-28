---
type: ui-concept
title: Comparing two files
description: How two files are compared and shown — two files dropped together, the comparison's own tab, how rows and columns are matched, what counts as a change, the ways to show it on a computer and on a phone, and its limits.
sources:
  - resource: ../../src/core/compare/tables.ts
  - resource: ../../src/core/compare/row-keys.ts
  - resource: ../../src/core/compare/columns.ts
  - resource: ../../src/core/compare/lines.ts
  - resource: ../../src/core/compare/loose.ts
  - resource: ../../src/core/compare/file-order.ts
  - resource: ../../src/app/state/comparisons.ts
  - resource: ../../src/app/commands/compare/index.ts
  - resource: ../../src/ui/compare/session.ts
  - resource: ../../src/ui/compare/index.ts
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
  can be opened or compared with it; three or more are opened. A browser that
  does not tell the number of files before the drop gets both places, and a
  single file dropped to be compared is opened with a note that two are needed.
- **Data > Compare Two Files…**, also on the home screen: a file for each side,
  open ones or files from the device. Two picked at once fill both sides. A
  phone has no dragging of files, so this is the way there.

The earlier file goes on the left, as **Before**. What tells them apart, in
this order: the number of a copy (`report (2)`), a date or number in the name,
a word such as `old` or 新, and the time of the last change. A notice says what
decided it, and a button swaps the sides.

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
above the headings are left out and counted apart.

## What counts as a change

| Sign | Kind         | Meaning                                                              |
| ---- | ------------ | -------------------------------------------------------------------- |
| ≠    | Changed      | A value differs. Missing zeros in front (`007`, `7`) always count.   |
| ＋   | Added        | The row is only in the later file.                                   |
| −    | Removed      | The row is only in the earlier file.                                 |
| ⇅    | Moved        | The same row in another place.                                       |
| ≈    | Writing only | Spaces, width, case, separators, date style: the same value for most |

Every kind has a sign beside its colour, and a second pair of colours, blue and
orange, is in the settings. Pressing a kind hides it. Two kinds start hidden
when they would bury the rest: moves in a table that was sorted again, and rows
that differ only in writing when more than half do. A line above the result
says so and shows them again.

The result never says more than is known. "Identical" is said only when every
byte is; the same values in another encoding are told as that, and columns or
rows that were not compared are named.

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
screen reader reads. A long value is shown from where it differs.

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
