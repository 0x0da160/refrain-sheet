---
type: operations-concept
title: Performance principles
description: The responsiveness principles, the "what is optimized where" map, and the deliberate non-optimizations, including the WASM-offload candidates surveyed in Issue #408.
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T12:00:58Z
---

# Performance principles

## Principles

The targets follow the classic human response-time limits: about **0.1 s**
is perceived as instantaneous (direct manipulation must land here), about
**1 s** keeps the train of thought (a pause is noticed but tolerated
without a progress cue), and beyond that a wait needs visible, honest
progress.

- **Acknowledge the input before doing the work.** A pressed control shows
  its `:active` state on pointer-down (`src/styles/base.css`), selection
  and focus paint before any aggregate is computed, so even a slow action
  never reads as a missed click or tap.
- **No indicator for a wait nobody would notice.** The busy overlay is in
  the DOM (and announced) as soon as an operation starts, but reveals
  itself only after ~0.3 s through a compositor-driven opacity animation
  (`src/styles/loading-overlay.css`) — that still runs while a synchronous
  step holds the main thread, so a long wait is never left bare, while a
  short one no longer flashes a full-window scrim, which makes it feel
  slower than it is.
- **Feedback first.** Selection, focus, editing, and menu interactions
  give visual feedback immediately; aggregate results (statistics, match
  counts) may arrive a moment later with an honest "Calculating…" /
  progress state — never a frozen UI and never a misleading "done" state.
- **The main thread is for input and paint.** Long scans are sliced
  (~12 ms budget per slice, hard index cap per slice) with yields in
  between; byte-heavy work runs in Rust/WASM. A yield is
  `scheduler.yield()` where the browser has it and `setTimeout(0)`
  elsewhere (`yieldToBrowser` in `src/core/scheduler.ts`): a timer set
  from five or more nested timers waits at least 4 ms, which made a
  1,000,000-cell scan of 245 slices about four times slower in Chromium
  (1.36 s against 0.33 s, measured 2026-12-15). `scheduler.yield()` resumes
  ahead of the page's timers, which is right for work the user waits for.
  Work that goes on beside what the user does, such as the search of a large
  file, waits its turn instead (`yieldInBackground`).
- **Mutations are atomic.** Slicing only ever wraps _read-only_ scan
  phases. Mutations are applied synchronously in one undoable operation
  after a scan completes, so cancellation or interleaving can never leave
  a partially-mutated document.

## What is optimized where

