---
type: ui-concept
title: Copy, paste, fill, and Flash Fill
description: Clipboard formats, pattern-repeat paste tiling, Insert Copied Cells/Rows/Columns, the fill handle and AutoFill of series, moving a selected range, and Flash Fill's safe-transformation preview/refusal model.
sources:
  - resource: ../../src/app/clipboard-controller.ts
  - resource: ../../src/app/commands/paste-fill.ts
  - resource: ../../src/app/commands/fill.ts
  - resource: ../../src/app/commands/markdown-view.ts
  - resource: ../../src/core/markdown/formatted-copy.ts
  - resource: ../../src/core/markdown/backlog.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Copy, paste, fill, and Flash Fill

## Copy and paste

**Copy (Ctrl+C)** of any rectangular selection — including many rows × many
columns — produces tab-separated, newline-separated text (displayed values,
so formulas contribute their computed results), pasteable into other
spreadsheet software. An **internal clipboard** additionally keeps the raw
inputs and the copy origin, so pasting within the app preserves formulas and
adjusts their relative references.

**Paste (Ctrl+V)** pastes a rectangular block starting at the top-left
cell of the selected range (the active cell when a single cell is
selected), preserving its shape. Blank cells paste too: they clear the
destination, including a single copied blank cell, whose clipboard text is
empty and is pasted from the internal clipboard.

- **Pattern repeat.** When a larger destination range is selected and each
  of its dimensions is an exact multiple of the copied block's, the block
  tiles to fill the whole selection (references adjust per tile);
  otherwise the block is pasted once.
- **Number formats go along.** A cell without a number format takes that of
  the copied cell, because an input such as `0.12` says little without the
  format that shows 12%. The rest of the look stays behind (Paste Formatting
  brings it). A fill, a move and Insert Copied Cells do the same
  (`broughtFormats` in `src/app/state/entered.ts`).
- Text copied elsewhere is taken as if it had been typed (see "What typed
  text becomes" in
  [../domains/formula-functions-and-errors.md](../domains/formula-functions-and-errors.md)).
- In an RSF spreadsheet, a paste that reaches past the grid **grows it**
  (undoably, as part of the paste itself). A byte-preserving CSV never
  gains rows or columns silently — such pastes require the explicit RSF
  conversion (see [../formats/index.md](../formats/index.md)).

## Copy As

**Edit > Copy As** (also on the cell context menu) holds the copy formats
other than plain Copy. Each writes the selection's displayed values to the
system clipboard, leaving hidden rows out:

- **Copy Image** — a PNG that looks like the selection on screen, down to its
  row heights, fills, lines and turned text (`src/app/screenshot-export.ts`). Text
  that starts outside the selection is not in it.
- **Markdown Table ▸ First Row as Header / No Header** — a GitHub-Flavored
  Markdown table. A Markdown table cannot lack a header row, so No Header
  writes an empty one (`| | |`) and every selected row as data. `|` is
  escaped as `\|` and line breaks become spaces.
- **Backlog Table ▸ No Header / First Row as Header / First Column as
  Header** — Backlog's wiki table notation, `| a | b |` per row. The first
  row as header adds `h` after that row; the first column as header starts
  every row with `|~`. A line break in a cell becomes `&br;`, and a `|` in a
  cell becomes the full-width `｜`, because the notation has no escape for
  it.

The formatters are pure (`rangeToTextTable` in `src/core/clipboard.ts`).
The table formats are left out of the CSV-only minimal edition, like Copy
Image.

## Copying from a Markdown document

**Copy Table or Document As…** (`markdown.copyAs`: Edit > Copy As, the
toolbar, and the copy button above every block of the formatted view) asks in
a small list what to copy, the picked block or the whole document, and as what
(`src/app/commands/markdown-view.ts`). The picked block is the one that holds
the caret or was last pressed, so it works in a protected file, where nothing
takes the caret. In the Markdown text there is only the document to copy.

- **Formatted**, called Table on a table (`src/core/markdown/formatted-copy.ts`),
  puts two forms on the clipboard. The plain text is tab-separated, which every
  spreadsheet reads. The HTML beside it is what a spreadsheet takes when there
  is one, and a word processor or a mail keeps the marks, links and lists of.
  Only the HTML can say that a cell is text: codes with zeros in front, numbers
  with 16 digits or more and text that would be a formula carry
  `mso-number-format:'\@'` (Excel) and `data-sheets-value` (Google Sheets;
  LibreOffice reads it too). Other numbers and dates are left for the
  spreadsheet to read as such. A line break in a cell is marked
  `mso-data-placement:same-cell`, without which Excel starts a new row at it.
