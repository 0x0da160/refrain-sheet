// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { AppState } from '../../../src/app/state';
import { cellsEntry, History } from '../../../src/core/workbook/history';
import { asCsv, doc } from '../../support/helpers';

function setup(csv = 'a,b,c\n1,2,3\n') {
  const state = new AppState();
  const tab = state.addTab('test.csv', doc(csv), null);
  return { state, tab };
}

describe('History', () => {
  it('push/undo/redo basics', () => {
    const history = new History();
    expect(history.canUndo).toBe(false);
    history.push(cellsEntry('x', [{ row: 0, col: 0, before: null, after: 'v' }]));
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.undo()?.label).toBe('x');
    expect(history.canRedo).toBe(true);
    expect(history.redo()?.label).toBe('x');
  });

  it('a new edit clears the redo stack', () => {
    const history = new History();
    history.push(cellsEntry('a', [{ row: 0, col: 0, before: null, after: '1' }]));
    history.undo();
    history.push(cellsEntry('b', [{ row: 0, col: 0, before: null, after: '2' }]));
    expect(history.canRedo).toBe(false);
  });

  it('ignores empty entries', () => {
    const history = new History();
    history.push(cellsEntry('empty', []));
    expect(history.canUndo).toBe(false);
  });

  it('names the latest entry, and remembers which entries were undone, across a clear', () => {
    const history = new History();
    expect(history.latest).toBeNull();
    const a = cellsEntry('a', [{ row: 0, col: 0, before: null, after: '1' }]);
    const b = cellsEntry('b', [{ row: 0, col: 0, before: '1', after: '2' }]);
    history.push(a);
    history.push(b);
    expect(history.latest).toBe(b);
    history.undo();
    expect(history.latest).toBe(a);
    expect([history.isUndone(a), history.isUndone(b)]).toEqual([false, true]);
    history.redo();
    expect(history.isUndone(b)).toBe(false);
    // Reading the file another way clears history without undoing anything.
    history.clear();
    expect(history.latest).toBeNull();
    expect([history.isUndone(a), history.isUndone(b)]).toEqual([false, false]);
    // An entry undone before a new edit dropped it from the redo stack stays undone.
    const c = cellsEntry('c', [{ row: 0, col: 0, before: '2', after: '3' }]);
    history.push(c);
    history.undo();
    history.push(cellsEntry('d', [{ row: 0, col: 0, before: '2', after: '4' }]));
    expect(history.isUndone(c)).toBe(true);
  });

  it('goes on past a save, and says what leads from the saved file to now', () => {
    const history = new History();
    const entry = (label: string) => cellsEntry(label, [{ row: 0, col: 0, before: null, after: label }]);
    const [a, b, c] = ['a', 'b', 'c'].map(entry);
    const since = (): string[] =>
      history.changesSinceSave.map(({ label, undone }) => (undone ? `-${label}` : label));
    history.push(a);
    history.push(b);
    expect(since()).toEqual(['a', 'b']);
    history.saved();
    expect(since()).toEqual([]);
    history.undo();
    expect(since()).toEqual(['-b']);
    history.undo();
    expect(since()).toEqual(['-b', '-a']);
    // Back to the file, step by step, leaves nothing to follow.
    history.redo();
    expect(since()).toEqual(['-b']);
    history.redo();
    expect(since()).toEqual([]);
    history.undo();
    history.push(c);
    expect(since()).toEqual(['-b', 'c']);
    expect(history.canRedo).toBe(false);
    history.saved();
    // Redone after a save it was undone before: done, not taken back.
    history.undo();
    history.saved();
    history.redo();
    expect(since()).toEqual(['c']);
    history.undo();
    expect(since()).toEqual([]);
  });

  it('counts what was done and undone while the file was written as done since the save', () => {
    const history = new History();
    const entry = (label: string) => cellsEntry(label, [{ row: 0, col: 0, before: null, after: label }]);
    const since = (): string[] =>
      history.changesSinceSave.map(({ label, undone }) => (undone ? `-${label}` : label));
    ['a', 'b', 'c'].map(entry).forEach((e) => history.push(e));
    const done = [...history.entries]; // the save begins
    history.undo();
    history.undo();
    history.push(entry('d'));
    history.saved(done);
    expect(since()).toEqual(['-c', '-b', 'd']);
    expect(history.entries.map(({ label }) => label)).toEqual(['a', 'd']);
    // Undone and done again as if the save had been over before.
    history.undo();
    expect(since()).toEqual(['-c', '-b']);
    history.undo();
    expect(since()).toEqual(['-c', '-b', '-a']);
    history.redo();
    history.redo();
    expect(since()).toEqual(['-c', '-b', 'd']);
  });

  it('drops the oldest steps from before a save when they hold very many cells, not the others', () => {
    const history = new History();
    const filled = (label: string, cells: number) =>
      cellsEntry(
        label,
        Array.from({ length: cells }, (_, row) => ({ row, col: 0, before: null, after: 'x' })),
      );
    history.push(filled('first', 1));
    history.push(filled('large', 400_000));
    history.push(filled('larger', 450_000));
    // Nothing goes while the file is not saved.
    expect(history.entries).toHaveLength(3);
    const done = [...history.entries];
    history.push(filled('meanwhile', 450_000));
    history.saved(done);
    // Nor does a step done while it was written, however many cells the steps before it hold.
    expect(history.entries.map(({ label }) => label)).toEqual(['larger', 'meanwhile']);
    history.saved();
    expect(history.entries.map(({ label }) => label)).toEqual(['meanwhile']);
  });

  it('keeps no step from before a save that a change of the rows or columns of a new CSV followed', () => {
    const { state, tab } = setup();
    tab.neverSaved = true;
    state.editCell(tab, 0, 0, 'before');
    expect(state.insertRows(tab, 1, 1)).toBe(true);
    state.editCell(tab, 0, 0, 'after');
    tab.history.saved();
    expect(tab.history.entries).toHaveLength(1);
    state.undo(tab);
    expect(tab.history.canUndo).toBe(false);
    expect(tab.doc.getValue(0, 0)).toBe('before');
  });
});

