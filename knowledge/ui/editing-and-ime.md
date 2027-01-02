---
type: ui-concept
title: Editing and IME safety
description: Inline cell editing, the formula bar as a second edit surface, multi-line editing, function suggestions and the argument hint, editing a protected file through the protection banner, text being typed when a file opens, and the user-facing flow behind the IME-safe hidden "sink" textarea.
sources:
  - resource: ../../src/ui/grid/index.ts
  - resource: ../../tests/ui/grid/ime-composition.test.ts
  - resource: ../../src/ui/banners/protection.ts
  - resource: ../../tests/ui/banners/protection.test.ts
  - resource: ../../tests/ui/shell/open-while-typing.test.ts
  - resource: ../../src/ui/formula-autocomplete.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# Editing and IME safety

## Starting an edit

A cell enters edit mode four ways: **click** to select then **double-click**,
press **F2**, or simply **start typing**. Inline editing never shifts the
table layout — the editor is laid over the cell's existing box, not inserted
into the flow. **Enter** commits and moves the selection down one row;
**Esc** cancels the in-progress edit and restores the prior value.

The **formula bar** above the grid is a second, always-visible edit surface
for the same selected cell: **Enter** applies the edit and moves down,
**Alt+Enter** inserts a newline, and **Esc** restores the value the cell had
when it was selected. In both surfaces **Ctrl+Enter / Cmd+Enter** applies
the edit and stays on the cell. Going to another cell applies it too, to the
cell it was typed for. The grid asks the formula bar to do so before the
selection moves (`Grid.onCommitOutside`), because the bar then shows the newly
selected cell and has lost the typed text by the time it loses the focus.

The two surfaces show the same text while either is being typed in. Text
typed in the formula bar appears in the cell at once, and text typed in the
cell (including an IME composition, Alt+Enter, and a reference added by
clicking a cell) appears in the formula bar. Once the cell editor closes, the
formula bar shows the cell's value again: the new one after a commit, or the
old one after Esc. The grid hands the editor's text to the formula bar
through `Grid.onEditorTextChange`; the bar leaves its text alone while it has
focus itself. On a phone with the on-screen keyboard up, the formula bar is
the input bar above the keyboard, with Discard and Apply for either surface
(see [mobile-and-touch.md](mobile-and-touch.md)).

