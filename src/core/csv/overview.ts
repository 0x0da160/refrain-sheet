// SPDX-License-Identifier: MIT
/**
 * What one look through a whole CSV file finds, for File > Check Before
 * Sending…: the characters and the values that other systems may not take as
 * they are, and the rows that repeat an earlier one. Each is what the tool it
 * leads to finds, so the numbers there are the same. Read-only.
 */
import { asPart, type PacedWork } from '../paced-work';
import { CharCheckScan, type CharCheckResult } from './char-check';
import type { LosslessDocument } from './lossless-document';
import { DuplicateRowFinder } from './row-dedupe';
import { findValueChanges, type ValueChanges } from './value-changes';

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 512;

export interface CsvOverview {
  /** The characters that may not be saved or taken in cleanly, checked for the encoding the file is in. */
  characters: CharCheckResult;
  /** The values that a spreadsheet reads as something else. */
  values: ValueChanges;
  /** How many rows hold the same values as an earlier one. */
  duplicates: number;
}

/** Look through all of `doc`. Only rows from `firstRow` on, which those above name or describe, can repeat one another. */
export function* lookThroughCsv(doc: LosslessDocument, firstRow: number): PacedWork<CsvOverview> {
  const values = yield* asPart(findValueChanges(doc), 0, 0.4);
  const scan = new CharCheckScan(doc, doc.encoding);
  const columns = Array.from({ length: doc.columnCount }, (_, col) => col);
  const rows = columns.length > 0 ? new DuplicateRowFinder(doc, columns) : null;
  for (let row = 0; row < doc.rowCount; row++) {
    if (row % PAUSE_ROWS === PAUSE_ROWS - 1) {
      yield 0.4 + (0.6 * row) / doc.rowCount;
    }
    scan.scanRow(row);
    if (row >= firstRow) {
      rows?.add(row);
    }
  }
  return { characters: scan.result(), values, duplicates: rows?.result.duplicates.length ?? 0 };
}
