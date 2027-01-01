// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { ClipboardController } from '../../../src/app/clipboard-controller';
import type { RsfDocument } from '../../../src/core/rsf/document';
import { csvRows } from '../../../src/app/commands/tab-as-sheet';
import { serializeDocument } from '../../../src/core/csv/serializer';
import { asCsv, doc, saved, utf8 } from '../../support/helpers';
import { stubUi as sharedStubUi, PLAIN_CSV_EXPORT } from '../../support/stub-ui';

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return sharedStubUi({
    chooseExportCsv: vi.fn(async () => ({ ...PLAIN_CSV_EXPORT })),
    ...overrides,
  });
}

function setup(csv = 'a,b,c\n1,2,3\n', ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const tab = state.addTab('data.csv', doc(csv), null);
  return { state, commands, ui, tab };
}

async function converted(csv = 'a,b,c\n1,2,3\n', ui: UiPort = stubUi()) {
  const base = setup(csv, ui);
  const rcsv = await base.commands.ensureRsf(base.tab, 'structure');
  expect(rcsv).not.toBeNull();
  return { ...base, rcsv: rcsv as RsfDocument };
}

describe('explicit CSV -> RSF conversion', () => {
  it('entering a formula offers conversion; accepting converts and evaluates', async () => {
    const ui = stubUi();
    const { commands, tab } = setup('1,2\n3,4\n', ui);
    await commands.commitCellEdit(tab, 1, 1, '=A1+B1');
    expect(ui.confirmConvert).toHaveBeenCalledWith('formula', 'data.csv');
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.name).toBe('data.rsf');
    expect(tab.handle).toBeNull();
    expect(tab.doc.getValue(1, 1)).toBe('=A1+B1');
    expect(tab.doc.getDisplayValue(1, 1)).toBe('3');
  });

  it('declining keeps the text as a plain CSV value and stays byte-preserving', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { commands, tab } = setup('1,2\n3,4\n', ui);
    await commands.commitCellEdit(tab, 1, 1, '=A1+B1');
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.getValue(1, 1)).toBe('=A1+B1');
    expect(tab.doc.getDisplayValue(1, 1)).toBe('=A1+B1'); // literal, not evaluated
    const saved = serializeDocument(asCsv(tab.doc));
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(new TextDecoder().decode(saved.bytes)).toBe('1,2\n3,=A1+B1\n');
    }
  });

  it('plain CSV documents stay byte-identical before any spreadsheet-only operation', () => {
    const input = 'a,"b﻿",c\r\nmalformed,"x\n';
    const { tab } = setup(input);
    const result = serializeDocument(asCsv(tab.doc));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.mode).toBe('identity');
      expect(Array.from(result.bytes)).toEqual(Array.from(utf8(input)));
    }
  });

  it('conversion copies values, renames to .rsf, drops the handle, and clears history', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\n1,2\n', ui);
    state.editCell(tab, 0, 0, 'edited');
    const rcsv = await commands.ensureRsf(tab, 'structure');
    expect(rcsv?.getValue(0, 0)).toBe('edited');
    expect(tab.name).toBe('data.rsf');
    expect(tab.history.canUndo).toBe(false);
    // Converting an already-RSF tab is a no-op.
    const again = await commands.ensureRsf(tab, 'structure');
    expect(again).toBe(rcsv);
    expect(ui.confirmConvert).toHaveBeenCalledTimes(1);
  });

  it('counts as unsaved at once, so closing asks even when the edit it was for is cancelled', async () => {
    const confirmUnsaved = vi.fn<UiPort['confirmUnsaved']>(async () => 'cancel');
    const ui = stubUi({ confirmUnsaved, chooseCellComment: vi.fn(async () => null) });
    const { state, commands, tab } = setup('a,b\n1,2\n', ui);
    state.editCell(tab, 0, 0, 'edited');
    expect(await commands.commentDialog(tab)).toBe(false);
    expect(ui.chooseCellComment).toHaveBeenCalledOnce();
    expect([tab.name, tab.doc.isDirty, tab.fileSize]).toEqual(['data.rsf', true, null]);
    await commands.closeTab(tab);
    expect(confirmUnsaved).toHaveBeenCalledExactlyOnceWith(['data.rsf']);
    expect(state.tabs).toEqual([tab]);
    expect(tab.doc.getValue(0, 0)).toBe('edited');
  });
});

describe('range selection state', () => {
  it('tracks anchor + active cell as a normalized rectangle', () => {
    const { state, tab } = setup();
    state.setSelection(tab, { row: 1, col: 2 }, { row: 0, col: 0 });
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 0, bottom: 1, right: 2 });
    state.setSelection(tab, { row: 0, col: 1 }, null);
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 1, bottom: 0, right: 1 });
  });
});

