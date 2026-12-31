---
type: ui-concept
title: Find, Replace, Go to Cell, and Go to Line
description: The small find bar Ctrl+F opens, the Find and Replace side panel it widens into, Find Next / Find All with its result list, how a large file is searched to its last row, match case, bounded regex mode, Replace vs Replace All, occurrence search and highlights in text worksheets, RSF's workbook-wide search scope, and Go to Line in text worksheets.
sources:
  - resource: ../../src/core/search.ts
  - resource: ../../src/core/search-run.ts
  - resource: ../../src/ui/find/bar.ts
  - resource: ../../src/ui/find/search.ts
  - resource: ../../src/ui/find/words.ts
  - resource: ../../src/ui/find/searched-text.ts
  - resource: ../../src/core/markdown/shown-text.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Find, Replace, Go to Cell, and Go to Line

## Opening Find and Replace

**Ctrl+F / Cmd+F** opens the **small find bar** above the table
(`src/ui/find/strip.ts`, design system D-53): one row under the formula bar,
so it narrows nothing and covers no cell. It holds the find field, where
the find is ("3 of 12"; "No matches"; "Searching…" with the percentage read
while a large file is searched; a short "Check the search text" for
a query that cannot run, with the reason as its tooltip), Find Previous and
Find Next, **Replace and Find All**, and Close. Typing goes to the first
match at or after the selection as soon as there is one; Enter / Shift+Enter
step on. Escape or × closes it and puts the keyboard back where it was. On a
phone Replace and Find All shows only its icon.

Replace and Find All widens the bar into the **Find and Replace panel**: one
dockable side panel (the same `.side-panel` chrome, docking, and resizing as
the comments and Filter/Sort panels — see
[view-formatting-and-panels.md](view-formatting-and-panels.md)) holding both
the find and the replace fields, the options, the scope and Find All's list.
The bar and the panel are one find (`FindBar` owns the query, options and
matches); only one of them is shown, and the panel keeps the bar's text.
**Ctrl+H** (**Cmd+Shift+H** on macOS, where Cmd+H hides the app) opens the
panel with the caret in the replace field once there is a query; Ctrl+F
while the panel is open goes to its find field.
The older Ctrl+Shift+F / Ctrl+Shift+H still work. These keys are always the
app's, wherever focus is, and take precedence over the browser's own find
and history keys: the grid is virtualized, so the browser's find cannot see
rows outside the viewport anyway (see [accessibility.md](accessibility.md)).
Both commands are also in Edit > Find and Replace. Escape or the header's × closes
the panel.

## Find Next, Find Previous, and Find All

- **Find Next / Find Previous** (buttons, **F3 / Shift+F3** from anywhere,
  or Enter / Shift+Enter in the find field) move the selection to the
  next/previous matching cell (or, in a text worksheet, occurrence) with
  wrap-around, starting from the current selection, also one made by hand
  since the last move. The count line says when the search wrapped past
  either end. F3 opens the small find bar if neither it nor the panel is open.
- **Find All** lists every matching cell under the buttons: its reference,
  its worksheet in workbook scope, and its text. Clicking a row (or Enter /
  Space on it) selects and reveals that cell; the current match is marked
  in the list. After Find All the list follows the query as you edit it,
  until the query is cleared. The list shows the first 1,000 matching cells
  and says so when there are more; the count line always reports the total.
- Match counts (occurrences and matching cells) update live as you type,
  about 0.1 seconds after the last key. Enter or a button searches at once.
- Moving to a match is a view change only, never an edit, so it is not on
  the undo history.
- Search looks at each cell's **input**: the formula text for a formula
  cell, not its calculated result, so a replacement can only rewrite text
  the user typed.

## Large files are read to the last row

A search reads every row, however many there are. It runs about 12
milliseconds at a time and waits its turn among everything else the page has
to do, so typing, scrolling and closing come first (`FindSearch`,
`src/ui/find/search.ts`). A new query, an edit or another worksheet starts it
over, and closing Find ends it.

- **"No matches" and a total appear only once every row was read.** Until then
  the number has another name in the code (`partial` instead of `value`, the
  type `Scan` in `src/core/search-run.ts`), so it cannot be shown as the total.
- **Progress.** A search that takes longer than 0.15 seconds says "Searching…".
  The panel adds the rows read, the percentage and the matches so far, with
  **Stop Searching** beside them. The small bar has room for the percentage
  only; closing it stops the search.
- **After Stop Searching** the count line says "so far" with the rows searched,
  and the button becomes **Continue Searching**, which goes on from there.
  Find All continues too.
- **Moves do not wait for the whole file.** Next, Previous and Replace read the
  rows on their way before any others, and go to the match as soon as it is
  read, also after Stop Searching. The place ("3 of 12") follows once the total
  is known. A move that still waits for its rows is dropped when the user
  clicks or types elsewhere.
- **Memory.** Of many matches only the number is kept, by runs of rows. A run is
  read again when a move or the list needs its matches.

## Match case and regex mode

- **Match case** is an option; case-insensitive search safely folds at
  least ASCII.
- **Regular expression** mode uses JavaScript regex syntax. Replacement
  supports `$1`–`$9`, `${name}`, `$&`, and `$$`. Invalid patterns show the
  compile error inline instead of crashing.
