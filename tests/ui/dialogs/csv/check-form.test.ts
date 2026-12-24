// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Edit… and Make by Hand… (`src/ui/dialogs/csv/check-form.ts`): every rule
 * of a check sheet in a form, an empty field leaving its rule out, the
 * first problem named with its column, and only check sheets a file could
 * hold kept.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type { CsvCheckSheet } from '../../../../src/core/csv/check';
import { editCheckSheet, type CheckFormInput } from '../../../../src/ui/dialogs/csv/check-form';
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

/** The control a field's label names, inside `root`. */
function field<T extends HTMLElement>(root: Element, label: string): T {
  const found = Array.from(root.querySelectorAll('label')).find((l) => l.textContent === label);
  if (!found) throw new Error(`field ${label} not found`);
  return (
    found.htmlFor ? root.ownerDocument.getElementById(found.htmlFor) : found.querySelector('input')
  ) as T;
}

function set(
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string | boolean,
): void {
  if (typeof value === 'boolean') {
    (control as HTMLInputElement).checked = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

const cards = (dialog: Element) => Array.from(dialog.querySelectorAll('.form-card'));
const status = (dialog: Element) => dialog.querySelector('[role="status"]')!.textContent;

function input(overrides: Partial<CheckFormInput> = {}): CheckFormInput {
  return {
    sheet: null,
    headings: ['code', 'name'],
    defaultName: 'products',
    savedNames: [],
    keptOnDevice: true,
    ...overrides,
  };
}

const FULL: CsvCheckSheet = {
  name: 'Shop import',
  headerRow: true,
  file: {
    encoding: 'shift_jis',
    lineEndings: 'crlf',
    delimiter: ',',
    headings: { names: ['code', 'name', 'price', 'date'], match: 'anyOrder' },
    columnCount: 4,
    rows: { min: 1, max: 5000 },
  },
  key: [{ heading: 'code' }, { index: 5 }],
  columns: [
    { column: { heading: 'code' }, required: true, unique: true, format: { kind: 'digits', length: 6 } },
    {
      column: { heading: 'name' },
      required: true,
      unique: false,
      maxChars: 20,
      maxWidth: 40,
      maxBytes: 40,
      refuse: ['unrepresentable', 'vendor'],
      regex: '[^,]*',
    },
    {
      column: { heading: 'price' },
      required: false,
      unique: false,
      format: { kind: 'number', decimals: 2, negative: true },
      allowed: ['100', '200'],
    },
    {
      column: { heading: 'date' },
      required: false,
      unique: false,
      format: { kind: 'date', pattern: 'yyyy-mm-dd' },
    },
  ],
};

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  shimDialogElement();
});
afterEach(() => setLocale(locale));