| Path                                                             | Mechanism                                                                                                                                                                                                 | Code                                                                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening / parsing CSV                                            | Rust/WASM byte parser + indexer, busy indicator painted first; a file over 3 MiB in pieces, with the browser's turn and the progress in between; the encoding check decodes the file once                 | `wasm/src/csv.rs`, `src/core/csv/engine.ts`, `src/core/csv/pieces.ts`, `src/core/csv/read-table.ts`, `src/app/commands/csv/read-file.ts`      |
| Saving a CSV                                                     | Only the pieces of the file the save changed are read again, with the browser's turn in between, after the user was told of the save; the file is written in parts of 8 MiB, without a copy of it         | `src/core/csv/table-index.ts`, `readAgain` in `src/core/csv/pieces.ts`, `src/core/csv/saved-document.ts`, `src/app/file-access.ts`            |
| Startup                                                          | The page draws the launch screen from its HTML and CSS alone; the texts are unpacked before the app starts, the WASM engines after its first frame, and the first open awaits the same idempotent promise | `index.html`, `src/main.ts`, `src/ui/shell/preferences.ts`, `initCsvEngine`                                                                   |
| Reading the script                                               | What is not code is packed (DEFLATE), and the script is plain ASCII, so the browser reads less and keeps it at one byte per character instead of two                                                      | `scripts/lib/packed-data.mjs`, `scripts/lib/ascii-script.mjs`, `src/core/unpack.ts`                                                           |
| Grid rendering                                                   | Virtualization (visible window + overscan), in-place repaint unless a layout input changed                                                                                                                | `src/ui/grid/core.ts` (`LayoutSignature`)                                                                                                     |
| Scroll / drag selection / column resize / fill preview           | Passive scroll listener; rAF-scheduled re-render; leading-edge frame coalescing for pointer drags                                                                                                         | `src/ui/grid/dom-support.ts` (`frameCoalesced`)                                                                                               |
| Scroll within the overscan                                       | No DOM work while the rendered window (overscan included) still covers the viewport; rows rebuild once per overscan's worth of rows scrolled                                                              | `src/ui/grid/renderer.ts` (`windowCoversViewport`)                                                                                            |
| Resizing the grid (window edge, side panel, sheet list)          | Like a scroll within the overscan: only what is placed by the edges of the view is placed again. The size of the view is read once per render, before the first write                                     | `src/ui/grid/renderer.ts` (`onResize`), `src/ui/grid/metrics.ts` (`holdingView`)                                                              |
| Dragging the edge of a column or a row                           | The drawn cells get their new sizes and places, and only the texts these touch are laid out again. A row's height goes to the sheet when the drag ends, so no other row is measured                       | `src/ui/grid/mover.ts`, `src/ui/grid/metrics.ts` (`dragRowHeight`)                                                                            |
| Dragging a column edge with wrapping on                          | Only the rows on screen are measured while the edge moves; the off-screen pass runs once when the drag ends, and a pass that a later one replaced stops                                                   | `src/ui/grid/drag-operations.ts` (`endResize`), `src/ui/grid/wrap-layout.ts` (`scheduleWrapPass`)                                             |
| Opening, typing in or resizing a long text, JSON or YAML         | Only the lines near the view are in the document, coloured or marked; the whole text is joined into one string only when it is committed                                                                  | `src/ui/source/code-editor.ts`, `src/ui/source/line-reader.ts`; `scripts/ui-check/code-editor.mjs`                                            |
| CSV cell text (every value read: render, scans, conversion)      | Short pure-ASCII fields built directly from the bytes; value-only reads skip the `FieldNode` cache; per-field strict decode only when the file has undecodable bytes                                      | `src/core/csv/lossless-document.ts` (`decodeField`, `asciiString`)                                                                            |
| Selection statistics                                             | ≤ 20,000 cells synchronous; larger selections deferred: debounce, time-sliced scan, cancellation on newer selection/edit/tab, "Calculating…" placeholder                                                  | `src/ui/status-bar/index.ts`, `src/core/stats.ts` (`SelectionStatsAccumulator`)                                                               |
| Replace All                                                      | Time-sliced read-only match scan with % progress and cancellation, then one synchronous atomic `bulkEdit`                                                                                                 | `src/app/commands/range-ops.ts` (`replaceAll`), `src/core/scheduler.ts`                                                                       |
| Find-as-you-type counts                                          | 120 ms debounce, then every row is read, ~12 ms at a time after everything else the page has to do; the rows on the way of a move come first; of many matches only the number is kept                     | `src/ui/find/search.ts`, `src/core/search-run.ts`                                                                                             |
| Formula recalculation                                            | Lazy evaluation with memoization; only displayed cells are computed; a cell change drops only the results that can read it                                                                                | `src/core/workbook/recalc-engine.ts`, `recalc-dependents.ts`                                                                                  |
| `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT` filled down a table      | One pass over the column keeps the sums and extremes so far, added in row order, so the last bit is that of a sum from the first row on                                                                   | `src/core/formula/tally.ts`                                                                                                                   |
| `MEDIAN`, `STDEV`, `RANK`, `SMALL` and others of one range       | What was worked out from a range alone is kept with the range as read, until one of its cells changes                                                                                                     | `src/core/formula/kept-results.ts`, `src/core/formula/range-grid.ts`                                                                          |
| Operators over whole columns (`SUMPRODUCT((A:A="x")*B:B)`)       | Typed arrays instead of a value object per row; anything but two numbers goes to the ordinary operator, once per different text                                                                           | `src/core/formula/column-math.ts`, `src/core/formula/column-grid.ts`, `src/core/formula/functions/whole-columns.ts`                           |
| Filled-down formulas                                             | Consecutive copies of one formula share a single parsed tree, evaluated with a row shift; membership is decided by exact text                                                                             | `src/core/formula/template.ts`, `src/core/workbook/formula-runs.ts`                                                                           |
| `COUNTIFS` / `SUMIFS` / `AVERAGEIFS` over long columns           | Typed column copies and one cached bit mask per (column, criterion), 32 rows at a time; sums added in row order. A column asked for one value after another is grouped by value once                      | `src/core/formula/columnar.ts`, `src/core/formula/row-groups.ts`, `src/core/formula/column-notes.ts`, `src/core/workbook/column-store.ts`     |
| Formula-cell enumeration                                         | Per-row formula index (built lazily, maintained by every mutator) so the status-bar count and reference-rewrite scan skip formula-free rows                                                               | `src/core/rsf/document.ts` (`formulaPerRow`)                                                                                                  |
| `.rsf` save / open                                               | JSON + WASM Zstandard + CRC-32 behind the busy indicator; each look once with the blocks of cells that have it; a kept version is what changed, and is rebuilt when it is opened                          | `src/core/rsf/codec.ts`, `src/core/rsf/looks.ts`, `src/core/rsf/history.ts`, `wasm/src/compress.rs`                                           |
| `.xlsx` cells, both directions                                   | Rust inflates and reads, or writes and compresses, a worksheet in chunks; only plain cells cross as numbers and joined text, and TypeScript decides anything unusual                                      | `wasm/src/xlsx_read.rs`, `wasm/src/xlsx_write.rs`, `src/core/interchange/xlsx/sheet/scan.ts`, `src/core/interchange/xlsx/write/sheet-core.ts` |
| Saving changes into an `.xlsx` file                              | The compressed blocks of a worksheet that hold no change are copied as they are; only the others are compressed again                                                                                     | `wasm/src/blocks.rs`, `wasm/src/packed.rs`, `src/core/interchange/xlsx/patch/spliced-part.ts`                                                 |
| CSV field decoding (per-cell text, every field, every load/save) | One cached `TextDecoder` per (encoding, fatal) pair, reused across all fields                                                                                                                             | `src/core/csv/encoding.ts` (`decodeBytes`, `decodesCleanly`)                                                                                  |
| `VLOOKUP` / `MATCH` / `XLOOKUP`                                  | What is searched is kept with what was found out about it: a hash index for exact matches, the numbers in order for the nearest one; only a wildcard goes through all cells                               | `src/core/formula/functions/searched-line.ts`                                                                                                 |
| Inserting, deleting and moving rows and columns                  | The references of a formula in plain notation are found without its tokens; what holds for all formulas of a worksheet is worked out once                                                                 | `src/core/formula/plain-refs.ts`, `src/core/formula/rewrite.ts`                                                                               |
| Conditional formats                                              | The numbers of a rule's cells in order, and which values repeat, are kept until one of these cells changes                                                                                                | `src/core/workbook/conditional/numbers.ts`, `src/core/workbook/conditional/engine.ts`                                                         |
| Dates and numbers in their formats                               | A format code is read once; the calendar is counted out instead of going through `Date`                                                                                                                   | `src/core/formula/format-draw.ts`, `src/core/formula/format-date.ts`                                                                          |
| Row heights of a document                                        | What a look asks of its row is worked out once per look; numbers, empty cells and text that fits by the widths of its characters are never measured                                                       | `src/ui/grid/row-fit.ts`                                                                                                                      |
| Sort                                                             | The values of a key column are read and parsed once, then compared as numbers and texts                                                                                                                   | `src/core/workbook/sort.ts`                                                                                                                   |

