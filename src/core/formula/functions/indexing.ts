// SPDX-License-Identifier: MIT
/**
 * Cells by their place: `INDEX`, `OFFSET` and `INDIRECT`, which give a
 * reference, and `ROW`, `COLUMN`, `AREAS`, which say what one names.
 */
import { MAX_REF_COLUMN, MAX_REF_ROW } from '../refs';
import { type FormulaValue, makeGrid, MAX_ARRAY_COLS, MAX_ARRAY_ROWS, numberValue } from '../value';
import { type Areas, type FnArg, type FnResult, functionGroup, type FunctionDef } from './contract';
import {
  boundedGrid,
  CALC_ERR,
  gridOf,
  gridOrScalar,
  NUM_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  REF_ERR,
  textOf,
  VALUE_ERR,
} from './helpers';
import { parted, referenceIn } from './reference-text';

const { defs, def } = functionGroup();

/** The rows and columns `INDEX` picks from a block, from 0; all of them where it is asked for number 0. */
interface Picked {
  readonly ok: true;
  readonly top: number;
  readonly left: number;
  readonly rows: number;
  readonly cols: number;
}

function pick(
  args: readonly FnArg[],
  rows: number,
  cols: number,
): Picked | { ok: false; error: FormulaValue } {
  const rowArg = optionalNumber(args, 1, 0);
  const colArg = optionalNumber(args, 2, 0);
  if (!rowArg.ok || !colArg.ok) {
    return rowArg.ok ? (colArg as { ok: false; error: FormulaValue }) : rowArg;
  }
  let first = Math.trunc(rowArg.n);
  let second = Math.trunc(colArg.n);
  // A single row or column with one index selects along its own axis, which
  // is what makes the INDEX/MATCH idiom read naturally.
  if (!colArg.provided && rows === 1) {
    [first, second] = [1, first];
  } else if (!colArg.provided && cols === 1) {
    second = 1;
  }
  if (first < 0 || second < 0) {
    return { ok: false, error: VALUE_ERR };
  }
  if (first > rows || second > cols) {
    return { ok: false, error: REF_ERR };
  }
  return {
    ok: true,
    top: first === 0 ? 0 : first - 1,
    left: second === 0 ? 0 : second - 1,
    rows: first === 0 ? rows : 1,
    cols: second === 0 ? cols : 1,
  };
}

/** The part of a reference that `INDEX` picks, or null when its first argument is none. */
function indexedCells(args: readonly FnArg[]): Areas | null {
  const from = args[0].areas?.() ?? null;
  if (!from?.ok) {
    return from;
  }
  const number = optionalNumber(args, 3, 1);
  if (!number.ok) {
    return number;
  }
  if (Math.trunc(number.n) < 1) {
    return { ok: false, error: VALUE_ERR };
  }
  const area = from.areas[Math.trunc(number.n) - 1];
  if (!area) {
    return { ok: false, error: REF_ERR };
  }
  const picked = pick(args, area.bottom - area.top + 1, area.right - area.left + 1);
  if (!picked.ok) {
    return picked;
  }
  const { top, left, rows, cols } = picked;
  return {
    ok: true,
    areas: [
      {
        ...area,
        top: area.top + top,
        bottom: area.top + top + rows - 1,
        left: area.left + left,
        right: area.left + left + cols - 1,
      },
    ],
  };
}

def({
  name: 'INDEX',
  minArgs: 2,
  maxArgs: 4,
  signature: 'INDEX(array, row_num, [column_num], [area_num])',
  example: '=INDEX(A1:C10, 2, 3)',
  category: 'lookup',
  perCell: (i) => i > 0,
  dynamic: true,
  areas: indexedCells,
  isReference: (args) => args.length > 3 && args[0].areas?.()?.ok === true,
  call: (args) => {
    // Only the cells asked for are read: `=INDEX(A:A, ROW()-1)` may be in column A itself.
    const g = args[0].lazyGrid?.() ?? gridOf(args[0]);
    if (!g.ok) {
      return g.error;
    }
    const { grid } = g;
    const picked = pick(args, grid.rows, grid.cols);
    if (!picked.ok) {
      return picked.error;
    }
    const { top, left, rows, cols } = picked;
    if (rows === grid.rows && cols === grid.cols && rows * cols > 1) {
      return grid;
    }
    return blockOf(rows, cols, (r, c) => grid.one?.(top + r, left + c) ?? grid.cells[top + r][left + c]);
  },
});

const blockOf = (rows: number, cols: number, cell: (row: number, col: number) => FormulaValue): FnResult =>
  rows === 1 && cols === 1
    ? cell(0, 0)
    : gridOrScalar(
        makeGrid(
          Array.from({ length: rows }, (_row, r) => Array.from({ length: cols }, (_col, c) => cell(r, c))),
        ),
      );

