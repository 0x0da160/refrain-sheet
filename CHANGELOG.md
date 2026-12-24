# Changelog

All notable user-visible changes to Refrain Sheet are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/) (see README
§ "Versioning policy").

## Maintaining this file

Add an entry under **Unreleased** as part of any pull request that changes
user-visible behavior (bug fixes, features, performance, or other changes a
user would notice). Purely internal changes (CI, tests, refactors, tooling,
repository-meta issues with no user-visible effect) do not need an entry.

Releases file those entries automatically: `npm run release` (and therefore
the **Manual release recovery** workflow, which runs it) moves everything
under `Unreleased` into a new `## [X.Y.Z] - date` section inside the release
commit itself, leaving a fresh, empty `Unreleased` above it
(`scripts/release/changelog.mjs`). A release that only contained internal changes
has nothing to file and gets no section. If a release was ever cut without
that step, run the **Release docs** workflow by hand: it files the pending
entries under the current, already-tagged version and opens a pull request.

This file keeps only the current minor series. The release commit that
starts a new minor series moves the previous series' sections, unchanged,
into `docs/changelog/<MAJOR.MINOR>.md` (see "Older versions" at the end);
`node scripts/release/changelog.mjs archive` does the same by hand. The archived sections from 0.7.30 to 0.8.7
were cut after the fact, from the `Unreleased` section as it stood at each
release tag, and earlier ones were reconstructed from the merged pull
request and tag history — a best-effort backfill rather than something
written at release time.

CI enforces the per-pull-request half: a pull request that changes `src/` or
`wasm/src/` fails unless it also changes this file. Because "touched `src/`"
is only an approximation of "a user would notice", the gate can be waived —
put `Changelog: not-needed` in the pull request description when the change
really is internal, rather than inventing an entry to satisfy it.

## [Unreleased]

### Added

