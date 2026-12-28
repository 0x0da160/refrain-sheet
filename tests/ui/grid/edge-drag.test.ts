// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Dragging the edge of a column or a row: the cells that are drawn move to
 * their new places (`src/ui/grid/mover.ts`) instead of being built anew
 * on every frame, and look as a grid drawn at these sizes would. The sheet
 * hears of a row's height once, when the edge is let go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../../src/app/state';
import type { Commands } from '../../../src/app/commands';
import { Grid, ROW_HEIGHT } from '../../../src/ui/grid';
import { openRsfSheet } from '../../support/command-sheet';

/** Every character 10 px wide, so that a test can tell what fits. */
const measure = (text: string): number => text.length * 10;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 0;
  });
});

afterEach(() => vi.restoreAllMocks());

function mountGrid(state: AppState, commands: Commands): Grid {
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  grid.setTextMeasurer(measure);
  return grid;
}

function open(values: string[][]) {
  const sheet = openRsfSheet(values);
  const { state, commands, tab } = sheet;
  tab.readOnly = false;
  const grid = mountGrid(state, commands);
  const events: string[] = [];
  state.subscribe((event) => {
    events.push(event);
    grid.refresh();
  });
  grid.refresh();
  const cell = (row: number, col: number): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="${col}"]`)!;
  return { ...sheet, grid, cell, events };
}

const press = (grid: Grid, handle: string): boolean =>
  grid.element
    .querySelector(handle)!
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 300 }));
const moveBy = (by: { x?: number; y?: number }): boolean =>
  document.dispatchEvent(
    new MouseEvent('mousemove', { bubbles: true, clientX: 300 + (by.x ?? 0), clientY: 300 + (by.y ?? 0) }),
  );
const letGo = (): boolean => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

/** What a grid shows of its cells, whatever order their classes and styles were set in. */
function drawn({ element }: Grid): string[] {
  const look = (node: Element, depth: number): string[] => {
    const attributes = [...node.attributes].map(({ name, value }) => {
      const parts = name === 'class' ? value.split(/\s+/) : name === 'style' ? value.split(/;\s*/) : [value];
      return `${name}=${parts.filter(Boolean).sort().join(' ')}`;
    });
    const own = [...node.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE);
    return [
      `${' '.repeat(depth)}${node.tagName} ${attributes
        .filter((attribute) => !attribute.endsWith('='))
        .sort()
        .join(' ')} ${own.map((text) => text.textContent).join('')}`,
      ...[...node.children].flatMap((child) => look(child, depth + 1)),
    ];
  };
  return [...element.querySelectorAll('.vgrid-header, .vgrid-sticky, .vgrid-rows')].flatMap((layer) =>
    look(layer, 0),
  );
}

/** A sheet with what depends on the sizes of cells: texts over blank cells, numbers cut short, lines, merged and hidden cells. */
function openMixed(colWidths: number[] = []) {
  const sheet = open(
    Array.from({ length: 14 }, (_, r) => [
      `R${r}`,
      r % 3 === 0 ? 'a text that goes over the blank cells beside it' : 'short',
      '',
      r % 2 === 0 ? '' : 'x',
      '1234567890.125',
      'end',
    ]),
  );
  const { doc, tab, grid, state } = sheet;
  doc.setMergesOn(undefined, [
    { top: 4, left: 2, bottom: 6, right: 4 },
    { top: 9, left: 0, bottom: 9, right: 1 },
  ]);
  doc.setHiddenLinesOn(undefined, 'row', [{ from: 7, to: 7 }]);
  doc.setCellStyleOn(undefined, 3, 0, { bold: true, verticalAlign: 'bottom' });
  const line = { borderBottom: '#cc0000', borderBottomWidth: 'thick', borderRight: '#cc0000' } as const;
  for (const [row, col] of [
    [1, 0],
    [3, 1],
    [3, 2],
    [6, 2],
    [9, 0],
  ]) {
    doc.setCellStyleOn(undefined, row, col, line);
  }
  tab.colWidths = colWidths;
  state.setTabFreeze(tab, { rows: 2, cols: 2 });
  state.setSelection(tab, { row: 3, col: 1 }, { row: 5, col: 2 });
  grid.refresh();
  expect(
    grid.element.querySelectorAll('.vgrid-rows .line-joints, .merge-row .line-joint').length,
  ).toBeGreaterThan(2);
  /** A grid that is drawn for the first time at the sizes there are now. */
  const anew = (): string[] => {
    const other = mountGrid(state, sheet.commands);
    other.refresh();
    const look = drawn(other);
    other.dispose();
    other.element.remove();
    return look;
  };
  return { ...sheet, anew };
}

describe('dragging the edge of a column', () => {
  it.each([0, 1, 2, 4])('leaves the cells as a grid drawn at these sizes has them (column %i)', (col) => {
    const { grid, tab, anew } = openMixed();
    press(grid, `[data-colresize="${col}"]`);
    for (const x of [15, 120, 300, -20, -60, 0, 33]) {
      moveBy({ x });
      expect(tab.colWidths[col]).toBe(Math.max(40, 104 + x));
      expect(drawn(grid)).toEqual(anew());
    }
    letGo();
    expect(drawn(grid)).toEqual(anew());
  });

  it('moves the cells that are drawn, and paints only those whose text it changes', () => {
    const { grid, cell } = open([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    const [row, last] = [cell(1, 0).parentElement!, cell(1, 2)];
    const changed = new MutationObserver(() => {});
    changed.observe(last, { attributes: true, childList: true, characterData: true, subtree: true });
    press(grid, '[data-colresize="1"]');
    moveBy({ x: 50 });
    expect(cell(1, 1).style.width).toBe('154px');
    expect(cell(1, 0).parentElement).toBe(row);
    expect(cell(1, 2)).toBe(last);
    expect(changed.takeRecords()).toEqual([]);
    letGo();
  });

  it('gives a narrow column that gets wider the usual space around its text', () => {
    const { grid, tab, cell, anew } = openMixed([104, 104, 104, 104, 20]);
    expect(cell(3, 4).classList).toContain('narrow');
    press(grid, '[data-colresize="4"]');
    for (const x of [8, 40, 12]) {
      moveBy({ x });
      expect(tab.colWidths[4]).toBe(20 + x);
      expect(cell(3, 4).classList.contains('narrow')).toBe(x < 20);
      expect(drawn(grid)).toEqual(anew());
    }
    letGo();
  });

  it('draws the columns a narrower one lets into view', () => {
    const { grid, tab } = open([Array.from({ length: 40 }, (_, c) => `c${c}`)]);
    tab.colWidths = [104, 700];
    grid.refresh();
    press(grid, '[data-colresize="1"]');
    const last = (): number =>
      Math.max(
        ...[...grid.element.querySelectorAll('[data-row="0"][data-col]')].map((el) =>
          Number(el.getAttribute('data-col')),
        ),
      );
    const before = last();
    moveBy({ x: -660 });
    expect(tab.colWidths[1]).toBe(40);
    expect(last()).toBeGreaterThan(before);
    letGo();
  });
});

describe('dragging the edge of a row', () => {
  it.each([0, 3, 5, 11])('leaves the cells as a grid drawn at these sizes has them (row %i)', (row) => {
    const { grid, doc, anew } = openMixed();
    const sheet = doc.activeSheet;
    press(grid, `[data-rowresize="${row}"]`);
    for (const y of [10, 90, -8, 0, 41]) {
      moveBy({ y });
      const own = sheet.rowHeights;
      sheet.rowHeights = new Map([[row, ROW_HEIGHT + y]]);
      const expected = anew();
      sheet.rowHeights = own;
      expect(drawn(grid)).toEqual(expected);
    }
    letGo();
    expect(sheet.rowHeights.get(row)).toBe(ROW_HEIGHT + 41);
    expect(drawn(grid)).toEqual(anew());
  });

  it('gives the sheet the height once, when the edge is let go', () => {
    const { grid, doc, cell, events } = open([['a'], ['b'], ['c']]);
    events.length = 0;
    const moved = cell(2, 0);
    press(grid, '[data-rowresize="1"]');
    for (const y of [5, 20, 30]) {
      moveBy({ y });
      expect(cell(1, 0).parentElement!.style.height).toBe(`${ROW_HEIGHT + y}px`);
    }
    expect(cell(2, 0)).toBe(moved);
    expect(doc.activeSheet.rowHeights.size).toBe(0);
    expect(events).toEqual([]);
    letGo();
    expect(doc.activeSheet.rowHeights).toEqual(new Map([[1, ROW_HEIGHT + 30]]));
    expect(events).toEqual(['view']);
    letGo();
    expect(events).toEqual(['view']);
  });

  it('forgets the height on Escape', () => {
    const { grid, doc, cell, commands, tab, events } = open([['a'], ['b'], ['c']]);
    commands.setRowHeight(tab, [1], 40);
    events.length = 0;
    press(grid, '[data-rowresize="1"]');
    moveBy({ y: 60 });
    expect(cell(1, 0).parentElement!.style.height).toBe(`${ROW_HEIGHT + 60}px`); // jsdom: from one line high
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    letGo();
    expect(cell(1, 0).parentElement!.style.height).toBe('40px');
    expect(doc.activeSheet.rowHeights).toEqual(new Map([[1, 40]]));
    expect(events).toEqual([]);
  });

  it('does not measure the rows out of sight again', async () => {
    const far = 'far down the sheet';
    const { grid, doc } = open([...Array.from({ length: 200 }, (_, r) => [`row ${r}`]), [far]]);
    doc.setCellStyleOn(undefined, 200, 0, { wrap: true });
    let farMeasured = 0;
    grid.setTextMeasurer((text) => {
      farMeasured += text.includes('far') ? 1 : 0;
      return measure(text);
    });
    grid.refresh();
    const pause = (): Promise<unknown> => new Promise((done) => setTimeout(done, 20));
    await pause();
    expect(farMeasured).toBeGreaterThan(0);
    farMeasured = 0;
    press(grid, '[data-rowresize="2"]');
    for (const y of [10, 20, 30]) {
      moveBy({ y });
      await pause();
    }
    letGo();
    await pause();
    expect(farMeasured).toBe(0);
  });
});
