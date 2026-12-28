// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Groups of rows and columns while a person works: making and undoing them,
 * folding and opening them, where their buttons are, and what the other
 * commands do to them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandId } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { hideLines } from '../../../src/app/state/hidden-lines';
import {
  foldGroups,
  groupButtons,
  groupsOf,
  placeButtons,
  regroup,
} from '../../../src/app/state/line-groups';
import { type HiddenSpans, spanToText } from '../../../src/core/workbook/hidden-lines';
import { groupList } from '../../../src/core/workbook/line-groups';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';
import { numbers } from '../../support/xlsx-edits';

type Axis = 'row' | 'col';

/** An open worksheet whose cells hold their own names. */
function open(rows = 9, cols = 6) {
  const notify = vi.fn();
  const values = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (__, c) => `${String.fromCharCode(97 + c)}${r + 1}`),
  );
  const sheet = openRsfSheet(values, editingUi({ notify, confirm: async () => true }));
  const { state, commands, tab, doc } = sheet;
  const select = (text: string): void => {
    const { top, left, bottom, right } = parsePrintArea(text)!;
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  const said = (axis: Axis): string =>
    groupList(groupsOf(tab, axis))
      .map((group) => `${group.level} ${spanToText(group, axis)}${group.folded ? '*' : ''}`)
      .join(' | ');
  const hidden = (axis: Axis): string =>
    (doc.activeSheet[axis === 'row' ? 'hiddenRows' : 'hiddenCols'] as HiddenSpans)
      .map((span) => spanToText(span, axis))
      .join(' ');
  return {
    ...sheet,
    notify,
    select,
    rows: () => said('row'),
    cols: () => said('col'),
    hiddenRows: () => hidden('row'),
    hiddenCols: () => hidden('col'),
    /** `6: 2:5`: the row, or column, each button is on, and the lines of its groups. */
    buttons: (axis: Axis) =>
      [...groupButtons(state, tab, axis)].map(
        ([line, groups]) =>
          `${spanToText({ from: line, to: line }, axis).split(':')[0]}: ${groups.map((group) => spanToText(group, axis)).join(' ')}`,
      ),
    why: (id: CommandId) => commands.disabledReason(id),
    async run(id: CommandId, text = ''): Promise<void> {
      if (text) select(text);
      await commands.run(id);
    },
  };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('making and undoing groups', () => {
  it('puts the selected rows or columns in a group, one inside another, each as one undo step', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A2:C7');
    await sheet.run('sheet.groupRows', 'B3:B4');
    await sheet.run('sheet.groupCols', 'B2:C2');
    expect([sheet.rows(), sheet.cols()]).toEqual(['1 2:7 | 2 3:4', '1 B:C']);
    expect(sheet.tab.history.entries.map(({ label }) => label)).toEqual([
      'history.group.row',
      'history.group.row',
      'history.group.col',
    ]);
    sheet.state.undo(sheet.tab);
    sheet.state.undo(sheet.tab);
    expect([sheet.rows(), sheet.cols()]).toEqual(['1 2:7', '']);
    sheet.state.redo(sheet.tab);
    expect(sheet.rows()).toBe('1 2:7 | 2 3:4');
  });

  it('takes the selected ones out of their innermost group, and shows what is in no folded one then', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A2:A7');
    await sheet.run('sheet.groupRows', 'A3:A4');
    await sheet.run('sheet.toggleGroup', 'A3');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 2:7 | 2 3:4*', '3:4']);
    await sheet.run('sheet.ungroupRows', 'A2:A5');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 3:4* | 1 6:7', '3:4']);
    await sheet.run('sheet.ungroupRows', 'A2:A5');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 6:7', '']);
  });

  it('says why it cannot', async () => {
    const sheet = open();
    expect(sheet.why('sheet.ungroupRows')).toBe(t('menu.groups.noneTooltip.row'));
    expect(sheet.why('sheet.ungroupCols')).toBe(t('menu.groups.noneTooltip.col'));
    expect(sheet.why('sheet.toggleGroup')).toBe(t('menu.groups.noneHereTooltip'));
    expect(sheet.why('sheet.foldGroups')).toBe(t('menu.groups.noneTooltip'));
    for (let depth = 0; depth < 7; depth++) await sheet.run('sheet.groupRows', 'A3:A4');
    expect(sheet.why('sheet.groupRows')).toBe(t('menu.groups.deepestTooltip'));
    expect(sheet.why('sheet.openGroups')).toBe(t('menu.groups.openTooltip'));
    sheet.state.addTab('a.csv', csvDoc('a,b\r\n1,2\r\n'), null);
    expect(sheet.why('sheet.groupRows')).toBe(t('menu.groups.csvOnlyTooltip'));
    expect(sheet.why('sheet.groupButtonsAbove')).toBe(t('menu.groups.csvOnlyTooltip'));
  });
});

