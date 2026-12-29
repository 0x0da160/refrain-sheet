// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The finer looks of a cell on the sheet: text that wraps, shrinks, turns or
 * goes on over blank cells, numbers in narrow columns, and fills and lines of
 * more than one color. jsdom has no layout: every character is 10px wide.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { Grid, ROW_HEIGHT, WRAP_LINE_HEIGHT, WRAP_VERTICAL_PAD } from '../../../src/ui/grid';
import { stubUi } from '../../support/stub-ui';

type Cell = string | readonly [text: string, style: CellStyle];

function setup(rows: ReadonlyArray<readonly Cell[]>, { widths = [100, 100, 100, 100], wrap = false } = {}) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  grid.setTextMeasurer((text) => text.length * 10);
  const doc = RsfDocument.empty('t.rsf', 5, 4);
  rows.forEach((cells, row) =>
    cells.forEach((cell, col) => {
      const [text, style] = typeof cell === 'string' ? [cell, null] : cell;
      if (text !== '') doc.setCell(row, col, text);
      if (style) doc.setCellStyleOn(undefined, row, col, style);
    }),
  );
  const tab = state.addTab('t.rsf', doc, null);
  tab.colWidths = widths;
  if (wrap) state.setWrapCells(true);
  grid.refresh();
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  const rowHeight = (row: number): string =>
    grid.element.querySelector<HTMLElement>(`[role="row"][data-row="${row}"]`)!.style.height;
  return { grid, state, commands, doc, tab, cell, rowHeight };
}

beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());

const lines = (count: number): string => `${count * WRAP_LINE_HEIGHT + WRAP_VERTICAL_PAD}px`;

describe('a narrow column', () => {
  it('has a heading, cells and merged cells no wider than it is', () => {
    const { cell, doc, grid } = setup([['a', 'b']], { widths: [10, 20, 100, 100] });
    doc.setMergesOn(undefined, [{ top: 1, left: 1, bottom: 2, right: 1 }]);
    grid.refresh();
    const heading = grid.element.querySelector<HTMLElement>('[data-colhead="0"]')!;
    for (const one of [heading, cell(0, 0), cell(0, 1), cell(1, 1)]) {
      expect(one.classList.contains('narrow')).toBe(true);
    }
    expect(cell(1, 1).classList.contains('merged')).toBe(true);
    expect([cell(0, 0), cell(0, 1)].map((one) => one.style.getPropertyValue('--cell-side'))).toEqual([
      '0px',
      '2px',
    ]);
    expect(cell(0, 2).classList.contains('narrow')).toBe(false);
  });
});

