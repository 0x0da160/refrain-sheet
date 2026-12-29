// SPDX-License-Identifier: MIT
/**
 * Functions that give the cells of ranges and arrays another order or shape.
 */
import {
  compareValues,
  flattenGrid,
  type FormulaValue,
  MAX_ARRAY_CELLS,
  MAX_SORT_KEYS,
  type ValueGrid,
} from '../value';
import { toNumber } from '../text-number';
import { type FnArg, type FnResult, type FunctionDef, functionGroup } from './contract';
import {
  boundedGrid,
  CALC_ERR,
  gridOf,
  gridOrScalar,
  NA_ERR,
  NUM_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  REF_ERR,
  VALUE_ERR,
  vectorOf,
} from './helpers';

const { defs, def } = functionGroup();

type Cells = readonly (readonly FormulaValue[])[];

/** Rows as columns. */
const turned = (cells: Cells): FormulaValue[][] =>
  cells.length === 0 ? [] : cells[0].map((_value, col) => cells.map((line) => line[col]));

const asResult = (cells: Cells): FnResult => gridOrScalar(boundedGrid(cells.map((line) => line.slice())));

/** An array function of a first argument that is cells. */
function defOfCells(entry: {
  readonly name: string;
  readonly minArgs: number;
  readonly maxArgs: number;
  readonly signature: string;
  readonly example: string;
  readonly call: (grid: ValueGrid, rest: readonly FnArg[]) => FnResult;
}): void {
  def({
    ...entry,
    category: 'arrays',
    dynamic: true,
    call: (args) => {
      const source = gridOf(args[0]);
      return source.ok ? entry.call(source.grid, args.slice(1)) : source.error;
    },
  });
}

defOfCells({
  name: 'TRANSPOSE',
  minArgs: 1,
  maxArgs: 1,
  signature: 'TRANSPOSE(array)',
  example: '=TRANSPOSE(A1:C2)',
  call: (grid) => asResult(turned(grid.cells)),
});

/** What lines are put in order by: a value for each, from the smallest (1) or from the largest (-1). */
interface SortKey {
  readonly values: readonly FormulaValue[];
  readonly order: number;
}

/** Lines in the order of `keys`, the first one first. Lines that are equal keep their order. */
function inOrder(lines: Cells, keys: readonly SortKey[]): Cells {
  const places = lines.map((_line, i) => i);
  places.sort((a, b) => {
    for (const { values, order } of keys) {
      const compared = compareValues(values[a], values[b]);
      if (compared !== 0) {
        // Empty cells come last in either order.
        return values[a].type === 'empty' || values[b].type === 'empty' ? compared : compared * order;
      }
    }
    return a - b;
  });
  return places.map((place) => lines[place]);
}

/** The whole numbers of an argument that can be an array of them (`{2,1}`), or `otherwise` without one. */
function wholeNumbers(arg: FnArg | undefined, otherwise: number): number[] | FormulaValue {
  if (!arg || arg.isOmitted()) {
    return [otherwise];
  }
  const read = gridOf(arg);
  if (!read.ok) {
    return read.error;
  }
  const values = flattenGrid(read.grid);
  const numbers = values.map((value) => Math.trunc(toNumber(value) ?? NaN));
  return values.find(({ type }) => type === 'error') ?? (numbers.some(Number.isNaN) ? VALUE_ERR : numbers);
}

defOfCells({
  name: 'SORT',
  minArgs: 1,
  maxArgs: 4,
  signature: 'SORT(array, [sort_index], [sort_order], [by_col])',
  example: '=SORT(A1:C10, 2, -1)',
  call: (grid, rest) => {
    const indexes = wholeNumbers(rest[0], 1);
    const orders = wholeNumbers(rest[1], 1);
    const byColumn = optionalBoolean(rest, 2, false);
    if (!Array.isArray(indexes)) {
      return indexes;
    }
    if (!Array.isArray(orders)) {
      return orders;
    }
    if (!byColumn.ok) {
      return byColumn.error;
    }
    const across = turned(grid.cells);
    const [lines, columns] = byColumn.b ? [across, grid.cells] : [grid.cells, across];
    if (indexes.length > MAX_SORT_KEYS) {
      return NUM_ERR;
    }
    if (
      indexes.some((index) => index < 1 || index > columns.length) ||
      orders.some((order) => order !== 1 && order !== -1) ||
      (orders.length !== 1 && orders.length !== indexes.length)
    ) {
      return VALUE_ERR;
    }
    const keys = indexes.map((index, i) => ({
      values: columns[index - 1],
      order: orders[orders.length === 1 ? 0 : i],
    }));
    const sorted = inOrder(lines, keys);
    return asResult(byColumn.b ? turned(sorted) : sorted);
  },
});