describe('folding and opening groups', () => {
  it('hides the rows of a group, or shows them, from inside it and from its button', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A3:A5');
    await sheet.run('sheet.toggleGroup', 'B4');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 3:5*', '3:5']);
    expect(sheet.tab.selection?.row).toBe(5);
    await sheet.run('sheet.toggleGroup');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 3:5', '']);
    await sheet.run('sheet.toggleGroup', 'A6');
    expect(sheet.hiddenRows()).toBe('3:5');
    sheet.state.undo(sheet.tab);
    expect(sheet.hiddenRows()).toBe('');
  });

  it('keeps the groups in a folded one as they were', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A2:A7');
    await sheet.run('sheet.groupRows', 'A3:A4');
    await sheet.run('sheet.toggleGroup', 'A3');
    await sheet.run('sheet.toggleGroup', 'A2');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 2:7* | 2 3:4*', '2:7']);
    await sheet.run('sheet.toggleGroup', 'A8');
    expect([sheet.rows(), sheet.hiddenRows()]).toEqual(['1 2:7 | 2 3:4*', '3:4']);
  });

  it('folds and opens all of them at one time, rows and columns', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A2:A3');
    await sheet.run('sheet.groupRows', 'A6:A7');
    await sheet.run('sheet.groupCols', 'B1:C1');
    await sheet.run('sheet.foldGroups');
    expect([sheet.hiddenRows(), sheet.hiddenCols()]).toEqual(['2:3 6:7', 'B:C']);
    expect(sheet.why('sheet.foldGroups')).toBe(t('menu.groups.foldedTooltip'));
    await sheet.run('sheet.openGroups');
    expect([sheet.hiddenRows(), sheet.hiddenCols()]).toEqual(['', '']);
    sheet.state.undo(sheet.tab);
    expect([sheet.hiddenRows(), sheet.hiddenCols()]).toEqual(['2:3 6:7', 'B:C']);
  });

  it('never leaves nothing to see', async () => {
    const sheet = open(3, 3);
    await sheet.run('sheet.groupRows', 'A1:A3');
    await sheet.run('sheet.toggleGroup');
    expect(sheet.notify).toHaveBeenCalledWith(t('notify.hidesAll.row'), 'warn');
    expect(sheet.hiddenRows()).toBe('');
  });

  it('goes with hiding and showing the same rows', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A3:A4');
    await sheet.run('sheet.hideRows', 'A3:A4');
    expect(sheet.rows()).toBe('1 3:4*');
    await sheet.run('sheet.showAllHidden');
    expect(sheet.rows()).toBe('1 3:4');
  });
});

describe('the buttons of groups', () => {
  it('are on the next row or column that is shown, or the last one of the sheet', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A2:A4');
    await sheet.run('sheet.groupRows', 'A3:A4');
    await sheet.run('sheet.groupRows', 'A8:A9');
    await sheet.run('sheet.groupCols', 'B1:C1');
    expect(sheet.buttons('row')).toEqual(['5: 2:4 3:4', '9: 8:9']);
    expect(sheet.buttons('col')).toEqual(['D: B:C']);
    await sheet.run('sheet.hideRows', 'A5');
    expect(sheet.buttons('row')).toEqual(['6: 2:4 3:4', '9: 8:9']);
    await sheet.run('sheet.toggleGroup', 'A9');
    // Folded, the group at the end of the sheet has its button on the row before it.
    expect(sheet.buttons('row')).toEqual(['6: 2:4 3:4', '7: 8:9']);
  });

  it('are before the groups when that is asked for, as one undo step', async () => {
    const sheet = open();
    await sheet.run('sheet.groupRows', 'A3:A4');
    await sheet.run('sheet.groupCols', 'B1:C1');
    await sheet.run('sheet.groupButtonsAbove');
    await sheet.run('sheet.groupButtonsLeft');
    expect([sheet.buttons('row'), sheet.buttons('col')]).toEqual([['2: 3:4'], ['A: B:C']]);
    await sheet.run('sheet.toggleGroup', 'A2');
    expect(sheet.hiddenRows()).toBe('3:4');
    sheet.state.undo(sheet.tab);
    sheet.state.undo(sheet.tab);
    expect([sheet.buttons('row'), sheet.buttons('col')]).toEqual([['2: 3:4'], ['D: B:C']]);
  });
});