describe('copy / paste', () => {
  it('copies the selected range as TSV of display values', async () => {
    const { state, commands, tab } = await converted('1,2\n3,4\n');
    state.editCell(tab, 1, 1, '=A1+B1');
    state.setSelection(tab, { row: 1, col: 1 }, { row: 0, col: 0 });
    const clip = new ClipboardController(state, commands, () => undefined, document);
    expect(clip.copyText()).toBe('1\t2\n3\t3');
  });

  it('cuts: puts the range on the clipboard, clears it as one undo step, and pastes it elsewhere', async () => {
    const { state, commands, tab } = setup('a,b,c\nd,e,f\n');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    const clip = new ClipboardController(state, commands, () => undefined, document);
    const setData = vi.fn();
    const preventDefault = vi.fn();
    const cut = { clipboardData: { setData }, preventDefault } as unknown as ClipboardEvent;
    expect(clip.handleCutEvent(cut)).toBe(true);
    expect(setData).toHaveBeenCalledWith('text/plain', 'a\tb');
    expect(preventDefault).toHaveBeenCalled();
    expect(tab.doc.getValue(0, 0)).toBe('');
    expect(tab.doc.getValue(0, 1)).toBe('');
    expect(tab.doc.getValue(0, 2)).toBe('c');

    state.setSelection(tab, { row: 1, col: 0 }, null);
    await clip.pasteText('a\tb');
    expect(tab.doc.getValue(1, 0)).toBe('a');
    expect(tab.doc.getValue(1, 1)).toBe('b');

    state.undo(tab);
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(tab.doc.getValue(1, 0)).toBe('d');
  });

  it('menu Cut clears nothing when the browser blocks the clipboard', async () => {
    const { state, commands, tab } = setup('a,b\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const notify = vi.fn();
    const clip = new ClipboardController(state, commands, notify, document);
    const writeText = vi.fn(async () => {
      throw new Error('blocked');
    });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      await clip.cutViaApi();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(writeText).toHaveBeenCalled();
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'warn');
  });

  it('Paste Values pastes calculated values, not formulas or number formats', async () => {
    const { state, commands, tab } = await converted('1000,2\n3,4\n');
    state.editCell(tab, 1, 1, '=A1+B1');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('format.presetNumber');
    state.setSelection(tab, { row: 1, col: 1 }, { row: 0, col: 0 });
    const clip = new ClipboardController(state, commands, () => undefined, document);
    clip.copyText();
    state.setSelection(tab, { row: 0, col: 2 }, null);
    vi.stubGlobal('navigator', { clipboard: { readText: async () => Promise.reject(new Error('blocked')) } });
    try {
      await clip.pasteValuesViaApi();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(tab.doc.getValue(0, 2)).toBe('1000');
    expect(tab.doc.getValue(1, 3)).toBe('1002');
    state.undo(tab);
    expect(tab.doc.getValue(1, 3)).toBe('');
  });

  it('Paste Values keeps the kind of each value, and gives a CSV file plain text', async () => {
    const { state, commands, tab } = await converted('a,b,c,d\n1,2,3,4\n');
    for (const [col, input] of ['="00123"', '=1=1', '="12/24"', '=NA()'].entries()) {
      state.editCell(tab, 0, col, input);
    }
    state.setSelection(tab, { row: 0, col: 3 }, { row: 0, col: 0 });
    const clip = new ClipboardController(state, commands, () => undefined, document);
    clip.copyText();
    const csv = state.addTab('b.csv', doc('1,2,3,4\n'), null);
    vi.stubGlobal('navigator', { clipboard: { readText: async () => Promise.reject(new Error('blocked')) } });
    try {
      state.setSelection(csv, { row: 0, col: 0 }, null);
      await clip.pasteValuesViaApi();
      state.activateTab(tab.id);
      state.setSelection(tab, { row: 1, col: 0 }, null);
      await clip.pasteValuesViaApi();
    } finally {
      vi.unstubAllGlobals();
    }
    const row = (from: typeof tab, at: number): string[] =>
      [0, 1, 2, 3].map((col) => from.doc.getValue(at, col));
    expect(row(csv, 0)).toEqual(['00123', 'TRUE', '12/24', '#N/A']);
    expect(row(tab, 1)).toEqual(['="00123"', '=TRUE', '="12/24"', '=#N/A']);
  });

  it('Paste Formatting copies styles only, as one undo step', async () => {
    const { state, commands, tab } = await converted('a,b\nc,d\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('format.bold');
    const clip = new ClipboardController(state, commands, () => undefined, document);
    clip.copyText();
    state.setSelection(tab, { row: 1, col: 1 }, { row: 1, col: 0 });
    vi.stubGlobal('navigator', { clipboard: { readText: async () => 'a' } });
    try {
      await clip.pasteFormatsViaApi();
    } finally {
      vi.unstubAllGlobals();
    }
    const rsf = tab.doc as RsfDocument;
    // A 1x1 copy repeats over the 1x2 selection; values are untouched.
    expect(rsf.getStyle(1, 0)?.bold).toBe(true);
    expect(rsf.getStyle(1, 1)?.bold).toBe(true);
    expect(rsf.getValue(1, 0)).toBe('c');
    state.undo(tab);
    expect(rsf.getStyle(1, 0)?.bold ?? false).toBe(false);
    expect(rsf.getStyle(1, 1)?.bold ?? false).toBe(false);
  });

  it('Paste Formatting says so when there is nothing to paste', async () => {
    const { state, commands, tab } = await converted('a,b\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const notify = vi.fn();
    const clip = new ClipboardController(state, commands, notify, document);
    clip.copyText();
    // The system clipboard now holds text copied elsewhere.
    vi.stubGlobal('navigator', { clipboard: { readText: async () => 'other' } });
    try {
      await clip.pasteFormatsViaApi();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });

  it('anchors a paste at the top-left cell of the selected range, not the active cell', async () => {
    const { state, commands, tab } = setup('a,b,c\nd,e,f\ng,h,i\n');
    // Drag from C3 back to B2: the active cell is C3, the range B2:C3.
    state.setSelection(tab, { row: 2, col: 2 }, { row: 1, col: 1 });
    const applied = await commands.applyPaste(tab, [['X', 'Y', 'Z']], null);
    expect(applied).toBe(true);
    expect(tab.doc.getValue(1, 1)).toBe('X');
    expect(tab.doc.getValue(1, 2)).toBe('Y');
    expect(tab.doc.getValue(2, 2)).toBe('i');
  });

  it('pastes a copied blank cell, whose clipboard text is empty, over a value', async () => {
    const { state, commands, tab } = setup('a,\nc,d\n');
    state.setSelection(tab, { row: 0, col: 1 }, null);
    const clip = new ClipboardController(state, commands, () => undefined, document);
    expect(clip.copyText()).toBe('');
    state.setSelection(tab, { row: 1, col: 0 }, null);
    const preventDefault = vi.fn();
    const event = { clipboardData: { getData: () => '' }, preventDefault } as unknown as ClipboardEvent;
    expect(clip.handlePasteEvent(event)).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
    await vi.waitFor(() => expect(tab.doc.getValue(1, 0)).toBe(''));
  });

  it('pastes TSV into a CSV document within bounds as one undoable operation', async () => {
    const { state, commands, tab } = setup('a,b\nc,d\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    const applied = await commands.applyPaste(
      tab,
      [
        ['X', 'Y'],
        ['Z', 'W'],
      ],
      null,
    );
    expect(applied).toBe(true);
    expect(tab.doc.getValue(1, 1)).toBe('W');
    // Selection now covers the pasted rectangle.
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(tab.doc.getValue(1, 1)).toBe('d');
    expect(tab.doc.isDirty).toBe(false);
    state.redo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('X');
  });

  it('out-of-bounds paste into CSV requires conversion; declining changes nothing', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands, tab } = setup('a,b\n', ui);
    state.setSelection(tab, { row: 0, col: 1 }, null);
    const applied = await commands.applyPaste(tab, [['1', '2']], null);
    expect(applied).toBe(false);
    expect(ui.confirmConvert).toHaveBeenCalledWith('paste', 'data.csv');
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.getValue(0, 1)).toBe('b');
  });

  it('accepted out-of-bounds paste converts and expands the sheet atomically', async () => {
    const { state, commands, tab } = setup('a,b\n');
    state.setSelection(tab, { row: 0, col: 1 }, null);
    const applied = await commands.applyPaste(
      tab,
      [
        ['1', '2'],
        ['3', '4'],
      ],
      null,
    );
    expect(applied).toBe(true);
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.columnCount).toBe(3);
    expect(tab.doc.getValue(1, 2)).toBe('4');
    // Atomic undo removes both the values and the grown rows/columns.
    state.undo(tab);
    expect(tab.doc.rowCount).toBe(1);
    expect(tab.doc.columnCount).toBe(2);
    expect(tab.doc.getValue(0, 1)).toBe('b');
    state.redo(tab);
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.getValue(1, 2)).toBe('4');
  });

  it('internal paste preserves formulas and adjusts relative references', async () => {
    const { state, commands, tab } = await converted('1,2,\n3,4,\n');
    state.editCell(tab, 0, 2, '=A1+B1');
    state.setSelection(tab, { row: 0, col: 2 }, null);
    const clip = new ClipboardController(state, commands, () => undefined, document);
    const text = clip.copyText()!;
    state.setSelection(tab, { row: 1, col: 2 }, null);
    await clip.pasteText(text);
    expect(tab.doc.getValue(1, 2)).toBe('=A2+B2');
    expect(tab.doc.getDisplayValue(1, 2)).toBe('7');
  });

  it('external paste of the same-looking text pastes literally', async () => {
    const { state, commands, tab } = await converted('1,2,\n3,4,\n');
    state.setSelection(tab, { row: 1, col: 2 }, null);
    const clip = new ClipboardController(state, commands, () => undefined, document);
    await clip.pasteText('external');
    expect(tab.doc.getValue(1, 2)).toBe('external');
  });

  it('clears the selected range as one undoable operation', () => {
    const { state, commands, tab } = setup('a,b\nc,d\n');
    state.setSelection(tab, { row: 1, col: 1 }, { row: 0, col: 0 });
    expect(commands.clearRange(tab)).toBe(true);
    expect(tab.doc.getValue(0, 0)).toBe('');
    expect(tab.doc.getValue(1, 1)).toBe('');
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(tab.doc.getValue(1, 1)).toBe('d');
  });
});

