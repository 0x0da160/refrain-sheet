// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Delete Rows on a CSV file that has a file behind it
 * (knowledge/domains/csv-preservation-guarantee.md): no conversion prompt, one undo step,
 * only the rows a filter shows, a sort cleared with its notice, refusals
 * that say why, Discard All Edits bringing the rows back, the save safety
 * net, and the CSV-only edition.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../../src/app/state';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { setMinimalEditionForTests } from '../../../../src/app/edition';
import { encodeText } from '../../../../src/core/csv/encoding';
import { serializeDocument, KEEP_SAVE_OPTIONS } from '../../../../src/core/csv/serializer';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import { asCsv, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

// The save's read-back safety net does not fire for any file a test can
// build (#880 fixed the last known ones), so one test makes it fire.
const readBack = vi.hoisted(() => ({ fail: false }));
vi.mock('../../../../src/core/csv/serializer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/core/csv/serializer')>();
  return {
    ...actual,
    serializeDocument: (...args: Parameters<typeof actual.serializeDocument>) => {
      if (readBack.fail) throw new actual.ReadBackError();
      return actual.serializeDocument(...args);
    },
  };
});

/** A file handle that keeps what is written through it. */
function handle(name: string) {
  let written: Uint8Array | null = null;
  const h = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        written = new Uint8Array(data);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  return { h, written: () => written };
}

/** Open `source` as `t.csv` from disk, unprotected, in a fresh app. */
async function open(source: string | Uint8Array, ui: UiPort = stubUi()) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const disk = handle('t.csv');
  const bytes = typeof source === 'string' ? utf8(source) : source;
  await commands.openFiles([{ name: 't.csv', bytes, handle: disk.h, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, ui, disk, bytes };
}

/** Select whole rows `top..bottom` (document rows). */
function selectRows(state: AppState, tab: Tab, top: number, bottom = top): void {
  state.setSelection(tab, { row: bottom, col: 0 }, { row: top, col: 0 }, 'row');
}

/** The first cell of every row. */
function firsts(tab: Tab): string[] {
  const csv = asCsv(tab.doc);
  return Array.from({ length: csv.rowCount }, (_, row) => csv.getValue(row, 0));
}

const text = (bytes: Uint8Array | null): string | null =>
  bytes === null ? null : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

/** What a plain save would write now. */
function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return text(result.bytes)!;
}

const notified = (ui: UiPort, level: string): string[] =>
  (ui.notify as unknown as { mock: { calls: Array<[string, string]> } }).mock.calls
    .filter(([, kind]) => kind === level)
    .map(([message]) => message);

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMinimalEditionForTests(false);
  readBack.fail = false;
});