- **Markdown** is the source lines exactly as they are written.
- **Backlog Notation** (`src/core/markdown/backlog.ts`) follows Backlog's help
  page: the first row of a table is its header (`|h`), a line break in a cell
  is `&br;`, and a `|` becomes `｜`. Text that would be read as notation is
  escaped, and what the notation has no sign for (code inside a line, a
  column's alignment, a rule) becomes plain text or is left out.

A document's frontmatter is left out of the formatted and the Backlog copy.
The clipboard is written by the browser's copy command first and by the async
Clipboard API where that does nothing (`src/app/clipboard-write.ts`): the
command works on a page opened from a file and hands the HTML over unchanged.

## Paste Special

**Edit > Paste Special** has two commands, and **Ctrl+Shift+V /
Cmd+Shift+V** (while the grid has focus) runs one of them:

- **Paste Formatting Only** gives the selection the copied cells' styles
  and leaves values alone. It tiles over a larger selection like Paste, as
  one undoable entry, and needs a copy made in this app from a spreadsheet
  (RSF) document, because the system clipboard carries text only; it is
  disabled on a CSV document.
- **Paste Values Only** pastes the copied cells' calculated values: formula
  results instead of formulas, and numbers without their number format. Text
  stays text, also when it looks like a number (`="00123"`).
  Text copied from another app is pasted as by Paste.
  **Default for Ctrl+Shift+V** (owner decision, 2026-09-26).

Spreadsheets disagree on what Ctrl+Shift+V does, so **File > Settings…**
chooses which command the key runs; both stay on the menu either way, and
the menu shows the key beside the one it runs. The choice is stored in the
browser only (`src/app/settings.ts`). Text fields keep the browser's own
Ctrl+Shift+V (paste as plain text).

## Cut

**Edit > Cut** (also on the grid's right-click menu) and **Ctrl+X /
Cmd+X** copy the selection exactly like Copy, then clear the copied cells
as one undoable edit. Pasting afterwards is an ordinary paste of that copy,
so formula references adjust to the new position as they would after Copy;
to relocate cells with their references intact, use **Move Selected
Cells** (below). Ctrl+X goes through the browser's native `cut` event while
the grid is navigated, so text fields keep their own Cut. The menu command
uses the async Clipboard API; if the browser blocks it, nothing is cleared
and a notice suggests Ctrl+X, so a cut never loses data that did not reach
the clipboard.

## Insert Copied Cells / Rows / Columns

- **Edit > Paste Special > Insert Copied Cells…** (also on the cell context menu) inserts
  the most recently copied block at the selection by **shifting existing
  cells right or down**. Shifting down inserts whole rows across the sheet;
  shifting right inserts whole columns — this keeps every formula
  consistent: existing references adjust exactly like Insert Rows/Columns,
  and relative references inside the inserted formulas shift by their
  offset from the copied location. The whole insertion (structure + formula
  rewrites + values) is **one atomic undo step**. Structural insertion is
  spreadsheet-only, so on a CSV document the command explains and offers the
  explicit RSF conversion first.
- **Edit > Paste Special > Insert Copied Rows** / **Insert Copied Columns** insert the
  copied block as whole rows or columns. The placement rule (also stated by
  the completion notification): copied **rows go above the selection's top
  row**; copied **columns go to the left of the selection's left column**.
  Copied cells keep the columns/rows they were copied from when the copy
  origin is known (in-app copies); a system-clipboard block of unknown
  origin starts at column A / row 1. Each insertion is **one atomic
  undo/redo step**; on a CSV document the commands require the explicit RSF
  conversion (declining leaves the document untouched).
- Large pastes and insertions (above the threshold documented in
  [../architecture/system-overview.md](../architecture/system-overview.md)'s
  "Long-running operations" section) run behind the loading indicator with
  percentage progress.

## The fill handle, Fill Down, and AutoFill

The selection's bottom-right corner has a **fill handle**: drag it down or
right to copy the selected block, tiling its pattern and adjusting relative
references. **Ctrl+D / Cmd+D** (Fill Down) fills the selection from its top
row. Each fill is one atomic undo step. On a touch screen the corner is a
round selection grip instead, and the fill handle is armed for one fill
from the long-press menu's Fill > Fill by Dragging (see
[mobile-and-touch.md](mobile-and-touch.md)).

**Series (AutoFill).** A purely vertical or purely horizontal fill whose
seed lane holds **two or more** values that show one step continues the
series instead of merely repeating it (`src/core/fill-series.ts`). The step
is inferred per column (or per row) independently, and the new values are
written as the seeds are:

- **Numbers:** `1, 2, 3` → `4, 5, 6`; `10, 7` → `4, 1`, at the seeds' own
  decimal precision (`0.1, 0.2` → `0.3`, never float noise) and with their
  leading zeros (`01, 02` → `03`).
- **Dates** written as `2026-12-08`, `2026/12/8` or `2026年12月8日`: by days,
  or by months (and so by years) when they fall on the same day of the month
  or all on the last day of theirs: `2026-01-31, 2026-02-28` → `2026-03-31`.
  A month too short for the day gets its last day.
- **Text ending in a number:** `item-08, item-09` → `item-10`. The text
  before the number has to be the same in every seed.

The documented fallbacks — never a guess:

- a **single** seed copies its value,
- **formulas** keep relative-reference translation (never series
  inference),
- **mixed seeds, or steps that differ,** keep the plain copy/tile behavior,
  as does text whose last digits may not be a count of their own: a time
  (`10:55`), a short date (`12/30`), a year and month (`2026-11`), a price
  (`$1,900`), one decimal (`v1.9`), or more digits than a number keeps
  exactly, and
- a count goes no lower than 0: cells past it stay as they are.

**A CSV stays a CSV.** Fill Down, the fill handle and Flash Fill write plain
values into the fields a CSV already has, as typing or pasting does, so only
those fields change when it is saved. A fill that holds a formula, or
reaches past the rows or fields of the file, is offered the explicit
conversion first; declining it changes nothing. The CSV-only minimal edition
has the same commands and says it cannot do such a fill.

## Moving a selected range

Drag a selected rectangle's top-left **move handle** (or use **Edit > Move
Selected Cells…**, fully keyboard-driven, which asks for a destination) to
move the block elsewhere. A drag preview shows the source, the proposed
destination, and whether the drop is valid — an invalid drop is marked by an
outline and cursor, never color alone (see
[accessibility.md](accessibility.md) for that rule generally).

