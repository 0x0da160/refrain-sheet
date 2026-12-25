// SPDX-License-Identifier: MIT
/**
 * The straight line, or the curve of steady growth, that comes closest to
 * some points, for any number of x values to each y value.
 */
import { flattenGrid, type FormulaValue, numberValue, type ValueGrid } from '../value';
import { type FnArg, type FnResult, functionGroup, type FunctionDef } from './contract';
import {
  boundedGrid,
  gridOf,
  gridOrScalar,
  NA_ERR,
  NUM_ERR,
  optionalBoolean,
  REF_ERR,
  VALUE_ERR,
} from './helpers';
import { mean, total } from './samples';

const { defs, def } = functionGroup();

/** The points: one list of x values for each variable, in step with the y values. */
interface Points {
  readonly y: number[];
  readonly x: number[][];
}

/** Every cell as a number; anything else is an error. */
function numbersIn(grid: ValueGrid): number[] | FormulaValue {
  const cells = flattenGrid(grid);
  const other = cells.find((value) => value.type !== 'number');
  if (other) {
    return other.type === 'error' ? other : VALUE_ERR;
  }
  return cells.map((value) => (value.type === 'number' ? value.value : 0));
}

/** The variables of a block of x values: its columns beside a column of y values, its rows for a row. */
function variablesOf(x: ValueGrid, y: ValueGrid, count: number): number[][] | FormulaValue {
  const numbers = numbersIn(x);
  if (!Array.isArray(numbers)) {
    return numbers;
  }
  if (x.rows * x.cols === count && (y.rows === x.rows || y.rows * y.cols !== count)) {
    return [numbers];
  }
  const row = (r: number): number[] => numbers.slice(r * x.cols, (r + 1) * x.cols);
  if (y.cols === 1 && x.rows === count) {
    return Array.from({ length: x.cols }, (_value, c) => numbers.filter((_number, i) => i % x.cols === c));
  }
  return y.rows === 1 && x.cols === count ? Array.from({ length: x.rows }, (_value, r) => row(r)) : REF_ERR;
}

/** The known points; without x values these are 1, 2, 3 and on. */
function pointsOf(args: readonly FnArg[], curve: boolean): Points | FormulaValue {
  const known = gridOf(args[0]);
  if (!known.ok) {
    return known.error;
  }
  const y = numbersIn(known.grid);
  if (!Array.isArray(y)) {
    return y;
  }
  if (curve && y.some((value) => value <= 0)) {
    return NUM_ERR;
  }
  const heights = curve ? y.map(Math.log) : y;
  if (args.length < 2 || args[1].isOmitted()) {
    return { y: heights, x: [y.map((_value, i) => i + 1)] };
  }
  const read = gridOf(args[1]);
  if (!read.ok) {
    return read.error;
  }
  const x = variablesOf(read.grid, known.grid, y.length);
  return Array.isArray(x) ? { y: heights, x } : x;
}

/** A line that fits: what each variable is multiplied by, where it starts, and how well it fits. */
interface Fit {
  readonly slopes: readonly number[];
  readonly start: number;
  readonly slopeErrors: readonly number[];
  readonly startError: number;
  /** Sums of squares: what the line explains, and what it leaves. */
  readonly explained: number;
  readonly rest: number;
  readonly freedom: number;
  readonly used: number;
}

const dot = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);

/** A variable that is a mix of others, but for this share of it, adds nothing and gets 0. */
const NOTHING_NEW = 1e-9;

/** Least squares, by making the variables stand at right angles to one another one by one. */
export function leastSquares({ x, y }: Points, withStart: boolean): Fit {
  const centers = x.map((values) => (withStart ? mean(values) : 0));
  const middle = withStart ? mean(y) : 0;
  const upright: number[][] = [];
  /** `parts[j]` says how much of each upright one the variable `kept[j]` holds. */
  const parts: number[][] = [];
  const kept: number[] = [];
  x.forEach((values, j) => {
    let left = values.map((value) => value - centers[j]);
    const size = Math.sqrt(dot(left, left));
    const held = upright.map(() => 0);
    // Twice, since the first time leaves the rounding of a large part behind.
    for (let pass = 0; pass < 2; pass++) {
      upright.forEach((unit, k) => {
        const share = dot(unit, left);
        held[k] += share;
        left = left.map((value, i) => value - share * unit[i]);
      });
    }
    const length = Math.sqrt(dot(left, left));
    if (length > size * NOTHING_NEW) {
      upright.push(left.map((value) => value / length));
      parts.push([...held, length]);
      kept.push(j);
    }
  });
  let rest = y.map((value) => value - middle);
  const heights = upright.map((unit) => {
    const share = dot(unit, rest);
    rest = rest.map((value, i) => value - share * unit[i]);
    return share;
  });
  const inverse = inverseOfParts(parts);
  const freedom = y.length - kept.length - Number(withStart);
  const left = total(rest.map((value) => value * value));
  const each = freedom > 0 ? left / freedom : 0;
  const slopes = x.map(() => 0);
  const slopeErrors = x.map(() => 0);
  kept.forEach((j, i) => {
    slopes[j] = dot(inverse[i], heights);
    slopeErrors[j] = Math.sqrt(each * dot(inverse[i], inverse[i]));
  });
  const reach = upright.map((_unit, k) => total(kept.map((j, i) => inverse[i][k] * centers[j])));
  return {
    slopes,
    start: middle - dot(slopes, centers),
    slopeErrors,
    startError: withStart ? Math.sqrt(each * (1 / y.length + dot(reach, reach))) : 0,
    explained: total(heights.map((value) => value * value)),
    rest: left,
    freedom,
    used: kept.length,
  };
}