describe('Delete Rows on a saved CSV file', () => {
  it('deletes the rows in place, without asking to convert, as one undo step', async () => {
    const source = 'id,name\r\n1,"a"\r\n2,b\r\n3,c';
    const { state, commands, tab, ui, disk } = await open(source);
    const before = tab.doc;
    selectRows(state, tab, 1, 2);
    await commands.run('sheet.deleteRows');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(ui.confirm).toHaveBeenCalledTimes(1); // the rows held values
    expect(tab.doc).toBe(before);
    expect(firsts(tab)).toEqual(['id', '3']);
    expect(wouldSave(tab)).toBe('id,name\r\n3,c');
    expect(tab.doc.isDirty).toBe(true);

    expect(state.undo(tab)).not.toBeNull();
    expect(firsts(tab)).toEqual(['id', '1', '2', '3']);
    expect(tab.doc.isDirty).toBe(false);
    const identity = serializeDocument(asCsv(tab.doc));
    expect(identity).toMatchObject({ ok: true, mode: 'identity' });
    expect(tab.history.canUndo).toBe(false);

    state.redo(tab);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(text(disk.written())).toBe('id,name\r\n3,c');
    // The tab goes on with the saved file: two rows, and Undo still brings the others back.
    expect(tab.doc.rowCount).toBe(2);
    expect(tab.doc.isDirty).toBe(false);
    state.undo(tab);
    expect(firsts(tab)).toEqual(['id', '1', '2', '3']);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(text(disk.written())).toBe(text(identity.ok ? identity.bytes : new Uint8Array(0)));
  });

  it('asks to start editing a protected file before the confirmation, then deletes the rows', async () => {
    const { state, commands, tab, ui } = await open('id,name\r\n1,a\r\n2,b\r\n');
    state.setReadOnly(tab, true);
    selectRows(state, tab, 1);
    vi.mocked(ui.requestEditing).mockResolvedValueOnce(false);
    await commands.run('sheet.deleteRows');
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(firsts(tab)).toEqual(['id', '1', '2']);

    await commands.run('sheet.deleteRows');
    expect(vi.mocked(ui.requestEditing).mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(ui.confirm).mock.invocationCallOrder[0],
    );
    expect(tab.readOnly).toBe(false);
    expect(firsts(tab)).toEqual(['id', '2']);
  });

  it('deletes only the rows a filter shows; the rows it hides stay hidden, and undo brings the filter back', async () => {
    const { state, commands, tab, ui } = await open('name,team\na,x\nb,y\nc,x\nd,y\ne,x\n');
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 5,
      right: 1,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['x'] }],
    };
    expect(state.setFilter(tab, filter)).toBe(true);
    expect([...state.hiddenRows(tab)!].sort()).toEqual([2, 4]);
    selectRows(state, tab, 1, 5);
    await commands.run('sheet.deleteRows');
    expect(ui.confirm).toHaveBeenCalledWith(
      t('dialog.deleteRows.title'),
      t('dialog.deleteRows.visibleMessage', { n: 3, hidden: 2 }),
      expect.any(String),
      expect.any(String),
    );
    expect(firsts(tab)).toEqual(['name', 'b', 'd']);
    expect(tab.doc.filter).toMatchObject({ top: 0, bottom: 2 });
    expect([...state.hiddenRows(tab)!].sort()).toEqual([1, 2]);
    expect(wouldSave(tab)).toBe('name,team\nb,y\nd,y\n');

    state.undo(tab);
    expect(tab.doc.filter).toBe(filter);
    expect([...state.hiddenRows(tab)!].sort()).toEqual([2, 4]);
    state.redo(tab);
    expect(firsts(tab)).toEqual(['name', 'b', 'd']);
    expect(tab.doc.filter).toMatchObject({ top: 0, bottom: 2 });
  });

  it('clears an active sort and says so', async () => {
    const { state, commands, tab, ui } = await open('n\n3\n1\n2\n');
    state.setSort(tab, {
      top: 0,
      left: 0,
      bottom: 3,
      right: 0,
      headerRow: true,
      keys: [{ col: 0, ascending: true }],
    });
    expect(tab.doc.sort).not.toBeNull();
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    expect(firsts(tab)).toEqual(['n', '1', '2']);
    expect(tab.doc.sort).toBeNull();
    expect(notified(ui, 'info')).toContain(t('notify.sortClearedByStructure'));
  });

  it('asks nothing for empty rows and never deletes every row', async () => {
    const { state, commands, tab, ui } = await open('a\n\n\nb\n');
    selectRows(state, tab, 1, 2);
    await commands.run('sheet.deleteRows');
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe('a\nb\n');
    selectRows(state, tab, 0, 1);
    await commands.run('sheet.deleteRows');
    expect(notified(ui, 'warn')).toContain(t('notify.cannotDeleteAll'));
    expect(firsts(tab)).toEqual(['a', 'b']);
  });

  describe('refused, with the reason and what to do instead', () => {
    const next = 'convert the file with File > This File > Convert to RSF Spreadsheet';

    it('when a lone-CR line break would meet a blank row', async () => {
      const { state, commands, tab, ui } = await open('a\rb\n\nc\n');
      expect(firsts(tab)).toEqual(['a', 'b', '', 'c']);
      selectRows(state, tab, 1);
      await commands.run('sheet.deleteRows');
      const [message] = notified(ui, 'warn');
      expect(message).toContain('The rows were not deleted');
      expect(message).toContain('lone CR');
      expect(message).toContain(next);
      expect(ui.confirm).not.toHaveBeenCalled();
      expect(firsts(tab)).toEqual(['a', 'b', '', 'c']);
      expect(tab.history.canUndo).toBe(false);
    });

    it('when the new first row starts with the bytes of a BOM', async () => {
      const { state, commands, tab, ui } = await open('x\n﻿y\n');
      selectRows(state, tab, 0);
      await commands.run('sheet.deleteRows');
      expect(notified(ui, 'warn')[0]).toContain('same bytes as a BOM');
      expect(tab.doc.rowCount).toBe(2);
    });

    it('when the file may be in an encoding where a line-break byte is part of a character', async () => {
      const utf16 = new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00, 0x62, 0x00, 0x0a, 0x00]);
      const { state, commands, tab, ui } = await open(utf16);
      // Opened as Shift_JIS by hand (File > Reopen with Encoding).
      state.setBaseline(tab, asCsv(tab.doc).reinterpret({ encoding: 'shift_jis' }));
      const rows = tab.doc.rowCount;
      selectRows(state, tab, 0);
      await commands.run('sheet.deleteRows');
      expect(notified(ui, 'warn')).toContainEqual(expect.stringContaining('it may be in UTF-16'));
      expect(tab.doc.rowCount).toBe(rows);
    });

    it('in the CSV-only edition, offering the regular edition instead', async () => {
      setMinimalEditionForTests(true);
      const { state, commands, tab, ui } = await open('a\rb\n\nc\n');
      selectRows(state, tab, 1);
      await commands.run('sheet.deleteRows');
      expect(notified(ui, 'warn')[0]).toContain('open the file in the regular edition');
    });
  });

  it('deletes from a UTF-16 file, and saves the rest as it was', async () => {
    const utf16 = (body: string) => encodeText(`\ufeff${body}`, 'utf-16le');
    const { state, commands, tab, ui, disk } = await open(utf16('名前\tb\r\n1\t2\r\n3\t4\r\n'));
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    expect(notified(ui, 'warn')).toEqual([]);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(disk.written()).toEqual(utf16('名前\tb\r\n3\t4\r\n'));
  });

  it('works in the CSV-only edition, which has no workbooks', async () => {
    setMinimalEditionForTests(true);
    const { state, commands, tab, ui, disk } = await open('a,b\n1,2\n3,4\n');
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    expect(notified(ui, 'info')).not.toContain(t('notify.minimalNeedsWorkbook'));
    expect(tab.doc.kind).toBe('csv');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(text(disk.written())).toBe('a,b\n3,4\n');
  });

  it('still asks to convert before inserting rows into a saved CSV', async () => {
    const { state, commands, tab, ui } = await open('a\nb\n');
    selectRows(state, tab, 0);
    await commands.run('sheet.insertRowAbove');
    expect(ui.confirmConvert).toHaveBeenCalled();
  });
});

