// SPDX-License-Identifier: MIT
/**
 * Adding columns of another CSV file to a table, looked up by a column both
 * have, such as an id (knowledge/domains/csv-preservation-guarantee.md): a
 * row gets the values of the first row of the other file with the very same
 * key. The columns go to the right end of the table (`column-change.ts`), so
 * every other byte stays.
 *
 * Keys match only when they are the same text, spaces, case and leading
 * zeros included: joining the values of the wrong row is worse than joining
 * none. An empty key, and one that cannot be read, matches nothing.
 */
import type { PacedWork } from '../paced-work';
import { changeColumns, tableWidth } from './column-change';
import type { LosslessDocument } from './lossless-document';
import { readableValue } from './readable-value';

export interface LookupOptions {
  /** The column with the keys in the table, from 0. */
  key: number;
  /** The one in the other file. */
  otherKey: number;
  /** The columns of the other file to add, in the order they are added. */
  columns: readonly number[];
  /** Whether the first row of both tables holds headings. */
  headerRow: boolean;
}

/** A row and the key in it. */
export interface KeyInRow {
  /** From 0. */
  row: number;
  key: string;
}

export interface LookupOutline {
  /** How many rows the table has, without the headings. */
  rows: number;
  /** How many of them the other file has a row for. */
  matched: number;
  /** The first of the other ones that have a key at all. */
  unmatched: KeyInRow[];
  /** How many have no key, or one that cannot be read. */
  withoutKey: number;
  /** How many keys of the table are in several rows of the other file, whose first one is taken. */
  repeated: number;
  /** The first of them, with the second row of the other file each is in. */
  repeats: KeyInRow[];
  /** How many of the values to add cannot be read; their cells stay empty. */
  undecodable: number;
}

/** The rows of the other file by their key. */
export interface LookupTable {
  doc: LosslessDocument;
  /** The first row of each key. */
  rows: ReadonlyMap<string, number>;
  /** The second row of each key that is in several. */
  repeats: ReadonlyMap<string, number>;
}

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 4096;

const EXAMPLES = 5;

/** The first row of the table of `doc` below its headings. */
const firstRow = (doc: LosslessDocument, headerRow: boolean): number =>
  doc.leadingNoteRows + (headerRow ? 1 : 0);

/** The key in row `row`, or null when it has none that can be looked up. */
const keyAt = (doc: LosslessDocument, row: number, col: number): string | null =>
  readableValue(doc, row, col) || null;

/** The rows of `doc` by the key in column `key`, to look them up. */
export function* lookupTable(
  doc: LosslessDocument,
  { otherKey, headerRow }: Pick<LookupOptions, 'otherKey' | 'headerRow'>,
): PacedWork<LookupTable> {
  const rows = new Map<string, number>();
  const repeats = new Map<string, number>();
  for (let row = firstRow(doc, headerRow); row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield row / doc.rowCount;
    }
    const key = keyAt(doc, row, otherKey);
    if (key === null) {
      continue;
    }
    if (!rows.has(key)) {
      rows.set(key, row);
    } else if (!repeats.has(key)) {
      repeats.set(key, row);
    }
  }
  return { doc, rows, repeats };
}

/** What adding the columns `options` names from `other` to `doc` would do. */
export function* outlineLookup(
  doc: LosslessDocument,
  other: LookupTable,
  { key: keyColumn, columns, headerRow }: LookupOptions,
): PacedWork<LookupOutline> {
  const top = firstRow(doc, headerRow);
  const outline: LookupOutline = {
    rows: Math.max(0, doc.rowCount - top),
    matched: 0,
    unmatched: [],
    withoutKey: 0,
    repeated: 0,
    repeats: [],
    undecodable: 0,
  };
  const seen = new Set<string>();
  for (let row = top; row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield row / doc.rowCount;
    }
    const key = keyAt(doc, row, keyColumn);
    if (key === null) {
      outline.withoutKey += 1;
      continue;
    }
    const from = other.rows.get(key);
    if (from === undefined) {
      if (outline.unmatched.length < EXAMPLES) {
        outline.unmatched.push({ row, key });
      }
      continue;
    }
    outline.matched += 1;
    if (!other.doc.index.isClean) {
      outline.undecodable += columns.filter((col) => readableValue(other.doc, from, col) === null).length;
    }
    const second = other.repeats.get(key);
    if (second !== undefined && !seen.has(key)) {
      seen.add(key);
      outline.repeated += 1;
      if (outline.repeats.length < EXAMPLES) {
        outline.repeats.push({ row: second, key });
      }
    }
  }
  return outline;
}

/**
 * `doc` with the columns `options` names added from `other`; `doc` stays as
 * it is. Null when its columns cannot be changed (`changeColumns`).
 */
export function* addLookedUpColumns(
  doc: LosslessDocument,
  other: LookupTable,
  { key: keyColumn, columns, headerRow }: LookupOptions,
): PacedWork<LosslessDocument | null> {
  const top = firstRow(doc, headerRow);
  const otherHeadings = other.doc.leadingNoteRows;
  let last: { row: number; from: number | undefined } = { row: -1, from: undefined };
  const fill = (row: number, n: number): string => {
    if (last.row !== row) {
      const key = row < top ? null : keyAt(doc, row, keyColumn);
      const isHeadings = headerRow && row === top - 1;
      last = { row, from: isHeadings ? otherHeadings : key === null ? undefined : other.rows.get(key) };
    }
    return last.from === undefined ? '' : (readableValue(other.doc, last.from, columns[n]) ?? '');
  };
  return yield* changeColumns(doc, { kind: 'add', at: tableWidth(doc), count: columns.length, fill });
}
