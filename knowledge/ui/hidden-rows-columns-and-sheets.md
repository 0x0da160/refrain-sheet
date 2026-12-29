---
type: ui-concept
title: Hidden rows, columns and sheets
description: What hiding a row, a column or a sheet does and does not do, how the app shows that something is hidden, what is never hidden, how groups of rows and columns fold away, and how print, sorting, filters and files treat all of it.
sources:
  - resource: ../../src/core/workbook/hidden-lines.ts
  - resource: ../../src/core/workbook/line-groups.ts
  - resource: ../../src/app/state/hidden-lines.ts
  - resource: ../../src/app/state/line-groups.ts
  - resource: ../../src/app/commands/hidden.ts
  - resource: ../../src/app/commands/groups.ts
  - resource: ../../src/ui/grid/hidden-marks.ts
  - resource: ../../src/ui/grid/group-marks.ts
  - resource: ../../src/ui/dialogs/hidden-sheets.ts
  - resource: ../../src/core/interchange/xlsx/hidden-change.ts
status: stable
---

# Hidden rows, columns and sheets

A person can hide rows and columns of a grid worksheet (**View > Hide & Group
Rows and Columns**, or the menu of a row number or column letter) and whole worksheets
(**Sheet > Hide Sheet**, **Sheet > Show Hidden Sheets…**). An `.xlsx` file
brings its own. Each is one undo step and is saved with the file. A CSV table
and a grid-paper sheet have none.

## The rule behind the others

Hiding only takes something out of sight. So **the app always says that
something is hidden, and what is hidden is still part of the file**:

- Row numbers and column letters keep counting, and a double line with a small
  button marks where some are missing (`hidden-marks.ts`). The button names
  them and shows them again. It is on the header after them, or on the last one
  when they end the sheet. The row numbers' column, otherwise as wide as the last
  row's number needs (`GridMetrics.headW`, design system D-101), has room for the
  button only while rows are hidden.
- Formulas read hidden cells, and a selection that spans them includes them:
  copying, pasting, clearing and formatting reach them. This is where they
  differ from the rows a filter hides, which are left out of all of that
  (see [view-formatting-and-panels.md](view-formatting-and-panels.md)).
- Deleting rows or columns says how many of them are hidden before it does so.
- Find and Go to Cell can select a cell that is hidden. The app then says that
  it is, and typing does not go into it.
- One row, one column and one worksheet always stay to be seen. Hiding the
  last one is refused, and the menu item says why.

## Two ways a row can be hidden

A row is not drawn when a person hid it or when the filter leaves it out.
`unseenRows` in `src/app/state/hidden-lines.ts` is both, for drawing and
moving; `AppState.hiddenRows` is only the filter's. Hide Rows over a filtered
range hides the rows that are shown there and leaves the others to the filter,
so clearing the filter brings back exactly what it hid. A filter's rows have no
mark, because the buttons of the filter already say so.

A sort draws rows in another order. Hidden rows belong to the rows and not to
the places, so a mark names the rows that would be drawn where it is, which need
not follow one another (`hiddenBeside`).

## Groups of rows and columns

Rows, or columns, that belong together can be made a group, which one press
folds away and opens again: the details above a total, or the months beside a
quarter. A group can be inside another, up to 7 deep
(`src/core/workbook/line-groups.ts`).

- **Folding is hiding.** The lines of a folded group are among the hidden ones,
  so everything on this page holds for them, and nothing else in the app needs
  to know what a group is. The other way round, a group counts as folded when
  all of its lines are hidden, whoever hid them, and as open once one is shown.
- **Beside the headers** (`group-marks.ts`) the grid keeps a lane for each level,
  to the left of the row numbers and above the column letters, with a line along
  each open group. There is no such room on a sheet without groups. The button
  is on the row or column after the group, where a total usually is, or before
  it (**Buttons Above Groups**, **Buttons Left of Groups**). At the end of the
  sheet it is on the last one that is shown. It takes the place of the button
  for hidden lines, and the double line stays.
- Which groups inside a folded one are folded is kept until it is opened.
- Rows inserted in the middle of a group belong to it. Taking lines out of a
  folded group shows them, unless they are in another folded one.
- **Fold or Open Group** goes by the selection: a folded group whose button or
  lines are in it, or else the innermost open one around the selected cell.
- A sort draws rows in another order, so while one is on there is no room for
  groups of rows. Their folded rows stay hidden, with the usual marks.

## Worksheets

The strip leaves hidden worksheets out, and so does moving from one to the next.
A formula can still lead to one: following it opens the worksheet, and the strip
shows it as long as it is open. Hide Sheet opens the next worksheet that is
shown. Show Hidden Sheets lists them with check boxes and opens the first one
that is shown again.

## In print and pictures

Print and Copy as Image leave hidden rows and columns out, and "Entire file"
leaves out hidden worksheets, except one that is open. A border on either side
of a gap is drawn at the gap. An object anchored in a hidden row or column is
drawn from the next one that is shown, on screen and on paper.

## In files

`.rsf` keeps them in the worksheet's optional keys `hiddenRows`,
`hiddenColumns` and `hidden`, and the groups in `rowGroups` and `columnGroups`; see
[json-document.md](../formats/rsf/json-document.md#hidden-rows-columns-and-worksheets).
Reading, exporting and saving `.xlsx` files is in
[import-export-and-conversion.md](../domains/import-export-and-conversion.md).
They are kept as spans, so hiding a million rows is one entry and not a million.