describe('undo/redo through AppState', () => {
  it('undoing an edit restores the original value and dirty state', () => {
    const { state, tab } = setup();
    state.editCell(tab, 0, 1, 'X');
    expect(tab.doc.getValue(0, 1)).toBe('X');
    expect(tab.doc.isDirty).toBe(true);
    state.undo(tab);
    expect(tab.doc.getValue(0, 1)).toBe('b');
    expect(tab.doc.isDirty).toBe(false);
    state.redo(tab);
    expect(tab.doc.getValue(0, 1)).toBe('X');
  });

  it('one commit of a cell edit is one undo step (typing is grouped per commit)', () => {
    const { state, tab } = setup();
    state.editCell(tab, 0, 0, 'typed value at commit');
    state.editCell(tab, 1, 0, 'second cell');
    state.undo(tab);
    expect(tab.doc.getValue(1, 0)).toBe('1');
    expect(tab.doc.getValue(0, 0)).toBe('typed value at commit');
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('a');
  });

  it('revert cell is undoable', () => {
    const { state, tab } = setup();
    state.editCell(tab, 0, 0, 'X');
    state.revertCell(tab, 0, 0);
    expect(tab.doc.getValue(0, 0)).toBe('a');
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('X');
  });

  it('revert all is a single atomic undo step', () => {
    const { state, tab } = setup();
    state.editCell(tab, 0, 0, 'X');
    state.editCell(tab, 0, 1, 'Y');
    state.editCell(tab, 1, 2, 'Z');
    state.revertAll(tab);
    expect(tab.doc.isDirty).toBe(false);
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('X');
    expect(tab.doc.getValue(0, 1)).toBe('Y');
    expect(tab.doc.getValue(1, 2)).toBe('Z');
    expect(asCsv(tab.doc).editCount).toBe(3);
  });

  it('bulk edits (Replace All) undo as one operation', () => {
    const { state, tab } = setup('x,x\nx,y\n');
    state.bulkEdit(
      tab,
      [
        { row: 0, col: 0, before: null, after: 'z' },
        { row: 0, col: 1, before: null, after: 'z' },
        { row: 1, col: 0, before: null, after: 'z' },
      ],
      'history.replaceAll',
    );
    expect(asCsv(tab.doc).editCount).toBe(3);
    state.undo(tab);
    expect(asCsv(tab.doc).editCount).toBe(0);
    state.redo(tab);
    expect(asCsv(tab.doc).editCount).toBe(3);
  });

  it('history is cleared when the tab shows another document', () => {
    const { state, tab } = setup();
    state.editCell(tab, 0, 0, 'X');
    state.setBaseline(tab, doc('new,baseline\n'));
    expect(tab.history.canUndo).toBe(false);
    expect(tab.doc.isDirty).toBe(false);
  });
});
