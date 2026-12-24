// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The popover of Insert > Table…: its fields, what it refuses, and the sample it draws. */
import { beforeEach, describe, expect, it } from 'vitest';
import { t } from '../../src/app/i18n';
import type { TableDialogInput } from '../../src/app/ports/ui-port';
import { contrastRatio } from '../../src/core/markdown/theme';
import { parsePrintArea, printAreaToText } from '../../src/core/workbook/print-area';
import type { SheetTable } from '../../src/core/workbook/sheet/tables';
import { chooseTable } from '../../src/ui/table-popover';
import { SWATCH_HUES, swatchColor } from '../../src/ui/swatch-palettes';

const table = (range: string, more: Partial<SheetTable> = {}): SheetTable => ({
  ...parsePrintArea(range)!,
  header: true,
  totals: false,
  rowBands: true,
  columnBands: false,
  firstColumn: false,
  lastColumn: false,
  look: null,
  ...more,
});

const ask = (more: Partial<TableDialogInput> = {}) => {
  const answer = chooseTable({
    ...{ table: table('A1:C5'), isNew: true, others: [table('E1:F3')], rows: 20, cols: 8 },
    ...more,
  });
  const root = document.querySelector<HTMLElement>('.table-popover')!;
  const range = root.querySelector<HTMLInputElement>('input[type="text"]')!;
  const patterns = root.querySelector('select')!;
  const cells = () => [...root.querySelectorAll<HTMLElement>('.table-sample td')];
  const press = (label: string): void =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === t(label))!.click();
  return {
    ...{ answer, root, range, patterns, press, cells },
    type(text: string): void {
      range.value = text;
      range.dispatchEvent(new Event('input', { bubbles: true }));
    },
    look(pattern: string): void {
      patterns.value = pattern;
      patterns.dispatchEvent(new Event('change', { bubbles: true }));
    },
    hue: (hue: string): void => root.querySelector<HTMLInputElement>(`input[value="${hue}"]`)!.click(),
    part: (part: string): void => root.querySelector<HTMLInputElement>(`input[data-part="${part}"]`)!.click(),
    fills: () => [0, 4, 8, 16].map((i) => cells()[i].style.backgroundColor),
    colorsShown: () =>
      !root.querySelector('[role="radiogroup"]')!.closest<HTMLElement>('.form-field')!.hidden,
    problem: () => root.querySelector<HTMLElement>('[role="alert"]:not([hidden])')?.textContent ?? '',
  };
};
const rgb = (hue: 'blue' | 'green', step: number): string =>
  `rgb(${[1, 3, 5].map((i) => parseInt(swatchColor('standard', hue, step).slice(i, i + 2), 16)).join(', ')})`;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('the popover that makes a table', () => {
  it('draws a sample of what is chosen, and gives that', async () => {
    const form = ask();
    expect(form.root.getAttribute('aria-label')).toBe(t('dialog.table.titleNew'));
    expect(form.range.value).toBe('A1:C5');
    expect(form.root.textContent).not.toContain(t('dialog.table.remove'));
    expect(form.fills()).toEqual([rgb('blue', 6), '', rgb('blue', 1), rgb('blue', 1)]);
    form.hue('green');
    form.part('totals');
    form.look('filled');
    expect(form.fills()).toEqual([rgb('green', 6), rgb('green', 1), rgb('green', 2), rgb('green', 6)]);
    form.part('rowBands');
    expect(form.fills()[2]).toBe(rgb('green', 1));
    form.type(' $b$9:a2 ');
    form.range.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const answer = await form.answer;
    if (answer?.action !== 'set') throw new Error('nothing was set');
    expect(printAreaToText(answer.table)).toBe('A2:B9');
    expect(answer.table).toMatchObject({ header: true, totals: true, rowBands: false, columnBands: false });
    expect(answer.table.look?.header?.style.backgroundColor).toBe(swatchColor('standard', 'green', 6));
    expect(document.querySelector('.table-popover')).toBeNull();
  });

  it('offers only looks whose text can be read', () => {
    const form = ask({ table: table('A1:C5', { totals: true, firstColumn: true, lastColumn: true }) });
    const hex = (color: string): string =>
      `#${color
        .match(/\d+/g)!
        .map((part) => Number(part).toString(16).padStart(2, '0'))
        .join('')}`;
    let pairs = 0;
    for (const hue of SWATCH_HUES) {
      form.hue(hue);
      for (const { value } of form.patterns.options) {
        form.look(value);
        for (const { style } of form.cells()) {
          if (style.color && style.backgroundColor) {
            pairs += 1;
            const ratio = contrastRatio(hex(style.color), hex(style.backgroundColor));
            expect(ratio, `${hue} ${value} ${style.cssText}`).toBeGreaterThan(4.5);
          }
        }
      }
    }
    expect(pairs).toBeGreaterThan(SWATCH_HUES.length * 20);
  });

  it('says why cells cannot be a table', async () => {
    const form = ask();
    const problems: Array<[string, string]> = [
      ['', t('dialog.table.rangeError')],
      ['Sheet2!A1:B2', t('dialog.table.rangeError')],
      ['A1:C21', t('dialog.table.problem.outside', { cell: 'H20' })],
      ['A1:E2', t('dialog.table.problem.overlap')],
      ['A1:C1', t('dialog.table.problem.noData')],
    ];
    for (const [text, problem] of problems) {
      form.type(text);
      expect(form.problem()).toBe('');
      form.press('dialog.table.make');
      expect(form.problem(), text).toBe(problem);
      expect(form.range.getAttribute('aria-invalid')).toBe('true');
    }
    // Without a header, one row is enough.
    form.part('header');
    expect(form.problem()).toBe('');
    form.press('dialog.table.make');
    expect(await form.answer).toMatchObject({ action: 'set', table: { header: false, bottom: 0 } });
  });
});

describe('the popover that changes a table', () => {
  it('starts from its pattern and its color, and can remove it', async () => {
    const made = ask();
    made.look('lines');
    made.hue('green');
    made.press('dialog.table.make');
    const answer = await made.answer;
    const own = answer?.action === 'set' ? answer.table : null;
    const form = ask({ table: { ...own!, name: 'Sales' }, isNew: false });
    expect([form.patterns.value, form.patterns.options.length]).toEqual(['lines', 4]);
    expect(form.root.querySelector<HTMLInputElement>('input[type="radio"]:checked')!.value).toBe('green');
    form.press('dialog.table.apply');
    expect(await form.answer).toEqual({ action: 'set', table: { ...own, name: 'Sales' } });
    const last = ask({ table: own!, isNew: false });
    last.press('dialog.table.remove');
    expect(await last.answer).toEqual({ action: 'remove' });
  });

  it('keeps a look it does not offer until another one is chosen', async () => {
    const look = { header: { style: { backgroundColor: '#123456' } } };
    const form = ask({ table: table('A1:C5', { look }), isNew: false });
    expect([form.patterns.value, form.colorsShown()]).toEqual(['', false]);
    expect(form.fills()[0]).toBe('rgb(18, 52, 86)');
    form.part('lastColumn');
    form.press('dialog.table.apply');
    expect(await form.answer).toEqual({
      action: 'set',
      table: table('A1:C5', { look, lastColumn: true }),
    });
    const other = ask({ table: table('A1:C5', { look }), isNew: false });
    other.look('grid');
    expect(other.colorsShown()).toBe(true);
    other.look('');
    expect(other.colorsShown()).toBe(false);
    other.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await other.answer).toBeNull();
  });
});
