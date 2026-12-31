---
type: architecture-concept
title: System overview
description: The four architectural layers, command flow, document/workbook data flow, the WASM boundary, the SQL engine, and long-running-operation slicing.
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T11:00:47Z
---

# System overview

Four layers, dependencies flowing strictly inward (each layer may import
from the layers below it, never above — see
[module-boundaries.md](module-boundaries.md) for the enforcement rules):

```text
┌───────────────────────────────────────────────────────────────┐
│ UI (src/ui/)                                                  │
│   grid, menu bar, tab bar, formula bar, find panel, dialogs,  │
│   status bar, welcome screen, loading overlay, IME helpers    │
├───────────────────────────────────────────────────────────────┤
│ Application (src/app/)                                        │
│   AppState (tabs, selection, history integration),            │
│   Commands (typed command dispatch), file access, settings,   │
│   i18n, shortcuts, theme/font preferences, clipboard control  │
├───────────────────────────────────────────────────────────────┤
│ Core / domain (src/core/)                                     │
│   LosslessDocument (byte-preserving CSV), RsfDocument         │
│   (spreadsheet), formula engine, history, search, stats,      │
│   encoding, validation, serializer, RSF codec, scheduler      │
├───────────────────────────────────────────────────────────────┤
│ Infrastructure                                                │
│   core/csv/engine.ts (WASM bridge + JS fallback), generated/  │
│   (embedded WASM + glue), wasm/ (Rust crate), build scripts   │
└───────────────────────────────────────────────────────────────┘
```

## Command flow

Every user command — menu item, context menu, keyboard shortcut,
drag-and-drop, welcome-screen button — dispatches through the single typed
command layer:

```text
input surface ─▶ resolveShortcut / menu / context menu
                      │  (CommandId = keyof the command catalog)
                      ▼
              Commands.run(id) ── catalog spec: enabled / disabledReason / run
                      │
        ┌─────────────┼──────────────────┐
        ▼             ▼                  ▼
     UiPort       AppState           file-access
  (dialogs,    (atomic mutations,   (File System Access
   toasts,      history entries,     API + download
   busy UI)     events)              fallback)
```

`UiPort` (`src/app/ports/ui-port.ts`, together with every dialog's input/result
types) is an interface, not a concrete class: the command layer drives
dialogs, notifications, and the busy indicator only through this port, which
keeps the whole layer unit-testable without a DOM
(`tests/app/commands/commands.test.ts`, `tests/app/commands/progress.test.ts`).

**One press does one thing.** A double click, a key held down and a press
repeated on a slow screen all ask twice for what a person wants once. Four
places take the second as the press already made:

- **A command** that makes a document, an object, a file dialog or a download
  has `once` in its spec: `Commands.run` ignores the same id for half a second.
  What is meant to be repeated (Undo, zoom, inserting rows) has none, and an
  on/off command switches back.
- **A button whose work ends later** and is not a command gets
  `oneAtATime` (`src/ui/components/button.ts`). A side panel does the same for
  its Apply, and opens once for one press (`openSidePanel`).
- **Input** (`src/ui/shell/press-guard.ts`, `src/ui/shell/input.ts`): the
  second half of a double click does not press what the first one put under the
  pointer, and a held key repeats only the commands that go one step further.
- **A save** (`src/app/commands/one-save.ts`): one at a time for each tab. A
  file changed while it is written stays unsaved. What puts another document in
  the tab, a conversion or reading the file again, takes turns with its saves
  (`betweenSaves`), so no save gives the new document the file of the old one.

## Data flow and document kinds

Two document kinds share one duck-typed editing surface (`EditorDocument`):

- **`LosslessDocument`** (`kind: 'csv'`) — the original bytes are the
  document. A parse index (built in Rust/WASM, JS fallback with identical
  semantics) maps records/fields to byte ranges; edits are stored as an
  overlay, and saving reserializes **only** edited field ranges
  (`serializer.ts` plans verbatim-copy + replacement segments). An unedited
  save is byte-identical by construction — see
  [invariants.md](invariants.md).
