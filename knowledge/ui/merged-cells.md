---
type: ui-concept
title: Merged cells
description: How several cells are shown as one, what selecting, writing, copying, moving, sorting, printing and saving do with them, and what is refused so that no value is hidden or lost without a word.
sources:
  - resource: ../../src/core/workbook/merged-cells.ts
  - resource: ../../src/core/workbook/merged-layout.ts
  - resource: ../../src/app/state/merged-cells.ts
  - resource: ../../src/app/commands/merged-cells.ts
  - resource: ../../src/ui/grid/merge-layer.ts
  - resource: ../../src/core/interchange/xlsx/write/merges.ts
status: stable
---

# Merged cells

A grid worksheet can show a block of cells as one. **Format > Alignment &
Merging** has Merge Cells and Unmerge Cells, and an `.xlsx` file brings its
own blocks. The block shows the value and the look of its top-left cell; its
right and bottom borders are those of its last column and row. A CSV table and
a grid-paper sheet have none.

## The rule behind the others

A covered cell keeps its place, its look and, when a file has one, its value.
So **the app never puts a value where a block hides it, and never deletes one
without asking**:

- Merge Cells keeps the first value in reading order and moves it to the
  top-left cell, with its look and the references to it. If other cells have
  values, it asks before deleting them. The whole change is one undo step.
- A write that would put a value into an empty covered cell is refused, and
  the message names the block (`refuseMergedWrite` in
  `src/app/state/write-guards.ts`). A value that is hidden already may change
  or go, so Replace All and an undo work as anywhere else.
- A formula whose results would reach a covered cell shows `#SPILL!`.
- Paste Formatting brings merged cells along, but leaves out one that would
  hide a value and says so.

## Working with them

- **Selecting.** Inside a block, the active cell is always the top-left one.
  A range grows until it holds every block it reaches into; whole rows and
  columns stay as they are. An arrow key passes a block as one cell and goes
  on in the row or column it came in by.
- **Copying.** One selected block copies as the one value it shows. One copied
  value pasted over several blocks goes only where it shows.
- **Rows and columns.** Inserting inside a block makes it larger, and deleting
  makes it smaller, down to nothing once a single cell is left. A move that
  would take a block apart is refused.
- **Sorting** is refused over rows that a block of several rows joins. A block
  within one row moves with its row. While rows are sorted or hidden by a
  filter, those rows can be neither merged nor unmerged.

## Drawing

The grid draws rows, so a covered cell is an empty box that keeps its place,
and `merge-layer.ts` lays one cell element over the block. The element carries
the row and column of the top-left cell, so painting, the pointer and the
editor treat it as any cell. A block that crosses the edge of the frozen rows
or columns is drawn once on each side, cut to that side's part. The first row
is not kept in view on its own while a block joins it to the second.

Print and Copy as Image share `joinedCells` in `merged-layout.ts`, which lays
the blocks over the rows and columns that are printed or copied. Where a page
break parts a block, each piece is drawn with the same fill and edges and only
the first one shows the value.

## In files

`.rsf` keeps the blocks in the worksheet's optional `mergedCells` key; see
[json-document.md](../formats/rsf/json-document.md#merged-cells). Reading,
exporting and saving `.xlsx` files is in
[import-export-and-conversion.md](../domains/import-export-and-conversion.md).
Blocks in a file never overlap in the app: one that overlaps an earlier one is
reported and left unmerged. A worksheet holds at most 200,000 blocks, and the
work for finding, growing and tidying them stays close to linear in their
number however a file lays them out
(`tests/core/workbook/merged-cells.test.ts`).
