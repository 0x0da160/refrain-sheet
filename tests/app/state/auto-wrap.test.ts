// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Committing a cell value that contains a line break makes that cell of a
 * worksheet wrap its text, as part of the same undoable edit; the other cells
 * stay as they are. The decision is made on the displayed value, never on
 * formula source. A CSV table, whose cells have no look, wraps as a whole:
 * local view state that never changes its bytes.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { decodeRsfWorkbook } from '../../../src/core/rsf/codec';
import { doc as csvDoc } from '../../support/helpers';

beforeEach(() => {
  localStorage.clear();
});

function rsfTab(state: AppState): ReturnType<AppState['addTab']> {
  const doc = RsfDocument.empty('b', 3, 2, 'S1');
  return state.addTab('b.rsf', doc, null);
}

const lookOf = (tab: ReturnType<AppState['addTab']>, row = 0, col = 0): unknown =>
  (tab.doc as RsfDocument).getStyle(row, col);

describe('auto-enable wrap on newline entry', () => {
  it('makes the cell whose edit commits a literal newline wrap, and no other', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    state.editCell(tab, 0, 0, 'line one\nline two');
    expect(lookOf(tab)).toEqual({ wrap: true });
    expect(lookOf(tab, 0, 1)).toBeNull();
    expect(state.wrapCells).toBe(false);
  });

  it('leaves the look of a cell with a single-line value alone', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    state.editCell(tab, 0, 0, 'single line');
    expect(lookOf(tab)).toBeNull();
  });

  it('leaves alone a cell that a person keeps on one line or shrinks, and a sheet that wraps', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    const doc = tab.doc as RsfDocument;
    doc.setCellStyleOn(undefined, 0, 0, { wrap: false });
    doc.setCellStyleOn(undefined, 0, 1, { shrink: true });
    state.editCell(tab, 0, 0, 'a\nb');
    state.editCell(tab, 0, 1, 'a\nb');
    expect([lookOf(tab), lookOf(tab, 0, 1)]).toEqual([{ wrap: false }, { shrink: true }]);
    state.setWrapCells(true);
    state.editCell(tab, 1, 0, 'a\nb');
    expect(lookOf(tab, 1, 0)).toBeNull();
  });

  it('undo restores both the value and the previous look', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    (tab.doc as RsfDocument).setCellStyleOn(undefined, 0, 0, { bold: true });
    state.editCell(tab, 0, 0, 'a\nb');
    expect(lookOf(tab)).toEqual({ bold: true, wrap: true });
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('');
    expect(lookOf(tab)).toEqual({ bold: true });
    state.redo(tab);
    expect(lookOf(tab)).toEqual({ bold: true, wrap: true });
  });

  it('decides on the displayed value, not formula source', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    // A formula whose *result* contains a newline makes its cell wrap…
    state.editCell(tab, 0, 0, '="x\ny"');
    expect(lookOf(tab)).toEqual({ wrap: true });
    // …but a formula that shows one line does not.
    state.editCell(tab, 0, 1, '=CONCAT("a","b")');
    expect(lookOf(tab, 0, 1)).toBeNull();
  });

  it('leaves a formula alone that only follows the cells it names', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    state.editCell(tab, 0, 0, 'a\nb');
    (tab.doc as RsfDocument).setCell(1, 1, '=A1&"c"');
    expect(state.insertRows(tab, 0, 1)).toBe(true);
    expect(tab.doc.getValue(2, 1)).toBe('=A2&"c"');
    expect([lookOf(tab, 1, 0), lookOf(tab, 2, 1)]).toEqual([{ wrap: true }, null]);
  });

  it('covers every cell of a paste', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    const changes = ['a\nb', 'c', 'd\ne'].map((after, row) => ({ row, col: 0, before: '', after }));
    state.bulkEdit(tab, changes, 'history.paste');
    expect([0, 1, 2].map((row) => lookOf(tab, row))).toEqual([{ wrap: true }, null, { wrap: true }]);
  });

  it('persists it in the RSF container', () => {
    const state = new AppState();
    const tab = rsfTab(state);
    state.editCell(tab, 0, 0, 'a\nb');
    const decoded = decodeRsfWorkbook((tab.doc as RsfDocument).toBytes());
    expect(decoded.ok && decoded.data.sheets[0].styles?.collect()).toEqual([[0, 0, { wrap: true }]]);
    expect(decoded.ok && decoded.data.sheets[0].display?.wrap).toBeFalsy();
  });

  it('turns wrapping on for a whole CSV table, in the same undoable edit', () => {
    const state = new AppState();
    const tab = state.addTab('a.csv', csvDoc('a,b\n1,2\n'), null);
    state.editCell(tab, 0, 0, 'a\nb');
    expect(state.wrapCells).toBe(true);
    state.undo(tab);
    expect(state.wrapCells).toBe(false);
  });

  it('keeps CSV wrapping as local state without changing bytes', () => {
    const state = new AppState();
    const original = 'a,b\n1,2\n';
    const doc = csvDoc(original);
    const tab = state.addTab('a.csv', doc, null);
    // CSV cannot hold a literal newline in a field without quoting; editing to
    // a multiline value is still a local view concern and must not corrupt the
    // saved bytes of unedited cells. Here we just assert the wrap toggle is
    // local and the document stays a CSV.
    state.setWrapCells(true);
    expect(state.wrapCells).toBe(true);
    expect(tab.doc.kind).toBe('csv');
  });
});
