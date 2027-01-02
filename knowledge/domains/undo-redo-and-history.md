---
type: domain-concept
title: Undo/redo and history
description: What a person experiences pressing Ctrl+Z — one HistoryEntry per user-visible mutation, how Undo reaches past a save, what rides bundled into a single entry, and what is deliberately not undoable (Sort).
sources:
  - resource: ../../src/core/workbook/history.ts
  - resource: ../../src/app/state/editing.ts
  - resource: ../../src/app/state/after-save.ts
  - resource: ../../src/core/csv/saved-document.ts
  - resource: ../../src/core/workbook/undone-entry.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Undo/redo and history

This is the user-facing companion to
[`../architecture/invariants.md`](../architecture/invariants.md)'s "Atomic
history" bullet, which states the implementation guarantee (one
`HistoryEntry` per user-visible mutation, structural edits bundling their
formula-reference rewrites). This file describes what pressing Ctrl+Z
actually does from the user's side.

## The basics

- **Ctrl+Z / Cmd+Z** undoes; **Ctrl+Y**, **Ctrl+Shift+Z**, or
  **Cmd+Shift+Z** redoes.
- Typing within one cell edit is grouped into a single undo step (one step
  per commit) — you don't get a separate undo for every keystroke.
- **Replace All** and **Discard All Edits** are atomic: one Undo reverses
  the whole operation, however many cells it touched. On a CSV file,
  Discard All Edits also brings back the rows deleted since the last save
  (with any edits made in them before they were deleted), in the same step.
