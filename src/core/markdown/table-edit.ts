// SPDX-License-Identifier: MIT
/**
 * Adding and deleting the rows and columns of a Markdown table. The first row
 * of such a table is always its heading row, so a row added above it becomes
 * the heading row, and when it is deleted the row below it does.
 */
import type { MarkdownBlock, MarkdownInline } from './index';

export type MarkdownTable = Extract<MarkdownBlock, { type: 'table' }>;

export type MarkdownTableEdit =
  'rowAbove' | 'rowBelow' | 'deleteRow' | 'columnLeft' | 'columnRight' | 'deleteColumn';

/** A cell of a table, the heading row being row 0, and how many rows (that one included) and columns there are. */
export interface MarkdownTablePlace {
  row: number;
  column: number;
  rows: number;
  columns: number;
}

/** Whether `edit` can be done to a table: its last row and its last column cannot be deleted. */
export function canEditTable(edit: MarkdownTableEdit, { rows, columns }: MarkdownTablePlace): boolean {
  return edit === 'deleteRow' ? rows > 1 : edit === 'deleteColumn' ? columns > 1 : true;
}

const emptyCells = (count: number): MarkdownInline[][] => Array.from({ length: count }, () => []);

/** A table of empty cells: its heading row and `rows` rows below it. */
export function emptyTable(columns: number, rows: number): MarkdownTable {
  return {
    type: 'table',
    align: emptyCells(columns).map(() => null),
    header: emptyCells(columns),
    rows: Array.from({ length: rows }, () => emptyCells(columns)),
  };
}

/**
 * `table` with a row or column added beside the cell at `row` and `column`,
 * or without that cell's row or column; `at` is where the caret goes: into the
 * new row or column, or to what took the place of the deleted one. A
 * row with fewer cells than another gets empty ones, so every cell stays in
 * the column it is in.
 */
export function editTable(
  table: MarkdownTable,
  edit: MarkdownTableEdit,
  { row, column }: { row: number; column: number },
): { table: MarkdownTable; at: { row: number; column: number } } {
  const lines = [table.header, ...table.rows];
  const width = Math.max(...lines.map((line) => line.length));
  const cells = lines.map((line) => [...line, ...emptyCells(width - line.length)]);
  const align = Array.from({ length: width }, (_, i) => table.align[i] ?? null);
  const at = { row, column };
  switch (edit) {
    case 'rowAbove':
    case 'rowBelow':
      at.row += edit === 'rowBelow' ? 1 : 0;
      cells.splice(at.row, 0, emptyCells(width));
      break;
    case 'deleteRow':
      cells.splice(row, 1);
      at.row = Math.min(row, cells.length - 1);
      break;
    case 'columnLeft':
    case 'columnRight':
      at.column += edit === 'columnRight' ? 1 : 0;
      cells.forEach((line) => line.splice(at.column, 0, []));
      align.splice(at.column, 0, null);
      break;
    case 'deleteColumn':
      cells.forEach((line) => line.splice(column, 1));
      align.splice(column, 1);
      at.column = Math.min(column, align.length - 1);
      break;
  }
  const [header, ...rows] = cells;
  return { table: { type: 'table', align, header, rows }, at };
}
