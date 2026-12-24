// SPDX-License-Identifier: MIT
/** Taking back a deletion of rows or columns: everything the cells had comes back with them. */
import { describe, expect, it } from 'vitest';
import { AppState, type Tab } from '../../src/app/state';
import type { CellStyle } from '../../src/core/workbook/cell-style';
import { RsfDocument } from '../../src/core/workbook/rsf-document';

const BOLD: CellStyle = { bold: true };
const RED: CellStyle = { textColor: '#ff0000' };

/** Five rows and columns with looks and comments on some cells. */
function setup(): { state: AppState; tab: Tab; doc: RsfDocument } {
  const state = new AppState();
  const rows = Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => `${r}${c}`));
  const doc = RsfDocument.fromValues('book.rsf', ',', rows, 5);
  const tab = state.addTab('book.rsf', doc, null);
  const cells: Array<[number, number]> = [
    [0, 0],
    [1, 1],
    [2, 3],
    [3, 3],
    [4, 4],
  ];
  state.pushEntry(tab, {
    label: 'x',
    ops: [
      {
        type: 'styles',
        changes: cells.map(([row, col], i) => ({ row, col, before: null, after: i % 2 ? RED : BOLD })),
      },
      {
        type: 'comments',
        changes: cells.map(([row, col]) => ({ row, col, before: null, after: `note ${row}${col}` })),
      },
    ],
  });
  return { state, tab, doc };
}

const contents = ({ activeSheet: sheet }: RsfDocument) => ({
  values: Array.from({ length: sheet.rowCount }, (_, r) =>
    Array.from({ length: sheet.columnCount }, (_, c) => sheet.getValue(r, c)),
  ),
  styles: sheet.collectStyles().sort(([a], [b]) => a - b),
  comments: sheet.collectComments().sort(([a], [b]) => a - b),
});

describe('undoing a deletion', () => {
  it.each<[string, (state: AppState, tab: Tab) => boolean]>([
    ['rows', (state, tab) => state.deleteRows(tab, 1, 2)],
    [
      'separate rows',
      (state, tab) =>
        state.deleteRowBlocks(
          tab,
          [1, 3].map((index) => ({ index, count: 1 })),
        ),
    ],
    ['columns', (state, tab) => state.deleteCols(tab, 3, 2)],
  ])('gives the cells of %s their looks and comments back', (_, remove) => {
    const { state, tab, doc } = setup();
    const before = contents(doc);
    expect(remove(state, tab)).toBe(true);
    const after = contents(doc);
    expect(after.styles.length).toBeLessThan(before.styles.length);
    expect(after.comments.length).toBeLessThan(before.comments.length);
    state.undo(tab);
    expect(contents(doc)).toEqual(before);
    state.redo(tab);
    expect(contents(doc)).toEqual(after);
    state.undo(tab);
    expect(contents(doc)).toEqual(before);
  });

  it('brings back more rows than one call can be given', () => {
    const state = new AppState();
    const rows = Array.from({ length: 200_000 }, (_, r) => [String(r)]);
    const doc = RsfDocument.fromValues('book.rsf', ',', rows, 1);
    const tab = state.addTab('book.rsf', doc, null);
    state.editCell(tab, 199_999, 0, '=A2');
    state.deleteRows(tab, 1, 180_000);
    expect(doc.rowCount).toBe(20_000);
    state.undo(tab);
    expect(doc.rowCount).toBe(200_000);
    expect([1, 50_000, 50_001, 180_000, 180_001].map((row) => doc.getValue(row, 0))).toEqual([
      '1',
      '50000',
      '50001',
      '180000',
      '180001',
    ]);
    expect(doc.getDisplayValue(199_999, 0)).toBe('1');
  });
});
