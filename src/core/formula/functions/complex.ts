// SPDX-License-Identifier: MIT
/**
 * Complex numbers, which a cell holds as text: `3+4i`.
 */
import { coerceToText, flattenGrid, type FormulaValue, numberValue, textValue } from '../value';
import { type FunctionDef, functionGroup } from './contract';
import { decimal, DIV0_ERR, gridOf, isBlank, NUM_ERR, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** A complex number, and the letter it was written with; none for one that has only a real part. */
interface Complex {
  readonly re: number;
  readonly im: number;
  readonly unit?: 'i' | 'j';
}

const NUMBER = String.raw`(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
/** `a+bi` with either part left out, and the `b` of `i` and `-i`. */
const WRITTEN = new RegExp(`^([+-]?${NUMBER})?(?:([+-]?(?:${NUMBER})?)([ij]))?$`);

function parse(text: string): Complex | null {
  const written = text.trim();
  const [, real, imaginary, unit] = WRITTEN.exec(written) ?? [];
  // `12i` could be read as 1 and `2i`: a second number has to start with its sign.
  if (written === '' || (real === undefined && imaginary === undefined)) {
    return null;
  }
  if (unit === undefined) {
    return { re: Number(real), im: 0 };
  }
  if (imaginary === '' || (real !== undefined && !/^[+-]/.test(imaginary))) {
    // The digits before the letter all belong to it.
    return real === undefined
      ? { re: 0, im: 1, unit: unit as 'i' }
      : { re: 0, im: Number(`${real}${imaginary}`), unit: unit as 'i' };
  }
  const size = /\d/.test(imaginary) ? Number(imaginary) : Number(`${imaginary}1`);
  return { re: Number(real ?? 0), im: size, unit: unit as 'i' };
}

/** As it is written in a cell, with 15 digits. */
function format({ re, im, unit = 'i' }: Complex): string | FormulaValue {
  if (!Number.isFinite(re) || !Number.isFinite(im)) {
    return NUM_ERR;
  }
  const shown = (value: number): string => coerceToText(numberValue(decimal(value))) ?? '';
  if (im === 0) {
    return shown(re);
  }
  const size = Math.abs(im) === 1 ? '' : shown(Math.abs(im));
  const sign = im < 0 ? '-' : re === 0 ? '' : '+';
  return `${re === 0 ? '' : shown(re)}${sign}${size}${unit}`;
}

/** A cell as a complex number: a number is one, and TRUE is not. */
function complexOf(value: FormulaValue): Complex | FormulaValue {
  switch (value.type) {
    case 'number':
      return { re: value.value, im: 0 };
    case 'string':
      return parse(value.value) ?? NUM_ERR;
    case 'empty':
      return { re: 0, im: 0 };
    case 'boolean':
      return VALUE_ERR;
    default:
      return value;
  }
}
const isComplex = (read: Complex | FormulaValue): read is Complex => 're' in read;

// ----- Arithmetic -----

const times = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
/** A division by 0 gives parts that are not numbers. Where the square of the size does not fit, it goes in twice. */
function over(a: Complex, b: Complex): Complex {
  const square = b.re * b.re + b.im * b.im;
  const size = square > 1e-290 && square < Infinity ? 1 : Math.hypot(b.re, b.im);
  const by = size === 1 ? square : size;
  const [re, im] = [b.re / size, b.im / size];
  return { re: (a.re * re + a.im * im) / by, im: (a.im * re - a.re * im) / by };
}
const polar = (size: number, angle: number): Complex => ({
  re: size * Math.cos(angle),
  im: size * Math.sin(angle),
});
const sizeOf = ({ re, im }: Complex): number => Math.hypot(re, im);
const angleOf = ({ re, im }: Complex): number => Math.atan2(im, re);
const logarithm = (z: Complex): Complex => ({ re: Math.log(sizeOf(z)), im: angleOf(z) });
const scaled = ({ re, im }: Complex, by: number): Complex => ({ re: re * by, im: im * by });
const ONE: Complex = { re: 1, im: 0 };

const sine = ({ re, im }: Complex): Complex => ({
  re: Math.sin(re) * Math.cosh(im),
  im: Math.cos(re) * Math.sinh(im),
});
const cosine = ({ re, im }: Complex): Complex => ({
  re: Math.cos(re) * Math.cosh(im),
  im: -Math.sin(re) * Math.sinh(im),
});
/**
 * Sine over cosine, or cosine over sine with `turned`. Divided out by hand: far from the real axis the
 * two are huge and nearly the same, and the small part of the result would be lost.
 */
function tangent({ re, im }: Complex, turned: boolean): Complex {
  const shrink = Math.cosh(im) ** -2;
  const flat = Math.tanh(im);
  const across = (turned ? Math.sin(re) : Math.cos(re)) ** 2 * shrink + flat * flat;
  return { re: (Math.sin(re) * Math.cos(re) * shrink) / across, im: (turned ? -flat : flat) / across };
}
const sineH = ({ re, im }: Complex): Complex => ({
  re: Math.sinh(re) * Math.cos(im),
  im: Math.cosh(re) * Math.sin(im),
});
const cosineH = ({ re, im }: Complex): Complex => ({
  re: Math.cosh(re) * Math.cos(im),
  im: Math.sinh(re) * Math.sin(im),
});
function root(z: Complex): Complex {
  const size = sizeOf(z);
  // From the larger part, so that the smaller one keeps its digits.
  const larger = Math.sqrt((size + Math.abs(z.re)) / 2);
  const smaller = larger === 0 ? 0 : Math.abs(z.im) / (2 * larger);
  const [re, im] = z.re >= 0 ? [larger, smaller] : [smaller, larger];
  return { re, im: z.im < 0 ? -im : im };
}

const toComplex: ReadonlyArray<readonly [name: string, apply: (z: Complex) => Complex]> = [
  ['IMCONJUGATE', ({ re, im }) => ({ re, im: -im })],
  ['IMSQRT', root],
  ['IMEXP', ({ re, im }) => polar(Math.exp(re), im)],
  ['IMLN', logarithm],
  ['IMLOG10', (z) => scaled(logarithm(z), Math.LOG10E)],
  ['IMLOG2', (z) => scaled(logarithm(z), Math.LOG2E)],
  ['IMSIN', sine],
  ['IMCOS', cosine],
  ['IMTAN', (z) => tangent(z, false)],
  ['IMSEC', (z) => over(ONE, cosine(z))],
  ['IMCSC', (z) => over(ONE, sine(z))],
  ['IMCOT', (z) => tangent(z, true)],
  ['IMSINH', sineH],
  ['IMCOSH', cosineH],
  ['IMSECH', (z) => over(ONE, cosineH(z))],
  ['IMCSCH', (z) => over(ONE, sineH(z))],
];
for (const [name, apply] of toComplex) {
  def({
    name,
    signature: `${name}(inumber)`,
    example: `=${name}("3+4i")`,
    category: 'engineering',
    takes: ['value'],
    apply: (value) => {
      const z = complexOf(value);
      return isComplex(z) ? format({ ...apply(z), unit: z.unit }) : z;
    },
  });
}

const toNumbers: ReadonlyArray<readonly [name: string, apply: (z: Complex) => number | FormulaValue]> = [
  ['IMREAL', ({ re }) => re],
  ['IMAGINARY', ({ im }) => im],
  ['IMABS', sizeOf],
  ['IMARGUMENT', (z) => (sizeOf(z) === 0 ? DIV0_ERR : angleOf(z))],
];
for (const [name, apply] of toNumbers) {
  def({
    name,
    signature: `${name}(inumber)`,
    example: `=${name}("3+4i")`,
    category: 'engineering',
    takes: ['value'],
    apply: (value) => {
      const z = complexOf(value);
      return isComplex(z) ? apply(z) : z;
    },
  });
}

/** Whether two numbers are written with different letters, which nothing is worked out of. */
const mixed = (a: Complex, b: Complex): boolean =>
  a.unit !== undefined && b.unit !== undefined && a.unit !== b.unit;

for (const [name, apply] of [
  ['IMDIV', over],
  ['IMSUB', (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im })],
] as const) {
  def({
    name,
    signature: `${name}(inumber1, inumber2)`,
    example: `=${name}("6+8i", "3+4i")`,
    category: 'engineering',
    takes: ['value', 'value'],
    apply: (first, second) => {
      const [a, b] = [complexOf(first), complexOf(second)];
      if (!isComplex(a) || !isComplex(b)) {
        return isComplex(a) ? (b as FormulaValue) : a;
      }
      return mixed(a, b) ? VALUE_ERR : format({ ...apply(a, b), unit: a.unit ?? b.unit });
    },
  });
}

def({
  name: 'IMPOWER',
  signature: 'IMPOWER(inumber, number)',
  example: '=IMPOWER("2+3i", 3)',
  category: 'engineering',
  takes: ['value', 'number'],
  apply: (value, power) => {
    const z = complexOf(value);
    if (!isComplex(z)) {
      return z;
    }
    if (sizeOf(z) === 0) {
      return power > 0 ? '0' : NUM_ERR;
    }
    return format({ ...polar(sizeOf(z) ** power, angleOf(z) * power), unit: z.unit });
  },
});

def({
  name: 'COMPLEX',
  signature: 'COMPLEX(real_num, i_num, [suffix])',
  example: '=COMPLEX(3, 4)',
  category: 'engineering',
  takes: ['number', 'number', 'text?'],
  apply: (re, im, unit = 'i') => (unit === 'i' || unit === 'j' ? format({ re, im, unit }) : VALUE_ERR),
});

const lists = functionGroup();

for (const [name, start, combine] of [
  ['IMSUM', { re: 0, im: 0 }, (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im })],
  ['IMPRODUCT', ONE, times],
] as const) {
  lists.def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(inumber1, [inumber2], …)`,
    example: `=${name}("3+4i", "5-3i")`,
    category: 'engineering',
    call: (args) => {
      let result: Complex = start;
      for (const arg of args) {
        const read = gridOf(arg);
        if (!read.ok) {
          return read.error;
        }
        for (const value of flattenGrid(read.grid)) {
          if (isBlank(value)) {
            continue;
          }
          const z = complexOf(value);
          if (!isComplex(z)) {
            return z;
          }
          if (mixed(result, z)) {
            return VALUE_ERR;
          }
          result = { ...combine(result, z), unit: result.unit ?? z.unit };
        }
      }
      const text = format(result);
      return typeof text === 'string' ? textValue(text) : text;
    },
  });
}

export const COMPLEX_FUNCTIONS: readonly FunctionDef[] = [...defs, ...lists.defs];
