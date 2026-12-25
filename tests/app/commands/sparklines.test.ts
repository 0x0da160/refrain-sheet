// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Insert > Sparklines…: what the panel starts with, what applying it changes,
 * and how the sparklines follow rows, columns and names. What they show is
 * tested in `tests/core/workbook/sparkline/`.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SparklinesDialogInput, SparklinesDialogResult } from '../../../src/app/ports/ui-port';
import { shownLook } from '../../../src/app/state/shown-look';
import type { Sparklines } from '../../../src/core/workbook/sparkline/rule';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

const LOOK = { kind: 'line', color: '#0000ff' } as const;
const VALUES = [
  ['name', 'a', 'b', 'c', ''],
  ['x', '1', '2', '3', ''],
  ['y', '4', '5', '6', ''],
];
type Answer = (input: SparklinesDialogInput) => SparklinesDialogResult | null;

/** A sheet, with the panel answering each time it opens as `answers` say. */
function sheet(values = VALUES, ...answers: Answer[]) {
  const inputs: SparklinesDialogInput[] = [];
  const next = answers.values();
  const chooseSparklines = vi.fn(async (input: SparklinesDialogInput) => {
    inputs.push(input);
    return next.next().value?.(input) ?? null;
  });
  const book = openRsfSheet(values, editingUi({ chooseSparklines }));
  const open = (top: number, left: number, bottom = top, right = left): Promise<void> => {
    book.state.setSelection(book.tab, { row: top, col: left }, { row: bottom, col: right });
    return book.commands.run('insert.sparklines');
  };
  return { ...book, open, inputs, list: () => book.doc.activeSheet.sparklines };
}
const asOffered: Answer = ({ ranges }) => ({ action: 'apply', ranges, look: LOOK });
const at = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });
const DOWN: Sparklines = { ...at(1, 4, 2), source: '=B2:D2', ...LOOK };

describe('the sparklines panel starts with', () => {
  it.each([
    ['the numbers selected, and the cells after them', [0, 0, 2, 4], 'B2:D3', 'E2:E3'],
    ['one row of them', [1, 1, 1, 3], 'B2:D2', 'E2'],
    ['one column of them, and the cell below', [0, 2, 2, 2], 'C2:C3', 'C4'],
    ['blank cells selected, and the numbers before them', [1, 4, 2, 4], 'B2:D3', 'E2:E3'],
    ['cells with nothing beside them', [0, 4, 0, 4], '', 'E1'],
  ])('%s', async (_, cells, source, shown) => {
    const { open, inputs } = sheet();
    await open(...(cells as [number, number, number, number]));
    expect(inputs[0].ranges).toEqual({ source, cells: shown });
    expect([inputs[0].where, inputs[0].look]).toEqual([null, null]);
  });

  it('the sparklines of the active cell, when it has one', async () => {
    const { open, inputs, doc } = sheet();
    doc.activeSheet.sparklines = [DOWN, { ...DOWN, ...at(0, 0), source: '=A1:B2' }];
    await open(2, 4);
    expect(inputs[0]).toMatchObject({
      ranges: { source: 'B2:D3', cells: 'E2:E3' },
      where: 'E2:E3',
      look: DOWN,
    });
    // One of a block of values has no ranges to change.
    await open(0, 0);
    expect([inputs[1].ranges, inputs[1].where]).toEqual([null, 'A1']);
  });

  it('a check of what is typed', async () => {
    const { open, inputs } = sheet();
    await open(1, 1);
    const check = (source: string, cells: string) => inputs[0].check({ source, cells });
    expect(check('B2:D3', 'E2:E3')).toBeNull();
    expect(check('b2:d3', 'a9:c9')).toBe('cells');
    expect(check('b2:d3', '$A$4:$C$4')).toBeNull();
    expect([check('', 'E2'), check('B2+1', 'E2'), check('Gone!B2:D2', 'E2')]).toEqual(
      Array(3).fill('source'),
    );
    expect(check('B2:D2', 'ZZZ9')).toBe('cells');
    expect([check('B2:D3', 'E2:E5'), check('B2:D3', 'E2'), check('B2:C3', 'D2:E3')]).toEqual(
      Array(3).fill('fit'),
    );
  });
});

describe('applying the sparklines panel', () => {
  it('is one change that can be undone, and adds the column the cells are in', async () => {
    const { open, list, state, tab, doc } = sheet(
      VALUES.map((row) => row.slice(0, 4)),
      asOffered,
    );
    await open(1, 1, 2, 3);
    expect(list()).toEqual([DOWN]);
    expect(doc.columnCount).toBe(5);
    expect(shownLook(state, tab)(1, 4)?.sparkline?.()?.lines[0]).toHaveLength(3);
    state.undo(tab);
    expect([list(), doc.columnCount]).toEqual([[], 4]);
    state.redo(tab);
    expect(list()).toEqual([DOWN]);
  });

  it('gives each cell a column where there are as many of those', async () => {
    const { open, list } = sheet(VALUES, () => ({
      action: 'apply',
      ranges: { source: 'B2:D3', cells: 'B1:D1' },
      look: LOOK,
    }));
    await open(1, 1);
    expect(list()).toEqual([{ ...at(0, 1, 0, 3), source: '=B2:B3', ...LOOK }]);
  });

  it('puts them where they are now, in place of those that were there', async () => {
    const { open, list, doc } = sheet(VALUES, (): SparklinesDialogResult => ({
      action: 'apply',
      ranges: { source: 'B2:D3', cells: 'A2:A3' },
      look: { ...LOOK, kind: 'bars' },
    }));
    const other = { ...DOWN, ...at(0, 0, 1), source: '=B1:C1' };
    doc.activeSheet.sparklines = [{ ...DOWN, dates: '=$B$1:$D$1' }, other];
    await open(1, 4);
    expect(list()).toEqual([
      { ...other, bottom: 0 },
      { ...DOWN, ...at(1, 0, 2), kind: 'bars', dates: '=$B$1:$D$1' },
    ]);
  });

  it('changes only the look of those without ranges, and clears them', async () => {
    const { open, list, doc } = sheet(VALUES, asOffered, () => ({ action: 'clear' }));
    const parted = { ...DOWN, ...at(0, 4, 2), areas: [at(0, 4), at(2, 4)], source: '=B1:D1' };
    doc.activeSheet.sparklines = [{ ...parted, axis: '#000000' }];
    await open(2, 4);
    expect(list()).toEqual([parted]);
    await open(2, 4);
    expect(list()).toEqual([]);
  });
});

it('sparklines follow rows, columns and names, also back', () => {
  const { state, tab, doc, list } = sheet();
  const home = (doc.activeSheet.sparklines = [DOWN]);
  state.insertRows(tab, 2, 1);
  expect(list()).toMatchObject([{ ...at(1, 4, 3), source: '=B2:D2' }]);
  state.deleteCols(tab, 1, 1);
  expect(list()).toMatchObject([{ ...at(1, 3, 3), source: '=B2:C2' }]);
  state.undo(tab);
  state.undo(tab);
  expect(list()).toEqual(home);
  const second = state.addSheet(tab, 'Other')!;
  const [first] = doc.sheets;
  doc.sheetById(second.id)!.sparklines = [{ ...DOWN, source: `=${first.name}!B2:D2` }];
  state.renameSheet(tab, first.id, 'Data');
  expect(doc.sheetById(second.id)!.sparklines[0].source).toBe('=Data!B2:D2');
});