## Deliberate non-optimizations

- **No Web Workers (yet).** The WASM engine is synchronous and fast enough
  that the busy indicator + time slicing meet the responsiveness targets;
  a worker would add a full data-copy cost per operation plus significant
  lifecycle complexity. Profiling that shows a specific operation
  exceeding its budget on reference hardware is the trigger for moving it
  to a worker.
- **No stored formula dependency graph.** Evaluation is lazy and memoized,
  and only the visible window plus the status bar ever request values.
  That bounded the work per edit by the viewport only while no displayed
  formula read a long range: a summary over a million rows made every edit
  recompute the million rows (about 20 s per change, measured in
  [million-row-demo.md](million-row-demo.md)). What a change reaches is now
  worked out when it happens, from the formulas' text — arithmetic on runs
  of filled-down formulas, not a graph of cells — and everything else keeps
  its result. A workbook holding a dynamic array, or one where a circular
  reference has been met, still recomputes everything per change.
- **No WASM multi-threading (`SharedArrayBuffer`).** Rejected by design,
  not merely deferred: `SharedArrayBuffer` requires cross-origin-isolation
  (`COOP`/`COEP` response headers), which have no `file://` equivalent, so
  it is structurally incompatible with the "open `index.html` directly in
  a browser, no server required" invariant. See Issue #54 (round-2 audit,
  Candidate 4).