- Cells can be merged: several cells are shown as one, on screen, in print and in Copy as Image. Merge and unmerge them with Format > Alignment & Merging. Before a merge would delete values, the app asks. The merged cells of an .xlsx file are now shown when the file is opened, and changes to them are saved into it, exported to new .xlsx files and kept in .rsf files. An .rsf file with merged cells opens in earlier versions with the cells side by side.
- Rows, columns and sheets can be hidden. Hide rows and columns with View > Hidden Rows & Columns or from the menu of a row number or column letter, and sheets with Sheet > Hide Sheet. A double line with a button marks where rows or columns are missing, and the button shows them again. Print and Copy as Image leave them out. What is hidden in an .xlsx file now stays hidden when the file is opened, and changes to it are saved into the file, exported to new .xlsx files and kept in .rsf files. Earlier versions show everything that is hidden in an .rsf file.
- Cells can have links, to a web or mail address or to cells in the same file. Set one with Insert > Cell Link > Set Link… or from a cell's right-click menu. A small bar beside the selected cell shows where its link leads and opens, edits or removes it. The links of an .xlsx file now work when the file is opened, and changes to them are saved into it, exported to new .xlsx files and kept in .rsf files. Links that could run something, or that lead to files on a device or network, are shown but not opened. Earlier versions show only the text of links in an .rsf file.
- The tables of an .xlsx file now look like tables when the file is opened, on screen, in print and in Copy as Image: headers, banded rows and columns, totals and the lines around them, in the standard table styles and those a file defines itself. The bands stay in turns when rows are filtered, sorted or hidden. Tables follow inserted, deleted and moved rows and columns, are exported to new .xlsx files and kept in .rsf files. Earlier versions show the cells of tables in an .rsf file with only their own formatting.
- You can make tables of your own with Insert > Table…. It takes the filled cells around the selected one, or the cells you select, and offers four looks in nine colors, with a sample. The same command changes or removes a table, also one from an .xlsx file. Values and cell formatting stay as they are.
- `SUBTOTAL` counts only the rows on screen: `=SUBTOTAL(9, B2:B20)` adds up the rows a filter leaves, and with 109 instead of 9 also leaves out rows you hid. It has the calculations 1 to 11 and 101 to 111, and is updated when you filter, hide or show rows. The totals rows of tables in .xlsx files use it, so they are now live formulas instead of fixed values, and so are formulas that name a column of their own table, such as `[@Qty]`. `PRODUCT`, `VAR.S` and `VAR.P` are new as well.
- 140 more functions, among them `FIND`, `SEARCH`, `VALUE`, `INT`, `CEILING`, `RAND`, `ISNUMBER`, `ISBLANK`, `IFNA`, `HLOOKUP`, `XMATCH`, `CHOOSE`, `MAXIFS`, `LARGE`, `PERCENTILE.INC`, `WEEKDAY`, `NETWORKDAYS`, `TRANSPOSE`, `SORTBY`, `VSTACK`, `PMT`, `IRR` and `AGGREGATE`; Help > Formula and Function Help lists them all. Formulas in .xlsx files that use them are now live instead of fixed values. Given a range, a new function that takes one value is worked out for each cell, so `=FILTER(A1:A9, ISNUMBER(SEARCH("x", A1:A9)))` keeps the cells that contain x.
- Calculations over whole ranges: operators, `IF`, `IFS`, `SWITCH`, `CHOOSE` and every function that takes one value are now worked out for each cell of a range. `=A1:A9*B1:B9` fills nine cells, `=SUMPRODUCT((A1:A9="x")*(B1:B9>10)*C1:C9)` adds up the rows that meet both conditions, and `=AVERAGE(IF(A1:A9="x", B1:B9))` averages them. Such formulas showed `#VALUE!` before, and in .xlsx files they are now live instead of fixed values.
- Arrays can be written out in formulas: `=SUM(LARGE(A1:A9, {1,2,3}))` adds up the three largest values, and `=VLOOKUP(A1, {1,"low";2,"high"}, 2, FALSE)` needs no table in cells. `SORT` takes several columns as an array, such as `{2,1}`.
- Number formats of .xlsx files are now shown as the file has them: negative numbers in red or in parentheses, units such as `1,980円` or `1,235千円`, currency signs at the left edge of the cell, fractions, scientific notation, leading zeros, postal codes, colors and texts that depend on the value, seconds with decimals, dates in other languages, 元年 and Japanese digits. Before, they were shown in a similar format or without one. They are printed, copied as an image, exported to new .xlsx files and kept in .rsf files. Earlier versions show the similar format.
- Format > Number Format… takes format codes of your own: choose Custom code, start from an example or type one, such as `#,##0;[Red]-#,##0`, and see in the preview how positive numbers, negative numbers and zero look. `TEXT` reads the same codes.
- `HYPERLINK` makes a link with a formula: `=HYPERLINK("https://example.com/?id="&A2, "Open")` leads to a web page, `mailto:` to a mail address and `"#Sheet2!A1"` to a cell of the same file. Select the cell to see where it leads and to follow it. Such formulas of .xlsx files now work instead of becoming fixed values, and are saved into them as formulas. Export as XLSX writes the text with a link that stays as it is.
- Charts can have horizontal bars, areas and doughnuts, with the series stacked on top of each other or shown as shares of 100%, the categories in reverse order, and the legend at the top or left. Choose them in the chart's settings. Such charts of .xlsx files now look as in the file; before, stacked bars stood side by side, horizontal bars stood upright, and areas were lines. Changes to these settings are saved into the .xlsx file and keep the rest of the chart.
- Charts can combine bars, lines and areas, have a second value axis at the right for some of the series, and show cells from several places or sheets. Give the ranges with commas in the chart's settings, such as `A1:A5,D1:D5`, and choose the type and the axis of each series there. Such charts of .xlsx files now look as in the file and follow their cells; before, all series had one type and one axis, and values from several places stayed as they were when the file was opened. Changes to these settings are saved into the .xlsx file and keep the rest of the chart.
- The axes of charts can have a lowest and highest value, an interval and a number format, and their numbers, names and grid lines can be hidden. Values shown in a chart can include the name of the series or category, the value and, in pies and doughnuts, the share, for all series or some of them. Choose these in the chart's settings. Such charts of .xlsx files now look as in the file, and changes to these settings are saved into it and keep the rest of the chart.
- The lines of charts can be curves, dashed or dotted, of any width up to 20 points, or left out so that only the marks show, and the marks can have nine shapes or none. Choose these for each line in the chart's settings. Such charts of .xlsx files now look as in the file, and changes to these settings are saved into it and keep the rest of the chart.
- Scatter charts: points at places that go by the numbers of both axes. Choose Scatter as the type in the chart's settings; the first column of the range, or the first of several ranges, then has the values of the horizontal axis. Both axes can have limits, an interval, a number format and grid lines, each series can have cells of its own for its horizontal values, a line or curve through its points and a second vertical axis. Scatter charts of .xlsx files are now shown when the file is opened; before, they were left out. Trend lines and error bars are not drawn but stay in the file, and the list of what could not be kept now names charts that have some. Changes to them are saved into the file and keep the rest of the chart, and they are exported to new .xlsx files and kept in .rsf files. Earlier versions show them as line charts in an .rsf file.
- Charts can leave out the cells in hidden rows and columns, also those a filter hides, and follow when you hide or show some. Turn it on with "Leave out cells in hidden rows and columns" in the chart's settings. Charts of .xlsx files now do so when the file says it, as nearly all of them do; before, they showed the hidden cells too, or stayed as they were when the file was opened. Earlier versions show the hidden cells of such charts in an .rsf file.
- `XLOOKUP` can look for the next smaller or larger value when there is no exact match (`match_mode` -1 and 1).
- Saving into an .xlsx file now also keeps new, changed, moved and removed tables. Typing another header also renames the column in the formulas of the file. The format needs a different text in every header, so one that is blank or the same as another is saved with a name of its own, and the list shown before saving says so.
- Saving into an .xlsx file now also keeps cell formatting (fonts, colors, borders, number formats, alignment), text with parts of its own font, column widths, row heights, frozen panes, grid lines, the zoom you set and sheet tab colors. Only the formatting you change is written, so settings Refrain Sheet does not have, such as strikethrough or theme fonts, stay in the file.
- Saving into an .xlsx file now also keeps rows and columns that were inserted, deleted or moved, and sheets that were added, duplicated, deleted, moved or renamed. Everything in the file that refers to cells follows them: formulas, names, merged cells, tables, filters, validation and formatting rules, print areas, hyperlinks, comments, pictures, charts and the data of pivot tables. Changes that would split an array formula, a pivot table or a table that loads its data from elsewhere still cannot be saved, and the list shown before saving says where they are.
- Saving into an .xlsx file now also keeps changes to comments, filters, data validation, conditional formatting, print areas and sheet locks. Rules, comments and filters you do not touch stay exactly as the file has them, including settings Refrain Sheet does not have, such as input messages. A comment thread becomes a single note when you edit it, and a sheet protected with a password stays protected.
- Saving into an .xlsx file now also keeps changes to pictures, shapes and charts: those you add, copy, delete, move, resize, rotate, flip, group or put in another order, and changes to their colors, lines, text and pictures and to a chart's type, cells, titles, legend, labels and colors. Everything else about them stays as the file has it, such as shadows, gradients, fonts, trend lines and axis settings. The few changes the format has no place for, such as Fix Position, are listed before saving.
- The formula bar points out results that are easy to misread. For a formula such as `=SUM(A1:A9)`, it says how many numbers in the range are left out because they are stored as text, and can make them numbers. For `VLOOKUP`, `HLOOKUP` and `MATCH` without their last argument, it says that they search for an approximate match. For numbers that do not look as you typed them, such as `00123` or a number of 17 digits or more, it brings back what you typed, for the cell or its whole column, as does a button in the notice after typing or pasting one. Results stay the same unless you choose a change. With nothing after the last comma, as in `=VLOOKUP(A1, B1:C9, 2,)` or `=MATCH(A1, B1:B9,)`, these functions now find exact matches only, as in other spreadsheets.
- You can see what type a value has. The end of the formula bar names the type of the selected cell: number, date, time, text, true/false or error. Click it for what that type is good for, with the day of the week for a date. Text that looks like a number or a date, such as `1,234` or `2026/12/24` from a CSV file, has a small apostrophe at the corner of its cell, and the formula bar makes the cell, or all such cells of the column, numbers or dates, or keeps them as text without the mark. Digits kept as text show as `'00123` in the formula bar now, as you would type them, instead of `="00123"`. View > Grid Look > Color by Type gives every cell the color and the icon of its type, and each column header the icon of the type most of its values have, with a + when there are others; point at the header to count them. The colors change only the view, and hide the cells' own fill and text colors until you turn them off.
- While you type a date without a year, such as `12/24`, a line at the cell offers this year, next year and last year, each with its day of the week. Press one to take it, or choose it with Alt+↓ and press Enter. Enter alone takes this year, as before. A date in another year shows its year in the cell. For a cell that shows no year, the end of the formula bar names it, and changes the year afterwards.

