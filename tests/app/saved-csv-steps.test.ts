// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saved steps kept on this device (`src/app/saved-csv-steps.ts`): stored as
 * steps-file text and read back through the steps file's own checks, one
 * set per name, at most `SAVED_CSV_STEPS_MAX`, and a write the browser
 * drops is reported rather than taken as kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteSavedCsvSteps,
  getSavedCsvSteps,
  SAVED_CSV_STEPS_MAX,
  saveCsvSteps,
  savedCsvStepsPersist,
} from '../../src/app/saved-csv-steps';
import type { CsvSteps } from '../../src/core/csv/steps';
import { serializeCsvSteps } from '../../src/core/csv/steps-file';

const KEY = 'refrain-csv-html.csvSteps';

const steps = (name: string, digits = 6): CsvSteps => ({
  name,
  headerRow: true,
  steps: [{ tool: 'zeroPad', digits, columns: [{ heading: 'id' }] }],
});

describe('saved steps on this device', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('keeps sets most recently saved first, and replaces one of the same name', () => {
    expect(getSavedCsvSteps()).toEqual([]);
    expect(saveCsvSteps(steps('A'))).toBe('saved');
    expect(saveCsvSteps(steps('B'))).toBe('saved');
    expect(getSavedCsvSteps().map((set) => set.name)).toEqual(['B', 'A']);
    expect(saveCsvSteps(steps('A', 8))).toBe('replaced');
    expect(getSavedCsvSteps()).toEqual([steps('A', 8), steps('B')]);
    expect(savedCsvStepsPersist()).toBe(true);
  });

  it('deletes a set by name', () => {
    saveCsvSteps(steps('A'));
    saveCsvSteps(steps('B'));
    expect(deleteSavedCsvSteps('A')).toBe(true);
    expect(getSavedCsvSteps().map((set) => set.name)).toEqual(['B']);
  });

  it('refuses a new name once the device keeps the most sets, but still replaces one', () => {
    for (let i = 0; i < SAVED_CSV_STEPS_MAX; i++) {
      expect(saveCsvSteps(steps(`set ${i}`))).toBe('saved');
    }
    expect(saveCsvSteps(steps('one more'))).toBe('full');
    expect(saveCsvSteps(steps('set 3', 9))).toBe('replaced');
    expect(getSavedCsvSteps()).toHaveLength(SAVED_CSV_STEPS_MAX);
  });

  it('leaves out stored entries that do not read as steps files, and ignores storage that is not a list', () => {
    const tampered = serializeCsvSteps(steps('bad')).replace('"digits": 6', '"digits": 99');
    localStorage.setItem(KEY, JSON.stringify([serializeCsvSteps(steps('ok')), tampered, 42, '{}']));
    expect(getSavedCsvSteps()).toEqual([steps('ok')]);
    localStorage.setItem(KEY, '{"not": "a list"}');
    expect(getSavedCsvSteps()).toEqual([]);
    localStorage.setItem(KEY, 'not json');
    expect(getSavedCsvSteps()).toEqual([]);
  });

  it('reports a write the browser did not keep', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveCsvSteps(steps('A'))).toBe('failed');
    expect(getSavedCsvSteps()).toEqual([]);
  });

  it('keeps sets in memory only, and clears what was stored, when the app runs from a file:// URL', () => {
    localStorage.setItem(KEY, JSON.stringify([serializeCsvSteps(steps('stored'))]));
    vi.stubGlobal('location', { protocol: 'file:' });
    try {
      expect(savedCsvStepsPersist()).toBe(false);
      expect(getSavedCsvSteps()).toEqual([]);
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(saveCsvSteps(steps('A'))).toBe('saved');
      expect(getSavedCsvSteps()).toEqual([steps('A')]);
      expect(localStorage.getItem(KEY)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
