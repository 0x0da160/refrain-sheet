---
type: domain-concept
title: Import, export, and conversion
description: What formats import (CSV, JSON Lines, JSON array-of-flat-objects, XLSX) and export (CSV, TSV, JSON, JSON Lines, XLSX), what each conversion keeps and how the user is told what it does not, and unrepresentable-character handling on export.
sources:
  - resource: ../../CHANGELOG.md
  - resource: ../../src/core/interchange/convert.ts
  - resource: ../../src/core/interchange/csv-export.ts
  - resource: ../../src/core/interchange/json-import.ts
  - resource: ../../src/core/interchange/json-export.ts
  - resource: ../../src/core/interchange/xlsx/import.ts
  - resource: ../../src/core/interchange/xlsx/edit.ts
  - resource: ../../src/core/interchange/xlsx/export.ts
  - resource: ../../src/core/interchange/xlsx/encrypted/file.ts
  - resource: ../../src/core/interchange/text-file.ts
  - resource: ../../src/core/interchange/text-save.ts
  - resource: ../../src/app/launch-files.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Import, export, and conversion

Refrain Sheet's native formats are plain CSV (byte-preserving, see
[csv-preservation-guarantee.md](csv-preservation-guarantee.md)) and `.rsf`
(the spreadsheet container, see
[`../formats/rsf/overview.md`](../formats/rsf/overview.md)). JSON and XLSX
are secondary formats: reachable, but they do not hold everything an `.rsf`
does, and the app says what a conversion leaves out.

## What imports

- **CSV** opens directly as a byte-preserving document. A `.rcsv` file (or
  an `.rsf` in the binary format of releases up to 0.8.x) is refused with
  an explanation — see
  [`../formats/rsf/compatibility.md`](../formats/rsf/compatibility.md).
