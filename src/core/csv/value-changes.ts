// SPDX-License-Identifier: MIT
/**
 * Data > Check Values > Check Values Other Software Changes…: the values of a
 * CSV file that a spreadsheet reads as something else than the text they are
 * when it opens the file, so that saving it there writes them differently.
 * Read-only: it never changes the document.
 *
 * Six kinds, each value counted under the first that fits:
 *
 * - `leadingZero`: a number that starts with a zero (0123), which is lost.
 * - `longNumber`: a number of 12 digits or more, which is shown as 1.23E+11
 *   and written that way, or of more than 15, the rest of which become zeros.
 * - `exponent`: what reads as a number with an exponent (12E5).
 * - `date`: what reads as a date or a time and may become another one than was
 *   meant, or lose a part of it (1-2, 3/4, MAR1, 1/2/2024, 16:9).
 * - `sign`: what starts with = + - or @ and so reads as a formula, or loses
 *   its plus sign. A plain negative number is none of these.
 * - `fullDate`: a day with its four-digit year first (2026-11-01, 2024年1月2日),
 *   with hours and minutes at most. It is the same day everywhere; only how it
 *   is written may change (2026/11/1). Nearly every table with dates has them,
 *   so they are told apart from the values that are at risk.
 *
 * Quotation marks do not keep a value from it, so quoted values count too.
 * What nearly every table with numbers has is left out: 1.50, which becomes
 * 1.5, and 1,234.
 */
import type { PacedWork } from '../paced-work';
import type { LosslessDocument } from './lossless-document';

export type ValueChangeKind = 'leadingZero' | 'longNumber' | 'exponent' | 'date' | 'sign' | 'fullDate';

/** Every kind, in the order they are listed: the one that does no harm last. */
export const VALUE_CHANGE_KINDS: readonly ValueChangeKind[] = [
  'leadingZero',
  'longNumber',
  'exponent',
  'date',
  'sign',
  'fullDate',
];

/** The most cells that are listed at once. The counts cover every cell. */
export const MAX_VALUE_CHANGE_CELLS = 1000;

/** The longest text that is looked at: a longer one is no number, date or formula. */
const LONGEST = 200;

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 1024;

const LEADING_ZERO = /^[+-]?0\d+(\.\d*)?$/;
const NUMBER = /^[+-]?(\d+)(?:\.(\d*))?$/;
const EXPONENT = /^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/;
const NEGATIVE = /^-\s*[¥$€£\\]?\s*(\d[\d,]*(\.\d*)?|\.\d+)\s*%?$/;
/** Only signs, as in a cell that says there is nothing. */
const SIGNS = /^[-+=@\s]*$/;

const TWO_NUMBERS = /^(\d{1,4})[-/](\d{1,4})$/;
const THREE_NUMBERS = /^(\d{1,4})([-/])(\d{1,2})\2(\d{1,4})$/;
const TIME = /^\d{1,4}:[0-5]?\d(:[0-5]?\d(\.\d+)?)?(\s?[AaPp][Mm]?)?$/;
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const YEAR = '(?:\\d{2}|(?:19|20)\\d{2})';
const NAMED_MONTH = new RegExp(
  `^(?:${MONTH}[-/ ]?(?:\\d|${YEAR})(?:[-/, ]+${YEAR})?|\\d{1,2}[-/ ]?${MONTH}(?:[-/, ]*${YEAR})?)$`,
  'i',
);
const JAPANESE_DATE =
  /^(?:(?:明治|大正|昭和|平成|令和|[MTSHR])?(?:\d{1,4}|元)年\d{1,2}月(?:\d{1,2}日)?|\d{1,2}月\d{1,2}日)$/i;
const JAPANESE_TIME = /^\d{1,2}時\d{1,2}分(?:\d{1,2}秒)?$/;
/** What is the same day, hour and minute wherever it is read. Seconds are not: a date with a time is written without them. */
const FULL_DATE = /^\d{4}(?:([-/])\d{1,2}\1\d{1,2}|年\d{1,2}月\d{1,2}日)(?: \d{1,2}:\d{2})?$/;
/** R5.1.2 and H30/4/1: a year of an era. */
const ERA_DATE = /^[MTSHR]\d{1,2}([./-])(\d{1,2})\1(\d{1,2})$/i;

const isMonth = (digits: string): boolean => /^(0?[1-9]|1[0-2])$/.test(digits);
const isDay = (digits: string): boolean => /^(0?[1-9]|[12]\d|3[01])$/.test(digits);
const isYear = (digits: string): boolean => /^(\d{1,2}|19\d\d|[2-9]\d{3})$/.test(digits);

/** Whether `value` is like 1-2, 3/45 or 2024/5: a date, whichever way round a country writes it. */
function isDateOfTwo(value: string): boolean {
  const [, a, b] = TWO_NUMBERS.exec(value) ?? [];
  if (a === undefined) {
    return false;
  }
  return (
    (isMonth(a) && (isDay(b) || isYear(b))) || (isMonth(b) && (isDay(a) || (a.length === 4 && isYear(a))))
  );
}

