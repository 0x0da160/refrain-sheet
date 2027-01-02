// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * "Go to Cell…" (Search menu): jump the selection straight to a typed cell
 * reference, on both CSV and RSF tabs, with live validation and no document
 * mutation (see #236).
 */
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

function gridSetup(ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  commands.gridActions = {
    autoFitSelectedColumns: () => grid.autoFitSelectedColumns(),
    autoFitAllColumns: (tab) => grid.autoFitAllColumns(tab),
    refitColumns: vi.fn(async () => {}),
    fitFilterHeadings: (tab) => grid.fitFilterHeadings(tab),
    goToCell: (row, col) => grid.reveal(row, col),
    commitTyping: () => grid.commitEditor(),
    finishTyping: () => grid.finishEditing(true),
  };
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  return { state, commands, grid };
}

describe('Go to Cell', () => {
  it('is disabled with no tab open, enabled once a tab is open', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    expect(commands.isEnabled('search.goToCell')).toBe(false);
    state.addTab('s.csv', doc('a,b\nc,d\n'), null);
    expect(commands.isEnabled('search.goToCell')).toBe(true);
  });

  it('moves the selection to the typed reference on a CSV tab', async () => {
    const prompt = vi.fn(async () => 'B2');
    const { state, commands } = gridSetup(stubUi({ promptGoToCell: prompt }));
    const tab = state.addTab('s.csv', doc('a,b\nc,d\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('search.goToCell');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(tab.selection).toEqual({ row: 1, col: 1 });
  });

  it('moves the selection on an RSF tab too — pure navigation is not RSF-only', async () => {
    const prompt = vi.fn(async () => 'A2');
    const { state, commands } = gridSetup(stubUi({ promptGoToCell: prompt }));
    const rsf = RsfDocument.empty('book', 3, 2, 'Sheet1');
    const tab = state.addTab('book.rsf', rsf, null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('search.goToCell');
    expect(tab.selection).toEqual({ row: 1, col: 0 });
  });

  it('seeds the prompt with the current cell and does nothing when cancelled', async () => {
    const prompt = vi.fn(async () => null);
    const { state, commands } = gridSetup(stubUi({ promptGoToCell: prompt }));
    const tab = state.addTab('s.csv', doc('a,b\nc,d\n'), null);
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.run('search.goToCell');
    expect(prompt).toHaveBeenCalledWith('A2', expect.any(Function));
    expect(tab.selection).toEqual({ row: 1, col: 0 });
  });

  it('validate() rejects an unparsable reference and one outside the worksheet', async () => {
    let validate: ((text: string) => string | null) | undefined;
    const prompt = vi.fn(async (_suggestion: string, v: (text: string) => string | null) => {
      validate = v;
      return null;
    });
    const { state, commands } = gridSetup(stubUi({ promptGoToCell: prompt }));
    const tab = state.addTab('s.csv', doc('a,b\nc,d\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('search.goToCell');
    expect(validate).toBeDefined();
    expect(validate!('not a ref')).not.toBeNull();
    expect(validate!('Z100')).not.toBeNull();
    expect(validate!('B2')).toBeNull();
  });

  it('takes the name of cells in a workbook, on another worksheet too', async () => {
    let validate!: (text: string) => string | null;
    const prompt = vi.fn(async (_: string, own: (text: string) => string | null) => {
      validate = own;
      return ' prices ';
    });
    const { state, commands } = gridSetup(stubUi({ promptGoToCell: prompt }));
    const rsf = RsfDocument.empty('book', 5, 3, 'Sheet1');
    rsf.insertSheetAt(1, rsf.createWorksheetFromValues('Data', [['1'], ['2'], ['3']], 1));
    rsf.setNames([
      { name: 'Prices', formula: '=Data!$A$2:$A$3', sheetId: null },
      { name: 'Rate', formula: '=0.5', sheetId: null },
    ]);
    const tab = state.addTab('book.rsf', rsf, null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('search.goToCell');
    expect(rsf.activeSheet.name).toBe('Data');
    expect(state.selectedRange(tab)).toEqual({ top: 1, left: 0, bottom: 2, right: 0 });
    expect([validate('Prices'), validate('A1')]).toEqual([null, null]);
    // A name of no cells, and none at all.
    expect(validate('Rate')).toBe(t('goToCell.error.invalidOrName'));
    expect(validate('Other')).toBe(t('goToCell.error.invalidOrName'));
  });
});
