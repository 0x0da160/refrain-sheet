// SPDX-License-Identifier: MIT
/**
 * Splitting a CSV file into several (knowledge/domains/csv-preservation-guarantee.md):
 * by a number of rows, or by the values of a column, which puts the rows with
 * the very same value into one file. Every file starts like the whole one,
 * with its BOM, the notes above the table and the headings, and then has rows
 * of it byte for byte, in their order. Every row is in one of the files.
 */
import type { PacedWork } from '../paced-work';
import { fileOfRows, formOf, type MadeFile, type RowRun } from './file-of-rows';
import type { LosslessDocument } from './lossless-document';
import { readableValue } from './readable-value';

/** At most this many files come of one. */
export const MAX_FILE_PARTS = 1000;

/** The most characters of a value that a file name has: in UTF-8 it may have 255 bytes in all. */
const NAME_CHARS = 50;

export type FileSplit = {
  /** Whether the first row of the table holds headings, which every file starts with. */
  headerRow: boolean;
} & ({ by: 'rows'; rows: number } | { by: 'column'; column: number });

export interface FilePart {
  /** What tells its name from the ones of the other files. */
  label: string;
  /** How many rows it has, without notes and headings. */
  rows: number;
  /** Which ones: pairs of the first of some rows in a run, and the one after the last of them. */
  runs: number[];
}

/** The names of the files for rows whose value cannot be a name. */
export interface PartNames {
  /** For rows with nothing in the column. */
  empty: string;
  /** For rows whose value has bytes that stand for no character. */
  unreadable: string;
}

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 4096;

/** How many rows every file starts with: the notes above the table, and the headings. */
const headOf = (doc: LosslessDocument, { headerRow }: FileSplit): number =>
  doc.leadingNoteRows + (headerRow ? 1 : 0);

/** `value` as a part of a file name, without what a name cannot have; empty when nothing is left. */
function asFileName(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}\p{Cn}]/gu, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned).slice(0, NAME_CHARS).join('').trim();
}

/** `label`, with a number after it when `taken` has it already, as systems that take upper and lower case for the same see it. */
function uniqueLabel(label: string, taken: Set<string>): string {
  let unique = label;
  for (let n = 2; taken.has(unique.normalize('NFC').toLowerCase()); n++) {
    unique = `${label} (${n})`;
  }
  taken.add(unique.normalize('NFC').toLowerCase());
  return unique;
}

/** One part for every `size` rows. */
function partsByRows(first: number, rowCount: number, size: number): FilePart[] {
  const count = Math.ceil(Math.max(0, rowCount - first) / size);
  const digits = Math.max(2, String(count).length);
  return Array.from({ length: count }, (_, n) => {
    const from = first + n * size;
    const to = Math.min(rowCount, from + size);
    return { label: String(n + 1).padStart(digits, '0'), rows: to - from, runs: [from, to] };
  });
}

/**
 * The files that splitting `doc` as `split` says gives, in the order in which
 * their first rows come; null when they would be more than
 * {@link MAX_FILE_PARTS}. `doc` is as it was read, with no edits.
 */
export function* planFileSplit(
  doc: LosslessDocument,
  split: FileSplit,
  names: PartNames,
): PacedWork<FilePart[] | null> {
  const first = headOf(doc, split);
  if (split.by === 'rows') {
    return Math.ceil((doc.rowCount - first) / split.rows) > MAX_FILE_PARTS
      ? null
      : partsByRows(first, doc.rowCount, split.rows);
  }
  const parts = new Map<string | null, FilePart>();
  const taken = new Set<string>();
  for (let row = first; row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield row / doc.rowCount;
    }
    const value = readableValue(doc, row, split.column);
    let part = parts.get(value);
    if (!part) {
      if (parts.size === MAX_FILE_PARTS) {
        return null;
      }
      const label = value === null ? names.unreadable : asFileName(value) || names.empty;
      part = { label: uniqueLabel(label, taken), rows: 0, runs: [] };
      parts.set(value, part);
    }
    part.rows += 1;
    if (part.runs[part.runs.length - 1] === row) {
      part.runs[part.runs.length - 1] = row + 1;
    } else {
      part.runs.push(row, row + 1);
    }
  }
  return [...parts.values()];
}

/** The file for `part` of `doc`, or null when it would not be read as the same rows (`fileOfRows`). */
export function* filePart(
  doc: LosslessDocument,
  split: FileSplit,
  { runs }: FilePart,
): PacedWork<MadeFile | null> {
  const rows: RowRun[] = [{ doc, from: 0, to: headOf(doc, split) }];
  for (let n = 0; n < runs.length; n += 2) {
    rows.push({ doc, from: runs[n], to: runs[n + 1] });
  }
  return yield* fileOfRows(formOf(doc), rows);
}
