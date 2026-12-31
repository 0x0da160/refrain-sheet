---
type: domain-concept
title: Workbook and worksheet lifecycle
description: User-facing behavior of RSF workbooks and worksheets — worksheet kinds, add/rename/duplicate/delete/reorder as atomic undoable operations, naming rules, the two independent tab strips, and converting a CSV to a spreadsheet.
sources:
  - resource: ../../src/core/workbook/worksheet.ts
  - resource: ../../src/core/rsf/document.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Workbook and worksheet lifecycle

This is the user-facing companion to
[`../architecture/system-overview.md`](../architecture/system-overview.md)'s
"Workbooks and worksheets" section, which covers the code-level model
(`Worksheet` owns data, `RsfDocument` owns evaluation, the `…On(sheetId, …)`
delegation pattern). This file covers what a person experiences.

## Workbooks and worksheets

An `.rsf` file is a **workbook** (ブック) that can hold several
**worksheets** (ワークシート / シート). Each worksheet keeps its own grid,
formulas, row/column structure, filter, zoom, column widths, and selection —
switching worksheets restores exactly where you were on that sheet. A new
workbook starts with one worksheet named `Sheet1` (`シート1` in Japanese),
and a workbook always keeps **at least one** worksheet: the last one cannot
be deleted.

Plain CSV documents are single-sheet by definition. Their worksheet strip
is hidden (#456), and the worksheet commands are
disabled — converting to RSF is what unlocks multiple worksheets.

## Worksheet kinds

A worksheet has a **kind**: `grid` (every worksheet before the field
existed, and the default), `markdown`, `json`, `yaml`, or `text`
(`WorksheetKind` in `src/core/workbook/worksheet.ts`). A non-`grid` kind holds one
document as its sole content — its raw source lives in cell A1 — and is
rendered by a docked source/preview surface in the spreadsheet area instead
of the grid while that worksheet is active (`markdown`/`json`/`yaml` also
get a preview: the rendered document, or the structure as a tree;
`json`/`yaml` additionally get an
explicit, button-triggered Format/pretty-print action that never runs
automatically or on save; `text` has no preview panel, since there is
nothing to render beyond the source itself). None of these four kinds ever
carries formulas, styles, a filter, or a sort, none is ever evaluated as a
formula, and all four are excluded from CSV export (CSV has no analog for a
whole-sheet document). Each can instead be saved as a file of its own:
**File > Export > Export This Sheet as a File…** (also on the sheet tab's
right-click menu; `sheet.exportSheetText`) writes the source as UTF-8 to
`<sheet name>.md`, `.json`, `.yaml` or `.txt`, dropping the extension the
sheet name already has. How the file stores each kind (as its lines of
text) is covered by
[`../formats/rsf/json-document.md`](../formats/rsf/json-document.md) —
this file only describes what a worksheet kind means to the person editing
it.

A `markdown` worksheet opens **formatted** (見たまま; the Formatted /
Markdown Text buttons on the app toolbar and in View > Markdown;
`src/ui/markdown/visual.ts`), and Markdown Text shows its text with the
preview panel (View > Preview opens and closes it). The mode the
user picks holds for every Markdown worksheet until the page is reloaded; it
is not stored in the file. Find works in the text, so while the find panel is
open a formatted worksheet shows its Markdown (without the preview, which
would collapse the find panel in the shared dock) and goes back to formatted
when the panel closes, unless the user picked a mode meanwhile. In the
formatted view the document is shown rendered and each top-level block
(heading, paragraph, list, quote, code block, table cells) is edited in
place, with Paragraph Type…, Bold, Italic, Bulleted List, Code, Link… and
Table as commands on the app toolbar and in the menus (see
[`../ui/view-formatting-and-panels.md`](../ui/view-formatting-and-panels.md)). What is
stored is still the Markdown text in A1: an edit rewrites only the source
lines of the block it touched (`parseMarkdownRanges` gives each block's
lines, `blockToMarkdown` in
`src/core/markdown/serialize.ts` writes it back), so switching modes never
reformats the rest of a document. Enter starts a new paragraph,
Shift+Enter breaks the line, Backspace at a paragraph's start joins it to
the one before, and paste inserts plain text only. A YAML frontmatter block
at the top (`---`, the YAML, and a closing `---`; see
`src/core/markdown/frontmatter.ts`) is shown as a collapsed block above the
blocks and is read-only here, so it is saved exactly as written and edited in
Markdown mode. The preview panel shows it collapsed too, and printing shows it
expanded. Horizontal rules and anything the Markdown parser does not model are
edited in Markdown mode.

Each block has tools just above its top left corner
(`src/ui/markdown/block-tools.ts`, shown on hover or while the caret is in
the block, hidden when the sheet is locked):
a grip to drag it elsewhere, Move Block Up / Down (also Alt+Shift+↑/↓),
Add Paragraph Below, and Delete Block. A move reorders only the blocks'
source lines; the blank lines and anything else between blocks stay put,
and a blank line is added where two blocks would otherwise run together
(`moveMarkdownBlock` in `src/core/markdown/blocks.ts`). The empty
paragraph at the end, for new text, cannot be deleted. In Markdown mode
the editor and its preview scroll together.

Each of these worksheets has its own view settings, kept in the file with
the worksheet (`view` in RSF) and never taken from the file or browser
levels, which are grid defaults (`resolveZoom` / `resolveWrap` in
`src/app/state/view-layers.ts`): its **zoom** (100% until changed; the
View menu, the zoom keys, or Ctrl/Cmd + mouse wheel), **wrap** (on until
turned off with View > Wrap Long Lines or Alt+Z; off keeps each line on
one line and scrolls sideways, and is stored as `wrap: false`, which a grid
worksheet never stores), and **font** (View > Spreadsheet Font, grouped
into monospace and proportional). With no font chosen, JSON, YAML
and text show the fixed-pitch code face and Markdown the interface font.
Changing these on a text worksheet never changes the grid's last-used zoom
or wrap.

## Worksheet operations

Everything is available from the **Sheet** menu, the worksheet strip's
context menu (right-click a worksheet tab), and the keyboard:

| Action              | How                                                                                |
| ------------------- | ---------------------------------------------------------------------------------- |
| Switch worksheet    | Click a tab, `←` / `→`, `Home` / `End`, or `Ctrl+Alt+PageDown` / `Ctrl+Alt+PageUp` |
| Add worksheet       | The `+` button, or Sheet > New Sheet                                               |
| Rename worksheet    | Double-click a tab, `F2`, or Sheet > Rename Sheet…                                 |
| Duplicate worksheet | Sheet > Duplicate Sheet…                                                           |
| Delete worksheet    | Sheet > Delete Sheet                                                               |
| Reorder worksheet   | Drag a tab, `Alt`+`←` / `→`, `Alt`+`Home` / `End`, or the menu                     |

Drag-and-drop reordering is a convenience only — every reorder has a
keyboard and menu equivalent, and the strip announces the result to
assistive technologies. Worksheet tabs use a roving tabindex, so the whole
strip is a single tab stop.

Adding, renaming, duplicating, deleting, and reordering a worksheet are each
**one atomic operation** that Undo reverses completely — including a
deleted worksheet's data and the formula rewrites the change implied. See
[undo-redo-and-history.md](undo-redo-and-history.md) for what "atomic"
means from the user's side, and
[`../architecture/invariants.md`](../architecture/invariants.md) for the
implementation guarantee. Deleting a worksheet that holds content, a
filter, or non-default display settings asks for confirmation first, and
the confirmation states how many formulas elsewhere in the workbook will
become `#REF!`.

Duplicating a very large worksheet runs in cooperative time slices behind a
percentage progress indicator; the copy is built to the side and inserted
only once complete, so cancelling (or switching documents) leaves the
workbook exactly as it was.

## Worksheet naming rules

Worksheet names are trimmed, at most 100 characters, unique within the
workbook (ignoring case), and may not contain `:` `\` `/` `?` `*` `[` `]` or
control characters — the characters that would clash with formula-reference
syntax (see [formulas-and-references.md](formulas-and-references.md) for
cross-sheet reference quoting). The rename dialog validates as you type,
reports the problem inline in your language, and is IME-safe (pressing
Enter to commit a Japanese candidate never submits the dialog).

## Two independent tab strips

Worksheets appear in their own strip below the grid, separate from the
document tab strip above it:

| Strip                    | Lists                                     | Owner                |
| ------------------------ | ----------------------------------------- | -------------------- |
| Document tab strip (top) | open **documents** (files)                | `AppState.tabs`      |
| Worksheet strip (bottom) | **worksheets** inside the active workbook | `RsfDocument.sheets` |

Reordering one strip never affects the other.

## Converting a CSV to a spreadsheet

There are two ways to convert, both explicit and confirmed. Either way the
result is a workbook with **one** worksheet populated from the CSV, and the
source `.csv` is never modified:

- **File > This File > Convert to RSF Spreadsheet…** converts up front. It uses the
  CSV's current (including unsaved) contents and opens the result in a
  **new** `.rsf` tab; the source CSV tab and the file on disk stay open and
  unchanged. The command is enabled only for a CSV document that has not
  already been converted, and it shows a loading indicator while the sheet
  is built.
- **Implicit conversion** happens when an edit needs it — entering a formula,
  pasting a block that must grow the grid, inserting rows or copied cells,
  changing the columns of a JSONL file, or filling. Deleting rows, and
  inserting or deleting the columns of a CSV or TSV file, need none
  ([csv-preservation-guarantee.md](csv-preservation-guarantee.md)). After a
  confirmation, the current tab is converted in place: renamed to `.rsf` and
  detached from the original file, on this device or on Google Drive, so the
  source `.csv` can never be silently overwritten. A save under way ends first,
  and one asked for meanwhile saves the spreadsheet. The spreadsheet is in no
  file yet, so the tab counts as unsaved at once, whatever becomes of the edit
  it was converted for. That edit goes to the cells that were selected when it
  was asked for, also when others were selected while a large file was read.

Either way, what is typed while a large file is read is in the spreadsheet,
entered or not: the file is read again (`readUnchanged` in
`src/app/commands/long-read.ts`), and the spreadsheet comes once the typing
pauses (`src/app/commands/typing-pause.ts`), so that no word is cut in two. A
formula typed while the tab itself is converted does not bring the question up
again.

Converting is always a **lossy** move from the byte-preserving CSV model to
the spreadsheet values-only model — never a byte-identical copy — as
detailed in
[csv-preservation-guarantee.md](csv-preservation-guarantee.md) and
[`../formats/rsf/compatibility.md`](../formats/rsf/compatibility.md).
