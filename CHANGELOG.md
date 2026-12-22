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

- A new look to try: turn on File > Settings… > General > Try the new look. The menus, tabs and toolbar take a quiet paper colour and the sheet stands out in white in front of them; lines between the bars give way to space, menus and dialogs are set off by a soft shadow, and green is left to the selection and the main button. A selected range has an outline, frozen rows and columns cast a shadow instead of a thick line, and formula results are in the text colour with the green corner mark. It works with every theme and density, and on a phone. It is off for now; a later version will turn it on for everyone. Nothing in your files changes.

### Changed

- Menus, dialogs, small windows, buttons and fields now share one set of rounded corners, and the outline of a text field or a list is dark enough to see where you can type or choose. The formula bar's text is the same size as the cells', and headings use one bold weight throughout.
- The Markdown, JSON, YAML and text editors no longer draw a green frame around the whole sheet area while you type. The caret and the line it is on show where the keyboard is. The frame comes back when your system asks for more contrast.
- Messages now appear at the bottom centre of the sheet, clear of the toolbar, the formula bar and a side panel; on a phone they sit just above the bars at the bottom, and at the top while the on-screen keyboard is open. A newer information message takes the place of the one before it. After a large change (deleting a sheet or a folder of sheets, Clean Up Values, Flash Fill, Remove Duplicate Rows, a check's fixes, deleting the notes above a table), the message has an Undo button until you change something else.
- File > Settings… > Display reads as a list of what is in effect: each setting's name on the left and its value on the right, such as "100% (last used)" or "Light (default)", instead of "Not specified (default: …)". Only the settings you chose yourself have an outline, so you can see what you changed.
- The action search groups its results under the menu that holds them and sets the letters you typed in bold.
- Menus and small windows opened with the mouse or a finger grow into place from where you pressed, and buttons change colour smoothly. It takes about a seventh of a second and never makes you wait: a menu can be used while it appears, and nothing moves when you use the keyboard, move between menus or move around the cells. If your system asks for less motion, nothing changes size.
- Lists to choose from have the app's own arrow and, with a mouse, the app's own list, in browsers that support it (Chrome and Edge 135, Safari 27). Other browsers and touch screens keep theirs.
- After you save a CSV file, the amber of the cells you edited fades away instead of vanishing, and the status bar says for a few seconds that only those cells were rewritten, and how many. It says so only when nothing else in the file changed; a save that also changes the encoding or the line endings, or leaves out deleted rows, does not show it.
- The home screen lists the files you used recently first, above Open and New.

### Fixed

- The checkboxes in a column's filter list are the app's green, as everywhere else, instead of the browser's blue.
- Four buttons inside side panels had the browser's plain look: Add to Toolbar in Customize Toolbar, Preview and Restore in Version History, and Go to Next Change in a compared version. They now look like the app's other buttons, and the lines under What saving changes are no longer squeezed together.

## [0.10.22] - 2026-12-22

### Changed

- The home screen now says in plain words what the app promises under its name: it edits CSV files without breaking them, and your files stay on this device. Where Google Drive is offered, it adds that a file leaves the device only when you open or save it in Drive. It used to read "A local-first, format-preserving CSV and spreadsheet editor".
- Right-clicking a column header now offers Clean Up Values, with the same tools as Data > Clean Up Values for that column: Trim Spaces, Full-width and Half-width, Uppercase or Lowercase, Remove Line Breaks in Cells, Pad Numbers with Zeros and Replace in Column. On a CSV file these change the column's values and keep the file a CSV file, unlike inserting or deleting a column, which needs a spreadsheet. The tools for the whole file stay in the Data menu.
- On a phone, texts that told you to press Ctrl+Z or Ctrl+S now name the button to tap instead, such as "Undo in the bar at the bottom" after Clean Up Values, a check's fixes, a saved step run, a sort or a delete, and the toolbar's Save button. Help > Getting Started on a phone explains how to type with the bottom bar's Type and the Apply button above the keyboard, and how to find a command in All Actions. Wider screens, which show the menu bar, keep the key names.
- Japanese text in the app, on the landing page and in the guides reads more easily, with the same meaning as before. Commas that only added a pause after a short subject are gone, progress messages such as 貼り付け中 use a colon instead of a dash, and a few sentences now say who does what (for example in Check Import's hint and in the landing page's FAQ). The page for IT reviewers calls a release of the app バージョン rather than 版, as the app does; 版 still means a state kept by version history. English text is unchanged.

### Fixed

- On a phone, the bottom bar's Format and Insert can no longer be pressed on the home screen, where no file is open. They used to open lists of commands with nothing to act on. All Actions stays available there, and Format and Insert come back as soon as a file is open.

## [0.10.21] - 2026-12-16

### Added

- Format > Number Format… has a Date kind. Choose how the date is written: 2026/12/16, 2026-12-16, 2026/12/16 with the weekday, 26/12/16, 12/16/2026, 2026-12, 12/16, or the weekday alone; each choice is listed as the selected cell's date would look. It shows a number as a date (as `DATE()` and `TODAY()` return them) and also text the app reads as a date, such as `2026/12/16` or `2026年12月16日` from a CSV file; text with a time of day keeps its time and is shown as typed. Weekday names follow the file's Date and Weekday Language, as in `TEXT()`. The value itself does not change: formulas, sorting and filters see it as before, and Export as CSV writes the value, not the shown date (a `DATE()` result as its serial number, text as typed), as with the other number formats. The format is saved in the `.rsf` file; an earlier version of Refrain Sheet opens such a file and shows the number or the text as typed, and saving it there drops the date format.
- Ten more functions for formulas in RSF spreadsheets. IFS returns the value of the first condition that is true, and SWITCH the result of the case that matches a value. SUMPRODUCT multiplies the matching cells of ranges of the same size and adds the products; a comparison such as `A1:A9="Tokyo"` counts as 1 or 0, so it works as a condition. EDATE gives the date a number of months before or after a date, and EOMONTH the last day of that month. ROW and COLUMN give the row or column number of a reference, or of the formula's own cell when left empty, so `=ROW()-1` numbers rows. TEXTSPLIT splits text at delimiters into columns, and into rows too, and spills the pieces. ASC makes letters, digits, symbols, spaces and katakana half-width and JIS makes them full-width, the same way as Clean Up Values' width tool. Each is in Formula and Function Help with an example, and is offered as you type.

### Changed

- Conditional formatting is now saved in the `.rsf` file and comes back when you open it again. Applying or clearing a rule can be undone with Ctrl+Z and marks the file as changed, like data validation. A rule's range now follows its cells when rows or columns are inserted, deleted or moved (it used to disappear), and a duplicated sheet keeps its rules. An earlier version of Refrain Sheet opens such a file without the colors, and saving it there drops the rules.

## [0.10.20] - 2026-12-16

### Added

- The edited-cells list (open it from the status bar's count of edited cells) can save the file and make a change record of that save. Save and Make Change Record… asks for an optional note and whether to leave out the values, saves the file as Save does, and then saves one HTML file with the edited cells and deleted rows, the steps run on the file, the Check Import result when the panel shows one, and the SHA-256 hash of the file before and after the save. Whoever checks the file opens the record in any browser, without a network, and drops files on it to see whether each is the file before or the file after the save. The record reads and prints with scripts off; it shows which files it describes, not who made it.

## [0.10.19] - 2026-12-16

### Added

- Check Import can show a check sheet in a form to change it. Edit… opens the chosen check sheet with every rule in a field: the file rules at the top, then one card per column with its heading or letter, required, no duplicates, part of the key, the longest value in characters, width and bytes, the characters it must not hold, its format, its allowed values and its pattern. Make by Hand… opens the same form empty, for a system whose rules you already know; the open file's headings are offered when you name a column. Only the rules you fill in are checked. The form says what is wrong (for example a number out of range, a column named twice, or a byte limit without an encoding) and keeps the check sheet only once it is right. Keep it on this device or save it as a `.check.json` file; renaming a check sheet kept on this device replaces the old one.
- Check Import can fix the cells that fail a rule with Clean Up Values. Choose one rule under Show and press Fix Cells…: where a tool can help, it trims spaces, makes letters, digits and symbols half-width, pads digits with zeros to the length the check sheet asks for, or makes half-width katakana full-width. The dialog lists the tools, how many of the failing cells they fix and the first fixes, before and after; nothing changes until you press Fix Cells. A cell changes only when the result passes the rule without failing another rule of its column, so the others are left for you to fix by hand. One Ctrl+Z undoes the fix, and saving rewrites only the fixed cells. The tools are offered in Save as Steps, unless on the whole column they would change other cells too.
- Saved steps can be kept as a routine for files of the same shape. In Save as Steps, Keep as a Routine can keep the file's headings, a check sheet kept on this device and the settings to save in (encoding, BOM and line endings); each is off until you choose it. When you open a CSV file with those headings, a bar names the routine and offers Run Steps, which shows that routine first and what differs from last time: headings added, removed or moved, another encoding, BOM or line endings. Nothing runs until you press Run Steps. After the run you can save the file in the routine's settings, and Check Import opens with its check sheet. A steps file with routine settings is version 3, which older versions say comes from a newer version; steps without them are written as before.
- Data > Clean Up Values > Run Steps on Several Files… runs saved steps or a routine on several CSV files at once: files you choose, or in Chrome and Edge every CSV file in a folder. Each file is read as opening it would read it, and the steps run on it only when every column they name is found. Each result is saved as a new file of the same name in a folder you choose (a file already there is never replaced, and the folder the files came from cannot be chosen) or, in other browsers, downloaded. The files you choose are never changed. A list then shows each file's changes, what differs from last time, its check against the routine's check sheet, and whether it was saved and why not. Neither is in the CSV-only edition.

## [0.10.18] - 2026-12-16

### Added

- Data > Validation > Check Import… checks a CSV file against a check sheet before you import it into another system, such as an accounting service or an online shop. A check sheet is a `.check.json` file with that system's rules: the encoding, BOM, line endings, delimiter, headings, number of fields and rows, a key that must not repeat, and for each column whether it is required or must not repeat, its longest value in characters, in width (a full-width character counts as 2) or in bytes, characters it must not hold, a digits, number or date format, a list of allowed values, or a pattern. Open one with Open Check Sheet…: the panel lists the file rules the file breaks, then each failing cell with the rule and the reason, and can show one rule at a time. Selecting a cell goes to it. A column the check sheet names that the file has no heading for can be chosen in the panel. The check only reads the file, so nothing changes and it also works on a protected file. A file of more than 20,000 cells is checked with its progress shown and checked again when you press Check Again. It is not in the CSV-only edition.
- Check Import can make a check sheet from the open file. Make from This File… lists the rules the file meets now: its encoding, BOM, line endings, delimiter, headings and number of fields, and for each column its format (a date, digits with a leading zero, or a number), its longest value in characters, width and bytes, the character kinds it does not hold, and its values when a few of them repeat. Keep the ones the system you import into really has; limits read from the file start cleared, since the longest value now is rarely the system's own limit. The same file always gives the same rules, and no AI is used. Keep the check sheet on this device (up to 50, offered in the panel's list next time) or save it as a `.check.json` file to give to a colleague; a check sheet opened from a file can be kept on this device too. When the app is opened from a file on your computer, check sheets kept on this device last only until it is closed.

## [0.10.17] - 2026-12-15

### Added

- The edited-cells list (opened from the status bar's edited-cells count) can now be written to a CSV file with Export List as CSV, so a manager or reviewer can check the changes without the app. It holds every edited cell, with its position and its value before and after, even when the list shows only the first 1,000. The file is UTF-8 with a BOM, whatever the edited file's encoding, and the edited file itself is not changed. Deleted rows are not in it, and the list says so.

## [0.10.15] - 2026-12-15

### Added

- A CSV file that starts with notes above its table (lines starting with `#`, such as the report name and date range in a Google Analytics 4 download) shows a bar above the table saying how many rows are notes and where the table starts. Its Remove Notes button deletes those rows in one step that one Ctrl+Z undoes; saving then writes the table's rows exactly as they were in the file. The same command is in Data > Clean Up Values > Remove Notes Above Table. Nothing is deleted unless you ask, and closing the bar hides it for that file.
- Remove Notes Above Table can be saved as a step with Data > Clean Up Values > Save as Steps…, so Run Steps removes the notes from next month's Google Analytics 4 download along with the other steps. It always comes first and removes however many `#` rows the file has; the steps after it find their columns by the headings in the row after the notes. An earlier version of Refrain Sheet does not open a steps file that holds this step and says the file was saved by a newer version. Steps files without it open as before.
- Data > Validation > Check Characters… lists the cells of a CSV file that hold characters which may not save or import cleanly: characters the chosen encoding cannot represent, platform-dependent characters such as ①, ㈱ and 髙 (the vendor extensions of Shift_JIS / CP932) and private-use characters, invisible characters such as zero-width spaces, control characters and no-break spaces, and half-width katakana. The check starts with the file's own encoding; pick another one to see what Save with Options could not write in it. Selecting an entry goes to the cell, and the list follows your edits; a file of more than 20,000 cells is checked with its progress shown and is checked again when you press Check Again. It only reads the file, so it also works on a protected file. It is not in the CSV-only edition.

### Fixed

- A CSV file with notes above its table, such as a Google Analytics 4 report download, opens without the "problems" dialog. These notes are the lines at the top that start with `#` (report name, property, date range). The column count of each row is now checked against the table's first row instead of the first note, so a well-formed export shows no problems. The notes stay in the file as rows and are saved as they were. A row whose column count really differs is still reported, and the message names the row it was compared with.

## [0.10.14] - 2026-12-15

### Changed

- In the web app installed on a computer with Chrome or Edge, a file opened from the desktop while the app is open now becomes a new tab in the open window, which comes to the front, instead of opening another window. Opening the app from its icon also brings the open window to the front. Unsaved edits in the open window are kept. Other browsers and the offline version are unchanged.

### Fixed

- File > Open Recent no longer drops a file when two windows of the web app record a file at the same moment. Every window and tab now updates the list in turn. The offline version keeps its list for the open window only and is unchanged.

## [0.10.13] - 2026-12-15

### Changed

- Long operations that show their progress as a percentage, such as Replace All, filtering, Clean Up Values, Remove Duplicate Rows and the statistics of a large selection, finish sooner in Chrome, Edge and Firefox. The app still pauses between short bursts of work so the page keeps responding, but each pause used to add about 4 ms of waiting, which on a scan of a million cells came to about a second. Safari works as before.

## [0.10.12] - 2026-12-15

### Added

- Help > Terms and How It Works explains, in one place, what several screens used to repeat: how a CSV file is saved and what an RSF file adds, the encoding with the BOM and line endings, what a file keeps (sorting and conditional formatting are not saved), where settings apply and which one wins, file protection and sheet locks, and versions. Search Actions finds it by words such as "encoding", "BOM" or "versions". It is not in the CSV-only edition.

### Changed

- The app's text is shorter and easier to read, in Japanese and English. Dialogs, notifications, settings and tooltips now start with what happened or what will happen to your file, and keep only what you need to decide there; background moved behind More details or into Help. What a save, conversion, discard or encoding change does to the file is still always shown. Notifications no longer remind you that Ctrl+Z undoes an ordinary edit. They still say when it cannot, such as after sorting or conditional formatting, and when one Ctrl+Z undoes a bulk change such as Clean Up Values.
- Error notifications now stay until you close them, so a long one can be read in full. Other notifications stay for 7 to 15 seconds, depending on their length, instead of always 7 seconds.
- In Settings, the line saying which value is in use now appears only under a picker that a more specific level overrides (for example, the file's setting over this browser's), instead of under every picker.
- The status bar's Customize dialog puts how the bar groups and fits its items behind More details.
- Formula and Function Help splits each long topic (references, criteria, lookups, dates, text, arrays and others) into short paragraphs, each starting with its main point.
- The Japanese text uses one word for each idea: 版 is a version recorded in a file's version history, and バージョン is the app's version; ブラウザ and 読み取れない文字 are used throughout.
- Explanations are easier to scan. In dialogs, help and notifications, the one point not to miss (such as "The original CSV file is not changed") is in bold, keys and key combinations look like keys (Ctrl + S), menu locations such as File > This File > Protect File are shown as one highlighted path, and formulas, values and file extensions are set in code type. The wording itself did not change, and screen readers and the help search read the same text as before.
- What a dialog wants you to notice now sits in its own box with an icon: what the action does to the file, a warning about something that cannot be undone, background, or how to undo it. Notifications start with an icon for their kind (information, warning or error) and put their first sentence, the result, in bold. Help > Terms and How It Works has an icon for each topic, Getting Started numbers its steps, More details shows an arrow that turns when opened, and Save with Options marks what stays the same and what changes with icons.

## [0.10.11] - 2026-12-14

### Removed

- The web app no longer has the AI Assistant (Help > AI Assistant). None of the small models that can run in a browser, including the one it shipped with and LFM2.5-230M, answered questions about a sheet or proposed cell changes reliably enough to be useful, so it is set aside until a better approach is found. If you downloaded its AI model, the web app deletes it from your browser the next time it opens, freeing up to about 500 MB. The web app no longer contacts Hugging Face at all. The offline version never had the assistant and is unchanged.

## [0.10.10] - 2026-12-14

### Fixed

- On a phone, tapping a cell only selects it again: the on-screen keyboard no longer opens and covers the table. Double-tap a cell, or press Type on the bar at the bottom, to start typing, and the keyboard opens then. While you type down a column, the keyboard stays up from cell to cell as before. Newer versions of Safari on the iPhone had started opening the keyboard on a single tap.

## [0.10.9] - 2026-12-14

### Fixed

- On a protected file, the Data > Clean Up Values tools and Delete Rows (and Delete Columns) now ask you to start editing before their dialog or confirmation, as Remove Duplicate Rows and Run Steps already did. Before, the dialog opened first and the banner asked afterwards; the change was made once you started editing, but a Clean Up Values change made that way was missing from Save as Steps… ("no steps to save yet") and its "Changed N cells" message never showed.
- The Clean Up Values and Remove Duplicate Rows dialogs no longer leave a blank band between the count and the note below it when there is nothing more to show.
- Replace in Column no longer opens with "Type the text to find." in red, as if something were wrong: the empty Find field is where it starts, so the request is shown in plain text until you type.
- Turning a filter on (Filter & Sort from Headers, or Filter…) no longer cuts the headings down to a letter or two, such as "r…" for "region", to make room for their buttons: a column whose heading would not fit beside its button is widened just enough. Columns are never narrowed, the file does not change, and Auto-Fit Column Width now keeps that room too.
- In the list of edited cells, each cell's position now lines up with its values before and after; it sat a little lower than them.
- The Japanese Sort and Filter dialogs now say 見出し for the first row, as every other screen does, instead of ヘッダー.
- The formula bar no longer shows the top of the next line, cut in half, under a long value that wraps or a value with line breaks: it shows one whole line (two above a phone's on-screen keyboard), and dragging its corner still shows more.
- On a phone, the Japanese sheet tab menu shows このシートをファイルとして書き出す… (Export This Sheet as a File…) in full instead of cutting it short.
- On a phone, the toolbar's Rearrange button is an icon like the buttons beside it, so a CSV file's toolbar fits the screen instead of ending in a button cut in half; its name is still read out by screen readers.

## [0.10.8] - 2026-12-14

### Added

- Sheet > Delete Rows now works on a CSV file without converting it to an RSF spreadsheet first, in the CSV-only edition too. Saving removes exactly the bytes of the deleted rows: every other row keeps its bytes, line endings, quotes and encoding, and a file that did not end with a line break still does not. With a filter on, only the rows it shows are deleted, as in a spreadsheet, and one Ctrl+Z brings back every row deleted in one go. The status bar counts deleted rows next to edited cells, and the list of edited cells says how many rows a save leaves out. Discard All Edits now also brings deleted rows back, and Reopen with Encoding says it does. In the rare files where deleting the chosen rows would make the remaining ones read differently (a blank row after a row that ends with a lone CR line break, or a row starting with the bytes of a BOM becoming the first row), or where the file may be in UTF-16 or ISO-2022-JP, the rows are not deleted and a notice says why. Inserting rows and changing columns still ask to convert first.
- Data > Clean Up Values > Remove Duplicate Rows… deletes, from a CSV file, each row whose values in the columns you choose repeat an earlier row's, keeping the first of each. The dialog counts the rows it will delete before you confirm, leaves the headings row alone when you say row 1 holds headings, and skips rows a filter hides, rows that are empty in the chosen columns and rows with characters that could not be read. Values are compared exactly as they are, edits included. The rows go as Delete Rows deletes them, so every row that stays keeps its bytes, and one Ctrl+Z brings them all back.
- Data > Clean Up Values > Save as Steps… saves what you did to a CSV file with the Clean Up Values tools and Remove Duplicate Rows, with every setting, so Run Steps… can do it all again to next month's file of the same shape. Columns are found by their heading in row 1, so a file whose columns moved still matches; before anything runs, the dialog shows every step in full and the column each one uses, and asks you to choose any column it cannot find or that two columns share. One Ctrl+Z undoes the whole run, and if any step cannot run, none of them does. A summary then says how many cells each step changed or rows it deleted. Steps are kept in this browser (only until it is closed when the app itself was opened from a file), or in a steps file (JSON) you can open on another computer or give to a colleague; a steps file with anything this version does not know is not read at all. Steps done to a selected range or while a filter was on cannot be saved, and a run waits until any filter or sort is cleared. Saving the CSV file still rewrites only the changed fields and drops only the deleted rows. Saved steps are not in the CSV-only edition, which has no Clean Up Values tools.

### Fixed

- Saving a CSV file no longer loses or merges a row in a few rare cases. A one-column row you emptied stays a row when it is the last row of a file with no final line break, or when the row above ends with a lone CR line break: it is saved as `""`. In a file separated by `;`, a value saved with `&#…;` references for characters the encoding cannot hold is now quoted, so the `;` of the reference no longer splits it. Removing the BOM now leaves no BOM even when the first value starts with BOM bytes too.

## [0.10.6] - 2026-12-11

### Fixed

- On an iPhone or iPad, tapping a sheet tab no longer brings up the on-screen keyboard. Safari reports a tap as a mouse click, so the switch put the cursor in the new sheet's cell or text as a mouse click does, and the keyboard opened. A tap now only switches the sheet; to type, double-tap a cell or tap the text, as before. After a click with a mouse you can still type into the sheet straight away.

### Security

- The downloaded version now tells the browser to refuse any attempt to write HTML or script into the page from plain text (Trusted Types, in Chrome and Edge, Firefox 148 and later, and Safari 26 and later). Refrain Sheet never does this, since cell values are always shown as text, so nothing changes in use; if a future bug tried to, the browser would block it instead of running it. The policy quoted on the IT review page (refrain-sheet.com/it-review) shows the two new directives. The web app at app.refrain-sheet.com does not have this yet, because the Google Drive file picker loads its scripts in a way that has not been checked with it.

## [0.10.5] - 2026-12-10

### Added

- Data > Clean Up Values fixes the values of a column in one step: Trim Spaces (half-width and full-width spaces, tabs and line breaks before and after a value), Full-width and Half-width (letters, digits, symbols and spaces one width, katakana another, so ﾔﾏﾀﾞ becomes ヤマダ), Uppercase or Lowercase, Remove Line Breaks in Cells (joined with a space or with nothing), Pad Numbers with Zeros (for columns with a fixed number of digits, such as employee numbers or postal codes, so 600001 becomes 0600001; not for phone numbers) and Replace in Column. Each works on the selected cells, or on the whole column when one cell is selected, leaving row 1 (the headings) as it is unless you include it. Before anything changes, the dialog shows how many cells will change and the first few before and after, and one Ctrl+Z undoes all of it. Rows a filter hides and formula cells never change. On a CSV file, saving rewrites only the cells that changed; the encoding, line endings and every other byte stay as they were. Pad Numbers with Zeros is for CSV files, because a spreadsheet sheet shows a value of only digits as a number.
- The landing page has a new page for people who approve software at work, in Japanese and English, at refrain-sheet.com/it-review: every host the web app can connect to and when (the offline version connects to none), what stays in the browser and where files are kept, the license and SBOM, how to check a downloaded ZIP's checksum and signed build provenance, how updates reach the offline version and the web app, and three ways to check for yourself that the offline version makes no connections (the browser's developer tools, airplane mode, and the policy written in its index.html). The footer and the security chapter link to it.
- The landing page now has how-to guides, in Japanese and English, at refrain-sheet.com/guides/: fixing a garbled CSV and keeping it in Shift_JIS, opening a CSV without its values being turned into numbers or dates, putting back the leading zeros a CSV lost (with Pad Numbers with Zeros), finding the rows that make an import fail, and editing without changing the line endings. Each guide walks through the steps in the app with the app's own menu and button names, and offers a small sample file to try them on. The footer and the use cases on the home page link to the list of guides.

### Changed

- Data Validation… and Check Data… are now under Data > Validation, which keeps the Data menu to twelve entries with Clean Up Values added.

## [0.10.4] - 2026-12-10

### Added

- The landing page has a new chapter, "Offline version", on how to open the version you download, in four steps with a small picture each: which file to pick on the GitHub releases list (the .zip whose name starts with refrain-sheet-v, not Source code), unzipping it, opening the index.html inside, and bookmarking it. The pictures show the release's real file names. The download button still goes to the releases list, and the closing section links to the new chapter.
- The top of the README now has a short moving picture of the app (a Shift_JIS CSV opens protected, one cell is changed, and only that cell is highlighted) and a link to open the app.

### Changed

- The web app at app.refrain-sheet.com now has a title and a description that say what it does, in Japanese and then English, so a search result shows that it edits CSV files without breaking them. Its browser tab shows the new title too. The downloaded version keeps its title as it was.

### Added

- The web app at app.refrain-sheet.com, once installed from Chrome or Edge on a computer, can now open files straight from your desktop or file manager. Right-click a CSV, TSV, RSF, Markdown, JSON or YAML file and choose Open With > Refrain Sheet, or make Refrain Sheet the default app for CSV so a double-click opens it. The first time, the browser asks whether Refrain Sheet may open the file. The file opens as a tab, as it would from File > Open, and joins File > Open Recent. Save writes back to the same file; the browser may first ask whether Refrain Sheet may save changes to it. Files chosen together open as tabs of one window. The `index.html` you open from a folder works as before: a page opened from a file cannot be installed.
- You can now see what a CSV file's save will change before you save it. The count of edited cells (under Details in the status bar, or in the bar if you placed it there) opens a list of every edited cell with its value before and after, how many cells were edited, and that the encoding, the line endings and the bytes of every cell you did not edit stay as they are. Choosing a cell's position goes to it in the sheet, and Save saves the file from the list. File > Save with Options… shows the same facts for the options you choose there, such as a new encoding rewriting the whole file, with the edited cells folded below them. Saving never stops to show the list.

## [0.10.3] - 2026-12-10

### Changed

- On a phone, the two buttons beside what you type above the keyboard now show their names under their icons, Discard (×) and Apply (✓), so the × no longer looks like close, clear or undo. Discard throws away what you typed and keeps the cell's value as it was; it is not Undo.
- Markdown documents have five new display themes, chosen in View > Markdown: Standard, Compact, Documentation, Book and High Contrast. Each is its own look, not the same page in other colors. Compact fills the width and shows the most on screen, Documentation has large ruled headings, Book sets the text in Mincho on warm paper with Japanese emphasis dots, and High Contrast uses BIZ UD Gothic in large text. Japanese text is easier to read in all of them: lines are kept to a comfortable length, no line starts with a small kana or a closing bracket, headings break between phrases, and a paragraph does not end with one word on its own line. Links are underlined. On a phone the text and headings are a little smaller, and never under 16 pixels. The Reading, Paper and Dark themes are gone: if you chose Reading or Dark, Markdown documents now show in Standard, and if you chose Paper, in Book.
- View > Markdown > Edit Display Themes… opens a panel where you can change a theme while you look at the document: the typeface, text size, line height, letter spacing, line length (or the full width), spacing between paragraphs, headings, tables, emphasis, links, and the colors for the light and the dark look. The panel warns you about colors that are hard to read. Changing a built-in theme makes your own copy of it, which you can rename, duplicate and delete. Export Theme… saves a theme as a file, and Import Themes… adds themes from files, so you can take them to another browser or share them.
- The JSON and YAML editor is easier to read and to find your way in. The text is now coloured by kind (keys, strings, numbers, true/false/null, and in YAML comments, anchors, aliases and tags), with line numbers down the left. The line the caret is on and the bracket that pairs with the one at the caret are marked, and Enter indents the new line to match the structure, one step deeper after `{`, `[` or a YAML key that ends with `:`.
- A syntax error in a JSON or YAML sheet is now marked where it is: its line number turns red and a wavy line runs under it. The message says in plain words what is wrong and how to fix it (24 common errors, in English and Japanese), and a missing comma in JSON is pointed at where the comma goes, not at the next line. Go to Error is a chip like those in the status bar.
- The line under a JSON or YAML editor now shows where the caret is in the structure, such as owners › 0 › name, with a button that copies it as `owners[0].name`.
- The structure view beside a JSON or YAML sheet now follows the text both ways: clicking a row (or pressing Enter on it) selects that key in the text, and the row for the caret's place is highlighted, with its parents opened. Open all and Close all buttons sit above it, and the arrow keys move through it, open and close rows. On a phone, tapping a row closes the full-screen preview and shows that place in the text, and the rows and buttons are big enough for a finger.
- On a desktop, and on a tablet held sideways, the file tabs now come first in the top row, right after the logo, and the menus and Search Actions sit at the right end of the row. When the window is too narrow for the tabs to share that row, as on a tablet held upright, the tabs keep their own row below it and the menus still sit at the right, so they stay in one place as the tabs move. When more tabs are open than fit, the last one fades out before the menus instead of running into them. A phone keeps its bar at the bottom of the screen.
- A submenu whose commands all cannot be used now, such as File > Export with no file open, is now greyed in its menu like those commands. It still opens, so you can see what is inside and why each one cannot be used. This works in the menu bar, in All Actions on a phone and in right-click menus.
- The landing page at refrain-sheet.com is rebuilt. It opens with a figure of one small CSV shown as the table you edit and as the bytes of the file: fix one cell and save, and only that cell's bytes change (the rest are counted and shown as kept). The page now reads as seven short chapters (why a CSV breaks, keeping the CSV as it is, the spreadsheet, phones, security, how it compares, FAQ) instead of rows of cards. The spreadsheet chapter shows the app large, with a switch between fixing a CSV and working with formulas, and each step can be clicked to jump to it. On a phone, the comparison table reads as one card per row. Links shared on social media now show a picture in the page's own language, taken from that figure.
- The landing page is easier for search engines and AI assistants to read. Each page now names its own address and its other language to search engines, links shared on social media find their picture, and search engines get a sitemap. An address with no page now answers "Page not found" instead of showing the home page. The FAQ starts with what Refrain Sheet is and adds what an RSF file is, opening XLSX and tab- or semicolon-separated files, and which computers and browsers it works on. A summary for AI assistants is at refrain-sheet.com/llms.txt, with the whole page as text at llms-full.txt.
- Data > Pivot Table… is more capable. Up to three row fields can be nested, such as region and then item, each group with a subtotal row; up to five values can sit side by side, such as the sum of the amount and the number of rows; and two new ways to summarize join the five: Distinct Count and Median. A value can also be shown as a share of the grand total, of its row or of its column. A field of dates (2026-12-08, 2026/12/08 or 2026年12月8日) can be grouped by year, quarter, month or day, and the same date field can be used twice, by year and then by month. Filters leave out the rows of the values you uncheck, and every total covers only the rows that are left. The row groups can be ordered by name either way or by the first value, largest or smallest first, and you can show only the first groups of the first row field, such as the ten largest. Subtotals and totals can each be turned off.
- The pivot table panel now lists the rows, the column, the values and the filters in their own sections, where you add, move and remove fields, and shows a preview of the result that follows every change, with how many rows of the table it covers. A new summary starts by adding up the last field that holds numbers, or by counting rows when none does. Nothing is written until you choose Create in New Sheet or Update This Sheet.
- A pivot table sheet is easier to read: the title, the headings, the subtotals and the total are bold, a line separates the headings and the total, numbers have thousands separators (with the decimal places the source had, two for averages and medians), shares show as percentages, and the headings and group labels stay in view while you scroll. The title names the column field, and a note under it says when filters or a limit leave rows out.
- Pivot tables are faster and read much larger tables: only the fields a pivot table uses are read, and the fields already read are reused while the panel is open, so a table of a million rows is summarized in about a second (it was refused before), and a change in the panel is previewed faster still. A pivot table now reads up to 2,000,000 data rows (up from 200,000) and up to 10,000 row groups (up from 1,000). A file saved with a pivot table now keeps its new settings under a new key; an earlier version of Refrain Sheet opens such a sheet as an ordinary sheet, with its values and formatting.
- Inserting or deleting rows or columns no longer clears the filter. The filter moves with its rows and columns, and the rows it hid stay hidden. It is cleared only when its header row, or every row or column of it, is deleted. Deleting a column also deletes that column's filter criteria, and a message says so. Undo brings back both.
- With a filter on, Delete Rows deletes only the rows you can see in the selection. The hidden rows between them stay, and the confirmation says how many rows are deleted and how many stay.
- Filtering a million-row sheet is faster: it no longer pauses every few thousand rows, and the value list in a column's filter menu is remembered while nothing changes, so opening the menu again is immediate.

### Added

- Filter has new kinds of conditions. Date: on, before, after or between dates, today, yesterday, this or last month, this or last year, and the last N days. Rank: the top or bottom N rows or N %, and above or below average. Text: matches a pattern, where `*` stands for any text and `?` for any one character. Dates can be written as 2025-04-01, 2025/4/1 or 2025年4月1日. Relative dates count from today in the file's time zone (in a CSV file, this device's) when the filter is applied.
- A new choice in Filter, Ignore differences in letter case and full-width/half-width, makes text conditions find "Tokyo", "tokyo" and "ＴＯＫＹＯ" alike. It is on for a new filter; a filter saved before keeps comparing exactly.
- The value lists in Filter and in a column's filter menu show how many rows hold each value, counting only the rows the other columns' filters leave. Searching the list ignores letter case and full-width/half-width.
- Right-click a cell and choose Filter & Sort > Filter by This Cell's Value to show only the rows with that value, or Hide This Cell's Value to hide them. Without a filter, one is made over the data around the cell.
- Reapply Filter, in the right-click menu, the column filter menu and Search Actions, checks the filter again against the cells as they are now and takes in rows typed directly below it.
- Ctrl+Shift+L (Cmd+Shift+L on a Mac) turns Filter & Sort from Headers on and off: the filter buttons on the header row of the data around the selected cell.

### Fixed

- A number condition in Filter now compares the number a cell holds, whatever its number format, so a cell shown as 1,234.50, ¥1,200 or 12% is no longer treated as text. Numbers typed with thousands commas, a currency sign, a % sign or full-width digits count as numbers too.
- Discard on a phone, and Esc in the formula bar, no longer take back a change you had already applied to the same cell. Typing in the formula bar, pressing Apply (or Ctrl+Enter), then typing again and pressing Discard (or Esc) now keeps the applied value instead of going back to the value the cell had before.

## [0.10.0] - 2026-12-09

### Changed

- Everything the twelve common tasks need now works with the keyboard alone. Enter on a selected shape, picture or chart opens its settings with the keyboard in the first field, and Esc there goes back to the object. A new Markdown, JSON, YAML or text document is ready to type in straight away. Sort starts on the column of the selected cell. Keyboard Shortcuts has a new Shapes, images and charts group.
- On a phone or tablet, small controls are big enough for a finger: a panel's ×, a message's ×, the arrows in Customize Toolbar and Customize Status Bar, the formatting buttons at the top of a right-click menu, the color palette's swatches, and each checkbox or radio button row (in Filter, Print and Settings, for example) now take the touch size of the density you chose: 36 pixels at Standard, 28 at Compact and 44 at Comfortable. With a mouse they keep their smaller sizes.
- Small buttons are easier to hit: the × on a file tab and on a message, the status bar's zoom − and + and full screen buttons, and Customize Status Bar… in its details are now at least 24 pixels each way, and the search fields of Search Actions, Keyboard Shortcuts and Formula Help can be clicked anywhere in their full height. The status bar keeps its height.
- Japanese text is written the same way throughout: no space between an English name and the Japanese next to it ("CSVファイル", "Markdownの文書"), and an ASCII colon between a label and its value. English messages use straight quotes. The JSON and YAML structure view says "テキスト" for the text it reads.
- Keyboard Shortcuts has a search field at the top: type part of a description or a key, such as "paste" or "Ctrl+Shift", to see only the shortcuts that match. Keys show as key caps, and a new Markdown documents group lists the keys of a Markdown sheet's formatted view (a line break, moving a block, ticking a checklist item).
- The Conditional Formatting panel now lists every rule on the sheet under the one you are editing: its range, what it looks for (such as Greater than 1000), a sample of its colors, which one belongs to the selected range, and a button that clears it. Before, a rule on another range could only be found by selecting exactly that range.
- Number Format now shows a preview of the selected cell's number in the format you are choosing, such as $1,234.57, and updates it as you change the kind, decimal places, thousands separator or symbol. When the cell holds no number, it shows an example.
- Pointing to a cell now says what its marks mean: a formula cell's tooltip reads "Formula: =C2*D2" instead of the bare formula, a comment's reads "Comment: …", and a changed CSV cell's reads "Before the change: …" instead of the bare old value. Formula and Function Help has a new second section, Formula cells in the sheet, on the green text, the corner marks and how an error looks.
- Function suggestions now list the functions people use most first, so typing =SU offers SUM and SUMIF before SUBSTITUTE, and the name typed in full always comes first. While you type a function's arguments, a small box under the cell or the formula bar shows the function's form with the argument you are typing in bold, such as col_index in VLOOKUP(lookup, table, col_index, [range_lookup]), and what the function does.
- Numbers and dates now sit on the right of their cells and text on the left, so the digits of a column line up; TRUE, FALSE and error values sit in the middle. This changes only how cells look, never the file, CSV files included. A number is what the status bar's sum and sorting count as one, and a date is written as 2026-12-08, 2026/12/08 or 2026年12月8日, with or without a time. Printing and Copy Image place the text the same way. An alignment you choose in Format > Text Alignment or on the toolbar still wins, and Align Left is now a choice of its own: an alignment shows as chosen only when you chose it, and choosing it again goes back to the automatic one.
- On a phone or tablet, the corner of the selection is a round grip: drag it to make the selection bigger or smaller, without the press and hold first. The fill handle that was there is one long press away: press and hold the selection, then choose Fill > Fill by Dragging, and the corner takes the fill handle for one fill. With a mouse the corner is still the fill handle.
- The right-click menu of a selected shape, picture or chart now starts with its settings, such as Chart Settings…, which opens them even after you closed them with ×. On a phone held upright, where the settings do not open by themselves, the small bar under the selected object has a Settings button, under a picture or chart too.
- On a phone or tablet, a submenu of the menu that a long press opens (such as Paste Special) now opens in place of the menu, with a Back row at the top, instead of beside it where a finger could not reach it.
- On a tablet held upright, panels such as Filter, Sort and Find and Replace open below the table, so the table keeps its full width, and beside it when the tablet is turned sideways. Turning the tablet, or a phone, with a panel open moves the panel too, unless you picked a side in Panel position. A desktop window keeps its panels at the side.
- On a phone, typing into a cell with the on-screen keyboard up now puts the cell's reference and what you type, two lines high, right above the keyboard, with Cancel and Apply beside it. The file tabs, toolbar, sheet tabs, status bar and the bar at the bottom of the screen make way for the table until the keyboard closes. Apply keeps what you typed and stays on the cell, Cancel puts the cell's value back, and both close the keyboard. On a protected file, Apply asks to start editing, as Enter does.
- On a phone the menu bar is gone, and a bar at the bottom of the screen has Undo, Type, Format, Insert and All Actions within reach of your thumb. Type starts typing in the selected cell, or in the text of a Markdown, JSON, YAML or text file. All Actions fills the screen with every command: Search Actions at the top, then the commands you used recently, then each menu under its name. A command that cannot be used now says why under its name, and a submenu opens as a page of its own with Back to return. Format and Insert open the list at that menu. The menu button and the menu row it opened are gone.
- Right-clicking a column header now lists what is done to whole columns at the top: Insert Columns Left and Right, Delete Columns, Auto-Fit Column Width, Sort, Filter and Filter & Sort from Headers, then Cut, Copy, Paste and Insert Copied Columns. A row header lists Insert Rows Above and Below, Delete Rows and Row Height first in the same way. Right-clicking a file tab now offers Save and Save with Options first.
- Each kind of document has its own toolbar: spreadsheets, CSV files, Markdown, JSON and YAML, and plain text. Rearranging the toolbar changes it only for the kind of document that is open, and the end of the toolbar says which, beside a Rearrange button. A toolbar you arranged before carries over to spreadsheets and CSV files. Customize Toolbar is unavailable on the home screen, which has no toolbar.
- A Markdown, JSON, YAML or text file no longer shows a sheet tab under the text while it has only one sheet. The tabs appear once you add another sheet.
- Each kind of document's toolbar starts with the commands that can be used there. A CSV file shows Sort, Filter and Find in place of formatting it cannot keep. A spreadsheet adds Number Format. Plain text shows Save, Undo, Redo, Cut, Copy, Paste and Find. A toolbar you arranged yourself stays as you arranged it.
- The commands each kind of document is used for most show their name beside the icon: Number Format, Sort and Filter on a spreadsheet, Sort, Filter and Find on a CSV file, Link, Table, Formatted and Markdown Text on Markdown, Format Document and Check Syntax on JSON and YAML, and Find on plain text. On a phone they stay icons.
- A Markdown sheet's tools are on the toolbar in one row: Save, Undo and Redo, then Paragraph Type, Bold, Italic, Bulleted List, Link, Table, and Formatted, Markdown Text and Preview. The row of tools above the text is gone, and so is its theme list: the same commands, with Code and the display themes, are in Format > Markdown, and Link and Table in the Insert menu. Each one that cannot be used says why, for example in the Markdown text. On a phone, the toolbar sits above the on-screen keyboard while you type.
- A JSON or YAML sheet's tools are on the toolbar too: Save, Undo and Redo, then Format Document, Check Syntax and Preview. The row above the text is gone. The same commands are in Format > JSON and YAML, with Format When Leaving the Editor, which is checked when the file formats its text as you leave the editor. Check Syntax says when there is no error, and otherwise puts the cursor on the first one. Preview now closes from the toolbar too, not only from the panel's ×.
- The menus are grouped by what they act on, in this order: File, Edit, View, Insert, Format, Data, Sheet and Help. The Search menu is gone: Find, Replace and Go to Cell are in Edit > Find and Replace. Sorting and filtering are in the Data menu, inserting and deleting rows and columns in Insert > Rows & Columns, pasting values or formatting and inserting copied cells in Edit > Paste Special, and a file's own settings (encoding, protection, timezone, version history, print area) in File > This File. No menu has more than 12 items, and none opens a submenu inside a submenu.
- File > Settings… now holds the app's language, theme and density, and whether to show tips while editing and to fit columns to their content when a file opens. They are no longer in the View menu. The language list names each language in its own language.
- Display Language… is now called Date and Weekday Language…, so it is not mistaken for the app's language.
- Markdown, JSON and YAML share one Preview command, in the View menu. The Markdown view (Formatted, Markdown Text and the display theme) is in View > Markdown. Arranging, grouping, deleting and saving a shape or picture is on its right-click menu, moving a file tab on the tab's right-click menu, and the AI assistant is in the Help menu.
- The status bar is one line in three groups: the file, the selection and editing. A CSV file's encoding, delimiter and line endings are one button, such as "UTF-8 · Comma · CRLF", that opens Save with Options. A selected range shows one figure, the sum to start with; click it to show the average, the count of cells that are not blank, the minimum or the maximum instead, and right-click it or press and hold to see them all. Protection shows "Protected" or "Editing" in its own colour. The file size, rows and columns, formula count and engine moved to Details, and the version to Details and About. When the window is too narrow, the zoom and then other items move into Details instead of wrapping onto a second line. Customize Status Bar still puts any item back in the bar.
- An opened file is still protected, but no dialog asks to unlock it any more. A bar above the table says "Opened with protection on" with a Start Editing button. Text typed into a cell stays in the cell: the first Enter makes the bar stand out, and a second Enter (or Start Editing) turns protection off and keeps what you typed, while Esc discards it and the file stays protected. A paste, Delete or any other change to a protected file asks in the bar the same way. Locking a sheet still asks in a dialog, and the app now says "protected" only for a file and "locked" only for a sheet.
- A panel's title bar has two buttons beside the title: Panel position, a menu that docks the panel to the left, top, bottom or right or maximizes it, and Close. The four dock buttons and the maximize button are gone, so a long title has room and wraps to a second line instead of being cut short.
- Text Color, Background Color, Borders, Number Format, Font and Row Height open in a small box beside the button you used, or under the selected cell when chosen from the menu bar, a shortcut or Search Actions. They no longer open the panel at the side, so the table keeps its width. Escape or a click outside closes the box without a change. Picking a color, or Apply in the others, applies and closes it; Borders stays open so you can draw an outline and then inside lines.
- Selecting a shape, picture or chart opens its settings beside the sheet, titled after it (for example Chart Settings), without the list of every object. Selecting another object shows its settings, and clicking a cell closes them. Close them with × to keep them closed for that object; a double-click or Enter on it opens them again, and Insert > Object List… still shows every object. Inserting a shape now opens its settings too, as a chart already did. Settings do not open by themselves on a phone held upright.
- Ctrl+F (Cmd+F on a Mac) and Edit > Find and Replace > Find… open a small find bar above the table instead of the Find and Replace panel, so the table keeps its width. It says where you are, such as "3 of 12", goes to the first match as you type, and Enter or Shift+Enter (or the arrow buttons) go to the next or previous match. Replace and Find All opens the full panel with the same text, and Esc or × closes the bar. Ctrl+H still opens the panel.
- File > Settings… is organized in four categories, General, Display, Editing and Files, listed down the left, with a search field above them that finds a setting by any word in its name or its choices. The display settings (zoom, wrapping, font, banded rows, gridlines and highlights) can now be set for this sheet as well as for this file and this browser: a switch picks which, and each one says which value is used now and where it is set, such as "Used now: 150% (this sheet)".
- Edit > Copy As lists its formats in one list: Copy Image, a Markdown table with or without a header row, and a Backlog table without a header or with the first row or column as the header.
- The privacy policy on refrain-sheet.com now says that the hosted app's AI assistant downloads its model from Hugging Face only when you press Download AI Model, that the model stays in the browser until you delete it or the browser clears it, and what else the hosted app keeps in the browser (settings, the recent files list, SQL query history, and its own files for offline use). The terms list Hugging Face among the third-party services.

### Added

- Samples to try things on: Help > Open a Sample, or Try a sample on the home screen, opens a small budget spreadsheet whose totals are formulas, or Markdown notes with a checklist and a table, in your display language. Change them freely; an untouched sample closes without asking. (Not in the minimal edition.)
- Help > Getting Started walks through the first things to know in six short steps: opening or making a file, starting to edit a protected one, typing and formulas, saving, finding a command, and undoing. It opens beside the sheet, with the keys named for your computer, and the home screen links to it under "New here?". (Not in the minimal edition.)
- The Preview of a JSON or YAML document now shows its structure as a tree instead of a second copy of the text: each object and list folds open and closed, with its key and how many items it holds, and each value shows as written, coloured by kind. A YAML file with several documents shows one branch per document. What you open stays open while you type, a long list shows a hundred items at a time, and while the text has an error the last tree stays, dimmed, under a note.
- Markdown checklists: a list item written `- [ ] …` or `- [x] …` shows a checkbox in the formatted view, the preview and print, instead of the bare brackets. In the formatted view you can tick it with a click, Space or Ctrl+Enter (Cmd+Enter on a Mac), and the file gets `[x]` or `[ ]`. Typing `[ ] ` at the start of an item, or `- [ ] ` at the start of a line, makes a checklist item, Enter after one starts the next with an empty box, and Backspace at the start of its text takes the box off. Paragraph Type has Checklist too.
- A Search Actions field after the menu names finds any command by its name, in English or Japanese, or by another word for it, such as "dark mode" for Settings or "ソート" for Sort. Each result shows where the command is in the menus and its shortcut; one that cannot be used now is greyed with the reason. Alt+/ (Option+/ on a Mac) or Help > Search Actions… puts the cursor in it, Enter runs the highlighted command, and while the field is empty it lists the five commands you used most recently. On a phone it is at the top of All Actions, on the bar at the bottom of the screen.
- In a Markdown sheet's formatted view, Insert > Link… links the selected text to an address you type, or changes or removes the link the cursor is in, and Insert > Table adds a table of three columns after the paragraph with the cursor. Paragraph Type opens a short list under its button.
- A Markdown sheet recognizes a YAML frontmatter block at the top of the document (a `---` line, the YAML, and a closing `---` line). The preview and the formatted editor show it as a collapsed Frontmatter block above the text, and the file keeps its YAML exactly as written. Printing shows it expanded. Before, its `---` lines showed as horizontal rules and its YAML as paragraph text.
- The Print panel starts with a preview: how many pages the print takes and a small picture of each of the first six, redrawn as you change the paper, orientation, scale, rows per page or what to print. It is an estimate; the browser's print dialog shows the final pages.
- A selected shape or text box shows a small bar under it with Fill, Line and Edit Text. Fill and Line open the color picker under the button, with No fill and No line; Edit Text starts typing on the shape. Each change can be undone in one step. Pictures and charts have no bar: their settings are beside the sheet.

### Fixed

- On a phone held upright, switching a Markdown document to Markdown Text no longer opens the preview over the whole screen, which hid the text you were typing. The preview starts closed there, as it already did for JSON and YAML, and View > Preview or the toolbar's Preview button opens it.
- In a Markdown document, inserting a table right after pressing Enter at the end now puts the caret in the table's first cell, ready to type, instead of leaving it in the empty line below.
- On an upright phone, a new or opened YAML document started with its preview covering the text; it now starts with the text, as a JSON document does, and Preview opens the tree.
- An opened Markdown, JSON, YAML or text file's status bar said RSF Spreadsheet until you started editing or something else changed; it now names the file's kind, such as Markdown File, as soon as the file opens. Reopening a tab as another kind updates it at once too.
- On a phone or tablet, pressing and holding a shape, picture or chart opens its menu, as a right-click does. An iPhone or iPad could not open it before, so arranging or deleting a chart there meant searching for the command. A finger resting on an object no longer nudges it, and the menu that a press and hold opens on a cell no longer closes again when the browser treats the lift as a tap.
- On a phone or tablet, dragging a finger after a press and hold now selects the cells it passes over, and dragging the fill or move handle follows the finger. Before, the page scrolled instead, or the drag stayed on the cell it started on.
- While you type in a cell, the formula bar shows the same text, keystroke by keystroke. Before, it kept showing the cell's old value until the edit was committed. After Escape it shows the old value again.
- With Wrap Long Cell Text off, a cell being edited widens to the right as you type a line longer than the cell, one column at a time, up to the edge of the window. Before, the text wrapped inside the one-line box, so only its last few characters were visible.
- The status bar rounds the average of a selection to two decimal places more than the selected values have, so whole numbers average to 1,241.61 instead of 1,241.6111111111.
- A new chart is placed to the right of the whole table its data belongs to, so it no longer covers the table's other columns, and its settings open beside the sheet so you can choose its type and look straight away. On a phone it still goes under the table, and the settings stay closed.
- A new chart or shape is no longer placed on the first row when that row stays at the top while scrolling, where the row hid the object's top edge. It goes on the next row instead.
- The question before closing a file with unsaved changes, and the one before saving over a file changed elsewhere, open wide enough for their three buttons to sit on one row.
- The Conditional Formatting and Data Validation panels no longer open with a message about what is missing. It appears once you change something and the rule is still incomplete.
- A side panel title that is cut short, such as Keyboard Shortcuts, shows in full when you point at it.
- The SQL query builder's note names the Run Query button by its label.
- The Number Format panel starts with the currency of the display language: ¥ in Japanese and $ in English, as the currency shortcut already did.

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md).
