// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A locked worksheet with cells left open, such as a form: what goes into them, and how Tab goes from one to the next. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipboardController } from '../../../src/app/clipboard-controller';
import type { CommandId } from '../../../src/app/commands';
import { nextUnlocked } from '../../../src/app/state/unlocked-cells';
import type { CellRange } from '../../../src/core/clipboard';
import { cellLabel } from '../../../src/core/formula';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import { openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const VALUES = [
  ['Name', '', 'Date', ''],
  ['Sum', '=B1', '', 'x'],
  ['', '', '', ''],
];

/** The locked form, with `open` cells that can be filled in; `asked` counts the offers to unlock it. */
function form(open: string) {
  const sheet = openRsfSheet(VALUES);
  const { state, commands, tab, doc } = sheet;
  const warn = vi.fn();
  state.warnBlocked = warn;
  for (const cell of open.split(' ').filter(Boolean)) {
    doc.activeSheet.setStyle(...place(cell), { unlocked: true });
  }
  state.setSheetLocked(tab, doc.activeSheetId, true);
  const steps = tab.history.entries.length;
  const select = (text: string): void => {
    const { top, left, bottom, right } = parsePrintArea(text) as CellRange;
    state.setSelection(tab, { row: top, col: left }, { row: bottom, col: right });
  };
  return {
    ...sheet,
    select,
    asked: () => warn.mock.calls.length,
    steps: () => tab.history.entries.length - steps,
    value: (cell: string) => doc.getValue(...place(cell)),
    style: (cell: string) => doc.getStyle(...place(cell)),
    async run(id: CommandId, at: string): Promise<void> {
      select(at);
      await commands.run(id);
    },
    async paste(from: string, to: string): Promise<void> {
      const clipboard = new ClipboardController(state, commands, () => undefined, document);
      select(from);
      const text = clipboard.copyText()!;
      select(to);
      await clipboard.pasteText(text);
    },
  };
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('the open cells of a locked worksheet', () => {
  it('take what is typed, one or several at once, and nothing else does', () => {
    const { state, tab, value, asked } = form('B1 D1');
    expect(state.editCell(tab, 0, 1, 'Ann')).toBe(true);
    expect([value('B1'), value('B2')]).toEqual(['Ann', '=B1']);
    expect(state.editCell(tab, 0, 0, 'Other')).toBe(false);
    const both = (last: number): boolean =>
      state.bulkEdit(
        tab,
        [1, last].map((col) => ({ row: 0, col, before: value(cellLabel(0, col)), after: 'z' })),
        'x',
      );
    expect(asked()).toBe(1);
    expect(both(2)).toBe(false); // C1 is locked, so neither changes
    expect([value('B1'), asked()]).toEqual(['Ann', 2]);
    expect(both(3)).toBe(true);
    expect([value('B1'), value('D1')]).toEqual(['z', 'z']);
    state.undo(tab);
    state.undo(tab);
    expect([value('B1'), value('D1')]).toEqual(['', '']);
  });

  it('can be emptied, pasted and filled into, with a number format that comes along', async () => {
    const { doc, tab, commands, select, run, paste, value, style, asked, steps } = form('B1 D1 D3');
    const percent = { kind: 'percent', decimals: 0, thousands: false } as const;
    doc.setCell(1, 3, '0.5');
    doc.activeSheet.setStyle(1, 3, { bold: true, numberFormat: percent });
    await paste('D2', 'D1');
    expect([value('D1'), style('D1')]).toEqual(['0.5', { numberFormat: percent, unlocked: true }]);
    await paste('D2', 'C1');
    expect([value('C1'), asked()]).toEqual(['Date', 1]);
    // Moving takes the value from one open cell to another; the number format stays with the first.
    const area = (text: string): CellRange => parsePrintArea(text) as CellRange;
    expect(await commands.moveRange(tab, area('D1'), 2, 0)).toBe(true);
    expect([value('D1'), value('D3'), style('D3')]).toEqual([
      '',
      '0.5',
      { numberFormat: percent, unlocked: true },
    ]);
    select('D3');
    commands.clearRange(tab);
    expect([value('D3'), asked(), steps()]).toEqual(['', 1, 3]);
    select('A1:B1');
    commands.clearRange(tab);
    expect([value('A1'), asked(), steps()]).toEqual(['Name', 2, 3]);
    await run('edit.undo', 'A1');
    expect(value('D3')).toBe('0.5');
  });

  it('do not take a new look, rows or columns while it is locked', async () => {
    const { state, tab, run, style, asked, steps } = form('B1');
    await run('format.bold', 'B1');
    await run('data.unlockCells', 'B1');
    state.insertRows(tab, 0, 1);
    expect([style('B1'), asked(), steps()]).toEqual([{ unlocked: true }, 3, 0]);
  });

  it('are chosen while it is not locked, one or several at once', async () => {
    const { state, tab, doc, commands, select, style, run, asked } = form('');
    state.setSheetLocked(tab, doc.activeSheetId, false);
    await run('format.bold', 'B1');
    await run('data.unlockCells', 'B1:C1');
    expect([style('B1'), style('C1')]).toEqual([{ bold: true, unlocked: true }, { unlocked: true }]);
    select('B1:C1');
    expect(commands.isFormatActive(tab, 'unlocked')).toBe(true);
    // Taking the look away leaves the form as it is.
    await run('format.clear', 'B1');
    expect(style('B1')).toEqual({ unlocked: true });
    await run('data.unlockCells', 'B1:C1');
    expect([style('B1'), style('C1'), asked()]).toEqual([null, null, 0]);
  });
});

describe('Tab on a form', () => {
  const walk = (open: string, from: string, step: 1 | -1, hidden = ''): string | null | undefined => {
    const { tab } = form(open);
    const [row, col] = place(from);
    const at = nextUnlocked(tab, { row, col }, step, (r, c) => cellLabel(r, c) !== hidden);
    return at && cellLabel(at.row, at.col);
  };

  it('goes from one open cell to the next, row by row, and on from the last one', () => {
    expect(['A1', 'B1', 'C1', 'D1', 'B2', 'C3'].map((cell) => walk('C3 D1 B1', cell, 1))).toEqual([
      'B1',
      'D1',
      'D1',
      'C3',
      'C3',
      null,
    ]);
    expect(['D3', 'C3', 'A2', 'D1', 'B1'].map((cell) => walk('C3 D1 B1', cell, -1))).toEqual([
      'C3',
      'D1',
      'D1',
      'B1',
      null,
    ]);
    expect(walk('B1 D1', 'A1', 1, 'B1')).toBe('D1');
  });

  it('goes to the cell beside where nothing is open, or nothing is locked', () => {
    expect(walk('', 'A1', 1)).toBeUndefined();
    const { state, tab, doc } = form('B1');
    state.setSheetLocked(tab, doc.activeSheetId, false);
    expect(nextUnlocked(tab, { row: 0, col: 0 }, 1, () => true)).toBeUndefined();
  });
});
