---
type: architecture-concept
title: Formula engine dependency rules
description: The formula engine's internal, acyclic module graph, its two governing rules, and why there is no WASM formula evaluator or worker.
sources:
  - resource: ../../src/core/formula/value.ts
  - resource: ../../src/core/formula/functions/index.ts
  - resource: ../../src/core/formula/index.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T11:00:47Z
---

# Formula engine dependency rules

The formula engine is split so that each module has one job and the
dependency graph stays acyclic. Every module is DOM-free and testable in
isolation (see [module-boundaries.md](module-boundaries.md)).

```text
formula/value.ts          value model, error set, coercion rules, documented limits
      ↑
      ├── formula/criteria.ts      criteria parsing, safe wildcard matching
      ├── formula/columnar.ts      criteria scans over typed columns (COUNTIFS, SUMIFS, …)
      ├── formula/row-groups.ts    the rows of a column by the value they hold
      ├── formula/column-notes.ts  what scans found out about a column, kept with it
      ├── formula/tally.ts         running sums, counts and extremes of a range (SUM, AVERAGE, MIN, …)
      ├── formula/in-order.ts      searches in numbers that are in order
      ├── formula/column-grid.ts   a computed array of one long column, as typed arrays
      ├── formula/kept-results.ts  what was worked out from a range alone, kept with the range
      ├── formula/date.ts          the UTC date-serial scale, DATEDIF
      ├── formula/text.ts          code-point-safe text helpers
      ├── formula/text-format.ts   TEXT(): plain numbers and dates, the rest through format-draw.ts
      ├── formula/format-*.ts      number format codes: reading (code), drawing (draw, date), names
      ├── formula/text-number.ts   numbers, dates and times written as text (VALUE, DATEVALUE)
      ├── formula/text-reading.ts  how a text is read aloud: furigana and kana
      ├── formula/xpath/           XML text and what an XPath expression finds in it (FILTERXML)
      ├── formula/refs.ts          A1 references and quoted worksheet names
      ├── formula/plain-refs.ts    the references of a formula in plain notation, without its tokens
      ├── formula/spread.ts        one result per cell of ranges and arrays
      ├── formula/special-functions.ts   gamma, beta, error and Bessel functions
      ↑
formula/functions/        the function registry: one FunctionDef per function,
                          one or a few files per group (math, rounding,
                          arithmetic, …), concatenated in a fixed order by
                          functions/index.ts; contract.ts works a function of
                          single values out once per cell of a range
      ↑
formula/tokenizer.ts, ref-toggle.ts   lexing, F4 cycling
      ↑
formula/ast.ts            what a parsed formula is made of
formula/parser.ts, evaluator.ts, rewrite.ts, ref-scan.ts, completion.ts
formula/sum-range.ts      the cells SUMIF adds up, written out as large as those it asks
formula/operators.ts      what `+`, `&`, `=` and the others do with two values
formula/column-math.ts    the same for whole columns, by the rules of operators.ts
formula/areas.ts          the cells that references, their operators and OFFSET or INDIRECT name
formula/eval-context.ts   what a formula is evaluated against (the workbook supplies it)
formula/range-grid.ts     worksheet ranges as grids, read once per context
formula/names.ts          what defined names stand for, put in their place
formula/name-change.ts, definition.ts   formulas with a name renamed; definitions as they are shown and typed
formula/template.ts       one parsed formula for a column of filled-down copies
formula/index.ts          the public facade re-exporting the above
      ↑
formula/spill.ts          dynamic-array placement (pure; takes a SpillSource)
      ↑
workbook/*                the workbook: recalc-engine.ts (memo, spill maps,
                          clock, cross-sheet eval) under rsf/document.ts,
                          with formula-runs.ts (filled-down formulas as
                          runs), recalc-dependents.ts (what a change
                          reaches), spill-rounds.ts (spills that read one
                          another), deep-chains.ts (formulas nested too
                          deeply for the call stack), cell/memo.ts and
                          column-store.ts
```

`tests/tooling/architecture.test.ts` enforces this ranking: a module may
import only modules of an equal-or-lower rank, and no helper may import
its own directory's `index.ts`.

Two rules keep this honest:

- **The registry is the single source of truth.** `formula/functions/`
  drives which names the parser accepts, argument-count validation,
  evaluation, autocomplete, the help dialog's function table, and the
  localization key each function needs. A function cannot be implemented
  without being documented, or documented without being implemented;
  `tests/app/formula-help.test.ts` and the i18n parity test enforce both
  directions.
- **`formula/evaluator.ts` owns plumbing, not semantics.** It turns AST nodes into
  lazy, memoized `FnArg` accessors and hands them to the registry. Laziness
  is a correctness requirement, not an optimization: `IF` and `IFERROR`
  must be able to leave a branch unevaluated whose evaluation would raise
  the very error the formula exists to avoid.

`formula/spill.ts` is pure and knows nothing about worksheets: it receives a
`SpillSource` (dimensions and a cell reader) and places arrays that are
already evaluated. `RecalcEngine` (under `RsfDocument`) owns the impure parts —
when to rebuild, the evaluation memo, and the workbook-wide clock that
volatile functions read.

## Why no Rust/WASM formula evaluator, and no formula worker

The WASM crate accelerates CSV parsing, compression, and bulk scans —
data-parallel work with one obvious implementation. Formula evaluation is
neither. A second implementation would have to agree with the TypeScript
one bit for bit on coercion, rounding, comparison ordering, and every error
case, or a workbook would compute different values depending on whether
WASM loaded; that divergence risk is a poor trade for work that is already
lazy and memoized (only cells the grid actually displays are ever
evaluated). The million-row work of 2026-11 kept to this: the slow part was
recomputing everything after every change, and it was removed inside the
TypeScript engine — shared parsed formulas, typed-column criteria scans
that call the same `matchesCriterion`, and narrow invalidation — with the
cell-by-cell paths kept as the reference the new ones are tested against
(see [million-row-demo.md](../operations/million-row-demo.md)). The work of
2026-12 did the same for running totals, sorted lists and operators over whole
columns, and measured the alternative: a sum or a comparison over a column is
as fast in TypeScript as in Rust once the column has been copied there (see
[performance-principles.md](../operations/performance-principles.md)). The same
reasoning applies to moving evaluation into a worker:
the engine has no worker infrastructure, and the existing cooperative
time-slicer (`scheduler.ts`) is the established pattern for keeping long
_scans_ responsive. If profiling later shows a real bottleneck,
[performance-measurements.md](../operations/performance-measurements.md)
records the measurements to argue from.
