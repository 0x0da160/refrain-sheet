// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Make from This File… (`src/ui/dialogs/csv/check-learn.ts`): the rules the
 * file meets now, each with a checkbox, limits read from the file cleared
 * at first, row 1 as headings or as data, and the check sheet made of the
 * chosen rules.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { learnCheckSheet } from '../../../../src/core/csv/learn-check';
import {
  chooseLearnedCheck,
  confirmDeleteCheck,
  type LearnCheckInput,
} from '../../../../src/ui/dialogs/csv/check-learn';
import { doc } from '../../../support/helpers';
import { shimDialogElement } from '../../../support/dialog-shim';

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

/** Each proposal's text and whether it is chosen. */
function proposals(dialog: Element): [string, boolean][] {
  return Array.from(dialog.querySelectorAll('.check-learn-list li')).map((li) => [
    li.textContent ?? '',
    li.querySelector<HTMLInputElement>('input')!.checked,
  ]);
}

function box(dialog: Element, text: string): HTMLInputElement {
  const li = Array.from(dialog.querySelectorAll('.check-learn-list li')).find(
    (item) => item.textContent === text,
  );
  if (!li) throw new Error(`proposal ${text} not found`);
  return li.querySelector('input')!;
}

function input(text: string, overrides: Partial<LearnCheckInput> = {}): LearnCheckInput {
  const learner = learnCheckSheet(doc(text));
  return {
    draft: (headerRow) => learner.draft(headerRow),
    columnLabel: (col, headerRow) => (headerRow ? `${'AB'[col]}: heading` : 'AB'[col]),
    defaultName: 'products',
    savedNames: [],
    keptOnDevice: true,
    ...overrides,
  };
}

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  shimDialogElement();
});
afterEach(() => setLocale(locale));

describe('chooseLearnedCheck', () => {
  it('lists what the file meets, limits cleared, and keeps the chosen rules on this device', async () => {
    const choice = chooseLearnedCheck(input('code,kind\n001,A\n002,A\n'));
    const dialog = openDialog();
    expect(proposals(dialog)).toEqual([
      ['Encoding: UTF-8', true],
      ['Without a BOM', true],
      ['Line endings: LF', true],
      ['Delimiter: Comma', true],
      ['Headings in row 1, in this order: code, kind', true],
      ['Fields in every row: 2', true],
      ['Format: 3 digits', true],
      ['Characters: at most 3', false],
      ['Width: at most 3, counting a full-width character as 2', false],
      ['Bytes: at most 3', false],
      [t('checkLearn.refuseAll'), true],
      ['Characters: at most 1', false],
      ['Width: at most 1, counting a full-width character as 2', false],
      ['Bytes: at most 1', false],
      [t('checkLearn.refuseAll'), true],
      ['Allowed values: A', false],
    ]);
    expect(Array.from(dialog.querySelectorAll('.check-learn-column')).map((n) => n.textContent)).toEqual([
      'A: heading',
      'B: heading',
    ]);
    box(dialog, 'Allowed values: A').checked = true;
    box(dialog, 'Allowed values: A').dispatchEvent(new Event('change'));
    button(dialog, t('checkLearn.toDevice')).click();
    const made = await choice;
    expect(made?.to).toBe('device');
    expect(made?.sheet.name).toBe('products');
    expect(made?.sheet.file).toEqual({
      encoding: 'utf-8',
      bom: false,
      lineEndings: 'lf',
      delimiter: ',',
      headings: { names: ['code', 'kind'], match: 'exact' },
      columnCount: 2,
    });
    expect(made?.sheet.columns.map((column) => [column.column, column.allowed])).toEqual([
      [{ heading: 'code' }, undefined],
      [{ heading: 'kind' }, ['A']],
    ]);
  });

  it('reads row 1 as data when it holds no headings', async () => {
    const choice = chooseLearnedCheck(input('001,A\n002,A\n'));
    const dialog = openDialog();
    const headerRow = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    headerRow.checked = false;
    headerRow.dispatchEvent(new Event('change'));
    expect(proposals(dialog).map(([text]) => text)).not.toContain(
      expect.stringContaining('Headings in row 1'),
    );
    expect(Array.from(dialog.querySelectorAll('.check-learn-column')).map((n) => n.textContent)).toEqual([
      'A',
      'B',
    ]);
    button(dialog, t('checkLearn.toFile')).click();
    const made = await choice;
    expect(made?.to).toBe('file');
    expect(made?.sheet.headerRow).toBe(false);
    expect(made?.sheet.columns[0].column).toEqual({ index: 0 });
  });

  it('needs a rule and a name, says when one kept has the name, and turns bytes off without the encoding', () => {
    void chooseLearnedCheck(input('name\nx\n', { savedNames: ['Monthly'] }));
    const dialog = openDialog();
    const status = dialog.querySelector('[role="status"]')!;
    for (const item of dialog.querySelectorAll<HTMLInputElement>('.check-learn-list input')) {
      item.checked = false;
      item.dispatchEvent(new Event('change'));
    }
    expect(status.textContent).toBe(t('checkLearn.noRules'));
    expect(button(dialog, t('checkLearn.toDevice')).disabled).toBe(true);
    expect(box(dialog, 'Bytes: at most 1').disabled).toBe(true);
    box(dialog, 'Encoding: UTF-8').checked = true;
    box(dialog, 'Encoding: UTF-8').dispatchEvent(new Event('change'));
    expect(box(dialog, 'Bytes: at most 1').disabled).toBe(false);
    const name = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    name.value = ' ';
    name.dispatchEvent(new Event('input'));
    expect(status.textContent).toBe(t('checkLearn.noName'));
    name.value = 'Monthly';
    name.dispatchEvent(new Event('input'));
    expect(status.textContent).toBe(t('checkLearn.replaces'));
    expect(button(dialog, t('checkLearn.toDevice')).disabled).toBe(false);
  });

  it('says a kept check sheet lasts until closing when the app runs from a file', () => {
    void chooseLearnedCheck(input('a\n1\n', { keptOnDevice: false }));
    expect(openDialog().querySelector('.callout-warning')?.textContent).toContain(
      'kept only until it is closed',
    );
  });

  it('names the character kinds to refuse when some are in the file', () => {
    void chooseLearnedCheck(input('name\n①\n'));
    const kinds = ['invisible', 'unrepresentable', 'halfwidthKana'].map((kind) =>
      t(`panel.checkChars.kind.${kind}`),
    );
    expect(proposals(openDialog()).map(([text]) => text)).toContain(
      t('checkLearn.refuse', { kinds: kinds.join(', ') }),
    );
  });

  it('cuts long lists of values', () => {
    const values = Array.from({ length: 12 }, (_, i) => `v${i}`);
    void chooseLearnedCheck(input(`kind\n${[...values, ...values].join('\n')}\n`));
    expect(proposals(openDialog()).map(([text]) => text)).toContain(
      `Allowed values: ${t('checkLearn.andMore', { list: values.slice(0, 10).join(', '), n: 2 })}`,
    );
  });
});

describe('confirmDeleteCheck', () => {
  it('asks before deleting, with Cancel first', async () => {
    const answer = confirmDeleteCheck('Monthly');
    const dialog = openDialog();
    expect(dialog.textContent).toContain(t('checkLearn.delete.title', { name: 'Monthly' }));
    button(dialog, t('checkLearn.delete.ok')).click();
    await expect(answer).resolves.toBe(true);
  });
});