### Changed

- Charts write numbers as the cells they show, such as `¥1,000` or `25%`, and dates in the first column or row are the names of the categories. Before, numbers had no format, and dates were a series of their own.
- Sums, counts and averages now treat cells the way other spreadsheets do, so results can change in files you already have:
  - `SUM`, `AVERAGE`, `COUNT`, `MIN`, `MAX`, `MEDIAN` and similar functions take only the numbers in cells and in arrays. `TRUE` and `FALSE` there no longer count as 1 and 0, and a single cell with text is passed over like one in a range; before, `=SUM(A1)` showed `#VALUE!` for it. To count the cells that meet a condition, write `=SUM(--(A1:A9>3))` or `=COUNTIF(A1:A9, ">3")`.
  - `SUMPRODUCT` takes `TRUE` as 0. Write a condition as `=SUMPRODUCT(--(A1:A9="x"), B1:B9)` or `=SUMPRODUCT((A1:A9="x")*B1:B9)`.
  - `COUNT`, and `COUNTIF`, `SUMIF` and the other functions with criteria, no longer stop at an error in the range. `=COUNTIF(A1:A9, "#N/A")` counts the cells with that error.
  - In criteria, `TRUE` no longer matches 1, `"*"` counts only text, 5 also matches the text 5, `"="` leaves out empty texts, and a blank cell given as the criterion means 0.
  - `IF`, `AND`, `OR` and `NOT` read the texts `TRUE` and `FALSE`; before, they showed `#VALUE!`.
