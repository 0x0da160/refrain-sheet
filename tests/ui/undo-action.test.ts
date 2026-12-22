// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The Undo button of a toast undoes the change it reports, and nothing else. */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { undoAction } from '../../src/ui/shell/undo-action';

function setup() {
  const state = new AppState();
  const tab = state.addTab('b.rsf', RsfDocument.empty('b.rsf', 5, 5), null);
  tab.readOnly = false;
  state.bulkEdit(tab, [{ row: 0, col: 0, before: '', after: 'first' }], 'history.editCell');
  return { state, tab };
}

describe('undoAction', () => {
  it('undoes the reported change and then gives the focus back', () => {
    const { state, tab } = setup();
    const afterwards = vi.fn();
    const action = undoAction(state, tab, afterwards);
    expect(action.applies()).toBe(true);
    action.run();
    expect(tab.doc.getValue(0, 0)).toBe('');
    expect(afterwards).toHaveBeenCalledTimes(1);
    expect(action.applies()).toBe(false);
  });

  it('stops applying after another change, and while another file is in front', () => {
    const { state, tab } = setup();
    const action = undoAction(state, tab, () => {});
    state.addTab('c.rsf', RsfDocument.empty('c.rsf', 5, 5), null);
    expect(action.applies()).toBe(false);
    state.activateTab(tab.id);
    expect(action.applies()).toBe(true);
    state.bulkEdit(tab, [{ row: 1, col: 0, before: '', after: 'second' }], 'history.editCell');
    expect(action.applies()).toBe(false);
  });
});
