// SPDX-License-Identifier: MIT
/**
 * Functions that give the cells of ranges and arrays another order or shape.
 */
import { compareValues, type FormulaValue, MAX_ARRAY_CELLS, MAX_SORT_KEYS, type ValueGrid } from '../value';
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

defOfCells({
  name: 'SORTBY',
  minArgs: 2,
  maxArgs: 1 + 2 * MAX_SORT_KEYS,
  signature: 'SORTBY(array, by_array1, [sort_order1], [by_array2, sort_order2], …)',
  example: '=SORTBY(A1:B10, B1:B10, -1)',
  call: (grid, rest) => {
    const keys: Array<{ values: readonly FormulaValue[]; order: number }> = [];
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
    const lines = vertical ? grid.cells : turned(grid.cells);
    const places = lines.map((_line, i) => i);
    // Equal lines keep their order, by their place.
    places.sort((a, b) => {
      for (const { values, order } of keys) {
        const compared = compareValues(values[a], values[b]);
        if (compared !== 0) {
          return compared * order;
        }
      }
      return a - b;
    });
    const sorted = places.map((place) => lines[place]);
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
        const number = numberOf(arg);
        if (!number.ok) {
          return number.error;
        }
        const place = Math.trunc(number.n);
        const found = lines[place > 0 ? place - 1 : lines.length + place];
        if (place === 0 || !found) {
          return VALUE_ERR;
        }
        chosen.push(found);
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

export const RESHAPE_FUNCTIONS: readonly FunctionDef[] = defs;