- **The code is not packed, only the data.** A prototype packed the whole
  script of the offline build and ran it as one script whose SHA-256 the CSP
  names, which needs no `unsafe-eval`. The file went from 3.7 to 2.2 MB, but the
  release ZIP and the hosted download, which are compressed anyway, stayed as
  they are, and the home screen came later: 290 instead of 260 ms, and on a
  processor slowed down four times 860 to 910 instead of 720 ms. It was tried in
  Chromium alone.
- **No stronger packing than DEFLATE.** In Base64, the packed data would be
  52 KB smaller with Zopfli, 114 KB with Zstandard, 148 KB with Brotli and
  159 KB with LZMA (2026-12). Chrome's `DecompressionStream` reads neither
  Zstandard nor Brotli, so each needs a decoder in the app, and one for LZMA in
  JavaScript took 0.3 to 0.4 s for each part instead of 2 to 3 ms. Zopfli costs
  nothing at run time, but is one more build dependency for 1%. Brotli is worth
  another look once Chrome reads it.

## Where the time actually goes on the CSV read path (2026-09 profile)

A CPU profile of the CSV → RSF conversion (200,000×6 cells) found the
WASM parser itself was a small share of the time: the cost was on the
JavaScript side, **per field**, in the `FieldNode` object, a `subarray`
view, a bounded `Map` cache insert, and two `TextDecoder` calls (display
plus a strict undecodable check) — about 1 µs × 1.2 million fields. The
strict check is redundant whenever the whole file decodes cleanly
(structural bytes are ASCII and never split a character in any supported
encoding, as `hasUndecodableAnywhere` already relies on), and a short
ASCII field is cheaper to build by hand than to hand to `TextDecoder`.
Fixing those in JS took `RsfDocument.fromLossless` from ~1.42 s to
~0.39 s mean and a full value read of the same document from ~1.0–1.8 s to
~0.14 s on the same host.

Moving the decoding itself into Rust would not help: WebAssembly cannot
create JavaScript strings, so every string still crosses the boundary
through `TextDecoder`.

**Whole-file decode + slice — tried, measured, not adopted (2026-09).** A
micro-benchmark suggested decoding the whole buffer once and slicing field
values out of it (~18 ms for 1.2 million ASCII fields, versus ~91 ms for
the ASCII fast path). It was built end to end: a Rust `utf16_positions`
primitive (one forward pass mapping each field's byte offsets to UTF-16
offsets, with a JS mirror), a strict whole-file decode, and a switch to
slicing once an eighth of the fields had been decoded one by one (so a
first paint never pays for it). Measured as the first full read of a fresh
200,000×6 document (median of 8, three alternating rounds against the
unchanged code):

| File                   | Per-field (kept) | Whole-file + slice |
| ---------------------- | ---------------- | ------------------ |
| ASCII, short values    | ~136 ms          | ~116 ms            |
| ASCII, long values     | ~206 ms          | ~196 ms (noise)    |
| Japanese, short values | ~262 ms          | ~264 ms            |
| Japanese, long values  | ~302 ms          | ~325 ms            |

For non-ASCII text the UTF-8 → UTF-16 transcoding itself dominates (a
41 MB Japanese file takes ~140 ms to decode as one call), so a single call
only moves that cost, and the offset map (~47–100 ms in WASM for 2.4
million positions, plus copying the bytes into WASM memory) comes on top.
Only short ASCII values gained, by ~15%, and even an ASCII-only variant
without the WASM map regressed long Japanese values by ~7% (a larger
`decodeField`). Not worth a `wasm/` change, the extra code, or keeping the
decoded file alive through sliced strings. Revisit only with a
transcoder demonstrably faster than the engine's `TextDecoder`.

