// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Hidden rows and columns on screen: not drawn and with no room, a mark on
 * the header next to them that shows them again, keys that go past them, and
 * left out of print. The rest of the sheet keeps its row numbers and letters.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { t } from '../../../src/app/i18n';
import type { AppState } from '../../../src/app/state';
import type { CellRange } from '../../../src/core/clipboard';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from '../../../src/core/print-layout';
import type { HiddenSpans } from '../../../src/core/workbook/hidden-lines';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import { COL_WIDTH, Grid, ROW_HEIGHT } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print/view';
import { openRsfSheet } from '../../support/command-sheet';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};

/** `2-4 7`: 1-based row or column numbers, as spans of 0-based ones. */
const spans = (text: string): HiddenSpans =>
  (text === '' ? [] : text.split(' ')).map((part) => {
    const [from, to = from] = part.split('-').map(Number);
    return { from: from - 1, to: to - 1 };
  });

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

/** A sheet whose cells hold their own names, drawn with rows and columns hidden. */
function open(rows: number, cols: number, hidden: { rows?: string; cols?: string; merged?: string }) {
  const values = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const sheet = openRsfSheet(values);
  const { state, commands, tab, doc } = sheet;
  if (hidden.merged) doc.setMergesOn(undefined, hidden.merged.split(' ').map(at));
  doc.setHiddenLinesOn(undefined, 'row', spans(hidden.rows ?? ''));
  doc.setHiddenLinesOn(undefined, 'col', spans(hidden.cols ?? ''));
  tab.readOnly = false;
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  state.subscribe(() => grid.refresh());
  grid.refresh();
  const all = (selector: string): HTMLElement[] => [...grid.element.querySelectorAll<HTMLElement>(selector)];
  const press = (key: string, more: KeyboardEventInit = {}): void => {
    grid.element.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
    );
  };
  return {
    ...sheet,
    grid,
    all,
    press,
    cell: (text: string) =>
      grid.element.querySelector<HTMLElement>(
        `.vcell[data-row="${at(text).top}"][data-col="${at(text).left}"]`,
      ),
    marks: () => all('.head-hidden').map((mark) => mark.getAttribute('aria-label')),
  };
}

const active = (state: AppState): string => {
  const { row, col } = state.activeTab!.selection!;
  return `${String.fromCharCode(65 + col)}${row + 1}`;
};