/** The evaluator reads the cells of a function that always gives a reference, and does not call it. */
const NOT_CALLED = (): FormulaValue => VALUE_ERR;

def({
  name: 'OFFSET',
  minArgs: 3,
  maxArgs: 5,
  signature: 'OFFSET(reference, rows, cols, [height], [width])',
  example: '=SUM(OFFSET(A1, 1, 0, 3, 1))',
  category: 'lookup',
  dynamic: true,
  reaches: true,
  isReference: () => true,
  areas: (args) => {
    const from = args[0].area?.() ?? null;
    if (!from?.ok) {
      return from ?? { ok: false, error: VALUE_ERR };
    }
    const { top, bottom, left, right, sheet } = from.area;
    const numbers = [
      numberOf(args[1]),
      numberOf(args[2]),
      optionalNumber(args, 3, bottom - top + 1),
      optionalNumber(args, 4, right - left + 1),
    ];
    for (const number of numbers) {
      if (!number.ok) {
        return number;
      }
    }
    const [down, across, height, width] = numbers.map((number) => Math.trunc(number.ok ? number.n : 0));
    // A size below 0 goes up or to the left from the cell.
    const rows = height < 0 ? [top + down + height + 1, top + down] : [top + down, top + down + height - 1];
    const cols =
      width < 0 ? [left + across + width + 1, left + across] : [left + across, left + across + width - 1];
    return height === 0 ||
      width === 0 ||
      rows[0] < 0 ||
      cols[0] < 0 ||
      rows[1] > MAX_REF_ROW ||
      cols[1] > MAX_REF_COLUMN
      ? { ok: false, error: REF_ERR }
      : { ok: true, areas: [{ top: rows[0], bottom: rows[1], left: cols[0], right: cols[1], sheet }] };
  },
  call: NOT_CALLED,
});

def({
  name: 'INDIRECT',
  minArgs: 1,
  maxArgs: 2,
  signature: 'INDIRECT(ref_text, [a1])',
  example: '=INDIRECT("A" & 5)',
  category: 'lookup',
  dynamic: true,
  reaches: true,
  isReference: () => true,
  areas: (args, ctx) => {
    const text = textOf(args[0]);
    const a1 = optionalBoolean(args, 1, true, false);
    if (!text.ok || !a1.ok) {
      return text.ok ? (a1 as { ok: false; error: FormulaValue }) : text;
    }
    const { sheet, rest } = parted(text.s);
    const area = referenceIn(text.s, a1.b, ctx.cell) ?? ctx.book?.cellsNamed?.(rest, sheet, ctx.cell) ?? null;
    return area ? { ok: true, areas: [area] } : { ok: false, error: REF_ERR };
  },
  call: NOT_CALLED,
});

def({
  name: 'AREAS',
  minArgs: 1,
  maxArgs: 1,
  signature: 'AREAS(reference)',
  example: '=AREAS((A1:B2, D4))',
  category: 'lookup',
  call: ([reference]) => {
    const at = reference.areas?.() ?? null;
    return at?.ok ? numberValue(at.areas.length) : (at?.error ?? VALUE_ERR);
  },
});

// ----- Where a cell is -----

for (const name of ['ROW', 'COLUMN'] as const) {
  def({
    name,
    minArgs: 0,
    maxArgs: 1,
    signature: `${name}([reference])`,
    example: `=${name}()`,
    category: 'lookup',
    dynamic: true,
    spreadsOver: () => true,
    call: (args, ctx) => {
      const rows = name === 'ROW';
      if (args.length === 0 || args[0].isOmitted()) {
        // The formula's own cell; 1-based, as the grid's headings number it.
        if (!ctx.cell) {
          return VALUE_ERR;
        }
        return numberValue((rows ? ctx.cell.row : ctx.cell.col) + 1);
      }
      // Only a reference names cells; ROW(5) or ROW("A1") has none to report.
      const where = args[0].area ? args[0].area() : null;
      if (where === null) {
        return VALUE_ERR;
      }
      if (!where.ok) {
        return where.error;
      }
      const first = rows ? where.area.top : where.area.left;
      const last = rows ? where.area.bottom : where.area.right;
      if (last < first) {
        return CALC_ERR;
      }
      if (first === last) {
        return numberValue(first + 1);
      }
      // A range of several rows (columns) gives each of their numbers, down
      // a column for ROW and along a row for COLUMN.
      if (last - first + 1 > (rows ? MAX_ARRAY_ROWS : MAX_ARRAY_COLS)) {
        return NUM_ERR;
      }
      const numbers: FormulaValue[] = [];
      for (let i = first; i <= last; i++) {
        numbers.push(numberValue(i + 1));
      }
      return boundedGrid(rows ? numbers.map((n) => [n]) : [numbers]);
    },
  });
}

export const INDEXING_FUNCTIONS: readonly FunctionDef[] = defs;
