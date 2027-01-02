// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Data > Column List…: the side panel that lists the columns of the table in
 * front and what is in them, and goes to one (design system D-114).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LARGE_OP_CELLS } from '../../src/app/commands/shared';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { AppState } from '../../src/app/state';
import type { EditorDocument } from '../../src/core/editor-document';
import { RsfDocument } from '../../src/core/rsf/document';
import { Worksheet } from '../../src/core/workbook/worksheet';
import { ColumnsPanel } from '../../src/ui/columns-panel';
import type { Grid } from '../../src/ui/grid';
import { asCsv, doc } from '../support/helpers';

const locale = getLocale();
beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
});
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const csv = (text: string) => doc(text, { encoding: 'utf-8', delimiter: ',' });

const ORDERS = csv(
  [
    'code,customer,day,price,note',
    '001,Aoki,2026-05-01,1200,',
    '002,Baba,2026-05-03,80,',
    '003,Aoki,2026-04-28,80,call first',
    '',
  ].join('\n'),
);

function setup(file: EditorDocument | null) {
  const state = new AppState();
  const tab = file && state.addTab('orders.csv', file, null);
  const grid = { revealColumn: vi.fn(), focusGridSilently: vi.fn() };
  const panel = new ColumnsPanel(state, grid as unknown as Grid);
  document.body.append(panel.element);
  return { state, tab: tab!, grid, panel };
}

/** Waits until the panel has looked through the file. */
const done = (panel: ColumnsPanel): Promise<void> =>
  vi.waitFor(() => expect(panel.message.textContent).not.toMatch(/^Reading/));

async function opened(file: EditorDocument | null) {
  const all = setup(file);
  all.panel.open();
  await done(all.panel);
  return all;
}

const rows = (panel: ColumnsPanel): HTMLElement[] => [
  ...panel.list.querySelectorAll<HTMLElement>('.finding-row'),
];
const names = (panel: ColumnsPanel): Array<string | null | undefined> =>
  rows(panel).map((row) => row.querySelector('.finding-row-name')?.textContent);
const details = (panel: ColumnsPanel): string[] =>
  rows(panel).map((row) => row.querySelector('.finding-row-detail')?.textContent ?? '');
const pressed = (panel: ColumnsPanel): string[] =>
  rows(panel)
    .filter((row) => row.getAttribute('aria-pressed') === 'true')
    .map(({ id }) => id);

function find(panel: ColumnsPanel, words: string): void {
  panel.search.input.value = words;
  panel.search.input.dispatchEvent(new Event('input', { bubbles: true }));
}

function press(target: HTMLElement, key: string, more: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
}

