// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Fix Cells (`src/ui/dialogs/import-fix.ts`): before anything changes, the
 * tools as steps, how many failing cells they fix, what stays, and the
 * first fixes; it resolves true only when the user fixes the cells.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { ImportFixDialogInput } from '../../../src/app/ports/ui-port';
import { confirmImportFix } from '../../../src/ui/dialogs/import-fix';
import { shimDialogElement } from '../../support/dialog-shim';

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

const INPUT: ImportFixDialogInput = {
  rule: 'code: Format',
  steps: [
    { tool: 'trim', columns: [{ heading: 'code' }] },
    { tool: 'zeroPad', digits: 5, columns: [{ heading: 'code' }] },
  ],
  headerRow: true,
  fixed: 2,
  failing: 3,
  sample: [
    { cell: 'A2', before: '12', after: '00012' },
    { cell: 'A3', before: ' 34', after: '00034' },
  ],
};

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  shimDialogElement();
});
afterEach(() => setLocale(locale));

describe('confirmImportFix', () => {
  it('shows the tools, the count, what stays and the first fixes, then fixes', async () => {
    const result = confirmImportFix(INPUT);
    const dialog = openDialog();
    const text = dialog.textContent ?? '';
    expect(text).toContain(t('fixCells.intro', { rule: 'code: Format' }));
    const tools = Array.from(dialog.querySelectorAll('.csv-steps-list .csv-steps-title')).map(
      (title) => title.textContent,
    );
    expect(tools).toEqual([t('cleanUp.trim.title'), t('cleanUp.zeroPad.title')]);
    expect(text).toContain(t('fixCells.summary', { n: '2', total: '3' }));
    expect(text).toContain(t('fixCells.rest', { n: '1' }));
    const rows = Array.from(dialog.querySelectorAll('.csv-changes-table tbody tr')).map((tr) =>
      Array.from(tr.children).map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ['A2', '12', '00012'],
      ['A3', ' 34', '00034'],
    ]);
    button(dialog, t('fixCells.apply', { n: '2' })).click();
    await expect(result).resolves.toBe(true);
  });

  it('says nothing of cells left when every failing cell is fixed, and cancels', async () => {
    const result = confirmImportFix({ ...INPUT, failing: 2 });
    const dialog = openDialog();
    expect(dialog.textContent).not.toContain(t('fixCells.rest', { n: '0' }));
    button(dialog, t('fixCells.cancel')).click();
    await expect(result).resolves.toBe(false);
  });
});
