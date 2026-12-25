// SPDX-License-Identifier: MIT
/**
 * Lists of numbers read from arguments, and the sums that statistics are made of.
 */
import { toNumber } from '../text-number';
import { flattenGrid, type FormulaValue, type ValueGrid } from '../value';
import type { FnArg } from './contract';
import { collectNumbers, gridOf, isReference, NA_ERR, VALUE_ERR } from './helpers';

export const total = (numbers: readonly number[]): number => numbers.reduce((sum, value) => sum + value, 0);
export const mean = (numbers: readonly number[]): number => total(numbers) / numbers.length;

/** How far each number is from their mean. */
export function deviations(numbers: readonly number[]): number[] {
  const middle = mean(numbers);
  return numbers.map((value) => value - middle);
}

/** The numbers of all the arguments, as `SUM` takes them, or the first error. */
export function numbersOf(args: readonly FnArg[]): number[] | FormulaValue {
  const numbers: number[] = [];
  for (const arg of args) {
    const error = collectNumbers(arg, numbers);
    if (error) {
      return error;
    }
  }
  return numbers;
}

/** The numbers of a range in order, kept with its cells: a column of ranks or percentiles reads one range. */
const inOrder = new WeakMap<ValueGrid, number[]>();

/** The numbers of an argument from the smallest to the largest, in a list that stays as it is, or the first error. */
export function numbersInOrder(arg: FnArg): number[] | FormulaValue {
  const read = arg.grid();
  const known = read.ok ? inOrder.get(read.grid) : undefined;
  if (known) {
    return known;
  }
  const numbers = numbersOf([arg]);
  if (!Array.isArray(numbers)) {
    return numbers;
  }
  numbers.sort((a, b) => a - b);
  if (read.ok) {
    inOrder.set(read.grid, numbers);
  }
  return numbers;
}

/** Every value of the arguments that is not blank as a number: a text in cells as 0. */
export function allAsNumbers(args: readonly FnArg[]): number[] | FormulaValue {
  const numbers: number[] = [];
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
      numbers.push(number);
    }
  }
  return numbers;
}

/** Two lists of the same length. */
export interface Pairs {
  readonly x: number[];
  readonly y: number[];
}

/** The numbers at the same places of two ranges; a place without a number in both is left out. */
export function pairsOf(first: FnArg, second: FnArg): Pairs | FormulaValue {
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
  const pairs: Pairs = { x: [], y: [] };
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
export function spreadOf({ x, y }: Pairs) {
  const [dx, dy] = [deviations(x), deviations(y)];
  return {
    count: x.length,
    xx: total(dx.map((value) => value * value)),
    yy: total(dy.map((value) => value * value)),
    xy: total(dx.map((value, i) => value * dy[i])),
  };
}
export type Spread = ReturnType<typeof spreadOf>;
