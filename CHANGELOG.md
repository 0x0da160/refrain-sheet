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

### Changed

- Every button on the toolbar is an icon alone, on a computer too. The names that stood beside some of them, such as Sort, Filter and Customize Toolbar, took room; a tooltip still gives the name and the shortcut.
  - ja: パソコンでも、ツールバーのボタンをすべてアイコンだけにしました。並べ替え、フィルター、「ツールバーを変更」などに添えていた名前は、場所を取っていました。名前とショートカットは、これまでどおりツールチップで分かります。
- The sheet has more room: about two and a half more rows in a laptop's window. The formula bar and the toolbar share one row, with the formula bar on the left. In a narrow window the toolbar has a row of its own, as before.
  - ja: シートが広くなりました。ノートパソコンのウィンドウで、およそ2行半多く見えます。数式バーとツールバーを1行にまとめ、数式バーを左に置きました。ウィンドウの幅が狭いときは、これまでどおりツールバーが1行を使います。
- The worksheet tabs and the status bar share one row, except on a phone.
  - ja: シートのタブとステータスバーを1行にまとめました。スマートフォンでは2行のままです。
- A file that opened protected has a Start Editing button beside the toolbar instead of a bar above the table. The bar appears only when you try to change something, and Enter and Esc answer it as before.
  - ja: 保護された状態で開いたファイルでは、表の上の帯の代わりに、ツールバーの横に「編集を始める」ボタンを表示します。帯は、変更しようとしたときだけ出ます。EnterキーとEscキーの働きは変わりません。
- The toolbar no longer says which kind of file its layout is for. Customize Toolbar does.
  - ja: どの種類のファイル用の並びかを、ツールバーに表示しなくなりました。「ツールバーを変更」で分かります。
- When the window is a little too narrow for the file tabs beside the menus, Search Actions becomes an icon first, and the tabs stay in the top row. Press the icon, or Alt+/, to type in it.
  - ja: ウィンドウの幅が少し足りず、ファイルのタブがメニューの横に入らないときは、先に「操作を検索」がアイコンになり、タブは一番上の行に残ります。アイコンを押すか Alt+/ を押すと、文字を入力できます。
- The status bar no longer repeats what the file's tab shows: the kind of file and "Unsaved changes" are in its details. Customize Status Bar puts the kind of file back in the bar. "Editing" and "Details" are icons there.
  - ja: ファイルの種類と「未保存の変更」は、タブを見れば分かるため、ステータスバーに表示しなくなりました。どちらも詳細で確かめられます。ファイルの種類は「ステータスバーを変更」でバーに戻せます。「編集中」と「詳細」はアイコンだけにしました。
- The column of row numbers is as wide as the numbers need, instead of always having room for a million.
  - ja: 行番号の列を、番号の桁数に合わせた幅にしました。これまでは、いつも100万行分の幅を取っていました。
- In JSON and YAML, the line under the text appears only when there is a syntax error. Where the cursor is in the structure is in the status bar, and Open All and Close All are icons in the title bar of the preview.
  - ja: JSONとYAMLで、テキストの下の行を、文法エラーがあるときだけ表示します。カーソルが構造のどこにあるかはステータスバーに表示し、「すべて開く」と「すべて閉じる」はプレビューのタイトルバーのアイコンにしました。

## [0.15.1] - 2026-12-29

### Added

- The furigana of the text in an .xlsx file is kept when the file becomes an .rsf file or is exported as .xlsx, and `PHONETIC` gives it. Changing the text of a cell ends its furigana, as in other spreadsheets.
- Pictures, shapes and charts have an alternative text: write it in their settings, and a screen reader says it in place of the name. The alternative texts of an .xlsx file are kept and can be changed.
- New functions: `GETPIVOTDATA` gives a value that a pivot table shows, also one of an .xlsx file. `FILTERXML` takes values out of XML text by XPath. `EUROCONVERT` converts between the euro and the currencies it replaced, at the fixed rates. `INFO` gives facts such as the number of worksheets.
- `XLOOKUP` and `XMATCH` can look for a regular expression: set the match mode to 3.
- A range can leave out the blank rows and columns at its ends: `A1:.C9` those at the end, `A1.:C9` those at the start and `A1.:.C9` both. Formulas of .xlsx files keep this spelling.
- When a workbook that was opened from an .xlsx file is converted to .rsf or exported, the app says what only the original file keeps: the names of cell styles, replies to comments, the properties of the document, and sheets that are only a chart.
- Dialogs have a Maximize button at the right of the title bar. It makes the dialog fill the window, and pressing it again puts the dialog back where it was, at the size it had. Small confirmations, which already show all they have, do not have it.
- The home screen shows the app's version under the logo.

