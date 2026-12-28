// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The lines of a sheet's cells, joined where they meet (`src/ui/grid/line-joints.ts`). Every column is 100px wide. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { Grid, ROW_HEIGHT } from '../../../src/ui/grid';
import { stubUi } from '../../support/stub-ui';

const RED = '#cc0000';

/** A box of thick lines around the cells from `top`, `left` to `bottom`, `right`, as a file has it. */
function boxed(
  doc: RsfDocument,
  [top, left, bottom, right]: readonly [number, number, number, number],
): void {
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const style: CellStyle = {
        ...(row === top ? { borderTop: RED, borderTopWidth: 'thick' } : {}),
        ...(row === bottom ? { borderBottom: RED, borderBottomWidth: 'thick' } : {}),
        ...(col === left ? { borderLeft: RED, borderLeftWidth: 'thick' } : {}),
        ...(col === right ? { borderRight: RED, borderRightWidth: 'thick' } : {}),
      };
      doc.setCellStyleOn(undefined, row, col, style);
    }
  }
}

function setup(prepare: (doc: RsfDocument, state: AppState) => void) {
  const state = new AppState();
  const grid = new Grid(state, new Commands(state, stubUi(), document));
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  const doc = RsfDocument.empty('t.rsf', 6, 5);
  const tab = state.addTab('t.rsf', doc, null);
  tab.colWidths = [100, 100, 100, 100, 100];
  prepare(doc, state);
  grid.refresh();
  /** The joints of a row: how far the right edge of each is from the first column, and how wide and high it is. */
  const joints = (row: number, within = '.vgrid-row, .vgrid-stickyrow'): number[][] => {
    const rowEl = [...grid.element.querySelectorAll<HTMLElement>(within)].find(
      (el) => el.dataset.row === String(row) && !el.classList.contains('merge-row'),
    )!;
    const head = parseFloat(rowEl.querySelector<HTMLElement>('.vrowhead')!.style.width);
    return [...rowEl.querySelectorAll<HTMLElement>('.line-joint')].map((node) => {
      const pinned = node.closest('.line-joints') !== null;
      const right = parseFloat(node.style.right);
      return [
        pinned ? -right : parseFloat(rowEl.style.width) - right - head,
        parseFloat(node.style.borderLeftWidth) + parseFloat(node.style.width),
        parseFloat(node.style.borderBottomWidth),
      ];
    });
  };
  return { grid, state, doc, tab, joints };
}

beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());

describe('the lines of a box', () => {
  it('meet at its top left corner, in the cell that has none of them', () => {
    const { joints, grid } = setup((doc) => boxed(doc, [2, 1, 3, 3]));
    // Along the top, from the corner on (3px in the cell before) to the other one.
    expect(joints(1)).toEqual([[400, 3 + 300, 3]]);
    // The gridline of the first row does not cut the lines down.
    expect(joints(2)).toEqual([
      [100, 3, 1],
      [400, 3, 1],
    ]);
    // The last cell has both of its lines: the rest of the bottom only runs on into it.
    expect(joints(3)).toEqual([[300 + 1, 3 + 200 + 1, 3]]);
    expect(joints(4)).toEqual([]);
    const node = grid.element.querySelector<HTMLElement>('.line-joint')!;
    expect(node.style.borderBottom).toContain('solid');
    expect(node.getAttribute('aria-hidden')).toBe('true');
  });

  it('are drawn again when they change, and are gone with the box', () => {
    const { joints, doc, grid } = setup((it) => boxed(it, [2, 1, 3, 3]));
    for (let row = 2; row <= 3; row++) {
      for (let col = 1; col <= 3; col++) doc.setCellStyleOn(undefined, row, col, null);
    }
    grid.refresh();
    expect([1, 2, 3].map((row) => joints(row))).toEqual([[], [], []]);
    expect(grid.element.querySelector('.line-joint')).toBeNull();
  });

  it('are drawn over a merged cell at its corner', () => {
    const { grid } = setup((doc) => {
      doc.activeSheet.merges = [{ top: 0, left: 0, bottom: 1, right: 0 }];
      doc.setCell(0, 0, 'joined');
      boxed(doc, [2, 1, 3, 3]);
    });
    const over = grid.element.querySelectorAll<HTMLElement>('.merge-row > .line-joint');
    expect([...over].map(({ style }) => [style.width, style.borderLeftWidth])).toEqual([['0px', '3px']]);
  });

  it('stay with the pinned columns', () => {
    const { joints, grid } = setup((doc, state) => {
      boxed(doc, [2, 1, 3, 3]);
      state.setTabFreeze(state.activeTab!, { rows: 0, cols: 2 });
    });
    const layer = grid.element.querySelector<HTMLElement>('.vgrid-row[data-row="1"] > .line-joints')!;
    expect(layer.previousElementSibling!.classList.contains('vrowhead')).toBe(true);
    expect(joints(1)[0]).toEqual([200 + 1, 3 + 100 + 1, 3]);
    expect(joints(1)).toHaveLength(2);
  });

  it('are not looked for in a sheet without lines', () => {
    const { grid } = setup((doc) => doc.setCell(1, 1, 'x'));
    expect(grid.element.querySelector('.line-joint, .line-joints')).toBeNull();
    expect(grid.element.querySelector<HTMLElement>('.vgrid-row')!.style.height).toBe(`${ROW_HEIGHT}px`);
  });
});
