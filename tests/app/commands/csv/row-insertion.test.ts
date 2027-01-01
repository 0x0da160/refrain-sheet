// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Adding rows to an open CSV file (`src/app/commands/csv/row-insertion.ts`):
 * from the menu, from the "+" below the table, by a paste that reaches past
 * the last row, and as copied rows. No conversion, one step of Undo each,
 * also past a save, and every other byte of the file as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../../src/app/state';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { ClipboardController } from '../../../../src/app/clipboard-controller';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { setMinimalEditionForTests } from '../../../../src/app/edition';
import { KEEP_SAVE_OPTIONS } from '../../../../src/core/csv/serializer';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import { asCsv, enc, saved, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

async function open(source: string | Uint8Array, ui: UiPort = stubUi(), name = 't.csv') {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const clipboard = new ClipboardController(state, commands, () => undefined, document);
  commands.clipboardActions = {
    copiedKind: () => clipboard.copiedKind(),
    getCopied: () => clipboard.getCopied(),
  } as Commands['clipboardActions'];
  const file: { bytes: Uint8Array | null } = { bytes: null };
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    createWritable: async () => ({
      write: async (data: Uint8Array) => void (file.bytes = new Uint8Array(data)),
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  const bytes = typeof source === 'string' ? utf8(source) : source;
  await commands.openFiles([{ name, bytes, handle, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, clipboard, tab, ui, file };
}

const text = (bytes: Uint8Array | null): string => new TextDecoder().decode(bytes ?? undefined);

/** What a save now would write. */
const now = (tab: Tab): string => text(saved(asCsv(tab.doc)));

const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

/** Select the rows `from` to `to`, as a click on their numbers does. */
function selectRows(state: AppState, tab: Tab, from: number, to = from): void {
  state.setSelection(tab, { row: to, col: 0 }, { row: from, col: tab.doc.columnCount - 1 }, 'row');
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMinimalEditionForTests(false);
});

const PEOPLE = 'id,name ,"city"\r\n1, "Ann" ,"Oslo"\r\n2,Bob,\r\n3,Cy,"Rome"';

describe('rows of a CSV file', () => {
  it('are inserted without converting it, and every other byte stays', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    selectRows(state, tab, 2, 3);
    await commands.run('sheet.insertRowAbove');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(now(tab)).toBe('id,name ,"city"\r\n1, "Ann" ,"Oslo"\r\n,"",""\r\n,"",""\r\n2,Bob,\r\n3,Cy,"Rome"');
    expect(tab.doc.isDirty).toBe(true);

    state.undo(tab);
    expect([now(tab), tab.doc.isDirty]).toEqual([PEOPLE, false]);
    state.redo(tab);
    expect([tab.doc.rowCount, tab.doc.isDirty]).toEqual([6, true]);
  });

  it('are added at the end by the plus row, and typed into', async () => {
    const { state, commands, tab } = await open(PEOPLE);
    await commands.run('sheet.addRow');
    state.editCell(tab, 4, 1, 'Dee');
    expect(now(tab)).toBe(`${PEOPLE}\r\n,Dee,""`);
    state.undo(tab);
    state.undo(tab);
    expect([now(tab), tab.doc.isDirty]).toEqual([PEOPLE, false]);
  });

  it('can be taken back after the save that wrote them, and brought back after that', async () => {
    const { state, commands, tab, file } = await open('a,b\n1,2\n3,4\n');
    state.editCell(tab, 1, 0, 'x');
    selectRows(state, tab, 2);
    await commands.run('sheet.insertRowAbove');
    state.editCell(tab, 2, 0, 'new');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(text(file.bytes)).toBe('a,b\nx,2\nnew,\n3,4\n');
    expect([tab.doc.isDirty, asCsv(tab.doc).addedRowCount]).toEqual([false, 0]);

    state.undo(tab);
    state.undo(tab);
    expect([now(tab), tab.doc.isDirty, asCsv(tab.doc).deletedRowCount]).toEqual(['a,b\nx,2\n3,4\n', true, 1]);
    state.undo(tab);
    expect(now(tab)).toBe('a,b\n1,2\n3,4\n');
    for (const then of ['a,b\nx,2\n3,4\n', 'a,b\nx,2\n,\n3,4\n', 'a,b\nx,2\nnew,\n3,4\n']) {
      state.redo(tab);
      expect(now(tab)).toBe(then);
    }
    expect(tab.doc.isDirty).toBe(false);
  });

  it('go with what was done before them: each step is still undone in its own rows', async () => {
    const { state, commands, tab } = await open('a\n1\n2\n3\n4\n');
    state.editCell(tab, 4, 0, 'four');
    state.deleteRows(tab, 2, 1);
    selectRows(state, tab, 1);
    await commands.run('sheet.insertRowAbove');
    selectRows(state, tab, 0);
    await commands.run('sheet.insertRowAbove');
    expect(now(tab)).toBe('\na\n\n1\n3\nfour\n');
    const back = ['a\n\n1\n3\nfour\n', 'a\n1\n3\nfour\n', 'a\n1\n2\n3\nfour\n', 'a\n1\n2\n3\n4\n'];
    for (const then of back) {
      state.undo(tab);
      expect(now(tab)).toBe(then);
    }
    expect(tab.doc.isDirty).toBe(false);
    for (const then of [...back.slice(0, 3).reverse(), '\na\n\n1\n3\nfour\n']) {
      state.redo(tab);
      expect(now(tab)).toBe(then);
    }
  });

  it('are gone when they are deleted again, and with Discard All Edits', async () => {
    const { state, commands, tab } = await open(PEOPLE);
    await commands.run('sheet.addRow');
    selectRows(state, tab, 4);
    await commands.run('sheet.deleteRows');
    expect([now(tab), tab.doc.isDirty]).toEqual([PEOPLE, false]);
    await commands.run('sheet.addRow');
    await commands.run('edit.revertAll');
    expect([now(tab), tab.doc.isDirty]).toEqual([PEOPLE, false]);
  });

  it('move an active filter with their rows, and back', async () => {
    const { state, commands, tab } = await open('a,b\n1,x\n2,y\n3,x\n');
    const filter: SheetFilter = {
      ...{ top: 0, left: 0, bottom: 3, right: 1, headerRow: true },
      columns: [{ col: 1, join: 'and', conditions: [], values: ['x'] }],
    };
    state.setFilter(tab, filter);
    expect(state.hiddenRows(tab)).toEqual(new Set([2]));
    selectRows(state, tab, 1);
    await commands.run('sheet.insertRowAbove');
    expect(asCsv(tab.doc).filter).toMatchObject({ top: 0, bottom: 4 });
    expect(state.hiddenRows(tab)).toEqual(new Set([3]));
    state.undo(tab);
    expect(asCsv(tab.doc).filter).toMatchObject({ top: 0, bottom: 3 });
    expect(state.hiddenRows(tab)).toEqual(new Set([2]));
  });

  it('ask to start editing a protected file, and leave it alone when that is declined', async () => {
    const ui = stubUi({ requestEditing: vi.fn(async () => false) });
    const { state, commands, tab } = await open('a\n1\n', ui);
    state.setReadOnly(tab, true);
    await commands.run('sheet.addRow');
    expect([now(tab), tab.doc.isDirty]).toEqual(['a\n1\n', false]);
  });
});

describe('a file whose rows are not certain', () => {
  // "日" in ISO-2022-JP, and a byte that is in no encoding the app reads.
  const JIS = new Uint8Array([27, 36, 66, 70, 124, 27, 40, 66, 44, 97, 10, 0x80, 44, 50, 10]);

  it('is converted for a new row, once the user agrees', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { commands, tab } = await open(JIS, ui);
    await commands.run('sheet.addRow');
    expect(ui.confirmConvert).toHaveBeenCalledWith('insertRows', 't.csv');
    expect([tab.doc.kind, tab.doc.rowCount]).toEqual(['csv', 2]);

    const agreed = await open('a\n"1\n');
    await agreed.commands.run('sheet.addRow');
    expect([agreed.tab.doc.kind, agreed.tab.doc.rowCount]).toEqual(['rsf', 3]);
  });

  it('says why in the CSV-only edition, which has no spreadsheets', async () => {
    setMinimalEditionForTests(true);
    const { commands, tab, ui } = await open(JIS);
    await commands.run('sheet.addRow');
    expect(notified(ui)).toContain(t('notify.csvRowsNotInserted.encoding', { encoding: 'ISO-2022-JP' }));
    expect(tab.doc.rowCount).toBe(2);

    const plain = await open('a\n1\n');
    await plain.commands.run('sheet.addRow');
    expect(now(plain.tab)).toBe('a\n1\n\n');
  });
});

describe('a paste that reaches past the last row', () => {
  const block = [
    ['20', 'x'],
    ['30', 'y,z'],
    ['40', ''],
  ];

  it('adds the rows it needs, in one step of Undo', async () => {
    const { state, commands, tab, ui } = await open('id,n,note\r\n1,"10",a\r\n');
    state.setSelection(tab, { row: 1, col: 1 }, null);
    expect(await commands.applyPaste(tab, block, null)).toBe(true);
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(now(tab)).toBe('id,n,note\r\n1,"20",x\r\n,"30","y,z"\r\n,"40",\r\n');
    state.undo(tab);
    expect([now(tab), tab.doc.isDirty]).toEqual(['id,n,note\r\n1,"10",a\r\n', false]);
    state.redo(tab);
    expect(tab.doc.rowCount).toBe(4);
  });

  it('may begin right below the last row, which has no line ending', async () => {
    const { state, commands, tab } = await open('a,b\n1,2');
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.applyPaste(
      tab,
      [
        ['1', '2'],
        ['3', '4'],
      ],
      null,
    );
    expect(now(tab)).toBe('a,b\n1,2\n3,4');
  });

  it('still asks to convert when it is wider than the table, or holds a formula', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands, tab } = await open('a,b\n1,2\n', ui);
    state.setSelection(tab, { row: 1, col: 1 }, null);
    expect(await commands.applyPaste(tab, block, null)).toBe(false);
    expect(ui.confirmConvert).toHaveBeenLastCalledWith('paste', 't.csv');
    expect(now(tab)).toBe('a,b\n1,2\n');
    // A formula that is not to make it a spreadsheet goes in as the text it is.
    expect(await commands.applyPaste(tab, [['1'], ['=A1']], null)).toBe(true);
    expect(ui.confirmConvert).toHaveBeenLastCalledWith('formula', 't.csv');
    expect(now(tab)).toBe('a,b\n1,1\n,=A1\n');
  });

  it('keeps what the encoding cannot hold as an edit, which the save asks about', async () => {
    const { state, commands, tab } = await open(enc('名前\r\n山田\r\n', 'shift_jis'));
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.applyPaste(tab, [['佐藤'], ['𩸽']], null);
    expect([tab.doc.getValue(1, 0), tab.doc.getValue(2, 0)]).toEqual(['佐藤', '𩸽']);
    expect(asCsv(tab.doc).isEdited(2, 0)).toBe(true);
  });
});

