---
type: ui-concept
title: Links in cells and on objects
description: What a link of a cell, a shape or a picture can lead to, which links the app opens and which it only shows, how a person follows, sets and removes one, and what editing, copying, moving and files do with it.
sources:
  - resource: ../../src/core/workbook/sheet/links.ts
  - resource: ../../src/core/link-target.ts
  - resource: ../../src/core/workbook/formula-links.ts
  - resource: ../../src/app/state/links.ts
  - resource: ../../src/app/commands/links.ts
  - resource: ../../src/ui/grid/link-bar.ts
  - resource: ../../src/ui/link-tools.ts
  - resource: ../../src/ui/link-popover.ts
  - resource: ../../src/core/interchange/xlsx/read/links.ts
  - resource: ../../src/core/interchange/xlsx/write/links.ts
status: stable
---

# Links in cells and on objects

A cell of a grid worksheet can lead somewhere (**Insert > Cell or Object
Link**, or the same submenu of a cell's right-click menu): to an address on the web or for
mail, or to cells of the file. An `.xlsx` file brings its own. The link belongs
to the cell and not to its text, so the text can say anything. A CSV table has
none: Set Link… explains the conversion first, as Cell Comment… does.

## What is opened

A file can carry any target, so **only what is known to be harmless is opened,
and only when a person asks for it** (`link-target.ts`):

- `http:`, `https:` and `mailto:` addresses. The scheme is read as a browser
  reads it, so tabs, line breaks and control characters in front of it do not
  disguise another one. They open in a tab of their own, without a reference to
  the app (`noopener noreferrer`). Nothing is fetched before the press.
- Places in the file, which are targets that start with `#`: `#Sheet1!B5`,
  `#'My Sheet'!A1:C3`, or whole columns or rows. Following one shows the
  worksheet, even a hidden one, and selects the cells. When the sheet or the
  cells are not there, the app says so.
- Anything else (a program's own scheme, a file on a disk or a server, a name)
  is kept and shown, and following it says why nothing opens. The popover does
  not take a new one.

The text of a cell and the note of its link can claim another address than the
real one. So the bar and the tooltip always show the target itself, and a press
on the cell only selects it.

## The bar beside the cell

When one cell with a link is selected, a small bar shows where it leads, with
buttons to edit the link and to take it off (`link-bar.ts`, `link-tools.ts`). On a protected file
it only shows the target.

It is placed at a corner of the cell and not under it: a person going down a
column of links presses the next cell, and that press must not follow a link.
Where no corner has room, as on a phone, the next row stays free. It is hidden
while a cell is typed into and while the pointer is selecting. A press on it
leaves the keyboard on the grid; the menus have the same commands for the
keyboard and the action search.

## What it looks like

A cell that gets a link in the app gets blue, underlined text as ordinary
formatting (`LINK_LOOK`), unless its text has a color, an underline or parts of
its own, and loses exactly that look with the link. So a person can change it,
and other applications show the same. Links of a file look as the file says.

## What other changes do

- Typing over a cell keeps its link. Emptying it takes the link off, since
  nothing is left to press.
- Links are copied and moved with their cells, and a paste of cells without
  links takes the ones they are put on off. Paste Values, Paste Formatting and
  text from elsewhere leave them alone. The rows a filter hides are left out, as
  in all of these.
- Inserting, deleting and moving rows and columns moves the links with their
  cells. The places they lead to follow as the reference of a formula does, also
  when a sheet is renamed. A place that is deleted keeps its last name, so a
  person can still read where the link led.
- Merged cells have one link, that of the whole block.

They are kept as blocks of cells with the same target, so a filled column is one
entry. Only grid worksheets draw them; print and Copy as Image show the text
with its look.

## Links on objects

A shape, a picture or a chart can lead somewhere too (`SheetObject.link`), as the
buttons of a sheet that works as a menu do. The rules are the same, and so are the
commands: while one object is picked, they are for it and not for the cell
(`LinkCommands`); of several, Remove Link takes all the links off.

- A press only picks the object, since it may be there to be moved. The bar under
  it (`src/ui/grid/objects/bar.ts`) then shows where it leads, also for a picture
  and on a protected file, where the bar has nothing else. An object whose editing
  is locked has no buttons to change its link.
- Following a link lets go of the object, so the cells it leads to are what is
  selected.
- The place follows rows, columns and sheet names as that of a cell does
  (`objectPlaceRewrites`), on every worksheet.

## Links of formulas

A formula with `HYPERLINK` gives its cell a link too, and one that fills several
cells gives each its own (`src/core/workbook/formula-links.ts`). It is read from
the result when it is asked for and kept nowhere, so it always leads where the
formula says now. A link of the cell itself goes before it, and a cell that only
refers to such a cell has none.

- What is opened is the same. Besides `#Sheet1!B5`, a place in a file of this
  file's name (`[Book.xlsx]Sheet1!B5`) is one in this file.
- **An address can be made of the values of other cells**, which whoever gets
  the press then learns. So here too the bar and the tooltip show the address
  itself, as it is now, and nothing is opened without a press.
- The bar has no buttons to edit or remove it: that is done in the formula.
- A cell gets the look of a link when a formula that starts with `HYPERLINK` is
  put into it, under the rules above, and loses it with the formula.

## In files

`.rsf` keeps them in the worksheet's optional key `links`, and those of objects
with the object; see [json-document.md](../formats/rsf/json-document.md#links). Reading, exporting
and saving `.xlsx` files is in
[import-export-and-conversion.md](../domains/import-export-and-conversion.md).
CSV, JSON and the other exports hold the text only.
