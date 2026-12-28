# Changelog

All notable user-visible changes to Refrain Sheet are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/) (see
[CONTRIBUTING.md](CONTRIBUTING.md)).

## Maintaining this file

Add an entry under **Unreleased** as part of any pull request that changes
user-visible behavior (bug fixes, features, performance, or other changes a
user would notice). Purely internal changes (CI, tests, refactors, tooling,
repository-meta issues with no user-visible effect) do not need an entry.

Releases file those entries automatically: `npm run release` (and therefore
the manual release workflow, which runs it) moves everything
under `Unreleased` into a new `## [X.Y.Z] - date` section inside the release
commit itself, leaving a fresh, empty `Unreleased` above it
(`scripts/release/changelog.mjs`). A release that only contained internal changes
has nothing to file and gets no section. If a release was ever cut without
that step, `node scripts/release/changelog.mjs sync` files the pending
entries under the current, already-tagged version.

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

- Drop two files on the window to compare them. The comparison opens in a tab of its own, with the earlier file on the left, and changes neither file. Both sides scroll together, and Alt+↓ and Alt+↑ go to the next and the previous change. CSV, TSV, JSONL, .xlsx and .rsf files are compared as tables; Markdown, JSON, YAML and text files as text. CSV, TSV and JSONL files can be compared either way.
- A comparison can be shown side by side, as one table with both values in a cell, as a list of the changes, or one file over the other. Unchanged rows can be folded away. On a phone each changed row is a card with only its changed columns.
- Rows are matched by a column that names them, such as a code or a name, so a table that was sorted again or got new rows still lines up. You can pick the columns yourself. Differences only in how a value is written, such as 1,200 and 1200 or a date style, are shown apart from real changes, while missing zeros in front (007 and 7) always count.
- While one file is dragged over an open one, it can be dropped to be compared with it.

### Changed

- Data > Compare Two Files… (before: Compare / Diff…) opens this comparison in place of the panel. It also takes files that are not open, works without an open file, and is on the home screen. The changes can still be saved as a CSV file.

## [0.13.6] - 2026-12-28

### Fixed

- Replace in a formatted Markdown document no longer adds a "|" to a table row whose first cell starts with ">".

## [0.13.5] - 2026-12-28

### Added

- Rows and columns can be grouped, one group inside another, and folded away with one press. View > Hide & Group Rows and Columns (before: Hidden Rows & Columns) and the menu of a row number or column letter have the commands, and each group has a button beside the row numbers or over the column letters. Groups are kept in .rsf files, and an earlier release shows the same rows and columns.
- Groups in .xlsx files are read, folded as they were, and written back when you change them. Before, the app only said that the rows were no longer grouped.
- Alt+W (Option+W on a Mac) closes the file in front. In the window of the installed app Ctrl+W (Cmd+W) does too, instead of closing the window; with no file open it still closes the window. In a browser tab Ctrl+W stays the browser's, which closes the tab before a page can use the key.

### Changed

- The title bar of the installed app's window says which file is in front, where it is saved, and whether it is protected or has unsaved changes, in place of the description of the app. This is in Chrome and Edge on a computer, from about ten seconds after the app opens, so that file names stay out of the browsing history. The logo at the top left is gone in that window. In a browser tab both stay as they were.
- Saving a change to a .xlsx file with tens of thousands of conditional formats takes less time.
- Dragging the edge of the window, of a side panel or of the list of sheets is smoother while a worksheet is open: the cells are drawn again only when the larger view needs more of them, not on every movement.
- Wrap Long Cell Text turned on for one file no longer wraps the cells of every other .rsf and .xlsx file you open. A worksheet wraps when it is turned on for it, and otherwise only the cells that are set to wrap do. A CSV file, which cannot keep the setting, still opens as you last had it.
- Dragging the edge of a column in a long worksheet with Wrap Long Cell Text on no longer stalls. The rows out of sight take their new heights when you let go, and the cells you see stay where they are while you drag.
- Dragging the edge of a column or a row takes about half as long for each movement: the cells you see are moved, not drawn anew. In a long worksheet with wrapped text, dragging the edge of a row no longer stalls.
- Typing in a long JSON or YAML document, scrolling it and changing the size of the window are faster: only the lines near the view are drawn.