describe('groups when rows and columns are inserted, deleted and moved', () => {
  it('go with their rows, and take back what was deleted when it is undone', () => {
    const sheet = open();
    const { state, tab } = sheet;
    sheet.select('A3:A6');
    state.pushEntry(tab, {
      label: 'x',
      sheetId: sheet.doc.activeSheetId,
      ops: [
        {
          type: 'lineGroups',
          axis: 'row',
          before: sheet.doc.activeSheet.rowGroups,
          after: { levels: [{ lines: [{ from: 2, to: 5 }], folded: [] }], buttonBefore: false },
          sheetId: sheet.doc.activeSheetId,
        },
      ],
    });
    state.insertRows(tab, 4, 2);
    expect(sheet.rows()).toBe('1 3:8');
    state.insertRows(tab, 0, 1);
    expect(sheet.rows()).toBe('1 4:9');
    state.deleteRows(tab, 7, 2);
    expect(sheet.rows()).toBe('1 4:7');
    state.undo(tab);
    expect(sheet.rows()).toBe('1 4:9');
    state.deleteRows(tab, 2, 8);
    expect(sheet.rows()).toBe('');
    state.undo(tab);
    expect(sheet.rows()).toBe('1 4:9');
  });

  it('are the same again after any changes are undone, and done again', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const next = numbers(seed);
      const { state, tab, doc } = open(10, 8);
      const now = (): unknown => {
        const { rowGroups, colGroups, hiddenRows, hiddenCols } = doc.activeSheet;
        return structuredClone([rowGroups, colGroups, hiddenRows, hiddenCols, doc.rowCount, doc.columnCount]);
      };
      const seen = [now()];
      for (let step = 0; step < 20; step++) {
        const axis = next(2) === 0 ? 'row' : 'col';
        const count = axis === 'row' ? doc.rowCount : doc.columnCount;
        const from = next(count);
        const to = Math.min(count - 1, from + next(4));
        const groups = groupList(groupsOf(tab, axis));
        const target = groups.length > 0 ? [groups[next(groups.length)]] : [];
        const steps = tab.history.entries.length;
        [
          () => regroup(state, tab, axis, { from, to }, 1),
          () => regroup(state, tab, axis, { from, to }, 1),
          () => regroup(state, tab, axis, { from, to }, -1),
          () => foldGroups(state, tab, { [axis]: target }, true),
          () => foldGroups(state, tab, { [axis]: target }, false),
          () => (axis === 'row' ? state.insertRows(tab, from, 2) : state.insertCols(tab, from, 2)),
          () =>
            count > 5 && (axis === 'row' ? state.deleteRows(tab, from, 2) : state.deleteCols(tab, from, 2)),
          () => hideLines(state, tab, axis, [{ from, to }]),
          () => placeButtons(state, tab, axis, next(2) === 0),
          () => state.moveAxis(tab, axis, from, to - from + 1, next(count + 1)),
        ][next(10)]();
        if (tab.history.entries.length > steps) seen.push(now());
      }
      const back = [...seen].reverse();
      for (const [i, before] of back.entries()) {
        expect(now(), `seed ${seed}, undone ${i}`).toEqual(before);
        state.undo(tab);
      }
      for (const [i, after] of seen.entries()) {
        expect(now(), `seed ${seed}, done again ${i}`).toEqual(after);
        state.redo(tab);
      }
    }
  });
});