describe('row and column operations', () => {
  it('inserts rows above/below the selection and shifts formula references', async () => {
    const { state, tab } = await converted('1,\n2,\n=SUM(A1:A2),\n');
    state.editCell(tab, 2, 0, '=SUM(A1:A2)');
    state.setSelection(tab, { row: 1, col: 0 }, null);
    state.insertRows(tab, 1, 1);
    expect(tab.doc.rowCount).toBe(4);
    expect(tab.doc.getValue(1, 0)).toBe('');
    expect(tab.doc.getValue(3, 0)).toBe('=SUM(A1:A3)');
    expect(tab.doc.getDisplayValue(3, 0)).toBe('3');
    state.undo(tab);
    expect(tab.doc.rowCount).toBe(3);
    expect(tab.doc.getValue(2, 0)).toBe('=SUM(A1:A2)');
    state.redo(tab);
    expect(tab.doc.rowCount).toBe(4);
    expect(tab.doc.getValue(3, 0)).toBe('=SUM(A1:A3)');
  });

  it('deletes rows, clamps ranges, produces #REF!, and restores on undo', async () => {
    const { state, tab } = await converted('10,\n20,\n30,\n=SUM(A1:A3),\n=A2,\n');
    state.editCell(tab, 3, 0, '=SUM(A1:A3)');
    state.editCell(tab, 4, 0, '=A2');
    state.deleteRows(tab, 1, 1); // delete the "20" row
    expect(tab.doc.rowCount).toBe(4);
    expect(tab.doc.getValue(2, 0)).toBe('=SUM(A1:A2)');
    expect(tab.doc.getDisplayValue(2, 0)).toBe('40');
    expect(tab.doc.getValue(3, 0)).toBe('=#REF!');
    expect(tab.doc.getDisplayValue(3, 0)).toBe('#REF!');
    // One undo restores data and formulas exactly.
    state.undo(tab);
    expect(tab.doc.rowCount).toBe(5);
    expect(tab.doc.getValue(1, 0)).toBe('20');
    expect(tab.doc.getValue(3, 0)).toBe('=SUM(A1:A3)');
    expect(tab.doc.getValue(4, 0)).toBe('=A2');
    expect(tab.doc.getDisplayValue(3, 0)).toBe('60');
  });

  it('inserts and deletes columns with reference updates', async () => {
    const { state, tab } = await converted('1,2,=A1+B1\n');
    state.editCell(tab, 0, 2, '=A1+B1');
    state.insertCols(tab, 1, 1);
    expect(tab.doc.columnCount).toBe(4);
    expect(tab.doc.getValue(0, 3)).toBe('=A1+C1');
    expect(tab.doc.getDisplayValue(0, 3)).toBe('3');
    state.undo(tab);
    expect(tab.doc.columnCount).toBe(3);
    expect(tab.doc.getValue(0, 2)).toBe('=A1+B1');
    state.deleteCols(tab, 1, 1);
    expect(tab.doc.columnCount).toBe(2);
    expect(tab.doc.getValue(0, 1)).toBe('=A1+#REF!');
    expect(tab.doc.getDisplayValue(0, 1)).toBe('#REF!');
    state.undo(tab);
    expect(tab.doc.getValue(0, 2)).toBe('=A1+B1');
  });

  it('moves column widths with inserted and deleted columns, and restores them on undo', async () => {
    const { state, tab } = await converted('a,b,c\n');
    tab.colWidths = [100, 200, 300];
    state.insertCols(tab, 1, 1);
    expect(tab.colWidths).toEqual([100, 0, 200, 300]);
    state.undo(tab);
    expect(tab.colWidths).toEqual([100, 200, 300]);
    state.deleteCols(tab, 1, 1);
    expect(tab.colWidths).toEqual([100, 300]);
    state.undo(tab);
    expect(tab.colWidths).toEqual([100, 200, 300]);
    state.redo(tab);
    expect(tab.colWidths).toEqual([100, 300]);
  });

  it('moves whole columns as a reorder, keeping widths, styles and references', async () => {
    const { state, commands, tab, rcsv } = await converted('a,b,c,d\n1,2,3,=B2\n');
    state.editCell(tab, 1, 3, '=B2');
    rcsv.setCellStyleOn(undefined, 0, 1, { bold: true });
    tab.colWidths = [0, 150];
    // Move column B to just before D (the boundary at index 3).
    expect(commands.moveAxis(tab, 'col', 1, 1, 3)).toBe(true);
    expect([0, 1, 2, 3].map((c) => tab.doc.getValue(0, c))).toEqual(['a', 'c', 'b', 'd']);
    expect(tab.doc.getValue(1, 3)).toBe('=C2');
    expect(tab.doc.getDisplayValue(1, 3)).toBe('2');
    expect(rcsv.activeSheet.getStyle(0, 2)).toEqual({ bold: true });
    expect(rcsv.activeSheet.getStyle(0, 1)).toBeNull();
    expect(tab.colWidths).toEqual([0, 0, 150]);
    expect(state.selectedRange(tab)).toMatchObject({ left: 2, right: 2 });
    state.undo(tab);
    expect([0, 1, 2, 3].map((c) => tab.doc.getValue(0, c))).toEqual(['a', 'b', 'c', 'd']);
    expect(tab.doc.getValue(1, 3)).toBe('=B2');
    expect(rcsv.activeSheet.getStyle(0, 1)).toEqual({ bold: true });
    expect(tab.colWidths).toEqual([0, 150]);
  });

  it('moves whole rows upward and updates references into them', async () => {
    const { state, commands, tab } = await converted('x\ny\nz\n=A3\n');
    state.editCell(tab, 3, 0, '=A3');
    // Move row 3 ("z") to the top.
    expect(commands.moveAxis(tab, 'row', 2, 1, 0)).toBe(true);
    expect([0, 1, 2, 3].map((r) => tab.doc.getValue(r, 0))).toEqual(['z', 'x', 'y', '=A1']);
    expect(tab.doc.getDisplayValue(3, 0)).toBe('z');
    // Dropping a span back onto itself is not a move.
    expect(commands.moveAxis(tab, 'row', 0, 1, 1)).toBe(false);
  });

  it('confirms before deleting non-empty rows through the command', async () => {
    const ui = stubUi({ confirm: vi.fn(async () => false) });
    const { state, commands, tab } = await converted('a,b\nc,d\n', ui);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.deleteRows');
    expect(ui.confirm).toHaveBeenCalled();
    expect(tab.doc.rowCount).toBe(2); // declined
  });

  it('refuses to delete every row', async () => {
    const ui = stubUi();
    const { state, commands, tab } = await converted('a\nb\n', ui);
    state.setSelection(tab, { row: 1, col: 0 }, { row: 0, col: 0 });
    await commands.run('sheet.deleteRows');
    expect(tab.doc.rowCount).toBe(2);
    expect(ui.notify).toHaveBeenCalled();
  });

  it('inserting rows on a CSV tab asks to convert it only where a row cannot be added as it is', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands, tab } = setup('a,b\n"c,d\n', ui);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.insertRowBelow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect([tab.doc.kind, tab.doc.rowCount]).toEqual(['csv', 3]);
    // Nothing closes the quote of the last row, so what comes after it would belong to that field.
    await commands.run('sheet.addRow');
    expect(ui.confirmConvert).toHaveBeenCalledWith('insertRows', 'data.csv');
    expect([tab.doc.kind, tab.doc.rowCount]).toEqual(['csv', 3]);
  });

  it('disables row insert/delete while a whole-column selection is active', async () => {
    const { state, commands, tab } = await converted('a,b\nc,d\n');
    state.setSelection(tab, { row: 0, col: 1 }, { row: 1, col: 0 }, 'col');
    expect(commands.isEnabled('sheet.insertRowAbove')).toBe(false);
    expect(commands.isEnabled('sheet.insertRowBelow')).toBe(false);
    expect(commands.isEnabled('sheet.deleteRows')).toBe(false);
    // Column commands stay enabled for the selection that triggered them.
    expect(commands.isEnabled('sheet.insertColLeft')).toBe(true);
    expect(commands.isEnabled('sheet.insertColRight')).toBe(true);
    expect(commands.isEnabled('sheet.deleteCols')).toBe(true);
  });

  it('disables column insert/delete while a whole-row selection is active', async () => {
    const { state, commands, tab } = await converted('a,b\nc,d\n');
    state.setSelection(tab, { row: 1, col: 0 }, { row: 0, col: 1 }, 'row');
    expect(commands.isEnabled('sheet.insertColLeft')).toBe(false);
    expect(commands.isEnabled('sheet.insertColRight')).toBe(false);
    expect(commands.isEnabled('sheet.deleteCols')).toBe(false);
    // Row commands stay enabled for the selection that triggered them.
    expect(commands.isEnabled('sheet.insertRowAbove')).toBe(true);
    expect(commands.isEnabled('sheet.insertRowBelow')).toBe(true);
    expect(commands.isEnabled('sheet.deleteRows')).toBe(true);
  });

  it('re-enables row and column commands once a plain cell selection is restored', async () => {
    const { state, commands, tab } = await converted('a,b\nc,d\n');
    state.setSelection(tab, { row: 0, col: 1 }, { row: 1, col: 0 }, 'col');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(commands.isEnabled('sheet.insertRowAbove')).toBe(true);
    expect(commands.isEnabled('sheet.insertColLeft')).toBe(true);
  });

  it('appends a row at the end of the sheet with no selection required (#441)', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a\n', ui);
    tab.selection = null;
    expect(state.selectedRange(tab)).toBeNull();
    expect(commands.isEnabled('sheet.addRow')).toBe(true);
    await commands.run('sheet.addRow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.columnCount).toBe(1);
  });

  it('appends a column at the end of the sheet with no selection required (#441)', async () => {
    const { state, commands, tab } = await converted('a,b\nc,d\n');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 1, col: 1 }, 'row');
    expect(commands.isEnabled('sheet.addColumn')).toBe(true);
    await commands.run('sheet.addColumn');
    expect(tab.doc.columnCount).toBe(3);
    expect(tab.doc.getValue(0, 2)).toBe('');
  });

  it('add-row/add-column are disabled only when no tab is open', () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    expect(commands.isEnabled('sheet.addRow')).toBe(false);
    expect(commands.isEnabled('sheet.addColumn')).toBe(false);
  });
});

