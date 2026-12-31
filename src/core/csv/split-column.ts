// SPDX-License-Identifier: MIT
/**
 * Splitting a column of a CSV file into several at a separator
 * (knowledge/domains/csv-preservation-guarantee.md): the first part of each
 * value stays where it is, and the others go into columns added next to it
 * (`column-change.ts`). The parts are the text as it stands between the
 * separators, spaces included.
 *
 * Nothing is divided that is not on the screen or cannot be read: rows a
 * filter hides, notes above the table and values with bytes the encoding has
 * no characters for keep the whole value in the first column.
 */
import { asPart, type PacedWork } from '../paced-work';
import { changeColumns, tableWidth } from './column-change';
import type { LosslessDocument } from './lossless-document';
import { readableValue } from './readable-value';

/** At most this many columns come of one. */
export const MAX_SPLIT_COLUMNS = 100;

/** The separator that stands for a line break of any kind. */
export const LINE_BREAK = '\n';

/** The separators a value is most often divided at, the likelier ones first where a value has several. */
export const SEPARATORS: readonly string[] = [
  ',',
  ';',
  LINE_BREAK,
  '\t',
  '|',
  '、',
  '/',
  ':',
  '-',
  '\u3000',
  ' ',
];

export interface SplitOptions {
  /** The column to divide, from 0. */
  column: number;
  /** The text to divide at, never empty; {@link LINE_BREAK} for any line break. */
  separator: string;
  /** Whether several separators in a row count as one. */
  mergeRuns: boolean;
  /** At most this many columns come of it, 2 or more; the last one holds all that is left. */
  most: number;
  /** Whether the first row of the table holds headings, which name the new columns and are not divided. */
  headerRow: boolean;
}

/** A value and what it divides into. */
interface SplitSample {
  /** The row it is in, from 0. */
  row: number;
  value: string;
  parts: string[];
}

export interface SplitOutline {
  /** How many values divide. */
  rows: number;
  /** How many columns come of the one, 1 when no value divides. */
  columns: number;
  /** How many values stay whole because they cannot be read. */
  undecodable: number;
  /** The first values that divide. */
  samples: SplitSample[];
}

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 4096;

const SAMPLES = 5;

type Divide = (value: string) => string[];

/** Rows looked at to tell what a column can be split at. */
const GUESS_ROWS = 200;

/** The separator that is in the most of the first values of column `column`, or the first one when none is. */
export function likelySeparator(doc: LosslessDocument, column: number): string {
  const top = doc.leadingNoteRows + 1;
  const values: string[] = [];
  for (let row = top; row < Math.min(doc.rowCount, top + GUESS_ROWS); row++) {
    values.push(doc.getValue(row, column));
  }
  const counts = SEPARATORS.map((separator) => values.filter((value) => value.includes(separator)).length);
  return SEPARATORS[counts.indexOf(Math.max(...counts))];
}

/** What divides a value as `options` says: into one part when the separator is not in it. */
function divider({ separator, mergeRuns, most }: SplitOptions): Divide {
  const one = separator === LINE_BREAK ? '\\r\\n|\\r|\\n' : separator.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const pattern = new RegExp(mergeRuns ? `(?:${one})+` : one, 'g');
  const last = Math.min(most, MAX_SPLIT_COLUMNS) - 1;
  return (value) => {
    const parts: string[] = [];
    let from = 0;
    pattern.lastIndex = 0;
    for (let found = pattern.exec(value); found && parts.length < last; found = pattern.exec(value)) {
      parts.push(value.slice(from, found.index));
      from = pattern.lastIndex;
    }
    parts.push(value.slice(from));
    return parts;
  };
}

/** The first row below the headings, or the row they would be in when there are none. */
const firstRow = (doc: LosslessDocument, { headerRow }: SplitOptions): number =>
  doc.leadingNoteRows + (headerRow ? 1 : 0);

/** What splitting the column of `doc` as `options` says would do; rows in `hidden` stay whole. */
export function* outlineSplit(
  doc: LosslessDocument,
  options: SplitOptions,
  hidden: ReadonlySet<number> | null,
): PacedWork<SplitOutline> {
  const divide = divider(options);
  const outline: SplitOutline = { rows: 0, columns: 1, undecodable: 0, samples: [] };
  for (let row = firstRow(doc, options); row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield row / doc.rowCount;
    }
    if (hidden?.has(row)) {
      continue;
    }
    const value = readableValue(doc, row, options.column);
    if (value === null) {
      outline.undecodable += 1;
      continue;
    }
    const parts = divide(value);
    if (parts.length === 1) {
      continue;
    }
    outline.rows += 1;
    outline.columns = Math.max(outline.columns, parts.length);
    if (outline.samples.length < SAMPLES) {
      outline.samples.push({ row, value, parts });
    }
  }
  return outline;
}

/** Headings for `count` columns that come of the one called `heading`, none of them in `taken`; empty when it has none. */
export function splitHeadings(heading: string, count: number, taken: ReadonlySet<string>): string[] {
  const used = new Set(taken);
  let next = 2;
  return Array.from({ length: count }, () => {
    if (heading === '') {
      return '';
    }
    while (used.has(`${heading} ${next}`)) {
      next += 1;
    }
    const name = `${heading} ${next}`;
    used.add(name);
    return name;
  });
}

/** The headings in row `row` of `doc`. */
function headingsIn(doc: LosslessDocument, row: number): string[] {
  return Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getValue(row, col));
}

/**
 * `doc` with its column split as `options` says; `doc` stays as it is. Null
 * when no value divides, or the columns of the file cannot be changed
 * (`changeColumns`).
 */
export function* splitColumn(
  doc: LosslessDocument,
  options: SplitOptions,
  hidden: ReadonlySet<number> | null,
): PacedWork<LosslessDocument | null> {
  const { column } = options;
  if (column < 0 || column >= tableWidth(doc)) {
    return null;
  }
  const { columns } = yield* asPart(outlineSplit(doc, options, hidden), 0, 0.2);
  if (columns < 2) {
    return null;
  }
  const divide = divider(options);
  const top = firstRow(doc, options);
  const headings = options.headerRow
    ? splitHeadings(doc.getValue(top - 1, column), columns - 1, new Set(headingsIn(doc, top - 1)))
    : [];
  /** What `row` divides into, or null when it stays whole. */
  const partsOf = (row: number): string[] | null => {
    if (row < top || hidden?.has(row)) {
      return null;
    }
    const value = readableValue(doc, row, column);
    const parts = value === null ? [] : divide(value);
    return parts.length > 1 ? parts : null;
  };
  let last: { row: number; parts: string[] | null } = { row: -1, parts: null };
  const fill = (row: number, n: number): string => {
    if (options.headerRow && row === top - 1) {
      return headings[n];
    }
    if (last.row !== row) {
      last = { row, parts: partsOf(row) };
    }
    return last.parts?.[n + 1] ?? '';
  };
  const change = { kind: 'add', at: column + 1, count: columns - 1, fill } as const;
  const after = yield* asPart(changeColumns(doc, change), 0.2, 0.9);
  if (after === null) {
    return null;
  }
  for (let row = top; row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield 0.9 + (0.1 * row) / doc.rowCount;
    }
    const parts = partsOf(row);
    if (parts) {
      after.setValue(row, column, parts[0]);
    }
  }
  return after;
}
