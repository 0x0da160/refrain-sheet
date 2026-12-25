// SPDX-License-Identifier: MIT
/** File > Print…: the paper and its margins, what is printed, and how rows and columns are split into pages. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_SETTINGS,
  pageBox,
  pageOrder,
  printArea,
  type PrintedLines,
  rowsStartingPages,
  sheetPages,
  splitLines,
} from '../../src/core/print-layout';

/** Lines of the given sizes, numbered from 0. */
const linesOf = (sizes: number[], patch: Partial<PrintedLines> = {}): PrintedLines => ({
  lines: sizes.map((_, i) => i),
  sizes,
  start: 0,
  titles: null,
  breaks: [],
  ...patch,
});

/** Runs as `[from, to]`, with `t` when the titles are on the page and the px that pages before have shown. */
const runsOf = (runs: ReturnType<typeof splitLines>) =>
  runs.map(({ from, to, titled, skip }) => [from, to, ...(titled ? ['t'] : []), ...(skip ? [skip] : [])]);

describe('pageBox', () => {
  it('gives the paper in CSS pixels, and what its margins leave', () => {
    const box = pageBox(DEFAULT_PRINT_SETTINGS.page);
    expect(box.mm).toEqual({ width: 210, height: 297 });
    expect(Math.round(box.width)).toBe(794);
    expect(Math.round(box.height)).toBe(1123);
    expect(Math.round(box.inner.left)).toBe(45);
    expect(Math.round(box.inner.width)).toBe(703); // (210 - 24) mm at 96 dpi
    expect(Math.round(box.inner.height)).toBe(1032);
  });

  it('swaps the sides for landscape', () => {
    expect(pageBox({ paper: 'B5', landscape: true }).mm).toEqual({ width: 257, height: 182 });
  });

  it('keeps some room for the cells whatever the margins are', () => {
    const { inner } = pageBox({ paper: 'A6', margins: { left: 100, right: 100, top: 100, bottom: 100 } });
    expect([inner.width, inner.height]).toEqual([48, 48]);
  });

  it('puts the texts at the margins of the cells, or at the usual ones', () => {
    const setup = { margins: { left: 50, right: 40, header: 25.4 } };
    expect(pageBox(setup).header).toBe(96);
    expect(Math.round(pageBox(setup).sides.left)).toBe(189);
    expect(pageBox({ ...setup, textsKeepPlace: true }).sides).toEqual(pageBox({}).sides);
  });
});

describe('printArea', () => {
  it('prints the used cells, or the selection', () => {
    expect(printArea({ rows: 3, cols: 2 }, null)).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(printArea({ rows: 0, cols: 0 }, null)).toBeNull();
    const selection = { top: 4, left: 1, bottom: 9, right: 1 };
    expect(printArea({ rows: 0, cols: 0 }, selection)).toBe(selection);
  });
});

describe('rowsStartingPages', () => {
  const rows = (count: number): number[] => Array.from({ length: count }, (_, i) => i);

  it('breaks every n rows, counting repeated rows on each page', () => {
    expect(rowsStartingPages(rows(10), {})).toEqual([]);
    expect(rowsStartingPages(rows(10), { rowsPerPage: 4 })).toEqual([4, 8]);
    expect(rowsStartingPages(rows(10), { rowsPerPage: 4, titleRows: { from: 0, to: 0 } })).toEqual([4, 7]);
    expect(rowsStartingPages(rows(4), { rowsPerPage: 4 })).toEqual([]);
  });

  it('starts at the first row that prints from a break on, and counts from there', () => {
    expect(rowsStartingPages([0, 1, 2, 5, 6, 7, 8], { rowBreaks: [3] })).toEqual([5]);
    expect(rowsStartingPages(rows(10), { rowBreaks: [3], rowsPerPage: 4 })).toEqual([3, 7]);
    // A break before the first row that prints has no page to end.
    expect(rowsStartingPages([4, 5, 6], { rowBreaks: [2, 4] })).toEqual([]);
  });
});