describe('Discard All Edits with deleted rows', () => {
  it('brings every row back with its original value, as one undo step', async () => {
    const { state, commands, tab, ui } = await open('a\nb\nc\nd\n');
    state.editCell(tab, 1, 0, 'B');
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    state.editCell(tab, 0, 0, 'A');
    expect(firsts(tab)).toEqual(['A', 'c', 'd']);

    await commands.run('edit.revertAll');
    expect(firsts(tab)).toEqual(['a', 'b', 'c', 'd']);
    expect(tab.doc.isDirty).toBe(false);
    expect(notified(ui, 'info')).toContain(t('notify.revertedRows', { n: 1 }));
    expect(wouldSave(tab)).toBe('a\nb\nc\nd\n');

    state.undo(tab);
    expect(firsts(tab)).toEqual(['A', 'c', 'd']);
    state.undo(tab); // the edit of row 1
    state.undo(tab); // the deletion: the row comes back with the edit made before it
    expect(firsts(tab)).toEqual(['a', 'B', 'c', 'd']);
    state.redo(tab);
    state.redo(tab);
    state.redo(tab);
    expect(firsts(tab)).toEqual(['a', 'b', 'c', 'd']);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('clears a filter and says so; undo puts it back', async () => {
    const { state, commands, tab, ui } = await open('h\nx\ny\nx\n');
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 2,
      right: 0,
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['x'] }],
    };
    state.setFilter(tab, filter);
    await commands.run('edit.revertAll');
    expect(tab.doc.filter).toBeNull();
    expect(notified(ui, 'info')).toContain(t('notify.viewClearedByRestore'));
    state.undo(tab);
    expect(tab.doc.filter).toBe(filter);
    expect(firsts(tab)).toEqual(['h', 'y', 'x']);
  });

  it('is a plain value revert when no row was deleted', async () => {
    const { state, commands, tab, ui } = await open('a\nb\n');
    state.editCell(tab, 0, 0, 'A');
    await commands.run('edit.revertAll');
    expect(firsts(tab)).toEqual(['a', 'b']);
    expect(notified(ui, 'info')).toContain(t('notify.reverted'));
  });
});

describe('undo of a deletion after the filter changed', () => {
  it('clears the filter it can no longer place', async () => {
    const { state, commands, tab } = await open('h\nx\ny\n');
    selectRows(state, tab, 1);
    await commands.run('sheet.deleteRows');
    state.setFilter(tab, {
      top: 0,
      left: 0,
      bottom: 1,
      right: 0,
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['y'] }],
    });
    state.undo(tab);
    expect(firsts(tab)).toEqual(['h', 'x', 'y']);
    expect(tab.doc.filter).toBeNull();
  });
});

describe('saving with deleted rows', () => {
  it('saves a row emptied next to a lone CR as a row, also with rows deleted', async () => {
    // Emptying "y" would make x's lone CR meet the LF after it, so it is
    // saved as "" (#880).
    const { state, commands, tab, disk } = await open('x\ry\nz\nw\n');
    state.editCell(tab, 1, 0, '');
    selectRows(state, tab, 3);
    await commands.run('sheet.deleteRows');
    expect(tab.doc.rowCount).toBe(3);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(text(disk.written())).toBe('x\r""\nz\n');
  });

  it('refuses, writing nothing, when the saved file would not read back the same', async () => {
    const { state, commands, tab, ui, disk } = await open('x\ny\nz\n');
    selectRows(state, tab, 2);
    await commands.run('sheet.deleteRows');
    readBack.fail = true;
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(disk.written()).toBeNull();
    expect(notified(ui, 'error')).toContain(t('notify.saveFailedReadBack', { name: 't.csv' }));
    expect(tab.doc.isDirty).toBe(true);
  });
});
