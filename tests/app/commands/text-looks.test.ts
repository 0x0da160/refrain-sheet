// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Format > Font & Text Style and Text Wrapping & Direction: what each does to the look of the selected cells. */
import { describe, expect, it, vi } from 'vitest';
import type { TextLayoutChoice } from '../../../src/app/commands';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

function sheet(looks: Array<CellStyle | null>, changed: Partial<TextLayoutChoice> | null = null) {
  const chooseTextLayout = vi.fn(async (_current: TextLayoutChoice) => changed);
  const opened = openRsfSheet([looks.map((_, i) => `t${i}`)], editingUi({ chooseTextLayout }));
  looks.forEach((look, col) => opened.doc.setCellStyleOn(undefined, 0, col, look));
  opened.state.setSelection(opened.tab, { row: 0, col: 0 }, { row: 0, col: looks.length - 1 });
  return {
    ...opened,
    chooseTextLayout,
    looks: () => looks.map((_, col) => opened.doc.getStyle(0, col)),
  };
}

describe('Font & Text Style', () => {
  it('strikes the selection through, and takes the line off when all of it has one', async () => {
    const { commands, looks, tab } = sheet([null, { strike: true }]);
    expect(commands.isFormatActive(tab, 'strike')).toBe(false);
    await commands.run('format.strikethrough');
    expect(looks()).toEqual([{ strike: true }, { strike: true }]);
    expect(commands.isFormatActive(tab, 'strike')).toBe(true);
    await commands.run('format.strikethrough');
    expect(looks()).toEqual([null, null]);
  });

  it('underlines twice; Underline then takes both lines away', async () => {
    const { commands, looks } = sheet([{ underline: true }]);
    await commands.run('format.doubleUnderline');
    expect(looks()).toEqual([{ underline: true, doubleUnderline: true }]);
    await commands.run('format.underline');
    expect(looks()).toEqual([null]);
  });

  it('raises and lowers the text, one or the other', async () => {
    const { commands, looks } = sheet([null]);
    await commands.run('format.superscript');
    expect(looks()).toEqual([{ script: 'super' }]);
    await commands.run('format.subscript');
    expect(looks()).toEqual([{ script: 'sub' }]);
    await commands.run('format.subscript');
    expect(looks()).toEqual([null]);
  });
});

describe('Text Wrapping & Direction', () => {
  it('starts from the first selected cell', async () => {
    const { commands, chooseTextLayout } = sheet([
      { shrink: true, wrap: false, indent: 2, rotation: 'stacked', spread: 'distributed' },
      { wrap: true },
    ]);
    await commands.run('format.textLayout');
    expect(chooseTextLayout).toHaveBeenCalledWith(
      { long: 'shrink', indent: 2, rotation: 'stacked', spread: 'distributed' },
      true, // an ellipsis can be kept too
    );
  });

  it('changes what the person changed, and nothing else, as one step', async () => {
    const { commands, looks, state, tab } = sheet([{ rotation: 45 }, { bold: true, wrap: true }], {
      long: 'shrink',
    });
    await commands.run('format.textLayout');
    expect(looks()).toEqual([
      { rotation: 45, wrap: false, shrink: true },
      { bold: true, wrap: false, shrink: true },
    ]);
    state.undo(tab);
    expect(looks()).toEqual([{ rotation: 45 }, { bold: true, wrap: true }]);
  });

  it('goes back to what the sheet does with long text', async () => {
    const { commands, looks } = sheet([{ wrap: false, shrink: true }], { long: 'sheet' });
    await commands.run('format.textLayout');
    expect(looks()).toEqual([null]);
  });

  it('puts the text at the left for an indent, unless it is at a side already', async () => {
    const { commands, looks } = sheet(
      [
        null,
        { horizontalAlign: 'right' },
        { horizontalAlign: 'center' },
        { spread: 'distributed', horizontalAlign: 'center' },
      ],
      { indent: 3 },
    );
    await commands.run('format.textLayout');
    expect(looks()).toEqual([
      { horizontalAlign: 'left', indent: 3 },
      { horizontalAlign: 'right', indent: 3 },
      { horizontalAlign: 'left', indent: 3 },
      { spread: 'distributed', horizontalAlign: 'center', indent: 3 },
    ]);
  });

  it('sets how the text takes up the width with the side nearest to it, and back', async () => {
    const across = sheet([{ horizontalAlign: 'right', indent: 1 }], { spread: 'across' });
    await across.commands.run('format.textLayout');
    expect(across.looks()).toEqual([{ horizontalAlign: 'center', spread: 'across' }]);
    const none = sheet([{ horizontalAlign: 'left', spread: 'fill' }], { spread: null });
    await none.commands.run('format.textLayout');
    expect(none.looks()).toEqual([null]);
  });

  it('is cleared by Clear Formatting with every other look', async () => {
    const { commands, looks } = sheet([
      {
        strike: true,
        script: 'sub',
        wrap: false,
        shrink: true,
        indent: 1,
        rotation: -30,
        spread: 'fill',
        fillPattern: 'gray125',
        borderDiagonal: '#000000',
        diagonal: 'both',
      },
    ]);
    await commands.run('format.clear');
    expect(looks()).toEqual([null]);
  });
});
