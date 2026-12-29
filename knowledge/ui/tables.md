---
type: ui-concept
title: Tables
description: What a table of a worksheet is, how its look is put together from parts and drawn under the cells' own formatting, how a person makes, changes and removes one, what inserting, deleting, moving, sorting and hiding do with it, and how files keep it.
sources:
  - resource: ../../src/core/workbook/sheet/tables.ts
  - resource: ../../src/core/workbook/table/look.ts
  - resource: ../../src/core/workbook/table/patterns.ts
  - resource: ../../src/core/workbook/table/edit.ts
  - resource: ../../src/core/workbook/table/growth.ts
  - resource: ../../src/app/state/table-growth.ts
  - resource: ../../src/app/commands/tables.ts
  - resource: ../../src/ui/table-popover.ts
  - resource: ../../src/app/state/shown-look.ts
  - resource: ../../src/core/interchange/xlsx/table-styles.ts
  - resource: ../../src/core/interchange/xlsx/read/sheet-tables.ts
  - resource: ../../src/core/interchange/xlsx/write/sheet-tables.ts
  - resource: ../../src/core/interchange/xlsx/patch/tables.ts
  - resource: ../../src/core/interchange/xlsx/table-moves.ts
  - resource: ../../src/core/interchange/xlsx/move/table.ts
status: stable
---

# Tables

A grid worksheet can have tables: blocks of cells drawn as one, with a header,
rows in turns of two fills, a first column that stands out, and so on. A person
makes one with **Insert > Table…**, and an `.xlsx` file brings its own. A CSV
table has none: the command explains the conversion first. A grid-paper sheet
has none either.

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

## Making, changing and removing one

One command does all three, since the table is the thing under the active cell:
**Insert > Table…** opens the settings of the table the cell is in, with
**Remove Table**, or the ones of a new table. Removing it leaves the cells as
they are, and each of the three is one undo step.

- **What a new one is over.** One selected cell stands for the filled cells
  around it, up to the first empty row and column and never into another table;
  whole rows or columns stand for their filled part; anything else is taken as it
  is selected. The first row counts as a header when it holds only texts. Both are
  only a first guess, which the popover shows and lets a person change.
- **What it looks like.** The app offers four patterns
  (`src/core/workbook/table/patterns.ts`), told apart by where fills and lines
  are, in the nine hues of the color picker. They are its own, not the names an
  `.xlsx` file knows. A sample in the popover shows the pattern, the hue and the
  parts that are on, in the colors the document will have. White is only put on
  tones it can be read on, and a pattern without a fill sets no text color,
  because the sheet under it can be dark.
- **A look that came with a file** stays until another one is chosen; the list
  then starts with "Keep the current look".
- **The filter over a table goes along with it.** When its cells or its totals
  change the filter is over what is there now, without the choices for columns
  that are no longer in it, and it ends when the header does.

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

### Typing below a table

What is typed, pasted or filled into the row below a table's last one makes the
table that much longer (`src/app/state/table-growth.ts`):

- The new rows take the look of the last one, and the formula of each column
  that is the same formula all the way down.
- Ranges that end with the table's last row reach over the new ones: in
  formulas of every worksheet, names, rules, links, charts, sparklines and the
  filter over the table. A range with a fixed start and an end of its own row
  (`=SUM(B$2:B5)`) is a running total and stays.
- It is an undo step of its own, after the one of the typing. Undoing once
  keeps the text and takes the row out of the table again.
- A table does not grow when it has a totals row, when the sheet is locked or
  sorted, when only a formula is typed, when the row holds something else
  already, or when what is pasted is wider than the table. Neither does it when
  more than 20,000 formulas would have to follow.
- A header typed to the right of a table does not make it wider.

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
  A new table is added to it, named by a style the file already has when one
  looks the same (`src/core/interchange/xlsx/patch/tables.ts`). A changed one
  keeps its part, with only what changed written into it. One that was removed
  is taken out of the file.

### A table of the file that changed

In the format a table is more than a look: formulas name it and its columns, and
a file in which such a name leads nowhere is reported as damaged. So a change to
a table goes on to every formula of the file, also to those the app cannot
read (`file-refs.ts`):

- A column is called what its header cell says. Typing another header renames
  the column in every formula. The format wants a text in it that no other column
  has, so a header that is blank, a formula or like another one gets a name, and
  the dialog before saving says so.
- A formula of a table that is no table any more, or of a column that is no
  longer in it, names the cells instead.
- In the app a formula stands for the cells it was read with, not for the table.
  When a table is made larger, the formulas that add it up go on adding up the
  same cells, here and in the file.
- Inside its table, a formula can leave the name out (`[Price]`). It gets the
  name when the column has another one now or its cell is not in the table any
  more.
- A table that something else in the file goes by (a slicer, or a query its
  columns come from) stays as it is, and the dialog says so. The same goes for a
  table that would be over merged cells, a filled array or a pivot table.
