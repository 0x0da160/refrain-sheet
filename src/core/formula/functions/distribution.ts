// SPDX-License-Identifier: MIT
/**
 * Where numbers lie among others: the largest and smallest, percentiles, the
 * means and spreads beyond the common ones, and how two lists go together.
 */
import { toNumber } from '../text-number';
import { flattenGrid, type FormulaValue, numberValue } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import {
  boundedGrid,
  collectNumbers,
  DIV0_ERR,
  gridOf,
  isReference,
  NA_ERR,
  NUM_ERR,
  numberOf,
  VALUE_ERR,
} from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

// ----- Position among the numbers -----

for (const name of ['LARGE', 'SMALL'] as const) {
  def({
    name,
    signature: `${name}(array, k)`,
    example: `=${name}(A1:A10, 2)`,
    category: 'statistics',
    takes: ['ordered', 'number'],
    apply: (numbers, k) => {
      // Between two places SMALL takes the smaller number, and so does LARGE.
      return numbers[name === 'SMALL' ? Math.floor(k) - 1 : numbers.length - Math.ceil(k)] ?? NUM_ERR;
    },
  });
}

/** The value at a position (from 0, and between two numbers) of numbers in order. */
function valueAt(ordered: readonly number[], position: number): number {
  const below = Math.floor(position);
  const share = position - below;
  return share === 0 ? ordered[below] : ordered[below] + share * (ordered[below + 1] - ordered[below]);
}

/** The value below which `part` (0 to 1) of the numbers lie, counting the ends in or out. */
function percentile(ordered: readonly number[], part: number, inclusive: boolean): number | null {
  const last = ordered.length - 1;
  const position = inclusive ? part * last : part * (ordered.length + 1) - 1;
  return last < 0 || part < 0 || part > 1 || position < 0 || position > last
    ? null
    : valueAt(ordered, position);
}

for (const kind of ['INC', 'EXC'] as const) {
  const inclusive = kind === 'INC';
  def({
    name: `PERCENTILE.${kind}`,
    signature: `PERCENTILE.${kind}(array, k)`,
    example: `=PERCENTILE.${kind}(A1:A10, 0.9)`,
    category: 'statistics',
    takes: ['ordered', 'number'],
    apply: (numbers, part) => percentile(numbers, part, inclusive) ?? NUM_ERR,
  });
  def({
    name: `QUARTILE.${kind}`,
    signature: `QUARTILE.${kind}(array, quart)`,
    example: `=QUARTILE.${kind}(A1:A10, 1)`,
    category: 'statistics',
    takes: ['ordered', 'number'],
    apply: (numbers, quart) => percentile(numbers, Math.trunc(quart) / 4, inclusive) ?? NUM_ERR,
  });
}

def({
  name: 'TRIMMEAN',
  signature: 'TRIMMEAN(array, percent)',
  example: '=TRIMMEAN(A1:A10, 0.2)',
  category: 'statistics',
  takes: ['ordered', 'number'],
  apply: (numbers, part) => {
    if (numbers.length === 0 || part < 0 || part >= 1) {
      return NUM_ERR;
    }
    // As many are left out at the top as at the bottom.
    const each = Math.floor((numbers.length * part) / 2);
    return mean(numbers.slice(each, numbers.length - each));
  },
});

// ----- Means and spreads -----

const total = (numbers: readonly number[]): number => numbers.reduce((sum, value) => sum + value, 0);
const mean = (numbers: readonly number[]): number => total(numbers) / numbers.length;

/** How far each number is from their mean. */
function deviations(numbers: readonly number[]): number[] {
  const middle = mean(numbers);
  return numbers.map((value) => value - middle);
}

const lists = functionGroup();

