// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Merged cells on screen: one cell element over its block, cut at the pinned
 * rows and columns, found by pointer and keyboard like any other cell, and in
 * the print layer a cell with a row and column span.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppState } from '../../../src/app/state';
import type { CellRange } from '../../../src/core/clipboard';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from '../../../src/core/print-layout';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import { COL_WIDTH, Grid, MIN_ROW_HEAD_WIDTH, ROW_HEIGHT } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print/view';
import { openRsfSheet } from '../../support/command-sheet';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

function open(rows: number, cols: number, merged: string, values: Record<string, string> = {}) {
  const sheet = openRsfSheet(Array.from({ length: rows }, () => Array.from({ length: cols }, () => '')));
  const { state, commands, tab, doc } = sheet;
  for (const [cell, value] of Object.entries(values)) {
    doc.setCell(at(cell).top, at(cell).left, value);
  }
  doc.setMergesOn(undefined, merged.split(' ').map(at));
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
  return { ...sheet, grid, all, press, merged: () => all('.vcell.merged') };
}

const active = (state: AppState): string => {
  const { row, col } = state.activeTab!.selection!;
  return `${String.fromCharCode(65 + col)}${row + 1}`;
};

describe('merged cells in the grid', () => {
  it('draws one cell over the block, and leaves the covered ones empty', () => {
    const { merged, all } = open(20, 6, 'B3:D4', { B3: 'Title', C3: 'covered' });
    expect(merged()).toHaveLength(1);
    const [cell] = merged();
    expect(cell.textContent).toBe('Title');
    expect({ ...cell.dataset }).toMatchObject({ row: '2', col: '1', bottom: '3', right: '3' });
    expect(cell.style.left).toBe(`${MIN_ROW_HEAD_WIDTH + COL_WIDTH}px`);
    expect(cell.style.width).toBe(`${3 * COL_WIDTH}px`);
    expect(cell.closest<HTMLElement>('.merge-row')!.style.height).toBe(`${2 * ROW_HEIGHT}px`);
    expect(all('.vcell').some((other) => other.textContent === 'covered')).toBe(false);
  });

  it('tells assistive technology how many rows and columns it takes', () => {
    const { merged } = open(20, 6, 'B3:D4');
    expect(merged()[0].getAttribute('aria-rowspan')).toBe('2');
    expect(merged()[0].getAttribute('aria-colspan')).toBe('3');
  });

  it('is drawn once on each side of the pinned rows and columns, cut to that side', async () => {
    const { state, commands, tab, grid, merged } = open(60, 12, 'B2:D4', { B2: 'x' });
    state.setSelection(tab, { row: 2, col: 2 }, null);
    tab.freeze = { rows: 2, cols: 2 };
    expect(commands.isEnabled('view.freezeAtSelection')).toBe(true);
    grid.refresh();
    const drawn = merged().map((cell) => ({
      pinnedRow: cell.closest('.vgrid-stickyrow') !== null,
      pinnedCol: cell.closest('.colpin') !== null,
      width: cell.parentElement!.style.width,
      from: `${cell.style.left} ${cell.style.top}`,
    }));
    const cols = (n: number): string => `${n * COL_WIDTH}px`;
    expect(drawn).toEqual(
      expect.arrayContaining([
        { pinnedRow: true, pinnedCol: true, width: cols(1), from: '0px 0px' },
        { pinnedRow: true, pinnedCol: false, width: cols(2), from: `-${COL_WIDTH}px 0px` },
        { pinnedRow: false, pinnedCol: true, width: cols(1), from: `0px -${ROW_HEIGHT}px` },
        { pinnedRow: false, pinnedCol: false, width: cols(2), from: `-${COL_WIDTH}px -${ROW_HEIGHT}px` },
      ]),
    );
    expect(drawn).toHaveLength(4);
  });

  it('stays drawn while any of its rows is in sight', () => {
    const { grid, merged } = open(400, 6, 'A5:A300', { A5: 'long' });
    grid.element.scrollTop = 200 * ROW_HEIGHT;
    grid.refresh();
    expect(merged().map((cell) => cell.textContent)).toEqual(['long']);
    grid.element.scrollTop = 360 * ROW_HEIGHT;
    grid.refresh();
    expect(merged()).toHaveLength(0);
  });

  it('marks the whole block as selected', () => {
    const { state, tab, merged } = open(20, 6, 'B3:D4');
    state.setSelection(tab, { row: 3, col: 3 }, null);
    expect(active(state)).toBe('B3');
    expect(merged()[0].classList.contains('selected')).toBe(true);
  });

  it('moves over a block as over one cell, and goes on in the same row or column', () => {
    const { state, tab, press } = open(20, 6, 'B2:D3', { B2: 'x' });
    state.setSelection(tab, { row: 0, col: 2 }, null);
    const path = (keys: string): string =>
      keys
        .split(' ')
        .map((key) => {
          press(`Arrow${key}`);
          return active(state);
        })
        .join(' ');
    expect(path('Down Down Up Up')).toBe('B2 C4 B2 C1');
    state.setSelection(tab, { row: 2, col: 0 }, null);
    expect(path('Right Right Left Left')).toBe('B2 E3 B2 A3');
    press('Tab');
    press('Tab');
    expect(active(state)).toBe('E3');
  });

  it('grows a keyboard selection to whole blocks', () => {
    const { state, tab, press } = open(20, 6, 'B2:D3');
    state.setSelection(tab, { row: 0, col: 1 }, null);
    press('ArrowDown', { shiftKey: true });
    expect(state.selectedRange(tab)).toEqual(at('B1:D3'));
  });
});

