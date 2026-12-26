---
type: ui-concept
title: Print and PDF
description: File > Print… lays the chosen sheets out for the browser's own print, whose Save as PDF makes the PDF; what prints, the page settings, and the limits.
sources:
  - resource: ../../src/core/print-layout.ts
  - resource: ../../src/ui/print/view.ts
  - resource: ../../src/ui/dialogs/print.ts
  - resource: ../../src/ui/print/pages.ts
  - resource: ../../src/ui/print/fields.ts
  - resource: ../../src/core/workbook/page-setup.ts
  - resource: ../../src/core/workbook/page-text.ts
  - resource: ../../src/core/workbook/print-extent.ts
  - resource: ../../src/core/workbook/print-area.ts
  - resource: ../../src/app/state/print-area.ts
  - resource: ../../src/styles/print.css
status: stable
---

# Print and PDF

**File > Print…** opens a dockable panel (the same chrome as the other
side panels, see [view-formatting-and-panels.md](view-formatting-and-panels.md))
with a preview of the pages and the page settings. **Print** hands the page to the browser's own print
dialog; a PDF comes from choosing "Save as PDF" as the printer there. No
print or PDF library is bundled, and nothing leaves the device. The panel
stays open after printing, so another range or paper needs no reopening.
There is no keyboard shortcut: Ctrl+P stays the browser's (see
`src/ui/CLAUDE.md`).

## What prints

- **Current sheet**, **Selected cells**, **Print area**, or **Entire
  file** (every sheet, each starting on a new page under its name; offered
  when the file has more than one sheet). Within Entire file, a sheet with
  a print area prints only its print area.
- A grid prints down to its last row and across to its last column that
  show anything (`src/core/workbook/print-extent.ts`): a value, a fill or a
  line, but not a look given to whole rows or columns. A long text in the last
  cells goes on over as many columns as it needs. A selection prints exactly.
  What prints are the displayed values —
  formula results and number formats — cell formatting, rich text,
  conditional formatting, and column widths. The active sheet prints as
  shown: in its sort order and without the rows its filter hides. Other
  sheets print in document order. [Merged cells](merged-cells.md) print as
  one cell, and reach to their end even past the last cell with a value.
  [Hidden rows, columns and sheets](hidden-rows-columns-and-sheets.md) do not
  print; a sheet that is open does, even when it is hidden.
- Shapes, pictures and charts print over the cells, each drawn from the
  corner of the cell it is anchored to at its offset and size, in the
  sheet's stacking order; the grid reaches every shown object's anchor cell,
  so a sheet of only objects prints too. Hidden objects never print, and an
  object whose anchor cell does not print (outside the selection, on a row
  the filter hides) is left out. One anchored in a row or column a person hid
  prints from the next one that is shown, as on screen.
- When the sheet does not wrap text (View > Wrap Long Cell Text), each row
  prints one line tall, and long text goes on over the blank cells beside it or
  is cut, as on screen. A cell that wraps, turns or enlarges its text makes its
  row taller. Each sheet uses its own wrap setting (sheet > file > browser). A
  row whose height was set (Format > Row Height…) prints at that height, and
  merged cells are cut to the rows they have. Where pages part merged cells,
  their text is on the first piece and their fill and lines on every one.
- The cells of a sheet from an `.xlsx` file print as tight as they are there,
  so that as many go on a page: the app's cells have more room beside their text
  and taller rows on screen. `rowHeight` of the page settings holds the height of
  that file's rows, and its presence is what makes the cells tight.
- Banded rows print when the sheet shows them (View > Grid Look), in the
  sheet's band strength, counted over the shown rows so the pattern carries
  on across pages; a cell's own fill wins. Paper is always light, so the
  light theme's band colors print. The selected row and column highlights
  follow the cursor, so they never print. Gridlines follow the print
  panel's own Gridlines option.
- A Markdown sheet prints rendered; a JSON, YAML or text sheet prints its
  text. A CSV document prints as one grid.
- Everything is rendered as text into a print-only layer
  (`.print-root`), never as HTML from the file.

## Print area

