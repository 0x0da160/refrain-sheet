---
type: ui-concept
title: Tables
description: What a table of a worksheet is, how its look is put together from parts and drawn under the cells' own formatting, what inserting, deleting, moving, sorting and hiding do with it, and how files keep it.
sources:
  - resource: ../../src/core/workbook/sheet-tables.ts
  - resource: ../../src/core/workbook/table-look.ts
  - resource: ../../src/app/state/shown-look.ts
  - resource: ../../src/core/interchange/xlsx/table-styles.ts
  - resource: ../../src/core/interchange/xlsx/sheet-tables-read.ts
  - resource: ../../src/core/interchange/xlsx/sheet-tables-write.ts
  - resource: ../../src/core/interchange/xlsx/tables-patch.ts
status: stable
---

# Tables

A grid worksheet can have tables: blocks of cells drawn as one, with a header,
rows in turns of two fills, a first column that stands out, and so on. An
`.xlsx` file brings them. The app does not make new ones yet. A CSV table and a
grid-paper sheet have none.

## A look over the cells

**A table never writes to its cells.** What they hold and their own formatting
stay theirs, and the table only says how they look where they say nothing. So
taking the table away changes no cell, and new rows look right without copying
a format.

A look (`TableLook`) has a style for each of its parts. Where parts meet, the
later one wins: the whole table, the bands of columns, the bands of rows, the
last column, the first column, the header, the totals, and the corners of the
last two. A part has borders around it and, as `inside`, the lines between its
rows and columns. The table says which of the parts are on.

`app/state/shown-look.ts` puts the cell's own style over that. Whatever _shows_
cells asks there: the grid, the cell editor, print, and Copy as Image. Whatever
_changes_ or copies formatting goes on asking the cell (`getStyle`), so copying
the format of a cell in a table copies only its own.

Bands go by the rows and columns that are shown, in the order they are shown:
two rows of the same fill never meet because a filter hid the one between them
or a sort moved it. The colors are kept as they are in the dark look, as those of
cells are, and text without a color of its own is dark on a light fill.

## What changes the sheet

- Rows and columns inserted, deleted or moved inside a table change its size;
  others move it. A header row that is deleted or moved away leaves a table
  without a header, and the same goes for the totals. A table is gone with its
  last cell.
- Moving cells takes along the tables that are moved whole, in the same undo
  step. A table whose cells are moved only in part stays where it is.
- A copied worksheet has the tables of the one it was copied from. Copying cells
  does not copy a table.
- Two tables never overlap. A worksheet has at most 1,000.

## In files

`.rsf` keeps them in the worksheet's optional `tables` key, with the look
written out part by part and no name for it; see
[json-document.md](../formats/rsf/json-document.md#tables).

An `.xlsx` file names a style for each table. The names the format has of its
own are looked up in `table-styles.ts`, a short description of each of the 60
looks written from the definitions in the public ECMA-376 standard, with the
colors of the file's own theme. Styles the file defines itself are read from it.
Of a table whose style the app cannot show as it is, the rest is shown and
reported.

- **A new file** gets real tables, with their looks as styles of the file. The
  format wants a header cell to be a text and each one another; where a table
  has no such header, or merged cells or a filled array are in it, its cells get
  the look as their own formatting (`flat-tables.ts`) and the dialog says so.
- **An opened file** keeps the tables it has as they are, moved with their rows
  and columns ([import-export-and-conversion.md](../domains/import-export-and-conversion.md)).
  A worksheet that is new in the file gets its tables, named by a style the file
  already has when one looks the same (`tables-patch.ts`). A table moved with
  its cells to another place is not written yet and is listed before saving.
