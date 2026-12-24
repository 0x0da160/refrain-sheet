// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The type of the cells' values on the grid: the mark on texts that look
 * like numbers, and View > Grid Look > Color by Type with the color and icon
 * of each cell, the icon in the column headers and the key above the sheet.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import { CELL_TYPES } from '../../../src/core/workbook/cell/types';
import { Grid } from '../../../src/ui/grid';
import { TypeColorsBanner } from '../../../src/ui/banners/type-colors';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';

const VALUES = [
  ['Item', 'Price', 'Date', 'Note'],
  ['Pen', '120', '="35"', ''],
  ['Ink', '80', '=1/0', '=1=1'],
  ['Pad', 'none', '', ''],
];

function setup(values = VALUES) {
  const { state, commands, tab, doc } = openRsfSheet(
    values.map((row) => [...row]),
    editingUi(),
  );
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  const banner = new TypeColorsBanner(state, () => void commands.run('view.typeColors'));
  document.body.append(banner.element, grid.element);
  const draw = (): void => {
    grid.refresh();
    banner.render();
  };
  state.subscribe(draw);
  draw();
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  const head = (col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`[data-colhead="${col}"]`)!;
  return { state, commands, tab, doc, grid, banner, cell, head };
}

/** The type and the + of a header's icon. */
const iconOf = (head: HTMLElement): string | null => {
  const icon = head.querySelector<HTMLElement>('.head-type');
  return icon && `${icon.dataset.celltype}${icon.textContent}`;
};

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
});

describe('a text that looks like a number', () => {
  it('has a mark and says so, until it is a number', async () => {
    const { commands, tab, cell } = setup();
    expect(cell(1, 2).classList.contains('looks-otherwise')).toBe(true);
    expect(cell(1, 2).dataset.tooltip).toBe(
      t('grid.looksOtherwiseTitle', { type: 'Number', word: 'number' }),
    );
    // The quotation marks are how it is kept, not a formula someone wrote.
    expect(cell(1, 2).classList.contains('formula')).toBe(false);
    expect(cell(1, 1).classList.contains('looks-otherwise')).toBe(false);
    expect(cell(1, 1).dataset.celltype).toBeUndefined();
    await commands.commitCellEdit(tab, 1, 2, '35');
    expect(cell(1, 2).classList.contains('looks-otherwise')).toBe(false);
    expect(cell(1, 2).dataset.tooltip).toBeUndefined();
  });
});

describe('Color by Type', () => {
  it('gives every cell with a value the color and icon of its type', () => {
    const { commands, cell } = setup();
    void commands.run('view.typeColors');
    const types = VALUES.map((row, r) => row.map((_, c) => cell(r, c).dataset.celltype));
    expect(types).toEqual([
      ['text', 'text', 'text', 'text'],
      ['text', 'number', 'text', undefined],
      ['text', 'number', 'error', 'boolean'],
      ['text', 'text', undefined, undefined],
    ]);
    expect(cell(1, 1).querySelectorAll('.cell-type-icon')).toHaveLength(1);
    expect(cell(1, 1).textContent).toBe('120');
    void commands.run('view.typeColors');
    expect(cell(1, 1).dataset.celltype).toBeUndefined();
    expect(cell(1, 1).querySelector('.cell-type-icon')).toBeNull();
  });

  it('shows the type instead of the own fill, which stays in the file', () => {
    const { commands, state, tab, doc, cell } = setup();
    const after = { backgroundColor: '#000000', textColor: '#ffffff' };
    const changes = [{ row: 1, col: 1, before: null, after }];
    state.pushEntry(tab, { label: 'history.setNumberFormat', ops: [{ type: 'styles', changes }] });
    expect(cell(1, 1).style.backgroundColor).not.toBe('');
    void commands.run('view.typeColors');
    expect([cell(1, 1).style.backgroundColor, cell(1, 1).style.color]).toEqual(['', '']);
    expect(doc.getStyle(1, 1)).toEqual(after);
    void commands.run('view.typeColors');
    expect(cell(1, 1).style.backgroundColor).not.toBe('');
  });

  it('names the type most values of a column have, with a + for others', async () => {
    const { commands, tab, head } = setup();
    expect(iconOf(head(1))).toBeNull();
    void commands.run('view.typeColors');
    await vi.waitFor(() => expect(iconOf(head(1))).toBe('number+'));
    expect(iconOf(head(0))).toBe('text');
    expect(head(1).dataset.tooltip).toBe(
      `${t('grid.colTitle', { letter: 'B', n: 2 })}\n${t('grid.colTypes.belowHeading', { types: 'Number 2, Text 1' })}`,
    );
    await commands.commitCellEdit(tab, 3, 1, '95');
    // Until the typing pauses, the header says what it said.
    expect(iconOf(head(1))).toBe('number+');
    await vi.waitFor(() => expect(iconOf(head(1))).toBe('number'), 2000);
    void commands.run('view.typeColors');
    expect(iconOf(head(1))).toBeNull();
    expect(head(1).dataset.tooltip).toBe(t('grid.colTitle', { letter: 'B', n: 2 }));
  });

  it('leaves the icon out of a header too narrow for it', async () => {
    const { commands, tab, head } = setup();
    tab.colWidths[0] = 30;
    void commands.run('view.typeColors');
    await vi.waitFor(() => expect(iconOf(head(1))).toBe('number+'));
    expect(iconOf(head(0))).toBeNull();
    expect(head(0).dataset.tooltip).toContain('Text 4');
  });

  it('has a key above the sheet, whose button turns it off', () => {
    const { commands, banner, cell } = setup();
    expect(banner.element.hidden).toBe(true);
    void commands.run('view.typeColors');
    expect(banner.element.hidden).toBe(false);
    const names = [...banner.element.querySelectorAll('.type-key-item')].map((item) => item.textContent);
    expect(names).toEqual(CELL_TYPES.map((type) => t(`cellType.${type}`)));
    banner.element.querySelector<HTMLButtonElement>('.banner-action')!.click();
    expect(banner.element.hidden).toBe(true);
    expect(cell(1, 1).dataset.celltype).toBeUndefined();
  });

  it('is not for a CSV file, where every value is a text', () => {
    const { commands, state, banner, grid } = setup();
    void commands.run('view.typeColors');
    state.addTab('a.csv', csvDoc('a,1\n'), null, true);
    expect(commands.isEnabled('view.typeColors')).toBe(false);
    expect(banner.element.hidden).toBe(true);
    expect(grid.element.querySelector('[data-celltype]')).toBeNull();
  });
});
