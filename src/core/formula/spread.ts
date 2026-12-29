// SPDX-License-Identifier: MIT
/**
 * Operators and functions of single values given ranges or arrays: they are
 * worked out once per cell, and the results form an array.
 *
 * Arrays of one shape go together cell by cell. One of a single row goes
 * with every row of the others, one of a single column with every column,
 * and a single value with every cell, so `(A2:A9="x")*(B1:F1="y")*B2:F9`
 * reads a table by both of its headings. Where one is shorter than the others
 * and is not a single row or column, the cells it has none for are `#N/A`.
 */
import { ColumnBuilder, ColumnGrid, MIN_COLUMN_ROWS } from './column-grid';
import { errorValue, type FormulaValue, makeGrid, MAX_ARRAY_CELLS, type ValueGrid } from './value';

/** Whether a value is several: a range or an array and not the value of one cell. */
export const isSeveral = (value: ValueGrid | FormulaValue): value is ValueGrid =>
  (value as ValueGrid).rows !== undefined;

/** What stands where a shorter array has no cell. */
const NO_CELL = errorValue('#N/A');

/** The value at a row and column of the common shape. */
export function cellAt(value: ValueGrid | FormulaValue, row: number, col: number): FormulaValue {
  if (!isSeveral(value)) {
    return value;
  }
  const line = value.rows === 1 ? 0 : row;
  if (value instanceof ColumnGrid) {
    return line < value.rows ? value.one(line) : NO_CELL;
  }
  return value.cells[line]?.[value.cols === 1 ? 0 : col] ?? NO_CELL;
}

/**
 * The most cells that working out one array may read. Ten thousand values
 * looked up in a column of as many are well below it.
 */
const MAX_CELLS_READ = 200_000_000;

/**
 * An array with the common shape of `values`, each of its cells worked out by
 * `once`; the value itself when that is one cell. `#NUM!` when the array would
 * be far larger than any of them, or take too long because `once` goes
 * through `reads` cells.
 */
export function overCells(
  values: ReadonlyArray<ValueGrid | FormulaValue>,
  once: (row: number, col: number) => FormulaValue,
  reads = 1,
): ValueGrid | FormulaValue {
  let [rows, cols, largest] = [1, 1, MAX_ARRAY_CELLS];
  for (const value of values) {
    if (isSeveral(value)) {
      rows = Math.max(rows, value.rows);
      cols = Math.max(cols, value.cols);
      largest = Math.max(largest, value.rows * value.cols);
    }
  }
  if (rows * cols > largest || rows * cols * reads > MAX_CELLS_READ) {
    return errorValue('#NUM!');
  }
  if (rows === 1 && cols === 1) {
    return once(0, 0);
  }
  if (cols === 1 && rows >= MIN_COLUMN_ROWS) {
    const column = new ColumnBuilder(rows);
    for (let row = 0; row < rows; row++) {
      column.set(row, once(row, 0));
    }
    return column.done();
  }
  const cells: FormulaValue[][] = [];
  for (let row = 0; row < rows; row++) {
    const line: FormulaValue[] = [];
    for (let col = 0; col < cols; col++) {
      line.push(once(row, col));
    }
    cells.push(line);
  }
  return makeGrid(cells);
}

/** Parts side by side, or one below the other; null when they are not as high, or as wide, as one another. */
export function stacked<T>(parts: ReadonlyArray<T[][] | null>, down: boolean): T[][] | null {
  const [first] = parts;
  if (
    !first ||
    parts.some((part) => !part || (down ? part[0].length !== first[0].length : part.length !== first.length))
  ) {
    return null;
  }
  return down
    ? parts.flatMap((part) => part!)
    : first.map((_line, row) => parts.flatMap((part) => part![row]));
}
