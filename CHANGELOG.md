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

- Opening an .xlsx file brings in its formulas, number and date formats, fonts, colors, borders, alignment, column widths and row heights, frozen panes, filters, conditional formatting, data validation, comments, pictures, shapes and charts. Before, only the values were read, and dates came in as plain numbers.
- After an .xlsx file opens, a list shows what could not be kept, such as merged cells or a function the app does not have, with how many there are and where the first one is. A formula whose result would differ from the one in the file comes in as the value in the file, so no number changes silently.
- File > Export > Export as XLSX… writes a spreadsheet with its formulas, formatting, sizes, frozen panes, filters, conditional formatting, data validation, comments, pictures, shapes and charts, and lists anything the format cannot hold. To write results instead of formulas, turn on Replace formulas with their results.
- Formulas can use the power operator (`=A1^2`), a percent sign (`=A1*8%`) and numbers with an exponent (`=1.5E3`). Date formats can show times, Japanese eras, and months and days without a leading zero.

### Changed

- An .xlsx file is now compressed, so exported files are smaller. A large file no longer freezes the window while it is written.

### Fixed

- In the dark theme, text on a light cell fill is dark, so it can be read. A text color you chose for the cell stays as it is.

## [0.11.1] - 2026-12-22

### Added

- A vivid palette for the colors you give to cells, text, borders, sheet tabs, shapes and charts. Switch between Standard and Vivid beside Palette where you choose a color; the choice is remembered. The ready-made colors for text selected inside a cell follow it. Colors already in your files stay as they are.
- Long lists to choose from have a search box: type to narrow the list. A time zone is found by its city, its name in your language, its country or its offset ("Tokyo", "Japan", "+9"). The lists of fonts and columns work the same way once they are long.

### Changed

- The look you could try in 0.11.0 is now the default for everyone, including those who left it off. To go back for now, turn on File > Settings… > General > Use the previous look; a later version will remove it.
- The new look now reaches every part: folders of sheets and side panels when they are folded, buttons that are pressed in, the function suggestions, the JSON and YAML tree, the Markdown preview, notes and help. Everything that folds has the same arrow, and side panels that share a side show which one is open.
- The swatches in the color picker are as wide as the picker, so they are easier to hit.
- The text of the menus, tabs, panels and dialogs is one step smaller with a mouse (13px). Text on a touch screen and in the cells keeps its size.
- Fonts are chosen from one list in two groups, Monospace and Proportional, in place of the separate Proportional Font switch. The list holds only the fonts your device has, and the menu writes each name in its own font. A file that names a font you do not have keeps the name and says that another font is shown.
- Details in the status bar is a table of names and values under the headings File, Format and Contents.
- Settings keeps one height when you move between its categories. Other dialogs ease to a new height instead of jumping, with their top edge in place.

### Removed

- The Density setting. Bars and buttons have one size with a mouse and one for touch, the same as Standard before.
- The pixel-art pets.

### Fixed

- On an iPhone, an iPad or another touch screen, opening a panel, a dialog or a small window no longer brings up the keyboard or a list by itself. They open when you tap a field.
- With more files open than the tab row can show, the tab of the file in front is scrolled into view, and the row no longer jumps back to its start while you type.
- In the hybrid theme (dark bars around a light sheet), the filter buttons in a header row, the marks on found text, the outline of the print area and the frame of the cell you are typing formatted text in take the sheet's light colors instead of the bars' dark ones.
- In the Markdown editor, the buttons of the next block no longer cover the text you are typing.

## [0.11.0] - 2026-12-22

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

## Older versions

Earlier series are archived, unchanged, one file per minor version:
[0.10.x](docs/changelog/0.10.md) ·
[0.9.x](docs/changelog/0.9.md) ·
[0.8.x](docs/changelog/0.8.md) ·
[0.7.x](docs/changelog/0.7.md) ·
[0.6.x](docs/changelog/0.6.md).