### Changed

- `SUMIF` and `AVERAGEIF` add up as many cells as they ask, from the first cell of the last argument on, whatever size that range is written with. Before, ranges of two sizes gave `#VALUE!`.
- `COUNTIF`, `SUMIF` and the other functions with conditions take numbers for the same when they are to 15 digits, as `=` does. So `=COUNTIF(A1:A9,0.3)` counts the result of `=0.1+0.2`.
- `CHOOSECOLS` and `CHOOSEROWS` take several places in one argument, as in `=CHOOSECOLS(A1:D9,{1,3})`.
- `VDB` with a start inside a period, such as 0.5, counts whole periods from there on, which changes such results slightly.
- Formulas read more texts as numbers and dates: `$ 1,000` and `24-Dec-26`. Typing `¥ 1,000` into a cell gives an amount, too.
- A cell with a date format shows `####` for a number that is no date, such as a negative one.
- Help > Getting Started is written anew. Instead of walking through the buttons, it starts from what you want to do: correct a CSV file, add up numbers, compare two files, tidy the same CSV every month, or write a document. Each has buttons that start it on the spot. Below are answers for when you are stuck, such as "You cannot type in a file you opened" or "The text is garbled", and links to the other help.
- The home screen no longer has the description under the logo. The book icon that stood at its end is now a button named Getting Started.
- Dragging the corner of a dialog no longer makes it smaller than it opened, which only hid what it holds.
- On a phone, the buttons at the bottom of dialogs, panels and small windows fill the width: two stand side by side in equal halves, and three or more are stacked, with the main one at the top. Before, a button that did not fit moved up out of line, as in "Save Changes Before Closing?".
- On a phone or a tablet, buttons no longer show a focus outline or a hover color after you touch the screen. The outline comes back when you press Tab or an arrow key on a keyboard. The handles that change a column's width show only on the selected columns.

### Fixed

- Letters are no longer cut off at the top or the bottom in rows that are lower than usual, as many .xlsx files have them.
- Formulas can use names with a middle dot (`売上・仕入`), and sheet names that other software wrote without quotes (`2024_plan!A1`). Before, such formulas of an .xlsx file showed only their last result.
- Adding a sheet to some .xlsx files and saving made a file that other applications could not open. This happened when the file still listed a sheet that was no longer in it.
- Some formulas that a file saved by the app had, such as those with a name nobody defined, were `#ERROR!` when it was opened again.
- Formulas of files that were made by other software and never calculated keep the results that are in the file, when the app cannot work them out.
- Long titles of a chart and its axes go on in a second line instead of ending in "…", and charts use the font that the .xlsx file has for them.
- Times with the format `h:mm a/p` keep their small letters.
- On an iPhone or iPad, files other than CSV were saved with `.csv` added to their name, such as `notes.txt.csv`. They now keep the name they have.
- Small green marks at the corners of the rows in Open Recent on an iPhone, and the same marks in other lists, bars and panels, are gone. They were pieces of a focus outline that was cut off.
- Many small flaws in the look of the app are gone: file names in Latin and Japanese letters that stood a pixel apart, a faint line under the title of some dialogs, notches in the outline of a selected range, column handles drawn over frozen columns, and names on a phone that broke before their last letter.

## [0.15.0] - 2026-12-29

### Added

