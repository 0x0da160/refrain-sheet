// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Opening a check sheet file for Check Import (`src/app/csv-check-file.ts`):
 * the file the user picks gives a check sheet, or a sentence naming the
 * file and saying why it was not read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkFileProblemText,
  csvCheckFileName,
  pickCsvCheckSheet,
  saveCsvCheckFile,
} from '../../src/app/csv-check-file';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import type { FailedSave } from '../../src/app/ports/ui-port';
import {
  CSV_CHECK_FILE_MAX_BYTES,
  parseCsvCheckFile,
  serializeCsvCheckSheet,
} from '../../src/core/csv/check';
import { Disk, refusal, withSaveDialog } from '../support/disk';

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

describe('saveCsvCheckFile', () => {
  const chooseAfterFailedSave = vi.fn(async (_failed: FailedSave) => 'keep' as const);
  const deps = { dom: document, ui: { chooseAfterFailedSave } };
  const sheet = (parseCsvCheckFile(SHEET_TEXT) as { sheet: Parameters<typeof saveCsvCheckFile>[1] }).sheet;

  it('names the file after the check sheet, without characters file systems refuse', () => {
    expect(csvCheckFileName('Shop: monthly/import')).toBe('Shop_ monthly_import.check.json');
    expect(csvCheckFileName('...')).toBe('check.check.json');
  });

  it('writes the check sheet file where the user picks and says where', async () => {
    const picked = new Disk('For Sato.json');
    const dialog = withSaveDialog(picked);
    const saved = await saveCsvCheckFile(deps, sheet);
    expect(dialog.mock.calls[0][0].suggestedName).toBe('Payroll.check.json');
    expect(picked.text).toBe(SHEET_TEXT);
    expect(saved).toEqual({
      fileName: 'For Sato.json',
      message: t('checkImport.file.saved', { name: 'For Sato.json' }),
    });
  });

  it('gives nothing when the user cancels, or leaves it at that when it cannot be written', async () => {
    withSaveDialog(refusal('AbortError'));
    expect(await saveCsvCheckFile(deps, sheet)).toBeNull();
    expect(chooseAfterFailedSave).not.toHaveBeenCalled();
    const full = new Disk('Payroll.check.json');
    full.errors = [refusal('QuotaExceededError')];
    withSaveDialog(full);
    expect(await saveCsvCheckFile(deps, sheet)).toBeNull();
    expect(chooseAfterFailedSave.mock.calls).toMatchObject([
      [{ of: 'extra', name: 'Payroll.check.json', reason: 'no-space' }],
    ]);
  });
});
