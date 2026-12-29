// SPDX-License-Identifier: MIT
/**
 * Functions that call a `LAMBDA` for each value, row or column. `LET` and
 * `LAMBDA` themselves are part of the grammar: the parser takes them apart,
 * and they are listed here for their names and their arguments.
 */
import { type FormulaValue, MAX_ARRAY_CELLS, MAX_ARRAY_COLS, MAX_ARRAY_ROWS } from '../value';
import { booleanValue, makeGrid, numberValue, type ValueGrid } from '../value';
import {
  type FnArg,
  type FnResult,
  functionGroup,
  type FunctionDef,
  isGrid,
  type LambdaValue,
} from './contract';
import {
  boundedGrid,
  CALC_ERR,
  gridOrScalar,
  gridWithErrors,
  NA_ERR,
  NUM_ERR,
  numberOf,
  VALUE_ERR,
  wholeOf,
} from './helpers';

const { defs, def } = functionGroup();

/** The parser reads these two, so they are never called. */
const READ_BY_THE_PARSER = (): FormulaValue => VALUE_ERR;

def({
  name: 'LET',
  minArgs: 3,
  maxArgs: Infinity,
  signature: 'LET(name1, value1, [name2, value2], …, calculation)',
  example: '=LET(total, SUM(A1:A5), total / COUNT(A1:A5))',
  category: 'logical',
  dynamic: true,
  call: READ_BY_THE_PARSER,
});

def({
  name: 'LAMBDA',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'LAMBDA([parameter1], …, calculation)',
  example: '=LAMBDA(x, x * 1.1)(A1)',
  category: 'logical',
  dynamic: true,
  call: READ_BY_THE_PARSER,
});

def({
  name: 'ISOMITTED',
  minArgs: 1,
  maxArgs: 1,
  signature: 'ISOMITTED(argument)',
  example: '=LAMBDA(x, [y], IF(ISOMITTED(y), x, x + y))(A1)',
  category: 'information',
  call: ([arg]) => booleanValue(arg.isOmitted()),
});

/** One value of a call: an array, or a lambda, cannot be a value among others. */
export function oneOf(result: FnResult): FormulaValue {
  const single = gridOrScalar(result);
  return isGrid(single) ? CALC_ERR : single;
}

/** An array worked out cell by cell, from the top left to the bottom right. */
function built(rows: number, cols: number, cell: (row: number, col: number) => FormulaValue): FnResult {
  if (rows > MAX_ARRAY_ROWS || cols > MAX_ARRAY_COLS || rows * cols > MAX_ARRAY_CELLS) {
    return NUM_ERR;
  }
  const cells: FormulaValue[][] = [];
  for (let r = 0; r < rows; r++) {
    const line: FormulaValue[] = [];
    for (let c = 0; c < cols; c++) {
      line.push(cell(r, c));
    }
    cells.push(line);
  }
  return gridOrScalar(boundedGrid(cells));
}

/** A function of values and, last, what to do with them. */
function defWithLambda(
  entry: Pick<FunctionDef, 'name' | 'minArgs' | 'maxArgs' | 'signature' | 'example'>,
  call: (args: readonly FnArg[], lambda: LambdaValue) => FnResult,
): void {
  def({
    ...entry,
    category: 'arrays',
    dynamic: true,
    call: (args) => {
      const last = args[args.length - 1];
      const lambda = last.lambda?.() ?? null;
      if (!lambda) {
        const value = last.value();
        return value.type === 'error' ? value : VALUE_ERR;
      }
      return call(args.slice(0, -1), lambda);
    },
  });
}

defWithLambda(
  {
    name: 'MAP',
    minArgs: 2,
    maxArgs: Infinity,
    signature: 'MAP(array1, [array2], …, lambda)',
    example: '=MAP(A1:A5, B1:B5, LAMBDA(a, b, a * b))',
  },
  (args, lambda) => {
    const grids: ValueGrid[] = [];
    for (const arg of args) {
      const read = gridWithErrors(arg);
      if (!read.ok) {
        return read.error;
      }
      grids.push(read.grid);
    }
    const rows = Math.max(...grids.map((grid) => grid.rows));
    const cols = Math.max(...grids.map((grid) => grid.cols));
    // Where one of the arrays is shorter, it has no value to give.
    return built(rows, cols, (r, c) => oneOf(lambda.call(grids.map((grid) => grid.cells[r]?.[c] ?? NA_ERR))));
  },
);

for (const name of ['REDUCE', 'SCAN'] as const) {
  defWithLambda(
    {
      name,
      minArgs: 3,
      maxArgs: 3,
      signature: `${name}([initial_value], array, lambda)`,
      example: `=${name}(0, A1:A5, LAMBDA(sum, value, sum + value))`,
    },
    ([initial, array], lambda) => {
      const read = gridWithErrors(array);
      if (!read.ok) {
        return read.error;
      }
      const { grid } = read;
      // Without a value to start with, the first one is taken as it is.
      let reached: FnResult | null = initial.isOmitted() ? null : wholeOf(initial);
      const steps = grid.cells.map((line) =>
        line.map((value) => {
          reached = reached === null ? value : lambda.call([reached, value]);
          return name === 'SCAN' ? oneOf(reached) : value;
        }),
      );
      return name === 'SCAN' ? gridOrScalar(boundedGrid(steps)) : (reached ?? CALC_ERR);
    },
  );
}

for (const name of ['BYROW', 'BYCOL'] as const) {
  const byRow = name === 'BYROW';
  defWithLambda(
    {
      name,
      minArgs: 2,
      maxArgs: 2,
      signature: `${name}(array, lambda)`,
      example: `=${name}(A1:C5, LAMBDA(${byRow ? 'row, MAX(row)' : 'column, MAX(column)'}))`,
    },
    ([array], lambda) => {
      const read = gridWithErrors(array);
      if (!read.ok) {
        return read.error;
      }
      const { rows, cols, cells } = read.grid;
      return byRow
        ? built(rows, 1, (r) => oneOf(lambda.call([gridOrScalar(makeGrid([cells[r]]))])))
        : built(1, cols, (_r, c) =>
            oneOf(lambda.call([gridOrScalar(makeGrid(cells.map((line) => [line[c]])))])),
          );
    },
  );
}

defWithLambda(
  {
    name: 'MAKEARRAY',
    minArgs: 3,
    maxArgs: 3,
    signature: 'MAKEARRAY(rows, columns, lambda)',
    example: '=MAKEARRAY(3, 4, LAMBDA(row, column, row * column))',
  },
  ([rowsArg, colsArg], lambda) => {
    const [rows, cols] = [numberOf(rowsArg), numberOf(colsArg)];
    if (!rows.ok || !cols.ok) {
      return rows.ok ? (cols as { error: FormulaValue }).error : rows.error;
    }
    const [height, width] = [Math.trunc(rows.n), Math.trunc(cols.n)];
    return height < 1 || width < 1
      ? VALUE_ERR
      : built(height, width, (r, c) => oneOf(lambda.call([numberValue(r + 1), numberValue(c + 1)])));
  },
);

export const LAMBDA_FUNCTIONS: readonly FunctionDef[] = defs;