- Comparisons in formulas now work the way other spreadsheets do, so results can change in files you already have:
  - `=`, `<`, `>` and the others ignore the case of letters: `="apple"="Apple"` is `TRUE`. Use `EXACT` to tell them apart. `SORT` ignores it too.
  - Numbers are compared to 15 digits, so `=0.1+0.2=0.3` is `TRUE`.
  - `<` and `>` between a number and text no longer show `#VALUE!`: numbers come before text, and text before `FALSE` and `TRUE`. A text is never equal to a number: `="5"=5` is `FALSE`.
- Results are shown and joined to text with 15 digits: `=0.1+0.2` shows 0.3 and no longer 0.30000000000000004. Very large and very small numbers are written as `1E+21` and no longer `1e+21`. Calculations, Paste Values and the export as CSV keep every digit, and whole numbers are shown in full up to 2^53, which has 16 digits.
- A formula that gives a blank cell shows 0, such as `=A1` with nothing in A1. Before, it showed nothing. To show nothing, write `=IF(A1="", "", A1)`.
- `=0.1+0.2-0.3` and similar sums whose result should be 0 are now exactly 0, and no longer a number such as 5.6E-17.
- Dates and times you type, paste or fill into cells are now dates: `SUM`, `MAX`, `COUNT`, charts and every other function count them, and they are saved into .xlsx files as dates instead of text. They keep the look you typed, in a number format the cell gets with them, and one undo takes both back. Dates stay text in cells that have another number format, in imported CSV files and in files you already have; give those cells a date format, or type the dates again, to have them counted. A date in a cell with a date format is a number for text functions and lookups too, as in other spreadsheets: `="Due: "&A1` joins its serial number, so write `="Due: "&TEXT(A1, "yyyy-mm-dd")`, and look it up with `DATE(2026,12,24)` instead of `"2026-12-24"`.
- Numbers are taken as people write them: `1,234`, `12%`, `¥1,000` and full-width digits you type, or paste from another app, are numbers that `SUM` and the other functions count, and they keep their look. `12/24` and `12月24日` are that day of this year, and `true` and `false` are truth values. In a cell formatted as a percentage, 12 is 12%, and editing it starts with `12%`. Before, all of these were text, or 1200% in the last case. Numbers with hyphens, such as `1-2`, stay text, so that house and part numbers do not turn into dates, and so do list numbers such as `(1)`. Type an apostrophe first to keep other text as it is: `'00123` or `'1/2`. Cells in CSV files and in files you already have do not change.
- Copying, filling, moving and inserting cells brings their number format to cells without one, so a copied 12% shows 12% and no longer 0.12.
- Paste Values keeps text as text: a copied `00123` no longer turns into 123.
- A formula whose result is a date or a time, such as `=TODAY()`, `=A1+7`, `=EDATE(A1,1)` or `=MAX(A1:A9)`, now shows it as one when you enter it into a cell without a number format; before, it showed a number such as `46380`. A sum of times counts on past 24 hours (`28:30`).
- A date format now also applies to text with a time of day, such as `2026-12-24 10:30`, and to times. Before, such text stayed as it was written.
- Dates, times and numbers written as text can be used in calculations. With `2026-12-24` in A1, `=A1+7`, `=YEAR(A1)` and `=A1<TODAY()` work without `DATEVALUE`, and so do `="1,234"+1` and `=COUNTIF(A1:A9, ">=2026-12-01")`. Before, the first ones showed `#VALUE!`, and a date in a criterion matched only text written the same way.
- In formulas, `SORT` also takes 1 and -1 for the order, `TEXT` leaves text that is not a number as it is, wildcards in lookups match only text, and `TRUE()` and `FALSE()` can be written with parentheses.