describe('editCheckSheet', () => {
  it('shows every rule of a check sheet and keeps it unchanged', async () => {
    const choice = editCheckSheet(input({ sheet: FULL, savedNames: ['Shop import'] }));
    const dialog = openDialog();
    expect(dialog.querySelector('h2, .dialog-title')?.textContent).toBe(t('checkForm.title.edit'));
    // The key column with no rules of its own gets a card of its own, after the others.
    expect(cards(dialog)).toHaveLength(5);
    expect(field<HTMLSelectElement>(cards(dialog)[4], t('checkForm.column.by')).value).toBe('letter');
    expect(field<HTMLInputElement>(cards(dialog)[4], t('checkForm.column.name')).value).toBe('F');
    // Editing under its own name does not warn about replacing another.
    expect(status(dialog)).toBe('');
    button(dialog, t('checkLearn.toDevice')).click();
    await expect(choice).resolves.toEqual({ to: 'device', sheet: FULL });
  });

  it('makes a check sheet by hand, one column at a time', async () => {
    const choice = editCheckSheet(input());
    const dialog = openDialog();
    expect(dialog.querySelector('h2, .dialog-title')?.textContent).toBe(t('checkForm.title.new'));
    expect(status(dialog)).toBe(t('checkLearn.noRules'));
    expect(button(dialog, t('checkLearn.toDevice')).disabled).toBe(true);
    button(dialog, t('checkForm.addColumn')).click();
    expect(status(dialog)).toBe(
      t('checkForm.problem.inColumn', { n: 1, problem: t('checkForm.problem.columnName') }),
    );
    const card = cards(dialog)[0];
    // The open file's headings are offered.
    const name = field<HTMLInputElement>(card, t('checkForm.column.name'));
    expect(
      Array.from(dialog.querySelectorAll(`#${name.getAttribute('list')} option`)).map((o) =>
        o.getAttribute('value'),
      ),
    ).toEqual(['code', 'name']);
    set(name, 'code');
    expect(status(dialog)).toBe(
      t('checkForm.problem.inColumn', { n: 1, problem: t('checkForm.problem.noColumnRule') }),
    );
    set(field<HTMLInputElement>(card, t('checkForm.required')), true);
    set(field<HTMLSelectElement>(card, t('checkForm.format')), 'digits');
    set(field<HTMLSelectElement>(card, t('checkForm.digits.mode')), 'max');
    set(field<HTMLInputElement>(card, t('checkForm.digits.count')), '8');
    set(field<HTMLTextAreaElement>(card, t('checkForm.allowed')), '1\n2\n\n1\n');
    expect(status(dialog)).toBe('');
    button(dialog, t('checkLearn.toFile')).click();
    await expect(choice).resolves.toEqual({
      to: 'file',
      sheet: {
        name: 'products',
        headerRow: true,
        file: {},
        columns: [
          {
            column: { heading: 'code' },
            required: true,
            unique: false,
            format: { kind: 'digits', maxLength: 8 },
            allowed: ['1', '2'],
          },
        ],
      },
    });
  });

  it('names columns by letter without a header row, and keeps a key-only column in the key', async () => {
    const choice = editCheckSheet(input());
    const dialog = openDialog();
    set(field<HTMLInputElement>(dialog, t('checkLearn.headerRow')), false);
    button(dialog, t('checkForm.addColumn')).click();
    const card = cards(dialog)[0];
    expect(field<HTMLSelectElement>(card, t('checkForm.column.by')).disabled).toBe(true);
    set(field<HTMLInputElement>(card, t('checkForm.column.name')), 'b');
    set(field<HTMLInputElement>(card, t('checkForm.key')), true);
    button(dialog, t('checkLearn.toDevice')).click();
    await expect(choice).resolves.toEqual({
      to: 'device',
      sheet: { name: 'products', headerRow: false, file: {}, key: [{ index: 1 }], columns: [] },
    });
  });

  it('names the first problem with its column', () => {
    void editCheckSheet(input());
    const dialog = openDialog();
    button(dialog, t('checkForm.addColumn')).click();
    const card = cards(dialog)[0];
    set(field<HTMLInputElement>(card, t('checkForm.column.name')), 'code');
    const inColumn = (problem: string) => t('checkForm.problem.inColumn', { n: 1, problem });
    set(field<HTMLInputElement>(card, t('checkForm.maxBytes')), '10');
    expect(status(dialog)).toBe(inColumn(t('checkForm.problem.needsEncoding')));
    set(field<HTMLSelectElement>(dialog, t('checkForm.encoding')), 'shift_jis');
    expect(status(dialog)).toBe('');
    set(field<HTMLInputElement>(card, t('checkForm.maxChars')), '0');
    expect(status(dialog)).toBe(
      inColumn(t('checkForm.problem.number', { field: t('checkForm.maxChars'), min: 1, max: 1_000_000_000 })),
    );
    set(field<HTMLInputElement>(card, t('checkForm.maxChars')), '');
    set(field<HTMLInputElement>(card, t('checkForm.regex')), '(');
    expect(status(dialog)).toBe(inColumn(t('checkForm.problem.regex')));
    set(field<HTMLInputElement>(card, t('checkForm.regex')), '');
    button(dialog, t('checkForm.addColumn')).click();
    set(field<HTMLInputElement>(cards(dialog)[1], t('checkForm.column.name')), ' code ');
    expect(status(dialog)).toBe(
      t('checkForm.problem.inColumn', { n: 2, problem: t('checkForm.problem.columnTwice') }),
    );
    button(cards(dialog)[1], t('checkForm.removeColumn')).click();
    expect(status(dialog)).toBe('');
    set(field<HTMLSelectElement>(dialog, t('checkForm.bom')), 'true');
    expect(status(dialog)).toBe(t('checkForm.problem.bom'));
    set(field<HTMLSelectElement>(dialog, t('checkForm.bom')), '');
    set(field<HTMLTextAreaElement>(dialog, t('checkForm.headings')), 'code\nname');
    set(field<HTMLInputElement>(dialog, t('checkForm.columnCount')), '3');
    expect(status(dialog)).toBe(t('checkForm.problem.headingsCount'));
    set(field<HTMLInputElement>(dialog, t('checkForm.columnCount')), '');
    set(field<HTMLInputElement>(dialog, t('checkForm.rowsMin')), '10');
    set(field<HTMLInputElement>(dialog, t('checkForm.rowsMax')), '5');
    expect(status(dialog)).toBe(t('checkForm.problem.rowsOrder'));
  });

  it('says when keeping it replaces a check sheet of that name', () => {
    void editCheckSheet(input({ savedNames: ['Monthly'] }));
    const dialog = openDialog();
    set(field<HTMLSelectElement>(dialog, t('checkForm.encoding')), 'utf-8');
    set(field<HTMLInputElement>(dialog, t('checkLearn.name')), 'Monthly');
    expect(status(dialog)).toBe(t('checkLearn.replaces'));
  });
});
