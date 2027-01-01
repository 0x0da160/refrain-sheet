---
type: ui-concept
title: Checking a file before it is sent, and the column list
description: The two panels that look through a whole file and only read it — File > Check Before Sending…, which lists what is worth a look and leads to the places and the tools, and Data > Column List…, which says what each column holds — with where each is opened, what it finds, how it says so, and how it keeps up with changes.
sources:
  - resource: ../../src/ui/check-panel.ts
  - resource: ../../src/ui/check-findings.ts
  - resource: ../../src/ui/shell/check-links.ts
  - resource: ../../src/core/csv/overview.ts
  - resource: ../../src/core/workbook/overview.ts
  - resource: ../../src/core/workbook/validation/scan.ts
  - resource: ../../src/ui/columns-panel.ts
  - resource: ../../src/core/column-profile.ts
  - resource: ../../src/ui/file-look.ts
  - resource: ../../src/ui/components/finding-row.ts
status: stable
---

# Checking a file before it is sent, and the column list

Two side panels look through a whole file and never change it, so both work on
a protected file. They share how a row looks (`findingRow`) and how the look is
done (`FileLook`).

## Check Before Sending

**File > Check Before Sending…** (`file.check`, design system D-111) gathers
everything that is worth a look before a CSV, XLSX or RSF file goes to somebody
else. It replaces no tool: each row says how things stand and leads to the
place, or to the tool that lists the places.

Ways in, so that nobody has to look for it:

- **Check** in the status bar, and the first button of a phone's action bar.
- The second card of the home screen, which opens a file with its check
  (`file.openAndCheck`), and the second place of the window while one file is
  dragged over it with nothing open.
- The File menu, under Save, and the search of actions.

| Row                                     | For       | Leads to                                                  |
| --------------------------------------- | --------- | --------------------------------------------------------- |
| What a save changes                     | all       | the list of edited cells                                  |
| Table structure                         | CSV       | the list of uneven rows and broken quotation marks        |
| Unreadable characters                   | CSV       | the next of them, each press                              |
| Characters to watch                     | CSV       | Check Characters                                          |
| Values other software changes           | CSV       | the check of that name, with the number of each kind      |
| Duplicate rows                          | CSV       | Remove Duplicate Rows                                     |
| Check Import                            | CSV       | Check Import; its result once a check sheet is chosen     |
| Differences from another version        | all       | Compare Two Files                                         |
| Formula errors, values that break rules | workbooks | Check Cells                                               |
| Hidden sheets, rows and columns         | workbooks | the first hidden place of a shown sheet                   |
| Comments                                | workbooks | the comments panel                                        |
| In the file but not shown here          | XLSX      | the list of what the app cannot show (`importLossReport`) |

- **What is in order is said too**, so that a part with nothing in it is not
  mistaken for one that was not looked at. The rows keep their order whatever is
  found, and the sentence on top counts those that are worth a look.
- A JSONL file is checked for characters and duplicate rows only. It has no
  quotation marks or uneven rows, and no values that other software reads anew.
- **The numbers are those of the tools.** The look uses the same scans
  (`CharCheckScan`, `findValueChanges`, `DuplicateRowFinder`,
  `findCellProblems`), so what the panel counts is what the tool then lists.
- **Dates with their full year are good to know, and no more.** `2026-11-01` is
  the same day everywhere, and only how it is written may change. Nearly every
  table has such a column, so a warning for it would be on nearly every file and
  soon be read past. They are counted as the tool lists them (`fullDate`); when
  nothing else is found the row is a note, and the sentence on top leaves it out.
- **Duplicate rows** count only below the heading and the notes above it, and
  only when every value is the same.
- State is a sign with a word beside it, never a colour alone.

## Column List

**Data > Column List…** (`data.columns`, D-114) has a row for every column of
the table in front: its letter and name, the type most of its values have, the
smallest and the largest value when they are numbers, dates or times, how many
differ, how many are blank, and the values that come up most when there are
few. A press goes to the column. Typing part of a name, or a column's letter,
shows the columns that fit, without regard to case, to full or half width, or to
hiragana or katakana.

- Every row under the heading counts, also one that a filter hides.
- Digits that a number would not keep (`0123`, 16 digits or more) are text, so
  the list shows a code as a code.
- Up to 500,000 different values are kept at once, shared by the columns. A
  column with more says "more than".
- 300 columns are drawn at once. The search looks through all of them.
- On a touch screen the search field does not take the focus by itself, since
  the keyboard would cover the list.

## Keeping up with changes

The look is done in slices, so the app stays usable, and it is dropped when the
file changes meanwhile. A table of up to `LARGE_OP_CELLS` cells is looked
through again at every change. A larger one keeps its last list, says that the
file has changed since, and has a button to read it again.
