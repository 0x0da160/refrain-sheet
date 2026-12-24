// SPDX-License-Identifier: MIT
/**
 * The error function, Bessel functions, comparisons that give 1 or 0, and
 * numbers in another unit.
 */
import { besselI, besselJ, besselK, besselY, erf, erfc } from '../special-functions';
import type { FunctionDef } from './contract';
import { NA_ERR, NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';
import { convertUnit } from './units';

const { defs, def } = valueFunctionGroup();

// ----- The error function -----

def({
  name: 'ERF',
  signature: 'ERF(lower_limit, [upper_limit])',
  example: '=ERF(0.5)',
  category: 'engineering',
  takes: ['number', 'number?'],
  apply: (lower, upper) => (upper === undefined ? erf(lower) : erf(upper) - erf(lower)),
});

for (const [name, apply] of [
  ['ERF.PRECISE', erf],
  ['ERFC', erfc],
  ['ERFC.PRECISE', erfc],
] as const) {
  def({
    name,
    signature: `${name}(x)`,
    example: `=${name}(0.5)`,
    category: 'engineering',
    takes: ['number'],
    apply,
  });
}

// ----- Bessel functions -----

/** The largest order worked out: one more is too small to tell from 0, or too large for a number. */
const MOST_ORDER = 10_000;

for (const [name, apply, aboveZero] of [
  ['BESSELI', besselI, false],
  ['BESSELJ', besselJ, false],
  ['BESSELK', besselK, true],
  ['BESSELY', besselY, true],
] as const) {
  def({
    name,
    signature: `${name}(x, n)`,
    example: `=${name}(1.5, 1)`,
    category: 'engineering',
    takes: ['number', 'number'],
    apply: (x, n) => {
      const order = Math.trunc(n);
      const outside = order < 0 || order > MOST_ORDER || Math.abs(x) > 2 ** 27 || (aboveZero && x <= 0);
      return outside ? NUM_ERR : apply(order, x);
    },
  });
}

// ----- Comparisons -----

for (const [name, first, second, test] of [
  ['DELTA', 'number1', 'number2', (a: number, b: number) => a === b],
  ['GESTEP', 'number', 'step', (a: number, b: number) => a >= b],
] as const) {
  def({
    name,
    signature: `${name}(${first}, [${second}])`,
    example: `=${name}(A1, 5)`,
    category: 'engineering',
    takes: ['number', 'number?'],
    apply: (a, b = 0) => Number(test(a, b)),
  });
}

// ----- Units -----

def({
  name: 'CONVERT',
  signature: 'CONVERT(number, from_unit, to_unit)',
  example: '=CONVERT(A1, "mi", "km")',
  category: 'engineering',
  takes: ['number', 'text', 'text'],
  apply: (value, from, to) => convertUnit(value, from, to) ?? NA_ERR,
});

export const ENGINEERING_FUNCTIONS: readonly FunctionDef[] = defs;