- **`RsfDocument`** (`kind: 'rsf'`) — a **workbook** of one or more
  `Worksheet`s (`src/core/workbook/worksheet.ts`). Cell inputs are the document;
  formulas evaluate lazily with memoization; a cell change invalidates the
  results that can read that cell, any other mutation all of them (see
  [invariants.md](invariants.md)). Saved as a `.rsf` file — a JSON document compressed with
  Zstandard (`src/core/rsf/codec.ts`; spec in
  [formats/rsf/index.md](../formats/rsf/index.md)); the binary format of
  releases up to 0.8.x (and `.rcsv`) is refused with an explanation.
  An opened `.xlsx` file is one too, with a link to its file (`Tab.xlsx`): a save
  writes the changed cells into that file's bytes
  (`src/core/interchange/xlsx/edit.ts`; see
  [Saving into an `.xlsx` file](../domains/import-export-and-conversion.md#saving-into-an-xlsx-file)).

### Workbooks and worksheets

A `Worksheet` owns _data_: its grid, formula inputs, row/column structure,
filter, and display settings. It never evaluates anything, because a formula
may reference another worksheet (`Sheet1!A1`) — evaluation belongs to the
workbook, which holds the single shared memo and in-progress set.

The whole single-sheet editing surface (`rowCount`, `getValue`, `setCell`,
`insertRows`, `filter`, …) is delegated by `RsfDocument` to the **active**
worksheet. Operations that must target a _specific_ worksheet use the
explicit `…On(sheetId, …)` forms; history operations carry an optional
`sheetId` for exactly that reason, so a single history entry can span
worksheets and still undo atomically.

Two independent tab strips exist and must not be confused:

| Strip                   | Lists                                     | Owner                |
| ----------------------- | ----------------------------------------- | -------------------- |
| `TabBar` (above grid)   | open **documents** (files)                | `AppState.tabs`      |
| `SheetBar` (below grid) | **worksheets** inside the active workbook | `RsfDocument.sheets` |

After the files, `TabBar` also lists the open comparisons
(`AppState.comparisons`). A comparison holds no document, and is in front only
while no file is: see [Comparing two files](../ui/comparing-two-files.md).

Conversion between the two document kinds is **always explicit and
confirmed** (never silent), and CSV → RSF is documented as lossy with
respect to the original byte layout.

A worksheet also has a **kind** (`'grid'`, `'markdown'`, `'json'`, `'yaml'`,
or `'text'` — see
[formats/rsf/overview.md](../formats/rsf/overview.md#worksheet-kinds)):
a
non-`grid` kind holds one document as its sole content (source lives in cell
A1) and is rendered by a docked source/preview surface in the spreadsheet
area instead of the grid while active. None of these kinds is ever evaluated
as a formula or exported to CSV.

## Floating surfaces (menus, context menus, submenus)

Every floating surface is placed by one viewport-aware helper,
`src/ui/popup.ts` (`positionPopup`): it measures the mounted element, then
flips or clamps it against the **visual** viewport, and caps the height with
`overflow-y: auto` when taller than the viewport. There are **no hard-coded
offsets** — a change that reintroduces a magic `innerWidth - 240` constant is
a regression. `src/ui/context-menu.ts` (`ContextMenu`) is the one surface
for every right-click menu (grid, document tab strip, worksheet strip),
owning placement, roving-focus keyboard navigation, submenu open/flip, and
dismissal.
The menu bar (`src/ui/menu-bar/`) and `ContextMenu` can both open a submenu
inside a submenu, but the menu bar's eight menus (File, Edit, View, Insert,
Format, Data, Sheet, Help, grouped by what a command acts on) go no deeper
than one submenu and hold at most 12 items each (design system D-54;
`tests/ui/menu-bar/menus.test.ts` checks both, and the D-58 rule that a group
between separators has icons on all its items or on none). The app's own
settings (language, theme, colors, editing tips, fitting columns on open)
are in File > Settings…, not in the menus. The action search after the
menu names (Alt+/) indexes the same menu model; see
[menus-and-action-search.md](../ui/menus-and-action-search.md).

## The WASM boundary

`src/core/csv/engine.ts` is the only module that touches the generated
bindings, exposing these narrow interfaces:

- `CsvEngine` — parsing, serialization planning/apply,
  stats reduction, literal counting;
- `RsfCodec` — Zstandard compression for `.rsf` (Raw blocks under the
  JavaScript fallback), bounded decompression, CRC-32; `inflateRaw` —
  bounded DEFLATE for `.xlsx` import;
- `openXlsxSheet`, `openXlsxStrings`, `newXlsxSheet`, `newXlsxStrings` — the
  cells and shared strings of an `.xlsx` file, read or written chunk by chunk;
  null under the JavaScript fallback, where TypeScript does the same.

The WASM binary is embedded in the script and instantiated locally (no fetch —
this is what keeps `file://` working); see "Data packed into the script" below. A pure-TypeScript fallback with
byte-exact, parity-tested semantics (`tests/core/csv/wasm-engine.test.ts`) is
used when WebAssembly is unavailable. There are no Web Workers: the engine is
synchronous, and long scans are time-sliced on the main thread instead (see
below).

The memory of a WASM instance only grows, and the engine needs several times
the bytes it is given. So it gets a CSV file over 3 MiB in pieces of 2 MiB, and
the memory follows the piece, not the file (`readIndex` in
`src/core/csv/pieces.ts`).

What it tells of a piece is counted from the start of the piece and never
changed. `TableIndex` (`src/core/csv/table-index.ts`) keeps where each piece
starts, and finds a record or a field through that. A save of a few cells
therefore reads little again: the pieces without a change are taken over,
wherever they start now, and only the others are read from what was written
(`readAgain`). Two documents can share a piece, so the one before the save stays
right too. All of a file is read again only when a save changed its encoding,
for JSON Lines and JSON files, and in the rare case that what was written runs
into the record or the line ending after it. `tests/core/csv/pieces.test.ts`
compares the index of a file in pieces, and the one after a save, with what the
engine gives for the whole file.

## Data packed into the script

The app is one script, so what is not code travels inside it: the two WASM
binaries and the texts of both languages. `scripts/lib/packed-data.mjs` packs
each with DEFLATE when the app is built and gives it to the code as a module
(`packed:csv-core`, `packed:sqlite`, `packed:catalogs`); the sources in
`src/generated/` and `src/locales/` stay as they are, and tests import the same
modules. `unpack` in `src/core/unpack.ts` reads them with the browser's
`DecompressionStream`, or with `src/core/inflate.ts` where a browser has none.
Unpacking is asynchronous: `src/main.ts` waits for the texts before it starts
the app, and the engines are unpacked after the first frame. The code itself is
not packed, and
[performance-principles.md](../operations/performance-principles.md)
("Deliberate non-optimizations") says why. `scripts/check/dist.mjs` unpacks what the build holds and
compares it with the sources byte for byte.

## The SQL query engine

`src/core/sql/engine.ts` provides local, read-only SQL analysis (Data > Run
SQL Query…), executed by [sql.js](https://github.com/sql-js/sql.js) (SQLite
compiled to WebAssembly), embedded the same way as the Rust core
(`scripts/build/embed-sqljs.mjs` → `src/generated/sqljs-wasm-payload.ts`) and
instantiated from those unpacked bytes via sql.js's `wasmBinary` option —
`locateFile()` is never set, so the `file://` / `connect-src 'none'` offline
guarantee holds exactly as it does for the Rust core (`scripts/check/dist.mjs`
asserts both). The engine has no dependency on the DOM or the command layer
and never mutates its input: `src/app/commands/sql.ts` adapts a `Tab`'s
document into the engine's plain `SqlTable` shape (a header row plus string
rows, capped at `SQL_MAX_SOURCE_ROWS`), loaded into a fresh, ephemeral
in-memory SQLite database per query (closed immediately after). A query is
accepted only when it tokenizes to a single statement whose first keyword is
`SELECT` — not a keyword blacklist (string/quoted-identifier contents and
comments can never hide or fake a keyword) — so
`INSERT`/`UPDATE`/`DELETE`/`DROP`/`ATTACH`/`PRAGMA`/a second statement/etc.
are all rejected before SQLite ever sees the query. There is exactly one
queryable table per query — the fixed literal `data` in `FROM data` — so a
worksheet's display name never has to be parsed or escaped as a SQL
identifier; `WITH` and `EXPLAIN` are deliberately still rejected by the gate
for this first iteration (see the file's header comment for the exact scope
and why).

The panel's **Build a Query** section (`src/ui/dialogs/sql-builder.ts`) is
only a way to write that same query: `src/core/sql/builder.ts` turns the
chosen columns, conditions (all or any), one group-by column with
COUNT/SUM/AVG/MIN/MAX totals, sort and limit into a `SELECT … FROM data`
string, with every column double-quoted and every typed value a quoted
string literal (or a plain number when it is one exactly as typed), and
`instr`/`substr` instead of `LIKE` so `%` and `_` stay literal. The result
goes into the query box and runs through the same gate. Column names come
from `sqlColumnNames` (the engine's header deduplication, so a blank header
is `colN`). **Put Results in New Sheet** (`writeSqlResult` in
`src/app/commands/catalog/data.ts`) is the only write: the result's header
row and rows (at most `SQL_MAX_RESULT_ROWS`) become a new worksheet after
the active one through `AppState.addSheetFromValues` (one undoable
`sheets` entry), or a new unsaved RSF tab when the source is a CSV; the
source itself is never changed.

## Long-running operations

`src/core/scheduler.ts` provides cooperative time slicing
(`forEachIndexSliced`: ~12 ms wall-clock budget per slice, hard index cap,
yield between slices), applied uniformly by the command layer:

1. **Slicing only wraps read-only scan phases.** Mutations are applied
   afterwards, synchronously, as one atomic, singly-undoable history entry.
2. **No stale result, and no lost edit.** Every sliced operation checks at each
   yield, and again after completion, that it still reads what the tab holds. A
   conversion, an export and a copy of a sheet read the document again when it
   was edited or saved meanwhile (`readUnchanged` in
   `src/app/commands/long-read.ts`). A paste, a filter and Flash Fill do so too,
   and go back to the sheet they began on (`readShown`). Other work ends without
   changing anything when `tab.doc !== doc`. What asks the user about a CSV file
   waits for a save under way first (`askAfterSave` in
   `src/app/commands/one-save.ts`), because the save puts another document in
   the tab.
3. **Honest progress.** 100% is never shown while work remains; phases with
   no honest percentage show a labeled indeterminate state instead.
4. The busy indicator is always cleared in a `finally`, success or not.

Work that is no run over indices is a generator that says how far it is
whenever it can pause (`PacedWork` in `src/core/paced-work.ts`). `runInSlices`
gives the browser its turn there, and `runAtOnce` does the same work in one go,
for a caller that needs the result now. Reading a CSV file is such work
(`readTable` in `src/core/csv/read-table.ts`): its encoding, its index, and
whether all of it can be decoded. `readCsvFile`
(`src/app/commands/csv/read-file.ts`) is the one way in for opening, comparing
and adding a sheet. The user can stop it with Cancel on the busy indicator or
with Escape: the work then ends where it can pause (`stoppable`), and nothing
has changed. Before a file that takes much of the memory of the device is read,
`mayOpenCsv` (`src/app/commands/csv/large-open.ts`) asks.

Reading back what a save changed is such work too (`readSaved` in
`src/core/csv/saved-document.ts`). It starts after the file was written and the
user was told so, without a busy indicator, and the tab can be edited
meanwhile. The document that comes out of it takes these edits over.

The search of Find is not one of these: it goes on beside what the user does,
without a busy indicator, and waits its turn behind everything else
(`yieldInBackground`). See
[find-replace-and-goto.md](../ui/find-replace-and-goto.md).

## Where to add things

| You want to…                      | Put the logic in…                                       | Wire it via…                                         |
| --------------------------------- | ------------------------------------------------------- | ---------------------------------------------------- |
| Add a new user command            | a `CommandSpec` in `src/app/commands/catalog/`          | menu-bar/shortcut tables; `enabled` for state        |
| Add a document operation          | `LosslessDocument` / `RsfDocument` + `AppState`         | a `HistoryEntry` so it is atomically undoable        |
| Add a heavy scan                  | a pure function in `src/core/`                          | `forEachIndexSliced` / `PacedWork` + progress rules  |
| Add a dialog                      | `Dialogs` + a `UiPort` method                           | called from the command layer only                   |
| Accelerate a byte-level primitive | `wasm/src/` + a JS fallback in `src/core/csv/engine.ts` | parity tests in `tests/core/csv/wasm-engine.test.ts` |
