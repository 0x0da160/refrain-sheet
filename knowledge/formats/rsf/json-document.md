---
type: format-concept
title: RSF JSON document
description: The JSON inside a .rsf file — every key of the workbook, worksheet, view, style, filter, comment, and history objects, how they are laid out for a text editor, and what the reader validates.
sources:
  - resource: ../../../src/core/rsf/codec.ts
  - resource: ../../../src/core/workbook/history-delta.ts
  - resource: ../../../src/core/rsf/folders.ts
  - resource: ../../../src/core/rsf/sheet-extras.ts
  - resource: ../../../src/core/rsf/conditional-formats.ts
  - resource: ../../../src/core/rsf/cell-style.ts
  - resource: ../../../src/core/rsf/sheet-charts.ts
  - resource: ../../../src/core/rsf/filter.ts
  - resource: ../../../tests/core/rsf/codec.test.ts
  - resource: ../../../tests/fixtures/rsf/v1/features.rsf
status: stable
generated:
  by: claude-code
  at: 2026-09-23T16:00:00Z
---

# The RSF JSON document

After the container is unwrapped (see [overview.md](overview.md)), a `.rsf`
file is one UTF-8 JSON document (no BOM). This page is its full
specification for document **version 2**, and says where version 1, which readers
still read, differs: only in how the cells look ([Looks](#looks)) are kept. The
reference implementation is `src/core/rsf/codec.ts`. Files with something that
came later have version 3 or 4 ([compatibility.md](compatibility.md)).

## Layout

The writer emits **compact** JSON, with no whitespace between tokens, to
keep files small; `jq .` (or any JSON formatter) makes it readable. A
source worksheet's text is stored as `lines`, one element per line.
Releases up to 0.9.14 pretty-printed (2-space indentation, one grid row
per line). Readers must not depend on either layout; any valid JSON with
the same content is the same document.

## Workbook (top level)

| Key                | Type             | Required | Meaning                                                                                                                  |
| ------------------ | ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `format`           | string           | yes      | Always `"refrain-sheet"`. Anything else is `bad-shape`.                                                                  |
| `version`          | integer          | yes      | The document version: `2`; `3` with GIF or BMP pictures; `4` with defined names; `1` in older files; else `bad-version`. |
| `app`              | object           | no       | `{ "name", "version" }` of the application that last saved the file.                                                     |
| `id`               | string           | no       | Stable workbook identifier, kept across saves.                                                                           |
| `created`          | ISO 8601 string  | no       | When the workbook was created. Unparseable values are ignored.                                                           |
| `updated`          | ISO 8601 string  | no       | When it was last saved. Unparseable values are ignored.                                                                  |
| `delimiter`        | string           | no       | `","` (default), `";"`, or `"\t"`: the default for CSV export.                                                           |
| `timezone`         | string           | no       | IANA zone for `TODAY()`/`NOW()`. Left out for UTC; an unknown zone falls back to UTC.                                    |
| `language`         | string           | no       | `"ja"` for `TEXT()` weekday names. Left out for English; an unknown value falls back.                                    |
| `activeSheet`      | string           | no       | The id of the worksheet to show on open; the first one when missing or unknown.                                          |
| `autoFormatSource` | boolean          | no       | Whether the JSON/YAML editors reformat their source on commit. Left out when `false`.                                    |
| `view`             | object           | no       | File-level display settings (below). Left out when the file specifies none.                                              |
| `folders`          | array of objects | no       | Sheet folders (below), at most 256. Left out when the file has none.                                                     |
| `names`            | array of objects | no       | Defined names (below), at most 20,000. Left out when the file has none.                                                  |
| `sheets`           | array of objects | yes      | 1–256 worksheets, in tab order (see below).                                                                              |
| `images`           | object           | no       | The pictures the file shows (below), keyed by id. Left out when it has none.                                             |
| `history`          | object           | no       | Version history (see below). Left out when history is on with no snapshots and no limit.                                 |

## Defined names

`names` lists the names formulas use for cells, values and calculations
(`src/core/rsf/names.ts`). A file that has any is version 4.

```json
"names": [
  { "name": "Sales", "formula": "=Data!$B$2:$B$90", "comment": "Yen, before tax" },
  { "name": "Rate", "formula": "=0.1", "sheet": "s2" }
]
```

| Key       | Type    | Meaning                                                                                                                                    |
| --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`    | string  | At most 255 characters: letters, digits, `_`, `.`, `?` and `\`, starting with a letter, `_` or `\`, and nothing that reads as a cell.      |
| `formula` | string  | What it stands for, with its `=`. What is not fixed with `$` counts from the cell the name is used in, and is written as it reads in `A1`. |
| `sheet`   | string  | The `id` of the worksheet whose own name it is. Left out for a name of the whole file.                                                     |
| `comment` | string  | A note, at most 255 characters. Left out when none.                                                                                        |
| `hidden`  | boolean | `true` for a name that is not listed, as other applications keep some for themselves. Left out otherwise.                                  |

Upper and lower case are the same in a name, and no two of the file, or of one
worksheet, are the same. Anything else is `bad-shape`.

## Worksheet

| Key                  | Type             | Meaning                                                                                  |
| -------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `id`                 | string (1–255)   | Stable internal identifier, unique in the workbook; a duplicate is `bad-shape`.          |
| `name`               | string           | Display name used by cross-sheet formulas (at most 400 UTF-8 bytes).                     |
| `kind`               | string           | `grid` (default), `markdown`, `json`, `yaml`, or `text`.                                 |
| `locked`             | boolean          | Protected against editing. Left out when `false`.                                        |
| `tabColor`           | string           | The tab's color, `#rrggbb` (written lowercase). Left out when none; else `bad-shape`.    |
| `file`               | object           | How the sheet is saved as a file of its own (below). Left out when it came from no file. |
| `background`         | string           | Grid only: the picture behind the cells, an id in `images`. Left out when none.          |
| `folder`             | string           | The id of the folder (in `folders`) the worksheet is in. Left out at the top level.      |
| `rows`               | integer          | Grid only: row count, 1–2,000,000.                                                       |
| `cols`               | integer          | Grid only: column count, 1–16,384 (and `rows × cols` at most 20,000,000).                |
| `cells`              | array of arrays  | Grid only: rows of cell inputs (below).                                                  |
| `lines`              | array of strings | Source kinds only: the document text, split on `\n`.                                     |
| `view`               | object           | Display settings (below).                                                                |
| `filter`             | object           | The worksheet's filter (below).                                                          |
| `styles`             | object           | Cell formatting keyed by A1 reference (below).                                           |
| `comments`           | object           | Cell comments keyed by A1 reference: `{ "B2": "text" }` (at most 2,000 characters each). |
| `validations`        | array of objects | Grid only: data-validation rules (below), at most 64. Left out when none.                |
| `validationRules`    | array of objects | Grid only: the same rules when `validations` cannot say them all (below), at most 1,000. |
| `conditionalFormats` | array of objects | Grid only: conditional-formatting rules (below), at most 1,000. Left out when none.      |
| `sparklines`         | array of objects | Grid only: small charts in cells (below), at most 10,000. Left out when none.            |
| `objects`            | array of objects | Grid only: shapes over the grid (below), bottom to top, at most 1,000. Left out if none. |
| `paper`              | integer          | Grid only: makes it a grid-paper sheet (below), the side of one square in px (8–64).     |
| `rowHeights`         | object           | Grid only: row heights a person set (below), `{ "3": 40 }`. Left out when none.          |
| `printArea`          | string           | Grid only: the print area (below), `"A1:F40"`. Left out when none.                       |
| `pageSetup`          | object           | Grid only: how its pages are made in print (below). Left out when it has no settings.    |
| `mergedCells`        | array of strings | Grid only: blocks shown as one cell (below), `["A1:C1"]`. Left out when none.            |
| `links`              | array of objects | Grid only: where cells lead (below), at most 200,000. Left out when none.                |
| `tables`             | array of objects | Grid only: blocks drawn as tables (below), at most 1,000. Left out when none.            |
| `pivotBlocks`        | array of objects | Grid only: what pivot tables in its cells show (below). Left out when none.              |
| `hiddenRows`         | array of strings | Grid only: rows not shown (below), `["3:5"]`. Left out when none.                        |
| `hiddenColumns`      | array of strings | Grid only: columns not shown (below), `["C:E"]`. Left out when none.                     |
| `hidden`             | `true`           | The worksheet is left out of the sheet strip (below). Left out when it is shown.         |
| `pivotTable`         | object           | Grid only: the pivot table this sheet was made by (below). Left out when none.           |
| `pivot`              | object           | Grid only: the same, as the first release wrote it (below). Read, no longer written.     |

### File of its own

A sheet taken from a CSV, TSV, JSON Lines, JSON, YAML, Markdown or text file
keeps how that file was written, and **Save This Sheet as a File** writes such
a file again.

| Key          | Type    | Meaning                                                                    |
| ------------ | ------- | -------------------------------------------------------------------------- |
| `format`     | string  | `csv`, `tsv`, `jsonl`, `json`, `yaml`, `markdown` or `text`.               |
| `encoding`   | string  | `utf-8`, `shift_jis`, `euc-jp`, `utf-16le` or `utf-16be`.                  |
| `bom`        | boolean | Whether a UTF-8 file starts with a BOM.                                    |
| `lineEnding` | string  | `lf`, `crlf` or `cr`.                                                      |
| `delimiter`  | string  | `,`, `;` or a tab. Left out when the format says it.                       |
| `extension`  | string  | The file's extension without its dot, when the format has several (`yml`). |

Anything else is `bad-shape`. A reader that does not know `file` ignores it.

### Grid paper

A grid worksheet with `paper` is a grid-paper sheet, for forms, screen
mock-ups and wireframes (`src/core/workbook/grid-paper.ts`). The app draws
every row and column `paper` pixels wide (at 100% zoom), keeps its cells
empty (text goes in text boxes, which are `objects`), and snaps objects to
the squares. Its `cells`, `styles` and other grid keys keep their usual
meaning. A reader that does not know `paper` ignores it and shows an
ordinary grid with the same objects, so the key does not raise `version`.

### Row heights

`rowHeights` maps a 1-based row number (`"3"`) to that row's height in px
at 100% zoom, set with Format > Row Height… or by dragging the row
header's bottom edge (`src/core/workbook/row-heights.ts`). A height is
clamped into 8–600 and rounded; a row past `rows` is dropped. A key that
is not a row number, a height that is not a number, or the key on a
non-grid worksheet is `bad-shape`. A row not listed takes the default
height, or the height its wrapped text needs. A reader that does not know
the key ignores it and shows every row at its usual height, so the key
does not raise `version`.

### Print area

`printArea` is the block File > Print… prints for "Print area" and for the
sheet within "Entire file", set with File > This File > Set Print Area to Selection or typed in the
print panel (`src/core/workbook/print-area.ts`). It is written as an A1
range in upper case without `$`, top-left corner first (a single cell is
still `"B2:B2"`); any other spelling, a value that is not a string, or the
key on a non-grid worksheet is `bad-shape`. A range reaching past `rows`
or `cols` is cut to the worksheet, and one wholly outside it is dropped.
Inserting, deleting and moving rows and columns move the area with them.
A reader that does not know the key ignores it and prints the whole sheet,
so the key does not raise `version`.

### Page setup

`pageSetup` is how the pages of a worksheet are made in print
(`src/core/rsf/page-setup.ts`, `src/core/workbook/page-setup.ts`), set with "Save
to Sheet" in the print panel or read from an `.xlsx` file. Every setting that is
the usual one is left out, so `{}` is a sheet with the usual settings, and a sheet
without the key prints with those last used in the browser.

```json
{ "paper": "A4", "landscape": true, "fit": { "across": 1 }, "titleRows": "1:2", "footer": "&P / &N" }
```

| Key                                                                                                                  | Meaning                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paper`                                                                                                              | `A3`–`A6`, `B4`–`B6` (JIS), `Postcard`, `Letter`, `Legal`, `Tabloid`, `Executive`, `Statement`.                                                                                                                                                                                                             |
| `scale`                                                                                                              | Percent, 10–400.                                                                                                                                                                                                                                                                                            |
| `fit`                                                                                                                | Shrink to this many pages, `across` and `down`; one left out is as many as needed. Then `scale` does not count.                                                                                                                                                                                             |
| `margins`                                                                                                            | Millimetres: `top`, `bottom` (19.05), `left`, `right` (17.78), `header`, `footer` (7.62).                                                                                                                                                                                                                   |
| `landscape`, `gridlines`, `headings`, `centerAcross`, `centerDown`, `acrossFirst`, `textsKeepSize`, `textsKeepPlace` | `true` or left out: lying paper; gridlines; row numbers and column letters; cells in the middle of the page; pages to the right before those below; header and footer not scaled with the cells, not aligned with the margins.                                                                              |
| `titleRows`, `titleColumns`                                                                                          | Rows and columns on every page: `"1:2"`, `"A:A"`.                                                                                                                                                                                                                                                           |
| `rowBreaks`, `columnBreaks`                                                                                          | Rows and columns a page starts with: `[41, 81]`, `["F"]`.                                                                                                                                                                                                                                                   |
| `rowsPerPage`                                                                                                        | The most rows of a page, 1–10,000.                                                                                                                                                                                                                                                                          |
| `header`, `footer`                                                                                                   | At most 255 characters, with the codes of `.xlsx` files (`&L`, `&C`, `&R`, `&P`, …).                                                                                                                                                                                                                        |
| `first`, `even`                                                                                                      | `{ "header", "footer" }`: what the first page and even ones have instead.                                                                                                                                                                                                                                   |
| `pictures`                                                                                                           | The pictures in place of `&G`, one for each text and part: `text` (`header`, `footer`, or those with `first` or `even` in front, as `firstHeader`), `part` (`left`, `center`, `right`), `image` (an id in `images`), `width` and `height` in points, `crop` as that of an image object, and `opacity`, 0–1. |
| `firstPage`                                                                                                          | The number of the first page.                                                                                                                                                                                                                                                                               |
| `rowHeight`                                                                                                          | The height in px of rows without one of their own, for cells that print as tight as in the `.xlsx` file they came from.                                                                                                                                                                                     |

A number out of range is brought into it, and rows and columns outside the
worksheet are dropped. A key of another type, an unknown paper, a flag that is not
`true`, or the key on a non-grid worksheet is `bad-shape`; a longer text is
`too-large`; an unknown key is ignored. A reader that does not know `pageSetup`
ignores it and prints with the settings of the browser, so the key does not raise
`version`.

### Merged cells

`mergedCells` lists the blocks of cells shown as one, set with Format >
Alignment & Merging > Merge Cells (`src/core/workbook/merged-cells.ts`). Each
is an A1 range spelled as `printArea` is, and the writer puts them in order of
their first row, then their first column. The top-left cell of a block holds
what it shows. A covered cell may still have an input and a style in `cells`
and `styles`; they are kept and not shown. A value that is not a list, an
entry that is not a string or is spelled any other way, or the key on a
non-grid worksheet is `bad-shape`, and more than 200,000 entries are
`too-large`. A block reaching past `rows` or `cols` is cut to the worksheet.
A single cell, and a block that overlaps one before it, is dropped. A reader
that does not know the key ignores it and shows every cell on its own, with
the covered cells' values, so the key does not raise `version`.

### Links

`links` lists the cells that lead somewhere, set with Insert > Cell or Object Link
(`src/core/workbook/sheet/links.ts`):

```json
"links": [
  { "range": "B2:B2", "target": "https://example.com/", "tip": "Opens the site" },
  { "range": "C2:C9", "target": "#'My Sheet'!B5" }
]
```

`range` is an A1 range spelled as `printArea` is; each of its cells has the
link. `target` is non-empty text of at most 8,192 characters: an address, or a
place in the file, which starts with `#` and is written as a formula refers to
it (without a sheet name, a place on the same worksheet). `tip` is an optional
note of at most 2,000 characters. The writer puts the links in order of their
first row, then their first column, and leaves an empty `tip` out. How the cells
look is in `styles`.

A value that is not a list, an entry of any other shape, a range spelled any
other way, or the key on a non-grid worksheet is `bad-shape`; a longer text or
more than 200,000 entries are `too-large`. A range reaching past `rows` or
`cols` is cut to the worksheet, and one that overlaps one before it is dropped.
**A target can be anything**, a script included. A reader opens only what it
knows to be harmless and only when a person asks for it; see
[../../ui/links-in-cells.md](../../ui/links-in-cells.md#what-is-opened). A
reader that does not know the key ignores it and shows the text of the cells, so
the key does not raise `version`.

### Tables

`tables` lists the blocks of cells that are drawn as tables
(`src/core/workbook/sheet/tables.ts`, read and written by
`src/core/rsf/tables.ts`):

```json
"tables": [
  {
    "range": "A3:D9",
    "name": "Sales",
    "totals": true,
    "rowBands": true,
    "look": {
      "whole": { "borderBottom": "#4472c4", "inside": { "borderTop": "#d9e2f3" } },
      "rowBand": { "backgroundColor": "#d9e2f3", "size": 2 },
      "header": { "bold": true, "textColor": "#ffffff", "backgroundColor": "#4472c4" }
    }
  }
]
```

`range` is an A1 range spelled as `printArea` is. `name`, at most 255
characters, is what the file it came from calls the table; nothing refers to it.
The booleans say which parts the table has: `header` (its first row, `true` when
left out), and `totals` (its last row), `rowBands`, `columnBands`, `firstColumn`
and `lastColumn` (each `false` when left out).

`look` gives parts of the table a style; without it the table is drawn like any
other cells. The parts, each drawn over the ones before it, are `whole`,
`columnBand` and `columnBandNext` (the bands of columns in turns), `rowBand` and
`rowBandNext`, `lastColumn`, `firstColumn`, `header`, `totals`, `headerFirst`,
`headerLast`, `totalsFirst` and `totalsLast` (the corners, with the first or last
column). A part is written as a style of `styles` is and may have `bold`,
`italic`, `underline`, `textColor`, `backgroundColor` and borders; those are the
borders around the part. `inside` holds the lines between its rows (as
`borderTop`) and between its columns (as `borderLeft`). `size`, for the four
kinds of bands, is how many rows or columns one has, 1 to 9 (1 when left out).
A cell's own style in `styles` is drawn over all of them.

A value that is not a list, an entry or a part of any other shape, a range
spelled any other way, or the key on a non-grid worksheet is `bad-shape`; a
longer name or more than 1,000 entries are `too-large`. A part or a key of one
that a reader does not know is ignored. A range reaching past `rows` or `cols`
is cut to the worksheet, without its totals when they are cut off, and one that
overlaps one before it is dropped. A reader that does not know the key ignores
it and shows the cells with their own formatting, so the key does not raise
`version`.

### Pivot tables in cells

`pivotBlocks` says what the rows and columns are about that a pivot table of an
`.xlsx` file fills (`src/core/pivot/block.ts`, read and written by
`src/core/rsf/pivot-blocks.ts`), so that `GETPIVOTDATA` finds its values. The
cells themselves are in `cells`, like any others:

```json
"pivotBlocks": [
  {
    "range": "A3:D7",
    "values": [["Sum of Sales", "Sales"]],
    "rowFields": [["Region"]],
    "columnFields": [["Month"]],
    "rows": [null, null, ["East"], ["West"], []],
    "columns": [null, [["Jan", 1]], [["Feb", 2]], []]
  }
]
```

`range` is an A1 range spelled as `printArea` is. `values`, `rowFields` and
`columnFields` are lists of names, each the one in the cells and, where it is
another, that of the column it is made from. `rows` and `columns` have an entry for each
row and column of the range: `null` where it has no values, or the items it is
about, one for each field from the first on. Fewer items are a subtotal, and none
the total. An item is a text, a number, or both as `[text, number]`, and `""` is a
blank one. Where the values stand side by side, an entry is
`{ "items": […], "value": 1 }` with the place of its value in `values`.

A value of any other shape, lists of another length than the range, more items
than fields, or the key on a non-grid worksheet is `bad-shape`. More than 1,000
entries, 16,384 fields or 32,767 characters of a name are `too-large`. A range reaching past `rows`
or `cols` is cut to the worksheet, and one that overlaps one before it is
dropped. A reader that does not know the key ignores it and shows the same cells,
so the key does not raise `version`.

### Hidden rows, columns and worksheets

`hiddenRows` and `hiddenColumns` list the rows and columns a person hid with
View > Hide & Group Rows and Columns (`src/core/workbook/hidden-lines.ts`), as spans of
1-based row numbers (`"3:5"`, a single row `"3:3"`) and of column letters in
upper case (`"C:E"`), from the first to the last. Their cells stay in `cells`
as they are. The rows a `filter` hides are not listed. A value that is not a
list, an entry spelled any other way, or the key on a non-grid worksheet is
`bad-shape`, and more than 1,000,000 entries are `too-large`. A reader puts the
spans in order and joins those that meet, cuts them to `rows` and `cols`, and
drops a list that would hide every row or every column. They mean nothing on
grid paper.

`hidden` is `true` for a worksheet of any kind that the sheet strip leaves out
(Sheet > Hide Sheet); a value that is not a boolean is `bad-shape`. When every
worksheet is hidden, a reader shows the first one, and it opens on a shown one
when `activeSheetId` names a hidden one.

A reader that does not know these keys ignores them and shows everything, so
they do not raise `version`.

### Groups of rows and columns

`rowGroups` and `columnGroups` hold the groups a person folds away and opens
(`src/core/rsf/line-groups.ts`, `src/core/workbook/line-groups.ts`):

```json
"rowGroups": {
  "groups": [
    { "rows": "2:9", "level": 1 },
    { "rows": "3:5", "level": 2, "folded": true }
  ],
  "buttons": "above"
},
"columnGroups": { "groups": [{ "columns": "C:E", "level": 1 }], "buttons": "left" }
```

`rows` and `columns` are spelled as in `hiddenRows` and `hiddenColumns`. `level`
is 1 to 7, 1 for the outermost. `folded` is `true` for a folded group, whose
lines are in `hiddenRows` or `hiddenColumns` too; one inside another folded
group has it when it stays folded once that one is opened. `buttons` (`"above"`
for rows, `"left"` for columns) says that the button of a group is before its
lines; without it, it is after them.

Any other shape, or the key on a non-grid worksheet, is `bad-shape`, and more
than 1,000,000 groups are `too-large`. A reader cuts the groups to `rows` and
`cols` and each level to the one before it, joins groups of a level that meet,
and goes by the hidden lines: a group is folded when all of its lines are
hidden. A reader that does not know the keys ignores them. It hides the same
rows and columns, so the keys do not raise `version`.

### Pivot table

`pivotTable` is the link of a pivot table sheet (`src/core/pivot/index.ts`,
read and written by `src/core/rsf/pivot.ts`), kept so Data >
Pivot Table… reopens it with the settings it was made with. `source` is
the worksheet it reads, by its `id`. `rows` and `cols` are the size of the
summary as last written, and `digest` is 16 lowercase hex digits
fingerprinting its cells. `settings` holds:

| Key         | Type             | Meaning                                                                                       |
| ----------- | ---------------- | --------------------------------------------------------------------------------------------- |
| `rows`      | array of objects | 0–3 row fields, outermost first: `{ "field": 0 }`, with `"dateGroup"` for a field of dates.   |
| `column`    | object or `null` | The column field, in the same shape, or `null` (or left out) for none.                        |
| `values`    | array of objects | 1–5 values: `{ "field", "aggregation", "showAs" }`.                                           |
| `filters`   | array of objects | 0–5 filters: a field in the row-field shape plus `"exclude"`, the labels left out (≤ 10,000). |
| `sort`      | string           | `labelAsc` (default), `labelDesc`, `valueDesc` or `valueAsc`.                                 |
| `limit`     | integer or null  | Show only this many groups of the first row field (1–10,000); `null` or left out for all.     |
| `subtotals` | boolean          | Subtotal rows (default `true`).                                                               |
| `totals`    | boolean          | The total row and total columns (default `true`).                                             |

A `field` is a 0-based column position. `dateGroup` is `year`, `quarter`,
`month` or `day`; `aggregation` is `count`, `sum`, `average`, `min`, `max`,
`countDistinct` or `median`; `showAs` is `value` (the default when left
out), `percentOfTotal`, `percentOfRow` or `percentOfColumn`. A filter label
is a string of at most 32,767 characters, or `null` for the blank group.
`rows` and `values` are required; the other settings take their defaults
when left out. The same field with the same date grouping used twice among
the rows and the column, or any other shape, is `bad-shape`, and so is the
key on a non-grid worksheet. A `source` that is not a worksheet of the file
is kept as written: the link then reads as missing, and an update says so.
An update writes only while the summary still matches `digest`, so a
summary that was moved or edited is left alone.

`pivot` is the same link as the first release wrote it: `source`, `rows`,
`cols` and `digest` as above, and `request` with `rowField`, `columnField`
(a column position, or `null` for none), `valueField`, and `aggregation`
(`count`, `sum`, `average`, `min` or `max` only). It is still read, as the
summary with that one row field and that one value, and any other shape is
`bad-shape` as before; it is no longer written. When a worksheet has both
keys, `pivotTable` is used. A reader that does not know `pivotTable`
ignores it and opens the sheet as an ordinary grid with its values and
formatting, so the keys do not raise `version`.

### Folders

`folders` lists the sheet folders: `{ "id", "name", "parent" }`. `id` is a
string of 1–255 characters, unique among folders; `name` is non-empty text
of at most 400 UTF-8 bytes; `parent`, when present, is the id of the
folder this one is inside (absent = top level). A worksheet's `folder`
names the one folder it is in. An unknown `folder` or `parent`, a
duplicate id, a folder inside itself (at any depth), or a `folder` without
a `folders` list is `bad-shape`; more than 256 folders is `too-large`.

The folders do not reorder anything: `sheets` stays the one worksheet
order. A folder shows where its first worksheet is, and an empty folder
after its parent's other items; the application keeps each folder's
worksheets next to one another in `sheets`. Readers older than these keys
ignore them and show the worksheets in `sheets` order, without folders.

### Cells

`cells` is a dense list of rows, each a list of strings. A cell's string is
its **raw input** exactly as typed: a formula is a string starting with `=`
(`"=SUM(A1:A3)"`), a number is its text (`"1.10"` stays `"1.10"`). An empty
string is an empty cell. The writer trims trailing empty cells from each
row and trailing empty rows, so `cells` may be shorter than `rows` and a
row shorter than `cols`; neither may be longer (`bad-shape`). A value that
is not a string is `bad-shape`; one longer than 1,000,000 characters is
`too-large`.

### View

| Key            | Type    | Meaning                                                                          |
| -------------- | ------- | -------------------------------------------------------------------------------- |
| `zoom`         | number  | Zoom percent, clamped into 50–200 on load.                                       |
| `wrap`         | boolean | Wrap long cells onto several lines.                                              |
| `font`         | string  | Spreadsheet font id (`biz-ud`, `ms`, …): 1–64 of `a-z 0-9 -`, else `bad-shape`.  |
| `colWidths`    | object  | Width in pixels at 100% zoom per column letter: `{ "B": 240 }`, clamped 10–1200. |
| `bands`        | boolean | Tint every other row (banded rows).                                              |
| `bandLevel`    | number  | Band strength: `1` light, `2` medium, `3` dark; any other value is `bad-shape`.  |
| `gridlines`    | boolean | Draw the lines between cells.                                                    |
| `rowHighlight` | boolean | Tint the selected cell's row.                                                    |
| `colHighlight` | boolean | Tint the selected cell's column.                                                 |
| `hidesZeros`   | boolean | Show nothing in cells whose value is 0. Written as `true` or left out.           |

A width for a column past `cols` is dropped; a key that is not a column
letter is `bad-shape`. The grid-look keys (`bands` through `colHighlight`)
store `false` as well as `true`, since `false` is a choice ("no gridlines")
rather than "not specified"; a boolean of the wrong type is `bad-shape`.
`hidesZeros` means something in the `view` of a `grid` worksheet only.
`wrap: false` is stored and read only for a `markdown`, `json`, `yaml` or
`text` worksheet, which wraps unless told otherwise; on a `grid` worksheet
it is not written and is read as "not specified", as before. For those four
kinds `zoom` and `wrap` are the worksheet's own: the file-level `view` does
not apply to them.

### File-level view

The top-level `view` holds display settings for every worksheet: `zoom`
(number, clamped into 50–200), `font` and the grid-look keys (same rules as a worksheet's) and `wrap` (boolean; unlike a worksheet's,
`false` is stored, because it means "don't wrap" rather than "not
specified"). A key that is present applies to every worksheet whose own
`view` does not set that key: the **worksheet wins**. The application adds
one broader level below the file — this browser's defaults from File >
Settings… — so the order is worksheet > file > browser
(`src/core/settings-cascade.ts`). A value of the wrong type is `bad-shape`. A well-formed font id the
application does not know counts as "not specified".
Readers older than this key ignore it and use the worksheet settings.

### Looks

`looks` lists each different style of the worksheet's cells once, with the
cells that have it:

```json
"looks": [
  { "cells": ["A1:F1", "A40:F40"], "style": { "bold": true } },
  { "cells": ["B2:B39"], "style": { "numberFormat": { "kind": "percent", "decimals": 1, "thousands": false } } }
]
```

`cells` holds blocks as `"A1:C5"`, from the top left cell to the bottom right
one, and a single cell as `"A1"`. A block outside the grid, one spelled
another way, and a cell in two blocks are `bad-shape`; more styled cells than
a workbook may have cells is `too-large`. The writer lists the styles in the
order their first cells come, row by row, and joins the cells of a row, and
then the rows that look alike, into blocks.

Version 1 files have `styles` in its place, which maps the A1 reference of every
styled cell (`"B2"`) to its style object. A large sheet with a style on each cell
is many times longer that way: one of 1.9 million styled cells took 313 MB of
JSON next to 20 MB for what is in the cells, and takes 13 MB as `looks`. Readers
read either key; both on one worksheet are `bad-shape`. Reading a version 1 file
also turns the `styles` of the versions it keeps into `looks`, so the first save
does not write them out in full next to the new ones.

### Styles

A style object has these keys:

| Key                                                      | Type    | Meaning                                                                       |
| -------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `bold`, `italic`, `underline`                            | boolean | Text emphasis.                                                                |
| `doubleUnderline`                                        | boolean | The underline is two lines; only with `underline`                             |
| `strike`                                                 | boolean | A line through the text                                                       |
| `script`                                                 | string  | `super`, `sub` or `baseline`: smaller text above or below the line, or not    |
| `textColor`, `backgroundColor`                           | string  | `#rrggbb`.                                                                    |
| `borderTop`, `borderRight`, `borderBottom`, `borderLeft` | string  | Border color, `#rrggbb`.                                                      |
| `border…Style`                                           | string  | `solid` (default, left out), `dashed`, `dotted`, `double`                     |
| `border…Width`                                           | string  | `thin` (default, left out), `medium`, `thick`                                 |
| `border…Dash`                                            | string  | `dashDot`, `dashDotDot`, `slantDashDot` or `hair`                             |
| `borderDiagonal`, `diagonal`                             | string  | The color of the line through the cell; `up`, `down` or `both` (default)      |
| `fillPattern`, `patternColor`                            | string  | A pattern in `patternColor` over the background, such as `gray125`            |
| `fillGradient`                                           | object  | `{ "angle" or "center", "stops" }`, in place of the background                |
| `numberFormat`                                           | object  | `{ "kind", "decimals", "thousands", "currencySymbol", "dateFormat", "code" }` |
| `fontFamily`                                             | string  | The cell's own font, by family name                                           |
| `fontSize`                                               | number  | The cell's own font size in points                                            |
| `horizontalAlign`                                        | string  | `left`, `center` or `right`; absent follows the value                         |
| `verticalAlign`                                          | string  | `top` or `bottom`; absent is the middle                                       |
| `wrap`                                                   | boolean | Whether long text goes on in the next line; absent does as the sheet says     |
| `ellipsis`                                               | boolean | Long text ends with an ellipsis in its cell; only with `wrap` `false`         |
| `shrink`                                                 | boolean | Long text is drawn smaller, until it fits                                     |
| `indent`                                                 | number  | Steps the text stands away from its side, 1–250                               |
| `rotation`                                               | number  | Degrees the text is turned, counterclockwise (−90 to 90, not 0), or `stacked` |
| `spread`                                                 | string  | `across`, `fill`, `justify` or `distributed`: how text takes up the width     |
| `unlocked`                                               | boolean | The cell can be filled in while its worksheet is `locked`                     |
| `runs`                                                   | array   | Rich text: parts of the cell's text with their own format                     |
| `reading`                                                | array   | How parts of the cell's text are read aloud (furigana)                        |

A line style, width or dash without its border color is ignored; the
diagonal lines have `borderDiagonalStyle`, `borderDiagonalWidth` and
`borderDiagonalDash` like the four sides. `numberFormat`'s
`kind` is `number`, `percent`, or `currency`; `decimals` is an integer
0–10; `currencySymbol` (currency only) is cut to 4 characters. Any other
value is `bad-shape`.

`dateFormat` shows the cell as a date, a time or both: a code in `TEXT()`'s
date grammar (the header of `src/core/formula/text-format.ts` lists it;
releases up to 0.11.1 draw only `yyyy`, `yy`, `mm`, `dd`, `dddd` and `ddd`,
joined by `-`, `/`, `.` or a space, and show the number for the rest), such as
`{ "kind": "number", "decimals": 0, "thousands": false, "dateFormat": "yyyy/mm/dd" }`.
It draws a number as a date serial (see [values.md](values.md#date-serials)), with weekday names in
the workbook's `language`. A cell whose input is text that names a date or a
time (`2026-12-08`, `2026年12月8日`, `10:30`; `typedSerial` in
`src/core/workbook/cell/number-format.ts`) is that number under it, for
formulas too; the input is saved as typed, and releases up to 0.12.3 take it
for text in formulas and draw only a date with no time of day. It is a
string of 1–64 characters on the `number` kind only, and the writer gives it
`decimals` 0 and `thousands` false; on another kind, empty, longer, or not a
string, it is `bad-shape`. A reader takes `decimals` and `thousands` as 0 and
false when it is present. A code this reader cannot draw (a later release's,
say) is not an error: it is kept as written and saved back, and the cell
shows the number, so adding codes needs no new `version`. Readers older than
this key ignore it and show the number with no decimals (`46372`), and date
text as written.

`code` is a whole number format code of a spreadsheet file, when the keys
above say only part of it, such as
`{ "kind": "number", "decimals": 0, "thousands": true, "code": "#,##0;[Red]-#,##0" }`.
It then decides alone what the cell shows, its color and a filler (`* `)
included; the header of `src/core/formula/format-code.ts` has the grammar.
Weekdays and months without a language (`[$-411]`) are English in it,
whatever the workbook's `language` is. The other keys, `dateFormat` included,
are the nearest format without it, which readers older than this key show. It
is a string of 1–255 characters on any kind; empty, longer, or not a string,
it is `bad-shape`. As with `dateFormat`, a code this reader cannot read is
kept as written and saved back, and the cell shows what the other keys say.

`fontFamily` is a family name of 1–100 characters without control
characters, `"` or `\`; `fontSize` is a half point from 6 to 96 (`10.5`).
The name is kept as written even where that font is not installed: a reader
shows the text in its own sheet font instead and writes the name back
unchanged. Any other value is `bad-shape`. Readers older than these keys
ignore them and show the cell in the sheet font and size.

`horizontalAlign` places the text across the cell: `left`, `center` or
`right`. Absent is the automatic alignment, which the reader works out from
the cell's value and never writes: a number or a date on the right,
TRUE/FALSE and errors in the middle, other text on the left
(`src/core/auto-align.ts`). Readers before the automatic alignment showed an
absent key at the start of the cell; the file is the same either way. Any
other value is `bad-shape`. Readers older than this key ignore it and show
the text at the start of the cell.

`verticalAlign` places the text up and down a row taller than one line:
`top`, `middle` or `bottom` (`middle` is never written, since absent is
the middle, as before this key). Any other value is `bad-shape`. Readers
older than this key ignore it and show the text in the middle.

**Looks readers up to 0.13.0 do not know.** They ignore the keys below and
show the nearest look they have, which the app puts beside each: a
`backgroundColor` (the one color closest to a pattern or a gradient) beside
`fillPattern` and `fillGradient`, a `border…Style` beside `border…Dash`, and
a `horizontalAlign` beside `spread`. A value of the wrong type, not in the
list or out of its range is `bad-shape`.

- `fillPattern` is one of the 17 names in `src/core/workbook/cell/fill.ts`,
  those of the spreadsheet format; without `patternColor` it is black.
- `fillGradient` has `stops`, 2 to 32 of `{ "at": 0–1, "color": "#rrggbb" }`
  (`too-large` beyond), and either `angle`, the direction in degrees clockwise
  from left to right, or `center`, `{ "x", "y" }` from 0 to 1, for one that
  goes outward from there.
- `script` is `baseline` on a part of a text only, where the whole cell is
  raised or lowered and the part is not.
- `wrap` is written for `false` too: that cell stays on one line on a sheet
  that wraps.
- `rotation` `stacked` sets the letters upright under each other.
- `spread`: `across` puts the text in the middle of its cell and the blank ones
  after it that say the same; `fill` repeats it as often as it fits; `justify`
  wraps it and stretches every line but the last to both sides; `distributed`
  stretches the last one, too.

`runs` lists the cell's text as segments,
`[{ "text": "Hello " }, { "text": "world", "bold": true }]`, each with
optional `bold`, `italic`, `underline`, `doubleUnderline`, `strike` (booleans;
`false` switches off the whole cell's value for that part), `script`,
`textColor` (`#rrggbb`), `fontFamily` and `fontSize` (as on the cell). An absent key
inherits the cell's own style. The segments must spell out the cell's input
exactly; the writer leaves `runs` out when they do not (the text was changed
without them) and for formulas, and a reader shows such runs as plain text.
At most 10,000 segments (`too-large` beyond); a segment that is not an object
with a string `text`, or a value of the wrong type, is `bad-shape`. Readers
older than this key ignore it and show the text with the cell's own style.

`reading` says how the cell's text is read aloud, as segments,
`[{ "text": "東京", "reading": "トウキョウ" }, { "text": "駅" }]`
(`src/core/formula/text-reading.ts`). It changes no look; `PHONETIC` gives it, and an
exported `.xlsx` file has it as furigana. Its segments must spell out the input as
those of `runs` do, and it is left out and ignored in the same cases. At most
10,000 segments, and readings of as many characters as a cell can have (`too-large` beyond).

### Filter

`filter` has the in-memory shape of `SheetFilter` (`src/core/workbook/filter/model.ts`):
`top`, `left`, `bottom`, `right` (0-based, inclusive), `headerRow`, and
`columns`, each with `col`, `join` (`and`/`or`), `conditions` (at most 4),
`values` (a list of allowed display values, or `null`), and an optional
`fold`. A condition is one of:

| Condition                                        | `op`                                                                                                                     | Operands                                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `{ "kind": "text", op, value }`                  | `contains`, `notContains`, `equals`, `notEquals`, `beginsWith`, `endsWith`, `blank`, `notBlank`, `matches`, `notMatches` | `value` (a string; `""` for blank / not blank; `*` and `?` are wildcards in a pattern) |
| `{ "kind": "number", op, value, value2? }`       | `numEquals`, `numNotEquals`, `numGreater`, `numGreaterEq`, `numLess`, `numLessEq`, `numBetween`                          | finite numbers; `value2` for `numBetween` only                                         |
| `{ "kind": "date", op, value?, value2?, days? }` | `dateEquals`, `dateBefore`, `dateAfter`, `dateBetween`                                                                   | `value` (and `value2` for `dateBetween`) as `YYYY-MM-DD`                               |
|                                                  | `today`, `yesterday`, `thisMonth`, `lastMonth`, `thisYear`, `lastYear`                                                   | none                                                                                   |
|                                                  | `lastDays`                                                                                                               | `days`, a whole number 1–36,600 (`MAX_FILTER_DAYS`)                                    |
| `{ "kind": "rank", op, count?, percent? }`       | `top`, `bottom`                                                                                                          | `count`, a whole number ≥ 1 (≤ 100 with `"percent": true`)                             |
|                                                  | `aboveAverage`, `belowAverage`                                                                                           | none                                                                                   |

A date or rank condition is written with only the operands its operator
uses; a reader ignores any other key on a condition. `fold: true` makes the column's text conditions ignore
letter case and full-width/half-width (NFKC); the writer leaves it out
when false, so a filter without it is written exactly as before. Relative
dates are not stored as dates: they are worked out from today when the
filter is applied (see [../../ui/view-formatting-and-panels.md](../../ui/view-formatting-and-panels.md#filter)).

The filter is validated against the worksheet; a filter that fails
validation — including one with a condition kind or operator the reader
does not know — is **dropped** and the user is warned, while the rest of
the file loads. A range spans at most 1,000,000 data rows (`MAX_FILTER_ROWS`).
When `headerRow` is `true`, the first row of the range is not a data row and
does not count, so a header row plus 1,000,000 data rows is valid. Earlier
releases count the header row too, so they drop such a filter (see
[compatibility.md](compatibility.md)).

### Validations

`validations` lists the worksheet's data-validation rules in the order they
were applied; where ranges overlap, the later rule wins. Each entry has a
`range` (two A1 references as the writer spells them, upper case, no `$`,
top left first, inside the worksheet) and one kind of rule:

| Entry                                                         | The cell must be                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------- |
| `"list": ["Yes", "No"]`                                       | one of the values (1–500 non-empty, at most 2,000 chars)   |
| no `type`; `"min"`, `"max"`, `"integer": true` (all optional) | a number, within the bounds; a whole number with `integer` |
| `"type": "textLength"`, `"min"` and/or `"max"`                | text of that many characters (whole numbers, 0–1,000,000)  |
| `"type": "date"`, `"min"`, `"max"` (optional)                 | a date written `YYYY-MM-DD`, within the bounds (same form) |

Two flags may be added to any entry, each only as `true`: `"required"` (a
blank cell fails; otherwise a blank always passes) and `"toEnd"` (a column
rule: it also covers every row below the range, so rows added after the
last one are covered). A bound must not be above the other. Anything
else — an unknown `type`, a `list` with `type`/`min`/`max`/`integer`,
`integer` on a non-number rule, a flag set to anything but `true`, or the
key on a source worksheet — is `bad-shape`; more than 64 rules or 500
values is `too-large`. Releases older than this key ignore it and apply no
rules.

`validationRules` came later (`src/core/rsf/validations.ts`). When the entries
above say everything about every rule of the worksheet, `validations` is
written; otherwise all of the rules are in `validationRules`, in the same order,
and `validations` is left out. A reader goes by `validationRules` when both are
there. An entry has:

| Key               | Type   | Meaning                                                                                                           |
| ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| `range`, `areas`  | string | The cells, as for [conditional formats](#conditional-formats)                                                     |
| `toEnd`           | `true` | Rows added below the last one belong to the rule too                                                              |
| `required`        | `true` | A blank cell breaks the rule                                                                                      |
| `reaction`        | string | What happens to a typed value that breaks the rule: `warning`, `information` or `none` keep it; absent refuses it |
| `error`, `prompt` | object | `{ "title"?, "text"? }`: what is said then, and while a cell is selected (at most 32 and 255 characters)          |
| `hidesList`       | `true` | The cells have no button for the list                                                                             |
| `rule`            | object | The values that are allowed                                                                                       |

| `kind`                                            | Other keys                      | The cell must be                                               |
| ------------------------------------------------- | ------------------------------- | -------------------------------------------------------------- |
| `any`                                             |                                 | anything; for a rule that only has a message                   |
| `list`                                            | `values`                        | one of the values, as for `list` above                         |
| `source`                                          | `formula`                       | one of the values of the cells the formula gives               |
| `number`, `integer`, `date`, `time`, `textLength` | `operator`?, `value1`, `value2` | of that kind, and compare with the values as the operator says |
| `formula`                                         | `formula`                       | one for which the formula is `TRUE` or a number other than 0   |

`operator`, `value1` and `value2` are the ones of
[conditional formats](#conditional-formats): what a person types into a cell, or
a formula written for the first cell of `range`. `textLength` always has an
operator.

```json
"validationRules": [
  { "range": "B2:B40", "rule": { "kind": "source", "formula": "=Lists!$A$2:$A$9" } },
  { "range": "C2:C40", "toEnd": true, "reaction": "warning", "error": { "text": "Please check the date" }, "rule": { "kind": "date", "operator": "greaterThanOrEqual", "value1": "=TODAY()" } }
]
```

A rule whose `kind`, `operator` or `reaction` the reader does not know is
skipped and the rest of the file loads. Anything else is refused as for
`validations`. Releases older than this key ignore it and apply no rules.

### Conditional formats

`conditionalFormats` lists the worksheet's conditional-formatting rules
(Format > Conditional Formatting…; `src/core/workbook/conditional/rule.ts`)
in the order they were applied. The later rule counts first: each part of a
cell's look comes from the last rule that matches the cell and says something
about it. An entry has:

| Key     | Type    | Meaning                                                                                                                   |
| ------- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `range` | string  | The cells, written as for `validations`; with `areas`, the smallest range around them all                                 |
| `areas` | array   | The ranges, when there are two or more (at most 1,000)                                                                    |
| `stop`  | boolean | Whether the rules before this one count for the cells it matches: absent or `true` when they do not, `false` when they do |
| `toEnd` | boolean | `true` when rows added below the last one belong to the rule too                                                          |
| `rule`  | object  | What it looks for and what it shows                                                                                       |

The `rule` of the first releases, still written for every rule that is
exactly one of these:

| `rule`                                                              | Matches                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `{ "kind": "cellValue", "operator", "value1", "value2"?, "style" }` | numbers that meet the comparison, or text that contains `value1`                     |
| `{ "kind": "duplicate", "style" }`                                  | every value that is there more than once                                             |
| `{ "kind": "colorScale", "minColor", "maxColor" }`                  | each number gets a background between the two colors, from the lowest to the highest |

`operator` is `greaterThan`, `lessThan`, `between`, `equal` (each comparing
the cell's number with `value1`, and for `between` with `value2` too) or
`textContains` (ignoring case; `*` and `?` stand for themselves). `value1` and
`value2` are strings: finite numbers for the comparisons, text that is not
only spaces for `textContains`.

The kinds that came later:

| `kind`    | Other keys                                                                                                                                         | Matches                                                                                       |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `compare` | `operator` (also `greaterThanOrEqual`, `lessThanOrEqual`, `notEqual`, `notBetween`), `value1`, `value2`, `numbersOnly`                             | cells that compare as in a formula; with `numbersOnly`, numbers alone                         |
| `text`    | `operator` (`contains`, `notContains`, `beginsWith`, `endsWith`), `text`                                                                           | text, ignoring case; in the first two `*`, `?` and `~` work as in `SEARCH`                    |
| `content` | `holds` (`blank`, `notBlank`, `error`, `notError`)                                                                                                 | blank cells (spaces count as blank) or errors                                                 |
| `period`  | `period` (`yesterday`, `today`, `tomorrow`, `last7Days`, `lastWeek`, `thisWeek`, `nextWeek`, `lastMonth`, `thisMonth`, `nextMonth`)                | dates around today; weeks begin on Sunday                                                     |
| `repeat`  | `which` (`duplicate`, `unique`)                                                                                                                    | values that are there more than once, or once                                                 |
| `rank`    | `from` (`top`, `bottom`), `count` (1–1,000), `percent`                                                                                             | the highest or lowest numbers, so many or so many percent (then at most 100)                  |
| `average` | `side` (`above`, `below`), `equal`, `deviations` (up to 100)                                                                                       | numbers above or below the average, or that many standard deviations from it                  |
| `formula` | `formula`                                                                                                                                          | cells for which it is `TRUE` or a number other than 0                                         |
| `scale`   | `stops`: two or three limits, each with a `color`                                                                                                  | each number, with a background between the colors                                             |
| `dataBar` | `min`, `max`, `color`, `gradient`, `border`, `negativeColor`, `negativeBorder`, `axis`, `axisColor`, `fromRight`, `shortest`, `longest`, `barOnly` | each number, with a bar as long as it is large                                                |
| `iconSet` | `set`, `limits` (one fewer than the set has icons; `above` for more than, not at least), `reverse`, `iconOnly`, `icons`                            | each number, with an icon; `icons` has another icon (`set`, `index`) or `null` for each place |

All but the last three have a `style`: the keys of a
[cell's style](#styles) for its font flags, colors, fill, borders and number
format, where `false` for `bold`, `italic`, `underline` or `strike` takes it
away. An empty `style` is allowed, for a rule that only stops others.

`value1`, `value2` and `text` are what a person types into a cell (at most
2,000 characters), or a formula that begins with `=`, whose references are the
ones for the first cell of `range`. A limit is `{ "type", "value"? }` with the
`type` `min`, `max`, `number`, `percent`, `percentile` or `formula`, and
`auto` for a bar's end that takes in 0.

```json
"conditionalFormats": [
  { "range": "C2:C40", "rule": { "kind": "cellValue", "operator": "greaterThan", "value1": "100", "style": { "backgroundColor": "#fde2e1" } } },
  { "range": "A2:D40", "stop": false, "rule": { "kind": "formula", "formula": "=$D2=\"open\"", "style": { "bold": true } } },
  { "range": "D2:D40", "rule": { "kind": "colorScale", "minColor": "#ffffff", "maxColor": "#2e7d32" } }
]
```

A rule whose `kind`, or one of whose named choices (an operator, a period, a
set of icons, the type of a limit), the reader does not know is skipped, and
the rest of the file loads, so a later release can add kinds of rule without
a new `version`. Anything else — a range outside the worksheet or spelled
another way, a `range` that is not the one around its `areas`, a color that
is not `#rrggbb`, a missing or blank value, or the key on a source worksheet —
is `bad-shape`; more than 1,000 entries or ranges is `too-large`. Inserting,
deleting and moving rows and columns move the ranges with them, as for
`validations`, and the formulas as those of cells. Releases older than this
key ignore it and open the worksheet without the colors.

### Sparklines

`sparklines` lists the small charts in the worksheet's cells (Insert >
Sparklines…; `src/core/workbook/sparkline/rule.ts`). An entry is for all cells
whose sparklines look the same and have their values as far away; where two
have a cell, the later one counts. An entry has:

| Key              | Type             | Meaning                                                                                                          |
| ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `range`, `areas` | string, array    | The cells, as for `conditionalFormats`                                                                           |
| `source`         | string           | A formula that names the values of the first cell of `range`: `=B2:E2`, `=Data!B2:E2` (at most 1,000 characters) |
| `dates`          | string           | Likewise, the dates that say how far apart the values stand                                                      |
| `kind`           | string           | `line`, `bars`, or `winLoss` (a block up above 0 and one down below it, all of one size)                         |
| `color`          | string           | `#rrggbb`, as all its colors                                                                                     |
| `width`          | number           | How thick the line is, in points, above 0 and up to 20; 0.75 when left out                                       |
| `marks`          | object           | The color of the `first`, `last`, `high`, `low` or `negative` values, and of `all` points of a line              |
| `axis`           | string           | The color of a line at 0, shown when values are on both sides of it                                              |
| `blanks`         | string           | `zero` or `span` (the line goes on) for blank cells; a gap when left out                                         |
| `min`, `max`     | number or string | Where the scale ends: a number, or `same` for one end in all cells; the cell's own values when left out          |
| `withHidden`     | boolean          | `true` when values in hidden rows and columns count too                                                          |
| `reverse`        | boolean          | `true` when the first value is on the right                                                                      |

```json
"sparklines": [
  { "range": "F2:F9", "source": "=B2:E2", "kind": "line", "color": "#2a78d6", "marks": { "high": "#d03b3b" } }
]
```

A value that has several marks takes the color of the first in the order
above. An entry whose `kind`, `blanks`, limit or mark the reader does not know is
skipped, and the rest of the file loads. Anything else wrong with one, or the
key on a source worksheet, is `bad-shape`, and more than 10,000 entries is
`too-large`. The ranges and references follow rows, columns and names, as for
`conditionalFormats`. Releases older than this key ignore it.

### Objects

`objects` lists the shapes placed over a grid worksheet, bottom to top (the
last is drawn on top). Each is anchored to a cell, so it moves when rows or
columns are inserted or deleted before it, and moves without resizing when
a row height or column width changes.

| Key                        | Type   | Meaning                                                                                 |
| -------------------------- | ------ | --------------------------------------------------------------------------------------- |
| `id`                       | string | 1–32 of `A-Z a-z 0-9 _ -`, unique in the worksheet.                                     |
| `name`                     | string | Shown in the object list: 1–100 characters, no control characters.                      |
| `kind`                     | string | `rect`, `ellipse`, `line`, `arrow`, `text` (a text box), `image`, or `chart`.           |
| `at`                       | string | The anchor cell, an A1 reference as the writer spells it, inside the worksheet.         |
| `dx`, `dy`                 | number | The top-left corner's offset from the anchor cell's, in pixels at 100%, 0–1e5.          |
| `width`, `height`          | number | The size in pixels at 100%, 0–100,000 (a straight line may be 0 either way).            |
| `rotation`                 | number | Clockwise degrees, above 0 and below 360. Left out when 0.                              |
| `flipH`, `flipV`           | `true` | A line or arrow starts at the right / bottom of its box instead of the left/top.        |
|                            |        | An image, or a rectangle with `shape` or `outline`, is mirrored.                        |
| `shape`                    | string | Another figure than the kind’s own, or another way a line goes (below).                 |
| `handles`                  | array  | With `shape` only: at most 16 numbers that bend it (below).                             |
| `outline`                  | array  | Rectangle only, instead of `shape`: a figure drawn freely (below).                      |
| `alt`                      | string | What it shows, for those who do not see it; not empty, at most 10,000 characters.       |
| `fill`, `stroke`           | string | `#rrggbb` (lowercase) or `none`. Left out: the kind's default, for an image no border.  |
| `fillGradient`             | object | Instead of the one color of `fill`, spelled as in a cell style.                         |
| `fillPattern`              | object | Instead of the one color of `fill`: a pattern in that color (below).                    |
| `shadow`                   | object | The shadow of a shape or a picture (below).                                             |
| `strokeWidth`              | number | Line width in pixels at 100%, 0.25–20.                                                  |
| `dash`                     | string | Of the line: `dash`, `dot` or `dashDot`. Left out: no gaps.                             |
| `startHead`, `endHead`     | string | Arrow only: `triangle`, `open`, `stealth`, `diamond` or `oval`; also `none` at the end. |
|                            |        | Left out: no head at the start, and a triangle at the end.                              |
| `text`                     | string | The text on the shape, at most 10,000 characters.                                       |
| `textColor`                | string | `#rrggbb` (lowercase).                                                                  |
| `fontSize`                 | number | Points, a half point from 6 to 96.                                                      |
| `fontFamily`               | string | As in a cell style.                                                                     |
| `bold`, `italic`           | `true` | Text style.                                                                             |
| `underline`, `strike`      | `true` | Text style.                                                                             |
| `runs`                     | array  | Parts of `text` that look different, spelled as those of a cell; they inherit the rest. |
| `textDirection`            | string | `vertical` (upright letters, downward), `right` or `left` (the line is turned).         |
| `noWrap`                   | `true` | Long lines go on past the shape.                                                        |
| `textInsets`               | array  | Left, top, right, bottom: how far text stays from the edges, 0–1,000 pixels at 100%.    |
|                            |        | Left out: `[9.6, 4.8, 9.6, 4.8]`.                                                       |
| `align`, `valign`          | string | `left`/`center`/`right` and `top`/`middle`/`bottom`.                                    |
| `link`                     | object | Where it leads: `target` and an optional `tip`, as those of a cell (Links, above).      |
| `hidden`                   | `true` | Not drawn or printed; still listed.                                                     |
| `lockPosition`, `lockEdit` | `true` | 配置を固定 (no move or resize) and 編集をロック (no move, resize, edit or delete).      |
| `image`                    | string | Image only, required: the id of its picture in the file's `images`.                     |
| `crop`                     | object | Image only: `{ "top", "right", "bottom", "left" }`, percent cut off each side.          |
| `aspectFree`               | `true` | Image only: resizing may change its width-to-height ratio.                              |
| `chart`                    | object | Chart only, required: the chart's type, cells and settings (Charts, below).             |
| `control`                  | object | Rectangle only: it is a part of a form (below).                                         |
| `group`                    | string | The group it belongs to: 1–32 of `A-Z a-z 0-9 _ -`, shared by every member.             |

`fillPattern` is `{ "pattern", "back" }`: the name of a pattern in
`src/core/workbook/shape/fills.ts` (those of drawing files, such as `pct20`,
`wdUpDiag` or `lgCheck`) and the color behind it, `#rrggbb` (lowercase). It is not
set beside `fillGradient`.

`shadow` has `color` (`#rrggbb`, lowercase), `clear` (how much shows through, 0 to 100
percent), `blur` (how far its edge fades, 0 to 133 pixels at 100%), `distance` (0 to 267
pixels at 100%) and `angle` (where it falls, in degrees clockwise from the right, 0 to
below 360). With the optional `turns` (`true`) it turns with the object. An object of the
kind `chart` has none.

`shape` has the names drawing files have for the figures. A `rect` can be one of
those in `src/core/workbook/shape/` (`roundRect`, `rightArrow`, `cloud`,
`flowChartDecision` and about 140 others), and a `line` or an `arrow` one of
`bentConnector2` to `bentConnector5` and `curvedConnector2` to
`curvedConnector5`. `handles` has the values of the figure's handles in the
order and units of those files: 100,000 for the whole of the size a handle is
measured by, 60,000 for a degree. One that is left out is where it usually is
(`src/core/workbook/shape/handles.ts`).

`outline` lists 1 to 100 parts, each with `d`, a path in the spelling of SVG with
the absolute commands `M`, `L`, `C` and `Z`, in which the box goes from 0 to 1 both
ways; `fill` (`none`, or a shade of the shape's own: `lighten`, `lightenLess`,
`darken`, `darkenLess`); and `stroke` (`false`: without a line). The paths are at most
200,000 characters together.

`control` makes the rectangle a button, a checkbox or another part of a form, with
`text` as its label (`src/core/workbook/sheet/controls.ts`): `type` is `button`,
`checkbox`, `radio`, `group`, `label`, `list`, `dropdown`, `spinner` or `scrollbar`;
`state` is `on` or `mixed` for a checkbox or radio button, and left out when it is not
chosen; `unprinted` is `true` for one that is on the screen only. It does nothing when
it is pressed. Any other value is `bad-shape`.

Anything else in a known key — a flag set to anything but `true`, an
anchor spelled another way or outside the worksheet, a duplicate `id`, an
unknown `kind`, or the key on a source worksheet — is `bad-shape`; more
than 1,000 objects is `too-large`. Releases older than this key ignore it
and show no shapes. Those that have it and not the later keys, `shape`,
`handles`, `outline`, `fillGradient`, `dash`, `startHead`, `endHead`,
`fontFamily`, `underline`, `strike`, `runs`, `textDirection`, `noWrap`,
`textInsets`, `link`, `alt` and `control`, show the plain kind with the rest of its settings,
and an image without its border.

Objects that share a `group` id are one group: the application picks,
moves, copies and lines them up together, and each member keeps its own
settings. Groups do not nest; a group id is only a name, so a group of one
object is allowed.

An image object's `crop` values are each at least 0 and below 100, with
`top + bottom` and `left + right` below 100; what is left of the picture
fills the object's box. An image object with `text`, an `image` that names
no picture in `images`, or `image`, `crop` or `aspectFree` on another kind
is `bad-shape`.

### Charts

A chart object's `chart` shows a chart of cells of grid worksheets, recalculated
as they change: one rectangular range, or ranges for each series.

| Key            | Type   | Meaning                                                                                                       |
| -------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| `type`         | string | `bar`, `line` or `pie`.                                                                                       |
| `variant`      | string | A type that came later, beside the `type` nearest to it (below).                                              |
| `source`       | object | `{ "sheet": "<worksheet id>", "range": "A1:C5" }`: the cells shown.                                           |
| `series`       | array  | The cells of each series, where they are not one range (below).                                               |
| `data`         | object | `{ "categories": [string], "series": [{ "name"?: string, "values": [number or null], "format"?: object }] }`. |
| `seriesInRows` | `true` | Each row of the range is a series (by default each column is).                                                |
| `title`        | string | The chart's title.                                                                                            |
| `legend`       | string | `bottom` or `none`. Left out: at the right.                                                                   |
| `legendAt`     | string | `top` (with `legend` at `bottom`) or `left` (without `legend`): where the legend is.                          |
| `xTitle`       | string | The category axis title (not in a pie or doughnut).                                                           |
| `yTitle`       | string | The value axis title (not in a pie or doughnut).                                                              |
| `stacked`      | string | `sum`: the series on top of each other. `percent`: each as its share of the category.                         |
| `reverse`      | `true` | The categories, or the axis of a `scatter`, from right to left; with `horizontal` from the bottom up.         |
| `seriesTypes`  | array  | Per series, `bar`, `line` or `area`, or `null` for the type of the chart (below).                             |
| `secondAxis`   | array  | The numbers of the series, from 0 and rising, that go by a second value axis at the right.                    |
| `y2Title`      | string | The title of that axis.                                                                                       |
| `colors`       | array  | `#rrggbb` (lowercase) per series (pie, doughnut: per slice), in order; the rest: defaults.                    |
| `fills`        | array  | What those have in place of one color, in the same order, or `null` (below).                                  |
| `dataLabels`   | `true` | Each value is shown next to its bar, point or slice.                                                          |
| `lines`        | array  | Per series, how its line looks, or `null` for a plain one (below).                                            |
| `shownOnly`    | `true` | The cells in hidden rows and columns are left out (below).                                                    |
| `labels`       | object | What is shown there, with `dataLabels` (below).                                                               |
| `xAxis`        | object | How the category axis is written (below).                                                                     |
| `yAxis`        | object | How the value axis runs and is written (below).                                                               |
| `y2Axis`       | object | The same for the second value axis.                                                                           |
| `trends`       | array  | Per series, the lines its values follow, or `null` (below).                                                   |
| `errors`       | array  | Per series, how far its values may be off, or `null` (below).                                                 |
| `links`        | object | What joins the lines of a chart in each category (below).                                                     |
| `points`       | array  | Per series, the values with looks of their own, or `null` (below).                                            |
| `blanks`       | string | A line where a value is missing: `zero` or `span` (to the next value). Left out: it has a gap.                |
| `bars`         | object | How wide bars are and how far apart (below).                                                                  |
| `slices`       | object | Where slices begin, how far they are apart, and the hole (below).                                             |
| `bubbles`      | object | How large the bubbles are (below).                                                                            |
| `card`         | object | What is behind and around the chart, and its texts (below).                                                   |
| `cardFill`     | object | What the whole card has in place of the color `fill` of `card` (below).                                       |
| `plotFill`     | object | The same for `plot` of `card`.                                                                                |
| `table`        | object | The values are in a table below the plot (below).                                                             |
| `varied`       | `true` | Each bar of the only series has a color of its own (`colors` per category).                                   |
| `unpainted`    | array  | The numbers of the series (or slices) that keep their place but are not filled.                               |
| `filled`       | `true` | The lines of a `radar` are filled.                                                                            |
| `depth`        | `true` | Bars or a pie are drawn as bodies.                                                                            |
| `clear`        | number | How much shows through areas, bubbles and filled radars, in percent (0 to 100).                               |
| `legendAlways` | `true` | The legend is there for a single name, too.                                                                   |
| `unlisted`     | array  | The numbers of the names that the legend leaves out: the series, then their trend lines, or the slices.       |

`variant` is `horizontal` beside `bar` (bars that lie, the first category at the
top), `area` or `scatter` beside `line` (`scatter`: points by numbers along both
axes, below), `bubble` or `radar` beside `line`, and `doughnut` beside `pie` (one
ring for each series, the first one inside; a pie shows the first series only). A `variant`
that a reader does not know, or that is not one of its `type`, is ignored: the
chart is shown as its `type`.

Either `source` or `data` is set, not both. `source.range` is spelled as the
writer spells it (upper case, no `$`, top-left corner first) and must lie
inside `source.sheet`, which must be a grid worksheet of the file. `data` is
what the chart keeps when a worksheet it showed is deleted: each series
has one value (a finite number or `null`) per category. Texts are at most
255 characters; at most 50 series (and colors) and 1,000 categories.

`series` stands beside `data`, which then has the values of those cells as they
were when the file was written: a reader without `series` shows them, and one
with it goes by the cells. Each entry is `{ "name"?, "categories"?, "values" }`.
`name` is a range or a string (the texts of several cells are joined with
spaces), `categories` a range or an array of strings, and `values` a range or an
array of numbers and `null`. A range is written like `source` and is a part of
one row or one column. The chart has as many categories as its longest series,
with the names of the first series that has some.

In a `scatter`, what other charts take for the names of the categories says where
the points are along the axis at the bottom: the first column of `source`, whatever
is in it, unless there is only one, or the `categories` of each series. A series
without any has those of the first that has some. A blank one leaves the point
out. When one of them is text, or none is a number, the points of that series are
at 1, 2, 3 and so on. In `data`, a series can have these numbers in `x`, an array as
long as `values`, of numbers and `null`, and their format in `xFormat`; without `x`
they are read from `categories`. Its series are not `stacked`.

A `bubble` is a `scatter` whose points have sizes: in `source` every second column
after the first one has the sizes of the values before it, and an entry of `series`
has them in `sizes`, a range or an array like `values`. In `data` they are in `sizes`
beside `values`.

`seriesTypes` says something only in a chart of bars that stand, lines or areas,
and `secondAxis` in these and in a `scatter`. Both may be shorter or longer than
the number of series. Only series of the chart's own type are `stacked`, in one
stack for each axis. When all series would go by the second axis, there is only the
first one.

An entry of `trends` is an array of 1 to 10 lines with the keys `kind` (`linear`,
`exponential`, `logarithmic`, `power`, `polynomial` or `average`), and optional:
`order` (of a `polynomial`, 2 to 6; left out: 2), `period` (how many values an
`average` is of, 2 to 255; left out: 2), `forward` and `backward` (how far the line
goes on after the last value and before the first, in categories or in units of the
lower axis), `start` (where it crosses the value axis), `name`, `equation` and `fit`
(`true`: written beside the line), `color`, and `dash` and `width` as in `lines`.

An entry of `errors` is an array of one or two objects with the keys `kind` and,
optional, `along` (`x`: along the lower axis of points), `side` (`plus` or `minus`;
left out: both), `amount`, `noCaps` (`true`: without lines at the ends) and `color`.
`kind` is `fixed` (`amount`), `percent` (`amount` percent of the value), `deviation`
(`amount` standard deviations), `error` (the standard error) or `own`: then `plus`
and `minus` say it for each value, as a range or an array of numbers; one number
counts for all values. Series in stacks have neither trend lines nor errors.

`links` has the optional keys `highLow` (`true`: a line from the highest value of the
lines to the lowest), `drop` (`true`: a line from the highest value to the axis) and
`upDown` (`true`: a bar from the first line to the last one, in the color `up` when
that is higher and `down` when it is not).

An entry of `points` is an array of objects with `at` (the number of the value, from 0) and one or both of `color` and `label` (`true` or `false`: whether it has one,
whatever `dataLabels` says; a string: what the label says). Beside `color` there can be
a `fill`. The slices of round charts have their colors in `colors`.

An entry of `fills`, the `fill` of a point, `cardFill` and `plotFill` are a pattern
spelled as the `fillPattern` of an object, in the color that the thing has otherwise, or a
gradient spelled as in a cell style. A reader without these keys shows that color.

`table` has the optional keys `rows` and `columns` (`true`: lines between them),
`outline` (`true`: a line around it) and `keys` (`true`: the color of each series
beside its name); `{}` is a table without any. It says something only where a chart has
an axis of categories.

`bars` has `gap` (what is free between two categories, 0 to 500) and `overlap` (how
much two bars lie on each other, -100 to 100), both in percent of the width of a bar;
`slices` has `start` (degrees clockwise from the top), `hole` (of a doughnut, 1 to 90
percent of its width) and `apart` (per slice, how far it is moved out, 0 to 400 percent of the
radius); `bubbles` has `scale` (1 to 300 percent of the usual size) and `byWidth`
(`true`: the sizes are widths, not areas); `card` has the colors `fill`, `line` and
`plot` (behind the marks only), each of which may be `none`, `ink` (the color of the
texts), the sizes `text` and `heading` in points (4 to 96), and `font` (the family of all
its texts). All of them are optional.

`yAxis` and `y2Axis` have the optional keys `min`, `max` and `step` (the lowest
and highest value, and the distance between two grid lines, above 0; `min` is
below `max`), `format`, `hidden` (`true`: no numbers along it) and `noLines`
(`true`: no grid lines; only the first axis has any). Along an axis of shares, 1
is 100%. A `step` that would make more than 200 lines counts as left out. `xAxis`
has the same keys, all of them for the lower axis of a `scatter` or `bubble`. For
the axis of categories, only `format`, where they are numbers or dates, and `hidden`
say something, and two more keys: `dates` (`true`: the categories are days, each at
its place in time; in `data`, these are in `dates`, an array of serial numbers and
`null`, and their format in `dateFormat`) and `lines` (`true`: lines between the
categories). Axes of numbers can have `minorLines` (`true`: thinner lines between
the others), `log` (each line is this many times the one before, 2 to 1,000) and
`unit` (numbers are written as so many of this one, above 1). The axes of values can have
`reverse` (`true`: the lowest value is where the highest is otherwise), and `opposite` (`true`:
its numbers or names are on top of the plot or right of it; not of `y2Axis`, and left out of
account in `yAxis` while that is there). Which way the lower axis runs says `reverse` of the chart.

`labels` has the optional keys `series` (the numbers of the series that are
labeled, from 0 and rising; left out: all), `parts` (one or more of `series`,
`category`, `value` and `percent`, in this order: the name of the series, that of
the category or the place of the point, the value, and its share, which only a pie
or doughnut has; left out: `percent` in these, `value` in others), `format` and
`place` (`center`, `insideEnd`, `insideBase` or `outsideEnd` of a bar; `above`,
`below`, `left`, `right` or `center` of a point; `fit`, `outsideEnd`, `insideEnd` or
`center` for a pie, where `fit` puts a label beside a slice that has no room for it).
A place that a chart does not have counts as left out. `own` is an array with an object for
each series that has labels of its own way, or `null`: its `parts`, `format` and `place`
stand in place of all three of the others.

An entry of `lines` has the optional keys `marker` (`circle`, `square`, `diamond`,
`triangle`, `x`, `plus`, `star`, `dash`, `dot` or `none`; left out: `circle`),
`dash` (`dash`, `dot`, `dashDot`, `solid`, or `none` for marks without a line; left
out: `none` in a `scatter`, `solid` in others), `width` (in points, from 0.25 to 20;
left out: 1.5) and `smooth` (`true`: a curve). It says something only for a series
shown as a line or as points, and the array may be shorter or longer than the number
of series.

With `shownOnly`, a category whose cells are in a hidden row (or column, when each
row is a series) is left out, and so is a series whose cells are in a hidden
column (or row). Rows count as hidden when they were hidden by hand and when a
filter hides them. The names of the series are read from hidden cells too. Beside
`series`, `data` has the categories that were shown when the file was written,
and `null` for each value of a series that was left out.

Each `format` is a [cell's `numberFormat`](#styles), or `null` for numbers
without one. Left out, numbers are written like the first value of the series
(in `data`: by the `format` beside its `values`), and shares in percent.

A range follows its cells: inserting or deleting rows or columns in the
worksheet moves, grows or shrinks it (the chart itself may be on any
worksheet). Which cells of `source` are names is read from it, not stored: the
first row holds the series names when any of its cells (other than the
top-left one) is text, and the first column the category names when any of
its cells is text, or when the top-left cell is empty above series names. A
number with a date format counts as text when the cell next to it, further from
the edge, has none.

Anything else — an unknown `type`, `legend`, `legendAt` or `stacked`, `legendAt`
beside another `legend` than the table says, both or neither of `source`
and `data`, `series` without `data`, a range spelled another way, outside its worksheet or on a
worksheet the file does not hold, `text` on a chart object, or `chart` on
another kind — is `bad-shape`. Charts arrived after `objects`, before any
release that reads `objects`.

### Images

The top-level `images` holds each picture once, however many image objects, cells
(`=PICTURE("<id>","<text>")`), headers or footers (`pageSetup.pictures`) and
`background`s of any worksheet show it: `{ "<id>": { "type", "data" } }`.

| Key    | Type   | Meaning                                                                               |
| ------ | ------ | ------------------------------------------------------------------------------------- |
| `type` | string | `image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`, `image/gif` or `image/bmp`. |
| `data` | string | The picture's bytes as Base64 (standard alphabet, padded, no line breaks).            |

An id is 1–64 of `A-Z a-z 0-9 _ -`. The writer names a picture from its
bytes (`img-` and a hash), but readers must not depend on that. The
picture's bytes must be what `type` says — all but SVG by their
signature, SVG as UTF-8 text with an `<svg` element — else `bad-shape`; a
picture over 20 MiB, or more than 1,000 pictures, is `too-large`. The writer
keeps only the pictures the file shows somewhere. A file with a GIF or BMP picture
is `"version": 3` ([compatibility.md](compatibility.md#version-3)). An application shows a
picture only as an image (for SVG: never as a document, so its scripts and
external references stay inert). Every release older than this key also
predates `objects`, so it opens such a file without its shapes and
pictures.

## History

| Key         | Type             | Meaning                                                                            |
| ----------- | ---------------- | ---------------------------------------------------------------------------------- |
| `enabled`   | boolean          | Whether saves record snapshots (default `true`).                                   |
| `limit`     | integer or null  | Retained-snapshot cap, 1–500; `null` means unlimited (still at most 500).          |
| `deltas`    | array of objects | Snapshots as deltas, oldest first, at most 500: `{ "at": ISO time, "delta" }`.     |
| `snapshots` | array of objects | Snapshots as full copies (written up to 0.9.14): `{ "at": ISO time, "workbook" }`. |

A snapshot is a workbook object without `format`, `version`, or `history`
— so history never nests. The writer stores `deltas`; readers accept either
key, never both (`bad-shape`), and more than 500 entries is `too-large`.

**Deltas.** The newest entry's `delta` turns the document's own workbook
(the top level without `format`, `version`, and `history`) into that
snapshot; each earlier entry's `delta` turns the snapshot after it into
its own. A delta is one of:

| Form                                        | Applies to | Result                                                                                                        |
| ------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| `{ "v": value }`                            | anything   | `value`.                                                                                                      |
| `{ "o": { key: delta }, "d": [], "k": [] }` | an object  | Each key in `o` changed by its delta (a new key's delta must be `v`), each key in `d` removed, the rest kept. |
| `{ "a": [[index, delta], …] }`              | an array   | The same length; each listed element (ascending indexes) changed by its delta.                                |
| `{ "s": [start, deleteCount, [items]] }`    | an array   | `deleteCount` elements at `start` replaced by `items` (an inserted or deleted row, a new worksheet).          |

`d` and `k` are optional. Keys keep the base's order with new keys
appended, unless `k` lists the result's keys in order. An index, count, or
key that does not fit, an unknown form, nesting deeper than 32, or a
result that is not a workbook object is `bad-shape`, and so is a chain of deltas
that would copy more than about a billion elements. A file with no
changes since its newest snapshot stores `{ "o": {} }` for it.

Opening a file rebuilds only the newest snapshot, which the next save compares
with; one that does not fit fails the file. The others are rebuilt, and each
validated as a workbook, only when they are previewed or restored; a bad one
fails then, not the file. Readers older than `deltas`
ignore the key: they open the file without its history, and saving there drops it.

## What the reader rejects

Validation is strict and never guesses: a known key with the wrong type or
out of its range fails the whole file (`bad-shape`, or `too-large` for a
size bound), except where the tables above say a value is clamped, dropped,
or falls back. Unknown keys are ignored, so a later minor addition can be
read by this release. Cell values, names, and comments are always plain
text, never HTML or code.
