// SPDX-License-Identifier: MIT
/**
 * Statistical functions.
 */
import { numberValue } from '../value';
import { collectNumbers, DIV0_ERR, NA_ERR, NUM_ERR, numberOf, standardDeviation, variance } from './helpers';
import { functionGroup, type FunctionDef } from './contract';

const { defs, def } = functionGroup();

// ----- Priority C: statistics -----

def({
  name: 'MEDIAN',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'MEDIAN(number1, …)',
  example: '=MEDIAN(A1:A10)',
  category: 'statistics',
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

def({
  name: 'MODE.SNGL',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'MODE.SNGL(number1, …)',
  example: '=MODE.SNGL(A1:A10)',
  category: 'statistics',
  call: (args) => {
    const numbers: number[] = [];
    for (const arg of args) {
      const err = collectNumbers(arg, numbers);
      if (err) {
        return err;
      }
    }
    const counts = new Map<number, number>();
    let best: number | null = null;
    let bestCount = 1;
    for (const n of numbers) {
      const c = (counts.get(n) ?? 0) + 1;
      counts.set(n, c);
      // Strictly greater keeps the *first* value to reach the highest count,
      // which makes ties deterministic and order-dependent in the documented
      // way (earliest wins).
      if (c > bestCount) {
        bestCount = c;
        best = n;
      }
    }
    return best === null ? NA_ERR : numberValue(best);
  },
});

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
    call: (args) => {
      const numbers: number[] = [];
      for (const arg of args) {
        const err = collectNumbers(arg, numbers);
        if (err) {
          return err;
        }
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
      const numbers: number[] = [];
      const err = collectNumbers(args[1], numbers);
      if (err) {
        return err;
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
      let better = 0;
      let ties = 0;
      for (const n of numbers) {
        if (n === target.n) {
          ties += 1;
        } else if (ascending ? n < target.n : n > target.n) {
          better += 1;
        }
      }
      if (ties === 0) {
        return NA_ERR;
      }
      return numberValue(better + 1 + (name === 'RANK.AVG' ? (ties - 1) / 2 : 0));
    },
  });
}

export const STATISTICS_FUNCTIONS: readonly FunctionDef[] = defs;
