// SPDX-License-Identifier: MIT
/**
 * Where numbers lie among others: the largest and smallest, percentiles, the
 * means and spreads beyond the common ones, and how two lists go together.
 */
import { type FormulaValue, numberValue } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import {
  boundedGrid,
  collectNumbers,
  DIV0_ERR,
  NA_ERR,
  NUM_ERR,
  numberOf,
  roundTo,
  standardDeviation,
  variance,
} from './helpers';
import { valueFunctionGroup } from './per-cell';
import { allAsNumbers, deviations, mean, numbersOf, pairsOf, type Spread, spreadOf, total } from './samples';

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

for (const kind of ['INC', 'EXC'] as const) {
  def({
    name: `PERCENTRANK.${kind}`,
    signature: `PERCENTRANK.${kind}(array, x, [significance])`,
    example: `=PERCENTRANK.${kind}(A1:A10, A3)`,
    category: 'statistics',
    takes: ['ordered', 'number', 'number?'],
    apply: (numbers, x, significance = 3) => {
      const digits = Math.trunc(significance);
      const last = numbers.length - 1;
      if (last < 0 || digits < 1) {
        return NUM_ERR;
      }
      if (x < numbers[0] || x > numbers[last]) {
        return NA_ERR;
      }
      // Its place among the numbers, or between the two it lies between.
      const above = numbers.findIndex((value) => value >= x);
      const place =
        numbers[above] === x
          ? above
          : above - 1 + (x - numbers[above - 1]) / (numbers[above] - numbers[above - 1]);
      const part = kind === 'EXC' ? (place + 1) / (numbers.length + 1) : last === 0 ? 1 : place / last;
      return roundTo(part, digits, 'down') ?? NUM_ERR;
    },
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
    ofNumbers: true,
    call: (args) => {
      const numbers = numbersOf(args);
      if (!Array.isArray(numbers)) {
        return numbers;
      }
      return numbers.length === 0 ? NUM_ERR : numberValue(reduce(numbers));
    },
  });
}

/** The mean of a power of how many standard deviations each number is from the mean, times how many there are. */
function moment(numbers: readonly number[], power: number, population: boolean): number {
  const spread = standardDeviation(numbers, population) ?? NaN;
  return total(deviations(numbers).map((value) => (value / spread) ** power));
}

/** How lopsided or how peaked the numbers are: `#DIV/0!` for too few of them, or without a spread. */
const ofShape: ReadonlyArray<readonly [name: string, reduce: (numbers: readonly number[]) => number]> = [
  ['SKEW', (all) => (moment(all, 3, false) * all.length) / ((all.length - 1) * (all.length - 2))],
  ['SKEW.P', (all) => (all.length < 3 ? NaN : moment(all, 3, true) / all.length)],
  [
    'KURT',
    (all) => {
      const n = all.length;
      const rest = (n - 2) * (n - 3);
      return n < 4
        ? NaN
        : (moment(all, 4, false) * n * (n + 1)) / ((n - 1) * rest) - (3 * (n - 1) ** 2) / rest;
    },
  ],
];
for (const [name, reduce] of ofShape) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(number1, …)`,
    example: `=${name}(A1:A10)`,
    category: 'statistics',
    ofNumbers: true,
    call: (args) => {
      const numbers = numbersOf(args);
      if (!Array.isArray(numbers)) {
        return numbers;
      }
      const result = reduce(numbers);
      return Number.isFinite(result) ? numberValue(result) : DIV0_ERR;
    },
  });
}

/** `AVERAGE`, `MAX` and the like with every value that is not blank counted: text as 0. */
const ofValues: ReadonlyArray<
  readonly [name: string, reduce: (numbers: readonly number[]) => number | null]
> = [
  ['AVERAGEA', (all) => (all.length === 0 ? null : mean(all))],
  ['MAXA', (all) => all.reduce((most, value) => Math.max(most, value), all[0] ?? 0)],
  ['MINA', (all) => all.reduce((least, value) => Math.min(least, value), all[0] ?? 0)],
  ['STDEVA', (all) => standardDeviation(all, false)],
  ['STDEVPA', (all) => standardDeviation(all, true)],
  ['VARA', (all) => variance(all, false)],
  ['VARPA', (all) => variance(all, true)],
];
for (const [name, reduce] of ofValues) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(value1, …)`,
    example: `=${name}(A1:A10)`,
    category: 'statistics',
    ofNumbers: true,
    call: (args) => {
      const numbers = allAsNumbers(args);
      if (!Array.isArray(numbers)) {
        return numbers;
      }
      const result = reduce(numbers);
      return result === null ? DIV0_ERR : numberValue(result);
    },
  });
}

// ----- Two lists together -----

/** A line through the points is `slope * x + intercept`. The names put the y values first. */
const ofPairs: ReadonlyArray<
  readonly [name: string, first: string, second: string, reduce: (spread: Spread) => number]
> = [
  // No spread, or no pair at all, is a division by 0, which is `#DIV/0!` below.
  ['CORREL', 'array1', 'array2', ({ xy, xx, yy }) => xy / Math.sqrt(xx * yy)],
  ['RSQ', 'known_ys', 'known_xs', ({ xy, xx, yy }) => (xy * xy) / (xx * yy)],
  ['COVARIANCE.P', 'array1', 'array2', ({ xy, count }) => xy / count],
  ['COVARIANCE.S', 'array1', 'array2', ({ xy, count }) => (count < 2 ? NaN : xy / (count - 1))],
  ['SLOPE', 'known_ys', 'known_xs', ({ xy, yy }) => xy / yy],
  ['PEARSON', 'array1', 'array2', ({ xy, xx, yy }) => xy / Math.sqrt(xx * yy)],
  // How far the y values are from the line, with two degrees of freedom gone into it.
  [
    'STEYX',
    'known_ys',
    'known_xs',
    ({ xy, xx, yy, count }) => (count < 3 ? NaN : Math.sqrt((xx - (xy * xy) / yy) / (count - 2))),
  ],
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