function isDateOfThree(value: string): boolean {
  const [, a, , b, c] = THREE_NUMBERS.exec(value) ?? [];
  if (a === undefined) {
    return false;
  }
  return (
    (isYear(a) && isMonth(b) && isDay(c)) ||
    (isYear(c) && ((isMonth(a) && isDay(b)) || (isDay(a) && isMonth(b))))
  );
}

/** Whether `value` reads as a date, a time or both. */
function isDateOrTime(value: string): boolean {
  if ([TIME, NAMED_MONTH, JAPANESE_DATE, JAPANESE_TIME].some((form) => form.test(value))) {
    return true;
  }
  const era = ERA_DATE.exec(value);
  if (era) {
    return isMonth(era[2]) && isDay(era[3]);
  }
  const space = value.indexOf(' ');
  const [day, time] = space < 0 ? [value, null] : [value.slice(0, space), value.slice(space + 1)];
  return (time === null || TIME.test(time)) && (isDateOfTwo(day) || isDateOfThree(day));
}

/** What a spreadsheet would make of `text` when it opens a CSV file, or null when it stays as it is. */
export function valueChangeOf(text: string): ValueChangeKind | null {
  if (text === '' || text.length > LONGEST) {
    return null;
  }
  const value = text.trim();
  if (LEADING_ZERO.test(value)) {
    return 'leadingZero';
  }
  const number = NUMBER.exec(value);
  if (number) {
    const [, whole, decimals = ''] = number;
    if (whole.length >= 12 || whole.length + decimals.length > 15) {
      return 'longNumber';
    }
    return value.startsWith('+') ? 'sign' : null;
  }
  if (EXPONENT.test(value)) {
    return 'exponent';
  }
  if (isDateOrTime(value)) {
    return FULL_DATE.test(value) ? 'fullDate' : 'date';
  }
  return /^[=+\-@]/.test(value) && !SIGNS.test(value) && !NEGATIVE.test(value) ? 'sign' : null;
}

/** A cell whose value is of one of the kinds. */
export interface ValueChangeCell {
  row: number;
  col: number;
  kind: ValueChangeKind;
}

/** The cells of one kind in one column. */
interface Found {
  count: number;
  /** The rows of the first {@link MAX_VALUE_CHANGE_CELLS} of them. */
  rows: number[];
}

/** What a check of a whole file found. */
export class ValueChanges {
  /** By column, and then by kind. */
  private readonly found = new Map<number, Map<ValueChangeKind, Found>>();

  add(row: number, col: number, kind: ValueChangeKind): void {
    const kinds = this.found.get(col) ?? new Map<ValueChangeKind, Found>();
    this.found.set(col, kinds);
    const found = kinds.get(kind) ?? { count: 0, rows: [] };
    kinds.set(kind, found);
    found.count += 1;
    if (found.rows.length < MAX_VALUE_CHANGE_CELLS) {
      found.rows.push(row);
    }
  }

  /** The columns with such values, from the left. */
  columns(): number[] {
    return [...this.found.keys()].sort((a, b) => a - b);
  }

  /** How many cells there are of `kinds`, in the column `col` or, without one, in all of them. */
  count(kinds: readonly ValueChangeKind[], col: number | null): number {
    let count = 0;
    for (const { found } of this.chosen(kinds, col)) {
      count += found.count;
    }
    return count;
  }

  /** The first of those cells, row by row. */
  cells(kinds: readonly ValueChangeKind[], col: number | null): ValueChangeCell[] {
    return this.chosen(kinds, col)
      .flatMap(({ found, ...of }) => found.rows.map((row) => ({ row, ...of })))
      .sort((a, b) => a.row - b.row || a.col - b.col)
      .slice(0, MAX_VALUE_CHANGE_CELLS);
  }

  private chosen(
    kinds: readonly ValueChangeKind[],
    only: number | null,
  ): Array<{ col: number; kind: ValueChangeKind; found: Found }> {
    const columns = only === null ? this.columns() : [only];
    return columns.flatMap((col) =>
      kinds.flatMap((kind) => {
        const found = this.found.get(col)?.get(kind);
        return found ? [{ col, kind, found }] : [];
      }),
    );
  }
}

/** Every value of `doc` that is of one of the kinds, its headings and the notes above the table included. */
export function* findValueChanges(doc: LosslessDocument): PacedWork<ValueChanges> {
  const changes = new ValueChanges();
  for (let row = 0; row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield row / doc.rowCount;
    }
    const fields = doc.fieldCount(row);
    for (let col = 0; col < fields; col++) {
      const kind = valueChangeOf(doc.getValue(row, col));
      if (kind) {
        changes.add(row, col, kind);
      }
    }
  }
  return changes;
}
