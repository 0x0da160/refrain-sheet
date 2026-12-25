// SPDX-License-Identifier: MIT
/** The line that comes closest to the values of a series (`ChartTrend` in `src/core/workbook/chart/analysis.ts`). */
import { leastSquares } from '../../formula/functions/regression';
import type { ChartTrend, TrendKind } from './analysis';

type Pair = readonly [x: number, y: number];

/** A fitted line. */
export interface FittedTrend {
  /** Its height at `x`; null where it has none. */
  at(x: number): number | null;
  /** What its equation has: the factors of the powers of x from 0 on, or the factor and what is in the power. */
  terms: readonly number[];
  /** How much of the differences between the values the line explains: 1 for all of it. */
  fit: number;
}

/** The values that lines of a kind go by: those of others have no logarithm. */
const USED: Partial<Record<TrendKind, (pair: Pair) => boolean>> = {
  exponential: ([, y]) => y > 0,
  logarithmic: ([x]) => x > 0,
  power: ([x, y]) => x > 0 && y > 0,
};

/** The product of a polynomial, its factors from the power 0 on, and (x - `shift`). */
const timesShifted = (factors: readonly number[], shift: number): number[] =>
  Array.from({ length: factors.length + 1 }, (_, i) => (factors[i - 1] ?? 0) - shift * (factors[i] ?? 0));

/** The factors of the powers of x, from 0 on, of the polynomial of `order` closest to `pairs`. */
function polynomial(
  pairs: readonly Pair[],
  order: number,
  start: number | undefined,
): { terms: number[]; fit: number } {
  // Powers of numbers around zero keep the most digits, unless the line has to cross at one place.
  const middle = start === undefined ? pairs.reduce((sum, [x]) => sum + x, 0) / pairs.length : 0;
  const powers = Array.from({ length: order }, (_, n) => pairs.map(([x]) => (x - middle) ** (n + 1)));
  const {
    slopes,
    start: own,
    explained,
    rest,
  } = leastSquares({ y: pairs.map(([, y]) => y - (start ?? 0)), x: powers }, start === undefined);
  let terms = [0];
  let power = [1];
  for (const factor of [own, ...slopes]) {
    const now = terms;
    terms = power.map((part, i) => (now[i] ?? 0) + part * factor);
    power = timesShifted(power, middle);
  }
  terms[0] += start ?? 0;
  // What is left of a factor of zero by the digits that numbers have.
  const [widest, highest] = [0, 1].map((n) =>
    pairs.reduce((most, pair) => Math.max(most, Math.abs(pair[n])), 0),
  );
  terms = terms.map((factor, n) => (Math.abs(factor) * widest ** n < highest * 1e-12 ? 0 : factor));
  return { terms, fit: explained + rest === 0 ? 1 : explained / (explained + rest) };
}

const valueOf = (terms: readonly number[], x: number): number =>
  terms.reduceRight((sum, factor) => sum * x + factor, 0);

/** The line `trend` for `pairs`, places and values; null when there are too few, or for an average of values. */
export function fitTrend({ kind, order = 2, start }: ChartTrend, all: readonly Pair[]): FittedTrend | null {
  const pairs = all.filter(USED[kind] ?? (() => true));
  const places = new Set(pairs.map(([x]) => x)).size;
  if (kind === 'average' || places < 2) {
    return null;
  }
  const { log, exp } = Math;
  switch (kind) {
    case 'exponential': {
      const isSet = start !== undefined && start > 0;
      const { terms, fit } = polynomial(
        pairs.map(([x, y]) => [x, log(y)]),
        1,
        isSet ? log(start) : undefined,
      );
      return { terms: [exp(terms[0]), terms[1]], fit, at: (x) => exp(valueOf(terms, x)) };
    }
    case 'logarithmic': {
      const { terms, fit } = polynomial(
        pairs.map(([x, y]) => [log(x), y]),
        1,
        undefined,
      );
      return { terms, fit, at: (x) => (x > 0 ? valueOf(terms, log(x)) : null) };
    }
    case 'power': {
      const { terms, fit } = polynomial(
        pairs.map(([x, y]) => [log(x), log(y)]),
        1,
        undefined,
      );
      return {
        terms: [exp(terms[0]), terms[1]],
        fit,
        at: (x) => (x > 0 ? exp(valueOf(terms, log(x))) : null),
      };
    }
    default: {
      const { terms, fit } = polynomial(pairs, kind === 'linear' ? 1 : Math.min(order, places - 1), start);
      return { terms, fit, at: (x) => valueOf(terms, x) };
    }
  }
}

/** The average of each value and those before it, `period` of them; nothing for the first ones. */
export function movingAverage(all: readonly Pair[], period = 2): Pair[] {
  return all.flatMap(([x], i) =>
    i + 1 < period
      ? []
      : [[x, all.slice(i + 1 - period, i + 1).reduce((sum, [, y]) => sum + y, 0) / period] as const],
  );
}

const DIGITS = '⁰¹²³⁴⁵⁶';

/** The equation of a fitted line as text, its numbers as `written` gives them. */
export function equationOf(kind: TrendKind, { terms }: FittedTrend, written: (n: number) => string): string {
  const [first, second] = terms;
  // A factor of 1 before a letter goes without saying.
  const factorOf = (n: number, name: string): string => {
    const own = written(n);
    return name !== '' && ['1', '-1'].includes(own) ? own.replace('1', '') : own;
  };
  switch (kind) {
    case 'exponential':
      return `y = ${factorOf(first, 'e')}e^(${factorOf(second, 'x')}x)`;
    case 'power':
      return `y = ${factorOf(first, 'x')}x^${written(second)}`;
    default: {
      const place = kind === 'logarithmic' ? 'ln(x)' : 'x';
      const parts = terms
        .map((factor, power): [number, string] => [
          factor,
          power === 0 ? '' : `${place}${power === 1 ? '' : DIGITS[power]}`,
        ])
        .reverse()
        .filter(([factor], i, own) => factor !== 0 || (i === own.length - 1 && own.every(([f]) => f === 0)));
      return parts.reduce(
        (text, [factor, name], i) =>
          `${text}${i === 0 ? (factor < 0 ? '-' : '') : factor < 0 ? ' - ' : ' + '}${factorOf(Math.abs(factor), name)}${name}`,
        'y = ',
      );
    }
  }
}