- **Safeguard against catastrophic backtracking:** patterns are limited to
  **1024 characters**, and the work a pattern may take for one cell is limited
  too (`SafePattern`, `src/core/pattern/`). A cell that takes more ends the
  search there: what was found up to it is shown as "so far", with a message
  that asks for a simpler pattern. This mirrors the same bounded-search
  discipline the formula engine's wildcard matcher uses
  (`src/core/formula/criteria.ts`) — regex is never allowed to hang the UI on
  adversarial input.

## Replace vs. Replace All

**Replace** replaces the occurrences in the currently selected matching
cell, then advances to the next match. **Replace All** replaces every match
in scope as **one undoable operation**. In a text worksheet, Replace changes
only the selected occurrence (see the next section).

## Text, Markdown, JSON, and YAML worksheets

A text, Markdown, JSON, or YAML worksheet holds its whole text in one cell,
so the panel searches the text itself and treats **each occurrence** as a
match, where a grid treats each cell as one.

A Markdown worksheet is searched in the view it shows, and Find never
switches it. In the Markdown text, that text is searched. In the formatted
view, the text the reader sees is (`shownMarkdown`,
`src/core/markdown/shown-text.ts`): `**bold** text` is found as `bold text`,
and markup and link addresses are neither found nor replaced. Each piece of the
shown text knows its source characters, so Replace and Replace All change only
those, and bullets, numbering, nesting and addresses keep their bytes. All
Markdown worksheets show the same one of the two views, so workbook scope
searches and replaces them alike (`src/ui/find/searched-text.ts`, and
`replaceIn` in `src/app/commands/range-ops.ts`). Switching the view while Find
is open searches again in the new one.

The formatted view marks its matches with the CSS Custom Highlight API
(`src/ui/markdown/formatted-find.ts`), because a `<mark>` put into text that is
being edited would split it and be read back as content. A browser without
that API still goes to each match. Going to a match in the frontmatter opens it.
Closing Find with Esc selects the match in the document.

- **Next / Previous** select the next or previous occurrence in the editor
  and scroll it into view; keyboard focus stays in the panel. Next continues
  from the end of the selection and Previous from its start, so a caret the
  user moved by hand is respected.
- **Find All** lists each occurrence by its line and column (such as `2:9`),
  or in a formatted Markdown worksheet, which shows no line numbers, by its
  number in the list, with its line shown and that occurrence marked. A line longer than 120
  characters shows a window around the occurrence.
- **Highlights** shade every occurrence in the editor and outline the current
  one (in the formatted view, which cannot outline, the current one is filled). Above 2,000 occurrences in one text, only the current one is shaded.
  Typing drops the shading until the text commits, about 0.7 seconds after
  the last keystroke, and the shading then returns.
- **Replace** changes the selected occurrence and selects the next one,
  wrapping within this text. If the selection is not on an occurrence, Replace
  changes nothing and moves to the next one, saying so in the count line.
- **Replace All** commits typing still waiting in the editor, then changes
  every occurrence in scope as **one** undoable step. In workbook scope that
  includes every other worksheet.

A grid cell keeps one match per cell, and the cell's occurrences are shaded in
its text. Some matches are found and counted but not shaded, because the find
reads a cell's input while the cell shows something else: a formula cell (the
formula is searched, its result is shown), a number with a number format, and
a rich-text cell.

## Workbook-wide scope (RSF)

RSF workbooks can search the **Current Sheet** (the default) or the
**Entire Workbook**. A plain CSV document is single-sheet by definition, so
the scope selector is disabled there with an explanation.

In workbook scope:

- Match counts name how many worksheets contain matches.
- Next / Previous activate the worksheet a match lives on before revealing
  it, and wrapping past the last match to the first, or back, is announced.
- Workbook-wide **Replace All** first shows a confirmation stating how many
  worksheets and cells it will change, applies across every matching
  worksheet as **one** undoable step, and reports any cells skipped because
  they changed during the operation.
- Navigation resolves worksheets by a **stable id**, so a rename, reorder,
  or deletion after a search can never send the user to the wrong place —
  the same stable-id discipline the worksheet strip uses (see
  [tabs-and-worksheet-strip.md](tabs-and-worksheet-strip.md)).

## Go to Cell

**Edit > Find and Replace > Go to Cell…** jumps the selection straight to a typed cell
reference (e.g. `B12`); **Ctrl+G / Cmd+G** opens it from anywhere. See
[selection-and-navigation.md](selection-and-navigation.md) for its full
behavior — it is covered there alongside the cell-reference box it shares a
row with, rather than duplicated here.

## Go to Line

**Edit > Find and Replace > Go to Line…** puts the caret at the start of a line
of a text, JSON, YAML or Markdown worksheet, in view, and nothing is written, so
a protected file takes it too. **Ctrl+G / Cmd+G** opens the command that applies
to the worksheet in front: Go to Line on one of text, Go to Cell on one with
cells. The other stays on the menu, disabled, and its tooltip names the one to
use.

- The dialog is Go to Cell's (`promptPlace`, `src/ui/dialogs/sheet-ops.ts`),
  seeded with the caret's line and saying how many lines there are. Full-width
  digits count; anything but a line of the text leaves OK disabled.
- It works on the text itself. The formatted view of a Markdown document shows
  no lines, so there the command is disabled and Ctrl+G says how to switch.
- On a touch screen the line is marked and the text does not take the keyboard,
  so the on-screen keyboard does not cover it.
