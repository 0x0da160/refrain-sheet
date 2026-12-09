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

### Changed

- The landing page at refrain-sheet.com is rebuilt. It opens with a figure of one small CSV shown as the table you edit and as the bytes of the file: fix one cell and save, and only that cell's bytes change (the rest are counted and shown as kept). The page now reads as seven short chapters (why a CSV breaks, keeping the CSV as it is, the spreadsheet, phones, security, how it compares, FAQ) instead of rows of cards. The spreadsheet chapter shows the app large, with a switch between fixing a CSV and working with formulas, and each step can be clicked to jump to it. On a phone, the comparison table reads as one card per row. Links shared on social media now show a picture in the page's own language, taken from that figure.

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
