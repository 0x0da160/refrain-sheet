// SPDX-License-Identifier: MIT
/**
 * Check sheets kept on this device (knowledge/formats/csv-check-sheets.md,
 * decision 7), kept like saved steps (`saved-csv-steps.ts`): each under its
 * name, in `localStorage`, as the text of a check sheet file, so what is
 * kept here reads back through the same checks as a check sheet file
 * someone sends (`parseCsvCheckFile`). A stored one that no longer reads is
 * left out, not repaired. A check sheet is never written into a CSV file.
 *
 * From a `file://` URL, where every local HTML file shares this storage
 * (`storageSharedWithOtherLocalFiles`), they are kept in memory for the
 * session only: a check sheet holds headings and allowed values, which may
 * be private. A check sheet file is the durable copy.
 */
import { parseCsvCheckFile, serializeCsvCheckSheet, type CsvCheckSheet } from '../core/csv/check';
import {
  safeStorageGet,
  safeStorageRemove,
  safeStorageSet,
  storageSharedWithOtherLocalFiles,
} from './storage';

const KEY = 'refrain-csv-html.csvChecks';

/** The most check sheets kept on this device. */
export const SAVED_CSV_CHECKS_MAX = 50;

/** The session-only list, used instead of `localStorage` from a `file://` URL. */
let memoryList: string | null = null;
let purgedSharedStorage = false;

/** False when kept check sheets last only until the app is closed (opened from a `file://` URL). */
export function savedCsvChecksPersist(): boolean {
  return !storageSharedWithOtherLocalFiles();
}

function readRaw(): string | null {
  if (savedCsvChecksPersist()) {
    return safeStorageGet(KEY);
  }
  if (!purgedSharedStorage) {
    purgedSharedStorage = true;
    safeStorageRemove(KEY);
  }
  return memoryList;
}

function writeRaw(text: string): boolean {
  if (!savedCsvChecksPersist()) {
    memoryList = text;
    return true;
  }
  safeStorageSet(KEY, text);
  // A full or unavailable storage drops the write without a word: read it back.
  return safeStorageGet(KEY) === text;
}

/** The check sheets kept on this device, most recently kept first. */
export function getSavedCsvChecks(): CsvCheckSheet[] {
  const raw = readRaw();
  if (raw === null) {
    return [];
  }
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) {
    return [];
  }
  const sheets: CsvCheckSheet[] = [];
  for (const item of list) {
    const read = typeof item === 'string' ? parseCsvCheckFile(item) : null;
    if (read && 'sheet' in read && !sheets.some((sheet) => sheet.name === read.sheet.name)) {
      sheets.push(read.sheet);
    }
  }
  return sheets.slice(0, SAVED_CSV_CHECKS_MAX);
}

function writeSheets(sheets: CsvCheckSheet[]): boolean {
  return writeRaw(JSON.stringify(sheets.map(serializeCsvCheckSheet)));
}

/**
 * Keep `sheet` on this device, first in the list, replacing one of the same
 * name. `full`: the device already keeps the most and none has this name.
 * `failed`: the browser did not keep it (storage full or off).
 */
export function saveCsvCheck(sheet: CsvCheckSheet): 'saved' | 'replaced' | 'full' | 'failed' {
  const current = getSavedCsvChecks();
  const others = current.filter((kept) => kept.name !== sheet.name);
  const replacing = others.length < current.length;
  if (!replacing && current.length >= SAVED_CSV_CHECKS_MAX) {
    return 'full';
  }
  if (!writeSheets([sheet, ...others])) {
    return 'failed';
  }
  return replacing ? 'replaced' : 'saved';
}

/** Remove the check sheet named `name` from this device. False when the browser did not keep the change. */
export function deleteSavedCsvCheck(name: string): boolean {
  return writeSheets(getSavedCsvChecks().filter((sheet) => sheet.name !== name));
}