/** One value from the numbers of every argument. A mean of numbers not above 0 does not exist here. */
const ofNumbers: ReadonlyArray<readonly [name: string, reduce: (numbers: readonly number[]) => number]> = [
  ['GEOMEAN', (all) => (all.every((value) => value > 0) ? Math.exp(mean(all.map(Math.log))) : NaN)],
  ['HARMEAN', (all) => (all.every((value) => value > 0) ? 1 / mean(all.map((value) => 1 / value)) : NaN)],
  ['AVEDEV', (all) => mean(deviations(all).map(Math.abs))],
  ['DEVSQ', (all) => total(deviations(all).map((value) => value * value))],
];
for (const [name, reduce] of ofNumbers) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(number1, …)`,
    example: `=${name}(A1:A10)`,
    category: 'statistics',
    call: (args) => {
      const numbers: number[] = [];
      for (const arg of args) {
        const error = collectNumbers(arg, numbers);
        if (error) {
          return error;
        }
      }
      return numbers.length === 0 ? NUM_ERR : numberValue(reduce(numbers));
    },
  });
}

/** `AVERAGE`, `MAX` and `MIN` with every value that is not blank counted: text as 0. */
for (const [name, reduce] of [
  ['AVERAGEA', (sum: number, _most: number, _least: number, count: number) => sum / count],
  ['MAXA', (_sum: number, most: number) => most],
  ['MINA', (_sum: number, _most: number, least: number) => least],
] as const) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(value1, …)`,
    example: `=${name}(A1:A10)`,
    category: 'statistics',
    call: (args) => {
      let [sum, most, least, count] = [0, -Infinity, Infinity, 0];
      for (const arg of args) {
        const read = gridOf(arg);
        if (!read.ok) {
          return read.error;
        }
        const single = !isReference(arg) && read.grid.rows * read.grid.cols === 1;
        for (const value of flattenGrid(read.grid)) {
          if (value.type === 'error') {
            return value;
          }
          if (value.type === 'empty' && !arg.isOmitted()) {
            continue;
          }
          // A text given by itself has to be a number, as for AVERAGE.
          const number = value.type === 'string' && !single ? 0 : toNumber(value);
          if (number === null) {
            return VALUE_ERR;
          }
          sum += number;
          most = Math.max(most, number);
          least = Math.min(least, number);
          count += 1;
        }
      }
      if (count === 0) {
        return name === 'AVERAGEA' ? DIV0_ERR : numberValue(0);
      }
      return numberValue(reduce(sum, most, least, count));
    },
  });
}

// ----- Two lists together -----

/** The numbers at the same places of two ranges; a place without a number in both is left out. */
function pairsOf(first: FnArg, second: FnArg): { x: number[]; y: number[] } | FormulaValue {
  const a = gridOf(first);
  if (!a.ok) {
    return a.error;
  }
  const b = gridOf(second);
  if (!b.ok) {
    return b.error;
  }
  const [xs, ys] = [flattenGrid(a.grid), flattenGrid(b.grid)];
  const error = [...xs, ...ys].find((value) => value.type === 'error');
  if (error || xs.length !== ys.length) {
    return error ?? NA_ERR;
  }
  const pairs: { x: number[]; y: number[] } = { x: [], y: [] };
  xs.forEach((x, i) => {
    const y = ys[i];
    if (x.type === 'number' && y.type === 'number') {
      pairs.x.push(x.value);
      pairs.y.push(y.value);
    }
  });
  return pairs;
}

/** Sums of the products of the two lists' deviations from their means. */
function spreadOf({ x, y }: { x: readonly number[]; y: readonly number[] }) {
  const [dx, dy] = [deviations(x), deviations(y)];
  return {
    count: x.length,
    xx: total(dx.map((value) => value * value)),
    yy: total(dy.map((value) => value * value)),
    xy: total(dx.map((value, i) => value * dy[i])),
  };
}
type Spread = ReturnType<typeof spreadOf>;

/** A line through the points is `slope * x + intercept`. The names put the y values first. */
const ofPairs: ReadonlyArray<
  readonly [name: string, first: string, second: string, reduce: (spread: Spread) => number]
