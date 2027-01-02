// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What a text too long for its cell does, set for a range, whole rows or whole columns. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unpackRsfJsonText } from '../../../src/core/rsf/codec';
import { openRsfSheet } from '../../support/command-sheet';
import { pauseBetweenPresses } from '../../support/presses';
import { writtenAnew } from '../../support/xlsx-files';

const VALUES = [
  ['a long text', 'b', 'c'],
  ['another one', 'e', 'f'],
];
const style = (sheet: ReturnType<typeof openRsfSheet>, row: number, col: number) =>
  sheet.doc.activeSheet.getStyle(row, col) ?? {};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('text too long for its cell', () => {
  it('is cut with an ellipsis, wrapped, or left to overflow, one at a time and undone at once', async () => {
    const sheet = openRsfSheet(VALUES);
    const { state, commands, tab } = sheet;
    state.setSelection(tab, { row: 0, col: 0 }, { row: 1, col: 1 });
    await commands.run('format.textEllipsis');
    expect([style(sheet, 0, 0), style(sheet, 1, 1)].map(({ ellipsis }) => ellipsis)).toEqual([true, true]);
    expect(style(sheet, 0, 2).ellipsis).toBeUndefined();
    await commands.run('format.textWrap');
    expect(style(sheet, 0, 0)).toEqual({ wrap: true });
    await commands.run('format.textOverflow');
    expect(style(sheet, 0, 0)).toEqual({ wrap: false });
    state.undo(tab);
    state.undo(tab);
    expect(style(sheet, 1, 1).ellipsis).toBe(true);
  });

  it('is no longer wrapped when Wrap is chosen again', async () => {
    const sheet = openRsfSheet(VALUES);
    await sheet.commands.run('format.textWrap');
    pauseBetweenPresses();
    await sheet.commands.run('format.textWrap');
    expect(style(sheet, 0, 0)).toEqual({ wrap: false });
  });

  it('keeps the ellipsis in the file, and says that an .xlsx file cannot', async () => {
    const sheet = openRsfSheet(VALUES);
    await sheet.commands.run('format.textEllipsis');
    expect(unpackRsfJsonText(sheet.doc.toBytes())).toMatch(/"ellipsis":\s*true/);
    const written = await writtenAnew(sheet.doc);
    expect(written.losses.map(({ kind }) => kind)).toContain('ellipsis');
  });
});
