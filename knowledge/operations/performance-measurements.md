---
type: operations-concept
title: Performance measurements
description: How to reproduce the benchmark suite, and the measured numbers for a specific revision, with those of large CSV files in a browser. Time-sensitive — re-run before relying on the numbers for a new decision.
sources:
  - resource: ../../bench/perf.bench.ts
  - resource: ../../scripts/bench/large-csv.mjs
status: stable
stale_after: 2027-03-21T12:02:03Z
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T12:00:58Z
---

# Performance measurements

**These numbers are a snapshot, not a guarantee.** They were pasted from an
actual `npm run bench` run — do not edit them by hand; re-run the bench
instead. Treat orders of magnitude and ratios as the meaningful signal, not the
exact millisecond figures — re-run the suite before citing a number in a
new decision, especially once `stale_after` has passed.

## Reproducing the measurements

```sh
docker compose run --rm app npm run bench
```

Benchmarks live in `bench/perf.bench.ts` and generate deterministic
in-code fixtures (no fixture files, no randomness), so runs are comparable
across machines and revisions. They run in Node (V8) and measure pure
data-processing cost; DOM-related responsiveness is covered by the
deterministic structural tests in `tests/ui/grid/perf.test.ts` and
`tests/ui/grid/virtual-rendering.test.ts`.

### Manual browser profiling

The benchmarks intentionally exclude the DOM. To profile the real UI:

1. `docker compose up dev`, open `http://localhost:5173` in Chromium.
2. Generate a large CSV (e.g. 200,000 rows) and open it via drag & drop.
3. In DevTools → Performance, record while: scrolling the grid;
   drag-selecting a large range; typing into a cell; running Replace All.
4. Verify: no long tasks (> 50 ms) during scrolling/typing; selection
   updates in the same frame as the pointer event; Replace All shows only
   ~12 ms tasks separated by idle time; the status bar shows
   "Calculating…" during large selections.

## Measured results (snapshot)

Environment: Node v22 (V8) inside the project's Docker container, Docker
Desktop on a Windows 11 developer machine. Wall-clock numbers are means
over 5 iterations and vary with host hardware and load (observed rme up to
±30%).

