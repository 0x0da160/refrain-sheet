// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Check sheets kept on this device (`src/app/saved-csv-checks.ts`): stored
 * as check sheet file text and read back through the file's own checks, one
 * per name, at most `SAVED_CSV_CHECKS_MAX`, and a write the browser drops
 * is reported rather than taken as kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteSavedCsvCheck,
  getSavedCsvChecks,
  SAVED_CSV_CHECKS_MAX,
  saveCsvCheck,
  savedCsvChecksPersist,
} from '../../src/app/saved-csv-checks';
import { serializeCsvCheckSheet, type CsvCheckSheet } from '../../src/core/csv/check';

const KEY = 'refrain-csv-html.csvChecks';

const sheet = (name: string, maxChars = 10): CsvCheckSheet => ({
  name,
  headerRow: true,
  file: { encoding: 'shift_jis' },
  columns: [{ column: { heading: 'name' }, required: true, unique: false, maxChars }],
});

describe('check sheets kept on this device', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps them most recently kept first, and replaces one of the same name', () => {
    expect(getSavedCsvChecks()).toEqual([]);
    expect(saveCsvCheck(sheet('A'))).toBe('saved');
    expect(saveCsvCheck(sheet('B'))).toBe('saved');
    expect(getSavedCsvChecks().map((kept) => kept.name)).toEqual(['B', 'A']);
    expect(saveCsvCheck(sheet('A', 20))).toBe('replaced');
    expect(getSavedCsvChecks()).toEqual([sheet('A', 20), sheet('B')]);
    expect(savedCsvChecksPersist()).toBe(true);
  });

  it('deletes one by name', () => {
    saveCsvCheck(sheet('A'));
    saveCsvCheck(sheet('B'));
    expect(deleteSavedCsvCheck('A')).toBe(true);
    expect(getSavedCsvChecks().map((kept) => kept.name)).toEqual(['B']);
  });

  it('refuses a new name once the device keeps the most, but still replaces one', () => {
    for (let i = 0; i < SAVED_CSV_CHECKS_MAX; i++) {
      expect(saveCsvCheck(sheet(`sheet ${i}`))).toBe('saved');
    }
    expect(saveCsvCheck(sheet('one more'))).toBe('full');
    expect(saveCsvCheck(sheet('sheet 3', 5))).toBe('replaced');
    expect(getSavedCsvChecks()).toHaveLength(SAVED_CSV_CHECKS_MAX);
  });

  it('leaves out stored entries that do not read as check sheet files', () => {
    const tampered = serializeCsvCheckSheet(sheet('bad')).replace('"maxChars": 10', '"maxChars": -1');
    localStorage.setItem(KEY, JSON.stringify([serializeCsvCheckSheet(sheet('ok')), tampered, 42, '{}']));
    expect(getSavedCsvChecks()).toEqual([sheet('ok')]);
    localStorage.setItem(KEY, '{"not": "a list"}');
    expect(getSavedCsvChecks()).toEqual([]);
    localStorage.setItem(KEY, 'not json');
    expect(getSavedCsvChecks()).toEqual([]);
  });

  it('reports a write the browser did not keep', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveCsvCheck(sheet('A'))).toBe('failed');
    expect(getSavedCsvChecks()).toEqual([]);
  });

  it('keeps them in memory only, and clears what was stored, when the app runs from a file:// URL', () => {
    localStorage.setItem(KEY, JSON.stringify([serializeCsvCheckSheet(sheet('stored'))]));
    vi.stubGlobal('location', { protocol: 'file:' });
    expect(savedCsvChecksPersist()).toBe(false);
    expect(getSavedCsvChecks()).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(saveCsvCheck(sheet('A'))).toBe('saved');
    expect(getSavedCsvChecks().map((kept) => kept.name)).toEqual(['A']);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
