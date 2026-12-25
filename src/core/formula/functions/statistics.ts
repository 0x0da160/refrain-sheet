// SPDX-License-Identifier: MIT
/**
 * Statistical functions.
 */
import { countBelow } from '../in-order';
import { numberValue } from '../value';
import {
  boundedGrid,
  collectNumbers,
  DIV0_ERR,
  gridOrScalar,
  NA_ERR,
  NUM_ERR,
  numberOf,
  standardDeviation,
  variance,
} from './helpers';
import { functionGroup, type FunctionDef } from './contract';
import { numbersInOrder, numbersOf } from './samples';

const { defs, def } = functionGroup();

// ----- Priority C: statistics -----

def({
  name: 'MEDIAN',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'MEDIAN(number1, …)',
  example: '=MEDIAN(A1:A10)',
  category: 'statistics',
  ofNumbers: true,
  call: (args) => {
    const numbers: number[] = [];
    for (const arg of args) {
      const err = collectNumbers(arg, numbers);
      if (err) {
        return err;
      }
    }
    if (numbers.length === 0) {
      return NUM_ERR;
    }
    const sorted = numbers.slice().sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return numberValue(sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
  },
});

/** The numbers found most often, more than once, in the order they are first found in. */
function modesOf(numbers: readonly number[]): number[] {
  const counts = new Map<number, number>();
  let most = 2;
  for (const value of numbers) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    most = Math.max(most, count);
  }
  return [...counts].filter(([, count]) => count === most).map(([value]) => value);
}

for (const name of ['MODE.SNGL', 'MODE.MULT'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(number1, …)`,
    example: `=${name}(A1:A10)`,
    category: 'statistics',
    dynamic: name === 'MODE.MULT',
    ofNumbers: true,
    call: (args) => {
      const numbers = numbersOf(args);
      if (!Array.isArray(numbers)) {
        return numbers;
      }
      const modes = modesOf(numbers).map(numberValue);
      if (modes.length === 0) {
        return NA_ERR;
      }
      return name === 'MODE.SNGL' ? modes[0] : gridOrScalar(boundedGrid(modes.map((mode) => [mode])));
    },
  });
}

for (const name of ['STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P'] as const) {
  const population = name.endsWith('.P');
  const spread = name.startsWith('VAR') ? variance : standardDeviation;
  def({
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
      const result = spread(numbers, population);
      // A sample needs at least two values and a population at least one; anything
      // less is #DIV/0!, the conventional error for an empty divisor.
      return result === null ? DIV0_ERR : numberValue(result);
    },
  });
}

for (const name of ['RANK.EQ', 'RANK.AVG'] as const) {
  def({
    name,
    minArgs: 2,
    maxArgs: 3,
    signature: `${name}(number, ref, [order])`,
    example: `=${name}(A1, A1:A10)`,
    category: 'statistics',
    perCell: (i) => i === 0,
    call: (args) => {
      const target = numberOf(args[0]);
      if (!target.ok) {
        return target.error;
      }
      const ordered = numbersInOrder(args[1]);
      if (!Array.isArray(ordered)) {
        return ordered;
      }
      let ascending = false;
      if (args.length > 2 && !args[2].isOmitted()) {
        const o = numberOf(args[2]);
        if (!o.ok) {
          return o.error;
        }
        ascending = o.n !== 0;
      }
      // Ties share the best (lowest) rank, and the ranks that would have
      // followed are skipped — the "EQ" in the name. RANK.AVG gives them the
      // mean of the ranks they take up.
      const [below, upTo] = [countBelow(ordered, target.n, false), countBelow(ordered, target.n, true)];
      const better = ascending ? below : ordered.length - upTo;
      const ties = upTo - below;
      if (ties === 0) {
        return NA_ERR;
      }
      return numberValue(better + 1 + (name === 'RANK.AVG' ? (ties - 1) / 2 : 0));
    },
  });
}

export const STATISTICS_FUNCTIONS: readonly FunctionDef[] = defs;
