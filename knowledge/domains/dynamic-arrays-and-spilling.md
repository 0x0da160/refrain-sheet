---
type: domain-concept
title: Dynamic arrays and spilling
description: Spill anchors and derived cells, the #SPILL! error, placement order when spills compete, why only the anchor formula is ever saved, and which operators and functions are worked out for each cell of a range.
sources:
  - resource: ../../src/core/formula/spill.ts
  - resource: ../../src/core/workbook/spill-growth.ts
status: stable
generated:
  by: claude-code/claude-sonnet-5
  at: 2026-09-22T16:27:09Z
---

# Dynamic arrays and spilling

`FILTER`, `UNIQUE`, `SORT`, `SORTBY`, `SEQUENCE`, `TEXTSPLIT`, `FREQUENCY`
and the functions that give cells another shape (`TRANSPOSE`, `VSTACK`,
`HSTACK`, `TAKE`, `DROP`, `CHOOSEROWS`, `CHOOSECOLS`, `TOCOL`, `TOROW`,
`WRAPROWS`, `WRAPCOLS`, `EXPAND`) return a whole rectangle of values, and so do
`MAP`, `BYROW`, `BYCOL`, `SCAN` and `MAKEARRAY` with a `LAMBDA`, and functions of
matrices and lines (`MMULT`, `MINVERSE`, `LINEST`, `TREND`), `GROUPBY`,
`PIVOTBY` and `REGEXEXTRACT`. `B1#` names all cells
the array in `B1` fills. `XLOOKUP`, `INDEX`, `CHOOSE`, `IFERROR`
and `IFNA` can too, when asked for a whole row or column, and so can the
functions of single values below. See
[formula-functions-and-errors.md](formula-functions-and-errors.md) for the
rest of the function inventory.

## Anchor and derived cells

The formula stays in **one** cell — the **spill anchor** — and the rest of
the rectangle is filled in automatically with **derived cells**.

- Derived cells are **not editable**. Editing, pasting into, filling, or
  clearing one is refused with a message naming the anchor to edit instead.
  The formula bar for a derived cell is empty, because it holds no input.
- If any cell in the rectangle is occupied, the anchor shows `#SPILL!` and
  writes **nothing at all** — never a partial result, all-or-nothing. Clearing
  the obstruction restores the spill immediately.

## Past the last row or column

A worksheet has only the rows and columns it was given, so an array can be
larger than what is left of it. When only that edge is in the way, the
worksheet gets the empty rows and columns the array needs
(`src/core/workbook/spill-growth.ts`):

- They are a part of the edit that led to the array, on whichever worksheet it
  is, and go again with its undo. They stay when the array gets shorter.
- A worksheet grows this way to 1,048,576 rows and 16,384 columns at most, and
  by at most 5,000,000 cells at once. A larger array shows `#SPILL!`.
- An array that wants more each time it gets some (`=A:A*2` in `B2` is always
  one row longer than what is left below it) shows `#SPILL!` and adds nothing.
- Opening an `.xlsx` file does the same for arrays it keeps no result of, as
  files made by other programs do. Opening an `.rsf` file never adds anything:
  it shows what was there when it was saved.

## Placement when spills compete

Several spills coexist; when two would overlap, they are placed in
row-major order and the first to claim a cell keeps it.

Spilling never crosses a worksheet boundary, but a spill's **source** range
may be on another worksheet.

## Spills that read other spills

Every formula sees the derived cells of every spill, so
`=SORT(A2:A20,1,-1)` may read what a `FILTER` in `A2` fills, and a row of
`=A1:F1*1.05` may be filled down, each copy going on from the one above it.
What a spill covers is known only once it is evaluated, so
`src/core/workbook/spill-rounds.ts` finds the values that agree with one
another: a formula that is read is evaluated first, and one that has read a
cell as empty before another filled it is evaluated again.

- The result does not depend on which formula is evaluated first.
- A spill that reads a cell it fills itself, or several whose results never
  settle, show `#CYCLE!`.
- One value may be taken from a range the formula itself is in:
  `=INDEX(A:A, ROW()-1)` works in column A, because `INDEX` reads only the
  cell it is asked for.