> = [
  // No spread, or no pair at all, is a division by 0, which is `#DIV/0!` below.
  ['CORREL', 'array1', 'array2', ({ xy, xx, yy }) => xy / Math.sqrt(xx * yy)],
  ['RSQ', 'known_ys', 'known_xs', ({ xy, xx, yy }) => (xy * xy) / (xx * yy)],
  ['COVARIANCE.P', 'array1', 'array2', ({ xy, count }) => xy / count],
  ['COVARIANCE.S', 'array1', 'array2', ({ xy, count }) => xy / (count - 1)],
  ['SLOPE', 'known_ys', 'known_xs', ({ xy, yy }) => xy / yy],
];
for (const [name, first, second, reduce] of ofPairs) {
  lists.def({
    name,
    minArgs: 2,
    maxArgs: 2,
    signature: `${name}(${first}, ${second})`,
    example: `=${name}(B1:B10, A1:A10)`,
    category: 'statistics',
    call: (args) => {
      const pairs = pairsOf(args[0], args[1]);
      if (!('x' in pairs)) {
        return pairs;
      }
      const result = reduce(spreadOf(pairs));
      return Number.isFinite(result) ? numberValue(result) : DIV0_ERR;
    },
  });
}

/** The line through the points, at `x`. */
function lineAt(knownYs: FnArg, knownXs: FnArg, x: number): FormulaValue {
  const pairs = pairsOf(knownYs, knownXs);
  if (!('x' in pairs)) {
    return pairs;
  }
  // The first list is the y values, so it is `x` of the pairs.
  const { xy, yy } = spreadOf(pairs);
  const result = mean(pairs.x) + (xy / yy) * (x - mean(pairs.y));
  return Number.isFinite(result) ? numberValue(result) : DIV0_ERR;
}

lists.def({
  name: 'INTERCEPT',
  minArgs: 2,
  maxArgs: 2,
  signature: 'INTERCEPT(known_ys, known_xs)',
  example: '=INTERCEPT(B1:B10, A1:A10)',
  category: 'statistics',
  call: (args) => lineAt(args[0], args[1], 0),
});

lists.def({
  name: 'FORECAST.LINEAR',
  minArgs: 3,
  maxArgs: 3,
  signature: 'FORECAST.LINEAR(x, known_ys, known_xs)',
  example: '=FORECAST.LINEAR(11, B1:B10, A1:A10)',
  category: 'statistics',
  call: (args) => {
    const x = numberOf(args[0]);
    return x.ok ? lineAt(args[1], args[2], x.n) : x.error;
  },
});

// ----- Counting by interval -----

lists.def({
  name: 'FREQUENCY',
  minArgs: 2,
  maxArgs: 2,
  signature: 'FREQUENCY(data_array, bins_array)',
  example: '=FREQUENCY(A1:A10, B1:B3)',
  category: 'statistics',
  dynamic: true,
  call: (args) => {
    const numbers: number[] = [];
    const bins: number[] = [];
    const error = collectNumbers(args[0], numbers) ?? collectNumbers(args[1], bins);
    if (error) {
      return error;
    }
    // Each number counts for the lowest limit it does not pass; the last count is of those past all.
    const byLimit = bins.map((limit, place) => ({ limit, place })).sort((a, b) => a.limit - b.limit);
    const counts = Array.from({ length: bins.length + 1 }, () => 0);
    let next = 0;
    for (const value of numbers.sort((a, b) => a - b)) {
      while (next < byLimit.length && value > byLimit[next].limit) {
        next += 1;
      }
      counts[byLimit[next]?.place ?? bins.length] += 1;
    }
    return boundedGrid(counts.map((count) => [numberValue(count)]));
  },
});

export const DISTRIBUTION_FUNCTIONS: readonly FunctionDef[] = [...defs, ...lists.defs];