The copy of the parse index out of WASM memory (`records`/`fields` as
fresh `Uint32Array`s) is the other visible WASM-side cost; reading them as
views into WASM memory would avoid it but makes every later memory growth
invalidate the arrays, which is not worth the risk at the measured size.

## WASM-offload candidates surveyed, not adopted (Issue #408)

A sweep of `src/core/` and `src/app/` for CPU-heavy JavaScript paths not
yet backed by `wasm/src/*.rs`. None were adopted; recorded so the same
ground isn't re-covered blind in a future pass. The two mechanisms already
in `wasm/src/ops.rs` (`aggregate` for selection statistics, `count_literal`
for long literal search) remain the only general-purpose data primitives
moved into the Rust core.

- **Column/range sort** (`src/core/workbook/sort.ts`) — the comparator used to read
  and parse two cells through `get(row, col)` for every comparison. Since
  2026-12 the values of each key are read once into typed arrays, which made
  a sort of 100,000 rows about seven times faster (1,039 to 141 ms) with no
  second implementation. What is left is mostly reading the cells.
- **Filter row matching** (`src/core/workbook/filter/match.ts`, `computeHiddenRows`) — a
  linear scan of per-column closures compiled once per filter: plain
  `includes`/`startsWith`/`===` comparisons and a linear-time wildcard scan,
  no regex, each cell read only when a condition needs it, and each distinct
  text parsed (number, date, folded text) once per column. Like `statsAggregate` (see the note in
  [performance-measurements.md](performance-measurements.md)), the cost is
  dominated by `Number()` parsing and string comparisons V8 already
  optimizes well, not by anything a Rust loop would meaningfully speed up;
  offloading it would hit the same problem as sort: reading every cell
  through `get(row, col)` costs more than comparing it.
- **`SUMIFS`/`COUNTIFS`/wildcard criteria matching**
  (`src/core/formula/functions/index.ts`, `src/core/formula/criteria.ts`) — the
  closest real candidate (~166–244 ms per 100,000 cells measured), but the
  values are `FormulaValue`s of several kinds, errors included, so only the
  comparison core could move to Rust while type dispatch stayed in JS —
  the same evaluator-language-split risk that keeps formula evaluation
  itself JS-only. **Revisit only if profiling shows a specific
  `SUMIFS`/`COUNTIFS`-heavy sheet exceeding its responsiveness budget.**
  That happened with the million-row demo (2026-11); the scan was
  restructured in TypeScript instead (`src/core/formula/columnar.ts`: typed
  columns, one bit mask per column and criterion, matching still decided by
  `matchesCriterion`), which removed the per-cell value objects without a
  second implementation of the comparison rules.
- **CSV export quoting and escaping** — no benchmark suggests it's a
  bottleneck.
- **XLSX parts other than cells** (styles, drawings, charts, comments) — small
  in any file, and each has rules of its own; they stay in TypeScript. The
  cells and the shared strings did move, see the next section.
- **Comparing two files** (`src/core/compare/`) — `Map`-based matching in
  proportion to the rows, a bounded search only between them, sliced so the
  window stays responsive, and only runs on demand.
- **Flash Fill** — inference runs only over tiny user-typed examples; too
  branchy (four distinct op kinds) to benefit from a tight Rust loop.
- **Column autofit and text wrapping** — dominated by canvas
  `measureText`, which needs the browser's font-shaping engine and cannot
  move to WASM at all.
- **SQL view** (`src/core/sql/engine.ts`) — already WASM-accelerated via
  the embedded sql.js engine; the remaining JS is security-critical logic
  that should stay simple and auditable.

## XLSX cells in Rust (2026-12)

A worksheet part is mostly cells: 112 MB of XML for 200,000 rows × 12 columns
with 400,000 formulas. TypeScript had to inflate and decode it in one block
before reading the first cell, and to build every tag as a string when writing.
The Rust core now does both in chunks, between which the browser can paint.

Measured in Chromium on one machine on 2026-12-22, the median of 5 or 6 runs of
the previous build and this one in turn:

