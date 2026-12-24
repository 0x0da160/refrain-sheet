// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Bars, icons and looks of conditional formats, where a workbook shows its cells: on screen and on paper. */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { DEFAULT_PRINT_SETTINGS } from '../../../src/core/print-layout';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import type { ConditionalFormatRule } from '../../../src/core/workbook/conditional/rule';
import { Grid } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print-view';
import { openRsfSheet } from '../../support/command-sheet';

beforeEach(() => {
  setLocale('en');
  document.body.textContent = '';
  localStorage.clear();
});

/** One column of `values` with these rules on all of it, the last one counting first. */
function open(values: string[], rules: ConditionalFormatRule[], style?: CellStyle) {
  const sheet = openRsfSheet(values.map((value) => [value]));
  const range = { top: 0, left: 0, bottom: values.length - 1, right: 0 };
  sheet.doc.setConditionalFormatsOn(
    undefined,
    rules.map((rule) => ({ ...range, rule })),
  );
  if (style) values.forEach((_, row) => sheet.doc.setCellStyleOn(undefined, row, 0, style));
  const grid = new Grid(sheet.state, sheet.commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  grid.refresh();
  const cells = (): HTMLElement[] =>
    values.map((_, row) =>
      grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="0"]`)!,
    );
  return { ...sheet, grid, cells };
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

const BAR: ConditionalFormatRule = {
  kind: 'dataBar',
  min: { type: 'number', value: '0' },
  max: { type: 'number', value: '10' },
  color: '#00ff00',
};
const ICONS: ConditionalFormatRule = {
  kind: 'iconSet',
  set: '3Signs',
  limits: [
    { type: 'number', value: '3' },
    { type: 'number', value: '7' },
  ],
};
const texts = (cells: HTMLElement[]): string[] => cells.map((cell) => cell.textContent);

describe('a data bar', () => {
  it('lies behind the number, as long as the number is large', () => {
    const sheet = open(['5', '10', '0', 'x'], [BAR]);
    for (const cells of [sheet.cells(), printed(sheet)]) {
      expect(texts(cells)).toEqual(['5', '10', '0', 'x']);
      const sizes = cells.map((cell) => cell.style.backgroundSize);
      expect(sizes[0]).toBe('calc(50% - 2px) calc(100% - 4px)');
      expect(sizes[1]).toBe('calc(100% - 4px) calc(100% - 4px)');
      expect(sizes.slice(2)).toEqual(['', '']);
    }
  });

  it('stands alone when the rule leaves out the number, which is still read out', () => {
    const { cells } = open(['5', 'x'], [{ ...BAR, barOnly: true }]);
    expect(texts(cells())).toEqual(['', 'x']);
    expect(cells().map((cell) => cell.getAttribute('aria-label'))).toEqual(['5', null]);
  });

  it('has a line where 0 is once numbers lie on both sides of it', () => {
    const both: ConditionalFormatRule = {
      ...BAR,
      min: { type: 'number', value: '-10' },
      axisColor: '#0000ff',
    };
    const [low, high] = open(['-5', '5'], [both]).cells();
    for (const cell of [low, high]) {
      expect(cell.style.backgroundImage).toContain('repeating-linear-gradient');
      expect(cell.style.backgroundSize).toBe('1px 100%, calc(25% - 1px) calc(100% - 4px)');
    }
    expect(low.style.backgroundPosition).not.toBe(high.style.backgroundPosition);
  });
});

describe('an icon', () => {
  it('stands at the start of the cell beside the number', () => {
    const sheet = open(['1', '5', '9', 'x'], [ICONS]);
    for (const cells of [sheet.cells(), printed(sheet)]) {
      const icons = cells.map((cell) => cell.querySelector('.cell-icon'));
      expect(icons.map((icon) => icon !== null)).toEqual([true, true, true, false]);
      expect(new Set(icons.slice(0, 3).map((icon) => icon!.innerHTML)).size).toBe(3);
      expect(icons[0]!.classList.contains('at-left')).toBe(true);
      expect(icons[0]!.getAttribute('aria-hidden')).toBe('true');
      expect(texts(cells)).toEqual(['1', '5', '9', 'x']);
    }
  });

  it('takes the place of the number when the rule leaves it out', () => {
    const { cells } = open(['1', '9'], [{ ...ICONS, iconOnly: true }], { horizontalAlign: 'center' });
    expect(texts(cells())).toEqual(['', '']);
    expect(cells().map((cell) => cell.querySelector('.cell-icon')!.classList.contains('at-center'))).toEqual([
      ...[true, true],
    ]);
  });
});

describe('the look of a rule', () => {
  it('is drawn over the one of the cell, with its number format', () => {
    const style = {
      ...{ bold: false, strike: true, textColor: '#ff0000', borderBottom: '#00ff00' },
      numberFormat: { kind: 'percent', decimals: 0, thousands: false },
    } as const;
    const sheet = open(
      ['5', '50'],
      [{ kind: 'compare', operator: 'greaterThan', value1: '10', style }, BAR],
      { bold: true, textColor: '#0000ff' },
    );
    for (const [small, large] of [sheet.cells(), printed(sheet)]) {
      expect([small.textContent, large.textContent]).toEqual(['5', '5000%']);
      expect([small, large].map((cell) => cell.classList.contains('cell-bold'))).toEqual([true, false]);
      expect([small, large].map((cell) => cell.classList.contains('cell-strike'))).toEqual([false, true]);
      expect([small, large].map((cell) => cell.style.color)).toEqual(['rgb(0, 0, 255)', 'rgb(255, 0, 0)']);
      expect(large.style.borderBottom).toBe('1px solid rgb(0, 255, 0)');
      expect(large.style.backgroundImage).toContain('linear-gradient');
    }
  });

  it('follows a change of a cell the rule goes by', () => {
    const { doc, grid, cells } = open(
      ['1', '2'],
      [{ kind: 'formula', formula: '=A1=MAX(A$1:A$2)', style: { backgroundColor: '#ffff00' } }],
    );
    const filled = (): boolean[] => cells().map((cell) => cell.style.backgroundColor !== '');
    expect(filled()).toEqual([false, true]);
    doc.setCell(0, 0, '3');
    grid.refresh();
    expect(filled()).toEqual([true, false]);
  });
});