describe('hidden rows and columns in the grid', () => {
  it('are not drawn, and the ones after them move up', () => {
    const { cell, all } = open(8, 6, { rows: '2-3', cols: '2 4-5' });
    const drawn = all('.vcell').map((el) => el.textContent);
    expect(drawn.filter((text) => /^[bde]|[23]$/.test(text ?? ''))).toEqual([]);
    const row = cell('A1')!.closest('[role="row"]')!;
    expect([...row.querySelectorAll('.vcell[data-col]')].map((el) => el.textContent)).toEqual([
      'a1',
      'c1',
      'f1',
    ]);
    const top = (text: string): string => cell(text)!.closest<HTMLElement>('[role="row"]')!.style.top;
    // Row 1 follows the scroll in a layer of its own, so row 4 is the first one below it.
    expect([top('A4'), top('A5')]).toEqual(['0px', `${ROW_HEIGHT}px`]);
    // Row 4 is still row 4 to assistive technology.
    expect(cell('A4')!.closest('[role="row"]')!.getAttribute('aria-rowindex')).toBe(
      String(Number(cell('A1')!.closest('[role="row"]')!.getAttribute('aria-rowindex')) + 3),
    );
  });

  it('are named by a mark on the header after them, or before them at the end of the sheet', () => {
    const { marks, all } = open(8, 6, { rows: '2-3 8', cols: '1 6' });
    const rows = (lines: string): string => t('grid.showHiddenRows', { lines });
    const cols = (lines: string): string => t('grid.showHiddenCols', { lines });
    expect(marks().sort()).toEqual([cols('A'), cols('F'), rows('2–3'), rows('8')].sort());
    expect(all('.gap-after')).toHaveLength(2);
    expect(all('.gap-before')).toHaveLength(2);
  });

  it('come back when the mark is pressed, as one undo step', async () => {
    const { state, tab, doc, all, marks, cell } = open(8, 4, { rows: '2-3', cols: '2' });
    for (let left = 2; left > 0; left--) {
      expect(marks()).toHaveLength(left);
      all('.head-hidden')[0].click();
      await new Promise((done) => setTimeout(done, 0));
    }
    expect([doc.activeSheet.hiddenRows, doc.activeSheet.hiddenCols]).toEqual([[], []]);
    expect(marks()).toEqual([]);
    expect(cell('B2')!.textContent).toBe('b2');
    state.undo(tab);
    expect(marks()).toHaveLength(1);
  });

  it('have no mark for rows a filter hides', () => {
    const { state, tab, marks } = open(5, 2, {});
    state.setFilter(tab, {
      ...at('A1:B5'),
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['a4'] }],
    });
    expect(marks()).toEqual([]);
  });

  it('are gone past by the arrow keys, Tab, Enter, Home and End', () => {
    const { state, tab, press } = open(8, 6, { rows: '1 3-4 8', cols: '1 3 6' });
    const from = (text: string, ...keys: string[]): string => {
      state.setSelection(tab, { row: at(text).top, col: at(text).left }, null);
      keys.forEach((key) => press(key));
      return active(state);
    };
    expect(from('B2', 'ArrowDown')).toBe('B5');
    expect(from('B5', 'ArrowUp')).toBe('B2');
    expect(from('B2', 'ArrowUp')).toBe('B2');
    expect(from('B2', 'ArrowRight')).toBe('D2');
    expect(from('D2', 'ArrowLeft')).toBe('B2');
    expect(from('B2', 'ArrowLeft')).toBe('B2');
    expect(from('B2', 'Tab')).toBe('D2');
    expect(from('E2', 'Home')).toBe('B2');
    expect(from('B2', 'End')).toBe('E2');
    state.setSelection(tab, { row: 1, col: 1 }, null);
    press('End', { ctrlKey: true });
    expect(active(state)).toBe('E7');
    press('Home', { ctrlKey: true });
    expect(active(state)).toBe('B2');
    press('ArrowRight', { shiftKey: true });
    press('ArrowDown', { shiftKey: true });
    expect(state.selectedRange(tab)).toEqual(at('B2:D5'));
  });

  it('cut a merged cell to what is shown of it, with its value kept', () => {
    const { all } = open(8, 6, { rows: '2', cols: '2', merged: 'B2:D4' });
    const [cell, ...others] = all('.vcell.merged');
    expect(others).toEqual([]);
    expect(cell.textContent).toBe('b2');
    expect(cell.style.width).toBe(`${2 * COL_WIDTH}px`);
    expect(cell.closest<HTMLElement>('.merge-row')!.style.height).toBe(`${2 * ROW_HEIGHT}px`);
  });

  it('leave a merged cell out when all of it is hidden', () => {
    const { all } = open(8, 6, { rows: '2-4', merged: 'B2:D4' });
    expect(all('.vcell.merged')).toEqual([]);
    expect(all('.vcell').some((cell) => cell.textContent === 'b2')).toBe(false);
  });

  it('are pinned as nothing among pinned rows and columns', () => {
    const { tab, grid, all } = open(30, 8, { rows: '2', cols: '2' });
    tab.freeze = { rows: 3, cols: 3 };
    grid.refresh();
    const pinned = all('.vgrid-stickyrow .vcell, .colpin .vcell').map((cell) => cell.textContent);
    expect(pinned).toEqual(expect.arrayContaining(['a1', 'c1', 'a3', 'c3']));
    expect(pinned.some((text) => text === 'b1' || text === 'a2')).toBe(false);
  });
});

describe('hidden rows, columns and sheets on paper', () => {
  function printed(sheet: ReturnType<typeof open>, patch: Partial<PrintSettings> = {}): string[] {
    const lines: string[] = [];
    const win = {
      document,
      onafterprint: null,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      print: () => {
        for (const tr of document.querySelectorAll('.print-table tr')) {
          lines.push([...tr.children].map((cell) => cell.textContent).join('|'));
        }
        window.dispatchEvent(new Event('afterprint'));
      },
    } as unknown as Window;
    expect(printTab(sheet.state, sheet.tab, { ...DEFAULT_PRINT_SETTINGS, ...patch }, win)).toBeNull();
    return lines;
  }

  it('are left out, and the rest keeps its row numbers and letters', () => {
    const sheet = open(4, 4, { rows: '2', cols: '3' });
    expect(printed(sheet)).toEqual(['a1|b1|d1', 'a3|b3|d3', 'a4|b4|d4']);
    expect(printed(sheet, { page: { ...DEFAULT_PRINT_SETTINGS.page, headings: true } })).toEqual([
      '|A|B|D',
      '1|a1|b1|d1',
      '3|a3|b3|d3',
      '4|a4|b4|d4',
    ]);
  });

  it('leave hidden sheets out of the whole file, except the one that is open', () => {
    const sheet = open(1, 1, {});
    const { state, tab, doc } = sheet;
    for (const name of ['Two', 'Three']) {
      state.addSheet(tab, name);
      doc.setCell(0, 0, name);
    }
    doc.setSheetHidden(doc.sheets[1].id, true);
    state.setActiveSheet(tab, doc.sheets[0].id);
    expect(printed(sheet, { scope: 'file' })).toEqual(['a1', 'Three']);
    state.setActiveSheet(tab, doc.sheets[1].id);
    expect(printed(sheet, { scope: 'file' })).toEqual(['a1', 'Two', 'Three']);
  });
});
