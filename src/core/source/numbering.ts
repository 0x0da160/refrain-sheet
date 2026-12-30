// SPDX-License-Identifier: MIT
/**
 * Edit > Lines > Insert Numbers…: the texts that go in at several places, each
 * the one before it with its last number counted on. `001` keeps its zeros,
 * and what stands around the number stays: `No.9)` is followed by `No.10)`.
 */

/** The last number of a text. A minus is part of it only where it can be no hyphen. */
const LAST_NUMBER = /(?:(?<=^|\s)-)?(?:[0-9]+|[０-９]+)(?=[^0-9０-９]*$)/;

const FULL_WIDTH_ZERO = '０'.charCodeAt(0) - '0'.charCodeAt(0);
const toHalf = (digits: string): string =>
  digits.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - FULL_WIDTH_ZERO));
const toFull = (digits: string): string =>
  digits.replace(/[0-9]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + FULL_WIDTH_ZERO));

/** `count` texts, from `first` on, whose number grows by `step`; null when `first` has no number. */
export function numbersFrom(first: string, step: number, count: number): string[] | null {
  const found = LAST_NUMBER.exec(first);
  if (!found) {
    return null;
  }
  const [number] = found;
  const digits = toHalf(number.replace('-', ''));
  const full = digits !== number.replace('-', '');
  const width = digits.startsWith('0') ? digits.length : 0;
  const start = BigInt(digits) * (number.startsWith('-') ? -1n : 1n);
  const head = first.slice(0, found.index);
  const tail = first.slice(found.index + number.length);
  return Array.from({ length: count }, (_, i) => {
    const value = start + BigInt(step) * BigInt(i);
    const text = String(value < 0n ? -value : value).padStart(width, '0');
    return `${head}${value < 0n ? '-' : ''}${full ? toFull(text) : text}${tail}`;
  });
}