describe('ColumnsPanel', () => {
  it('lists every column by its name, with what is in it', async () => {
    const { panel } = await opened(ORDERS);
    expect(panel.message.textContent).toBe('Columns: 5, rows: 3');
    expect(names(panel)).toEqual(['code', 'customer', 'day', 'price', 'note']);
    expect(rows(panel).map((row) => row.querySelector('.finding-row-amount')?.textContent)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
    ]);
    expect(details(panel)).toEqual([
      'Text, All distinct',
      'Text, Distinct (2)\nAoki (2)',
      'Date, 2026-04-28 to 2026-05-03, All distinct',
      'Number, 80 to 1200, Distinct (2)\n80 (2)',
      'Text, Distinct (1), Blank (2)',
    ]);
  });

  it('has the names before it has read the values', () => {
    const { panel } = setup(ORDERS);
    panel.open();
    expect(panel.message.textContent).toBe(t('panel.columns.looking', { pct: 0 }));
    expect(names(panel)).toEqual(['code', 'customer', 'day', 'price', 'note']);
    expect(details(panel).join('')).toBe('');
  });

  it('counts the types of a column that has more than one', async () => {
    const { panel } = await opened(csv('n\n1\n2\nx\n'));
    expect(details(panel)).toEqual(['Number (2), Text (1), 1 to 2, All distinct']);
  });

  it('says so of a column without a name, and of one with nothing in it', async () => {
    const { panel } = await opened(csv('a,,c\n1,2,\n3,4,\n'));
    expect(names(panel)).toEqual(['a', t('panel.columns.unnamed'), 'c']);
    expect(details(panel)[2]).toBe(t('panel.columns.empty'));
  });

  it('cuts a long value and shows it on one line', async () => {
    const long = `one\ntwo ${'x'.repeat(40)}`;
    const { panel } = await opened(csv(`note\n"${long}"\n"${long}"\n`));
    const [, top] = details(panel)[0].split('\n');
    expect(top).toBe(`one two ${'x'.repeat(16)}… (2)`);
  });

  it('goes to the column of a row that is pressed, and typing goes into the sheet', async () => {
    const { panel, grid } = await opened(ORDERS);
    rows(panel)[3].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(grid.revealColumn).toHaveBeenCalledWith(3);
    expect(grid.focusGridSilently).toHaveBeenCalledOnce();
  });

  it('marks the column that is selected, and follows the selection', async () => {
    const { panel, state, tab } = await opened(ORDERS);
    state.setSelection(tab, { row: 1, col: 2 });
    panel.refreshSelection();
    expect(pressed(panel)).toEqual(['column-2']);
    state.setSelection(tab, { row: 1, col: 4 });
    panel.refreshSelection();
    expect(pressed(panel)).toEqual(['column-4']);
  });

  it('finds columns by a part of the name or by their letters', async () => {
    const { panel } = await opened(ORDERS);
    find(panel, 'CUST');
    expect(names(panel)).toEqual(['customer']);
    expect(panel.message.textContent).toBe('1 of 5 columns');
    find(panel, 'd');
    // The column D, and every name with a d in it.
    expect(names(panel)).toEqual(['code', 'day', 'price']);
    find(panel, 'nothing');
    expect(names(panel)).toEqual([]);
    expect(panel.message.textContent).toBe(t('panel.columns.none'));
  });

  it('goes to the first column found on Enter, but not while words are being composed', async () => {
    const { panel, grid } = await opened(ORDERS);
    find(panel, 'price');
    press(panel.search.input, 'Enter', { isComposing: true });
    expect(grid.revealColumn).not.toHaveBeenCalled();
    press(panel.search.input, 'Enter');
    expect(grid.revealColumn).toHaveBeenCalledWith(3);
    // The keyboard stays in the field, to find the next one.
    expect(grid.focusGridSilently).not.toHaveBeenCalled();
  });

  it('is gone through with the arrow keys, from the field on and back to it', async () => {
    const { panel } = await opened(ORDERS);
    expect(document.activeElement).toBe(panel.search.input);
    press(panel.search.input, 'ArrowDown');
    expect(document.activeElement?.id).toBe('column-0');
    press(document.activeElement as HTMLElement, 'ArrowDown');
    expect(document.activeElement?.id).toBe('column-1');
    press(document.activeElement as HTMLElement, 'ArrowUp');
    press(document.activeElement as HTMLElement, 'ArrowUp');
    expect(document.activeElement).toBe(panel.search.input);
  });

  it('reads a small file again when it changes, and keeps the keyboard on its row', async () => {
    const file = csv('code,name\n1,a\n2,b\n');
    const { panel } = await opened(file);
    rows(panel)[1].focus();
    asCsv(file).setValue(2, 1, 'a');
    panel.render();
    await vi.waitFor(() => expect(details(panel)[1]).toContain('a (2)'));
    expect(document.activeElement?.id).toBe('column-1');
  });

  it('reads a large file again only when it is asked to', async () => {
    const wide = Array.from({ length: LARGE_OP_CELLS / 1000 + 1 }, (_, n) => `v${n}${',x'.repeat(999)}`);
    const file = csv(['name', ...wide].join('\n'));
    const { panel } = await opened(file);
    const before = details(panel)[0];
    asCsv(file).setValue(1, 0, 'v1');
    panel.render();
    expect(details(panel)[0]).toBe(before);
    const stale = panel.againButton.closest<HTMLElement>('.form-section')!;
    expect(stale.hidden).toBe(false);
    panel.againButton.click();
    await done(panel);
    expect(stale.hidden).toBe(true);
    expect(details(panel)[0]).toContain('v1 (2)');
    // And no more rows than can be looked at are drawn.
    expect(rows(panel)).toHaveLength(300);
    expect(panel.list.lastElementChild?.textContent).toBe(t('panel.columns.more', { n: '700' }));
  });

  it('shows the worksheet in front of a workbook, and the next one when it changes', async () => {
    const book = RsfDocument.fromValues('book.rsf', ',', [['code'], ['1'], ['2']], 1);
    const { panel, state, tab } = await opened(book);
    expect(names(panel)).toEqual(['code']);
    (book.sheets as Worksheet[]).push(Worksheet.fromValues('2', 'Other', [['city'], ['Nara'], ['Kobe']], 1));
    state.setActiveSheet(tab, '2');
    panel.render();
    await done(panel);
    expect(names(panel)).toEqual(['city']);
  });

  it('says so when there is no table in front', async () => {
    const { panel } = await opened(null);
    expect(panel.message.textContent).toBe(t('panel.columns.noTable'));
    expect(panel.search.element.hidden).toBe(true);
    expect(rows(panel)).toHaveLength(0);
  });

  it('speaks the language that is chosen', async () => {
    const { panel } = await opened(ORDERS);
    setLocale('ja');
    panel.refresh();
    expect(panel.element.getAttribute('aria-label')).toBe('列の一覧');
    expect(panel.message.textContent).toBe('5 列、3 行');
    expect(details(panel)[3]).toBe('数値、80〜1200、2 種類\n80（2）');
  });

  it('reads nothing while it is closed', () => {
    const { panel } = setup(ORDERS);
    panel.render();
    expect(panel.message.textContent).toBe('');
    panel.open();
    panel.close();
    expect(panel.isOpen).toBe(false);
  });
});