| Scenario (deterministic fixture)                            | Mean            | Notes                                                             |
| ----------------------------------------------------------- | --------------- | ----------------------------------------------------------------- |
| Parse + index 200,000×6 CSV (~11 MB), WASM engine           | ~391 ms         | 2.3–2.4× faster than the JS fallback (~954 ms)                    |
| Parse + index 10,000×2 CSV, 500-char values (~10 MB), WASM  | ~66 ms          | long-value documents                                              |
| Unedited CSV save, 200,000×6 (~11 MB), identity path        | ~212 ms         | dominated by re-parsing the baseline; output bytes verbatim       |
| 10-cell minimal-diff CSV save, same document (patch path)   | ~226 ms         | only edited field ranges reserialize                              |
| CSV → RSF conversion, 200,000×6 (value collection)          | ~3.7 s          | time-sliced with % progress in the app                            |
| Selection statistics, 1,000,000-cell range (full scan)      | ~124–130 ms     | this cost is off the selection-event path                         |
| Replace-All match scan, 200,000×6 cells                     | ~86–140 ms      | sliced into ~12 ms tasks with % progress                          |
| `.rsf` encode, 100,000 cells: JSON + Zstandard / Raw blocks | ~26–28 / ~23 ms | behind the busy indicator (was ~494 ms, binary + Zstandard, #602) |
| `.rsf` decode, 100,000 cells: Zstandard / Raw blocks        | ~10 / ~6 ms     | unzstd + `JSON.parse` + validation, bounded by the header length  |
| Insert 1 row into 100,000×6 sheet with 1,000 formulas       | ~6–8 ms         | structural op incl. index-assisted formula-reference rewrite scan |
| `listFormulaCells`, same sheet (indexed walk)               | ~1.2–1.4 ms     | vs ~5.1 ms for the pre-index full-sheet scan                      |
| Bulk edit apply, 120,000 cells (paste/fill mutation path)   | ~50 ms          | one atomic, singly-undoable `bulkEdit`                            |
| Formula evaluation, 5,000-cell dependency chain (cold memo) | ~25–35 ms       | lazy + memoized thereafter                                        |

### Formula expansion

A separate run on a smaller machine (Node v22.23.1 x64, Intel N100, 4
cores) — **not comparable** with the table above; only rows within this
table compare with each other. Each figure includes **building the
fixture worksheet**, not just evaluating it (the cost a user actually pays
on open). Observed rme is high (up to ±93%) on this host.

| Scenario (deterministic fixture)                               | Mean    | Notes                                                  |
| -------------------------------------------------------------- | ------- | ------------------------------------------------------ |
| `COUNTIF` numeric comparison over 100,000 cells                | ~232 ms | includes writing the 100,000-cell fixture              |
| `COUNTIF` wildcard text criterion over 100,000 cells           | ~166 ms | the hand-written matcher, no regular expression        |
| `SUMIFS` with two criteria pairs over 100,000 cells            | ~244 ms | two full scans plus the sum                            |
| `XLOOKUP` exact match, 100,000 rows, worst case (no match)     | ~357 ms | full linear scan; a hit returns earlier                |
| `VLOOKUP` exact match, 100,000 rows, worst case (no match)     | ~121 ms |                                                        |
| `SUM` across four worksheets of 25,000 rows                    | ~150 ms | cross-sheet recalculation, shared memo                 |
| `SEQUENCE` spilling 50,000 cells                               | ~31 ms  | materialize + place the spill map                      |
| `SORT` spilling 25,000 rows                                    | ~68 ms  | stable decorated sort, source untouched                |
| Spill-map rebuild on a 20,000-formula sheet with **no** arrays | ~59 ms  | what `canSpill()` costs when there is nothing to spill |

The last row is the one that matters for the design: an ordinary
formula-heavy worksheet pays only a static AST walk per formula, because
`canSpill()` rejects anything that cannot return an array before it is
ever evaluated.

**Not measured, and therefore not claimed:** these benches run in Node, so
they say nothing about paint or interaction latency in a browser.
Multi-column auto-fit is not benchmarked in Node either — it measures real
rendered text via canvas `measureText`, which jsdom/Node does not
implement; its structural behavior is asserted by
`tests/ui/grid/autofit.test.ts`.

Note: the WASM and JS `statsAggregate` reductions measure the same (~125 ms)
on this fixture because the scan cost is dominated by JS-side `Number()`
parsing, which stays in JS deliberately so its semantics remain the single
source of truth. The WASM reduction still avoids a JS loop for the final
sum/min/max pass.

### Before / after (the changes in this tuning pass)

These compare the _structure_ of the work, using the measured costs above:

| Interaction                                                        | Before                                                                                                                                       | After                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selecting / drag-extending a 1,000,000-cell range                  | every `selection` event ran the full ~125 ms statistics scan synchronously (multi-frame stall per mousemove)                                 | selection paints immediately; "Calculating…" shown; scan runs in ~8 ms slices in the background and is cancelled by newer selections                                                                                                                                                                                                                                                                                                                                 |
| Single-cell edit in a large file                                   | the entire visible window (~hundreds of cells) was torn down and rebuilt                                                                     | 0 DOM nodes created — existing cells repaint in place (asserted by `tests/ui/grid/perf.test.ts`)                                                                                                                                                                                                                                                                                                                                                                     |
| Column resize / drag selection / fill preview                      | every mousemove re-rendered synchronously                                                                                                    | first event applies immediately, the rest coalesce to ≤ 1 update per frame                                                                                                                                                                                                                                                                                                                                                                                           |
| Replace All on 200,000×6 cells                                     | one ~86 ms+ blocking task (scan + apply) after the busy indicator painted                                                                    | ~12 ms slices with yields and % progress; the apply phase remains one atomic synchronous `bulkEdit`                                                                                                                                                                                                                                                                                                                                                                  |
| First paint at startup                                             | blocked on Base64-decoding + compiling the embedded WASM engine                                                                              | UI paints immediately; the engine finishes initializing in the background and the first open awaits it                                                                                                                                                                                                                                                                                                                                                               |
| Formula-cell enumeration (status bar, structural edits)            | every `countFormulaCells`/`listFormulaCells` call scanned all rows × columns (~5.1 ms measured on 600,000 cells)                             | per-row index skips formula-free rows: ~1.3 ms measured on the same sheet (~3.7×), and the gap grows with sheet size while the formula count stays sparse                                                                                                                                                                                                                                                                                                            |
| CSV field decoding on load/save/convert (every field)              | `decodeBytes`/`decodesCleanly` each constructed a new `TextDecoder` per call — 2 decoders × every field                                      | one cached `TextDecoder` per (encoding, fatal) pair, reused for the life of the module; `RsfDocument.fromLossless` on a 200,000×6 CSV dropped from ~872 ms to ~647 ms mean (~26% faster), measured with `npm run bench` on this change's CI runner (not the pinned Docker/Windows reference environment above — re-run `docker compose run --rm app npm run bench` to refresh the pinned figures)                                                                    |
| `VLOOKUP`/`MATCH`/`XLOOKUP`, same range read by many formula cells | each exact-match call re-scanned the whole lookup column/row linearly, so N formula cells against the same M-row range cost O(N×M)           | the lookup column is hashed into a cached index the first time a formula reads it; later cells against the same range are O(1) average — "VLOOKUP table shared by 2,000 formula cells" (`bench/perf.bench.ts`) dropped from ~2,259 ms to ~75 ms mean (~30×), measured with `npm run bench` on this change's CI runner (not the pinned Docker/Windows reference environment above — re-run `docker compose run --rm app npm run bench` to refresh the pinned figures) |
| CSV → RSF conversion / full value read, 200,000×6 cells            | every value read built a `FieldNode`, a `subarray` view and a cache entry and ran two `TextDecoder` calls (display + strict check) per field | short ASCII fields are built directly from the bytes, value-only reads skip the node cache, and the strict check runs only for a file with undecodable bytes; `RsfDocument.fromLossless` dropped from ~1,424 ms to ~386 ms mean (~3.7×), measured with `npm run bench` on this change's cloud runner (not the pinned Docker/Windows reference environment above)                                                                                                     |

## The speed pass of 2026-12

Machine: 4 vCPU (Intel Xeon, 2.30 GHz), 15 GB of memory, Linux; Node 24;
Chromium 159.0.8154.112 (headless). "Before" is main at 8be57726, "after" the
speed changes on top of the `.xlsx` work of the same month. The two ran one
after the other on the same files, and each figure is the median of a few runs,
or their range.
The machine is shared, and its speed moved by up to a third between batches, so
only the two figures of one row compare with each other. The scripts were
written for this pass and are not in the repository. The files hold generated
data: _values_ is 100,000 rows × 20 columns, with formats on 1.87 million cells;
_formulas_ 30,000 rows with formulas in most columns; _rules_ 100,000 rows × 10
columns with nine conditional formats.

### Files

| Task                                                           |      Before |       After |
| -------------------------------------------------------------- | ----------: | ----------: |
| `.xlsx`, _values_: change one cell and save, in the browser    |    2,414 ms |      616 ms |
| `.xlsx`, _rules_: the same                                     |    1,344 ms |      444 ms |
| `.xlsx`, 300 charts of 900 points: change their cells and save |    1,550 ms |      780 ms |
| `.xlsx`, _values_: open, until the page is quiet               |    2,473 ms |    1,656 ms |
| `.xlsx`, _rules_: open, until the page is quiet                |    2,408 ms |      763 ms |
| `.rsf`, _values_: save                                         | 27.0–29.6 s |   1.2–1.4 s |
| `.rsf`, _values_: open                                         |     11–12 s |       1.1 s |
| `.rsf`, _values_: size                                         |     31.6 MB |     14.0 MB |
| `.rsf`, _formulas_: the ninth save                             |      7.95 s | 0.17–0.22 s |
| `.rsf`, _formulas_ with nine versions: open                    |      5.06 s |      0.14 s |
| 1,793 public `.xlsx` files: open all                           |      15.8 s |      14.8 s |
| The same: work out what the first screen shows                 |       1.6 s |       0.4 s |
| The same: change a cell in each and save                       |       9.3 s |       4.5 s |

### Formulas

A table of 5,000 rows with one formula filled down, all of its results read once.

| Formula                        |   Before |  After |
| ------------------------------ | -------: | -----: |
| Running `SUM`                  | 3,651 ms |  18 ms |
| Running `SUBTOTAL`             | 3,616 ms |  17 ms |
| `SUMPRODUCT` with a condition  | 4,285 ms | 300 ms |
| `MEDIAN` of the column         | 5,807 ms |  13 ms |
| `STDEV` of the column          |   530 ms |  20 ms |
| `SUMIFS` with two conditions   | 2,153 ms |  73 ms |
| `COUNTIFS` with two conditions | 2,149 ms |  29 ms |
| `COUNTIF` of the own value     |   521 ms |  24 ms |
| `MAXIFS`                       | 1,111 ms |  15 ms |
| `RANK`                         |   720 ms |  10 ms |
| `VLOOKUP`, nearest value       |   793 ms |  16 ms |
| `INDEX` with `MATCH`           |   204 ms |  42 ms |

### Working in a sheet

| Task                                                     |         Before |     After |
| -------------------------------------------------------- | -------------: | --------: |
| _values_: type a value and press Enter, work of the page |         101 ms |     29 ms |
| _values_: one arrow key, work of the page                |          23 ms |    3.3 ms |
| _rules_: change a cell, until it is on screen            |     290–328 ms | 76–100 ms |
| _rules_: scroll fast, time without an answer             |       2,387 ms |      0 ms |
| _formulas_: insert a row                                 |         604 ms |    266 ms |
| _formulas_: delete 5,000 rows                            |         620 ms |    323 ms |
| _formulas_: insert a column                              |         661 ms |    314 ms |
| _formulas_: move 100 rows                                |         597 ms |    275 ms |
| _values_: sort by a column of numbers                    | 1,039–1,252 ms |    141 ms |
| _values_: copy all cells as text                         |       1,609 ms |    926 ms |
| _values_: filter by a text                               |         119 ms |     89 ms |
| Draw a cell as `yyyy/m/d`                                |         915 ns |    221 ns |
| Draw a cell as `#,##0`                                   |         659 ns |    128 ns |

The steps of a person on one million rows are in
[million-row-demo.md](million-row-demo.md).

## The size and start of the app, 2026-12

"Before" is main at b8b9e460, "after" the packed data and the launch screen
([system-overview.md](../architecture/system-overview.md), "Data packed into
the script"), as offline builds. Machine: 4 vCPU (Intel Xeon, 2.10 GHz), headless
Chromium, 1280 × 800, a new profile each time, opened from `file://`. The two
builds took turns, 15 starts each at full speed and 11 slowed down four times;
the figures are medians, and a start varies by about 10%.

| What                                               |      Before |       After |
| -------------------------------------------------- | ----------: | ----------: |
| The script, as a file                              | 5,145,629 B | 3,738,062 B |
| The same, compressed on the way by a server (gzip) | 1,810,211 B | 1,634,248 B |
| The same (Brotli, level 5)                         | 1,678,036 B | 1,561,883 B |
| Until something is on screen                       |      308 ms |      284 ms |
| Until the home screen is there                     |      300 ms |      273 ms |
| Until something is on screen, four times slower    |      788 ms |      392 ms |
| Until the home screen is there, four times slower  |      780 ms |      757 ms |
| Work of the script until then, at full speed       |       91 ms |       47 ms |
| Work of the script until then, four times slower   |      361 ms |      194 ms |

What is left of the script is code: about 2.8 MB, which another minifier
(Terser) and a newer language level each made less than 0.2% smaller.

## Large CSV files in a browser, 2026-12

`npm run bench:large-csv` (`scripts/bench/large-csv.mjs`) opens a CSV file in
the built app, changes one cell and saves it, several times in a row, and tells
the time, the longest stop of the page and the memory of its process. The file
it makes is always the same: ten columns, one of them in quotes. A file of your
own goes in with `--file`.

"Before" is main at 003a178f, which read a file in one piece, and all of it
again after a save. "After" is with the file in pieces and only the changed ones
read again ([system-overview.md](../architecture/system-overview.md), "The WASM
boundary"). Measured on 2026-12-30 and 31 with offline builds in headless
Chromium 161 on Linux with 2 cores and 7.8 GiB of memory. The figures are the
fastest and the slowest of all runs; memory is the most of any. The app wrote to
a stand-in that throws the bytes away. MB is 1,000,000 bytes and MiB 1,048,576.

| File                                         | Open, before (s)                  | After (s) | Memory, before (MiB) | After (MiB) |
| -------------------------------------------- | --------------------------------- | --------- | -------------------: | ----------: |
| 105.2 MB, 10 million values                  | 2.1–2.9                           | 1.0–1.1   |                1,776 |         631 |
| 91.5 MB, the same in CP932                   | 3.0                               | 2.2–2.3   |         not measured |         685 |
| 315.5 MB, 30 million values                  | 6.5–8.3                           | 2.7–3.2   |                5,332 |       1,404 |
| 420.7 MB, 40 million values                  | 8.7–12.6                          | 4.0       |                6,587 |       1,784 |
| 525.9 MB, 50 million values                  | the system ended the tab, 3 of 3  | 4.1–4.7   |                7,580 |       2,176 |
| 140.0 MB, 70 million values of one character | the app could not open it, 3 of 3 | 3.5–3.7   |                4,030 |       2,449 |

| File                                         | Save, before (s)                   | After (s) | Longest stop, after (s) | Memory, before (MiB) | After (MiB) |
| -------------------------------------------- | ---------------------------------- | --------- | ----------------------: | -------------------: | ----------: |
| 105.2 MB, 10 million values                  | 1.3–1.6                            | 0.09–0.17 |                    0.10 |                2,494 |         965 |
| 91.5 MB, the same in CP932                   | 2.2                                | 0.14–0.23 |                    0.17 |         not measured |         841 |
| 315.5 MB, 30 million values                  | 3.9–5.4                            | 0.26–0.44 |                    0.39 |                7,282 |       2,052 |
| 420.7 MB, 40 million values                  | the system ended the tab, 10 of 10 | 0.34–0.52 |                    0.48 |                7,590 |       2,638 |
| 525.9 MB, 50 million values                  | not reached                        | 0.39–0.71 |                    0.65 |          not reached |       3,228 |
| 140.0 MB, 70 million values of one character | not reached                        | 0.22–0.28 |                    0.23 |          not reached |       2,812 |

Before, the page stood still for all of a save. While a file opens, the longest
stop is now 0.17 s; it was 1.76 s for the file of 105.2 MB.

Four more cases, "before" being main at adcb3bff, which already opened a file in
pieces and still read all of it after a save:

| Case                                                                       | Before                            | After                             |
| -------------------------------------------------------------------------- | --------------------------------- | --------------------------------- |
| Save of 105.2 MB into a real file (the private file system of the browser) | 2.0–2.1 s, stop 1.36 s, 2,424 MiB | 0.54–0.58 s, stop 0.13 s, 858 MiB |
| The same with 420.7 MB                                                     | 8.6–8.9 s, stop 5.3 s, 6,537 MiB  | 1.9–2.4 s, stop 0.52 s, 2,624 MiB |
| Save after Replace All changed 200,000 cells of 105.2 MB                   | 2.9–3.1 s, stop 3.05 s            | 2.7 s, stop 1.42 s                |
| Save after a row was deleted from 32.0 MB                                  | 1.8–2.0 s                         | 0.72–0.75 s                       |

Moving and editing are about as fast as before. In the file of 105.2 MB, with
1 million rows, an arrow key takes 7 ms, going to the last row 27 ms and
confirming an edit 14 ms (medians of three runs; before, 7, 23 and 13 ms). Saved
as a download, that file took 0.24–0.38 s, against 1.45 s before.

What still stops the page is putting the bytes of the new file together and, with
very many changed cells, writing their values. Not measured: other browsers and
systems, a file on a slow or shared disk, and real data.

## Limits and assumptions

- Documents are held in memory; the open-size limit (configurable in
  Settings) exists to keep worst-case memory bounded. Browser memory is
  the hard ceiling for very large files.
- Responsiveness targets (~100 ms feedback for common interactions on the
  reference environment) are engineering goals, not guarantees on every
  browser or device.
- jsdom-based tests assert structure (DOM counts, element identity,
  deferred states), never wall-clock timings, so CI results are
  deterministic.
- The Node benchmark numbers approximate browser JS/WASM engine behavior
  but are not identical to it; use the manual profiling steps above for
  browser-level verification.
