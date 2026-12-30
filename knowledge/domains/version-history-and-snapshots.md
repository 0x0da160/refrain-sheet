---
type: domain-concept
title: Version history and snapshots
description: Per-file on-by-default snapshot recording on every successful save that changed something, the retained-snapshot cap and its custom or maximum override, Restore vs. read-only Preview, and Clear Version History.
sources:
  - resource: ../../CHANGELOG.md
status: stable
generated:
  by: claude-code
  at: 2026-09-28T16:00:00Z
---

# Version history and snapshots

Not to be confused with [Undo/Redo](undo-redo-and-history.md), whose
history is in-memory only and ends when the file is closed: version history
is a per-file, **on by default** setting that records a **snapshot** of the
file's content on every successful save that changed something, stored
inside the `.rsf` container itself, so past states survive closing and
reopening the file.

A save that changes nothing since the newest snapshot adds none
(`VersionHistory.record`). Everything the file stores counts as a change:
cells, styles, objects, each worksheet's own settings, and the file-level
display settings and auto-format option (compared through a key kept in
memory, since a snapshot holds content only; on open, the file's own
settings are the baseline). The save time, the writing release, and which
worksheet is shown do not count.

## How snapshots are stored

Snapshots are stored inside the file's JSON, in its `history` section,
and compressed together with the rest of it with Zstandard (see
[`../formats/rsf/json-document.md`](../formats/rsf/json-document.md#history)).
Each snapshot is stored as a **delta** — only what differs from the
snapshot after it (the newest: from the file's current content) — so a
save that changes a few cells adds a few hundred bytes, not another copy of
the workbook. The compressor alone could not do this: its match window is
far smaller than a typical workbook, so full copies compressed to nearly
their own size (a 2,000-row sheet with 20 saves was about 936 KB; with
deltas it is about 51 KB, the same as with no history). Files from earlier
releases store full copies (`snapshots`); they are still read, and the next
save rewrites them as deltas. In memory every snapshot is still a complete
workbook, so Preview and Restore are unchanged. A snapshot holds
the same kind of inert cell/style/formula data the live document itself
stores — never code, macros, or anything executable, consistent with the
container's general "inert data only" guarantee (see
[`../operations/security-threat-model.md`](../operations/security-threat-model.md)).

## Retained-snapshot cap

Up to 20 snapshots are kept by default, oldest dropped first once a save
would exceed the cap. The cap is configurable per file, from **File > This
File > File Version History…**: a custom number, or the **maximum**, which is
500 (`MAX_RSF_HISTORY_SNAPSHOTS`). Turning history off stops recording _new_
snapshots but keeps the ones already saved.

Before a save that drops snapshots, a confirmation says how many.
`RsfDocument.prepareSave` works that out before anything changes, so
cancelling keeps them all. A save that adds no snapshot drops none, even at
the cap, and does not ask. After the cap was lowered, the next save that adds
one drops all that are over it. "Don't show this question again" is saved
locally in the browser and applies to every file; File > Settings… (Files)
turns the question on again.

## Restore and Preview

- **Restore** replaces the file's current content with the chosen
  snapshot's. It asks for confirmation first, since — like Sort clearing
  or any other explicit content replacement — it is **not itself
  undoable**. The file keeps its content until the next save. The panel stays
  open beside the sheet, so a save can add a snapshot and drop others while
  it shows: Restore takes the snapshot that was picked, also when the file no
  longer has it. Restore cannot be chosen while the file is
  [protected](../ui/editing-and-ime.md#editing-a-protected-file). The panel
  says so, has an Unprotect File button, and follows the protection while it
  is open. Preview and the history settings do not change the content, so they
  stay available.
- **The panel is about one file**, the one it was opened for
  (`PanelFile` in `src/app/ports/ui-port.ts`). While another file is shown, it
  names its file, and neither Restore nor Apply Settings can be chosen: they
  would change a file that is out of sight. Preview changes nothing, so it
  stays available. Asking for the version history of the file in front opens
  that one instead. The panel closes when its file is closed or read again,
  as its versions are then no longer the file's.
- **Preview** opens a snapshot's content full-screen in the same real,
  virtualized grid and worksheet-tab strip the live app itself uses —
  evaluated values, every worksheet, no row/column cap — so it can be
  checked before committing to Restore. Preview is **read-only throughout**
  and commits nothing; it exists purely so a person can confirm which
  snapshot they want before taking the irreversible Restore step.
- **What changed.** Above the grid, Preview compares the snapshot with the
  one saved before it (`src/core/workbook/version-diff.ts`, sheets matched
  by id): cells whose value or formula changed are tinted with a solid bar,
  cells whose formatting alone changed get a dashed outline, and the bar
  counts both for the shown sheet, lists sheets added, deleted and renamed,
  notes a Markdown/JSON/YAML/text sheet whose text changed, steps through
  the changed cells (**Go to Next Change**), and can hide the highlight.
  The oldest snapshot has nothing to compare with and says so. Shapes,
  charts and images join the comparison once they exist.

**File > This File > Clear Version History…** deletes every recorded snapshot for the
current file, with a confirmation, since it can't be undone. The file still
has them until it is saved. While the file is protected and has snapshots, the
command is disabled and says why.

Only an `.rsf` file has a place for snapshots. For any other file both
commands are disabled and say why.

## In the file

The `history` section records whether history is on, the per-file cap
(`limit`, or `null` for the maximum), and the snapshots, oldest first — see
[`../formats/rsf/json-document.md`](../formats/rsf/json-document.md#history).
A file left on the defaults (history on, no custom cap, no snapshots yet)
has no `history` section at all.