### Fixed

- Opening more files than the tabs have room for no longer brings up a scroll bar that makes the top bar taller and moves the sheet down, and the same goes for the tabs of the sheets at the bottom. Turn the mouse wheel over the tabs to reach the others; the ends of the row fade where there are more.
- Dragging the edge of a column no longer scrolls the worksheet up when it was scrolled down.
- Long text in the last columns of a worksheet goes on past the edge of the sheet. It was cut there with "…" although nothing was beside it.
- The lines around cells meet at every corner. The top left corner of a box was missing, and a thick or colored line had a small gap at each gridline it crossed.
- A column narrower than the space around a cell's text no longer pushes the cells after it to the right, away from the merged cells, the lines and the column headings. The same goes for a narrow column with a filter button or an icon.
- A single character shows whole in a narrow column, such as those of a form drawn on small squares. It was cut with "…".
- Copy as Image of a box includes the lines at its top and its left. They were left out unless the box was in the first row or column of the worksheet.

## [0.13.4] - 2026-12-26

### Added

- Pictures placed in cells in .xlsx files are shown, in the cells and through formulas such as `INDEX` and `XLOOKUP` that choose one. They are printed, copied as an image, kept in .rsf files and written back. Before, the cells showed an error or a text.
- GIF and BMP pictures are shown, on the sheet and in cells, and can be inserted. An animated GIF shows as it does in any web page. A .rsf file with one opens only in this release and later ones.
- The pictures in headers and footers of .xlsx files, such as a logo or a pale mark behind the cells, are printed and in the preview, kept in .rsf files and written back.
- Buttons, checkboxes, option buttons, lists and other form controls in .xlsx files are shown and printed as they are in the file. Pressing one does nothing: a checkbox does not change, and a button does not run its macro. They stay in the file when you save, and go with the sheet into .rsf and new .xlsx files. ActiveX controls are still only listed when you open the file.

### Changed

- The landing page has a new chapter on editing XLSX files, with a picture of the app, and its list of features, comparison and FAQ cover what was added in 0.13: more functions and charts, tables, merged cells and links, more rules for cells, more printing settings, JSON as a table, and Markdown find and replace, line spacing and themes. Both languages have it.

### Fixed

- Typing in a cell of the first row, or of a frozen row, shows the text in the cell. It was hidden under the row and could be seen only in the formula bar.
- Pictures, charts and shapes over the first row or over frozen rows and columns are shown there. The part over these rows was hidden before, and what lay over a frozen column moved away when the grid was scrolled.
- In the dark look, the text of a shape without a fill can be read where the cells under it have a light color.
- Formulas of .xlsx files whose results had no room, which show `#SPILL!`, are read as formulas. The cells showed `#VALUE!` before, and the formula was gone.
- Printing waits until all pictures are ready. With the preview not drawn, some could be missing on paper.

## [0.13.3] - 2026-12-26

### Fixed

- The formula bar keeps its height when you move between empty cells and cells with a value. It grew by a pixel or two, and the sheet moved with it, whenever the type of the value was shown at its end.

## [0.13.2] - 2026-12-26

### Added

- Markdown documents have a line spacing: Narrow, Standard or Wide. Choose it with View > Markdown > Line Spacing… or its button on the toolbar. It applies to the formatted view and the preview in every display theme, and is remembered in this browser.
- Help > Open a Sample and Try a sample on the home screen have a sample for every file format: XLSX, CSV, TSV, JSONL, JSON, YAML and plain text join the spreadsheet and the Markdown notes. The home screen shows each sample's format under its name. The CSV-only edition has the CSV and TSV samples.
- Help > JSON That Opens as a Table explains what Import JSON as Table reads: an example with the table it becomes, how keys and values turn into columns and cells, and the shapes that do not work with how to change them. The `?` beside the button on the home screen opens it, and so does the message about a file that could not be imported.

### Changed

- Import JSON as Table puts the names of the keys in row 1, above the values. They were left out before, so the table did not say what each column was, and exporting it as JSON again took the first record for the keys. Now the export gives back the same keys.
- Find and Replace stay in the formatted view of a Markdown document instead of switching to the Markdown text. They search the text as it reads there, so `**bold** text` is found as `bold text`, and mark the matches in place. Replacing changes only the text found and leaves the rest of the Markdown, link addresses included, as it is. To find markup or an address, switch to Markdown Text.