describe('splitLines', () => {
  it('fills a page with lines, then repeats the titles on the next ones', () => {
    const titles = { from: 0, to: 1 };
    expect(runsOf(splitLines(linesOf([20, 30, 30, 30, 30, 30], { titles }), 80))).toEqual([
      [0, 3],
      [3, 5, 't'],
      [5, 6, 't'],
    ]);
  });

  it('does not begin with titles that print only because they are repeated', () => {
    const cut = linesOf([20, 30, 30], { titles: { from: 0, to: 1 }, start: 1, lines: [0, 40, 41] });
    expect(runsOf(splitLines(cut, 50))).toEqual([
      [1, 2, 't'],
      [2, 3, 't'],
    ]);
  });

  it('starts a page at each break, unless it is to leave them out', () => {
    const lines = linesOf([10, 10, 10, 10], { breaks: [1, 3] });
    expect(runsOf(splitLines(lines, 100))).toEqual([
      [0, 1],
      [1, 3],
      [3, 4],
    ]);
    expect(runsOf(splitLines(lines, 100, 100, false))).toEqual([[0, 4]]);
  });

  it('leaves room on the first page for what is above', () => {
    expect(runsOf(splitLines(linesOf([40, 40, 40]), 100, 60))).toEqual([
      [0, 1],
      [1, 3],
    ]);
  });

  it('goes on with a line larger than a page on as many as it needs, which show nothing else', () => {
    expect(runsOf(splitLines(linesOf([40, 250, 40]), 100))).toEqual([
      [0, 1],
      [1, 2],
      [1, 2, 100],
      [1, 2, 200],
      [2, 3],
    ]);
  });

  it('fits lines whose sizes were rounded up a little', () => {
    expect(splitLines(linesOf([33.4, 33.4, 33.4]), 100)).toHaveLength(1);
  });
});

describe('sheetPages', () => {
  const sheet = (rows: number, cols: number) => ({
    rows: linesOf(Array.from({ length: rows }, () => 20)),
    cols: linesOf(Array.from({ length: cols }, () => 100)),
    heads: { width: 0, height: 0 },
    title: 0,
  });
  const inner = { width: 500, height: 400 };

  it('prints at the scale it is given, over as many pages as that takes', () => {
    const at = (scale?: number) => {
      const pages = sheetPages(sheet(40, 10), { scale }, inner);
      return [pages.scale, pages.rows.length, pages.cols.length];
    };
    expect(at()).toEqual([1, 2, 2]);
    expect(at(50)).toEqual([0.5, 1, 1]);
    expect(at(200)).toEqual([2, 4, 5]);
  });

  it('shrinks to the pages it may take, by whole percents, but never enlarges', () => {
    const fit = (rows: number, cols: number, pages: { across?: number; down?: number }) => {
      const { scale, rows: down, cols: across } = sheetPages(sheet(rows, cols), { fit: pages }, inner);
      return [scale, across.length, down.length];
    };
    expect(fit(40, 7, { across: 1 })).toEqual([0.71, 1, 2]);
    expect(fit(40, 7, { across: 1, down: 1 })).toEqual([0.5, 1, 1]);
    expect(fit(200, 7, { down: 2 })).toEqual([0.2, 1, 2]);
    expect(fit(2, 2, { across: 1, down: 1 })).toEqual([1, 1, 1]);
    // As small as it gets.
    expect(fit(40, 200, { across: 1 })).toEqual([0.1, 4, 1]);
  });

  it('counts the headings and the name above the cells', () => {
    const own = { ...sheet(20, 5), heads: { width: 50, height: 20 } };
    expect(sheetPages(own, { fit: { across: 1, down: 1 } }, inner).scale).toBe(0.9);
    expect(sheetPages({ ...sheet(20, 5), title: 40 }, { fit: { down: 1 } }, inner).scale).toBe(0.9);
  });

  it('has no breaks of its own in a direction with a number of pages', () => {
    const own = { ...sheet(10, 4), rows: linesOf(Array(10).fill(20), { breaks: [5] }) };
    expect(sheetPages(own, { fit: { across: 1 } }, inner).rows).toHaveLength(2);
    expect(sheetPages(own, { fit: { across: 1, down: 1 } }, inner).rows).toHaveLength(1);
  });
});

describe('pageOrder', () => {
  it('goes down and then right, or right and then down', () => {
    expect(pageOrder(2, 2)).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]);
    expect(pageOrder(2, 2, true)).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ]);
  });
});