**Ctrl+; / Cmd+;** enters today's date and **Ctrl+Shift+; / Cmd+Shift+;**
the current time, from the device clock, as text like `2026-09-25` and
`13:45`. While editing (cell editor or formula bar) they go in at the
caret; with the grid focused they replace the active cell's value as one
undoable edit (also **Edit > Fill > Today's Date** and **Current Time**). The time key is matched
by the `:` character, so it is Ctrl+Shift+; on a US layout and Ctrl+: on a
Japanese one; Ctrl+Shift+; on a Japanese layout produces `+`, which stays
the browser's zoom-in (`src/app/shortcuts.ts` `dateStampKeyOf`). Both surfaces stay in sync with the active cell and
behave identically for formula autocomplete and pointer-entered references
(see [selection-and-navigation.md](selection-and-navigation.md)).

## Editing a protected file

Every opened file starts **protected** (`Tab.readOnly`, design system D-57),
so it cannot be changed by mistake; a new blank document starts editable.
While a file is protected, a **Start Editing** button beside the toolbar turns
protection off (`src/ui/banners/protection.ts`). "Protected" in the status bar,
the lock on the document tab and File > Protect File say the same thing. There
is no banner until an edit is refused (design system D-96).

Nothing about protection is a modal dialog any more:

- **Text typed into a protected cell stays in the cell editor.** Enter (or
  Tab) keeps the editor open with the text and shows a banner in the warning
  colours: "Opened with protection on" (or "Protection is on" once the person
  has turned it on again themselves), "Press Enter to start editing and make
  this change, or Esc to keep the file protected", and Start Editing as the
  primary button. It is an `alert`, read out as it shows. On a desktop it lies
  over the toolbar, so the sheet does not move under the pointer; on a phone it
  is a row under the toolbar.
- **A second Enter, or Start Editing,** turns protection off and commits
  the text, moving as the first key would have (`EditSession.askToStartEditing`).
- **Esc** discards the text and the file stays protected. **Any other key,
  a press outside the banner, or another document** drops the request too
  (the key still does its own work), so a later Enter can never make a
  stale edit. A held Enter repeats and an input method's keys never answer.
- **Any other refused edit** (a paste, Delete, the formula bar, a command
  that needs the file converted to RSF, Reopen as) asks the same way through
  `NotifyPort.requestEditing`; the next Enter makes it. A newer refusal
  replaces an older one.
- **A text, JSON, YAML or Markdown sheet** asks as soon as typing, a paste or a
  cut begins (`src/ui/shell/text-sheets.ts`), and Enter or Start Editing puts
  in the character that was typed. Moving, selecting and copying do not ask.
- **Restoring a version and Clear Version History** cannot be chosen while the
  file is protected, since neither can be undone
  (see [version-history-and-snapshots.md](../domains/version-history-and-snapshots.md)).

"Protect" is the file's term (protected, Unprotect File, Start Editing);
"lock" is used only for a worksheet's lock (Sheet > Lock Sheet), which still
asks in a dialog because it was set on purpose.

A locked worksheet can have **cells to fill in**, such as the blanks of a form
(Data > Check Values > Allow Editing While Locked, `unlocked` of a cell's style):
values go into those, typed, pasted, filled or moved, with the number format they
bring, as long as every cell of the change is one of them
(`WriteGuards.refuseLockedSheetWrite`). A new look, rows, columns and everything
else about the worksheet stay locked. Clear Formatting leaves the setting. Tab
and Shift+Tab go from one such cell to the next, row by row, and from the last one
out of the grid (`src/app/state/unlocked-cells.ts`). The ranges an `.xlsx` file
lets anyone edit become such cells; those that take a password stay locked.

## When something opens while you type

What takes long comes to the front by itself, without a click: a large file, a
file from Google Drive, a comparison of two files, a sheet made from a CSV file.
The user may be typing in another file by then. What is typed so far is taken
into that file first, as clicking elsewhere does, whether it is in a cell, the
formula bar, a text sheet, a sheet's name or a shape
(`GridActionsPort.commitTyping`, implemented in `src/ui/shell/surfaces.ts`). It
is one undoable step there. The keyboard then goes to the sheet, so what comes
to the front can be used with it at once. `FileIoCommands.show` does it for
every file that opens in a tab; whatever else changes the tab or the sheet in
front after a wait calls it too (`tests/ui/shell/open-while-typing.test.ts`).

## Multi-line editing

Both the inline editor and the formula bar are multi-line surfaces:
**Alt+Enter** inserts a line break at the caret (replacing any active
selection) without committing the edit, moving the selection, or opening a
menu. A multi-line value round-trips through CSV (the edited field is quoted
per the minimal-diff rules — see
[../formats/index.md](../formats/index.md)), through RSF, through undo/redo,
through copy/paste, and through Wrap Long Rows, which grows the row to fit
the extra lines (see
[theming-and-visual-system.md](theming-and-visual-system.md) for the
row-height/wrapping model).

### The row grows while you type

The row of the cell being edited follows its text **as you type**, so a line
break shows at once instead of after the edit is committed. A typed
Alt+Enter, a pasted multi-line value, and (with Wrap Long Cell Text on) text
that wraps at the column width all grow the row, up to the same 12-line cap a
wrapped row has (224 px at 100% zoom). Deleting lines shrinks it again, and
Escape restores the row, since nothing is committed until the edit is.

- The text sits at the **top** of the cell, so the first line stays visible
  when the row is taller than its text; the editor and the committed cell use
  the same line spacing, so the text does not jump when the edit is committed.
- With Wrap Long Cell Text **off**, only the text's own line breaks count.
  A line too long for the cell never wraps inside the editor: the editor
  widens to the right instead, a whole column at a time, up to the right edge
  of the visible grid, and past that edge the line scrolls sideways with the
  caret (`EditSession.editorWidth`). Only the editor widens; the cells under
  it keep their widths and contents, and committing shows the value as a
  non-wrapping cell does. Committing a value that contains a line break
  makes its cell wrap (a CSV table wraps as a whole).
- A cell whose row the person sized (Format > Row Height…) keeps that height.
- The formula bar is not part of this: it is a separate, fixed field.
- The setting **Settings… > Grow the row while typing a line break or pasted
  lines** turns it off (on by default). It is stored in this browser only,
  and is read when an edit opens.
- While an IME composition is active, the row waits for the composition to
  end, so a composing character never changes the layout under the IME.

## Function suggestions and the argument hint

Both edit surfaces share one `FormulaAutocomplete` (`src/ui/formula-autocomplete.ts`).

- **Suggestions.** Typing a name after `=` (or after an operator, `(` or
  `,`) lists the functions that start with it, each with its signature and
  description. The name typed in full comes first, then the most used
  functions in a fixed order (`COMMON_FUNCTIONS` in
  `src/core/formula/completion.ts`: SUM, AVERAGE, IF, COUNT, COUNTA, MAX, MIN,
  ROUND, VLOOKUP, XLOOKUP, …), then the rest by name, so `=SU` offers SUM
  and SUMIF before SUBSTITUTE. Up/Down move, Enter or Tab insert `NAME(`,
  Esc closes the list and keeps editing. The defined names of the workbook that
  start with the word come before them, with what they stand for
  (`nameChoices` in `src/app/state/names.ts`), but after a function that is there
  in full. A name that is there in full closes the list, so that Enter ends the
  edit.
- **The argument hint.** While the caret is in a call's arguments and no
  name is being completed, the same place shows the call's signature with
  the argument being typed in bold and underlined, and the description:
  `=VLOOKUP(A2, A2:E7, ` marks `col_index`. The innermost call wins, a
  bracket that is not a call belongs to the call around it, and commas in a
  string or a quoted sheet name do not count (`callAtCaret`). Past the named
  parameters of a function that takes more, the last group repeats
  (`signatureParameter`: `value` for SUM, `range1, criterion1` for
  COUNTIFS). It follows the caret when typing, clicking, or moving with
  Left, Right, Home and End, and never takes a press, so a cell under it can
  still be pressed to insert a reference. It is a polite `role="status"`
  region whose text changes only when the argument changes.

## Reference toggle (F4)

While a formula is being typed in the cell editor or the formula bar,
**F4** cycles the reference at the caret through `A1` → `$A$1` → `A$1` →
`$A1` → `A1`; a range (`A1:B10`) changes both ends together. Text inside a
string literal and function names such as `LOG10(` are never touched, and
F4 does nothing when the field is not a formula or no reference touches the
caret. The pure text logic is `src/core/formula/ref-toggle.ts`. Outside
text editing F4 does nothing (File > New has no shortcut).

## Visual feedback while editing

- Edited cells are tinted yellow; hovering one shows the original value as a
  plain-text tooltip, labelled "Before the change: …". A brand-new CSV (File > New > CSV) has no original
  file to differ from, so nothing is tinted until its first save; from
  then on, edits since the last save are tinted as usual.
- A formula cell has a small green mark in its bottom-left corner (its result
  stays in the text colour), and a comment puts a mark in the top-right corner. The
  meaning is in each cell's tooltip, which names the mark before its
  content ("Formula: =C2*D2", "Comment: …", one line each when a cell has
  both), and in Formula Help's second section, "Formula cells in the sheet",
  which also covers an error's bold red code. No legend stays on screen.
- Right-click a cell for **Revert Cell to Original**; **Edit > Unsaved Changes >
  Discard All Edits** discards every edit in the document as one undoable step.
- The active cell's row is highlighted while a single cell is selected;
  a multi-cell range shows no row highlight, since the range fill already
  shows where the selection is. Whole-row selections stay highlighted.
  With **View > Grid Look > Banded Rows** on (off by default, stored on this device
  only), unselected rows alternate with a faint tint; the selection and
  the selected-row highlight still show over it.
- The inline-editor / formula-bar usage guidance (Enter commits and moves
  down, Alt+Enter inserts a newline, Esc cancels, `=` starts a formula in
  RSF) is not persistent chrome — it is a **tooltip** on both surfaces plus
  an equivalent ARIA description announced on focus. **Show tips while
  editing** in File > Settings… turns it on and off (default: on); the preference lives only in
  `localStorage`, never in a document, and the tooltip never obscures the
  active cell, the caret, autocomplete, or IME composition UI.

## IME safety — the user-facing flow

Japanese/CJK IME input is safe **from the first keystroke**. This is the most
safety-critical piece of the editing surface: a composition that leaks its
first Romaji character as a literal Latin letter, or that starts in a
non-editable element and has to be re-parented mid-composition, is a
data-corrupting bug class for CJK users specifically.

What the user experiences:

1. The grid's keyboard target is a **permanently mounted, hidden text field**
   (informally "the sink") that keeps DOM focus while the user navigates the
   grid with the mouse or arrow keys — even though no cell is being edited
   yet.
2. Because the sink is already an editable text field, an IME composition
   that begins the instant the user starts typing on a selected cell starts
   **inside an already-editable element** — never in a `<div>` or other
   non-editable node that would have to be swapped out mid-composition.
3. Typing **promotes that same element in place** into the cell editor: it
   is never re-parented and never re-focused mid-composition. The first
   Romaji character therefore joins the IME composition instead of being
   committed as a literal character.
4. The key that started the edit is **never synthesized** from `keydown` /
   `keypress`, and is never consumed by application logic while a
   composition is active — editing is driven entirely by the standard
   `beforeinput` / `input` / `composition*` events and `isComposing`.
5. While a composition is active, the editor stays mounted and focused, and
   **Enter / Esc / arrows / autocomplete belong to the IME** — Enter confirms
   an IME candidate, never the cell — until composition completes.
6. The same guards apply to the **formula bar**, the second edit surface.

This file describes the user-visible editing flow this architecture
produces. The underlying guarantee — "no printable character is ever
synthesized from `keydown`, composition never starts in a non-editable
element" — is recorded as an invariant in
[../architecture/invariants.md](../architecture/invariants.md) (see its "IME
safety" bullet); that file is the durable guarantee tests protect, this file
is how it reads from the keyboard. `tests/ui/grid/ime-composition.test.ts`
covers composition detection (`isComposing` / `keyCode` 229 / a tracked flag),
typing opening an empty editor without synthesizing the key or calling
`preventDefault`, Enter/Esc belonging to the IME while composing, the editor
surviving a rerender mid-composition, and the formula bar's own composition
guard.

The mobile/touch variant of the same "focus without popping the keyboard"
technique — marking a field `readOnly` for a tap-to-select focus, then
restoring it, and for the sink also `inputmode="none"` until an edit starts —
is a related but distinct mechanism; see
[mobile-and-touch.md](mobile-and-touch.md). `inputmode="none"` only keeps the
on-screen keyboard down: the sink stays editable, so a physical keyboard's
first keystroke and IME composition still start inside it.
