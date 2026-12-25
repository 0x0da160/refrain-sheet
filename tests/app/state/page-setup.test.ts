// SPDX-License-Identifier: MIT
/**
 * Giving a sheet its own page settings: undoable on a workbook, carried
 * through inserted, deleted and moved rows and columns, and refused where a
 * sheet cannot keep them. Those of a print without any are the browser's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPrintSettings, setPrintSettings } from '../../../src/app/settings';
import { AppState } from '../../../src/app/state';
import { canHoldPageSetup, pageSetupOf, setPageSetup } from '../../../src/app/state/page-setup';
import { DEFAULT_PRINT_SETTINGS } from '../../../src/core/print-layout';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { PageSetup } from '../../../src/core/workbook/page-setup';
import { doc as csvDoc } from '../../support/helpers';

function book() {
  const state = new AppState();
  const doc = RsfDocument.empty('b.rsf', 12, 5, 'Sheet1');
  const tab = state.addTab('b.rsf', doc, null);
  tab.readOnly = false;
  return { state, doc, tab };
}

const setup: PageSetup = {
  landscape: true,
  titleRows: { from: 0, to: 0 },
  rowBreaks: [4, 8],
  colBreaks: [2],
};

describe('page settings of a sheet', () => {
  it('are set and undone as one entry each, marking the file changed', () => {
    const { state, doc, tab } = book();
    expect(pageSetupOf(tab)).toBeNull();
    expect(setPageSetup(state, tab, {})).toBe(true);
    expect(setPageSetup(state, tab, setup)).toBe(true);
    expect(doc.isDirty).toBe(true);
    expect(setPageSetup(state, tab, { ...setup, scale: 100 })).toBe(false);
    state.undo(tab);
    expect(pageSetupOf(tab)).toEqual({});
    state.undo(tab);
    expect(pageSetupOf(tab)).toBeNull();
    state.redo(tab);
    state.redo(tab);
    expect(pageSetupOf(tab)).toEqual(setup);
  });

  it('go along with rows and columns, and come back when that is undone', () => {
    const { state, tab } = book();
    setPageSetup(state, tab, setup);
    const after = (change: () => unknown): PageSetup | null => {
      change();
      const now = pageSetupOf(tab);
      state.undo(tab);
      expect(pageSetupOf(tab)).toEqual(setup);
      state.redo(tab);
      expect(pageSetupOf(tab)).toEqual(now);
      state.undo(tab);
      return now;
    };
    expect(after(() => state.insertRows(tab, 0, 2))).toEqual({
      ...setup,
      titleRows: { from: 2, to: 2 },
      rowBreaks: [6, 10],
    });
    expect(after(() => state.deleteRows(tab, 0, 5))).toEqual({
      landscape: true,
      rowBreaks: [3],
      colBreaks: [2],
    });
    expect(after(() => state.deleteCols(tab, 0, 2))).toEqual({
      landscape: true,
      titleRows: { from: 0, to: 0 },
      rowBreaks: [4, 8],
    });
    expect(after(() => state.moveAxis(tab, 'row', 0, 1, 12))?.titleRows).toEqual({ from: 11, to: 11 });
  });

  it('are those of a copy of the sheet too, and of another sheet its own', () => {
    const { state, doc, tab } = book();
    setPageSetup(state, tab, setup);
    const copy = state.duplicateSheet(tab, doc.activeSheetId, 'Copy');
    expect(copy).toBeTruthy();
    expect(doc.sheets.map(({ pageSetup }) => pageSetup)).toEqual([setup, setup]);
  });

  it('have no place in a CSV table', () => {
    const state = new AppState();
    const tab = state.addTab('a.csv', csvDoc('a,b\n1,2\n'), null);
    tab.readOnly = false;
    expect(canHoldPageSetup(tab)).toBe(false);
    expect(pageSetupOf(tab)).toBeNull();
    expect(setPageSetup(state, tab, setup)).toBe(false);
  });
});

describe('the page settings last used in this browser', () => {
  const kept = new Map<string, string>();
  const stub = (): void => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    });
  };
  afterEach(() => {
    kept.clear();
    vi.unstubAllGlobals();
  });

  it('are remembered, but for what is about the rows, columns and pages of one sheet', () => {
    stub();
    expect(getPrintSettings()).toEqual(DEFAULT_PRINT_SETTINGS);
    setPrintSettings({ scope: 'file', page: { ...setup, paper: 'B5', firstPage: 7, header: '&F' } });
    expect(getPrintSettings()).toEqual({
      scope: 'file',
      page: { paper: 'B5', landscape: true, titleRows: { from: 0, to: 0 }, header: '&F' },
    });
  });

  it('are the usual ones when what is kept is none, or from before', () => {
    stub();
    for (const text of ['', 'no', '[]', '{"scope":"file"}', '{"paper":"A4","orientation":"portrait"}']) {
      setPrintSettings(DEFAULT_PRINT_SETTINGS);
      const [key] = kept.keys();
      kept.set(key, text);
      expect(getPrintSettings()).toEqual(DEFAULT_PRINT_SETTINGS);
    }
    setPrintSettings({ scope: 'no' as 'file', page: { landscape: true } });
    expect(getPrintSettings()).toEqual({ scope: 'sheet', page: { paper: 'A4', landscape: true } });
  });
});