describe('copied rows inserted into a CSV file', () => {
  it('hold what was copied, as the rows beside them are written', async () => {
    const { state, commands, clipboard, tab, ui } = await open('"id",n\n"1",5\n"2",6\n');
    selectRows(state, tab, 1);
    clipboard.copyText();
    selectRows(state, tab, 2);
    await commands.run('edit.insertCopiedRows');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(now(tab)).toBe('"id",n\n"1",5\n"1",5\n"2",6\n');
    expect(notified(ui)).toContain(t('notify.insertedRows', { n: 1, row: 3 }));
    state.undo(tab);
    expect([now(tab), tab.doc.isDirty]).toEqual(['"id",n\n"1",5\n"2",6\n', false]);
  });

  it('go into a new CSV too, which is in no file yet', async () => {
    const { state, commands, clipboard } = await open('a\n');
    const tab = commands.newCsvDocument();
    state.editCell(tab, 0, 0, 'x');
    const rows = tab.doc.rowCount;
    selectRows(state, tab, 0);
    clipboard.copyText();
    selectRows(state, tab, 1);
    await commands.run('edit.insertCopiedRows');
    expect([tab.doc.kind, tab.doc.rowCount, tab.doc.getValue(1, 0)]).toEqual(['csv', rows + 1, 'x']);
  });
});
