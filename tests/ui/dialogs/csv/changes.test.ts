// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The edited cells of a CSV file before it is saved
 * (`src/ui/dialogs/csv/changes.ts`): the list on its own, opened from the
 * status bar, and the same facts in File > Save with Options…, which follow
 * the options chosen there. Neither stops a save.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../../src/app/state';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { Dialogs } from '../../../../src/ui/dialogs';
import type { ImportCheckStatus } from '../../../../src/ui/dialogs/csv/changes';
import { shimDialogElement } from '../../../support/dialog-shim';
import { deleteRows, doc, savedAndRead, utf8 } from '../../../support/helpers';
import type { LosslessDocument } from '../../../../src/core/csv/lossless-document';

function csvTab(csv: string | Uint8Array, edits: Array<[number, number, string]>) {
  const csvDoc = doc(csv);
  for (const [row, col, value] of edits) {
    csvDoc.setValue(row, col, value);
  }
  return new AppState().addTab('data.csv', csvDoc, null);
}

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button "${label}" not found`);
  return found;
}

/** Each line of what a save changes, as "label: value". */
function effectLines(root: Element): string[] {
  return Array.from(root.querySelectorAll('.csv-save-effect-line')).map(
    (line) => `${line.querySelector('dt')!.textContent}: ${line.querySelector('dd')!.textContent}`,
  );
}

/** The rows of the edited-cells table: cell, before, after. */
function rows(root: Element): string[][] {
  return Array.from(root.querySelectorAll('.csv-changes-table tbody tr')).map((tr) =>
    Array.from(tr.children).map((cell) => cell.textContent ?? ''),
  );
}

describe('edited cells before saving', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => setLocale(locale));

  it('lists each edited cell before and after, and says a plain save keeps the rest', async () => {
    const tab = csvTab('id,code,note\r\n1,0123,x\r\n2,0456,\r\n', [
      [2, 1, '456'],
      [1, 1, '123'],
      [2, 2, 'new'],
    ]);
    const choice = new Dialogs().reviewCsvChanges(tab);
    const dialog = openDialog();
    expect(dialog.getAttribute('data-size')).toBe('lg');
    expect(effectLines(dialog)).toEqual([
      'Edited cells: 3, each saved with its new value',
      'Encoding: UTF-8 (unchanged)',
      'Line endings: CRLF (unchanged)',
      'Cells you did not edit: Saved with the same bytes as in the original file',
    ]);
    expect(rows(dialog)).toEqual([
      ['B2', '0123', '123'],
      ['B3', '0456', '456'],
      ['C3', t('csvChanges.empty'), 'new'],
    ]);
    // An empty value is marked apart from any text.
    expect(dialog.querySelector('.csv-changes-empty')?.textContent).toBe('(empty)');
    button(dialog, t('dialog.close')).click();
    await expect(choice).resolves.toBeNull();
  });

  it('says which rows Undo brought back from before the last save, and makes no change record of them', async () => {
    const state = new AppState();
    const tab = state.addTab('data.csv', doc('a\n1\n2\n'), null);
    state.deleteRows(tab, 1, 1);
    state.tableSaved(tab, savedAndRead(tab.doc as LosslessDocument).after(null), null);
    state.undo(tab);
    const choice = new Dialogs().reviewCsvChanges(
      tab,
      vi.fn(async () => null),
    );
    const dialog = openDialog();
    expect(effectLines(dialog)[1]).toBe(
      'Rows brought back: 1, deleted before the last save and now written back where they were',
    );
    expect(dialog.textContent).toContain(t('csvChanges.exportNoRestored', { n: '1' }));
    expect(button(dialog, t('csvChanges.record')).disabled).toBe(true);
    expect(dialog.textContent).toContain(t('csvChanges.recordRestoredRows'));
    button(dialog, t('dialog.close')).click();
    await choice;
  });

  it('says what Check Import knows of the file, and opens it where there is more to see', async () => {
    const tab = csvTab('a,b\n1,2\n', [[1, 1, '3']]);
    const dialogs = new Dialogs();
    const review = (check: ImportCheckStatus | null) => {
      const choice = dialogs.reviewCsvChanges(tab, undefined, check);
      const dialog = openDialog();
      return { choice, dialog, last: effectLines(dialog).pop() };
    };
    const counts = { state: 'checked', sheet: 'Shop', rules: 2, cells: 0 } as const;
    for (const [check, line, label] of [
      [{ state: 'unchecked', sheet: 'Shop' }, 'Not checked against "Shop" yet', 'Check'],
      [
        { state: 'changed', sheet: 'Shop' },
        'The file has changed since it was checked against "Shop"',
        'Check Again',
      ],
      [counts, 'Rules of "Shop" not met: 2', 'Open Check Import'],
      [{ ...counts, cells: 5 }, 'Rules of "Shop" not met: 2. Cells that fail a rule: 5', 'Open Check Import'],
    ] as const) {
      const { choice, dialog, last } = review(check);
      expect(last).toBe(`Check Import: ${line}${label}`);
      button(dialog, label).click();
      await expect(choice).resolves.toEqual({ kind: 'check' });
    }

    // Nothing more to see there: no button. Without a check sheet, no line.
    const met = review({ ...counts, rules: 0 });
    expect(met.last).toBe('Check Import: Meets every rule of "Shop"');
    button(met.dialog, t('dialog.close')).click();
    await met.choice;
    expect(review(null).last).toContain('Cells you did not edit');
  });

  it('says how the last save ended', () => {
    const tab = csvTab('a,b\n1,2\n', [[1, 1, '3']]);
    tab.lastSave = { at: Date.now(), how: 'written' };
    void new Dialogs().reviewCsvChanges(tab);
    const written = openDialog();
    expect(effectLines(written).pop()).toMatch(/^Last save: Saved at /);
    expect(written.querySelector('.csv-save-effect-line:last-child')?.className).toContain('effect-kept');
    tab.lastSave = { at: Date.now(), how: 'failed', why: { key: 'dialog.saveFailed.reason.no-space' } };
    void new Dialogs().reviewCsvChanges(tab);
    expect(openDialog().querySelector('.csv-save-effect-attention')?.textContent).toMatch(
      /^Last saveCould not save at /,
    );
  });

  it('goes to a cell from its position, or saves', async () => {
    const tab = csvTab('a,b\n1,2\n', [[1, 1, '3']]);
    const dialogs = new Dialogs();
    const goTo = dialogs.reviewCsvChanges(tab);
    const position = button(openDialog(), 'B2');
    expect(position.dataset.tooltip).toBe('Go to B2');
    position.click();
    await expect(goTo).resolves.toEqual({ kind: 'goTo', row: 1, col: 1 });

    const save = dialogs.reviewCsvChanges(tab);
    button(openDialog(), t('csvChanges.save')).click();
    await expect(save).resolves.toEqual({ kind: 'save' });
  });

  it('writes the list to a CSV file and stays open, only when asked from the status bar', async () => {
    const tab = csvTab('a,b\n1,2\n3,4\n', [[1, 1, '9']]);
    deleteRows(tab.doc as LosslessDocument, [2]);
    const exportList = vi.fn(async () => 'Exported the list as "data-changes.csv".');
    const choice = new Dialogs().reviewCsvChanges(tab, exportList);
    const dialog = openDialog();
    // Deleted rows are not in the list, and the hint says so.
    expect(dialog.textContent).toContain(t('csvChanges.exportNoDeleted', { n: '1' }));
    button(dialog, t('csvChanges.export')).click();
    expect(exportList).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(dialog.querySelector('[role="status"]')?.textContent).toBe(
        'Exported the list as "data-changes.csv".',
      ),
    );
    expect(dialog.open).toBe(true);
    button(dialog, t('dialog.close')).click();
    await expect(choice).resolves.toBeNull();
    // Without a way to export (Save with Options shows the same list), there is no button.
    void new Dialogs().reviewCsvChanges(tab);
    expect(Array.from(openDialog().querySelectorAll('button')).map((b) => b.textContent)).not.toContain(
      t('csvChanges.export'),
    );
  });

  it('lists the first thousand edited cells and says how many there are', () => {
    const lines = Array.from({ length: 1200 }, (_, i) => String(i)).join('\n');
    const edits = Array.from({ length: 1200 }, (_, row): [number, number, string] => [row, 0, `v${row}`]);
    void new Dialogs().reviewCsvChanges(csvTab(`${lines}\n`, edits));
    const dialog = openDialog();
    expect(rows(dialog)).toHaveLength(1000);
    expect(dialog.textContent).toContain('Showing the first 1,000 of 1,200 edited cells.');
  });

  it('counts the deleted rows apart from the edited cells', () => {
    const tab = csvTab('a,b\n1,2\n3,4\n', [[0, 0, 'z']]);
    const csvDoc = tab.doc as LosslessDocument;
    deleteRows(csvDoc, [1]);
    void new Dialogs().reviewCsvChanges(tab);
    expect(effectLines(openDialog()).slice(0, 2)).toEqual([
      'Edited cells: 1, each saved with its new value',
      'Deleted rows: 1, left out of the file; every other row keeps its bytes',
    ]);
    setLocale('ja');
    void new Dialogs().reviewCsvChanges(tab);
    expect(effectLines(openDialog())[1]).toBe(
      '削除した行: 1 行をファイルから削除し、ほかの行のバイト列は変えません',
    );
  });

  it('shows the encoding with its BOM, in Japanese too', () => {
    setLocale('ja');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('a\nb\n')]);
    const tab = csvTab(bytes, [[0, 0, 'z']]);
    void new Dialogs().reviewCsvChanges(tab);
    expect(effectLines(openDialog())).toEqual([
      '編集済みセル: 1 セルを新しい値で保存',
      '文字コード: UTF-8 BOMあり（変わりません）',
      '改行コード: LF（変わりません）',
      '編集していないセル: 元のファイルと同じバイト列のまま保存します',
    ]);
  });

  describe('in Save with Options', () => {
    it('follows the options chosen and folds the edited cells until opened', async () => {
      const tab = csvTab('a,b\n1,2\n', [[1, 0, '9']]);
      const choice = new Dialogs().chooseSaveOptions(tab, null);
      const dialog = openDialog();
      expect(effectLines(dialog)).toEqual([
        'Edited cells: 1, each saved with its new value',
        'Encoding: UTF-8 (unchanged)',
        'Line endings: LF (unchanged)',
        'Cells you did not edit: Saved with the same bytes as in the original file',
      ]);

      const [encoding, , lineEnding] = Array.from(dialog.querySelectorAll('select'));
      lineEnding.value = 'crlf';
      lineEnding.dispatchEvent(new Event('change'));
      encoding.value = 'shift_jis';
      encoding.dispatchEvent(new Event('change'));
      expect(effectLines(dialog).slice(1)).toEqual([
        'Encoding: Changes from UTF-8 to Shift_JIS / CP932',
        'Line endings: Changes from LF to CRLF',
        'Cells you did not edit: Rewritten in the new encoding',
      ]);

      // The list is built the first time it is opened.
      const details = dialog.querySelector<HTMLDetailsElement>('.csv-changes-details')!;
      expect(details.querySelector('summary')!.textContent).toBe('Show the edited cells (1)');
      expect(rows(dialog)).toEqual([]);
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      expect(rows(dialog)).toEqual([['A2', '1', '9']]);
      // Here the positions only show: the options dialog stays open.
      expect(dialog.querySelector('.csv-changes-goto')).toBeNull();

      button(dialog, t('dialog.saveOptions.save')).click();
      await expect(choice).resolves.toEqual({ encoding: 'shift_jis', bom: 'keep', lineEnding: 'crlf' });
    });

    it('has no list when nothing is edited, and nothing to keep for a new CSV', () => {
      const dialogs = new Dialogs();
      void dialogs.chooseSaveOptions(csvTab('a\n', []), null);
      let dialog = openDialog();
      expect(effectLines(dialog)[0]).toBe('Edited cells: None');
      expect(dialog.querySelector('.csv-changes-details')).toBeNull();

      const fresh = csvTab('a\n', [[0, 0, 'b']]);
      fresh.neverSaved = true;
      void dialogs.chooseSaveOptions(fresh, null);
      dialog = openDialog();
      expect(dialog.querySelector('.csv-save-effect')).toBeNull();
    });
  });
});
