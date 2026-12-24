---
type: ui-concept
title: Hidden rows, columns and sheets
description: What hiding a row, a column or a sheet does and does not do, how the app shows that something is hidden, what is never hidden, and how print, sorting, filters and files treat it.
sources:
  - resource: ../../src/core/workbook/hidden-lines.ts
  - resource: ../../src/app/state/hidden-lines.ts
  - resource: ../../src/app/commands/hidden.ts
  - resource: ../../src/ui/grid/hidden-marks.ts
  - resource: ../../src/ui/dialogs/hidden-sheets.ts
  - resource: ../../src/core/interchange/xlsx/hidden-change.ts
status: stable
---

# Hidden rows, columns and sheets

A person can hide rows and columns of a grid worksheet (**View > Hidden Rows &
Columns**, or the menu of a row number or column letter) and whole worksheets
(**Sheet > Hide Sheet**, **Sheet > Show Hidden Sheets…**). An `.xlsx` file
brings its own. Each is one undo step and is saved with the file. A CSV table
and a grid-paper sheet have none.

## The rule behind the others

Hiding only takes something out of sight. So **the app always says that
something is hidden, and what is hidden is still part of the file**:

- Row numbers and column letters keep counting, and a double line with a small
  button marks where some are missing (`hidden-marks.ts`). The button names
  them and shows them again. It is on the header after them, or on the last one
  when they end the sheet.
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
`hiddenColumns` and `hidden`; see
[json-document.md](../formats/rsf/json-document.md#hidden-rows-columns-and-worksheets).
Reading, exporting and saving `.xlsx` files is in
[import-export-and-conversion.md](../domains/import-export-and-conversion.md).
They are kept as spans, so hiding a million rows is one entry and not a million.
