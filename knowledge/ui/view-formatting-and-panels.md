---
type: ui-concept
title: View, formatting, and dockable panels
description: Filter, Sort, Clean Up Values, Data Validation, Conditional Formatting, and Cell Formatting as a functional group — what's saved vs session-only — plus the shared dockable-panel chrome those and other panels use.
sources:
  - resource: ../../CHANGELOG.md
  - resource: ../../src/ui/dialogs/shared.ts
  - resource: ../../src/ui/dialogs/side-panel.ts
  - resource: ../../src/ui/dialogs/form-layout.ts
  - resource: ../../src/ui/dialogs/help-panels.ts
  - resource: ../../src/ui/dialogs/release-notes.ts
  - resource: ../../design-system/docs/decisions.md
  - resource: ../../src/app/scene.ts
  - resource: ../../src/app/prefs/toolbar.ts
  - resource: ../../src/ui/source/code-editor.ts
  - resource: ../../src/ui/source/line-reader.ts
  - resource: ../../src/ui/source/data-marks.ts
  - resource: ../../src/ui/data-tree-view.ts
  - resource: ../../src/core/clean-up.ts
  - resource: ../../src/app/commands/clean-up.ts
  - resource: ../../src/app/commands/convert-text.ts
  - resource: ../../src/core/csv/char-check.ts
  - resource: ../../src/ui/char-check-panel.ts
  - resource: ../../src/core/csv/import-check.ts
  - resource: ../../src/ui/import-check-panel.ts
  - resource: ../../src/core/csv/learn-check.ts
  - resource: ../../src/ui/import-check-sheets.ts
  - resource: ../../src/ui/dialogs/csv/check-form.ts
  - resource: ../../src/core/csv/import-fix.ts
  - resource: ../../src/app/commands/import-fix.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:14Z
---

# View, formatting, and dockable panels

Five RSF-only commands — **Filter**, **Sort**, **Data Validation**,
**Conditional Formatting**, and **Cell Formatting** — share a menu location
(Sheet/Format/Data) and a UI shell (the dockable side panel, below), but
differ sharply in one dimension: **what survives a save**.

