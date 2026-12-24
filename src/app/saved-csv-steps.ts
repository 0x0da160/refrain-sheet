// SPDX-License-Identifier: MIT
/**
 * Saved steps kept on this device (knowledge/formats/csv-steps.md): each set
 * under its name, in `localStorage`, as the text of a steps file, so what is
 * kept here reads back through the same checks as a steps file someone sends
 * (`parseCsvStepsFile`). A stored set that no longer reads is left out, not
 * repaired. Steps are never written into a CSV file or an RSF workbook.
 *
 * From a `file://` URL, where every local HTML file shares this storage
 * (`storageSharedWithOtherLocalFiles`), the sets are kept in memory for the
 * session only, as the SQL dialog's saved queries are: steps hold headings
 * and search text, which may be private. A steps file is the durable copy.
 */
import type { CsvSteps } from '../core/csv/steps';
import { parseCsvStepsFile, serializeCsvSteps } from '../core/csv/steps-file';
import {
  safeStorageGet,
  safeStorageRemove,
  safeStorageSet,
  storageSharedWithOtherLocalFiles,
} from './storage';

const KEY = 'refrain-csv-html.csvSteps';

/** The most sets kept on this device. */
export const SAVED_CSV_STEPS_MAX = 50;

/** The session-only list, used instead of `localStorage` from a `file://` URL. */
let memoryList: string | null = null;
let purgedSharedStorage = false;

/** False when saved steps last only until the app is closed (opened from a `file://` URL). */
export function savedCsvStepsPersist(): boolean {
  return !storageSharedWithOtherLocalFiles();
}

function readRaw(): string | null {
  if (savedCsvStepsPersist()) {
    return safeStorageGet(KEY);
  }
  if (!purgedSharedStorage) {
    purgedSharedStorage = true;
    safeStorageRemove(KEY);
  }
  return memoryList;
}

function writeRaw(text: string): boolean {
  if (!savedCsvStepsPersist()) {
    memoryList = text;
    return true;
  }
  safeStorageSet(KEY, text);
  // A full or unavailable storage drops the write without a word: read it back.
  return safeStorageGet(KEY) === text;
}

/** The sets saved on this device, most recently saved first. */
export function getSavedCsvSteps(): CsvSteps[] {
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
  const sets: CsvSteps[] = [];
  for (const item of list) {
    const read = typeof item === 'string' ? parseCsvStepsFile(item) : null;
    if (read && 'steps' in read && !sets.some((set) => set.name === read.steps.name)) {
      sets.push(read.steps);
    }
  }
  return sets.slice(0, SAVED_CSV_STEPS_MAX);
}

function writeSets(sets: CsvSteps[]): boolean {
  return writeRaw(JSON.stringify(sets.map(serializeCsvSteps)));
}

/**
 * Keep `steps` on this device, first in the list, replacing a set of the
 * same name. `full`: the device already keeps the most sets and none has
 * this name. `failed`: the browser did not keep it (storage full or off).
 */
export function saveCsvSteps(steps: CsvSteps): 'saved' | 'replaced' | 'full' | 'failed' {
  const current = getSavedCsvSteps();
  const others = current.filter((set) => set.name !== steps.name);
  const replacing = others.length < current.length;
  if (!replacing && current.length >= SAVED_CSV_STEPS_MAX) {
    return 'full';
  }
  if (!writeSets([steps, ...others])) {
    return 'failed';
  }
  return replacing ? 'replaced' : 'saved';
}

/** Remove the set named `name` from this device. False when the browser did not keep the change. */
export function deleteSavedCsvSteps(name: string): boolean {
  return writeSets(getSavedCsvSteps().filter((set) => set.name !== name));
}