describe('a day that is none', () => {
  it('is signs as wide as its cell, and says what it is worth', () => {
    const date = {
      numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' },
    };
    const { cell } = setup([
      [
        ['-5', date as CellStyle],
        ['5', date as CellStyle],
      ],
    ]);
    expect(cell(0, 0).textContent).toMatch(/^#{5,}$/);
    expect(cell(0, 1).textContent).toBe('1900-01-05');
  });
});

describe('text that does not fit its cell', () => {
  it('goes over the blank cells beside it, and stays in the text of its own cell', () => {
    const { cell } = setup([['a longer text than A', '', '', 'x']]);
    expect(cell(0, 0).classList.contains('cell-over')).toBe(true);
    expect(cell(0, 0).querySelector<HTMLElement>('.cell-over-text')!.style.width).toBe('199px');
    expect(cell(0, 0).textContent).toBe('a longer text than A');
    // The line between the two is not drawn through the text.
    expect(cell(0, 0).classList.contains('under-text')).toBe(true);
    expect(cell(0, 1).classList.contains('under-text')).toBe(false);
    expect(cell(0, 1).textContent).toBe('');
  });

  it('goes on past the last column, where there is no cell to go over', () => {
    const { cell } = setup([
      ['', '', '', 'a text of 30 letters, all told'],
      ['', '', 'a text of 30 letters, all told', ''],
    ]);
    // Over as many columns of the usual width (104px) as it takes, less the line of the last one.
    expect(cell(0, 3).querySelector<HTMLElement>('.cell-over-text')!.style.width).toBe('307px');
    expect(cell(1, 2).querySelector<HTMLElement>('.cell-over-text')!.style.width).toBe('303px');
  });

  it('is given up as soon as the cell beside it has a value', () => {
    const { cell, doc, grid } = setup([['a longer text than A', '']]);
    doc.setCell(0, 1, 'x');
    grid.refresh();
    expect(cell(0, 0).classList.contains('cell-over')).toBe(false);
    expect(cell(0, 0).textContent).toBe('a longer text than A');
  });

  it('makes its row taller where its cell wraps it, also when the sheet does not', () => {
    const { cell, rowHeight } = setup([
      [['a longer text than A', { wrap: true }], ''],
      ['a longer text than A', 'x'],
    ]);
    expect(rowHeight(0)).toBe(lines(3));
    expect(rowHeight(1)).toBe(`${ROW_HEIGHT}px`);
    expect(cell(0, 0).classList.contains('cell-wrap')).toBe(true);
    expect(cell(0, 0).classList.contains('cell-over')).toBe(false);
  });

  it('keeps its letters whole in a row lower than its lines, whose room goes first', () => {
    const { cell, commands, tab, grid } = setup([
      ['one'],
      [['1234 1234 12345', { wrap: true }]],
      ['1\n2'],
      ['a'],
    ]);
    const looks = (row: number): [line: number, room: string] => {
      const { lineHeight, paddingBlock } = cell(row, 0).style;
      // What a cell does not say of its own it has from its row, or else from the stylesheet.
      const { style } = cell(row, 0).closest<HTMLElement>('[role="row"]')!;
      return [
        Number.parseFloat(lineHeight || style.getPropertyValue('--grid-wrap-line') || '18px'),
        paddingBlock || style.getPropertyValue('--cell-over'),
      ];
    };
    expect(looks(0)).toEqual([18, '']);
    const at = (row: number, height: number): [line: number, room: string] => {
      commands.setRowHeight(tab, [row], height);
      grid.refresh();
      return looks(row);
    };
    expect(at(0, 60)).toEqual([18, '']);
    expect(at(0, 21)).toEqual([18, '1px']);
    expect(at(0, 13)).toEqual([12, '0px']);
    expect(cell(0, 0).style.lineHeight + cell(0, 0).style.paddingBlock).toBe('');
    // Two lines, which come closer to each other, but not into each other.
    expect(at(1, 60)).toEqual([18, '']);
    expect(at(1, 37)).toEqual([18, '0px']);
    const [line, room] = at(1, 33);
    expect([line, room]).toEqual([16, '0px']);
    expect(at(1, 13)[0]).toBeGreaterThan(12);
    expect(at(2, 33)).toEqual([16, '0px']);
  });

  it('stays on one line in a cell that says so on a sheet that wraps', () => {
    const { cell, rowHeight } = setup([[['a longer text than A', { wrap: false }], 'x']], { wrap: true });
    expect(rowHeight(0)).toBe(`${ROW_HEIGHT}px`);
    expect(cell(0, 0).classList.contains('cell-nowrap')).toBe(true);
  });

  it('is drawn smaller where the cell shrinks it', () => {
    const { cell } = setup([[['twenty characters it', { shrink: true }], '']]);
    // Half as wide as the text: half of the 12px of the sheet.
    expect(cell(0, 0).style.fontSize).toBe('calc(6px * var(--sheet-zoom, 1))');
    expect(cell(0, 0).classList.contains('cell-over')).toBe(false);
  });
});

describe('a number that does not fit its cell', () => {
  it('is rounded, or #s with a format, and its tooltip has the whole of it', () => {
    const { cell } = setup([
      [
        '1234.56789012',
        ['1234567', { numberFormat: { kind: 'number', decimals: 2, thousands: true } }],
        '=1/3',
        'x',
      ],
    ]);
    expect(cell(0, 0).textContent).toBe('1234.56789');
    expect(cell(0, 0).dataset.tooltip).toContain('1234.56789012');
    expect(cell(0, 1).textContent).toBe('##########');
    expect(cell(0, 1).dataset.tooltip).toContain('1,234,567.00');
    expect(cell(0, 2).textContent).toBe('0.33333333');
  });
});

describe('text laid out in another way', () => {
  it('is turned in a box as large as it is then, and its row is as tall', () => {
    const { cell, rowHeight } = setup([
      [['ten chars.', { rotation: 90 }]],
      [['ab\ncd', { rotation: 'stacked' }]],
    ]);
    expect(cell(0, 0).querySelector<HTMLElement>('.cell-turned-text')!.style.rotate).toBe('-90deg');
    expect(cell(0, 0).querySelector<HTMLElement>('.cell-turned-box')!.style.height).toBe('100px');
    expect(rowHeight(0)).toBe(`${100 + WRAP_VERTICAL_PAD}px`);
    const stacks = [...cell(1, 0).querySelectorAll('.cell-stack')];
    expect(stacks.map((stack) => [...stack.children].map((letter) => letter.textContent))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('is moved in by its indent, from the side it is at', () => {
    const { cell } = setup([
      [
        ['a', { indent: 2, horizontalAlign: 'left' }],
        ['b', { indent: 1, horizontalAlign: 'right' }],
      ],
    ]);
    expect(cell(0, 0).classList.contains('indent-start')).toBe(true);
    expect(cell(0, 0).style.getPropertyValue('--cell-indent')).toBe('18px');
    expect(cell(0, 1).classList.contains('indent-end')).toBe(true);
  });

  it('is moved in no further than its cell goes', () => {
    const { cell } = setup([[['a', { indent: 9, horizontalAlign: 'left' }], 'x']], {
      widths: [50, 100, 100, 100],
    });
    expect(cell(0, 0).style.getPropertyValue('--cell-indent')).toBe('50px');
  });

  it('is centered over the cells that say so', () => {
    const { cell } = setup([
      [
        ['Title', { spread: 'across', horizontalAlign: 'center' }],
        ['', { spread: 'across', horizontalAlign: 'center' }],
        '',
      ],
    ]);
    const text = cell(0, 0).querySelector<HTMLElement>('.cell-over-text')!;
    expect([text.style.width, text.style.textAlign]).toEqual(['199px', 'center']);
  });

  it('is repeated over the width of its cell, and is still read once', () => {
    const { cell } = setup([[['ab', { spread: 'fill', horizontalAlign: 'left' }]]]);
    expect(cell(0, 0).textContent).toBe('ab');
    expect(cell(0, 0).querySelector<HTMLElement>('.cell-fill-text')!.dataset.fill).toBe('ab'.repeat(4));
  });
});

describe('fills and lines', () => {
  it('covers the gridlines around a filled cell, but not a border', () => {
    const { cell, doc, grid } = setup([
      ['a', ['b', { backgroundColor: '#ffeeaa' }], 'c'],
      ['d', 'e', ''],
    ]);
    const line = (row: number, col: number): string[] =>
      ['--line-right', '--line-bottom'].map((name) => cell(row, col).style.getPropertyValue(name));
    // Its own fill shows through its lines, and is what the lines beside it are drawn in.
    expect(line(0, 1)).toEqual(['transparent', 'transparent']);
    expect(line(0, 0)).toEqual(['#ffeeaa', '']);
    expect(line(1, 1)).toEqual(['', '']);
    doc.setCellStyleOn(undefined, 0, 1, { borderRight: '#112233' });
    grid.refresh();
    expect(line(0, 1)).toEqual(['', '']);
    expect(line(0, 0)).toEqual(['', '']);
    expect(cell(0, 1).style.borderRight).toBe('1px solid rgb(17, 34, 51)');
  });

  it('leaves nothing behind when the look is taken away', () => {
    const { cell, doc, grid } = setup([
      [
        [
          'a',
          {
            fillPattern: 'gray125',
            patternColor: '#112233',
            backgroundColor: '#ffffff',
            borderTop: '#445566',
            borderTopStyle: 'dashed',
            borderTopDash: 'dashDot',
            borderDiagonal: '#778899',
            diagonal: 'both',
            strike: true,
            underline: true,
            doubleUnderline: true,
            rotation: 30,
          },
        ],
      ],
    ]);
    expect(cell(0, 0).style.backgroundImage).toContain('conic-gradient');
    expect(cell(0, 0).style.backgroundImage).toContain('repeating-linear-gradient');
    expect(cell(0, 0).querySelectorAll('.cell-diagonal line')).toHaveLength(2);
    doc.setCellStyleOn(undefined, 0, 0, null);
    grid.refresh();
    expect(cell(0, 0).style.backgroundImage).toBe('');
    expect(cell(0, 0).querySelector('.cell-diagonal')).toBeNull();
    expect(cell(0, 0).firstChild!.nodeName).toBe('#text');
    expect([...cell(0, 0).classList].filter((name) => /^cell-|^indent|^under/.test(name))).toEqual([]);
  });
});