/** The inverse of the triangle that `parts` are the columns of, by rows. */
function inverseOfParts(parts: readonly (readonly number[])[]): number[][] {
  const size = parts.length;
  const inverse = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
  for (let col = 0; col < size; col++) {
    for (let row = col; row >= 0; row--) {
      let value = Number(row === col);
      for (let k = row + 1; k <= col; k++) {
        value -= parts[k][row] * inverse[k][col];
      }
      inverse[row][col] = value / parts[row][row];
    }
  }
  return inverse;
}

for (const name of ['LINEST', 'LOGEST'] as const) {
  const curve = name === 'LOGEST';
  def({
    name,
    minArgs: 1,
    maxArgs: 4,
    signature: `${name}(known_ys, [known_xs], [const], [stats])`,
    example: `=${name}(B1:B10, A1:A10)`,
    category: 'statistics',
    dynamic: true,
    call: (args) => {
      const points = pointsOf(args, curve);
      const withStart = optionalBoolean(args, 2, true);
      const statistics = optionalBoolean(args, 3, false);
      if (!('y' in points)) {
        return points;
      }
      if (!withStart.ok || !statistics.ok) {
        return withStart.ok ? (statistics as { error: FormulaValue }).error : withStart.error;
      }
      const line = leastSquares(points, withStart.b);
      const shown = (value: number): number => (curve ? Math.exp(value) : value);
      // The variables are listed from the last to the first.
      const rows: FormulaValue[][] = [
        [...line.slopes.slice().reverse(), line.start].map(shown).map(numberValue),
      ];
      if (statistics.b) {
        rows.push(...statisticsOf(line, withStart.b));
      }
      return gridOrScalar(boundedGrid(rows));
    },
  });
}

/** The four rows under the line: errors, fit, test and sums of squares. */
function statisticsOf(line: Fit, withStart: boolean): FormulaValue[][] {
  const { explained, rest, freedom, used } = line;
  const filled = (...values: FormulaValue[]): FormulaValue[] => [
    ...values,
    ...Array.from({ length: line.slopes.length - 1 }, () => NA_ERR),
  ];
  const spread = freedom > 0 ? rest / freedom : 0;
  return [
    [
      ...line.slopeErrors.slice().reverse().map(numberValue),
      withStart ? numberValue(line.startError) : NA_ERR,
    ],
    filled(numberValue(explained / (explained + rest)), numberValue(Math.sqrt(spread))),
    filled(numberValue(explained / used / spread), numberValue(freedom)),
    filled(numberValue(explained), numberValue(rest)),
  ];
}

for (const name of ['TREND', 'GROWTH'] as const) {
  const curve = name === 'GROWTH';
  def({
    name,
    minArgs: 1,
    maxArgs: 4,
    signature: `${name}(known_ys, [known_xs], [new_xs], [const])`,
    example: `=${name}(B1:B10, A1:A10, A11:A13)`,
    category: 'statistics',
    dynamic: true,
    call: (args): FnResult => {
      const points = pointsOf(args, curve);
      const withStart = optionalBoolean(args, 3, true);
      if (!('y' in points)) {
        return points;
      }
      if (!withStart.ok) {
        return withStart.error;
      }
      const line = leastSquares(points, withStart.b);
      const at = (values: readonly number[]): FormulaValue => {
        const height = line.start + dot(line.slopes, values);
        return numberValue(curve ? Math.exp(height) : height);
      };
      // The new values, else the known ones, else as many as there are y values.
      const given = [args[2], args[1]].find((arg) => arg && !arg.isOmitted());
      const known = gridOf(args[0]);
      const read = given ? gridOf(given) : known;
      if (!read.ok || !known.ok) {
        return read.ok ? VALUE_ERR : read.error;
      }
      const { rows, cols } = read.grid;
      const numbers = given ? numbersIn(read.grid) : points.x[0];
      if (!Array.isArray(numbers)) {
        return numbers;
      }
      const row = (r: number): number[] => numbers.slice(r * cols, (r + 1) * cols);
      if (line.slopes.length === 1) {
        return gridOrScalar(
          boundedGrid(Array.from({ length: rows }, (_value, r) => row(r).map((value) => at([value])))),
        );
      }
      // Several variables: one result for each row of them, or for each column beside a row of y values.
      if (known.grid.cols === 1 ? cols !== line.slopes.length : rows !== line.slopes.length) {
        return REF_ERR;
      }
      return gridOrScalar(
        boundedGrid(
          known.grid.cols === 1
            ? Array.from({ length: rows }, (_value, r) => [at(row(r))])
            : [
                Array.from({ length: cols }, (_value, c) =>
                  at(numbers.filter((_number, i) => i % cols === c)),
                ),
              ],
        ),
      );
    },
  });
}

export const REGRESSION_FUNCTIONS: readonly FunctionDef[] = defs;