## Only the anchor is ever saved

Derived values are recomputed from the anchor's formula every time a
document loads or recalculates. This is why undo/redo, row and column
insertion, worksheet renames, filtering, find and replace, CSV export, and
the `.rsf` round trip all need no spill-specific handling — and why no
stale derived value can ever be written to a file. See
[undo-redo-and-history.md](undo-redo-and-history.md) for how this
interacts with the atomic history model.

## Ranges where one value is taken

An operator, and a function that takes one value per argument, is worked out
for each cell of a range or an array (`src/core/formula/spread.ts`):
`=A1:A9*2` fills nine cells, and `=FILTER(A1:C9, (A1:A9="x")*(B1:B9>5))` keeps
the rows that meet both conditions.

- Arrays of one shape go together cell by cell. One row goes with every row of
  the other array, one column with every column, and a single value with every
  cell. Where an array is too short otherwise, the result is `#N/A`.
- The registry says which arguments of a function take one value
  (`FunctionDef.perCell`, or `takes` for the functions made with
  `valueFunctionGroup`). `functions/contract.ts` then calls the function once
  per cell; its `call` is written for one value only. The criteria of `COUNTIF`
  and the other `…IF(S)` functions, the lookup value of the lookups and the
  positions of `INDEX` are such arguments too.
- `IF`, `IFS`, `SWITCH` and `CHOOSE` (`functions/choosing.ts`) choose per cell.
  With one condition they give the chosen argument whole, and never evaluate
  the others. A blank cell they pass on in an array counts as 0.
- `SUM`, `AVERAGE`, `COUNT` and the others that add up or count leave out
  text, `TRUE` and `FALSE` in an array, as they do in cells, so
  `AVERAGE(IF(A1:A9="x", B1:B9))` takes the rows with an x only, and `COUNT`
  leaves out errors too.
- `{1,2;3,4}` is an array written out: `,` between columns, `;` between rows,
  numbers, text, `TRUE`, `FALSE` and errors in it.
- One array that would read more than 200,000,000 cells, such as 20,000
  criteria over 20,000 cells, is `#NUM!`.

`canSpill` follows the same rules, so it need not evaluate `=INT(A1)`,
`=LARGE(A1:A9, 1)` or `=SUMPRODUCT((A1:A9="x")*B1:B9)`: a function that adds an
array up never fills cells.

### In `.xlsx` files

The format has two kinds of formulas. One marked as an array formula means
what it means here. In any other, a range where one value is taken stands for
its cell in the row or column of the formula, except inside the functions that
take arrays anyway (`SUMPRODUCT`, `LOOKUP`, `AGGREGATE`, the first argument of
`INDEX` and a few statistics).

- The writer marks each formula that needs it, such as `=SUM(INT(A1:A9))`
  (`interchange/xlsx/array-block.ts`).
- The reader writes the one cell in place of the range in a formula without
  the mark: `A:A*2` in row 5 is read as `A5*2`
  (`interchange/xlsx/one-cell.ts`). The file keeps its own text unless the
  formula is edited.

## `FILTER()` vs. Data > Filter

`FILTER()` is not the **Data > Filter** command. The function computes a
new list into empty cells and leaves the source untouched; the command
hides rows of the sheet you are looking at and is saved with the file
(see [../ui/view-formatting-and-panels.md](../ui/view-formatting-and-panels.md)). Filtering a sheet does
not change what `FILTER` returns.

Its conditions have one value for each row or column. One value alone is taken
for a source of one row, such as a table that has only one, and is `#VALUE!`
for several rows, where it is most likely a mistyped range.

## Bounds and the container format

The formula-evaluation bounds that keep a hostile spill from hanging the
tab (spill anchors per worksheet, spilled cells per worksheet, dynamic-array
rows/columns/cells, and the rest of the shared bounds table), and exactly
what the `.rsf` container stores for a spill anchor and why an older reader
degrades gracefully, are documented in
[`../formats/rsf/dynamic-arrays.md`](../formats/rsf/dynamic-arrays.md) —
not repeated here.