### Fixed

- On a phone or tablet, swiping the toolbar above the sheet moves it sideways only. In iPhone Safari it could also be pulled up and down.

## [0.13.1] - 2026-12-25

### Added

- About 280 more functions, 493 in all: statistical distributions and tests (`NORM.DIST`, `T.TEST`, `CHISQ.INV`), regression and matrices (`LINEST`, `TREND`, `MMULT`), securities and depreciation (`PRICE`, `YIELD`, `DB`, `CUMIPMT`), engineering (`CONVERT`, `DEC2HEX`, `IMSUM`), tables with criteria (`DSUM`, `DGET`), and `INDIRECT`, `OFFSET`, `CELL`, `FORMULATEXT`, `WRAPROWS` and others. Older names such as `STDEV`, `RANK` and `CONCATENATE` work as well, and a formula of an .xlsx file keeps the name it was written with.
- `LET` gives a value a name inside a formula, and `LAMBDA` makes a function of your own. `MAP`, `BYROW`, `BYCOL`, `REDUCE`, `SCAN` and `MAKEARRAY` call it for each cell, row or column, and also take the name of a function: `=BYROW(A1:C9, SUM)`.
- Formulas can name cells in more ways: the same cells of several sheets (`=SUM(Jan:Mar!B2)`), all cells an array fills (`B1#`), several ranges in one argument (`(A1:A3,C5)`), what two ranges have in common (`A1:C5 B2:E3`), a range up to a cell a function gives (`A1:INDEX(A:A,5)`), and the cell of a range in the formula's own row (`@A1:A9`). When a sheet at the end of `Jan:Mar!` is renamed or deleted, the formulas follow.
- More ways to show a cell, read from .xlsx files, shown, printed, copied as an image and written back: strikethrough, double underline, superscript and subscript, indents, turned and stacked text, text that wraps or shrinks in its own cell, justified, distributed and repeated text, text centered across cells, pattern and gradient fills, diagonal lines, and dash-dot, slanted and fine dotted lines.
- Format > Font & Text Style has Strikethrough, Double Underline, Superscript and Subscript. The toolbar over text selected in a cell has them for that text, too.
- Format > Alignment & Merging > Text Wrapping & Direction… sets for the selected cells whether long text wraps, is cut or shrinks, and its direction, indent and use of the width.
- Format > Borders… has diagonal lines and four more line styles.
- Conditional formatting has many more rules: data bars, icon sets, color scales with three colors and limits of your own, dates around today, blank cells and errors, unique values, top and bottom values, values above or below the average, text that begins or ends with something, and formulas such as `=$D2="open"`. Values can be formulas too, and matching cells can get borders and bold, italic, underlined or struck-through text.
- The list of rules in the Conditional Formatting panel changes the rule you pick and puts rules in another order. The one at the top counts first.
- The conditional formatting of .xlsx files is now shown as in the file, printed, copied as an image, and written back, with rules for several ranges and those that name other sheets. Before, only a few kinds of rules were shown.
- Data validation has more rules: a list that comes from cells, on the same sheet or another, times, every comparison instead of only a smallest and a largest value, limits that are formulas such as `=TODAY()`, and formulas of your own such as `=COUNTIF($B$2:$B$100,B2)=1`. A rule can show a message while a cell is selected, say in your own words what is wrong, and keep a value with a warning instead of refusing it. A sheet can have 1,000 rules instead of 64.
- A selected cell with a list of allowed values has a button that opens the list. Alt+↓ opens it, too.
- The data validation of .xlsx files now works as in the file, with its messages, and is written back, also for rules with several ranges and lists with a comma in a value. Before, a list from cells became a fixed one, and rules with dates, times or formulas were left out.
- Two more types of charts: radar charts and bubble charts, in which a third number says how large each bubble is.
- The settings of a chart have much more to choose: trend lines with their equation, error bars, lines and bars between the lines of a chart, logarithmic axes, axes that count in thousands or millions, categories spaced by date, finer grid lines, where labels stand, how wide bars are and how far apart, where the first slice begins and how far slices are moved out, solid bars and pies, the color and label of a single value, the names in the legend, and the background, border and text of the chart.
- The charts of .xlsx files are shown with all of this as in the file and written back with it. Changing one setting of such a chart leaves everything else in it as the file has it, also what the app does not show, such as shadows and fonts. Before, trend lines, error bars, bubble and radar charts and most of the looks were left out.
- About 140 more shapes, such as rounded rectangles, block arrows, balloons, flowchart symbols, stars and banners, and lines that bend or curve. Pick one under Shape in the settings of a rectangle or line. Insert > Shape has a rounded rectangle, a block arrow and a speech balloon ready to use.
- The lines of shapes can be dashed or dotted, and arrows can have heads of five kinds, at one end or both. The text on a shape can have a font, underline and strikethrough, stand upright or be turned, stay on one line, and be nearer to the edges.
- The shapes of .xlsx files are shown with all of this as in the file, also those with gradients, those drawn freely and those with words in different colors, sizes and styles, and are written back with it. Changing the text of a shape keeps how each word looks. Before, every shape was a rectangle, an ellipse or a straight line, and its text had one look.
- Sheets of .xlsx files that are only a chart are opened, with the chart on a sheet without gridlines, and stay chart sheets when you save the file. Before, they were left out.
- Printing has many more settings: eight more paper sizes, margins, centering on the page, a number of pages to shrink to, rows and columns repeated on every page, rows and columns that start a page, the order of the pages, and a header and footer with page numbers, the date and the names of the file and sheet, which can be different on the first page and on even ones.
- Shapes, pictures and charts can have links, to a web or mail address or to cells in the same file, such as the buttons of a contents sheet. Pick one and choose Insert > Cell or Object Link > Set Link…, or use its right-click menu. The bar under a picked object shows where its link leads and opens, edits or removes it. The links of the objects in .xlsx files now work, and changes to them are saved.
- Pictures can have a border, in any color, width and dash. Those of .xlsx files are now shown and written back.
- When you open an .xlsx file, the list of what is not shown now also names form controls such as buttons and check boxes, embedded files, pictures behind the cells and in headers, pictures with a shadow or in another form, sheets shown from right to left or with their formulas, and files that do not allow adding or renaming sheets. All of it stays in the file when you save.
- Cells can be left open on a locked sheet, such as the blanks of a form: select them and pick Data > Validation > Allow Editing While Locked, then lock the sheet. On such a sheet, Tab goes from one of these cells to the next. The sheet protection of .xlsx files now does the same for the cells the file leaves open, and keeps it when you save. Before, a protected sheet took no input at all.
- Insert > Sparklines… draws a small line or bar chart in a cell from a range of numbers, such as the months of each row. The highest, lowest, first, last and negative values can have their own colors, and all cells can share one scale. The sparklines of .xlsx files are now shown, printed, copied as an image and written back. Before, they were left out without a word.
- View > Grid Look > Show Zeros turned off leaves cells whose value is 0 blank, on screen, on paper and in copied images. Each sheet keeps this in .rsf and .xlsx files, and sheets of .xlsx files that hide zeros now do so in the app.
- Save to Sheet in the print panel keeps the page settings with the sheet in .rsf and .xlsx files, so it prints the same on every device. Sheets of .xlsx files print with the settings, row heights and column widths they have in the file, and changed settings are written back into it.