defOfCells({
  name: 'SORTBY',
  minArgs: 2,
  maxArgs: 1 + 2 * MAX_SORT_KEYS,
  signature: 'SORTBY(array, by_array1, [sort_order1], [by_array2, sort_order2], …)',
  example: '=SORTBY(A1:B10, B1:B10, -1)',
  call: (grid, rest) => {
    const keys: SortKey[] = [];
    // A key that is a row sorts the columns, when it is as long as they are many.
    let vertical = true;
    for (let i = 0; i < rest.length; i += 2) {
      const by = gridOf(rest[i]);
      const order = optionalNumber(rest, i + 1, 1);
      if (!by.ok) {
        return by.error;
      }
      if (!order.ok) {
        return order.error;
      }
      const vector = vectorOf(by.grid);
      if (!vector || (order.n !== 1 && order.n !== -1)) {
        return VALUE_ERR;
      }
      vertical = i === 0 ? vector.vertical : vertical;
      if (vector.vertical !== vertical || vector.values.length !== (vertical ? grid.rows : grid.cols)) {
        return VALUE_ERR;
      }
      keys.push({ values: vector.values, order: order.n });
    }
    const sorted = inOrder(vertical ? grid.cells : turned(grid.cells), keys);
    return asResult(vertical ? sorted : turned(sorted));
  },
});

