// SPDX-License-Identifier: MIT
/**
 * The cells and ranges of a formula in plain notation, found without its
 * tokens. Inserting a row goes through every formula of a workbook, and most
 * of them have only cells, names, numbers, texts and operators. Whatever else
 * a formula has (whole columns, several worksheets, characters that are not
 * ASCII) is left to the tokenizer, which stays the one place that says what a
 * formula means.
 * `tests/core/formula/plain-refs.test.ts` compares the two.
 */
import { type CellRefEx, MAX_REF_COLUMN } from './refs';

/** A cell in a formula, from `start` up to `end`. */
export interface PlainRef extends CellRefEx {
  /** The worksheet written ahead of it. */
  sheet: string | null;
  /** Where the worksheet, if any, or the cell begins. */
  start: number;
  /** Where the cell begins. */
  cell: number;
  end: number;
  /** It begins a range, and the next one ends it. */
  ranges: boolean;
}

/** What a character is where neither a text nor a name goes on. */
const enum Is {
  other,
  letter,
  digit,
  dollar,
  dot,
  low,
  space,
  operator,
  quote,
  colon,
}
const KINDS: ReadonlyArray<readonly [RegExp, Is]> = [
  [/[A-Za-z]/, Is.letter],
  [/[0-9]/, Is.digit],
  [/\$/, Is.dollar],
  [/\./, Is.dot],
  [/_/, Is.low],
  [/[ \t\n\r]/, Is.space],
  [/[-+*/^%=&@<>(){},;]/, Is.operator],
  [/"/, Is.quote],
  [/:/, Is.colon],
];
const KIND = Uint8Array.from({ length: 128 }, (_, code) => {
  const ch = String.fromCharCode(code);
  return KINDS.find(([pattern]) => pattern.test(ch))?.[1] ?? Is.other;
});
const [ZERO, SMALL_A, OPEN, APOSTROPHE, BANG] = Array.from("0a('!", (ch) => ch.charCodeAt(0));

/** The references found last. They are written over by the next formula, which saves making them anew. */
const found: PlainRef[] = [];
const blank = (): PlainRef => ({
  row: 0,
  col: 0,
  absRow: false,
  absCol: false,
  sheet: null,
  start: 0,
  cell: 0,
  end: 0,
  ranges: false,
});

/**
 * The references of `src` as the first ones of `refs`, with how many there
 * are, or null for a formula that needs the tokenizer. Good until the next call.
 */
export function plainRefs(src: string): { refs: readonly PlainRef[]; count: number } | null {
  let count = 0;
  let ranging = false;
  let i = 1;
  while (i < src.length) {
    const kind: Is = KIND[src.charCodeAt(i)];
    if (kind === Is.space || (kind === Is.operator && !ranging)) {
      i += 1;
      continue;
    }
    if (kind === Is.letter || kind === Is.dollar || src.charCodeAt(i) === APOSTROPHE) {
      const ref = (found[count] ??= blank());
      i = readRef(src, i, ref, ranging);
      if (i === 0) return null;
      if (ref.end === 0) continue; // a name
      count += 1;
      ranging = ref.ranges;
      continue;
    }
    if (ranging || (kind !== Is.quote && kind !== Is.digit)) {
      return null;
    }
    // A quote inside a text is written twice, which reads as two texts here.
    i = kind === Is.quote ? src.indexOf('"', i + 1) + 1 : afterNumber(src, i);
    if (i === 0) return null;
  }
  return ranging ? null : { refs: found, count };
}

/** Whether a number or a name can end ahead of `i`. */
const endsAt = (src: string, i: number): boolean => i >= src.length || KIND[src.charCodeAt(i)] >= Is.space;

/** Where the number at `i` ends, or 0 when it goes on in some other way than with digits. */
function afterNumber(src: string, i: number): number {
  let end = i;
  while (KIND[src.charCodeAt(end)] === Is.digit) end++;
  if (KIND[src.charCodeAt(end)] === Is.dot) {
    do end++;
    while (KIND[src.charCodeAt(end)] === Is.digit);
  }
  return endsAt(src, end) ? end : 0;
}

/**
 * Read what begins at `i` into `ref`: a cell, with its worksheet if one is
 * named, or a name, which leaves an `end` of 0. `ranging` says that a range
 * ends here, which only a cell can do. Returns where to go on, or 0 when it is
 * neither.
 */
function readRef(src: string, i: number, ref: PlainRef, ranging: boolean): number {
  ref.start = i;
  ref.sheet = null;
  let at = readCell(src, i, ref);
  if (at === 0) {
    const name = src.charCodeAt(i) === APOSTROPHE ? afterQuoted(src, i) : afterName(src, i);
    if (ranging || name === 0) {
      return 0;
    }
    if (src.charCodeAt(name) !== BANG) {
      ref.end = 0;
      return src.charCodeAt(i) !== APOSTROPHE && endsAt(src, name) ? name : 0;
    }
    ref.sheet = src.charCodeAt(i) === APOSTROPHE ? src.slice(i + 1, name - 1) : src.slice(i, name);
    at = readCell(src, name + 1, ref);
    if (at === 0) {
      return 0;
    }
  }
  while (KIND[src.charCodeAt(at)] === Is.space) at++;
  ref.ranges = KIND[src.charCodeAt(at)] === Is.colon;
  if (src.charCodeAt(at) === OPEN || (ranging && ref.ranges)) {
    return 0; // a function that reads as a cell (`LOG10`), or a range of a range
  }
  return ref.ranges ? at + 1 : at;
}

/** Where the name of a worksheet in quotes ends, or 0 for several worksheets or one with a quote in its name. */
function afterQuoted(src: string, i: number): number {
  const end = src.indexOf("'", i + 1);
  return end > i + 1 && src.charCodeAt(end + 1) === BANG && !src.slice(i, end).includes(':') ? end + 1 : 0;
}

/** Where the name at `i` ends, or 0 when none begins there. */
function afterName(src: string, i: number): number {
  let end = i;
  for (;;) {
    const kind: Is = KIND[src.charCodeAt(end)];
    const inside = kind === Is.letter || kind === Is.digit || kind === Is.low;
    if (!inside && (kind !== Is.dot || KIND[src.charCodeAt(end + 1)] !== Is.letter)) {
      return end === i ? 0 : end;
    }
    end += 1;
  }
}

/** Read the cell that is written from `i` up to the end of the name there. Returns where it ends, or 0. */
function readCell(src: string, i: number, ref: PlainRef): number {
  let at = i;
  ref.cell = i;
  ref.absCol = KIND[src.charCodeAt(at)] === Is.dollar;
  if (ref.absCol) at += 1;
  const letters = at;
  let code = src.charCodeAt(at);
  let col = 0;
  while (KIND[code] === Is.letter) {
    col = col * 26 + (code | 32) - SMALL_A + 1;
    code = src.charCodeAt(++at);
  }
  if (at === letters || at > letters + 3 || col - 1 > MAX_REF_COLUMN) {
    return 0;
  }
  ref.absRow = KIND[code] === Is.dollar;
  if (ref.absRow) code = src.charCodeAt(++at);
  const digits = at;
  let row = 0;
  while (KIND[code] === Is.digit) {
    row = row * 10 + code - ZERO;
    code = src.charCodeAt(++at);
  }
  if (at === digits || at > digits + 7 || src.charCodeAt(digits) === ZERO || !endsAt(src, at)) {
    return 0;
  }
  ref.row = row - 1;
  ref.col = col - 1;
  ref.end = at;
  return at;
}