### Changed

- Insert > Cell Link is now called Insert > Cell or Object Link, since it is for shapes and pictures, too.
- Where several conditional formatting rules match a cell, each part of its look comes from the first rule in the list that says something about it, as in other spreadsheets. In .rsf files saved before, only the last rule applied counts, as it did.
- On a worksheet, text longer than its cell goes on over the blank cells beside it, and a number that does not fit is rounded or shown as `###` instead of being cut, with the whole number in its tooltip.
- A line break typed or pasted into a cell of a worksheet wraps that cell alone. Before, it turned on wrapping for the whole sheet.
- A cell with a background color shows no gridlines around it, so an area filled with one color, white included, is even.
- Rows grow for large fonts, and Auto-Fit Column Width measures each cell in its own font.
- Copy Image draws row heights, wrapped text, fills, lines and fonts as the sheet shows them.
- Long Japanese, Chinese and Korean text wraps between any two characters, so the height of its row is right.
- .xlsx files: formulas with these functions and references are now calculated, and written back the way the file has them. Before, such cells kept only the value the file had. In a comparison with 1,824 public files, the cells whose result differed from the file's value, not counting those that show today's date, went from about 300 to a few dozen.
- `SORT` takes its arguments as other spreadsheets do: `=SORT(A1:C9, 2, -1)` sorts from the largest, several columns are written as `{2,1}`, and a fourth argument `TRUE` sorts columns instead of rows. `FALSE` as the order is now `#VALUE!`. Empty cells come last in either order.
- `XLOOKUP` and `XMATCH` can search sorted lists by halving them (search mode 2 and -2), and `VLOOKUP`, `HLOOKUP`, `LOOKUP` and `MATCH` give the same result as other spreadsheets for lists that are not sorted.
- Dates before March 1900 are counted as in other spreadsheets: 1 is 1900-01-01. `DATEDIF` with `"MD"` and `"YD"` and `ISOWEEKNUM` follow them, too.
- A value that a data validation rule refuses stays in the cell editor after Enter or Tab, so you can put it right. Before, it was gone.
- A data validation rule for dates accepts a date typed in any way the sheet reads as one, such as `2026/9/1`, not only `2026-09-01`.
- `TEXT` with `General` rounds a number to eleven characters (`3.141592654`), `a/p` shows small letters, and `[h]` with `h` in one code shows the same hours.
- Printed sheets end at the last cell that shows something, a border or fill included, and leave out pages with nothing on them. Text longer than the last cells of a sheet, or than a page, goes on instead of being cut.
- Columns can be narrower than 40 pixels when the .xlsx file has them so. Before, narrow columns became wider when the file was opened.
- Changing cells that many charts show and saving the .xlsx file takes about half the time.
- Saving a large .xlsx file after a change is much faster: about half a second instead of two and a half for one cell of a file with two million. The parts of a sheet without a change stay compressed as they are in the file.
- Formulas filled down a long table are calculated much faster, such as running totals, `SUMPRODUCT`, `MEDIAN`, `RANK`, `SUMIFS`, `COUNTIFS` and lookups in sorted lists. For 5,000 rows, most of them take a few hundredths of a second instead of several tenths, or even seconds.
- Inserting, deleting and moving rows and columns takes about half the time in a sheet with many formulas.
- Large sheets answer sooner: typing a value and moving with the arrow keys take less than a third of the time, and dates and formatted numbers are drawn in about a quarter of it. After opening a file, the row heights settle sooner.
- Large sheets with conditional formatting open in about a third of the time, and no longer stop for a moment while you scroll.
- Sorting 100,000 rows takes about 0.15 seconds instead of 1. In a column with both, numbers now come before texts, and the other way around from the largest. Before, such a column had no fixed order.
- Large .rsf files are saved and opened faster, and are smaller. With formatting on two million cells, saving takes 1.3 seconds instead of 27, opening 1.1 instead of 11, and the file is less than half the size. **.rsf files saved from now on open only in this version and later ones.** Version 0.13 and earlier say that the file was saved by a newer version. Older .rsf files open as before.

### Fixed

- .xlsx files with worksheets in UTF-16 or another encoding than UTF-8, with cells that name no text, or with unusual cell positions now open, and can be edited and saved.
- On a phone, the toolbar over text selected in a cell no longer runs off the screen.
- Lists with a search box, such as the one for fonts, have their usual look again: the rows were too close together and the check mark stood on a line of its own.
- Large .rsf files with much formatting could no longer be saved after a number of saves, the largest from the second one on.
- Sorting from the largest value put blank cells first. They are now last in both directions.
- `MATCH`, `VLOOKUP` and `HLOOKUP` find a text with `*` or `?` in it when these are written as `~*` and `~?`.

## [0.13.0] - 2026-12-24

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

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.12.x](docs/changelog/0.12.md) ·
[0.11.x](docs/changelog/0.11.md) ·
[0.10.x](docs/changelog/0.10.md) ·
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md).
