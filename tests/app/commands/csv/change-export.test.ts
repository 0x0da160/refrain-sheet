// SPDX-License-Identifier: MIT
/**
 * The edited-cells list written to a CSV file of its own
 * (`src/app/commands/csv/change-export.ts`): every edited cell, before and
 * after, in a UTF-8 file with a BOM, whatever the edited file's encoding.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../../src/app/state';
import { getLocale, setLocale } from '../../../../src/app/i18n';
import {
  changeListName,
  changeListRows,
  exportChangeList,
} from '../../../../src/app/commands/csv/change-export';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { FailedSave } from '../../../../src/app/ports/ui-port';
import { Disk, refusal, withSaveDialog } from '../../../support/disk';
import { doc, enc } from '../../../support/helpers';

const chooseAfterFailedSave = vi.fn(async (_failed: FailedSave) => 'keep' as const);
/** The Save dialog is stubbed in every test, so nothing is downloaded, which would need a page. */
const deps = { dom: {} as Document, ui: { chooseAfterFailedSave } };

const locale = getLocale();
beforeEach(() => {
  setLocale('en');
  chooseAfterFailedSave.mockClear();
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
});

describe('the edited-cells list as a CSV file', () => {
  it('lists every edited cell before and after, under a heading row', () => {
    const csv = doc('id,name\n1,ｱｲ\n2,\n');
    csv.setValue(1, 1, 'アイ');
    csv.setValue(2, 1, 'x, "y"');
    expect(changeListRows(csv)).toEqual([
      ['Cell', 'Before', 'After'],
      ['B2', 'ｱｲ', 'アイ'],
      ['B3', '', 'x, "y"'],
    ]);
  });

  it('writes every edited cell, not only the first thousand the list shows', () => {
    const csv = doc(`${Array.from({ length: 1500 }, (_, i) => String(i)).join('\n')}\n`);
    for (let row = 0; row < 1500; row++) {
      csv.setValue(row, 0, `v${row}`);
    }
    expect(changeListRows(csv)).toHaveLength(1501);
  });

  it('names the file after the edited one, in Japanese too', () => {
    const tab = new AppState().addTab('売上.csv', doc('a\n'), null);
    expect(changeListName(tab)).toBe('売上-changes.csv');
    setLocale('ja');
    expect(changeListName(tab)).toBe('売上-変更一覧.csv');
  });

  it('saves UTF-8 with a BOM and CRLF from a Shift_JIS file, and leaves the file untouched', async () => {
    const csv = doc(enc('品名,単価\r\n①りんご,100\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    csv.setValue(1, 0, '(1)りんご');
    const tab = new AppState().addTab('price.csv', csv, null);
    const picked = new Disk('for Ann.csv');
    const dialog = withSaveDialog(picked);
    await expect(exportChangeList(deps, tab)).resolves.toBe('Exported the list as "for Ann.csv".');
    expect(dialog.mock.calls[0][0].suggestedName).toBe('price-changes.csv');
    const { bytes } = picked;
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe('Cell,Before,After\r\nA2,①りんご,(1)りんご\r\n');
    expect(csv.encoding).toBe('shift_jis');
    expect(csv.getValue(1, 0)).toBe('(1)りんご');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('says nothing when the Save dialog is cancelled, and asks what to do when writing fails', async () => {
    const tab = new AppState().addTab('a.csv', doc('a\n'), null);
    (tab.doc as ReturnType<typeof doc>).setValue(0, 0, 'b');
    withSaveDialog(refusal('AbortError'));
    await expect(exportChangeList(deps, tab)).resolves.toBeNull();
    expect(chooseAfterFailedSave).not.toHaveBeenCalled();
    const full = new Disk('a-changes.csv');
    full.errors = [refusal('QuotaExceededError')];
    withSaveDialog(full);
    await expect(exportChangeList(deps, tab)).resolves.toBeNull();
    expect(chooseAfterFailedSave.mock.calls).toMatchObject([
      [{ of: 'export', name: 'a-changes.csv', reason: 'no-space' }],
    ]);
  });

  it('does nothing for a spreadsheet tab', async () => {
    const tab = new AppState().addTab('book.rsf', RsfDocument.empty('book.rsf', 2, 2, 'Sheet1'), null);
    await expect(exportChangeList(deps, tab)).resolves.toBeNull();
  });
});