Each grid sheet can have one print area, a block of cells. **File > Print
Area > Set Print Area to Selection** sets it and **Clear Print Area**
removes it; choosing **Print area** in the print panel shows the range as
text (`A1:F40`, any corner order, `$` allowed), and printing a typed range
also sets it. On a protected file or a locked sheet that print uses the
typed range without setting it, and the hint under the field says so.

An `.rsf` sheet keeps its area in the file (the `printArea` key, see
[json-document.md](../formats/rsf/json-document.md)), changed through
undoable history entries; inserted, deleted and moved rows and columns
move it, and undoing a delete gives back an area it shrank. A CSV file has
nowhere to keep one, so its tab remembers the area until it is closed.
When the sheet has a print area, the panel opens on **Print area**. The
grid shows the area with a thin dashed outline (none while the sheet is
sorted, because its rows are then out of document order). The active
sheet's print area prints in its shown order, without filtered-out rows.

## Page settings

The settings (`src/core/workbook/page-setup.ts`) are those that `.xlsx` files
have: paper, orientation, a scale (10–400%) or a number of pages across and down
to shrink to, margins, centering, gridlines, row numbers and column letters, rows
and columns repeated on every page, rows and columns that start a page, the order
of the pages, and a header and footer with a left, center and right part, which
can be others on the first page and on even ones. The app adds a number of rows
for each page. Places where a page starts do not count when the cells shrink to a
number of pages.

The texts above and below the cells keep the codes of the format (`&P` the page
number, `&N` the number of pages, `&D`, `&T`, `&F`, `&A`, and those for a font, a
size, a color, bold and so on), which `src/core/workbook/page-text.ts` reads. `&G` is
a picture an `.xlsx` file came with (`src/core/workbook/page-pictures.ts`), drawn
behind the cells, as a watermark is; the app does not add one. The
app draws them itself, so the browser's own header and footer can be turned off
in its dialog.

A grid sheet of an `.rsf` file can have settings of its own (the `pageSetup` key,
see [json-document.md](../formats/rsf/json-document.md#page-setup)). **Save to
Sheet** gives it the ones in the panel, and printing a sheet that has its own
changes them, each through an undoable history entry; inserted, deleted and moved
rows and columns move the places in them. A sheet read from an `.xlsx` file has
that file's settings, and saving into the file changes only what is another now
(`src/core/interchange/xlsx/sheet/page-setup.ts`). A sheet without any, and a CSV
file, print with the settings last used in this browser (`localStorage`), which
leave out what is about the rows, columns and page numbers of one sheet. On a
protected file or a locked sheet the settings are used once and kept nowhere.

## How pages are made

The app lays out every page of a grid itself (`src/ui/print/pages.ts`), because a
browser can neither repeat columns nor go on to the right. The whole grid is laid
out once off screen to measure its rows; `sheetPages` (`src/core/print-layout.ts`)
splits rows and columns into pages; and each page is a box of the size of the paper
with a table of its cells in it, scaled by a transform. Pages with nothing on them
are left out, unless gridlines or headings print. A text that goes on over the
cells of the next page, and an object across two, are drawn on both.

Each page names its paper through an `@page` rule in a constructed stylesheet,
because the offline build's CSP refuses `<style>` elements; where a browser cannot
adopt one, its print dialog still offers paper and orientation. A Markdown, JSON,
YAML or text sheet flows through pages the browser makes, without a header or
footer.

## Preview

The top of the panel shows how many pages the print takes and a small
picture of each of the first six (`src/ui/print/preview.ts`), redrawn
200 ms after any setting changes. They are the pages that print
(`buildPrintLayer`), drawn smaller. The print layer's look
(`src/styles/print.css`) applies to them outside `@media print` too; the layer
itself shows only while printing. For a text sheet the number of pages is an
estimate from its height. Above 20,000 cells the preview is not drawn and a note
points to the browser's print dialog.

## Limits

One print lays out at most 200,000 cells, those of repeated rows and columns
included, and 20,000 pages; a larger one is refused with a message suggesting a
selection. The settings of `.xlsx` files for black and white, drafts, comments and
errors stay in the file and do nothing here. Locked (unreadable) sheets, once they
exist, are left out.