- A save keeps the history, so Undo and Redo reach past it, in every kind of
  file. The file as saved is the new baseline: as soon as something from
  before the save is undone, the tab shows unsaved changes, and the next save
  writes the file as it is on screen. See
  [Undo past a save](#undo-past-a-save).

## Undo past a save

A CSV tab goes on after a save with a new document of the bytes just written,
of which only what the save changed is read again (`readSaved` in
`src/core/csv/saved-document.ts`). Three things make the entries from before the
save still fit it:

- **Values.** In a CSV entry, `null` stands for "the value the file has". A
  save changes what that is, so the new document keeps, for every cell the
  save rewrote, the value and the bytes the file had
  (`src/core/csv/replaced-fields.ts`), and an entry notes how many saves it
  was made after (`savesBefore`). Undo asks for the value of that time
  (`restoreOriginal`), and gets it with its bytes: undoing everything and
  saving writes the file as it was before the edits, quotes and spaces
  included.
- **Rows.** An entry names rows by their record in the file. A row a save left
  out stays in the new document as a record the file does not have
  (`src/core/csv/row-overlay.ts`), so records keep their numbers, and Undo
  brings the row back where it was. A save then writes it again. A row that is
  inserted is such a record from the start. The entries of before get the
  numbers their rows have with it (`History.tableGrown`).
- **Unsaved changes.** A CSV document is changed while a value differs from
  the file's, a row of the file is deleted, or a row the file does not have is
  there. Redoing up to the save shows it as saved again. A new CSV whose rows or
  columns were inserted or deleted is changed without any edit: the rebuilt
  table holds the values typed until then, and no file does
  (`LosslessDocument.markUnsaved`).

A CSV table edited while a save is under way, or until the new document is
ready, goes on in the same way. The file gets the table as it was when the save
began (`LosslessDocument.copy`), and in the new document only what differs from
that is an edit, a deleted row or a row brought back (`changeAsSince`). So an
edit that was written is no change any more, and one that was written and undone
meanwhile is. Undo takes back what was
done during the save first (`History.saved`). Where a save cannot keep the
history (see below), the tab keeps the table it has, with all its steps, and
counts as unsaved until the next save, and the list of changes is off: what it
compares with is no longer in the file.

A workbook is one object before and after the save, so its entries fit it as
they are; it counts as changed after any undo or redo since the save, also
back to the state that was saved. Saving into an `.xlsx` file follows the steps
that lead from the saved file to the workbook (`History.changesSinceSave`). An
entry from before the save that was undone is among them as its reverse
(`undoneEntry` in `src/core/workbook/undone-entry.ts`), so a deletion of rows
taken back after the save is written as an insertion.

The list of changes, the edited-cells count and the notice a save shows are
about the difference to the file as last saved, not to the file as opened.
**Discard All Edits** goes back to the file as last saved too, and is one step
that Undo takes back.

What is not kept:

- The oldest steps, when those from before the save hold more than 500,000
  changed cells together. Steps since the last save are never dropped.
- A CSV file's history, when a save rewrote more than 500,000 cells, or left
  rows out of a file larger than 32 MB: keeping the old values, or the rows,
  would take too much memory. Also when the rows left out cannot be kept
  without changing how the others read, which takes a line ending of a lone
  CR. Then Undo starts anew at the save.
- Everything, when the tab goes on with other content: Reopen with Encoding or
  another delimiter, Edit as Table and back, the conversion to a spreadsheet,
  the first save of a new JSON Lines file, and a version brought back from the
  version history.
- Steps up to an insertion or deletion of rows or columns in a CSV file that
  was new then (File > New > CSV), which swaps the whole table.
- Steps up to a change of the columns of a CSV file (Insert Columns, Delete
  Columns, Split Column…, Add Columns from Another CSV…), at the next save. The
  step keeps the whole document of before, which is right for the file only
  until it is written.

The history lives in the tab. Closing the file, or the page, ends it.

## What rides bundled into one entry

A single `HistoryEntry` can carry more than the edit you made, because
Refrain Sheet's rule is that anything the edit implies undoes with it, in
one step:

- **Structural edits and their formula-reference rewrites.** Inserting or
  deleting rows/columns rewrites references in the affected worksheet, and
  `Name!`-qualified references to it from every other worksheet, as part
  of the same entry — see
  [formulas-and-references.md](formulas-and-references.md).
- **Wrapping turned on by a line break.** A cell of a worksheet whose
  committed value contains a line break wraps its text from then on, and a
  CSV table, whose cells have no look of their own, turns on "Wrap Long Cell
  Text" as a whole. Either rides in the same entry as the edit, so one Undo
  restores both the value and how it was shown.
- **Worksheet lifecycle changes.** Add, rename, duplicate, delete, and
  reorder are each one atomic, undoable operation — a deleted worksheet's
  data travels inside its own entry, so Undo restores it completely. See
  [workbook-and-worksheet-lifecycle.md](workbook-and-worksheet-lifecycle.md).
- **Workbook-wide Replace All.** Replacing across every matching worksheet
  applies as **one** undoable step, even though it may touch many
  worksheets.
- **Deleting rows of a CSV file.** Delete Rows on a CSV file is one
  `csvRows` operation, however many rows or separate blocks (the rows a
  filter shows) it deletes. It records the rows by their number in the
  file as opened, so it stays valid whatever the visible row numbers
  become, and an edit in a deleted row comes back when Undo restores the
  row. A CSV filter is view state outside history, so the filter before
  and after rides in the operation: Undo puts it back only when it is still
  the one the deletion left, and clears it otherwise, since its row
  numbers no longer match. A file never saved yet (File > New > CSV) still
  rebuilds the whole table in one `csvStructure` swap instead. See
  [csv-preservation-guarantee.md](csv-preservation-guarantee.md).

## What is not undoable

- **Sort** (`Data > Sort…`) is session-only view state, exactly like the
  current selection. It is never written to the `.rsf` container, is
  **not** an undoable `HistoryEntry`, and never marks the document dirty.
  Clearing the sort restores document order directly — there is no Undo
  step for it, because there was never a history entry to undo. Filtering
  is different: a filter **is** persisted in the container (though
  applying/clearing one is still an ordinary undoable operation, since it
  changes what the file will save).
- Row/column insertion or deletion drops the active sort outright (with a
  notification) rather than trying to keep it consistent with the new
  layout — since a sort was never in history to begin with, this is not
  an undo-related event, just a side effect of the structural edit. On a
  CSV file, undoing or redoing a row deletion drops it too, and so does
  Discard All Edits when it brings rows back (which also clears a filter).

See
[`../architecture/invariants.md`](../architecture/invariants.md) for the
"Sort = display order only, never mutate" and "Atomic history" guarantees
that make the above true.