- While the app starts, the page shows the logo on the app's own background instead of a blank white screen, and the home screen appears around it. When starting takes longer, the four cells of the logo are written one after the other. With reduced motion set on the device, nothing moves.
- Filling works on CSV, TSV and JSON Lines files as they are. Fill Down, dragging the fill handle and Flash Fill write into the cells the file has, and saving changes only those cells. The app asks to convert to a spreadsheet only when the fill holds a formula or goes past the last row or column. The CSV-only edition has Fill Down and Flash Fill too.
- Dragging the fill handle continues more than numbers. Two or more dates go on by days, months or years (2026-01-31, 2026-02-28, then 2026-03-31), and text that ends in a number counts on (item-08, item-09, then item-10). One cell is still copied, and values that show no clear step, such as times, are repeated as before.
- A JSON file that lists objects can be edited as a table and saved into the same file: open it, then choose Edit as Table on the toolbar or in Format > JSON and YAML. Saving rewrites only the values you changed, and keeps the order of the keys, the indentation and every digit. An object or a list inside a value shows as JSON in its cell. The table can also be exported as JSONL.
- Undo and Redo go on past a save, in every kind of file. After saving, Undo still takes back what you did before, deleted rows included, and the file shows as having unsaved changes until you save again. In a CSV file, undoing everything and saving gives the original file back byte for byte. Closing the file still ends it.
- Rows and columns can be added to a Markdown table and deleted from it in the formatted view: click in a cell and choose Table Rows & Columns on the toolbar or above the table. Insert > Rows & Columns works there too, and Ctrl+Enter adds a row below.
- A table, or any other block, of a Markdown document can be copied from the formatted view: as a table that goes into the cells of a spreadsheet, as Markdown or in Backlog notation. The button is above each block, and Copy Table or Document As… on the toolbar and in Edit > Copy As also copies the whole document. It works in a protected file too. Codes such as 007 are marked as text, so that a spreadsheet keeps their zeros.
- The width of the text in the formatted view of a Markdown document can be changed: drag either edge of the text, or choose Narrow, Standard, Wide or Full Width in View > Markdown > Text Width…. A double-click on the edge goes back to the standard width.
- A Markdown table that is wider than the text can be fitted to it, widened and scrolled sideways, or enlarged in a window: choose Table View… above the table, on the toolbar or in View > Markdown.
- Password-protected .xlsx files can be opened: type the password when the app asks. Saving writes your changes into the same file, which keeps its password. The password itself is not stored.
- When you change cells that a pivot table of an .xlsx file summarizes and save the file, Excel refreshes the pivot table the next time it opens the file. In the app the pivot table still shows the values it had.
- .xlsx files that count dates from 1904, as files from old versions for the Mac do, are saved into directly. Before, they opened as a new .rsf file.
- Insert > Defined Names… gives cells, a value or a formula a name, and formulas can use it: `=SUM(Sales)*Tax_rate`. Names can be of the whole file or of one sheet. They complete while you type a formula, follow their cells when rows, columns and sheets change, and Go to Cell takes you to them.
- Formulas, rules and lists of an .xlsx file keep the names they use. Before, the names were replaced by the cells they stand for. Names you add, change or delete are saved into the .xlsx file.
- Charts show more of what an .xlsx file has: bars, areas and slices filled with patterns or gradients, a table of the values below the chart, labels that differ from series to series, and value axes that begin with the highest value. Saving keeps these, too.
- In the settings of a chart you can put a table of the values below it, set the labels of one series on its own, move the axes to the right or to the top, and start the values from the highest one.
- Shapes and pictures can have a shadow: choose its direction, color, blur and distance in their settings. Shadows in .xlsx files are shown.
- View > Grid Look > Background Picture… puts a picture behind the cells of a sheet. Background pictures of .xlsx files are shown. As in other spreadsheets, they are not printed.
- Typing, pasting or filling right below a table makes the table longer. The new rows take its look and the formulas of its columns, and formulas, charts and the filter over the table reach over them. Undo once to keep the text and leave the table as it was.
- When the result of a formula such as SEQUENCE or FILTER runs past the last row or column, the sheet gets the rows and columns it needs. Before, the cell showed #SPILL!.
- Typing `1 1/2` gives 1.5 shown as a fraction, `12/24` and `4-Dec` give a day of this year, and `26/12/29` gives a day in 2026. Two digits stand for the years 1950 to 2049. Errors such as `#N/A` can be typed too.
- New functions for text: REGEXTEST, REGEXEXTRACT and REGEXREPLACE find, take out and replace what matches a regular expression.
- New functions that make tables: GROUPBY and PIVOTBY put data into groups and add up each one, with totals, and PERCENTOF gives the share of a whole. The function is given by its name, such as `=GROUPBY(A2:A9,C2:C9,SUM)`, or several as `HSTACK(SUM,COUNT)`.
- New functions that forecast: FORECAST.ETS goes on from past values by their trend and their season, FORECAST.ETS.CONFINT gives the margin, FORECAST.ETS.SEASONALITY the length of the season and FORECAST.ETS.STAT the errors. Results can differ from those of Excel, most of all the margin with a season, because Excel does not publish how it chooses its weights.