### Fixed

- Formulas that fill several cells can read the cells that other such formulas fill: `=SORT(A2:A20)` sorts what a `FILTER` in A2 gives, and `=A1:F1*1.05` can be filled down, each row going on from the one above it. Before, these cells counted as blank there, and only the first one was read.
- Long chains of formulas, such as a balance carried down over thousands of rows, are worked out whichever cell is needed first. Before, going straight to the end of such a list could show errors, or wrong results where `IFERROR` or a similar function hid them.
- `INDEX` can take a cell from the column its formula is in, such as `=INDEX(A:A, ROW()-1)+B5` for a balance in column A. Before, it showed `#CYCLE!`.
- `FILTER` with one condition works for a source of one row, such as a table with a single row. Before, it showed `#VALUE!`.
- Sorting, the figures in the status bar and SQL queries now use the numbers in cells however their number format shows them. Before, a column shown as `1,234` was sorted as text, and its sum was missing or wrong.
- Numbers shown with decimals are rounded from the digits you see: 1.005 with two decimals is 1.01, as `ROUND` gives, and no longer 1.00.
- Rows and columns can be inserted above or beside a formula that fills several cells and reads the rows it stands in. The insertion was refused before.
- `ROUNDDOWN` and `ROUNDUP` no longer change a number that already has as many decimals as asked for: `=ROUNDDOWN(4.35, 2)` is 4.35 and not 4.34.
- The auto-complete list for functions also finds names with digits, such as `LOG10`.
- Conditions over a range inside another function, such as `=OR(A1:A9>5)`, are saved to .xlsx files so that other applications check every cell and not only one.
- Turning on a filter or reapplying it no longer takes the subtotals under a list for data of the list.
- The list shown after opening an .xlsx file no longer counts a formula without a stored result twice.
- Text with a line break typed into an .xlsx file is shown on several lines in other applications too.
- Undoing the deletion of rows or columns now also brings back the formatting and comments of their cells. Before, only the values and formulas came back.
- Undoing the deletion of more than about 100,000 rows at once now works. Before, it failed, and the rows stayed deleted.
- When a change in an .xlsx file makes formulas refer to themselves, saving no longer leaves their old results in the file.
- Saving changed cells into an .xlsx file also updates the values stored with the charts that show them. Before, the file kept the old values, and the chart no longer followed its cells when the file was opened again.
- A chart in an .xlsx file follows its cells also when the values stored with it are out of date, and when its only series has a name that is in no cell.
- Shapes rotated inside a group of an .xlsx file have the size they have in the file, and colors in files of the strict variant of the format no longer come in as black.

## [0.12.3] - 2026-12-23

### Added

- An .xlsx file can be edited and saved in place. Saving writes the values and formulas of the cells you changed, and the results that follow from them, into the file and keeps everything else in it as it was, including what Refrain Sheet does not show, such as merged cells, tables, pivot tables, hyperlinks and macros.
- Before a save would leave a change out of an .xlsx file, such as formatting, comments or an inserted row, a list shows which ones, and you can save everything as a new .rsf file instead. While rows, columns or worksheets of the file are inserted, deleted, moved or renamed, nothing can be saved into the .xlsx file, and a message says so when it happens.

### Changed

- Opening an .xlsx file no longer makes a new .rsf spreadsheet of it: the tab keeps the file's name, and Save writes to that file. To get an .rsf spreadsheet, use File > This File > Convert to RSF…. A file that counts dates from 1904 or carries a digital signature still opens as a new .rsf spreadsheet.
- Every screen is now built from one set of parts, so buttons, fields, search boxes, lists, tabs, cards and messages have the same size, shape and states in every menu, dialog, panel and small window, in light and dark, with a mouse and by touch.
- Hints look and behave the same everywhere. The ones on cells, panels and dialogs used to be the browser's own; now they appear in the app's style, are read by screen readers, and close with any key.
- Each kind of file has one icon in every place: the menus for new files, exports and conversions, the file and sheet tabs, the home screen, Add Sheet and Reopen As.
- On a phone, a dialog with three buttons keeps the two that cancel and confirm side by side, instead of squeezing all three into two-line labels.
- In English, the words on buttons and choices follow one capitalization (Add Condition, Add Sort Level, CSV sheet).

