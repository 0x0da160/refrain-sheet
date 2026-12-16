// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Opening a check sheet file for Check Import (`src/app/csv-check-file.ts`):
 * the file the user picks gives a check sheet, or a sentence naming the
 * file and saying why it was not read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkFileProblemText, pickCsvCheckSheet } from '../../src/app/csv-check-file';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { CSV_CHECK_FILE_MAX_BYTES, serializeCsvCheckSheet } from '../../src/core/csv-check';

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

/** A picker that hands back one file named `name` holding `content`, or throws `error`. */
function stubOpenPicker(name: string, content: BlobPart, error?: Error): void {
  vi.stubGlobal(
    'showOpenFilePicker',
    vi.fn(async () => {
      if (error) {
        throw error;
      }
      return [{ getFile: async () => new File([content], name) }];
    }),
  );
}

const SHEET_TEXT = serializeCsvCheckSheet({
  name: 'Payroll',
  headerRow: true,
  file: { encoding: 'shift_jis' },
  columns: [{ column: { heading: 'id' }, required: true, unique: true }],
});

describe('pickCsvCheckSheet', () => {
  it('reads the check sheet the user picks, with its file name', async () => {
    stubOpenPicker('payroll.check.json', SHEET_TEXT);
    const picked = await pickCsvCheckSheet(document);
    expect(picked).toMatchObject({ fileName: 'payroll.check.json', sheet: { name: 'Payroll' } });
  });

  it('gives nothing when the user cancels', async () => {
    stubOpenPicker('x', '', new DOMException('cancelled', 'AbortError'));
    expect(await pickCsvCheckSheet(document)).toBeNull();
  });

  it('says why a file is not a check sheet, naming it', async () => {
    stubOpenPicker('notes.json', new Uint8Array([0xff, 0xfe, 0x00]));
    expect(await pickCsvCheckSheet(document)).toEqual({
      error: t('checkImport.file.notCheck', { name: 'notes.json' }),
    });
    stubOpenPicker('big.check.json', 'x'.repeat(CSV_CHECK_FILE_MAX_BYTES + 1));
    expect(await pickCsvCheckSheet(document)).toEqual({
      error: t('checkImport.file.tooLarge', { name: 'big.check.json' }),
    });
    const newer = SHEET_TEXT.replace('"version": 1', '"version": 2');
    stubOpenPicker('new.check.json', newer);
    expect(await pickCsvCheckSheet(document)).toEqual({
      error: t('checkImport.file.newer', { name: 'new.check.json' }),
    });
  });
});

describe('checkFileProblemText', () => {
  it('names the column rule that could not be read', () => {
    expect(checkFileProblemText({ kind: 'invalid', column: 2 }, 'a.check.json')).toBe(
      t('checkImport.file.invalidColumn', { name: 'a.check.json', n: 3 }),
    );
    expect(checkFileProblemText({ kind: 'invalid', column: null }, 'a.check.json')).toBe(
      t('checkImport.file.invalid', { name: 'a.check.json' }),
    );
    expect(checkFileProblemText({ kind: 'not-json' }, 'a.json')).toBe(
      t('checkImport.file.notCheck', { name: 'a.json' }),
    );
  });
});
