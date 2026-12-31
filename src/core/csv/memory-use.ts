// SPDX-License-Identifier: MIT
import { detectDelimiter } from './byte-csv-parser';
import { getCsvEngine } from './engine';

/** How much of a file is looked at to know how many records and fields all of it has. */
const SAMPLE_BYTES = 2 * 1024 * 1024;

/** What the app takes with no large file open. */
const APP_BYTES = 250 * 1024 * 1024;

/** How much more was measured than what is counted here: 1.17 to 1.19 times it for files of 92 to 526 MB. */
const NOT_YET_FREED = 1.2;

/**
 * About how much memory it takes to open the CSV file `bytes`, change it and
 * save it: the file as it was and as it is saved, and the index of its records
 * and fields (`table-index.ts`), which is larger than the file itself when the
 * values are short.
 */
export function memoryToOpen(bytes: Uint8Array): number {
  const sample = bytes.subarray(0, SAMPLE_BYTES);
  const { records, fields } = getCsvEngine().parseIndex(sample, detectDelimiter(sample), false);
  const indexPerByte = (records.byteLength + fields.byteLength) / Math.max(1, sample.length);
  return NOT_YET_FREED * (APP_BYTES + bytes.length * (2 + indexPerByte));
}