for (const name of ['VSTACK', 'HSTACK'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(array1, [array2], …)`,
    example: name === 'VSTACK' ? '=VSTACK(A1:B3, D1:E3)' : '=HSTACK(A1:A3, C1:C3)',
    category: 'arrays',
    dynamic: true,
    call: (args) => {
      const down = name === 'VSTACK';
      const parts: Cells[] = [];
      for (const arg of args) {
        const read = gridOf(arg);
        if (!read.ok) {
          return read.error;
        }
        parts.push(down ? read.grid.cells : turned(read.grid.cells));
      }
      const width = parts.reduce((most, part) => Math.max(most, part[0]?.length ?? 0), 0);
      // Checked before the narrower ones are filled up with #N/A.
      if (parts.reduce((sum, part) => sum + part.length, 0) * width > MAX_ARRAY_CELLS) {
        return NUM_ERR;
      }
      const stacked = parts.flatMap((part) =>
        part.map((line) => [...line, ...Array.from({ length: width - line.length }, () => NA_ERR)]),
      );
      return asResult(down ? stacked : turned(stacked));
    },
  });
}

/** Which of `length` lines `TAKE` keeps or `DROP` leaves out: `count` from the start, or below 0 from the end. */
function takenLines(length: number, count: number, take: boolean): [from: number, to: number] {
  const size = Math.min(Math.abs(count), length);
  const fromStart = count >= 0;
  if (take) {
    return fromStart ? [0, size] : [length - size, length];
  }
  return fromStart ? [size, length] : [0, length - size];
}

for (const name of ['TAKE', 'DROP'] as const) {
  defOfCells({
    name,
    minArgs: 2,
    maxArgs: 3,
    signature: `${name}(array, rows, [columns])`,
    example: `=${name}(A1:C10, 3)`,
    call: (grid, rest) => {
      const take = name === 'TAKE';
      const rows = optionalNumber(rest, 0, take ? grid.rows : 0);
      const cols = optionalNumber(rest, 1, take ? grid.cols : 0);
      if (!rows.ok) {
        return rows.error;
      }
      if (!cols.ok) {
        return cols.error;
      }
      const [top, bottom] = takenLines(grid.rows, Math.trunc(rows.n), take);
      const [left, right] = takenLines(grid.cols, Math.trunc(cols.n), take);
      return bottom <= top || right <= left
        ? CALC_ERR
        : asResult(grid.cells.slice(top, bottom).map((line) => line.slice(left, right)));
    },
  });
}

for (const name of ['CHOOSEROWS', 'CHOOSECOLS'] as const) {
  const line = name === 'CHOOSEROWS' ? 'row' : 'col';
  defOfCells({
    name,
    minArgs: 2,
    maxArgs: Infinity,
    signature: `${name}(array, ${line}_num1, [${line}_num2], …)`,
    example: `=${name}(A1:C10, 1, 3)`,
    call: (grid, rest) => {
      const lines = line === 'row' ? grid.cells : turned(grid.cells);
      const chosen: Array<readonly FormulaValue[]> = [];
      for (const arg of rest) {
        const places = arg.grid();
        if (!places.ok) {
          return places.error;
        }
        for (const value of places.grid.cells.flat()) {
          const number = toNumber(value);
          if (number === null) {
            return value.type === 'error' ? value : VALUE_ERR;
          }
          const place = Math.trunc(number);
          const found = lines[place > 0 ? place - 1 : lines.length + place];
          if (place === 0 || !found) {
            return VALUE_ERR;
          }
          chosen.push(found);
          if (chosen.length > MAX_ARRAY_CELLS) {
            return NUM_ERR;
          }
        }
      }
      return asResult(line === 'row' ? chosen : turned(chosen));
    },
  });
}

for (const name of ['TOCOL', 'TOROW'] as const) {
  defOfCells({
    name,
    minArgs: 1,
    maxArgs: 3,
    signature: `${name}(array, [ignore], [scan_by_column])`,
    example: `=${name}(A1:C3)`,
    call: (grid, rest) => {
      const ignore = optionalNumber(rest, 0, 0);
      const byColumn = optionalBoolean(rest, 1, false);
      if (!ignore.ok) {
        return ignore.error;
      }
      if (!byColumn.ok) {
        return byColumn.error;
      }
      // 1 leaves out blanks, 2 errors, 3 both.
      const mode = Math.trunc(ignore.n);
      if (mode < 0 || mode > 3) {
        return VALUE_ERR;
      }
      const kept = (byColumn.b ? turned(grid.cells) : grid.cells)
        .flatMap((line) => line)
        .filter(({ type }) => !(type === 'empty' && mode % 2 === 1) && !(type === 'error' && mode >= 2));
      return asResult(name === 'TOCOL' ? kept.map((value) => [value]) : kept.length === 0 ? [] : [kept]);
    },
  });
}

defOfCells({
  name: 'EXPAND',
  minArgs: 2,
  maxArgs: 4,
  signature: 'EXPAND(array, rows, [columns], [pad_with])',
  example: '=EXPAND(A1:B2, 3, 3, "-")',
  call: (grid, rest) => {
    const rows = optionalNumber(rest, 0, grid.rows);
    const cols = optionalNumber(rest, 1, grid.cols);
    if (!rows.ok || !cols.ok) {
      return rows.ok ? (cols as { error: FormulaValue }).error : rows.error;
    }
    const [height, width] = [Math.trunc(rows.n), Math.trunc(cols.n)];
    if (height < grid.rows || width < grid.cols) {
      return VALUE_ERR;
    }
    if (height * width > MAX_ARRAY_CELLS) {
      return NUM_ERR;
    }
    const pad = paddingOf(rest[2]);
    return asResult(
      Array.from({ length: height }, (_row, r) =>
        Array.from({ length: width }, (_col, c) => grid.cells[r]?.[c] ?? pad),
      ),
    );
  },
});

const paddingOf = (arg: FnArg | undefined): FormulaValue => (arg && !arg.isOmitted() ? arg.value() : NA_ERR);

for (const name of ['WRAPROWS', 'WRAPCOLS'] as const) {
  defOfCells({
    name,
    minArgs: 2,
    maxArgs: 3,
    signature: `${name}(vector, wrap_count, [pad_with])`,
    example: `=${name}(A1:A10, 3)`,
    call: (grid, rest) => {
      const count = numberOf(rest[0]);
      const vector = vectorOf(grid);
      if (!count.ok) {
        return count.error;
      }
      if (!vector) {
        return VALUE_ERR;
      }
      const size = Math.trunc(count.n);
      if (size < 1) {
        return NUM_ERR;
      }
      const { values } = vector;
      const width = Math.min(size, MAX_ARRAY_CELLS);
      const pad = paddingOf(rest[1]);
      const lines: FormulaValue[][] = [];
      for (let from = 0; from < values.length; from += width) {
        const line = values.slice(from, from + width);
        // A single line is as long as the values are; only one of several is filled up.
        const missing = from === 0 && values.length <= width ? 0 : width - line.length;
        lines.push([...line, ...Array.from({ length: missing }, () => pad)]);
      }
      return asResult(name === 'WRAPROWS' ? lines : turned(lines));
    },
  });
}

defOfCells({
  name: 'TRIMRANGE',
  minArgs: 1,
  maxArgs: 3,
  signature: 'TRIMRANGE(range, [trim_rows], [trim_cols])',
  example: '=TRIMRANGE(A1:C100)',
  call: (grid, rest) => {
    const [rows, cols] = [optionalNumber(rest, 0, 3), optionalNumber(rest, 1, 3)];
    if (!rows.ok || !cols.ok) {
      return rows.ok ? (cols as { error: FormulaValue }).error : rows.error;
    }
    if (![0, 1, 2, 3].includes(rows.n) || ![0, 1, 2, 3].includes(cols.n)) {
      return VALUE_ERR;
    }
    // Blank columns are looked for in every row, those that go included.
    const kept = withoutBlankEnds(turned(withoutBlankEnds(grid.cells, rows.n)), cols.n);
    return kept.length === 0 ? REF_ERR : asResult(turned(kept));
  },
});

/** The lines without the blank ones at the start (1), at the end (2), or both (3). */
function withoutBlankEnds(cells: Cells, ends: number): Cells {
  const filled = cells.map((line) => line.some(({ type }) => type !== 'empty'));
  const first = filled.indexOf(true);
  return first === -1
    ? []
    : cells.slice(ends % 2 === 1 ? first : 0, ends >= 2 ? filled.lastIndexOf(true) + 1 : undefined);
}

export const RESHAPE_FUNCTIONS: readonly FunctionDef[] = defs;
