// SPDX-License-Identifier: MIT
/**
 * Numbers written in another base, as Roman numerals, and as bits.
 */
import type { FormulaValue } from '../value';
import type { FunctionDef } from './contract';
import { NUM_ERR, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

// ----- Binary, octal, decimal and hexadecimal -----

/** The most digits a number has in these functions: past half of what they hold it is below 0. */
const MOST_DIGITS = 10;

/** The value of a text in a base, the upper half of the ten-digit ones being negative; null when it is not one. */
function fromDigits(text: string, base: number): number | null {
  if (text.length > MOST_DIGITS || !isInBase(text, base)) {
    return null;
  }
  const value = text === '' ? 0 : Number.parseInt(text, base);
  const all = base ** MOST_DIGITS;
  return value >= all / 2 ? value - all : value;
}

/** Whether a text has only digits of a base, in either case. */
function isInBase(text: string, base: number): boolean {
  return [...text].every((digit) => /^[0-9a-z]$/i.test(digit) && Number.parseInt(digit, 36) < base);
}

/** A whole number in a base, at least `places` long; below 0 it has all ten digits. */
function toDigits(value: number, base: number, places: number | undefined): string | FormulaValue {
  const all = base ** MOST_DIGITS;
  if (value < -all / 2 || value >= all / 2) {
    return NUM_ERR;
  }
  const digits = (value < 0 ? value + all : value).toString(base).toUpperCase();
  const width = Math.trunc(places ?? digits.length);
  if (width < 1 || width > MOST_DIGITS) {
    return NUM_ERR;
  }
  return value < 0 ? digits : digits.length > width ? NUM_ERR : digits.padStart(width, '0');
}

const BASES = [
  ['BIN', 2, '1100'],
  ['OCT', 8, '17'],
  ['HEX', 16, 'FF'],
] as const;

for (const [from, base, example] of BASES) {
  def({
    name: `${from}2DEC`,
    signature: `${from}2DEC(number)`,
    example: `=${from}2DEC("${example}")`,
    category: 'engineering',
    takes: ['text'],
    apply: (text) => fromDigits(text, base) ?? NUM_ERR,
  });
  def({
    name: `DEC2${from}`,
    signature: `DEC2${from}(number, [places])`,
    example: `=DEC2${from}(12, 4)`,
    category: 'engineering',
    takes: ['number', 'number?'],
    apply: (value, places) => toDigits(Math.trunc(value), base, places),
  });
  for (const [to, other] of BASES) {
    if (to !== from) {
      def({
        name: `${from}2${to}`,
        signature: `${from}2${to}(number, [places])`,
        example: `=${from}2${to}("${example}")`,
        category: 'engineering',
        takes: ['text', 'number?'],
        apply: (text, places) => {
          const value = fromDigits(text, base);
          return value === null ? NUM_ERR : toDigits(value, other, places);
        },
      });
    }
  }
}

const isBase = (radix: number): boolean => radix >= 2 && radix <= 36;

def({
  name: 'BASE',
  signature: 'BASE(number, radix, [min_length])',
  example: '=BASE(255, 16, 4)',
  category: 'math',
  takes: ['number', 'number', 'number?'],
  apply: (value, radix, length = 0) => {
    const [number, base, width] = [Math.trunc(value), Math.trunc(radix), Math.trunc(length)];
    return number < 0 || number >= 2 ** 53 || !isBase(base) || width < 0 || width > 255
      ? NUM_ERR
      : number.toString(base).toUpperCase().padStart(width, '0');
  },
});

def({
  name: 'DECIMAL',
  signature: 'DECIMAL(text, radix)',
  example: '=DECIMAL("FF", 16)',
  category: 'math',
  takes: ['text', 'number'],
  apply: (text, radix) => {
    const base = Math.trunc(radix);
    const digits = text.trim();
    if (!isBase(base) || digits.length > 255 || !isInBase(digits, base)) {
      return NUM_ERR;
    }
    return digits === '' ? 0 : Number.parseInt(digits, base);
  },
});

// ----- Roman numerals -----

const ROMAN_LETTERS = 'MDCLXVI';
const ROMAN_VALUES = [1000, 500, 100, 50, 10, 5, 1];

def({
  name: 'ROMAN',
  signature: 'ROMAN(number, [form])',
  example: '=ROMAN(2026)',
  category: 'math',
  takes: ['number', 'value?'],
  apply: (value, form) => {
    const number = Math.trunc(value);
    const short = shortness(form);
    return number < 0 || number > 3999 || typeof short !== 'number' ? VALUE_ERR : roman(number, short);
  },
});

/** How far a numeral may be shortened, 0 to 4: `TRUE` is not at all, and `FALSE` as far as it goes. */
function shortness(form: FormulaValue | undefined): number | null {
  switch (form?.type) {
    case undefined:
    case 'empty':
      return 0;
    case 'boolean':
      return form.value ? 0 : 4;
    case 'number':
      return form.value >= 0 && form.value < 5 ? Math.trunc(form.value) : null;
    default:
      return null;
  }
}

/**
 * A 4 or a 9 is a letter before a larger one: `IX`. A shortened numeral takes
 * a smaller letter from further up, as long as the rest stays above 0: 499 is
 * `CDXCIX`, then `LDVLIV`, `XDIX`, `VDIV` and `ID`.
 */
function roman(number: number, short: number): string {
  let rest = number;
  let text = '';
  for (let place = 0; place < ROMAN_VALUES.length; place += 2) {
    const digit = Math.floor(rest / ROMAN_VALUES[place]);
    if (digit % 5 !== 4) {
      text += (digit > 4 ? ROMAN_LETTERS[place - 1] : '') + ROMAN_LETTERS[place].repeat(digit % 5);
      rest %= ROMAN_VALUES[place];
      continue;
    }
    const larger = digit === 4 ? place - 1 : place - 2;
    let smaller = place;
    for (let step = 0; step < short && smaller < ROMAN_VALUES.length - 1; step++) {
      if (ROMAN_VALUES[larger] - ROMAN_VALUES[smaller + 1] > rest) {
        break;
      }
      smaller += 1;
    }
    text += ROMAN_LETTERS[smaller] + ROMAN_LETTERS[larger];
    rest += ROMAN_VALUES[smaller] - ROMAN_VALUES[larger];
  }
  return text;
}

def({
  name: 'ARABIC',
  signature: 'ARABIC(text)',
  example: '=ARABIC("MMXXVI")',
  category: 'math',
  takes: ['text'],
  apply: (text) => {
    const [, sign, letters] = /^\s*(-?)([MDCLXVI]*)\s*$/i.exec(text) ?? [];
    if (letters === undefined || letters.length > 255) {
      return VALUE_ERR;
    }
    const values = [...letters.toUpperCase()].map((letter) => ROMAN_VALUES[ROMAN_LETTERS.indexOf(letter)]);
    // A letter before a larger one is taken away.
    const total = values.reduce((sum, value, i) => sum + (value < (values[i + 1] ?? 0) ? -value : value), 0);
    return sign ? -total : total;
  },
});

// ----- Bits -----

/** A number whose bits can be used: whole, and of at most 48 of them. */
const hasBits = (value: number): boolean => Number.isInteger(value) && value >= 0 && value < 2 ** 48;

for (const [name, combine] of [
  ['BITAND', (a: bigint, b: bigint) => a & b],
  ['BITOR', (a: bigint, b: bigint) => a | b],
  ['BITXOR', (a: bigint, b: bigint) => a ^ b],
] as const) {
  def({
    name,
    signature: `${name}(number1, number2)`,
    example: `=${name}(13, 25)`,
    category: 'engineering',
    takes: ['number', 'number'],
    apply: (a, b) => (hasBits(a) && hasBits(b) ? Number(combine(BigInt(a), BigInt(b))) : NUM_ERR),
  });
}

for (const [name, direction] of [
  ['BITLSHIFT', 1],
  ['BITRSHIFT', -1],
] as const) {
  def({
    name,
    signature: `${name}(number, shift_amount)`,
    example: `=${name}(4, 2)`,
    category: 'engineering',
    takes: ['number', 'number'],
    apply: (value, amount) => {
      const shift = Math.trunc(amount) * direction;
      const shifted = Math.floor(value * 2 ** shift);
      return !hasBits(value) || Math.abs(shift) > 53 || shifted >= 2 ** 48 ? NUM_ERR : shifted;
    },
  });
}

export const NUMERAL_FUNCTIONS: readonly FunctionDef[] = defs;