### Removed

- **Use the previous look** in File > Settings… > General. The app has one look.

### Fixed

- Undo and redo of a paste, a fill or another change to several cells no longer change the wrong worksheet after you switch to another one.
- An array formula in an .xlsx file whose results reach past the other cells of its worksheet no longer loses the last of them.
- SORT in descending order, and SORT by more than one column, are written to .xlsx files so that other applications can read them, and descending order is read from them.
- A file from Google Drive that cannot be opened no longer makes the tab shown before it save over that file.
- Customize Status Bar no longer cuts off where an item is shown ("Show in the").
- In high-contrast mode and in dark themes, the focus ring, disabled controls and pressed buttons look the same on every control.

## [0.12.2] - 2026-12-23

### Added

- JSONL files (`.jsonl` and `.ndjson`, one JSON object on each line) open as a table: the keys are in row 1, and each line is a row. Saving rewrites only the values you edited and keeps every other byte of the file. Numbers, true/false and nested JSON keep their type, and Refrain Sheet asks before it saves one of them as text. The keys cannot be edited, and a file with a line that is not one JSON object opens as text. File and the home screen have New JSONL, and File > Export has Export as JSONL.
- TSV is now in the menus: File and the home screen have New TSV, and File > Export has Export as TSV. A CSV file can be exported as TSV, and a TSV file as CSV. A new TSV file is separated by tabs and saved as `.tsv`, and the status bar says TSV for a tab-separated file.
- UTF-16 files (little- and big-endian, with or without a BOM) open without garbled text, as CSV and TSV tables and as text, Markdown, JSON and YAML. Saving keeps every byte you did not edit, as with the other encodings, and Save with Options, Export as CSV, routines and check sheets offer UTF-16 too.

## [0.12.1] - 2026-12-22

### Changed

- Large .xlsx files open in about half the time and use less than half the memory, and the window no longer freezes for a second while one opens.
- Export as XLSX… takes about a third of the time for a large workbook or CSV file, and uses less than half the memory for a workbook. The files hold the same content and are up to about 13% larger.
- When a sheet is exported as XLSX, a formula with a function that connects to a server or starts a program in other applications is written as its calculated value. The list shown after the export says so.

### Fixed

- Markdown, JSON, YAML and .xlsx files built to take very long to read no longer freeze the window. JSON or YAML with a very long line is shown without colors on that line, YAML nested more than 500 levels deep is shown but not checked, and a JSON file whose table would have too many cells is refused with the reason.
- A regular expression that takes very long to match no longer freezes the window in Find and Replace, Replace in Column, Check Import and the steps for a CSV file. If one cell still takes too long, a message says so and nothing is changed.
- A Markdown link whose address hides a script behind control characters is shown as plain text, as other script links already are.

### Security

- The web app and the landing site can no longer be shown inside another site's page, and browsers connect to them over HTTPS only.

## [0.12.0] - 2026-12-22

### Added

- Opening an .xlsx file brings in its formulas, number and date formats, fonts, colors, borders, alignment, column widths and row heights, frozen panes, filters, conditional formatting, data validation, comments, pictures, shapes and charts. Before, only the values were read, and dates came in as plain numbers.
- After an .xlsx file opens, a list shows what could not be kept, such as merged cells or a function the app does not have, with how many there are and where the first one is. A formula whose result would differ from the one in the file comes in as the value in the file, so no number changes silently.
- File > Export > Export as XLSX… writes a spreadsheet with its formulas, formatting, sizes, frozen panes, filters, conditional formatting, data validation, comments, pictures, shapes and charts, and lists anything the format cannot hold. To write results instead of formulas, turn on Replace formulas with their results.
- Formulas can use the power operator (`=A1^2`), a percent sign (`=A1*8%`) and numbers with an exponent (`=1.5E3`). Date formats can show times, Japanese eras, and months and days without a leading zero.

### Changed

- An .xlsx file is now compressed, so exported files are smaller. A large file no longer freezes the window while it is written.

### Fixed

- In the dark theme, text on a light cell fill is dark, so it can be read. A text color you chose for the cell stays as it is.

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.11.x](docs/changelog/0.11.md) ·
[0.10.x](docs/changelog/0.10.md) ·
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md).