| Task                                                      | Before | After  |
| --------------------------------------------------------- | ------ | ------ |
| Open the file above (24.7 MB)                             | 5.0 s  | 2.7 s  |
| Its longest block of the main thread                      | 1.3 s  | 0.2 s  |
| Memory of the page after opening                          | 1.2 GB | 0.5 GB |
| Export it                                                 | 7.9 s  | 2.5 s  |
| Highest memory of the page while exporting                | 1.7 GB | 0.6 GB |
| Export a CSV file of 300,000 rows × 10 columns as `.xlsx` | 7.8 s  | 2.1 s  |

What made the difference, and what to keep:

- **Few crossings, plain data.** A chunk of cells crosses as one `Uint32Array`,
  one `Float64Array` and one or two joined strings. A call or an object per cell
  costs more than the parsing it saves.
- **Copies stay copies.** A filled-down formula is read and written as one
  formula and the rows it covers, not as text per cell.
- **Rust does the ordinary, TypeScript the rest.** The reader hands over any cell
  it does not know for certain as its XML, and leaves a part it cannot follow to
  the TypeScript scanner. So the rules for those live in one place, and the TypeScript
  path stays whole for browsers without WebAssembly.
- **A compressor for this XML.** `wasm/src/deflate.rs` looks at the last two places
  where the next bytes stood instead of searching. It takes about half the
  time of `miniz_oxide` at level 4. The exported files are 7% to 13% larger than
  with the browser's `CompressionStream`. `.rsf` does not use it.
- **Both ways are compared.** `importBothWays` and `exportBothWays` in
  `tests/support/xlsx-files.ts` run the `.xlsx` tests through both
  implementations; `tests/core/interchange/xlsx/rust-parity.test.ts` adds random
  values and looks.

What is left of the time to open a file is spread thin: garbage collection is
about a sixth, inflating an eighth, and the rest many small steps. A worker would
add a copy of every cell to that.

## Rust or TypeScript: what the 2026-12 speed pass measured

The pass went through every operation on large files with the question whether
Rust would make it faster. In most places the time was not in the arithmetic but
in doing the same work again: once per row, per comparison or per save. With that
gone, the work takes from a half down to a four-hundredth of the time, which
another language could not have given. The times are in
[performance-measurements.md](performance-measurements.md).

| Work                                                        | TypeScript                                | Rust in WebAssembly                                            | Decision                                            |
| ----------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------- |
| Compare a column of numbers with a criterion, per row       | 1.07 ns                                   | 0.74–0.81 ns, with the copy into WASM memory 0.89–1.36 ns      | TypeScript; 128-bit SIMD was slower still           |
| Add a column of numbers in row order, per row               | 0.50–0.73 ns                              | 0.51 ns, with the copy 0.66–1.10 ns                            | TypeScript                                          |
| Rewrite the references of formulas                          | mostly building strings                   | WebAssembly cannot make JavaScript strings                     | TypeScript                                          |
| Draw a number or date in its format                         | 116–364 ns a cell                         | a string for every cell would cross the boundary               | TypeScript                                          |
| Inflate worksheets with the browser's `DecompressionStream` | n/a                                       | at most 70 of 1,086 ms less                                    | keep the Rust reader, which works in chunks         |
| Save an `.xlsx` file with a few changes                     | n/a                                       | copies the compressed blocks without a change: 2,390 to 420 ms | Rust                                                |
| Save and open `.rsf`                                        | building the JSON of `looks` and versions | Zstandard and CRC-32                                           | as before; the size of the document was the problem |

What to keep from it:

- **Copying decides.** A column lives in JavaScript memory, because the editor
  changes it there. Copying eight bytes a row into WebAssembly takes about as
  long as adding or comparing them. Rust pays off where the bytes are there
  already (a file being read or written) or where the work per byte is large
  (compression).
- **Remember, but only what cannot go stale.** What a scan found out is kept
  with the range or column object it was read from, and a change of a cell makes
  another object. Nothing has to be taken back.
- **The slow path stays as the reference.** Each fast path is compared with it on
  random data (`tests/core/formula/whole-columns.test.ts`,
  `tests/core/formula/columnar.test.ts`, `tests/core/formula/plain-refs.test.ts`).
- **Measure kinds of data one by one.** A first version of the row masks made
  numbers faster and columns of texts 1.4 times slower. A benchmark of numbers
  alone would not have shown it.
