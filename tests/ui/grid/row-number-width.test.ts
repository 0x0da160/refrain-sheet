// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The row numbers' column is as wide as the longest number needs (design
 * system D-101), and has room for the button of hidden rows only while there
 * are any. Whether the digits fit is measured in Chromium by
 * scripts/ui-check/grid.mjs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { Grid, MIN_ROW_HEAD_WIDTH } from '../../../src/ui/grid';
import { openRsfSheet } from '../../support/command-sheet';
import { doc } from '../../support/helpers';

const noopUi = new Proxy({} as UiPort, {
  get: (_target, prop) => (prop === 'setBusy' || prop === 'notify' ? () => undefined : async () => null),
});

beforeEach(() => {
  document.body.textContent = '';
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const headWidth = (grid: Grid): number =>
  Number.parseFloat(grid.element.querySelector<HTMLElement>('.vrowhead')!.style.width);

/** The column's width for a CSV of this many rows. */
function widthFor(rows: number, zoom = 100): number {
  document.body.textContent = '';
  const state = new AppState();
  const grid = new Grid(state, new Commands(state, noopUi, document));
  document.body.append(grid.element);
  const tab = state.addTab('t.csv', doc('a,b\r\n'.repeat(rows)), null);
  state.setTabZoom(tab, zoom);
  grid.refresh();
  return headWidth(grid);
}

describe("the row numbers' column", () => {
  it('is wider only for a longer number', () => {
    expect([9, 99, 999].map((rows) => widthFor(rows))).toEqual(
      Array.from({ length: 3 }, () => MIN_ROW_HEAD_WIDTH),
    );
    const longer = [1_000, 10_000, 100_000].map((rows) => widthFor(rows));
    expect(longer).toEqual([45, 53, 61]);
    expect(widthFor(9_999)).toBe(longer[0]);
  });

  it('follows the zoom of the sheet', () => {
    expect(widthFor(10, 200)).toBe(MIN_ROW_HEAD_WIDTH * 2);
    expect(widthFor(1_000, 200)).toBe(89);
  });

  it('has room for the larger digits of a phone', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('43.75em'), media: query }));
    expect(widthFor(99)).toBe(MIN_ROW_HEAD_WIDTH);
    expect(widthFor(1_000)).toBe(55);
  });

  it('has room for the button of hidden rows only while rows are hidden', () => {
    const { state, commands, doc: sheet } = openRsfSheet([['a'], ['b'], ['c'], ['d']]);
    const grid = new Grid(state, commands);
    document.body.append(grid.element);
    grid.refresh();
    const before = headWidth(grid);
    sheet.setHiddenLinesOn(undefined, 'row', [{ from: 1, to: 1 }]);
    grid.refresh();
    expect(grid.element.querySelector('.vrowhead > .head-hidden')).not.toBeNull();
    expect(headWidth(grid)).toBe(before + 20);
    sheet.setHiddenLinesOn(undefined, 'row', []);
    grid.refresh();
    expect(headWidth(grid)).toBe(before);
  });
});