- **JSON Lines** (`.jsonl`, `.ndjson`) opens directly as a table too, and a save
  rewrites only the edited values in their lines; see
  [JSON Lines files](csv-preservation-guarantee.md#json-lines-files). A file
  with a line that is not one object opens as text, and a message says which
  line. **File > This File > Reopen as…** reads a `.json` file written this way
  as a table.
- **A JSON array of objects** opens as text, and **Format > JSON and YAML >
  Edit as Table** shows the same file as a table that saves back into it; see
  [JSON arrays as tables](csv-preservation-guarantee.md#json-arrays-as-tables).
- **Markdown, JSON, YAML, and text files** (`src/core/interchange/text-file.ts`):
  **File > Open** opens a `.md`/`.markdown`, `.json`, `.yaml`/`.yml`, or
  `.txt` file directly in its editor — a workbook with one worksheet of that
  kind. Code, settings and log files (`.sql`, `.py`, `.ini`, `.log` and the
  others in `src/core/source/code-language.ts`) open in the text editor too,
  coloured by the language their name tells. The tab keeps the file's handle, encoding and bytes, so Save writes
  the text back into the same file and changes only what was edited
  (`src/core/interchange/text-save.ts`): the lines are matched with the
  file's, and one that is still there is copied as bytes, with its own line
  ending and any bytes that are no character. A new line ends as the line
  above it. **File > This File > Encoding & Line Endings…** (`file.writtenFormat`)
  sets another encoding, a BOM or none, or one line ending for the next save, as it does for
  [CSV](csv-preservation-guarantee.md), and the file counts as changed until then
  (`Tab.saveAs`). **File > Export > Save with Options…** chooses the same and saves at once. With
  another line ending or BOM the rest of the file still keeps its bytes, and another encoding
  writes all of it anew. Later saves keep what was chosen.
  **Edit > Unsaved Changes > Compare with Saved File** shows the lines that differ
  from the file as it was last opened or saved. Once the workbook no
  longer fits the file (a second worksheet, or a different kind), Save
  writes a new `.rsf` file instead and leaves the original untouched, on
  Google Drive too. The original stays the tab's own file until the new one is
  written (`src/app/commands/save-as-rsf.ts`, which an `.xlsx` file uses as well).
  A tab has one file, on this device or on Google Drive: the last one it was
  saved to (`src/app/commands/save-result.ts`).
  **File > New** (and the start screen) opens the same editor with
  no file behind it: its first Save opens the browser's Save dialog, where the
  file is named, and the tab keeps the file picked so later saves overwrite
  it. A browser without the File System Access API downloads it instead.
  **CSV**, **TSV** and **JSONL** in it work the same way for a blank
  table. A new JSONL file is written as lines on its first save, by the rules
  of [Export as JSONL](#json-lines), and not before it has a row with values:
  a file without a line could not hold the keys. **Help ▸ Open a
  Sample** (and the home screen's Try a sample) does too, with something in
  it: one small document for each kind File > New makes (RSF, CSV, TSV, JSONL,
  Markdown, JSON, YAML, plain text), written in the display language from the
  locale text (`sample.*`; `src/app/commands/samples.ts`). They are the papers
  of one made-up café, 喫茶リフレイン (Café Refrain): data as an office keeps
  it, with the jokes in the names and the remarks, and each paper refers to the
  others (`tests/app/commands/samples.test.ts` checks that they agree). The
  English ones are written anew, not translated. There is no XLSX sample; the
  RSF one can be exported as one. An untouched sample closes without asking.
  The minimal edition has the CSV and TSV samples only. A new kind of document
  gets a sample too.
- **From the operating system** (hosted build, installed from Chromium on a
  computer): the web app manifest lists the app as an opener for `.csv`,
  `.tsv`, `.jsonl`/`.ndjson`, `.rsf`, `.md`/`.markdown`, `.json` and
  `.yaml`/`.yml` files, so Open With, or a double-click once it is the default app, opens the file.
  The browser hands the files to `window.launchQueue`
  (`src/app/launch-files.ts`), and each opens through the same path as
  **File > Open**, keeping its handle and joining **File > Open Recent**.
  Files chosen together open as tabs of one window; a launch with no file
  (the app's icon) opens nothing. The offline `file://` build cannot be
  installed and has none of this (`npm run check:dist` asserts it).
- **JSON as a table** (`src/core/interchange/json-import.ts`):
  **File > Import > Import JSON as Table…** accepts a `.json`
  file containing a top-level array of flat (non-nested) objects — the keys
  in row 1, then one array element per row, columns as the union of every
  object's keys in first-seen order. JSON export reads its field names from
  row 1, so the keys survive a round trip. `JSON.parse` only checks the
  document: it rounds long numbers and moves keys that are numbers to the
  front, so the importer reads the keys and values from the text itself. A
  whole number of 16 digits or more goes in as text (`="…"`), because a cell
  shows 15; so does a string that a cell would read as a formula or as a
  number written another way (`"00123"`, `"1e3"`). A plain number in quotes
  (`"120"`) stays a number, so that a column of quoted prices can be added
  up. A deeply nested value (an object or array as a
  property value) has no single standard flattening convention, so a
  document shaped that way is rejected with a typed error (`invalid-json`,
  `not-an-array`, `empty-array`, `not-flat-object`) rather than being
  silently flattened or dropped. **Help > JSON That Opens as a Table** (also
  in the message about a refused file) shows a sample, the table the importer makes of it, and the
  refused shapes with how to change them.
- **XLSX** (`src/core/interchange/xlsx/import.ts`): an arbitrary, untrusted
  `.xlsx` (a ZIP archive of OOXML parts) becomes a workbook with everything
  the app's own model can hold; see [XLSX import](#xlsx-import) below. The tab
  stays linked to the file, and a save writes into it; see
  [Saving into an `.xlsx` file](#saving-into-an-xlsx-file).

JSON import follows the **"import → new tab"** pattern: the source file is
read into a **new** `.rsf` spreadsheet tab and never mutated itself.

**File > Import** holds every command that reads files into something: JSON as a
table, CSV files joined into one, files as sheets of this workbook
([tabs-and-worksheet-strip.md](../ui/tabs-and-worksheet-strip.md)), and columns
looked up in another CSV file.

### XLSX import

What is read: values, formulas, number and date formats, fonts, colors,
pattern and gradient fills, borders and diagonal lines, alignment, indents,
rotation, wrapping and shrinking, text with parts of its own font, column widths
and row heights, merged cells, links, tables, hidden rows, columns and worksheets, groups of rows and columns, frozen panes,
zoom, grid lines, tab colors, the print area and page settings, sheet protection, filters, conditional formatting, data validation, comments,
pictures, shapes, charts, and sparklines. `src/core/interchange/xlsx/` has one module per
part of the format in `read/`, and `src/core/interchange/xlsx/sheet/build.ts`
turns a worksheet part into the app's cells. The cells and shared strings are
read by the Rust core (`wasm/src/xlsx_read.rs` through
`src/core/interchange/xlsx/sheet/scan.ts`), which hands anything out of the
ordinary to the TypeScript reader; without WebAssembly that one reads all.

- **Nothing changes silently.** What the model cannot hold
  (macros, a filter's unknown condition, a link that leads nowhere, …) is counted by kind with its first place
  (`xlsx/losses.ts`). The file opens at once, a message says that not all of it
  can be shown, and **Show List** in it opens the list, which Check File
  leads to as well. A new gap gets a kind there and a line in both
  locale files, never a silent skip.
- **A formula never shows another result than the file did.** The file stores
  each formula's last result. After the load, `xlsx/result-check.ts` computes
  every formula from the stored results of the others and compares. One that
  differs, or that uses a function or syntax the app lacks, comes in as the
  stored value and is reported. A file without stored results (written by a
  program rather than a spreadsheet application) keeps its formulas. The check
  has a time budget; formulas past it are kept and reported as unchecked.
- **Types are kept.** The app reads text that looks like a number as one, so
  text such as `00123`, booleans and error values come in as a formula that is
  only that literal (`="00123"`, `=TRUE`, `=#N/A`; `xlsx/cell-input.ts`), and
  the export writes the plain typed cell again. A date stays a serial number
  with a date format, and text that reads as a date comes in without the date
  format of its cell, which would make it a number.
- **Dates typed into cells are written as dates**: a serial number in a cell
  with a date format (`typedSerial`), both by an export and by saving into the
  opened file.
- **Defined names** come in as those of the workbook
  (`src/core/interchange/xlsx/read/names.ts`), and formulas, rules and lists keep
  them. Those the format has for itself (`_xlnm.Print_Area`) are the settings they
  stand for. A name of a macro, another file or cells that are gone is left out;
  a formula with one is written out, or comes in as its result.
- **Tables and shared formulas** are written out: a
  part of a table (`Sales[Qty]`, or `[@Qty]` in the table itself) becomes the
  range it stands for, and a shared formula the formula of each cell. A range
  where a formula takes one value (`A:A*2`) becomes the cell it means there,
  unless it is in an array formula (see
  [dynamic-arrays-and-spilling.md](dynamic-arrays-and-spilling.md)).
- **Number format codes are shown as they are** (`xlsx/number-format.ts`):
  colors, conditions, sections, units, fractions, Japanese digits and gaps. A
  code a simple format says as well becomes that one; any other is kept with
  the cell and written back unchanged by an export. Only a code the app cannot
  read, such as one for the Hijri calendar, is shown in the nearest format and
  reported.
- **The filter comes before the check**, and the rows hidden by hand with it:
  the stored result of a `SUBTOTAL` counts the rows the file shows.
- **Looks are not repeated** when they equal the app's defaults, so an
  ordinary file does not fill the workbook with styles.
- **There is room to go on typing.** A file says how far its values reach, often
  a few rows. A sheet that is opened to be worked on gets empty cells up to the
  size of a new one, 100 rows by 26 columns, unless that makes more than 500,000
  cells (`giveRoom` in `src/app/commands/xlsx-open.ts`). Empty cells are not
  written, so they change nothing in the file. A file that is only compared stays
  as large as it says.

XLSX import is strictly bounded against decompression bombs and oversized
grids; see
[`../operations/security-threat-model.md`](../operations/security-threat-model.md)'s
"Opened `.xlsx` files" row for the exact controls (512 MiB per-entry
decompression ceiling, a bound on total materialized cells, any structural
failure aborting the whole import).

**Pivot tables** come in as the cells they fill. What each row and column of them
is about is kept beside the cells for `GETPIVOTDATA`
(`src/core/interchange/xlsx/read/pivots.ts`).

**Furigana and alternative text** are kept, though nothing on the sheet shows
them: `reading` of a cell's style and `alt` of an object. `PHONETIC` gives the
furigana, and a screen reader says the alternative text, which can be changed in the
settings of the object.

**What only the `.xlsx` file keeps** (`XLSX_FILE_ONLY` in
`src/core/interchange/xlsx/losses.ts`,
`src/core/interchange/xlsx/read/file-only.ts`) is no loss while the app saves into the
file: names of cell styles, replies to comments, the properties of the document and
sheets that are only a chart. It is listed when the workbook becomes another file:
converted to `.rsf` or exported.

**What the app does not show is said when the file is opened**
(`src/core/interchange/xlsx/read/left-out.ts`): controls that are a picture another
application drew (ActiveX), embedded files, worksheets from right to left or with
their formulas shown, and sheets that may not be added or renamed. None of it is read, and saving into the file keeps it.

**A picture placed in a cell** is the formula `=PICTURE("<id>","<text>")` in the app
(`src/core/formula/picture-value.ts`,
`src/core/interchange/xlsx/read/rich-values.ts`): its value is the text that describes
the picture, and formulas such as `INDEX` hand on the picture with it. In the file it
is a rich value of the cell, which the app writes for new ones, too.

**The parts of a form** (`src/core/interchange/xlsx/read/controls.ts`), such as buttons
and checkboxes, are objects with a `control`
(`src/core/workbook/sheet/controls.ts`). They are shown and printed as the file has
them and do nothing: what one would do is a macro, or in a cell it is tied to. They are
read from the shapes of the comments, where every application that writes controls has
them. Saving into the file leaves them alone and lists the ones that were changed.

### Saving into an `.xlsx` file

Unlike the export, which builds a new file from what the app knows, a save
(`src/core/interchange/xlsx/edit.ts`) changes the bytes the file was opened
with, so what the app does not show is still there: pivot tables, macros,
themes.

- **Only what changed.** The undo history says which cells to compare
  (`xlsx/edit-collect.ts`), so nothing is compared with a copy of the
  workbook. Each worksheet part is copied with those `<c>` elements replaced
  (`src/core/interchange/xlsx/patch/sheet.ts`). The archive keeps every other
  entry byte for byte (`src/core/interchange/xlsx/patch/zip.ts`).
- **Results follow.** The stored results of the formulas that read a changed
  cell are written again (`xlsx/changed-results.ts`), and those of the subtotals
  when rows are hidden or shown.
- **A look is a difference.** What the user changed about a cell's look
  (`xlsx/format-change.ts`) is applied to the format the cell has in the file,
  as a new format at the end of the list
  (`src/core/interchange/xlsx/patch/style.ts`). So the settings the app does not
  have (theme colors and fonts, the reading order, hidden formulas) stay, and no format
  another cell uses ever changes.
- **How a worksheet is shown** is compared with how it was when the file was
  opened (`SheetShown`): column widths, row heights, frozen panes, grid lines,
  and the tab's color (`src/core/interchange/xlsx/patch/sheet-head.ts`). The
  zoom is written when the user set it. The wrap button (off when a file is
  opened, whatever this browser does by default), the sort order and what
  only this browser is set to are not written, and not listed.
- **What a worksheet has beside its cells** is changed the same way
  (`src/core/interchange/xlsx/patch/features.ts`): a rule, a comment or a filter
  column the user did not touch keeps its own words, which can say more than the
  app knows.
  - Conditional formats (`src/core/interchange/xlsx/conditional/patch.ts`): each
    rule of the app is matched with the one of the file it was read from. New
    ones get the priority the app shows them with, and the later ones make room.
    A worksheet has two lists of them. Its own has the kinds of the first
    version of the format; the settings of later versions have a bar's direction
    and axis, some icons, and every rule that names another worksheet. A bar can
    be in both, tied by an id, and is one rule here.
  - Validations (`src/core/interchange/xlsx/patch/validations.ts`): matched the
    same way, so a rule that only lost some of its cells is still the file's.
    Where they overlap, the later one keeps the cells, as in the app. A list
    with a comma in one of its values is written twice: in the element later
    versions of the format have for it, and for applications without that as the
    values between commas.
  - Sparklines (`src/core/interchange/xlsx/sparkline/patch.ts`): the file has
    them in groups that share a look, in the settings of later versions of a
    worksheet. Those that are as the file has them stay in their group; the
    others leave it, and new ones get a group of their own.
  - Comments (`src/core/interchange/xlsx/patch/comments.ts`): an edited note
    keeps the runs its text still starts with, such as the author's name in
    bold.
  - Threads of comments (`src/core/interchange/xlsx/patch/threads.ts`): the app
    shows one as its messages, each after its author's name. An edited text is
    taken apart at the names the file knows, and each message goes back to the one
    it was, so untouched ones keep their element, and a changed one its author
    and time. A new line that starts with such a name is a reply; any other
    line belongs to the message above it. The thread's note, which older
    versions show, repeats the new text in the file's own words. A text that no
    longer starts with a name becomes a note, and is listed.
  - The filter (`src/core/interchange/xlsx/patch/filter.ts`) goes to the
    worksheet, or to a table when it covers one, with the rows it hides and the
    name the format reserves for its range.
  - The print area is a name of the workbook
    (`src/core/interchange/xlsx/patch/workbook.ts`). A lock keeps what the file
    allows on a protected worksheet, and one with a password is not taken off.
    Cells to fill in on such a worksheet
    (`src/core/interchange/xlsx/read/open-cells.ts`) are those with a format that
    says so and those of the ranges anyone can edit. The latter stay ranges in the
    file. The worksheet goes as far as these cells, and with whole columns to fill
    in 1,000 rows, since none can be added while it is locked.
  - How pages are made (`src/core/interchange/xlsx/sheet/page-setup.ts`): only the
    settings that are others now are written into the elements the file has, so the
    printer's own, and those the app does not have, stay. Of the places a page
    starts, the ones another application worked out are not a setting. The format has
    no number of rows for each page: such pages are written as the rows they start
    with. It takes 1,026 of those, and the save lists when there are more. The rows
    and columns repeated on every page are a name of the workbook.
  - Pictures, shapes, and charts
    (`src/core/interchange/xlsx/patch/object-list.ts`): the import notes where
    each object is in the drawing part, and the element there is changed in
    place (`src/core/interchange/xlsx/patch/drawing.ts` for what is where,
    `src/core/interchange/xlsx/patch/object.ts` for one object), so glows,
    gradients, and fonts stay. A group is taken apart and made again only when
    other objects are in it. Something that stands in for what the app cannot
    read can be moved, but its content is not changed.
  - Where a shape or a picture leads (`link`) is a relationship of the drawing, to an
    address or, without `TargetMode`, to a place in the file (`#Sheet1!A1`). The app
    writes a new one when the link changes, and when the place has moved. A link on a
    whole group is not read, and is listed.
  - The pictures of a header or footer
    (`src/core/interchange/xlsx/read/page-pictures.ts`) are shapes of a part of their
    own, one for each place that has the code `&G`. The page setup keeps them
    (`src/core/workbook/page-pictures.ts`).
  - A picture has the border the file gives it. Another form than a rectangle and
    another color are not drawn, and are listed (`pictureDetail`).
  - The shadow of a shape or a picture (`src/core/interchange/xlsx/shadow.ts`) is the
    one around it (`outerShdw`). One that is larger than the object or slanted is shown
    without that, and the other effects, such as a glow, are not shown. Both are
    listed, and stay in the file when the shadow changes.
  - The picture behind the cells is a relationship of the worksheet
    (`patchBackground` in `src/core/interchange/xlsx/patch/features.ts`). It is not
    printed and not in copied images, as in other spreadsheets.
  - A sheet that is only a chart is a worksheet without gridlines in the app, with
    the chart on it (`src/core/interchange/xlsx/patch/chart-sheet.ts`). It stays a
    chart sheet in the file, with the changes to its chart, its name, its place and
    its tab, until a cell or something beside the chart is added. The save lists
    that, and writes the sheet as a worksheet from then on.
  - A shape's figure has the name and the handles it has in the file
    (`src/core/workbook/shape/`), and one drawn freely keeps its paths as shares of
    its box (`src/core/interchange/xlsx/read/free-form.ts`). Figures, gradients,
    dashes and heads the app has only something near for are shown as that and
    listed (`shapeDetail`), as are solid bodies and warped letters. They
    stay in the file, until the setting they belong to changes.
  - The text of a shape (`src/core/interchange/xlsx/patch/shape-text.ts`): each
    character that stays keeps the properties it has in the file, also those the app
    does not have, and one typed over others takes theirs, on the screen
    (`src/core/workbook/sheet/object-text.ts`) as in the file. Paragraphs whose text
    does not change stay as they are, fields included.
  - A chart (`src/core/interchange/xlsx/chart/patch.ts`) keeps its part: the
    settings that changed are written into it, and its series are kept by their
    order. Bars that lie down or stand up, stacks and categories in the other
    order are changes to the plot and axes the file has
    (`src/core/interchange/xlsx/chart/arrange.ts`). In the format, bars that lie
    begin at the bottom, and in the app at the top, so `reverse` is the other
    way round for them. A series that becomes bars, a line or an area, or goes
    by the other value axis, moves to the plot for that
    (`src/core/interchange/xlsx/chart/plots.ts`), which is made when there is
    none, and a plot or axis nobody uses any more goes. Only a change between a
    round chart, a scatter chart or bars that lie and another type makes the
    plots and axes anew. Where points are (`xVal`) takes the place of the names
    of categories (`cat`) then, and the other way round. The limits, the number
    formats and the labels (`src/core/interchange/xlsx/chart/numbers.ts`) are
    changes to the axes and series that are there. What is linked to the format
    of the cells stays linked, until a format is set. The looks of a line
    (`src/core/interchange/xlsx/chart/lines.ts`) are changes to its outline and
    marks, which keep what the app does not have, such as arrows and shadows.
  - What a mark, a chart or a shape has in place of one color
    (`src/core/interchange/xlsx/drawn-fill.ts`) is a pattern of the format's drawings
    (`src/core/workbook/shape/fills.ts`), which are other ones than those of cells, or a
    gradient. A picture in a mark is not shown, and is listed.
  - The labels of the first series that has any are those of the chart in the app. A
    series with others has these as its own (`labels.own`).
  - The format says where an axis is by where it crosses the other one. When that one
    runs backwards, an axis that crosses it at zero is at the far side. In the app an
    axis is where `opposite` says, whichever way the other runs, so the import and the
    save turn one into the other (`isOpposite`, `crossesAtEnd` and `namesPlace` in
    `src/core/interchange/xlsx/chart/`). Bars of a chart whose categories cross the
    values elsewhere than at zero begin there in the format. In the app they begin at
    zero, which is listed.
  - What a chart leaves unsaid depends on the release that wrote the file: a line
    without `c:smooth` is a curve, one without `c:marker` has marks, an axis
    without `c:delete` is not shown and `c:plotVisOnly` holds, except in a file of
    the 2007 release (`isOfExcel2007` in
    `src/core/interchange/xlsx/read/features.ts`), which means the opposite.
  - The import takes a chart's cells as one range where the app reads the file's
    data from it. Otherwise each series keeps ranges of its own, and the values the
    file has stored only where the app cannot follow the cells. Of categories in
    groups the app shows the innermost names, and the groups stay in the file.
  - A scatter chart has two axes of numbers (`valAx`): the first one its plots name
    is the lower one, whatever its position (`axPos`) says. Whether a series has a
    line, marks or a curve is read from the series, since the style of the plot
    (`scatterStyle`) can say something else. Bars or lines beside points in one
    chart are not read, and neither is a second lower axis that is shown. They stay
    in the file and are listed as left out.
  - Trend lines and errors (`src/core/interchange/xlsx/chart/extras-patch.ts`),
    what joins lines, and the card and its texts are written anew only where the app
    would now write them otherwise than before: `merged`
    (`src/core/interchange/xlsx/chart/merge.ts`) compares the two element by element
    and attribute by attribute and puts the differences into what the file has, so a
    shadow, an arrow or a font the app does not have stays.
  - The size and the color of a chart's texts are read from those along its axes,
    since the ones set for the whole chart are often overridden there
    (`src/core/interchange/xlsx/chart/texts.ts`). Changed ones are written to all texts.
  - Surface charts, those of the newer kinds (`cx:chart`), and combinations of types
    that the app cannot draw together are shown as a stand-in or as something near,
    and are listed.
- **Charts follow their cells.** A chart part stores the values of the cells it
  shows. They are written again when the cells change
  (`src/core/interchange/xlsx/chart/cache.ts`), also in charts the app does not
  have, and when rows or columns are hidden or shown, since a chart that leaves
  out hidden cells has no values for them. The import goes by the cells, not by
  the stored values.
- **Days counted from 1904.** A workbook can count its days from 1904 (`date1904`),
  as files from old versions for the Mac do. The app counts from 1900, so a day
  is 1,462 higher here than in the file (`src/core/interchange/xlsx/days-1904.ts`,
  `src/core/interchange/xlsx/chart/days-1904.ts`): numbers in cells whose format
  shows the day, and what rules, data validation, filters and chart axes
  say about days, are moved on the way in and back out. Times of day and lengths of
  time are the same in both. Giving a number a date format, or taking it away,
  changes the number in the file, so that both show the same. A formula with a
  day written as a number in it is not changed and gives another day here. A day
  before 1904 has no number in such a file: it is saved as text, and listed.
- **Pivot tables are refreshed later.** The app does not compute the pivot
  tables of the file. When the cells one summarizes have another value, or are
  other cells, its cache gets `refreshOnLoad`, so that the application it belongs
  to computes it on opening the file
  (`src/core/interchange/xlsx/patch/pivot-sources.ts`). That setting stays in the
  file. It is not set when nothing in the source changed, nor when the source
  could not be summarized (a column without a name, no rows, a deleted source),
  since opening the file would then show an error.
- **Results follow.** Formulas that read a changed cell get their new stored
  result; a formula the app does not have keeps its stored one. The workbook
  asks to be calculated when it is opened (`fullCalcOnLoad`), and the list of
  formula cells (`calcChain.xml`) is taken out when a formula comes or goes,
  since it has to be exact and is made again when missing. Shared formulas are
  handed over or written out when their first cell changes; array formulas keep
  the cells they fill. `HYPERLINK` is written as a formula here, unlike in a new
  file: the file has formulas of its own, and copying or moving one must not
  end it.
- **What is not written** is counted by kind (`XLSX_EDIT_LOSSES`) and listed in
  a dialog before the file is written: a worksheet's folder, what the
  format has no way to say (a filter over part of a table, a choice with a comma
  in it, an object whose position is fixed), and cells whose meaning another part
  holds (a table's headings, a pivot table, a part of an array). The dialog
  offers to save everything as a new `.rsf` file. A kind that changes no cell is
  asked about once for each file.
- **Rows, columns and worksheets that changed places come first.** The undo
  history says how (`xlsx/history-places.ts`), as steps for each axis
  (`xlsx/axis-steps.ts`). `xlsx/rearrange.ts` rewrites every part that names
  cells or worksheets so that it names the same ones where they are now: the
  worksheet itself (`src/core/interchange/xlsx/move/sheet.ts`,
  `src/core/interchange/xlsx/move/cells.ts`), formulas everywhere
  (`xlsx/file-refs.ts`), names and the sheet list
  (`src/core/interchange/xlsx/move/book.ts`), tables, drawings, comments,
  charts, and pivot tables and their sources. The result is a package that
  differs from the file only by the move
  (`src/core/interchange/xlsx/patch/package.ts`), and the changed cells are
  written into that. Rows and columns added past the end are only new cells.
- **What follows a formula and what follows a range.** A formula's reference
  behaves as it does in the app, since both use the same rules
  (`src/core/formula/ref-scan.ts`). A range that belongs to a thing (merged
  cells, a rule, a print area) stays with its cells instead, and is split
  where they part.
- **Merged cells** are written as a difference too
  (`src/core/interchange/xlsx/write/merges.ts`): the file's `<mergeCells>` keeps
  the blocks nobody touched, in their order and spelling, also ones the app does
  not show (whole columns, or an overlap). See
  [../ui/merged-cells.md](../ui/merged-cells.md).
- **Links** keep the element the file has for them
  (`src/core/interchange/xlsx/write/links.ts`): a new place or note is written
  into it, another address gets a new element, and a relationship no link has
  any more is taken out, so that a removed address is not left in the file. A
  place named by a defined name is read as the cells it stands for. The format
  has room for 65,530 links on a worksheet, addresses of 2,079 characters and
  notes of 255; what is past that is listed. See
  [../ui/links-in-cells.md](../ui/links-in-cells.md).
- **Defined names** are written as a difference as well
  (`src/core/interchange/xlsx/patch/names.ts`): only the elements of names that
  were added, changed or deleted are, and the formulas that use them. A name that
  was deleted or renamed, but that a chart, a control, a pivot table or a formula
  the app shows only the result of still uses, stays in the file
  (`src/core/interchange/xlsx/patch/name-uses.ts`), and this is listed. So is a
  name whose definition other applications cannot read: it is not written, and
  formulas with it are saved as their results.
- **Tables** of the file keep their part and move with their rows and columns
  (`src/core/interchange/xlsx/move/table.ts`). One the user made larger or
  smaller, moved or took away is changed there too (`xlsx/table-moves.ts`), and
  every formula that names it or its columns follows (`xlsx/file-refs.ts`). New
  tables get parts of their own (`src/core/interchange/xlsx/patch/tables.ts`),
  under names no other table or defined name has. A look the file has a style
  for goes by that style's name; another one is added to the styles part. A
  column goes by the text of its header, so typing another header renames it,
  and header cells are written as texts. See [../ui/tables.md](../ui/tables.md).
- **Hidden rows and columns** are written where hiding changed
  (`xlsx/hidden-change.ts`), and a filter's rows where it was applied again. A
  row the file hides because of its filter counts as the filter's in the app, so
  clearing the filter shows it in the file too. The file does not say which rows
  those are: a row that a list of chosen values allows was hidden by hand, and
  other criteria that do not account for a hidden row are reported. A row or column of height or
  width 0 is a hidden one and gets its size back when it is shown. A worksheet
  the file marks as hidden for good ("very hidden") stays so until it is shown.
  See
  [../ui/hidden-rows-columns-and-sheets.md](../ui/hidden-rows-columns-and-sheets.md).
- **Groups of rows and columns** are, in the file, a level for each line and a
  mark on the line next to a folded group (`xlsx/outline.ts`). When a group, what
  is folded or the place of the buttons changed, or lines came into a group, the
  levels and marks of the sheet's rows or columns are written; those that are
  the same stay as they are. Where two groups end together, the mark is the outer
  one's: that the inner one stays folded in a folded one is not kept there.
- **What stands in the way of any write** (`XLSX_EDIT_BLOCKS`): a change that
  takes apart what the format keeps in one piece, such as merged cells, a fixed
  array, a table whose columns come from a query, or a pivot table. The dialog
  names the place, and only offers the `.rsf` file.
- **A file that cannot be changed this way** opens as a new `.rsf` tab instead,
  and is never written: a signed one, and an archive that is damaged,
  encrypted, or too large for the plain ZIP format.

The tab has no version history, which is kept in an `.rsf` file, and it cannot be
given a password. **File > This File > Convert to RSF…** opens what it holds as a new `.rsf`
tab.

### Password-protected `.xlsx` files

A file with a password to open is a compound file ([MS-CFB]) with the whole
workbook, itself an `.xlsx` file, encrypted in it ([MS-OFFCRYPTO]). The code is in
`src/core/interchange/xlsx/encrypted/`, and `src/app/commands/xlsx-open.ts` asks for
the password. Everything after that is the same as for any other `.xlsx` file: the
import, the editing and the save work on the workbook inside.

- **Two kinds are read.** The newer one ("agile", from Excel 2010 on) has a random
  key for the workbook, which the password encrypts, and a signature. The older one
  ("standard", from Excel 2007 and LibreOffice) makes the key from the password alone
  and has no signature.
- **A save keeps the file's own way**: the same key, cipher, number of rounds and
  other ways to the key (a certificate), with a new salt and signature each time, and
  the other streams of the compound file as they are. A file of the older kind is
  saved as one of the newer kind (AES with 256 bits, 100,000 rounds of SHA-512) with
  the same password, because the older one shows which parts of a workbook repeat.
- **The password is not kept.** The tab holds the workbook's key in memory while it is
  open (`XlsxLink.encryption`), as an encrypted `.rsf` tab does.
- **The hashes are written in TypeScript** (`hash.ts`), since WebCrypto answers each of
  100,000 rounds through a promise. AES and the signature go through WebCrypto. It
  has only CBC with padding, so `cipher.ts` adds or takes off a block, and undoes the
  chaining for the older kind.
- **One password is tried without asking**, the one Excel tries too: some files with a
  protected sheet list are encrypted with it. The user is not told of a password then.
- **An `.rsf` file made of such a file has no password.** The dialogs that lead to one
  say so.

A wrong password and a damaged file are told apart, unlike in an `.rsf` file, since
the format has a test of the password of its own.

## What exports

### CSV and TSV

**File > Export > Export as TSV…** is the same export with the delimiter fixed
to a tab and the file named `.tsv`; a TSV file can be exported as CSV and the
other way round.

**File > Export > Export as CSV…** writes the computed values back out to plain
CSV. A CSV file holds exactly one sheet, so when the workbook has more
than one worksheet, a dialog asks which worksheet to export before
anything else — the export never silently takes the active worksheet. The
export options dialog doubles as the explicit confirmation; nothing is
written until **Export CSV** is pressed:

- **Encoding:** UTF-8, Shift_JIS / CP932, EUC-JP, or UTF-16 (little-endian).
- **BOM:** include or omit (UTF-8 only; disabled, with an explanation, for
  the other encodings, of which UTF-16 always gets one).
- **Delimiter:** keep the workbook's own delimiter (default), or override
  with comma, semicolon, or tab.
- **Quoting:** quote a field only when required (default), or always quote
  every field.
- **Line endings:** CRLF, LF, or CR, applied exactly to every record.

CSV export is explicitly **lossy**: formulas are exported as their
calculated display values, not expressions, and RSF-only data — formulas
and dependency information, the other worksheets, structure beyond the
exported grid, column widths, filters, document metadata, and font
preferences — is not preserved. The export flow never mutates the source
`.rsf` document and never marks it saved; cancellation and errors leave
everything untouched.

### JSON

**File > Export > Export as JSON…** (`src/core/interchange/json-export.ts`) writes the active
worksheet's calculated values back out as a JSON array of objects, using
the first row as field names; a multi-worksheet workbook is asked which
worksheet to export, exactly like Export as CSV. Like CSV export, this is
a single-table, values-only export — no formulas, and (unlike XLSX) no
native way to hold more than one worksheet in one file. Cell text becomes
a JSON number or boolean only for a canonical numeric form or exactly
`"TRUE"`/`"FALSE"`; every other value round-trips as a JSON string. From a
JSONL file, the records are its lines as they are, so every value keeps its
type and notation. The other way, a JSON array opened as a table exports its
objects to JSONL as they are, each on one line.

### JSON Lines

**File > Export > Export as JSONL…** (`src/core/interchange/jsonl-export.ts`)
writes the same records one to a line. It differs from the JSON export in what
a JSONL file opened as a table shows: a cell holding a JSON object or array is
written as one, and `true`/`false` in small letters are booleans too. Rows
with no value, and columns with neither a name nor a value, are left out.

### XLSX

**File > Export > Export as XLSX…** writes a `.xlsx` (Office Open XML) ZIP
archive (`src/core/interchange/xlsx/export.ts`; one module per
part in `src/core/interchange/xlsx/write/`). XLSX natively holds multiple
worksheets, so a whole workbook exports in one file with no per-sheet choice.
The rows are written and compressed by the Rust core (`wasm/src/xlsx_write.rs`
through `src/core/interchange/xlsx/write/sheet-core.ts`), or by
`src/core/interchange/xlsx/write/sheet.ts` without WebAssembly; the XML is the
same from both.

- **A workbook** is written with its formulas and their results, number
  formats, styles, sizes, frozen panes, filters, conditional formatting, data
  validation, comments, pictures, shapes, charts and sparklines. The dialog can write the
  results instead of the formulas. A formula the format or other applications
  do not have becomes its value, and so does one naming a function that
  connects to a server or starts a program there
  (`src/core/interchange/xlsx/write/formula.ts`): it is only text here, but
  would act when that application opens the file. `HYPERLINK` acts on a press
  only, but another application may follow what this one does not. Its cell gets
  the value and, when the app follows the address, a link that stays as it is
  (`src/core/workbook/formula-links.ts`).
  The file asks the application that opens it
  to calculate once (`fullCalcOnLoad`).
- **A CSV file** is written as one worksheet of values. A cell is a number
  only when its text is the canonical form of one (`1.0` and `007` stay
  text), so no visible character changes.
- **Markdown, JSON, YAML and text worksheets** are written with one line in
  each cell.
- What the format cannot hold is counted (`XLSX_EXPORT_LOSSES`) and listed
  after the file is written. Version history, folders, a sorted view and row
  bands exist only in the app; the dialog says so beforehand.
- Timestamps are fixed to the DOS epoch, so the same input always produces
  the same bytes. The cells and shared strings are compressed as they are
  written (`wasm/src/deflate.rs`); other large parts in pieces with the browser's
  `CompressionStream` where it has one, else in one go by the WASM codec.

The export flow never mutates the source document and never marks it saved.
Import and export share the meaning of a cell (`xlsx/cell-input.ts`), so a
workbook written and read back is the same workbook apart from what the list
names (`tests/core/interchange/xlsx/round-trip.test.ts`).

## Converting what is in front

**Sheet > Convert to Another Format** (`src/app/commands/convert.ts`) opens the sheet
in front as a spreadsheet, CSV, TSV, JSON, JSON Lines, YAML or a Markdown table, in
a new tab that is in no file yet; the original is not changed. What is converted:

- a table or a sheet of cells: the values it shows, without the empty rows and
  columns at its end;
- a JSON or YAML text, or a table of JSON records: its records, each number as it is
  written;
- a Markdown text: its first table, with a notice when it has more.

To a spreadsheet, a code that a cell would show as another number (`007`, `1e3`, 16
digits or more) stays the text it is (`tableInput`). Saving a CSV file as a
spreadsheet and adding it as a sheet do the same. To a format the sheet has already, and for a plain text, the
command is off and says why. A JSON or YAML text that holds a table has **To Table…** (`convert.table`) on
its toolbar and first in the submenu, which lists the table formats and, for a text that can be
edited, Edit as Table; it takes no room over the text (D-121).

## Unrepresentable-character handling on export

Every exported CSV value is validated against the chosen encoding in a
time-sliced scan behind the progress indicator. If characters cannot be
represented, a dialog lists the affected cells and the export is
**cancelled by default**; only after explicit confirmation does it
continue, writing those characters as numeric character references (e.g.
`&#128512;`), which is then reported per cell. This is the same
cancel-by-default / NCR-on-confirm pattern used for a lossy encoding
conversion when saving a CSV with options — see
[csv-preservation-guarantee.md](csv-preservation-guarantee.md).

## Version history is not import/export

Recording and restoring a file's own past states (**File > This File > File Version
History…**) is a different feature from any of the above — it operates
entirely inside one `.rsf` container and has no bearing on CSV/JSON/XLSX
import or export. See
[version-history-and-snapshots.md](version-history-and-snapshots.md).