Moving carries values, formulas, and RSF-supported display state, and
rewrites references using a standard spreadsheet rule: **a reference to a
moved cell follows it to its new location — on the same worksheet or through
a cross-sheet reference — while every other reference is left as written**;
`$` absolute markers are preserved, and a range reference follows a move
only when it lies wholly inside the moved block (this reference-rewrite
guarantee is also recorded in
[../architecture/invariants.md](../architecture/invariants.md)). If the
destination already holds data, a confirmation states the target range and
the number of cells that would be replaced (Cancel is the default); an empty
destination moves without prompting. The whole move is one atomic, undoable
step; Escape cancels a drag before it commits; and it is RSF-only.

## Flash Fill

**Edit > Fill > Flash Fill…** (also on the cell context menu) fills a column by
inferring a pattern from examples already typed — entirely **offline and
deterministic**: no cloud service, no AI model, no telemetry, no dynamic
code (this determinism is also recorded as an invariant in
[../architecture/invariants.md](../architecture/invariants.md)).

- Type one or more example results at the top of a target column (e.g. a
  full name built from first-name and last-name columns), select a cell in
  that column, and run Flash Fill.
- The engine searches a fixed set of **safe text transformations** of the
  row's other columns: copying a column, joining columns with constant
  literal separators, taking a part of a delimiter-separated value (split),
  constant prefixes/suffixes, and simple casing normalization when the
  examples demonstrate it.
- A transformation is proposed **only** when it reproduces every example
  exactly _and_ every matching candidate agrees on every affected cell.
  Ambiguous examples (two patterns that would fill differently) change
  nothing — a localized explanation shows the conflicting outputs and asks
  for one more example instead of guessing.
- Before anything is applied, an **accessible preview** shows the inferred
  operation in plain words, the affected range, the cell count, a bounded
  before/after sample, and — when any non-empty cell would be overwritten —
  an explicit, counted overwrite warning. Applying requires pressing the
  confirm button; cancelling (or Escape) leaves the document untouched.
- Applying is **one atomic, undoable operation**. Large blocks are analyzed
  in cooperative time slices with an honest percentage, and the operation
  aborts cleanly — changing nothing — if the document changes meanwhile.
- A CSV document is filled as it is, unless a row of the block lacks the
  target field; then the conversion is offered first, as for every fill.
  **Ctrl+E / Cmd+E** runs it, taking
  precedence over the browser's search-box key (see
  [accessibility.md](accessibility.md)). The command is
  also fully keyboard-accessible through the menu and context menu.