describe('structural edits on a brand-new, unsaved CSV (#479)', () => {
  it('inserts rows directly, without an RSF conversion prompt', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\nc,d\n', ui);
    tab.neverSaved = true;
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.insertRowBelow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(tab.name).toBe('data.csv');
    expect(tab.doc.rowCount).toBe(3);
    expect(tab.doc.getValue(0, 0)).toBe('a');
    expect(tab.doc.getValue(1, 0)).toBe('');
    expect(tab.doc.getValue(2, 0)).toBe('c');
  });

  it('deletes rows directly; undo restores the exact prior document, including a pending unsaved edit', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\nc,d\ne,f\n', ui);
    tab.neverSaved = true;
    state.editCell(tab, 0, 1, 'edited');
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.run('sheet.deleteRows');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.getValue(0, 1)).toBe('edited');
    expect(tab.doc.getValue(1, 0)).toBe('e');

    state.undo(tab);
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.rowCount).toBe(3);
    expect(tab.doc.getValue(0, 1)).toBe('edited'); // the pending edit survives undo
    expect(tab.doc.getValue(1, 0)).toBe('c');

    state.redo(tab);
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.getValue(1, 0)).toBe('e');
  });

  it('inserts and deletes columns directly', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\nc,d\n', ui);
    tab.neverSaved = true;
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.insertColRight');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.columnCount).toBe(3);
    expect(tab.doc.getValue(0, 1)).toBe('');
    expect(tab.doc.getValue(0, 2)).toBe('b');

    state.setSelection(tab, { row: 0, col: 1 }, null);
    await commands.run('sheet.deleteCols');
    expect(tab.doc.columnCount).toBe(2);
    expect(tab.doc.getValue(0, 1)).toBe('b');
  });

  it('the "+" append affordance also works directly (#441, #479)', async () => {
    const ui = stubUi();
    const { commands, tab } = setup('a\n', ui);
    tab.neverSaved = true;
    tab.selection = null;
    await commands.run('sheet.addRow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.rowCount).toBe(2);
    await commands.run('sheet.addColumn');
    expect(tab.doc.columnCount).toBe(2);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
  });

  it('produces well-formed re-encoded CSV bytes after a structural edit', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\nc,d\n', ui);
    tab.neverSaved = true;
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.insertRowAbove');
    const result = serializeDocument(asCsv(tab.doc));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(new TextDecoder().decode(result.bytes)).toBe(',\na,b\nc,d\n');
    }
  });

  it('a paste makes it as many rows and columns larger as it needs, in one step of Undo', async () => {
    const ui = stubUi();
    const { state, commands, tab } = setup('a,b\nc,d\n', ui);
    tab.neverSaved = true;
    state.setSelection(tab, { row: 1, col: 1 }, null);
    const block = [
      ['1', '2'],
      ['3', '4'],
    ];
    await commands.applyPaste(tab, block, null);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(csvRows(asCsv(tab.doc))).toEqual([
      ['a', 'b', ''],
      ['c', '1', '2'],
      ['', '3', '4'],
    ]);
    state.undo(tab);
    expect(csvRows(asCsv(tab.doc))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('a real save ends the exception: a row added after it leaves every other byte as it was saved', async () => {
    const ui = stubUi();
    const { state, commands } = setup('a\n', ui);
    const tab = commands.newCsvDocument();
    expect(tab.neverSaved).toBe(true);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.addRow');
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.rowCount).toBe(2);

    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
    const ok = await commands.save(tab, { encoding: 'keep', bom: 'keep', lineEnding: 'keep' });
    clickSpy.mockRestore();
    expect(ok).toBe(true);
    expect(tab.neverSaved).toBe(false);

    const rows = tab.doc.rowCount;
    await commands.run('sheet.addRow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect([tab.doc.kind, tab.doc.rowCount, asCsv(tab.doc).addedRowCount]).toEqual(['csv', rows + 1, 1]);
  });
});

describe('saving and exporting RSF', () => {
  function interceptDownloads(): void {
    URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
  }

  it('explains the .rsf format once, saves JSON, and clears the dirty state', async () => {
    interceptDownloads();
    const ui = stubUi();
    const { state, commands, tab } = await converted('a,b\n1,2\n', ui);
    state.editCell(tab, 0, 0, '=B2*2');
    expect(tab.doc.isDirty).toBe(true);
    const ok = await commands.save(tab, { encoding: 'keep', bom: 'keep', lineEnding: 'keep' });
    expect(ok).toBe(true);
    expect(ui.explainRsfSave).toHaveBeenCalledTimes(1);
    expect(tab.doc.isDirty).toBe(false);
    // Second save skips the explanation.
    state.editCell(tab, 0, 1, 'x');
    await commands.save(tab, { encoding: 'keep', bom: 'keep', lineEnding: 'keep' });
    expect(ui.explainRsfSave).toHaveBeenCalledTimes(1);
  });

  it('cancelling the .rsf explanation cancels the save', async () => {
    const ui = stubUi({ explainRsfSave: vi.fn(async () => false) });
    const { state, commands, tab } = await converted('a\n', ui);
    state.editCell(tab, 0, 0, 'x');
    const ok = await commands.save(tab, { encoding: 'keep', bom: 'keep', lineEnding: 'keep' });
    expect(ok).toBe(false);
    expect(tab.doc.isDirty).toBe(true);
  });

  it('CSV export requires explicit confirmation and never runs when cancelled', async () => {
    const ui = stubUi({ chooseExportCsv: vi.fn(async () => null) });
    const { commands, tab } = await converted('1,2\n', ui);
    const ok = await commands.exportCsv(tab);
    expect(ok).toBe(false);
    expect(ui.chooseExportCsv).toHaveBeenCalledWith('data.rsf', ',');
  });

  it('confirmed CSV export downloads calculated values', async () => {
    let captured: Blob | null = null;
    URL.createObjectURL = vi.fn((b: Blob) => {
      captured = b;
      return 'blob:fake';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
    try {
      const ui = stubUi();
      const { state, commands, tab } = await converted('1,2\n', ui);
      state.editCell(tab, 0, 1, '=A1*10');
      const ok = await commands.exportCsv(tab);
      expect(ok).toBe(true);
      expect(captured).not.toBeNull();
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(captured as unknown as Blob);
      });
      expect(text).toBe('1,10\n');
      // The RSF document itself is untouched (still holds the formula).
      expect(tab.doc.getValue(0, 1)).toBe('=A1*10');
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('reopen/convert/save-with-options are disabled for RSF (an .rsf file has no save options)', async () => {
    const { commands } = await converted('a\n');
    expect(commands.isEnabled('file.saveOptions')).toBe(false);
    expect(commands.isEnabled('file.reopen')).toBe(false);
    expect(commands.isEnabled('sheet.exportCsv')).toBe(true);
    expect(commands.isEnabled('sheet.convert')).toBe(false);
  });

  // ----- File System Access save picker ordering -----
  //
  // showSaveFilePicker() must run inside the user gesture, before the async
  // .rsf explanation and compression. These tests install a fake
  // showSaveFilePicker and assert the ordering and cancellation semantics.

  type WritableSink = { bytes: Uint8Array | null; closed: boolean };

  function fakeSaveHandle(sink: WritableSink): FileSystemFileHandle {
    return {
      createWritable: vi.fn(async () => ({
        write: vi.fn(async (data: Uint8Array) => {
          sink.bytes = data.slice();
        }),
        close: vi.fn(async () => {
          sink.closed = true;
        }),
      })),
    } as unknown as FileSystemFileHandle;
  }

  function withSavePicker(picker: unknown): () => void {
    const g = globalThis as { showSaveFilePicker?: unknown };
    const had = 'showSaveFilePicker' in g;
    const prev = g.showSaveFilePicker;
    g.showSaveFilePicker = picker;
    return () => {
      if (had) g.showSaveFilePicker = prev;
      else delete g.showSaveFilePicker;
    };
  }

  const KEEP = { encoding: 'keep', bom: 'keep', lineEnding: 'keep' } as const;

  it('a new RSF save opens the picker synchronously — before any encoding', async () => {
    const sink: WritableSink = { bytes: null, closed: false };
    const handle = fakeSaveHandle(sink);
    let resolvePicker!: (h: FileSystemFileHandle) => void;
    const picker = vi.fn(() => new Promise<FileSystemFileHandle>((resolve) => (resolvePicker = resolve)));
    const restore = withSavePicker(picker);
    try {
      const { commands, tab } = await converted('a,b\n1,2\n');
      expect(tab.handle).toBeNull();
      // Start the save but do NOT await it yet.
      const pending = commands.save(tab, KEEP);
      // The picker must already have been called synchronously, and nothing
      // may have been encoded or written yet (no async boundary crossed).
      expect(picker).toHaveBeenCalledTimes(1);
      expect(sink.bytes).toBeNull();
      // Now let the picker resolve; the rest of the save runs afterwards.
      resolvePicker(handle);
      expect(await pending).toBe(true);
      expect(sink.bytes).not.toBeNull();
      expect(sink.closed).toBe(true);
    } finally {
      restore();
    }
  });

  it('a successful picker result is retained and used to write the bytes', async () => {
    const sink: WritableSink = { bytes: null, closed: false };
    const handle = fakeSaveHandle(sink);
    const picker = vi.fn(async () => handle);
    const restore = withSavePicker(picker);
    try {
      const ui = stubUi();
      const { commands, tab } = await converted('a,b\n1,2\n', ui);
      const ok = await commands.save(tab, KEEP);
      expect(ok).toBe(true);
      expect(handle.createWritable).toHaveBeenCalledTimes(1);
      expect(sink.bytes).not.toBeNull();
      // The handle is retained so subsequent saves overwrite without a picker.
      expect(tab.handle).toBe(handle);
      expect(ui.notify).toHaveBeenCalledWith(`Saved as "${tab.name}".`, 'info');
    } finally {
      restore();
    }
  });

  it('the file name typed in the save picker becomes the tab name', async () => {
    const sink: WritableSink = { bytes: null, closed: false };
    const handle = Object.assign(fakeSaveHandle(sink), { name: 'Budget 2026.rsf' });
    const restore = withSavePicker(vi.fn(async () => handle));
    try {
      const { state, commands, tab } = await converted('a,b\n1,2\n');
      const before = tab.name;
      const events: Array<[string, string]> = [];
      state.subscribe((event) => events.push([event, tab.name]));
      expect(await commands.save(tab, KEEP)).toBe(true);
      expect(tab.name).toBe('Budget 2026.rsf');
      expect(tab.doc.kind === 'rsf' && tab.doc.name).toBe('Budget 2026.rsf');
      // Told as soon as it is known, so that the file tab shows it; not as `tabs`,
      // which would drop what is being typed in a cell (tests/ui/shell/save-keeps-place.test.ts).
      expect(events.find(([, name]) => name !== before)).toEqual(['doc', 'Budget 2026.rsf']);
      expect(events.map(([event]) => event)).not.toContain('tabs');
    } finally {
      restore();
    }
  });

  it('cancelling the picker leaves the document dirty and unassociated', async () => {
    const picker = vi.fn(async () => {
      throw new DOMException('User cancelled', 'AbortError');
    });
    const restore = withSavePicker(picker);
    try {
      const ui = stubUi();
      const { state, commands, tab } = await converted('a\n', ui);
      state.editCell(tab, 0, 0, 'x');
      expect(tab.doc.isDirty).toBe(true);
      const ok = await commands.save(tab, KEEP);
      expect(ok).toBe(false);
      expect(picker).toHaveBeenCalledTimes(1);
      expect(tab.handle).toBeNull(); // association untouched
      expect(tab.doc.isDirty).toBe(true); // still unsaved
      // No misleading save-success notification.
      expect(ui.notify).not.toHaveBeenCalledWith(expect.stringContaining('Saved'), 'info');
      expect(ui.notify).not.toHaveBeenCalledWith(expect.stringContaining('download'), 'info');
    } finally {
      restore();
    }
  });

  it('a picker the browser refuses to open is asked about, and the document stays dirty', async () => {
    const picker = vi.fn(async () => {
      throw new Error('not now');
    });
    const restore = withSavePicker(picker);
    try {
      const ui = stubUi();
      const { state, commands, tab } = await converted('a\n', ui);
      state.editCell(tab, 0, 0, 'x');
      expect(tab.doc.isDirty).toBe(true);
      const ok = await commands.save(tab, KEEP);
      expect(ok).toBe(false);
      expect(tab.handle).toBeNull(); // association untouched
      expect(tab.doc.isDirty).toBe(true); // still unsaved
      expect(ui.chooseAfterFailedSave).toHaveBeenCalledExactlyOnceWith({
        of: 'tab',
        name: tab.name,
        reason: 'no-save-dialog',
        details: 'not now',
        original: null,
        next: ['saveAs'],
      });
    } finally {
      restore();
    }
  });

  it('an existing associated handle saves without reopening the picker', async () => {
    const sink: WritableSink = { bytes: null, closed: false };
    const handle = fakeSaveHandle(sink);
    const picker = vi.fn(async () => {
      throw new Error('the picker must not be shown when a handle already exists');
    });
    const restore = withSavePicker(picker);
    try {
      const { commands, tab } = await converted('a\n');
      tab.handle = handle; // already associated with a file on disk
      tab.rsfSaveExplained = true; // opened/saved before
      const ok = await commands.save(tab, KEEP);
      expect(ok).toBe(true);
      expect(picker).not.toHaveBeenCalled();
      expect(handle.createWritable).toHaveBeenCalledTimes(1);
      expect(sink.bytes).not.toBeNull();
    } finally {
      restore();
    }
  });

  it('falls back to a download (reported as such) when the picker API is unavailable', async () => {
    interceptDownloads();
    const restore = withSavePicker(undefined); // File System Access API unavailable
    try {
      const ui = stubUi();
      const { commands, tab } = await converted('a\n', ui);
      const ok = await commands.save(tab, KEEP);
      expect(ok).toBe(true);
      // A download never associates a handle nor claims an overwrite.
      expect(tab.handle).toBeNull();
      expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('download'), 'info');
      // The overwrite notice ("…overwritten in place.") must not appear; the
      // download notice mentions "NOT overwritten", so match the unique phrase.
      expect(ui.notify).not.toHaveBeenCalledWith(expect.stringContaining('in place'), 'info');
    } finally {
      restore();
    }
  });
});

describe('find/replace on RSF documents', () => {
  it('replace-all edits raw inputs atomically', async () => {
    const { state, commands, tab } = await converted('cat,dog\ncat,cat\n');
    const { compileQuery } = await import('../../../src/core/search');
    const result = await commands.replaceAll(
      compileQuery({ text: 'cat', matchCase: false, regex: false }),
      'cow',
    );
    expect(result.count).toBe(3);
    expect(tab.doc.getValue(0, 0)).toBe('cow');
    state.undo(tab);
    expect(tab.doc.getValue(0, 0)).toBe('cat');
  });
});

describe('fill down and fill handle', () => {
  it('fills the top row down, adjusting relative formula references', async () => {
    const { state, commands, tab } = await converted('10,=A1\n0,0\n0,0\n');
    state.setSelection(tab, { row: 0, col: 1 }, { row: 2, col: 1 });
    const applied = await commands.fillDown(tab);
    expect(applied).toBe(true);
    expect(tab.doc.getValue(1, 1)).toBe('=A2');
    expect(tab.doc.getValue(2, 1)).toBe('=A3');
    // One undo reverses the whole fill.
    state.undo(tab);
    expect(tab.doc.getValue(1, 1)).toBe('0');
    expect(tab.doc.getValue(2, 1)).toBe('0');
  });

  it('fills plain values into a CSV without converting it', async () => {
    const { state, commands, ui, tab } = setup('"1",2\n3,4\n5\n');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 2, col: 0 });
    expect(await commands.fillDown(tab)).toBe(true);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(saved(asCsv(tab.doc))).toEqual(utf8('"1",2\n1,4\n1\n'));
    state.undo(tab);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('a CSV fill that writes back what the file holds leaves no edit behind', async () => {
    const { state, commands, tab } = setup('1\n1\n');
    await commands.commitCellEdit(tab, 1, 0, '9');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 1, col: 0 });
    expect(await commands.fillDown(tab)).toBe(true);
    expect(tab.doc.isDirty).toBe(false);
    state.undo(tab);
    expect(tab.doc.getValue(1, 0)).toBe('9');
  });

  it.each([
    ['a formula', '=B1,2\n3,4\n', { row: 1, col: 0 }],
    ['a row without the field', '1,2\n3\n', { row: 1, col: 1 }],
  ])('offers to convert a CSV before filling with %s', async (_what, csv, to) => {
    const { state, commands, ui, tab } = setup(csv);
    state.setSelection(tab, { row: 0, col: to.col }, to);
    expect(await commands.fillDown(tab)).toBe(true);
    expect(ui.confirmConvert).toHaveBeenCalledWith('fill', 'data.csv');
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.getValue(1, to.col)).toBe(to.col === 0 ? '=B2' : '2');
  });

  it('declining conversion leaves the CSV untouched', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { commands, tab } = setup('1\n2\n', ui);
    // The handle dragged past the last row: a CSV cannot grow a row.
    const source = { top: 0, bottom: 1, left: 0, right: 0 };
    expect(await commands.applyFill(tab, source, { ...source, bottom: 4 })).toBe(false);
    expect(ui.confirmConvert).toHaveBeenCalledWith('fill', 'data.csv');
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.isDirty).toBe(false);
  });

  it('does nothing when only one row is selected', async () => {
    const { state, commands, tab } = await converted('1,2\n');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    expect(await commands.fillDown(tab)).toBe(false);
  });

  it('a fill-handle drag can grow the grid, and undo removes the growth atomically', async () => {
    const { state, commands, tab } = await converted('7\n');
    expect(tab.doc.rowCount).toBe(1);
    const applied = await commands.applyFill(
      tab,
      { top: 0, bottom: 0, left: 0, right: 0 },
      { top: 0, bottom: 2, left: 0, right: 0 },
    );
    expect(applied).toBe(true);
    expect(tab.doc.rowCount).toBe(3);
    expect(tab.doc.getValue(2, 0)).toBe('7');
    state.undo(tab);
    expect(tab.doc.rowCount).toBe(1);
  });
});