describe('merged cells on paper', () => {
  function printed(sheet: ReturnType<typeof open>, patch: Partial<PrintSettings> = {}): string[][] {
    const tables: string[][] = [];
    const win = {
      document,
      onafterprint: null,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      print: () => {
        for (const table of document.querySelectorAll('.print-table')) {
          tables.push(
            [...table.querySelectorAll('tr')].map((tr) =>
              [...tr.querySelectorAll('td')]
                .map(
                  (td) =>
                    `${td.textContent}${td.colSpan > 1 || td.rowSpan > 1 ? `(${td.rowSpan}x${td.colSpan})` : ''}`,
                )
                .join('|'),
            ),
          );
        }
        window.dispatchEvent(new Event('afterprint'));
      },
    } as unknown as Window;
    expect(printTab(sheet.state, sheet.tab, { ...DEFAULT_PRINT_SETTINGS, ...patch }, win)).toBeNull();
    return tables;
  }

  it('prints a block as one cell, and all of one that starts in the used cells', () => {
    const sheet = open(8, 5, 'A1:C1 A2:A3 C3:D4', { A1: 'Title', A2: 'a', B2: '1', B3: '2', C3: 'end' });
    expect(printed(sheet)).toEqual([['Title(1x3)|', 'a(2x1)|1||', '2|end(2x2)', '|']]);
  });

  it('leaves out the rows a filter hides', () => {
    const sheet = open(6, 2, 'A2:A4', { A1: 'h', A2: 'a', B2: '1', B3: '2', B4: '3' });
    sheet.state.setFilter(sheet.tab, {
      ...at('A1:B4'),
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['2', '3'] }],
    });
    expect(printed(sheet).flat()).toEqual(['h|', 'a(2x1)|2', '3']);
  });

  it('cuts a block at a page break, and repeats a heading that is part of the first row', () => {
    const sheet = open(7, 2, 'A1:B1 A3:A6', { A1: 'Title', A3: 'a', B6: 'end' });
    const page = { ...DEFAULT_PRINT_SETTINGS.page, rowsPerPage: 3, titleRows: { from: 0, to: 0 } };
    expect(printed(sheet, { page })).toEqual([
      ['Title(1x2)', '|', 'a|'],
      ['Title(1x2)', '(2x1)|', ''],
      ['Title(1x2)', '|end'],
    ]);
  });
});