### Changed

- The app is about 27% smaller, 3.7 MB instead of 5.1 MB, with everything it had, and starts a little faster. The hosted app, which was already compressed on its way to the browser, downloads about 7 to 10% less.
- An .rsf file with defined names opens only in this version or a later one. Files without names open in 0.14 as before.
- Insert > Link… and Table for Markdown sheets are now in Insert > Markdown.
- The samples on the home screen and in Help > Open a Sample are new: the papers of a small café, from its sales, regulars and stock to its meeting notes and the notice on its door. They are made like the files people really work with, refer to each other, and are meant to be fun to read.
- The Getting Started guide on the home screen is now the book icon at the end of the line under the logo.
- When you edit a comment with replies in an .xlsx file, the replies stay replies, with their authors and times. Before, all of it was saved as one note. To add a reply, start a new line with the name of someone who has already commented in the file, such as "Ann: Thanks".
- Wide Markdown tables in the formatted view are easier to read. Each column gets room by how much text it has, so short labels stay on one line and long text is no longer squeezed. A table with too many columns to read scrolls sideways by itself, on a phone too.

### Removed

- The XLSX sample. To try an .xlsx file, open the sales sample and export it as XLSX.

### Fixed

- With a theme chosen in the settings that is not the one of the device, the page no longer flashes in the other one while the app starts.
- The home screen no longer scrolls sideways on a narrow phone, or on a phone set to larger text. In Japanese, the line under the logo now breaks between phrases to fit.
- Times and durations in an .xlsx file that counts dates from 1904 no longer show 1,462 days too many.
- Data > Import JSON as Table… keeps values as the file has them. A whole number with 16 digits or more, such as a long ID, no longer ends in zeros, a code in quotes such as "00123" keeps its zeros in front, text that starts with = is no longer run as a formula, and columns whose names are numbers, such as years, stay where the file has them.
- Text you type in the formula bar is no longer lost when you click another cell, a row number or a column letter without pressing Enter first. It goes into the cell you typed it for, as text typed in the cell itself does. On a protected file, the bar that asks whether to start editing keeps it for that cell.
- A UTF-8 file in which a few characters are broken, such as one cut in half by another tool, opens as UTF-8. Before, one such character made the whole file open as Shift_JIS, with every Japanese character garbled. Only the broken character now shows as �, and its bytes stay in the file unless its cell is edited.
- Entering a formula in the formula bar of a CSV file asks once, not twice, whether to convert the file to a spreadsheet.
- A tab-separated file with numbers such as 1,234,567 is no longer split at the commas, and a comma-separated file whose text has many semicolons is no longer split at those. The app now looks for the separator that gives the rows their columns, not the one that is most frequent.

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.14.x](docs/changelog/0.14.md) ·
[0.13.x](docs/changelog/0.13.md) ·
[0.12.x](docs/changelog/0.12.md) ·
[0.11.x](docs/changelog/0.11.md) ·
[0.10.x](docs/changelog/0.10.md) ·
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md).
