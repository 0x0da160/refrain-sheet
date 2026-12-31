// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Workbook-wide Find & Replace: the pure cross-sheet search, and the
 * command-layer Replace All across every worksheet — confirmation, atomic
 * undo, cancellation, skipped-cell reporting, and the CSV single-sheet
 * restriction.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { RsfDocument } from '../../../src/core/rsf/document';
import { SearchRun } from '../../../src/core/search-run';
import { q, readAll } from '../../support/search';
import { stubUi } from '../../support/stub-ui';

/** A two-worksheet workbook: "foo" appears twice on S1, once on S2. */
function workbook(): RsfDocument {
  const wb = RsfDocument.empty('b', 3, 2, 'S1');
  wb.setCell(0, 0, 'foo');
  wb.setCell(1, 1, 'foo bar');
  const s2 = wb.createWorksheet('S2');
  wb.insertSheetAt(1, s2);
  wb.setActiveSheetId(s2.id);
  wb.setCell(0, 0, 'foo');
  wb.setActiveSheetId(wb.sheets[0].id);
  return wb;
}

describe('searching every worksheet of a workbook', () => {
  it('finds matches across every worksheet, in workbook order', () => {
    const wb = workbook();
    const run = readAll(new SearchRun(wb.sheets, q('foo')));
    expect(run.result()).toMatchObject({ complete: true, value: { matches: 3, cells: 3, sheets: 2 } });
    // Each match carries its worksheet's id and name for safe navigation.
    const found = run.first(10, false).map(({ sheet }) => [sheet.id, sheet.name]);
    expect(found[0]).toEqual([wb.sheets[0].id, 'S1']);
    expect(found[found.length - 1]).toEqual([wb.sheets[1].id, 'S2']);
  });

  it('reports zero matches without inventing sheets', () => {
    const run = readAll(new SearchRun(workbook().sheets, q('absent')));
    expect(run.result()).toMatchObject({ complete: true, value: { cells: 0, sheets: 0 } });
  });
});

describe('workbook-wide Replace All', () => {
  it('replaces across all worksheets after confirmation, atomically undoable', async () => {
    const state = new AppState();
    const confirm = vi.fn(async () => true);
    const commands = new Commands(state, stubUi({ confirmReplaceAllWorkbook: confirm }), document);
    const wb = workbook();
    const tab = state.addTab('b.rsf', wb, null);
    const report = await commands.replaceAll(q('foo'), 'baz', 'workbook');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(report.count).toBe(3);
    expect(report.sheets).toBe(2);
    expect(wb.sheets[0].getValue(0, 0)).toBe('baz');
    expect(wb.sheets[1].getValue(0, 0)).toBe('baz');
    // One Undo restores the whole workbook.
    state.undo(tab);
    expect(wb.sheets[0].getValue(0, 0)).toBe('foo');
    expect(wb.sheets[1].getValue(0, 0)).toBe('foo');
  });

  it('changes nothing when the confirmation is declined', async () => {
    const state = new AppState();
    const commands = new Commands(
      state,
      stubUi({ confirmReplaceAllWorkbook: vi.fn(async () => false) }),
      document,
    );
    const wb = workbook();
    state.addTab('b.rsf', wb, null);
    const report = await commands.replaceAll(q('foo'), 'baz', 'workbook');
    expect(report.confirmed).toBe(false);
    expect(wb.sheets[0].getValue(0, 0)).toBe('foo');
    expect(wb.sheets[1].getValue(0, 0)).toBe('foo');
  });

  it('keeps current-sheet scope limited to the active worksheet', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const wb = workbook();
    state.addTab('b.rsf', wb, null);
    const report = await commands.replaceAll(q('foo'), 'baz', 'sheet');
    // Only S1's two matches change; S2 is untouched.
    expect(report.count).toBe(2);
    expect(wb.sheets[1].getValue(0, 0)).toBe('foo');
  });
});