| Feature                    | Saved to `.rsf`?                           | Undoable?                                                                   | Marks document dirty? |
| -------------------------- | ------------------------------------------ | --------------------------------------------------------------------------- | --------------------- |
| **Filter**                 | Yes (the worksheet's `filter`)             | Yes (as one atomic step; moving or clearing it via structural edits is too) | Yes                   |
| **Cell Formatting**        | Yes                                        | Yes (one atomic history entry per change)                                   | Yes                   |
| **Sort**                   | No — session-only view state               | No                                                                          | No                    |
| **Data Validation**        | Yes (the worksheet's validation rules)     | Yes (one atomic history entry per change)                                   | Yes                   |
| **Conditional Formatting** | Yes (the worksheet's `conditionalFormats`) | Yes (one atomic history entry per change)                                   | Yes                   |

This split is deliberate and recorded as an invariant in
[../architecture/invariants.md](../architecture/invariants.md) ("Filter =
hide only, never mutate" and "Sort = display order only, never mutate"):
Filter, Cell Formatting, Data Validation and Conditional Formatting change
what reopens with the file; Sort is purely how the current session looks at
the data, cleared the moment the sort is cleared or the tab closes.
Conditional Formatting was session-only too until its rules were saved
(`conditionalFormats`, see
[../formats/rsf/json-document.md](../formats/rsf/json-document.md#conditional-formats)).

All five are **RSF only** — on a plain CSV document each explains that it
requires converting to RSF first and changes nothing (see
[../formats/index.md](../formats/index.md) for the CSV → RSF conversion
model).

## Filter

**Data > Filter…** (also the ▼ button in a filtered range's column header,
and the grid context menu) hides rows that do not match criteria —
**visually only**; row identity, formulas, references, widths, heights, and
undo/redo are all preserved.

- **Range and header.** The filter covers the selected rectangle, or the
  detected data block around the active cell; the first row is treated as
  a header (never hidden) by default, shown and changeable in the dialog.
- **Criteria.** Text (contains / does not contain / equals / does not
  equal / begins with / ends with / blank / not blank / matches or does
  not match a `*`/`?` pattern), number (=, ≠, >, ≥, <, ≤, between), date
  (on / before / after / between dates; today, yesterday, this or last
  month, this or last year, the last N days), rank (top or bottom N rows or
  N %, above or below average), and a searchable, bounded list of the
  column's distinct displayed values with how many rows hold each.
  Conditions within one column combine with a documented AND/OR choice
  (the value list is an extra AND clause); different columns always
  combine with AND. The operator list is grouped by kind.
- **What a condition reads.** Text conditions and the value list read the
  displayed text; a column's "ignore case and width" choice (`fold`, on for
  a new column, off for one saved before it existed) folds text conditions
  with NFKC and lower case. Number and rank conditions read the number a
  cell holds whatever its number format, and otherwise parse the displayed
  text leniently (`1,200`, `¥1,200`, `12%`, full-width digits;
  `parseFilterNumber`). Date conditions read `2025-04-01`, `2025/4/1` and
  `2025年4月1日`. Relative dates count from today in the workbook's time
  zone (a CSV table: the device's), fixed when the filter is applied or
  reapplied. Rank thresholds are measured over every data row of the
  range, not just the rows other columns leave visible.
- **Quick routes.** The cell menu's Filter & Sort submenu has Filter by
  This Cell's Value (keep only that value) and Hide This Cell's Value (out
  of the value list, or a "does not equal" / "is not blank" condition),
  making a filter over the data block when there is none. Reapply Filter
  (cell menu, column menu, Search Actions — not the Data menu, which is at
  its item cap) re-evaluates against the cells as they are now and grows
  the range over rows typed directly below it; re-evaluating alone is not
  an undo step, growing is. Ctrl+Shift+L toggles Filter & Sort from
  Headers.
- **Value lists.** The panel's and the column menu's lists count only rows
  the other columns' criteria leave visible (read off the hidden-row
  snapshot when the column itself has no criteria) and are remembered per
  document while its revision, sheet, filter and hidden rows are unchanged.
  Scans and evaluation run in time slices of up to 2^18 rows, ending on the
  scheduler's time budget rather than its small default cap.
- **Hidden-row safety.** Copy, fill, clear, Flash Fill, and selection
  statistics operate on visible rows only; keyboard navigation skips
  hidden rows. Delete Rows deletes only the visible rows in the selection
  (the confirmation counts both), as one step. Row/column insertion or
  deletion moves the filter with its rows and columns in the same undoable
  step, and the rows it hid stay hidden (`shiftFilter`, `shiftHiddenRows`);
  a deleted column's criteria go with it, and the filter is cleared only
  when its header row or every row or column of it is deleted. Moving rows
  or columns still clears it.

## Sort

**Data > Sort…** reorders how rows _display_ by up to **8 compound sort
levels** (column + ascending/descending) — visually only, exactly like
Filter's hide-only model, but never persisted. Numbers compare numerically
and come before texts, which compare by code-point order; descending is the
other way around; blanks sort last in both directions;
ties keep original relative order (a stable sort). Only rows the active
filter leaves visible participate. **Editing is disabled inside the sorted
range** while a sort is active (the header stays editable) — clear the sort
to edit again. Row/column insertion or deletion drops the sort outright.

## Clean Up Values

**Data > Clean Up Values** holds six tools that rewrite values, each in
its own dialog: Trim Spaces, Full-width and Half-width, Uppercase or
Lowercase, Remove Line Breaks in Cells, Pad Numbers with Zeros, and
Replace in Column. A column header's right-click menu has the same six,
and Split Column… (below), under Clean Up Values. The transforms are pure
functions of one value (`src/core/clean-up.ts`); the command side
(`src/app/commands/clean-up.ts`) decides the target and applies the result.

- **Target.** The selected range; or, when one cell or whole columns are
  selected, the whole columns down to the last row with data, with row 1
  left as it is by default (a checkbox includes it). Rows the active
  filter hides and formula cells (RSF) are never changed.
- **Count first.** The dialog asks the command layer to count before
  anything is written: how many cells would change, out of how many, and
  the first six before and after. The count runs in time slices and a
  newer count cancels an older one; typing waits 200 ms. The apply button
  names the count and stays off until the count for the options on
  screen is in and is above zero.
- **One edit.** Applying is one `bulkEdit` (one history entry, one
  Ctrl+Z), built again from the values as they are at that moment, so the
  ordinary write guards (protection, locked sheet, sorted range,
  validation) apply. A protected file asks to start editing (and a locked
  sheet to be unlocked) before the dialog opens, as Remove Duplicate Rows,
  Run Steps and Delete Rows do before theirs, so the edit is applied, announced
  and logged as a saved step when it is confirmed rather than replayed
  later by the guard. On a CSV file the changes use the original-value
  convention (`before`/`after` null), so undo restores the original
  bytes and a save rewrites only the changed fields
  ([csv-preservation-guarantee.md](../domains/csv-preservation-guarantee.md)).
- **Width.** Letters, digits, ASCII symbols and the space map to and from
  U+FF01–U+FF5E and U+3000; katakana covers the half-width katakana block,
  joining a kana and its sound mark into one character (ｶﾞ → ガ) and
  splitting it the other way. Making katakana half-width keeps 。、「」.
  ￥ and other characters outside these ranges never change, so the result
  stays representable in Shift_JIS (CP932).
- **Zero padding** pads only values made of the digits 0–9, starts at the
  longest such value in the target, and is CSV-only: an RSF sheet shows a
  digits-only value as a number, so the zeros would not show.
- **Replace in Column** uses Find & Replace's matching
  (`src/core/search.ts`): match case, regex with `$1` templates, and the
  same pattern-length limit.
- **On a text sheet** (text, code, Markdown text, JSON, YAML), Full-width and
  Half-width and Uppercase or Lowercase work too, since they change characters
  whatever they stand for (`src/app/commands/convert-text.ts`,
  `src/ui/source/convert-text.ts`). They take the text selected, or all of it,
  and the same dialog counts lines instead of cells. As with Edit > Lines, the
  commands are greyed in a protected file, on a locked sheet and in the
  formatted view of a Markdown document. The other four tools need values, so
  they stay with cells.

After a separator the submenu also holds **Remove Duplicate Rows…**
(`sheet.removeDuplicateRows`, CSV only), which deletes whole rows rather
than rewriting values; it sits here because the Data menu is at its
twelve-item limit (D-54). Its dialog follows the same count-first pattern,
and its rules are in
[csv-preservation-guarantee.md](../domains/csv-preservation-guarantee.md).
Beside it, **Remove Notes Above Table** (`sheet.removeLeadingNotes`, CSV
only, enabled when the file starts with `#` notes) deletes those rows with
no dialog; the notes banner above the table offers the same command.
**Split Column…** (`data.splitColumn`, CSV only) comes after Replace in Column:
its dialog shows what the first rows become and counts the values it divides,
before it adds the columns.

The minimal (CSV-only) edition leaves the whole `data.` group out, these
tools included (`src/app/edition.ts`), but keeps Remove Duplicate Rows and
Remove Notes Above Table, alone in the submenu.

## Data Validation

**Data > Check Values > Data Validation…** (`src/ui/dialogs/data-validation.ts`)
restricts which values the cells of a range accept
(`src/core/workbook/validation/rule.ts`):

- **A list of values**, one per line, or **a list from cells**: a range on this
  sheet or another, or a formula that gives one, such as `=INDIRECT($B2)`. The
  list follows the cells.
- **A whole number, a number, a date, a time or a text length**, alone or
  compared with one or two values, which can be formulas.
- **A formula** that comes to `TRUE` for what is allowed, such as
  `=COUNTIF($B$2:$B$100,B2)=1`. It is written for the first cell of the range.
- **Anything**, for a rule that only shows a message.

A blank cell is valid unless **Don't allow blank cells** is ticked. **Apply to
all of columns …** turns the rule into a column rule (a simple column schema):
it covers the selected columns from row 1, or from row 2 when the header row is
skipped, to the last row, including rows added later; selecting any cell in
those columns reopens it. A rule read from an .xlsx file can be for several
ranges; the panel then offers to change it for all of them.

- **The list of a cell.** The selected cell has a button for it
  (`src/ui/grid/rule-marks.ts`) unless the rule hides that; Alt+Down opens it
  from the keyboard, and so does editing the cell. Typing narrows it, and Enter
  takes the value that fits best (`src/ui/validation-picker.ts`).
- **A message while a cell is selected** stands beside the cell, never over it,
  and is read out by screen readers.
- **A value that breaks its rule** is refused with the reason, or the rule's own
  message, like an edit inside a sorted range. Typed in the cell, it stays in
  the editor to be put right (Esc gives it up). A rule can also keep the value
  and warn, say so, or say nothing; Check Cells still lists the cell. Every
  change of a value is checked, typed, pasted, filled or replaced, and one cell
  that is refused takes back the whole change (`src/app/state/validations.ts`).
- **Where the rules are worked out:** `src/core/workbook/validation/engine.ts`,
  which the edit, the button, the list and Check Cells all ask. A cell counts by
  its computed value. A formula with a function the app does not have allows
  everything, and so does a limit in a blank cell unless blank cells are not
  allowed.

Up to 1,000 rules per worksheet and 500 values in one list rule; where ranges
overlap, the most recently applied rule counts.

**Data > Check Values > Check Cells…** opens a dockable panel (like the comments panel)
listing every formula that ends in an error and every cell whose value breaks
its rule — values that got in before the rule, or blanks in a required column —
on the sheet or the whole file,
down to the last row with data and at most 1,000 at a time. Selecting an
entry goes to the cell; the list updates as cells are fixed. It only
reports; nothing is changed.

What all the checks find together is under File > Check File… (see
[checking-before-sending.md](checking-before-sending.md)), which leads to each.

**Data > Check Values > Check Characters…** is the same kind of panel for a
CSV file (`src/ui/char-check-panel.ts`, `src/core/csv/char-check.ts`): it
lists the cells holding characters that may not save or import cleanly —
characters the chosen encoding cannot represent (the same round trip a
save uses; an unedited cell counts only when the encoding differs from the
file's, since a save in the file's own encoding keeps its bytes),
Shift_JIS / CP932 vendor and private-use characters, invisible characters,
and half-width katakana — each character under the first of those kinds
that fits. The encoding starts as the file's own; the kind checkboxes only
filter the finished check. A file of up to `LARGE_OP_CELLS` cells is
checked again on every change; a larger one is checked in slices with its
progress shown, and after a change keeps its list, marked out of date,
until Check Again. At most 1,000 cells are listed for any set of kinds,
with exact counts. Read-only, so it works on a protected file; not in the
CSV-only edition (the `data.` group).

**Data > Check Values > Check Values Other Software Changes…** is the same kind
of panel (`src/ui/value-change-panel.ts`, `src/core/csv/value-changes.ts`) for
the values of a CSV file that a spreadsheet reads as something else when it
opens the file: numbers that lose their leading zeros, or are shortened (12
digits or more), what reads as an exponent, a date or a formula. A date that
stays the same day wherever it is read (`2026-11-01`, with hours and minutes at
most) is a kind of its own, the last one. It counts them
by kind and by column, and a column can be listed alone. Quoted values count
too, since quotation marks do not keep a value from it. The kinds are common
cases, not a promise about any one program, and the panel says so.

**Data > Check Values > Check Import…** is the same kind of panel for a CSV
file checked against a check sheet (`src/ui/import-check-panel.ts`,
`src/core/csv/import-check.ts`; the format is `src/core/csv/check.ts` and
`knowledge/formats/csv-check-sheets.md`): the rules of the system the file is
imported into. Open Check Sheet… reads a `.check.json` file as untrusted
data (`src/app/csv-check-file.ts`); it stays chosen for every CSV tab until
another is opened. Columns are found by heading as steps find them; one the
lookup cannot place is chosen in the panel or reported as missing, and its
rules are then skipped. File rules (encoding, BOM, line endings, delimiter,
headings, field and row counts) are listed first, then the failing cells,
filtered by rule; only `required` looks at an empty (all-space) value. Bytes
and refused characters reuse Check Characters' round trip, so an unedited
cell keeps its bytes in the file's own encoding. A pattern stops for its
column after ten seconds in total, or at a cell it takes too long to match
([patterns a user or a file supplies](../operations/security-threat-model.md#patterns-a-user-or-a-file-supplies)),
and says so. Counts are exact; at most
1,000 cells per rule are kept and listed. The same large-file slicing and
Check Again apply; read-only, and not in the CSV-only edition.

The panel's check sheet list (`src/ui/import-check-sheets.ts`) offers the
check sheets kept on this device (`src/app/saved-csv-checks.ts`, kept like
saved steps: up to 50 by name, as check sheet file text read back through
the file's own checks, in memory only from a `file://` URL) and the one
opened from a file. **Make from This File…** reads the open file
(`src/core/csv/learn-check.ts`, deterministic, row 1 read apart so one
reading gives the draft with and without a header row) and proposes the
file rules it meets and, per column, a format, the longest value in
characters, width and bytes, the character kinds no value holds, and the
values when at most 20 of them repeat. Limits read from the file start
cleared (`proposalStartsChosen`); every proposal passes the file it came
from. Bytes and unrepresentable characters are left out without the
encoding. The dialog (`src/ui/dialogs/csv/check-learn.ts`) keeps the result
on this device or saves it as a `.check.json` file.
**Edit…** and **Make by Hand…** show a check sheet, or an empty one, in a
form (`src/ui/dialogs/csv/check-form.ts`): the file rules, then one card per
column with every column rule and whether it is part of the key (a key
column with no rule of its own gets a card too). An empty field leaves its
rule out. The form names the first problem with its column and builds
nothing until there is none; the result is serialized and read back through
`readCsvCheckSheet`, so the form can only keep what a check sheet file could
hold. Renaming a kept check sheet replaces it under the new name.

**Fix Cells…** shows with one failing rule chosen under Show when a Clean
Up Values tool may help it (`fixTools` in `src/core/csv/import-fix.ts`):
trim, then letters, digits and symbols half-width, then zero padding to a
digits format's length, or full-width katakana for refused half-width kana.
It plans on the file as it is now, in slices for a long one, and changes a
cell only when the result passes the rule and fails no other rule of its
column that it passed before; No duplicates and the key are not tested on
the result. The dialog (`src/ui/dialogs/import-fix.ts`) shows the tools as
steps, the counts and the first fixes; the command
(`src/app/commands/import-fix.ts`) applies them as one `bulkEdit` and logs
each tool used as a step, savable only when on the whole column it would
change exactly the fixed cells (otherwise `fixedCells`).

**Routines** (`src/core/csv/routine.ts`; decision 9 of the memo) are saved
steps that also keep row 1's headings as the file was opened (`match`), a
check sheet kept on this device (`check`, its rules only, named as the
steps) and save settings (`save`: encoding, BOM, line endings; the
delimiter is never changed by a save), each chosen in Save as Steps' Keep
as a Routine section (`src/ui/dialogs/csv/routine.ts`). Any of them makes
the steps file version 3 (`src/core/csv/steps-file.ts`), read as strictly as
the rest; 256 KB at most. Headings match ignoring the whitespace around each
and the empty ones at the end. Opening a CSV file whose headings a routine
holds shows the routine banner (`src/ui/banners/routine.ts`, the notes
banner's styles) until the file changes or the banner is closed; it only
opens Run Steps, which shows that routine first, lists what differs (headings
added, removed or moved, encoding, BOM, line endings), and after the run
offers Save in <settings> (File > Save with Options…'s save) and opens Check
Import with the routine's check sheet (`useSheet`, listed as from the steps).

**Run Steps on Several Files…** (`src/app/commands/csv/steps-batch.ts`)
runs a set on files picked one by one or, in Chrome and Edge, on the `.csv`
and `.tsv` files directly in a folder (`src/app/folder-access.ts`), read one
at a time. `runStepsOnBytes` (`src/core/csv/routine-run.ts`) reads each as
opening would, skips one with diagnostics or a column the lookup cannot
place (no one is there to choose), applies the plan as a run on an open file
does, writes it in the routine's settings or as read, and checks the file as
written. Results are new files of the same name in a folder picked for
them (an existing name is skipped, never replaced; the source folder is
refused) or downloads; the files picked are never changed. A dialog lists
each file's changes, differences, check and result.

Rules are saved with the file (the worksheet's `validations` or
`validationRules`, see
[../formats/rsf/json-document.md](../formats/rsf/json-document.md)), and
applying or clearing one is undoable. They follow row and column insertion,
deletion, and moves the way a formula's range does: an insert inside a
rule's range grows it, a delete shrinks it, and a rule whose cells are all
deleted goes away (undo brings it back). The formulas of a rule follow the way
those of cells do, also when another worksheet gets another name.

## Conditional Formatting

**Format > Conditional Formatting…** changes how cells look by their computed
value. A rule asks for a **value** (compared with one or two others), **text**,
a **date** around today, **blank cells or errors**, **duplicate or unique
values**, the **top or bottom values**, values **above or below the average**,
or goes by a **formula**, and gives the cells it matches a look: colors,
borders, bold, italic, underlined or struck-through text. Three other kinds
show every number by its size: a **color scale**, a **data bar** and an **icon
set**. A rule is purely presentational: it never changes a value, a formula
result, or what sorting and filtering do.

- **The rule at the top of the list counts first.** Each part of a cell's look
  (its text color, its fill, each border, a bar, an icon) comes from the first
  rule that matches the cell and says something about it, and from the cell's
  own style where none does. A rule can keep those below it from counting for
  the cells it matches.
- **Values can be formulas** (`=$B$1`). Their references are the ones for the
  first cell of the rule and move along with the others, as in a filled range.
- **Errors in the cells** are left out by the scales, bars and icons, which
  other applications then do not draw at all.
- **The icons are drawn by the app** (`src/core/workbook/conditional/icons.ts`),
  each in its own shape, not only its own color.
- **Where the rules are worked out:** `src/core/workbook/conditional/engine.ts`,
  once for a cell until something in the workbook changes, and what a rule
  needs of all its cells (their average, what repeats) once for the rule. The
  grid, a print and Copy as Image all ask `src/app/state/shown-look.ts`.
- **A bar or an icon can stand in place of the value.** The cell then names its
  value for screen readers.

The rules are saved with the file. Applying or clearing a rule is one
undoable history entry and marks the file changed (on a protected file or a
locked sheet it is refused like any other edit); applying the same rule
again records nothing. Like a data-validation rule's range, a rule's range
moves with inserted, deleted and moved rows and columns: an insert inside it
grows it, a delete shrinks it, a rule whose cells are all deleted goes away
(undo brings it back), and a duplicated worksheet copies its rules. The
formulas of a rule follow the way those of cells do, also when another
worksheet gets another name (`src/core/workbook/rules/places.ts`).

Under the rule being edited, the panel lists **every rule on the sheet**
(`src/ui/dialogs/conditional-format-rules.ts`), the one that counts first at
the top: its ranges in bold, what it looks for in words ("Greater than 1000",
"Duplicate values", "Color scale"), a sample of what it paints, "This range"
on the selected range's rule, and buttons that change it, move it up or down,
and clear it. What a rule from an .xlsx file has and the form has no field for
stays as it is when the rule is changed. The list follows the sheet while
the panel is open (it redraws on each document change, through
`ConditionalFormatRuleList.onChange`) and stops listening when the panel
closes; a rule is changed only while the panel's sheet is still the one
shown, since the list acts on the active sheet.

## Sparklines

**Insert > Sparklines…** draws a small chart in each cell of a row or column of
cells: a line, bars, or blocks that say only whether a number is above or
below 0. The panel (`src/ui/dialogs/sparklines.ts`) starts with ranges it takes from
the selection (`src/app/commands/sparklines.ts`): the numbers selected and the
cells after them, or the blank cells selected and the numbers before them. It
gives each cell a row or a column of the values, whichever there are as many
of. Cells past the last column are added in the same undoable step.

On a cell that has a sparkline, the panel changes the look of all that were made with it, and
their ranges too while those are still one range of values and one of
cells. A file can have others, such as one for a block of cells; those keep
their ranges.

What a sparkline shows is worked out once for all outputs
(`src/core/workbook/sparkline/picture.ts`) in shares of the cell's size: the grid
and print draw it as SVG (`src/ui/cell/sparkline.ts`), and Copy as Image on a canvas
(`src/app/cell-canvas.ts`). It lies behind the cell's text and over its fill, and
says nothing to a screen reader, which has the values themselves in their cells.
Text counts as 0, an error as blank. Values in hidden rows and columns are left
out unless the panel says otherwise. Copying cells does not take their
sparklines along.

## Defined names

**Insert > Defined Names…** (`src/ui/dialogs/defined-names.ts`, with
`src/app/commands/names.ts` behind it) gives cells, a value or a calculation a
name that formulas can use
([formulas-and-references.md](../domains/formulas-and-references.md#defined-names)).
The form at the top is for a new name and starts with the selected cells; a name
picked from the list below it takes its place. Whole columns and rows are named
as such, so new ones count too. The panel stays open while the user works in
the sheet, and each name is saved as it is added.

- **Plain words are taken as they are meant**: `0.1` and `B2*2` are a number and a
  calculation without a `=`, and anything that is no formula is a text.
- **References without `$`** are shown and entered as they read in the active
  cell, and the form says so, with the cell, only when there are any.
- **What is wrong with a name** is said once something was entered, and the
  button waits until it is right.
- The list has a search from ten names on, and shows at most 200 at once.

Names are among the suggestions while a formula is typed, before the
functions ([editing-and-ime.md](editing-and-ime.md)), and Go to Cell takes those of
cells.

## Value Types

What type a value has (number, date, time, text, true/false, error) follows
its value and its number format (`cellTypeAt` in
`src/core/workbook/cell/types.ts`). It shows in three places, on spreadsheet
sheets only, since every value of a CSV file is text (design system D-85; the
owner chose the look on 2026-12-24):

- **The end of the formula bar** (`src/ui/cell/hint.ts`) names the type of the
  selected cell, unless there is something easy to miss to say instead
  (`knowledge/domains/formula-functions-and-errors.md`). Its popover
  (`src/ui/cell/hint-popover.ts`) says what the type is good for.
- **An apostrophe at the start of a cell** marks text that looks like a
  number, date or time. It is always on; Keep as Text takes it away.
- **View > Grid Look > Color by Type** (off by default, stored on this device,
  not in the file) gives cells the color and icon of their type
  (`src/ui/grid/type-marks.ts`) and hides their own fill and text color
  meanwhile; the banner above the sheet has the key and turns it off. Print
  and Copy as Image keep the cells' own colors. Column headers show the type
  most values of the column have, with a + when there are others
  (`src/ui/grid/head-types.ts`): the texts above the first other value count
  as the heading, and columns are counted in slices, only while on screen and
  again 400 ms after the last change.

## Zeros

**View > Grid Look > Show Zeros** is on unless a sheet says otherwise. Without
it, a cell whose value is exactly 0 looks blank, on screen, on paper and in a
copied image (`shownText` in `src/core/workbook/conditional/shown.ts`). One that
is only rounded to 0 shows it, as in other spreadsheets, and so does the text
"0". What a cell is worth does not change: copying, sorting, filters and
formulas still have the 0. The setting is the sheet's own, is saved with the file and,
like the rest of the look, is not a step to undo. `.xlsx` files have it as
`showZeros`.

## The heading row and the row spacing of a CSV file

A file without formats (CSV, TSV, JSONL, a JSON table) shows the row that names its
columns as a heading (design system D-110): in bold, on a surface of its own with a
line under it, pinned while the rest scrolls, and each name on the side where most
of the values under it sit. `findHeadingRow` (`src/core/csv/heading-row.ts`) looks
for it below the notes above a table and finds none in a table that starts with
data. Each name has a button for the menu of its column (sorting, and the values to
keep), which shows when it is pointed at or selected, and always while the column is
sorted or filtered. On a touch screen the button is at the left, clear of the
selection's grip. **View > Files Opened as CSV > Pin and Highlight Header Row** turns all of
it off. A first row that names no columns stays in view only when it is pinned by
hand.

The same submenu, and the button beside the zoom, have the rest of how such a file
looks: whether numbers, dates, and the names over them stand at the right, each on
its own, and **Row Spacing** (Narrow, Regular, Wide). The buttons in the heading row
are turned on and off by **Data > Filter & Sort from Headers**, which is on the
toolbar of a CSV file; without them the columns fitted to their values are narrower,
and a filter set with them ends. All are choices of this browser
(`src/app/table-view.ts`). None is written into a file, printed or copied. A
worksheet has formats of its own, so it looks the way they say, and the commands are
off there and say so.

## The look of an `.xlsx` file

A workbook open as `.xlsx` shows as its file says (design system D-119): the font and
size of its default style, its gridlines, zoom, widths, and frozen rows and columns
(`src/app/state/xlsx-view.ts`). Row bands, the highlights of the selected row and
column, the colors by type, the sheet font, and the display levels of Settings do
not apply, and their commands say so. Freeze commands change the file's own frozen
rows and columns. Converted to a spreadsheet, the workbook takes the usual choices
again.

## The picture behind the cells

**View > Grid Look > Background Picture…** puts a picture behind the cells of a
sheet, side by side from the first cell on, and **Remove Background Picture** takes it
away. Both can be undone, and the picture is saved in `.rsf` and `.xlsx` files
(`Worksheet.background`). Cells with a color hide it. It is for the screen only: it is
not printed and not in copied images. In the dark look a veil in the color of the
sheet is over it (`--picture-veil`), so that the texts stay readable, and banded rows
are left out over it. `src/ui/grid/sheet-picture.ts` draws it with one rule for the
whole grid, since a picture can be several megabytes that the browser would read again
for each cell.

## Cell Formatting

The **Format** menu's Bold/Italic/Underline, Font & Text Style (font,
strikethrough, double underline, superscript, subscript), Text Color/Background
Color/Borders/Number Format/Clear Formatting and Alignment & Merging apply visual formatting to the
selection — purely presentational, but (unlike the four above) **undoable
and saved**: every change is one atomic history entry.

Text Color, Background Color, Borders, Number Format, Font, Text Wrapping &
Direction and Row Height open in a **popover** (design system D-53; `openFormPopover` and
`popoverPlacement` in `src/ui/anchored-popover.ts`), never the side panel,
so the table keeps its width. From a toolbar button or the right-click
menu it opens beside that control; from the menu bar, a shortcut or Search
Actions, under the active cell (or the top left of the sheet when that cell
is scrolled away). Escape or a press outside closes it with no change.
Picking a color, Apply/Clear in Number Format, Apply/Use Sheet Font in
Font, and Set Height/Automatic in Row Height apply and close; Borders
stays open so presets combine (outline, then inside lines). Bold/Italic/
Underline follow the usual spreadsheet "uniform selection" toggle rule.
Borders offers the sides, the lines inside and the two diagonal lines of the
selection (`BORDER_PRESETS` in `src/core/workbook/border-presets.ts`), in a color, a
width and one of eight line styles. Number Format offers Number/Percent/Currency with decimal places,
thousands separator, and a currency symbol, and a **preview** under them
shows the top-left selected cell's number in the chosen format as the
fields change (labelled Preview), or an example (1234.5, or 0.125 for
Percent; labelled Preview of an example) when that cell holds no number.
Its **Date** kind shows the value as a date instead, in one of eight ways
listed as the date each draws (`DATE_FORMAT_PRESETS` in
`src/core/workbook/cell/number-format.ts`: `yyyy/mm/dd`, the Japanese
display's first choice; `yyyy-mm-dd`, the English one's; with the weekday,
two-digit year, US order, year and month, month and day, and the weekday
alone). A cell opened from a file with another code `TEXT()` can draw
(`yyyy/m/d`, `h:mm`) keeps it, listed after the eight. It draws a number as a
date serial, and text typed into the cell that names a date or a time as well,
which the format makes a number for formulas (see "Dates and times" in
[../domains/formula-functions-and-errors.md](../domains/formula-functions-and-errors.md)),
with `TEXT()`'s date codes and weekday names in the file's language; other
text and a number that is no date keep their own spelling. Typing a date into
a cell without a number format sets one. The preview shows the selected cell's
date, or today's (labelled Preview of today's date). It is saved as
`numberFormat.dateFormat`
([../formats/rsf/json-document.md](../formats/rsf/json-document.md#styles)).
Its **Custom code** kind (`src/ui/dialogs/number-format.ts`) takes the format
code of a spreadsheet file, for what the fields cannot say: another color for
negative numbers, a unit, thousands of yen, fractions. It is chosen for a cell
that has one, so the format of an opened file can be read and changed, and
starts from what the fields say otherwise. A code field with a one-line
explanation, a list of examples in the display language, each listed as what
it makes of a number, and a preview take the place of the other fields. The
preview shows a positive number, a negative one and zero one under another
where the code tells them apart, in their colors. A code that cannot be read
is said to be so under the field, and Apply waits. What is typed is written as
files have it (`tidyFormatCode`: `0円` becomes `0"円"`, `[赤]` becomes
`[Red]`), and as the simple format where one says the same. Keyboard shortcuts: **Ctrl+B / Ctrl+I / Ctrl+U**, **Ctrl+\\**
(Clear Formatting), and the one-step number format presets **Ctrl+Shift+1**
(Number, 2 decimals with thousands separator), **Ctrl+Shift+4** (Currency:
¥ with no decimals in Japanese, $ with 2 decimals otherwise), and
**Ctrl+Shift+5** (Percent). The presets keep the Control key on macOS,
where Cmd+Shift+4 / 5 take screenshots.

A number format changes only how a number looks. Sorting, the status bar's
figures, SQL queries and filter conditions on numbers use the number itself
(`src/app/state/cell-text.ts`), so `1,980円` counts as 1980; a value shown as
a date counts as that date's text in the status bar and in SQL. A color the
format code gives (`[Red]`) is drawn over the cell's own text color and under
a conditional format's, on screen, in print and in Copy as Image; black
(`[Black]`) is the usual color of text, so it can be read in the dark look.
Where a code fills the cell (`* `, as accounting formats do), the text before
it sits at the left edge and the rest at the right one (`fillerNode` in
`src/ui/grid/cell-paint.ts`).

Every color choice (cells, borders, conditional formats, sheet tabs, shapes,
charts) uses one picker, `src/ui/color-picker.ts`. Where no color is a choice,
the field shows it as a diagonal line. Its **palette** is
Standard (muted, every hue of a row equally light) or Vivid (each hue as
bright and saturated as a screen can show it), switched beside the heading
and remembered in this browser (`refrain-csv-html.swatchPalette`; design
system D-71). The palette only decides what is offered: the document stores
the `#rrggbb` that was picked, drawn the same in every theme. The ready-made
text colors of the toolbar over text selected in a cell come from the same
palette. The values are made in `design-system/tools/source/app.mjs` and
copied to `src/ui/swatch-palettes.ts`; a test keeps the two equal.

**Format > Font…** sets the selection's own font family and size. Sizes are
shown and drawn in px; the file stores points (1pt = 4/3 px, so every size
the px list offers is a whole or half point; RSF keys in [the JSON document](../formats/rsf/json-document.md)); the
toolbar over text selected in the cell editor sets them for just that text.
Choices are a fixed list (the sheet fonts plus common Latin fonts) and,
where `queryLocalFonts` is allowed, the device's fonts — never a typed name.
A font the device lacks displays in the sheet font; its name stays saved.
A row grows for text larger than about 12 points, and what is measured
(auto-fit, wrapping, long text) is measured in the font of its cell.

## How text sits in its cell

**Format > Alignment & Merging** has three commands for text that is longer than its
cell, which are also in the right-click menus (the toolbar has the last one, and can hold the others): it goes on over the
blank cells beside it, ends with “…”, or wraps (design system D-120). They act on the
selected cells, rows or columns. The ellipsis (`ellipsis` in a cell's style) is kept
in `.rsf` files only, so it is off in an `.xlsx` file and counted as lost when one is
written.

**Format > Alignment & Merging > Text Wrapping & Direction…**
(`src/ui/dialogs/text-layout.ts`) sets what the selected cells do with text
that is longer than they are wide (as the sheet does it, wrap, one line, or
smaller letters), its direction (45° and 90° either way, stacked, or any
angle), its indent, and how it takes up the width (centered across cells,
repeated, justified, distributed). It starts from the first of the cells and
changes only what was changed in it, so cells that differ in the rest keep it.

On a worksheet, text that does not wrap and is longer than its cell **goes on
over the blank cells beside it**, to the side it is not aligned to
(`src/core/workbook/cell/text-spill.ts`), and past the last column of the
sheet; a cell with a value, a merged cell or the
edge of the frozen columns ends it with an ellipsis. A CSV table cuts it at
the cell's edge as before. A **number is never cut**: one without a format is
rounded to the room it has, any other becomes `###`, and the tooltip has the
whole of it (`numberInRoom` in `src/core/workbook/cell/text-fit.ts`).

A **fill covers the gridlines around it**, so cells filled alike, white ones
too, show no lines between them (`gridlineOver` in
`src/core/workbook/cell/fill.ts`); borders are drawn as ever.

A cell is as wide as its **column, however narrow** that is. A box is never
narrower than its padding, so a cell of a column less than 28px wide keeps less
room beside its text (`sideInColumn` in `src/core/workbook/cell/text-fit.ts`), one
less than 40px wide none for a filter button (`setCellWidth` in
`src/ui/grid/narrow-columns.ts`), and an indent ends with its cell. Everything placed
by the widths of the columns, such as merged cells and drawings, relies on it.

A cell draws only the **lines** at its bottom and its right (and at its top and
left in the first row and column), so that two cells never draw the same one.
Where the lines of four cells meet, neither that nor CSS joins them: the top
left corner of a box is in a cell with no line at all, and two borders of one
element share their corner by halves, so a gridline cuts into a thick line it
meets. `lineJoints` in `src/core/workbook/cell/line-joint.ts` says what to
draw over such places. On the sheet they are elements over the cells of their
row (`src/ui/grid/line-joints.ts`), one for as far as a line stays the same,
and none where a cell draws both lines alike, so a table with lines all round
its cells has none; in a copied image they are drawn last (`joinLines` in
`src/app/screenshot-export.ts`). A print needs none, since the borders of its
tables are collapsed. An image also has the lines over its first row and before
its first column, which the sheet draws in the cells outside it.

What is shown is worked out once and drawn in three places that have to agree:
the grid (`src/ui/grid/cell-text.ts` with `src/ui/cell/layout.ts` and
`src/ui/cell/layers.ts`), a print (`src/ui/print/cell.ts`, with the same
helpers) and a copied image (`src/app/cell-canvas.ts` and
`src/app/cell-canvas-text.ts`, on a canvas). The core modules under
`src/core/workbook/cell/` take what measures a text as an argument and touch no
screen. Known differences: a gradient that follows the shape of its cell is
drawn round, a slanted line around turned text stays straight, and the lines
of dashes and dots print as the nearest line CSS has.

## The main toolbar

A row of icon buttons over the sheet (`src/ui/app-toolbar.ts`), hidden on the
welcome screen. It shares one row with the formula bar, which is on the left
and takes all the width the buttons leave (`src/styles/edit-row.css`, design
system D-96); where that would be under 22rem, the toolbar has a line of its
own above it. While a file is protected, **Start Editing** is in the same row,
left of the toolbar (at the right end in a document without a formula bar), so
no tool moves when it goes. Every button is an icon alone, at every width
(design system D-94). Any menu command with an icon can go on it
(plus Bold/Italic/Underline, Wrap and Full Screen, which the menus show with
a check mark instead); its tooltip, shortcut and pressed state come from the
command's menu item, a divider separates commands from different menus, and
an unavailable command is `aria-disabled` with its reason in the tooltip.
View > Bars & Panels > Show Toolbar hides it; **View > Bars & Panels > Customize Toolbar…** (also its
trailing Customize Toolbar button) opens a dockable panel to reorder, remove and add
commands, and Reset Toolbar restores the default set. Every change applies
at once. The list and visibility are stored in this browser's `localStorage`
only (`src/app/prefs/toolbar.ts`) — never in a file — so a file opens the
same on every device; ids a build no longer offers are skipped.

Each **scene** keeps its own list (`src/app/scene.ts`, design system D-52):
the active worksheet decides it — a spreadsheet sheet (grid paper too), a
CSV file, Markdown, JSON or YAML (one scene, "data"), plain text, or the
home screen with no document. The panel edits the scene that was open when
it opened and says so. A
list stored before scenes existed (one key for every document) moves, once,
to the spreadsheet and CSV scenes, where it was made and used. Each scene
starts from its own default (`defaultToolbarItems`): Save, Undo and Redo first,
then only what works there — a CSV file gets Cut/Copy/Paste, Sort, Filter
and Find but no formatting it cannot keep, a spreadsheet the formatting
commands and Number Format, plain text Cut/Copy/Paste and Find, and
Markdown, JSON and YAML their own tools (below). A button keeps its element
from one render to the next (only its state is updated), so a popover
anchored under it stays put while the bar updates.

A **Markdown sheet has no tool row of its own**: its tools are commands
(`src/app/commands/catalog/markdown.ts`), on the toolbar in one row (Save,
Undo, Redo, Paragraph Type…, Bold, Italic, Bulleted List, Link…, Table,
Table Rows & Columns…, Copy Table or Document As…, Formatted, Markdown Text,
Line Spacing…, Text Width…, Table View…, Preview), in
Format > Markdown (with Code) and
View > Markdown (with the display themes and their editor, see
[theming-and-visual-system.md](theming-and-visual-system.md)), and in
Insert > Link… and Table. Bold and Italic are the
shared `format.bold`/`format.italic`, which act on the formatted view's
selected text when a Markdown sheet is active. The commands reach the view
through `MarkdownEditorPort` (`src/app/ports/markdown-port.ts`), which
`MarkdownSheetView` implements and the shell hands to
`Commands.markdownEditor`; the view's `onToolsChange` redraws the toolbar,
once a frame at most and only when the caret's paragraph, the marks under
the selection or the view changed. Editing tools work in the formatted
view only and say why elsewhere (the Markdown text, a protected file or
locked sheet, no caret yet). Paragraph Type… and Link… open small popovers
under their button (`src/ui/markdown/popovers.ts`, D-53); a link made
inside bold or italic text goes outside it, because Markdown keeps a link's
text plain. On a phone with the keyboard up, the toolbar sits above the
keyboard while a block is typed in (`markdown-sheet.css`).

**A table's rows and columns** are added and deleted in the formatted view
beside the cell with the caret, which goes along into what is new
(`src/core/markdown/table-edit.ts`). Table Rows & Columns… opens the six
choices as a small list under its toolbar button; the tools above a table have
the same button, which takes the last cell when the caret is in no cell of
that table. Insert > Rows & Columns and the action search offer the six
themselves: they are the commands of a sheet of cells, which act on the table
on a Markdown sheet, as Bold and Italic do on its text
(`cellsOrMarkdownTable`). Ctrl+Enter (Cmd+Enter) adds a row below; Enter alone
does nothing, so that no row is added by accident. The first row is always
the heading row: a row added above it becomes the heading row, and when it is
deleted the next one does. The last row and the last column stay, since a table
needs one of each; Delete Block takes the whole table. Each change is one step
for Undo, apart from the typing before and after it. Like any other edit in a
table there, it writes the lines of that table anew (one space around each
cell, `---` with the colons of its alignment), and no other line.

**Copying** a block or the document in other forms is in
[copy-paste-fill-and-flash-fill.md](copy-paste-fill-and-flash-fill.md), and
how wide the text and its tables are shown in
[theming-and-visual-system.md](theming-and-visual-system.md). Neither changes
the document, so in a protected file a block keeps those of its tools.

**Checklists** (GFM task items, `- [ ] a` and `- [x] b`) are list items
with a box (`MarkdownBlock`'s `tasks`, `src/core/markdown/index.ts`), shown
where the bullet would be. The preview, print and a protected file's
formatted view show the box but do not let it be ticked: it is marked
`aria-disabled`, left out of Tab and ignores clicks, rather than `disabled`,
which greys a box too far to tell ticked from not. Otherwise the formatted
view lets it be ticked, which rewrites that list block like any other edit
there (`[X]` is written back as `[x]`). In the formatted view,
`[ ] ` or `[x] ` typed at the start of an item, or `- [ ] ` at the start
of a paragraph, makes a checklist item, Enter after a checklist item starts
the next with an empty box, Ctrl+Enter (Cmd+Enter) ticks or unticks the
caret's item, and Backspace at the start of an item's text takes its box off
(`src/ui/markdown/visual-tasks.ts`). Paragraph Type… has Checklist, which
keeps a list's ticks and gives every other line an empty box. The box is a
real checkbox named Done, in a `contenteditable="false"` span, so Tab
reaches it and Space ticks it too.

**JSON and YAML sheets have no tool row either**: their tools are the
`source.*` commands (`src/app/commands/catalog/source.ts`), on the toolbar
(Save, Undo, Redo, Format Document, Check Syntax, Edit as Table, Preview)
and in Format > JSON and YAML, with Format When Leaving the Editor, a check-marked setting
kept in the file (`RsfDocument.autoFormatSource`). They reach the active
sheet's view through `SourceSheetPort` (`src/app/ports/source-port.ts`),
which `JsonSheetView` and `YamlSheetView` implement and the shell hands to
`Commands.sourceEditors` by sheet kind. Check Syntax checks at once: with no
error it says so, with one it puts the caret on it (the line under the
editor names it, as before). A protected file or locked sheet turns off
Format Document; a locked sheet still allows the file setting, which is not
an edit of its text. Edit as Table is for a `.json` file only
([JSON arrays as tables](../domains/csv-preservation-guarantee.md#json-arrays-as-tables)).

**Markdown, JSON, YAML and text sheets share a code editor** (design system
D-60), made with CodeMirror 6 (`src/ui/source/code-editor.ts`; why:
[code-editor-component.md](../decisions/code-editor-component.md)): text
coloured by kind, line numbers (a wrapped line's further rows carry none), and
a band on the caret's line while the editor has the keyboard. A text sheet is
coloured when the file's name tells a language
(`src/core/source/code-language.ts`); a Markdown text has no colours, and reads
in the app's own font. Only the lines near the view are drawn,
read and coloured, so the length does not matter. `src/ui/source/line-reader.ts`
reads them, with the tokens of `src/core/source/data-syntax.ts` and
`src/core/source/code-syntax.ts` (which the Markdown preview's code blocks use
too), and keeps what each line leaves open for the next. Past 20,000 lines not
read yet it starts 500 lines above the view, so a comment or string opened
before that is missed.

**View > Show Invisible Characters** (`view.invisibles`, a browser setting, off
at first) marks what cannot be seen in any of these texts
(`src/core/source/invisibles.ts`, `src/ui/source/invisible-marks.ts`): a
full-width space gets a box, a tab an arrow to where it ends, a blank at the
end of a line a dot, and a character that shows as nothing, or passes for a
plain space, gives way to its short name (`NBSP`, `ZWSP`, `BOM`) or its code.
The spaces between words stay unmarked, so that the few that matter stand
out. The marks are drawn over the text: the text, what is copied and what is
saved stay the same. The formatted view of a Markdown document has none.
In a file whose lines end in more than one way, a column beside the line
numbers says how each one ends (CRLF, LF or CR), the odd ones in bold
(`src/ui/source/line-ending-gutter.ts`). It tells what a save would write
(`lineEndingsOnSave`), so a line just added shows the ending it will get. A
file with one kind of ending has no such column: the status bar says which.

**Edit > Select** (`cursors.*`, `src/ui/source/cursors.ts`) gives any of these
texts several cursors, and what is typed, deleted or pasted goes in at each
one. Select Next Match Too (Ctrl+D) starts with the word at the cursor and then
adds the next place with the same characters. Select All Matches (Ctrl+Shift+L)
takes them all. Add Cursor Above and Below (Ctrl+Alt+Up, Ctrl+Alt+Down) and Put
a Cursor at Each Line End go by lines. A click with Alt or Ctrl adds a cursor, and
Escape goes back to one. A whole name in code matches only whole names (`id`
is not in `width`); Japanese, written without spaces, matches anywhere, and its
words come from `Intl.Segmenter` (`src/core/source/occurrences.ts`). The cursor
added last is the main one: the input of Japanese happens there, and the
others follow it. The keys are the app's only while the keyboard is in the
text (`resolveCursors`, `src/app/shortcuts.ts`); in a grid Ctrl+D fills down
and Ctrl+Shift+L turns the header filters on. A text has at most
10,000 cursors (`MAX_CURSORS`); beyond that the command changes nothing and
names Find and Replace. CodeMirror's own way of making a change at each cursor
takes time that grows with their square, 10 seconds for a key press with
10,000; `src/ui/source/change-at-cursors.ts` puts one pass over them, a few
tenths of a second, in its place. In a protected text the cursors only select, to copy from. The status
bar says how many there are. Pasting as many lines as there are cursors gives
each one a line.

A drag with Alt selects a **rectangle**, the same columns of every line, with a
cursor in each (`src/ui/source/rectangle.ts`); a click with Shift and Alt
selects the one from the cursor to there, and Edit > Select > Turn Selection
into Rectangle makes one of what is selected, by keyboard or on a phone. A
full-width character counts as two columns, and so do the signs Japanese fonts
draw as wide (`src/core/source/columns.ts`), as in the fixed columns of a log or
a report. A character that the rectangle's edge cuts through goes to the side
that has more of it. A line that ends before the rectangle is left out, so
nothing is typed there, but a rectangle without a width has a cursor in every
line, at the end of a shorter one. A drag stops at 10,000 lines.

**Edit > Lines** (`lines.*`, `src/ui/source/line-edits.ts`) works on the whole
lines of any of these texts, each time as one step of Undo. Moving (Alt+Up,
Alt+Down), duplicating (Alt+Shift+Down) and deleting (Ctrl+Shift+K) take the
caret's line or the lines selected; the keys are the ones most code editors
have. Sorting, Remove Duplicate Lines and Remove Spaces at Line Ends
(`src/core/source/line-operations.ts`) take the lines selected, or every line
when the selection stays within one, and say how many lines they changed. Lines
sort as the rows of a column do in Data > Sort: numbers by value, then texts,
blank lines last. With several cursors these take the lines from the first
cursor to the last one, and the others the lines at each cursor. As in Remove Duplicate Rows, blank lines are never
duplicates. The blanks removed at a line's end are the ones the marks above
show there; in a Markdown text, two spaces that start a new line stay. The
commands are greyed in a protected file, on a locked sheet and in the formatted
view of a Markdown document.

Toggle Comment (Ctrl+/) goes by the file's name (`src/core/source/comments.ts`):
a mark in front of each line, in one column, or, where the language has no such
comments (CSS, HTML, XML, Markdown), one comment around the lines. Lines that
are all comments already become plain ones, whichever of the language's marks
they have. JSON, logs and plain text have no comments: there the command is
greyed and says so, and Ctrl+/ opens Keyboard Shortcuts, as in a protected file.

Insert Numbers… (`src/ui/dialogs/insert-numbers.ts`) puts a number at each
cursor, in place of what is selected there, or with one selection over several
lines at the start of each of them. The first one is typed as it goes in, with
its zeros and the text around it (`001`, `No.1`), and its last number counts on
from there (`src/core/source/numbering.ts`).

How a text is indented, by tabs or by spaces and how many, comes from its own
lines when it opens (`detectIndentation`, `src/core/source/indentation.ts`;
YAML never by tabs, and a text that does not tell by tabs, JSON and YAML by two
spaces). Tab, Shift+Tab, Enter, Backspace and Format Document go by it. Edit > Lines >
Indentation… (`src/ui/dialogs/indentation.ts`), also opened from the status
bar, changes it for as long as the file is open, and on request the lines that
are indented already, as one step of Undo. Only text and JSON files offer
that: in Markdown and YAML the columns of a list item's text have a meaning,
and YAML has Format Document for it. How wide a tab is shown is no part of any
file, so it is one choice for all of them, kept in this browser
(`getTabWidth`), and can be made in a protected file.

A JSON or YAML text also has a box on the bracket pair at the caret (a partner
more than 256 K characters away is not looked for), and the first syntax
error's line number in the danger colours with a wavy line under the error
(`src/ui/source/data-marks.ts`). There Enter indents the new line by the
structure (`newlineForData`, `src/core/text-editing.ts`); in a Markdown or
text sheet it keeps the indentation of the line above. A protected text takes the keyboard
but is not editable, so its caret moves and it can be copied, and a phone's
keyboard stays down. The text is in a shadow root: its look is in
`src/styles/code-editor.css`, not in the page's stylesheet. Under the hybrid
theme the editor follows the dark shell, so the syntax colours take the dark
palette inside it (`src/styles/source-code.css`).

The line under the editor (`src/ui/source/problem-bar.ts`) shows only while
the check finds an error, with a Go to Error chip (design system D-100); a
right text needs no line to say so, and only a screen reader is told. As the
line comes, the editor scrolls so that it does not hide the caret's line. The
common JSON and YAML
errors are said in the user's language with how to fix them
(`sourceCheck.reason.*`, from `detail.reason` in
`src/core/source/validation.ts`; a missing comma points where the comma
goes). Where the caret is in the structure (`src/ui/data-path-bar.ts`,
`owners › 0 › name`, with a button that copies `owners[0].name`) is in the
status bar, and is not a live region.

Their **Preview shows the text's structure as a tree**, not a second copy of
the text (`src/ui/data-tree-view.ts`, read by `src/core/source/data-tree.ts`):
an ARIA tree whose object or list rows open and close from their chevron or the
arrow keys and show their key and how many items they hold, and whose plain
values show their key and the value as written (a number keeps its digits),
coloured as in the text; a YAML text with several documents has one
top-level row per document. Choosing a row (a click, or Enter) selects its
key in the text (a list item's value, or the start of an object or list
without a key) and, on a phone held upright, closes the full-screen preview
first. The row the caret is on is marked and scrolled into view, its parents
opened. Open all and Close all are icons in the panel's title bar, there only
while a row can open. The first two levels start
open; what the reader opens or closes stays so while they type. Children are
built only once open, a hundred at a time (Show the next 100), so a long list
stays quick. While the text has a syntax error, the last tree stays, dimmed,
under a note (and does not follow the caret); above `isLargePreviewSource`
the panel says the text is too large instead.

The scene also
decides the other bands: the formula bar shows only in the spreadsheet and
CSV scenes, and the worksheet tabs always for a spreadsheet, never for a
CSV file, and for a Markdown, JSON, YAML or text document only once it has
two or more sheets. `#app[data-scene]` carries the scene for the styles and
the UI checks (`scripts/ui-check/scenes.mjs`).

## The status bar

The bar under the grid (`src/ui/status-bar/index.ts`) shares one row with the
worksheet tabs, which are on its left and keep at least 45% of it
(`src/styles/foot-row.css`, design system D-97). Without worksheet tabs, or with
them in a column on the left, it has the row to itself; on a phone the two are
separate rows. It is one line in three
groups (design system D-55), left to right:

- **The file:** its format, **Check** (File > Check File…), warnings,
  the filter and sort. A CSV
  file's encoding, delimiter and line endings are one chip ("UTF-8 · Comma
  · CRLF") that opens File > This File > Encoding & Line Endings…, whose Apply sets
  them for the next save and lets the work go on, and so are a text file's
  encoding and line endings ("UTF-8 · LF"). Where the bar has no room for
  the chip, the same lines under Details open it. How a text is indented is
  a chip too ("Spaces: 4"), which opens Edit > Lines > Indentation….
  Structure problems and unreadable characters are always here.
- **The selection:** for a range of more than one cell, one figure as a
  chip — the sum until another is chosen. A click steps through sum,
  average, not blank, minimum and maximum and keeps the choice
  (`getStatusAggregate`, this browser only); a right-click or a long press
  lists all seven figures (with the selected and numeric counts) in a
  popover. A range with no numbers shows the not-blank count. The average
  is rounded to two places more than the values show
  (`src/ui/status-bar/figures.ts`). A Markdown, JSON, YAML or text sheet shows
  its caret's line and column and its line and character counts instead, and
  JSON and YAML the caret's place in the structure before them.
- **Editing:** protection ("Protected" with a lock in the warning colour, or a
  pencil alone while the file can be edited; a click runs
  `file.toggleProtect`), the spreadsheet zoom (− , the
  View > Spreadsheet Zoom levels, +), **Table View** (the everyday choices of the
  View menu in one popover that stays open while they are tried: the heading row,
  the row spacing, what is pinned, wrapping, gridlines, colors and the font; only
  those the file in front can use; D-113, `src/ui/status-bar/view-options.ts`),
  **Details** (an ⓘ icon), and Full Screen. What the file's tab says already, its kind and unsaved changes, is
  not repeated here (design system D-98); a text, Markdown, JSON or YAML file
  with unsaved changes has an icon that compares it with the saved file. For five seconds after a CSV save that changed nothing but the
  edited cells, the group starts with how many were rewritten,
  while their colour fades in the grid (`src/app/state/saved-edits.ts`,
  design system D-68). A save that also changes the encoding, the BOM, the
  line endings or the rows says nothing there.

What can be pressed is a chip; what only informs is plain text. The bar
never wraps: after each render, and whenever the width of the row it is in
changes (`ResizeObserver`; its own width follows its contents), `StatusBar.fit` lets items make way until the rest
fits — Full Screen and the zoom first, then the selected cell, then the
file's items from the right end, then a text sheet's counts, its icon
for unsaved changes and the note after a save. The figure, protection, Details and the warnings always stay.
Details is a popover with a table of names and values (design system D-75,
`src/ui/status-bar/details.ts`) under the headings File (name, where it is
saved, how the last save ended, kind, size, unsaved changes), Format and
Contents, wherever each item is
set to show; then the version, the zoom and Full Screen when they made way, and
a link to Customize Status Bar…. The last save (`Tab.lastSave`) is when the file
was written, that a download was started, or why the file could not be written;
a save that was cancelled before it wrote anything leaves it as it was, and the
row is not there before the first save. An action on a value (reviewing the edited
cells, comparing with the saved file) is in that value's row. The
version is otherwise only on the home screen and in Help > About, never in the
bar itself. Wherever it stands, pressing it opens Help >
Release Notes (`src/ui/version-item.ts`, design system D-95).

**View > Bars & Panels > Customize Status Bar…** (also a
right-click on the bar) places each information item — kind, format,
filter, sort, rows × columns, formula count, edited cells, size, CSV
engine, the selection's figure, and the selected cell — in the bar, in
Details, or nowhere, in three lists; an item is dragged by its grip to
another list or another place in its list (Up/Down and a place list per
item do the same from the keyboard), and each group shows its items in the
order listed. Until moved, the format, filter, sort and figure are in
the bar, the kind, counts, size and engine in Details, and the selected cell
(which the name box shows) nowhere. The places and the order are stored in
this browser only (`src/app/prefs/status-bar.ts`); Reset Status Bar
returns to the defaults. On a phone the zoom and Full Screen stay in the
View menu (see [mobile-and-touch.md](mobile-and-touch.md)).

## The shared dockable-panel chrome

Filter, Sort, Data Validation, Conditional Formatting, SQL
Query, the Comments panel, the Find and Replace panel, and the docked
Markdown/JSON/YAML worksheet
preview all share one **dockable, resizable side panel** shell
(`openSidePanel` / `buildSidePanelChrome` in `src/ui/dialogs/side-panel.ts`)
instead of separate popup layouts:

- **One title bar.** `buildSidePanelChrome` builds every panel's header:
  an icon (the same one its menu item uses; an eye for previews) before
  the title, then two buttons: **Panel position** (a menu) and close (×),
  always in that order and size (design system D-53). The title is never
  cut short: it wraps to two lines at most, and a longer one shows in
  full on hover. No panel builds its own header.
- **One way to size it.** Dragging the edge toward the sheet sizes the panel;
  a double click on it gives the usual width again.
- **Long lists in parts.** A check keeps at most 1,000 results, and its panel
  draws 200 at a time with a button for the next (`src/ui/list-in-parts.ts`), so
  a list costs no more memory than what was looked at.
- **One form layout.** Both `openSidePanel`'s and `openDialog`'s body
  (`.form-layout`, styled in
  `design-system/app/css/components/form.css`) stack
  `formSection`s; each `formField` puts its label above a full-width
  control (`formFieldWithStatus` adds a live error line under it),
  side-by-side fields share a `formGrid` (two columns at most in a
  dialog), checkboxes/radios use `formCheck`, and every text field,
  select, and in-body button (`.button`) is the same height. The
  builders live in `src/ui/dialogs/form-layout.ts`. Design system 2.5.0
  (D-47 to D-51 in `design-system/docs/decisions.md`) sets the rules:
  label above the control, gaps from `--label-gap`, `--stack-gap` and
  `--section-gap` only, no shaded title or footer band, the committing
  button last in the footer with Cancel just before it and any other
  action marked `atStart` (far left), and a dialog width passed to
  `openDialog` as `sm` / `md` (default) / `lg` (360 / 480 / 640px). Build
  new controls from these helpers rather than ad-hoc rows.
- **Long lists.** `formField` gives a list of more than 12 choices a search
  field (`searchWhenLong` in `src/ui/searchable-select.ts`, design system
  D-73): the `<select>` keeps the value and its events, and a button over it
  opens the list. Typing narrows it with no regard to case, width or kana
  (`src/ui/search-text.ts`). A row outside `formField` calls
  `searchWhenLong` itself, and a list of numbers opts out with
  `data-numbers`. Time zones are also found by offset, name, country and city
  (`src/ui/dialogs/timezone-choices.ts`).
- **Dialog or panel.** Design system D-46: a modal dialog only for what
  must be answered before going on (a confirmation, a short input that
  starts an action, a pick-and-close choice, the OK/Cancel Settings);
  everything used while looking at the sheet (reference text such as the
  shortcut list and formula help, settings adjusted while watching the
  result, lists moved through) is a side panel. Help ▸ Getting Started,
  About, Keyboard Shortcuts, Formula and Function Help, JSON That Opens as
  a Table and Terms and How It Works (`src/ui/dialogs/help-panels.ts`),
  Release Notes (`src/ui/dialogs/release-notes.ts`),
  Sheet ▸ File Version History (`version-history-panel.ts`) and the settings
  of a [comparison](comparing-two-files.md) are panels. A panel opened with a `key` exists
  once: asking for it again expands the open one. One that is about a file
  closes when its file is gone, with the `close` its builder is given, which
  leaves the keyboard where it is. Keyboard Shortcuts has a
  search field at the top, like Formula Help: it keeps the rows whose keys
  (as shown on this platform) or description hold what is typed, hides a
  group left with none, and says so when nothing matches. Each row's keys
  show as a key cap (`<kbd>`), and the Markdown documents group lists the
  formatted view's own keys. Getting Started is not a tour of the screen
  but what a person comes to do (design system D-92): five goals (correct a
  CSV, add up numbers, compare two files, tidy the same CSV every month,
  write a document), each with the one thing worth knowing here and buttons
  that start it (`GOALS`), then the questions of someone who is stuck, each
  folded under the words they would use, and links to the other help panels.
  A question that cannot come up is left out, such as the one on downloads
  where the browser saves into the file itself. On a screen the panel fills,
  a start button closes it first. The home screen's Getting Started button
  opens it too.
- **Release notes.** Help > Release Notes shows `CHANGELOG.md` and the archived
  series in `docs/changelog/`, each entry in the app's language, or in English
  where it has no Japanese text. The series in use is open and the older ones
  are folded, built when they are unfolded. `scripts/lib/release-notes.mjs`
  reads the files at build time and packs them into a script of their own,
  which the page loads after the app, so they cost no startup time and work
  offline. Changes merged since the last release stand first, and the version
  then ends in a `+` ([releasing.md](../operations/releasing.md)). The minimal
  edition has none of this.
- **A dialog's size.** The size a dialog opens with is its smallest: dragging
  an edge or a corner only makes it larger (`makeResizable` in
  `src/ui/drag-resize.ts`; the side across from the one dragged stays put). The button in its title bar maximizes it and puts
  it back where it was, at the size it had (`src/ui/dialog-maximize.ts`,
  design system D-90). A small dialog, a confirmation or one short input, has
  no such button. No choice is remembered: the next dialog opens at its own size.
- **A click beside a dialog closes it** (`src/ui/dialog-backdrop.ts`, design
  system D-117), as Esc does. When something in the dialog was changed, it asks
  before the input is thrown away.
- **Settings dialog.** File > Settings… (`src/ui/dialogs/app-settings.ts`)
  is one large dialog in four categories, tabs down the left (a row on a
  phone) with a search field above them (`settings-pages.ts`): General
  (language, theme, toolbar), Display, Editing (tips, Ctrl+Shift+V, growing
  rows while typing) and Files (fitting columns on open, the maximum size, the
  question before a save deletes old versions). The search leaves only the
  settings whose label, choices or category contain every typed word, from all
  categories at once; Esc clears it before it closes the dialog. The window
  keeps one height whatever the category or the search shows (design system
  D-76); only the settings scroll. Display (`settings-display.ts`)
  shows one level at a time behind a This browser / This file / This sheet
  switch (the file and the sheet for an RSF file, the sheet for a grid
  sheet; it opens on the most specific one). Each setting is a row, its name
  on the left and its picker on the right; one that is not chosen shows the
  value in effect and which level decides it ("100% (last used)") on a plain
  fill, and only a chosen one has an outline (design system D-65). A sheet
  value is written
  only when changed, after the file level, so one chosen with a file value
  wins and one the file value cleared stays cleared.
- **Settings panel (objects).** The objects panel
  (`src/ui/objects-panel/index.ts`) is also the settings panel of design system
  D-53: selecting one shape, picture or chart opens it by itself with that
  object's settings only, titled after its kind ("Chart Settings"); selecting
  another object changes them, and selecting none closes it, so the panel under
  it in the dock comes back. Closed with ×, it stays closed for that object
  until another is selected; a double press or Enter on the object opens them
  all the same, and so does "Chart Settings…" (after the object's kind),
  first in the object's menu when one object is picked
  (`src/ui/grid/objects/menu.ts`). It never opens by itself on a phone held
  upright; there the bar under the picked object has Settings (below).
  Enter on the object, the bar's Settings and the menu's "… Settings…" also
  move the keyboard to the settings' first field (`openSettings(true)`); a
  double press leaves it on the text typed on the shape. Escape in the
  panel, or × pressed while the keyboard is in it, closes the settings and
  hands the keyboard back to the selected object (`Grid.focusObject`), or
  to the cells when none is selected.
  Insert > Object List… (or Show All Objects in the settings) shows the
  list of every object instead, which stays open.
- **Chart settings.** `src/ui/objects-panel/chart/` has a module for each part of
  them. What most charts need no change of is behind a name that opens it
  (`folded` in `fields.ts`): the names in the legend, how the marks are drawn, a
  single value, trend lines and errors, and the background and text. An open one
  stays open when the panel is drawn again. A setting is shown only where the type
  of the chart has it, and the usual value of one is stored as none, so that a
  chart goes on looking as the app draws it. The labels have a choice of the series
  they are for once more than one has any. Patterns and gradients come from `.xlsx`
  files: the panel shows the one color, and picking another takes their place.
- **Shadows.** A shape and a picture can have one (`src/ui/objects-panel/shadow.ts`):
  one list says which way it falls, or that it is around the object, and its color,
  clearness, blur and distance follow below. On the sheet it is a `drop-shadow` filter,
  and in images and on paper an SVG filter (`src/ui/object-export.ts`).
- **Shapes.** `src/core/workbook/shape/` draws every figure from its size and
  the values of its handles, and `src/ui/shape-svg.ts` puts that on the sheet, on
  paper and into images. Insert > Shape offers the few that are used most; the
  Shape list in the settings (`src/ui/objects-panel/shape.ts`) has all, in groups,
  with a field for each handle. A setting of the text there is for all of it: it
  takes the place of what parts of the text have of their own. Typing keeps the
  looks of the parts, and a new character looks like those it is typed over.
- **Shape bar.** One picked shape (not a picture or a chart, and not one
  locked, hidden or in a protected file) gets a small toolbar 8 px under
  its box (`src/ui/grid/objects/bar.ts`, drawn by the object layer): Fill
  (not for a line or an arrow), Line, and Text for the kinds typed on the
  shape. Fill and Line open the shared color picker in a form popover under
  the button, with the "No fill" / "No line" choice; each pick is one undo
  step. The bar is left out while the shape is dragged or its text typed,
  and a press on it never reaches the shape or the cells. On a phone held
  upright, where the settings do not open by themselves, every picked
  object that is not hidden gets the bar, with Settings last (alone under
  a picture, a chart, a locked shape or one in a protected file; design
  system D-56).

- **Dock position.** The Panel position menu picks left, top, bottom, or
  right (the current side checked; the button shows its icon); a top/bottom dock sits below the menu bar and document
  tabs / above the status bar rather than covering them (a top dock starts
  exactly where `#app-content` does, so it follows the tabs whether they
  share the menu bar's row or not — #596), and reserves its own space as a
  genuine split view rather than floating over the sheet.
- **Resize.** Drag the panel's inner edge to resize it.
- **Maximize.** Maximize Panel at the end of the same menu (checked while
  maximized) expands the panel to take the whole area, and back: a left/right-docked panel
  spans the full viewport width, and a top/bottom-docked one fills
  everything between the top chrome (menu bar, document tabs) and the
  bottom chrome (worksheet strip, status bar). A manual resize still stops
  160px short of the viewport, so dragging never hides the sheet entirely.
- **Several panels at once (accordion).** Every open side panel — the
  transient ones (Filter, Sort, Format, SQL Query, …) and the persistent
  ones (comments, the Markdown/JSON/YAML previews) — shares one dock: the
  same side and size. With more than one open, only one is expanded; the
  others collapse to their title bar, stacked in the dock instead of lying
  on top of each other. Clicking a collapsed title bar (or pressing
  Enter/Space on it) expands that panel and collapses the rest; a newly
  opened panel starts expanded, and changing the dock side, size, or
  maximize state from any panel moves the whole dock. The dock's space
  stays reserved until the last panel closes (#598). The bookkeeping is
  `openSidePanels` in `src/ui/dialogs/side-panel.ts`: a panel joins through
  `applySidePanelPosition` and leaves through `releaseSidePanel`. A
  persistent panel opens and closes through `showDockedPanel` and
  `hideDockedPanel` (or `setDockedPanelShown`), which wrap the two.
- **On a phone, a panel steps aside** once it has led to a place in the sheet
  (`uncoverSheet`, design system D-115): it folds to its title bar, so the place
  can be seen, and a press on the bar brings it back as it was. A maximized panel
  goes back to its own size for the same reason, on any screen.
- **Persistence within a session.** The most recently chosen dock position
  and size are remembered for the next panel opened in the same session
  (an in-memory preference, not written to the document or `localStorage`
  beyond what the theme/font preferences already use).
- **Dismissal.** Only the header's × (or Escape) closes a panel. No other
  button does: transient panels have no footer Close button, and the
  commands that show a persistent panel (View > Bars & Panels > Comments Panel) only open
  it. The Markdown, JSON and YAML sheets' Preview is a toggle command
  instead (View > Preview, one command for all three, and on their toolbars,
  shown pressed while the panel is open). On a phone held upright, where
  every panel is a whole-screen sheet, all three start with the preview
  closed so the text keeps the screen (`isPhonePortrait()`).
  Apply and Clear never do: the command passes an `onApply` handler
  (`ApplyHandler` in `src/app/ports/ui-port.ts`, run through `applyWhileOpen` in
  `src/app/commands/shared.ts`), so each press applies immediately — one
  history entry per press, to whatever is selected at that moment — and
  the panel stays open for further adjustments. Neither a stray click on
  the sheet behind it nor the window losing focus (a native color picker
  opening, switching apps) closes it, so adjusting settings in the panel
  is never silently discarded.
- On a phone or tablet held upright the default dock position is
  **bottom** instead of right, and a tablet turned sideways goes back to
  the right (design system D-56) — see
  [mobile-and-touch.md](mobile-and-touch.md) for the touch/viewport
  specifics of this shell.
