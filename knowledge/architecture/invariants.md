---
type: architecture-concept
title: Key invariants
description: The behavioral guarantees — CSV byte preservation, atomic undo history, RSF container safety, and others — that tests and code review exist to protect.
sources:
  - resource: docs/architecture.md (migrated content; file removed after migration — see knowledge/log.md)
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T11:00:47Z
---

# Key invariants

- **CSV byte preservation:** saving an unedited CSV writes the loaded bytes
  verbatim; edits reserialize only the affected field ranges. Deleting
  whole rows removes exactly those records' bytes (record start through
  its line ending) and nothing else, except that a file without a final
  newline keeps ending without one; a deletion that would make the rest
  read as different rows is refused (`checkRowDeletion`), and a save with
  deleted rows parses its own output and refuses to return bytes that
  read back differently. No performance or refactoring change may
  normalize or reserialize unaffected content (guarded by identity, fuzz
  and row-deletion property tests: `tests/core/csv-row-deletion*.test.ts`).
- **Atomic history:** every user-visible mutation is exactly one
  `HistoryEntry`; undo/redo replays entries in reverse/forward order.
  Structural edits bundle their formula-reference rewrites into the same
  entry — including rewrites that land on _other_ worksheets, which is why
  an operation carries an optional `sheetId`. Worksheet lifecycle changes
  (add, rename, duplicate, delete, reorder) are ordinary entries too: a
  deleted worksheet travels inside its entry, so undo restores it with its
  data.
- **Presentational state rides with its edit:** enabling "wrap long rows"
  automatically because a committed value contains a line break is a `wrap`
  operation bundled into the **same** `HistoryEntry` as the edit, so one
  undo restores both the value and the prior wrap state. It is decided from
  the _displayed_ value (a formula's result, never its source), announced
  politely, and — for RSF — persisted per worksheet; it never marks a
  document dirty and never touches CSV bytes.
- **Range move rewrites references, never guesses:** moving a rectangle
  (`src/core/workbook/range-move.ts`, RSF-only) plans every cell write and formula
  rewrite from current values before touching the document, so the whole
  move is one atomic, undoable entry. A reference to a moved cell follows
  it; every other reference — and any range that only partially overlaps
  the move — is left exactly as written.
- **Workbook-wide recalculation:** the evaluation memo is workbook-wide,
  because a cross-sheet reference means a change anywhere can invalidate a
  formula anywhere. A kept result must always equal what recomputing
  everything would produce. A change to one cell's input drops only the
  results that can read that cell — found from the formulas' own text, as
  every reference is written out (`src/core/workbook/recalc-dependents.ts`)
  — hiding or showing rows drops the subtotals and what reads them, and any
  other mutation (rows, columns, worksheets, settings) drops the whole memo. So does any cell change in a workbook the narrow rule does
  not cover: one holding a dynamic array, or one where a circular reference
  has been met. Recalculation stays lazy and memoized — no dependency graph
  is stored. `tests/core/recalc-incremental.test.ts` holds a long-lived
  workbook against a freshly built one after every step.
- **RSF container safety:** magic/version are validated as a pair, the body
  CRC is checked, decompression is bounded by the declared length (512 MiB
  ceiling), and parsing never executes anything. Display settings (zoom,
  column widths) are presentational only — validated and clamped on load,
  never affect cell data, never mark a document dirty. A structurally
  readable but invalid filter is dropped (never guessed at) with a warning
  (see [formats/rsf/index.md](../formats/rsf/index.md)).
- **Filter = hide only, never mutate:** a filter (`src/core/workbook/filter/`) only
  computes a hidden-row set; it never deletes, reorders, or rewrites cells,
  and the only formulas that notice are subtotals, which count the rows on
  screen (`src/core/workbook/shown-rows.ts`). The virtualized grid collapses
  hidden rows to zero height in the row-height index — no DOM is
  materialized for them — and copy/fill/clear/Flash Fill/selection-stats,
  Delete Rows and keyboard navigation all skip hidden rows consistently.
  Inserted and deleted rows and columns move the filter with them in the
  same undoable step: the rows it hid stay hidden, and only a deleted
  column's own criteria (or the whole filter, when its header row or every
  row or column of it goes) are removed.
- **Sort = display order only, never mutate:** a sort (`src/core/workbook/sort.ts`)
  only computes a display-order mapping; it never deletes, reorders, or
  rewrites cells. Unlike a filter, a sort is session-only view state — never
  persisted, not an undoable `HistoryEntry`, and never marks the document
  dirty; editing inside a sorted range is refused until the sort is cleared.
- **One zoom sizing model:** the grid's per-tab zoom scales one set of JS
  metrics (row height, header width, wrap line box) and drives the CSS via
  inline custom properties set from those same values, so the element
  height and CSS line box cannot diverge at any zoom level
  (`tests/ui/zoom-alignment.test.ts`). Column widths are stored at 100% zoom.
- **Deterministic Flash Fill:** pattern inference (`src/core/flash-fill.ts`)
  is a bounded, deterministic search over closed data structures — no
  network, no model, no dynamic code — and a fill is proposed only when
  every matching candidate agrees on every affected cell; anything else is
  refused as ambiguous with an explanation.
- **Formula index:** `RsfDocument` maintains a per-row formula-cell count in
  parallel with the data so formula enumeration skips formula-free rows;
  consistency with the data is enforced by a property-based test
  (`tests/core/formula-index.test.ts`).
- **Offline runtime:** no runtime network access of any kind — no CDNs,
  remote fonts, analytics, or fetches. `npm run check:dist` asserts the
  production bundle is self-contained (verified passing as of this
  concept's `generated` timestamp).
- **IME safety:** the grid's keyboard target is a persistent hidden sink
  textarea that is promoted in place into the cell editor, so composition
  never starts in a non-editable element and no printable character is
  ever synthesized from `keydown` (`tests/ui/ime-composition.test.ts`).
- **Single version source:** `package.json` is the only place the app
  version is written; `src/core/app-identity.ts` imports it (and
  `src/app/version.ts` derives the display form from that), and
  `scripts/check/versions.mjs` gates drift.
