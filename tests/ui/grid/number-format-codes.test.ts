// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Number format codes where a workbook shows its cells: on screen, on paper,
 * in a picture of the cells, and what still works with the numbers under
 * them (sorting, the figures of a selection, SQL).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { SqlCommands } from '../../../src/app/commands/sql';
import { asVisualDisplaySource } from '../../../src/app/screenshot-export';
import { figureReader } from '../../../src/app/state/cell-text';
import { compileQuery } from '../../../src/core/search';
import { DEFAULT_PRINT_SETTINGS } from '../../../src/core/print-layout';
import { layoutStyledRangeForImage } from '../../../src/core/screenshot-layout';
import type { CellStyle, NumberFormat } from '../../../src/core/workbook/cell/style';
import { Grid } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print-view';
import { openRsfSheet } from '../../support/command-sheet';

const RED = '#,##0;[Red]-#,##0';
const YEN = '_ "¥"* #,##0_ ;_ "¥"* -#,##0_ ;_ "¥"* "-"_ ;_ @_ ';
const coded = (code: string, more: CellStyle = {}): CellStyle => {
  const numberFormat: NumberFormat = { kind: 'number', decimals: 0, thousands: true, code };
  return { ...more, numberFormat };
};

beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
  localStorage.clear();
});

function open(values: string[][], styles: Record<string, CellStyle>) {
  const sheet = openRsfSheet(values);
  for (const [at, style] of Object.entries(styles)) {
    const [row, col] = at.split(',').map(Number);
    sheet.doc.setCellStyleOn(undefined, row, col, style);
  }
  const grid = new Grid(sheet.state, sheet.commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  grid.refresh();
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  return { ...sheet, grid, cell };
}

/** The cells of the print layer, as they are while it prints. */
function printed(sheet: Pick<ReturnType<typeof open>, 'state' | 'tab'>): HTMLElement[] {
  let cells: HTMLElement[] = [];
  const win = {
    document,
    onafterprint: null,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    print: () => {
      cells = [...document.querySelectorAll<HTMLElement>('.print-table td')];
      window.dispatchEvent(new Event('afterprint'));
    },
  } as unknown as Window;
  expect(printTab(sheet.state, sheet.tab, DEFAULT_PRINT_SETTINGS, win)).toBeNull();
  return cells;
}

describe('the color a number format gives', () => {
  const values = [['1234'], ['-1234'], ['-5']];
  const styles = {
    '0,0': coded(RED, { textColor: '#0000ff' }),
    '1,0': coded(RED, { textColor: '#0000ff' }),
    '2,0': coded('0;[Black]-0', { textColor: '#0000ff' }),
  };

  it('is drawn on screen over the color of the cell, and black as the usual color', () => {
    const { cell } = open(values, styles);
    expect([0, 1, 2].map((row) => cell(row, 0).textContent)).toEqual(['1,234', '-1,234', '-5']);
    expect([0, 1, 2].map((row) => cell(row, 0).style.color)).toEqual([
      'rgb(0, 0, 255)',
      'rgb(255, 0, 0)',
      '',
    ]);
  });

  it('gives way to the color of a conditional format', () => {
    const { doc, grid, cell } = open(values, styles);
    doc.setConditionalFormatsOn(undefined, [
      {
        ...{ top: 0, left: 0, bottom: 2, right: 0 },
        rule: { kind: 'cellValue', operator: 'lessThan', value1: '0', style: { textColor: '#00aa00' } },
      },
    ]);
    grid.refresh();
    expect(cell(1, 0).style.color).toBe('rgb(0, 170, 0)');
  });

  it('is printed, and drawn in a picture of the cells', () => {
    const sheet = open(values, styles);
    expect(printed(sheet).map((td) => td.style.color)).toEqual(['rgb(0, 0, 255)', 'rgb(255, 0, 0)', '']);
    const range = { top: 0, left: 0, bottom: 2, right: 0 };
    const layout = layoutStyledRangeForImage(asVisualDisplaySource(sheet.doc), range, null, [90], 24);
    expect(layout.styles.map(([look]) => look.textColor)).toEqual(['#0000ff', '#ff0000', null]);
  });
});

describe('a number format that fills the cell', () => {
  const values = [['1234567', '目次']];
  const styles = { '0,0': coded(YEN), '0,1': coded('@*.') };

  it('sets the sign at one edge and the digits at the other, without more text in the cell', () => {
    const { cell } = open(values, styles);
    expect(cell(0, 0).textContent).toBe(' ¥1,234,567 ');
    const parts = [...cell(0, 0).querySelector('.cell-filled')!.children].map((part) => part.textContent);
    expect(parts).toEqual([' ¥', '', '1,234,567 ']);
    expect(cell(0, 0).querySelector<HTMLElement>('.cell-filler')!.dataset.fill).toBeUndefined();
    expect(cell(0, 1).textContent).toBe('目次');
    expect(cell(0, 1).querySelector<HTMLElement>('.cell-filler')!.dataset.fill).toMatch(/^\.{100,}$/);
  });

  it('is printed the same way, and known to a picture of the cells', () => {
    const sheet = open(values, styles);
    const [money, dots] = printed(sheet);
    expect(money.querySelectorAll('.cell-filled > span')).toHaveLength(3);
    expect(dots.textContent).toBe('目次');
    const range = { top: 0, left: 0, bottom: 0, right: 1 };
    const layout = layoutStyledRangeForImage(asVisualDisplaySource(sheet.doc), range, null, [90, 90], 24);
    expect(layout.styles[0].map((look) => look.filler)).toEqual([
      { at: 2, text: ' ' },
      { at: 2, text: '.' },
    ]);
  });

  it('keeps the find marks and the parts of a text beside the gaps it leaves', () => {
    const { cell, grid } = open([['Total', 'Red part']], {
      '0,0': coded(YEN),
      '0,1': { ...coded('_(@_)'), runs: [{ text: 'Red', textColor: '#ff0000' }, { text: ' part' }] },
    });
    const query = compileQuery({ text: 'tot', regex: false, matchCase: false });
    grid.setFindHighlight({ query, found: null, current: null });
    grid.refresh();
    expect(cell(0, 0).querySelector('mark')!.textContent).toBe('Tot');
    expect(cell(0, 1).classList.contains('rich-text')).toBe(true);
    expect(cell(0, 1).textContent).toBe('Red part');
  });
});

describe('the numbers under a number format', () => {
  const values = [['98'], ['1234'], ['-5'], ['30000']];
  const styles = Object.fromEntries(values.map((_, row) => [`${row},0`, coded('#,##0"円";[Red]-#,##0"円"')]));

  it('decide the order of a sort', () => {
    const { state, tab, cell, grid } = open(values, styles);
    const keys = [{ col: 0, ascending: true }];
    state.setSort(tab, { top: 0, left: 0, bottom: 3, right: 0, headerRow: false, keys });
    expect(state.sortOrder(tab)).toEqual([2, 0, 1, 3]);
    grid.refresh();
    expect(cell(1, 0).textContent).toBe('1,234円');
  });

  it('are what the figures of a selection and SQL count, dates being dates', () => {
    const { doc, tab } = open(
      [
        ['price', 'day'],
        ['1980', '46380'],
      ],
      {
        '1,0': coded('#,##0"円"'),
        '1,1': coded('yyyy"年"m"月";@'),
      },
    );
    expect([0, 1].map((col) => figureReader(doc)(1, col))).toEqual(['1980', '2026年12月']);
    const { rows } = new SqlCommands().readTable(tab, doc.activeSheetId);
    expect(rows).toEqual([['1980', '2026年12月']]);
  });
});
