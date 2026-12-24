// SPDX-License-Identifier: MIT
/**
 * Powers, logarithms, whole-number arithmetic and trigonometry.
 */
import { type FormulaValue, numberValue } from '../value';
import { type FnArg, type FunctionDef, functionGroup } from './contract';
import { collectNumbers, decimal, DIV0_ERR, isReference, NUM_ERR, power, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

// ----- Functions of one number -----

const ofOne: ReadonlyArray<readonly [name: string, example: string, apply: (value: number) => number]> = [
  ['SIGN', '=SIGN(A1)', Math.sign],
  // A result that is not a number, as the root of -1, is #NUM! (see `numberValue`).
  ['SQRT', '=SQRT(A1)', Math.sqrt],
  ['EXP', '=EXP(1)', Math.exp],
  ['LN', '=LN(A1)', Math.log],
  ['LOG10', '=LOG10(1000)', Math.log10],
  ['SIN', '=SIN(PI()/6)', Math.sin],
  ['COS', '=COS(PI()/3)', Math.cos],
  ['TAN', '=TAN(PI()/4)', Math.tan],
  ['ASIN', '=ASIN(0.5)', Math.asin],
  ['ACOS', '=ACOS(0.5)', Math.acos],
  ['ATAN', '=ATAN(1)', Math.atan],
  ['RADIANS', '=RADIANS(180)', (degrees) => (degrees * Math.PI) / 180],
  ['DEGREES', '=DEGREES(PI())', (radians) => (radians * 180) / Math.PI],
  ['FACT', '=FACT(5)', factorial],
];
for (const [name, example, apply] of ofOne) {
  def({ name, signature: `${name}(number)`, example, category: 'math', takes: ['number'], apply });
}

/** `1 × 2 × … × value`; past 170 it is more than a number can hold. */
function factorial(value: number): number {
  if (value < 0 || value >= 171) {
    return NaN;
  }
  let product = 1;
  for (let i = 2; i <= Math.trunc(value); i++) {
    product *= i;
  }
  return product;
}

// ----- Functions of two numbers -----

def({
  name: 'POWER',
  signature: 'POWER(number, power)',
  example: '=POWER(2, 10)',
  category: 'math',
  takes: ['number', 'number'],
  apply: power,
});

def({
  name: 'LOG',
  signature: 'LOG(number, [base])',
  example: '=LOG(8, 2)',
  category: 'math',
  takes: ['number', 'number?'],
  apply: (value, base = 10) => {
    if (value <= 0 || base <= 0) {
      return NUM_ERR;
    }
    if (base === 1) {
      return DIV0_ERR;
    }
    // Math.log(1000) / Math.log(10) is 2.9999999999999996.
    return base === 10 ? Math.log10(value) : decimal(Math.log(value) / Math.log(base));
  },
});

def({
  name: 'ATAN2',
  signature: 'ATAN2(x_num, y_num)',
  example: '=ATAN2(1, 1)',
  category: 'math',
  takes: ['number', 'number'],
  apply: (x, y) => (x === 0 && y === 0 ? DIV0_ERR : Math.atan2(y, x)),
});

def({
  name: 'QUOTIENT',
  signature: 'QUOTIENT(numerator, denominator)',
  example: '=QUOTIENT(A1, 3)',
  category: 'math',
  takes: ['number', 'number'],
  apply: (value, divisor) => (divisor === 0 ? DIV0_ERR : Math.trunc(value / divisor)),
});

for (const name of ['COMBIN', 'PERMUT'] as const) {
  def({
    name,
    signature: `${name}(number, number_chosen)`,
    example: `=${name}(10, 3)`,
    category: 'math',
    takes: ['number', 'number'],
    apply: (from, taken) => {
      const all = Math.trunc(from);
      const some = Math.trunc(taken);
      if (some < 0 || all < some) {
        return NUM_ERR;
      }
      return name === 'PERMUT' ? permutations(all, some) : combinations(all, some);
    },
  });
}

/** `all × (all − 1) × …`, `some` numbers long. Growing past what a number holds ends it early. */
function permutations(all: number, some: number): number {
  let product = 1;
  for (let i = 0; i < some && Number.isFinite(product); i++) {
    product *= all - i;
  }
  return product;
}

function combinations(all: number, some: number): number {
  const steps = Math.min(some, all - some);
  let product = 1;
  for (let i = 1; i <= steps && Number.isFinite(product); i++) {
    // Each step is a whole number; rounding keeps it one.
    product = Math.round((product * (all - steps + i)) / i);
  }
  return product;
}

// ----- Functions of a list of numbers, and none -----

const lists = functionGroup();

lists.def({
  name: 'PI',
  minArgs: 0,
  maxArgs: 0,
  signature: 'PI()',
  example: '=PI()',
  category: 'math',
  call: () => numberValue(Math.PI),
});

const ofMany: ReadonlyArray<readonly [name: string, reduce: (numbers: readonly number[]) => number]> = [
  ['GCD', (numbers) => wholeNumbers(numbers, greatestDivisor, 0)],
  ['LCM', (numbers) => wholeNumbers(numbers, leastMultiple, 1)],
  ['SUMSQ', (numbers) => numbers.reduce((sum, value) => sum + value * value, 0)],
];
for (const [name, reduce] of ofMany) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(number1, …)`,
    example: name === 'SUMSQ' ? '=SUMSQ(A1:A5)' : `=${name}(12, 18)`,
    category: 'math',
    call: (args) => {
      const numbers: number[] = [];
      for (const arg of args) {
        const error = collectNumbers(arg, numbers) ?? (name === 'SUMSQ' ? null : notANumber(arg));
        if (error) {
          return error;
        }
      }
      return numberValue(reduce(numbers));
    },
  });
}

/** `#VALUE!` for a cell with a text, which a divisor or a multiple cannot leave out as a sum can. */
function notANumber(arg: FnArg): FormulaValue | null {
  return !arg.isRange() && isReference(arg) && arg.value().type === 'string' ? VALUE_ERR : null;
}

function wholeNumbers(
  numbers: readonly number[],
  combine: (a: number, b: number) => number,
  start: number,
): number {
  let result = start;
  for (const value of numbers) {
    const whole = Math.trunc(value);
    result = whole < 0 ? NaN : combine(result, whole);
    // Past this a number no longer holds every digit, so neither result would be right.
    if (!(result <= Number.MAX_SAFE_INTEGER)) {
      return NaN;
    }
  }
  return result;
}

function greatestDivisor(a: number, b: number): number {
  while (b !== 0) {
    [a, b] = [b, a % b];
  }
  return a;
}

function leastMultiple(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : (a / greatestDivisor(a, b)) * b;
}

export const ARITHMETIC_FUNCTIONS: readonly FunctionDef[] = [...defs, ...lists.defs];
