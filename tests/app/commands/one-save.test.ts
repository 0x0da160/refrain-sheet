// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saving while a save is under way (src/app/commands/one-save.ts): a second
 * press does not write a second file, what is typed meanwhile is neither
 * dropped nor called saved, and what puts another document in the tab takes
 * turns with its saves.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** A file whose writes each wait until they are let through. */
function slowFile(name: string, bytes: Uint8Array) {
  const waiting: Array<() => void> = [];
  const written: Uint8Array[] = [];
  let current = bytes;
  const handle = {
    kind: 'file',
    name,
    getFile: async () => new File([current.slice()], name, { lastModified: written.length }),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        await new Promise<void>((resolve) => waiting.push(resolve));
        current = data.slice();
        written.push(current);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  return {
    handle,
    written,
    /** Waits until a write is under way. */
    writing: () => vi.waitFor(() => expect(waiting).toHaveLength(1)),
    /** Lets the write under way finish. */
    finishWrite: () => waiting.shift()!(),
  };
}

async function open(name: string, bytes: Uint8Array, overrides: Partial<UiPort> = {}) {
  const file = slowFile(name, bytes);
  const state = new AppState();
  const ui = stubUi(overrides);
  const commands = new Commands(state, ui, document);
  await commands.openFiles([
    { name, bytes, handle: file.handle, size: bytes.length, stamp: { lastModified: 0, size: bytes.length } },
  ]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  const save = (): Promise<boolean> => commands.save(tab, KEEP_SAVE_OPTIONS);
  return { ...file, state, ui, commands, tab, save };
}

const book = (): Uint8Array =>
  RsfDocument.fromSheetValues('b.rsf', [{ name: 'S', rows: [['1', '2']], columnCount: 2 }]).toBytes();

const FILES: ReadonlyArray<readonly [string, () => Uint8Array | Promise<Uint8Array>]> = [
  ['a.csv', () => utf8('1,2\n')],
  ['l.jsonl', () => utf8('{"a":"1","b":"2"}\n')],
  ['n.txt', () => utf8('1\n')],
  ['b.rsf', book],
  [
    'x.xlsx',
    () => xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]) }] }),
  ],
];

/** Types `value` into the first column's last cell; its first can be a heading. */
const type = (state: AppState, tab: Tab, value: string): boolean =>
  state.editCell(tab, tab.doc.rowCount - 1, 0, value);

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(FILES)('saving %s', (name, bytes) => {
  it('writes the file once when pressed again while it is written', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open(name, await bytes());
    type(state, tab, 'first');
    const saves = [save(), save(), save()];
    await writing();
    finishWrite();
    expect(await Promise.all(saves)).toEqual([true, true, true]);
    expect(written).toHaveLength(1);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('keeps what is typed while it is written as unsaved, and the next save writes it', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open(name, await bytes());
    type(state, tab, 'first');
    const saving = save();
    await writing();
    type(state, tab, 'second');
    finishWrite();
    expect(await saving).toBe(false);
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.doc.getValue(tab.doc.rowCount - 1, 0)).toBe('second');

    const again = save();
    await writing();
    finishWrite();
    expect(await again).toBe(true);
    expect(written).toHaveLength(2);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('writes again for a save asked for while it is written, when something was typed meanwhile', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open(name, await bytes());
    type(state, tab, 'first');
    const saving = save();
    await writing();
    type(state, tab, 'second');
    const again = save();
    finishWrite();
    expect(await saving).toBe(false);
    await writing();
    finishWrite();
    expect(await again).toBe(true);
    expect(written).toHaveLength(2);
    expect(tab.doc.isDirty).toBe(false);
  });
});

describe('a CSV file that is saved while its tab gets another document', () => {
  it('is not written over when the table became a spreadsheet during the save', async () => {
    const { state, commands, tab, save, writing, finishWrite, written } = await open('a.csv', utf8('1,2\n'));
    state.editCell(tab, 0, 0, 'first');
    const saving = save();
    await writing();
    const converting = commands.commitCellEdit(tab, 0, 1, '=1+1');
    finishWrite();
    expect([await saving, await converting]).toEqual([true, true]);
    expect([tab.name, tab.handle, tab.doc.isDirty]).toEqual(['a.rsf', null, true]);
    expect([tab.doc.getValue(0, 0), tab.doc.getValue(0, 1)]).toEqual(['first', '=1+1']);

    const dialog = withSaveDialog(new Disk('a.rsf'));
    expect(await save()).toBe(true);
    expect([dialog.mock.calls.length, written.map(textOf)]).toEqual([1, ['first,2\n']]);
  });

  it('is not written over by a save that began while a large table became a spreadsheet', async () => {
    const { commands, tab, save, written } = await open('a.csv', utf8('1\n'.repeat(25_000)));
    const book = new Disk('a.rsf');
    withSaveDialog(book);
    const converting = commands.commitCellEdit(tab, 0, 0, '=1+1');
    await new Promise((resolve) => setTimeout(resolve)); // it is made in slices, and the first is done
    expect(tab.doc.kind).toBe('csv');
    const saving = save();
    expect([await converting, await saving]).toEqual([true, true]);
    expect([tab.handle, tab.doc.isDirty, written, book.writes]).toEqual([book.handle, false, [], 1]);
  });

  it.each([
    ['file.reopen', 'before'],
    ['file.reopen', 'after'],
    ['file.reopenAs', 'before'],
    ['file.reopenAs', 'after'],
  ] as const)('is read again as saved (%s, the save asked for %s its question)', async (command, order) => {
    let saving: Promise<boolean> | undefined;
    const answer =
      <T>(choice: T) =>
      async (): Promise<T> => {
        saving ??= file.save();
        return choice;
      };
    const file = await open('a.csv', utf8('1,2\n'), {
      chooseReopen: answer({ encoding: 'shift_jis', delimiter: ',' } as const),
      chooseFileType: answer('text' as const),
    });
    const { state, commands, tab, save, writing, finishWrite, written } = file;
    state.editCell(tab, 0, 0, 'first');
    if (order === 'before') {
      saving = save();
    }
    const reading = commands.run(command);
    await writing();
    finishWrite();
    await Promise.all([saving, reading]);
    expect(written.map(textOf)).toEqual(['first,2\n']);
    expect(tab.doc.getValue(0, 0)).toBe(command === 'file.reopen' ? 'first' : 'first,2\n');
    expect(tab.doc.isDirty).toBe(false);
  });
});
