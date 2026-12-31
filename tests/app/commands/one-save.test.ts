// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saving while a save is under way (src/app/commands/one-save.ts): a second
 * press does not write a second file, what is typed meanwhile is neither
 * dropped nor called saved, and what puts another document in the tab takes
 * turns with its saves. A CSV file is read again after it was written, which
 * the save goes on with too.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { getCsvEngine, initCsvEngine } from '../../../src/core/csv/engine';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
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
  vi.restoreAllMocks();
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

describe('a CSV file changed while it is written', () => {
  it('has only the later changes left, which can be discarded without losing what was written', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open('a.csv', utf8('1,2\n3,4\n'));
    state.editCell(tab, 0, 0, 'first');
    const saving = save();
    await writing();
    state.editCell(tab, 1, 0, 'second');
    finishWrite();
    await saving;
    const table = tab.doc as LosslessDocument;
    expect(textOf(table.bytes)).toBe(textOf(written[0]));
    expect(table.listEdits()).toEqual([{ row: 1, col: 0, value: 'second' }]);
    state.revertAll(tab);
    expect([tab.doc.isDirty, tab.doc.getValue(0, 0), tab.doc.getValue(1, 0)]).toEqual([false, 'first', '3']);
  });

  it('is unsaved when what is written was undone meanwhile, as the file has it', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open('a.csv', utf8('1,2\n'));
    state.editCell(tab, 0, 0, 'first');
    const saving = save();
    await writing();
    state.undo(tab);
    finishWrite();
    expect(await saving).toBe(false);
    expect([textOf(written[0]), tab.doc.getValue(0, 0), tab.doc.isDirty]).toEqual(['first,2\n', '1', true]);

    const again = save();
    await writing();
    finishWrite();
    expect(await again).toBe(true);
    expect(textOf(written[1])).toBe('1,2\n');
  });

  it('is saved when what was done meanwhile was undone, too', async () => {
    const { state, tab, save, writing, finishWrite } = await open('a.csv', utf8('1,2\n'));
    state.editCell(tab, 0, 0, 'first');
    const saving = save();
    await writing();
    state.editCell(tab, 0, 1, 'second');
    state.undo(tab);
    finishWrite();
    expect(await saving).toBe(true);
    expect([tab.doc.isDirty, state.redo(tab) !== null, tab.doc.getValue(0, 1)]).toEqual([
      false,
      true,
      'second',
    ]);
  });

  it('has all changes left, and no list of them, when the later ones cannot be told from the others', async () => {
    // Without the row that ends in a lone CR, the file has nothing to put that row back in front of.
    const { state, commands, tab, save, writing, finishWrite, written } = await open(
      'a.csv',
      utf8('x\ra\nb\n'),
    );
    state.deleteRows(tab, 0, 1);
    state.editCell(tab, 0, 0, '');
    const saving = save();
    await writing();
    state.editCell(tab, 1, 0, 'second');
    expect(commands.isEnabled('file.reviewChanges')).toBe(true);
    finishWrite();
    expect([await saving, tab.doc.isDirty]).toEqual([false, true]);
    // It would compare with the file from before this save.
    expect(commands.isEnabled('file.reviewChanges')).toBe(false);

    const again = save();
    await writing();
    finishWrite();
    expect([await again, tab.doc.isDirty, written.map(textOf)]).toEqual([
      true,
      false,
      ['\nb\n', '\nsecond\n'],
    ]);
  });

  it('has its columns changed only once it is written', async () => {
    const { state, commands, tab, save, writing, finishWrite, written } = await open('a.csv', utf8('1,2\n'));
    state.editCell(tab, 0, 0, 'first');
    const saving = save();
    await writing();
    state.setSelection(tab, { row: 0, col: 1 });
    const inserting = commands.run('sheet.insertColLeft');
    finishWrite();
    expect(await saving).toBe(true);
    await inserting;
    expect([textOf(written[0]), tab.doc.columnCount, tab.doc.isDirty]).toEqual(['first,2\n', 3, true]);
    state.undo(tab);
    expect([tab.doc.getValue(0, 0), tab.doc.columnCount, tab.doc.isDirty]).toEqual(['first', 2, false]);
  });
});

describe('a CSV file that is read again after it was written', () => {
  // Large enough to be read in two parts, with the browser's turn between them.
  const LARGE = utf8('1,2\n'.repeat(1_100_000));

  /** A large file with a change that is being saved. `meanwhile` runs between two parts of the reading. */
  async function saved(meanwhile: (file: Awaited<ReturnType<typeof open>>) => void) {
    const file = await open('a.csv', LARGE);
    file.state.editCell(file.tab, 0, 0, 'first');
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000)); // each look at it ends the slice
    const engine = getCsvEngine();
    const read = engine.parseIndex.bind(engine);
    const reads = vi.spyOn(engine, 'parseIndex').mockImplementationOnce((...stretch) => {
      queueMicrotask(() => meanwhile(file));
      return read(...stretch);
    });
    const saving = file.save();
    await file.writing();
    expect(reads).not.toHaveBeenCalled();
    file.finishWrite();
    return { ...file, table: () => file.tab.doc as LosslessDocument, isSaved: await saving };
  }

  it('is said to be saved before that, and keeps what is typed meanwhile as unsaved', async () => {
    const { ui, table, isSaved, written } = await saved(({ state, tab, ui: { notify } }) => {
      expect(notify).toHaveBeenLastCalledWith(t('notify.savedOverwrite'), 'info');
      state.editCell(tab, 1, 0, 'second');
    });
    expect(ui.notify).toHaveBeenCalledOnce();
    expect(isSaved).toBe(false);
    expect(table().bytes.length).toBe(written[0].length);
    expect(table().listEdits()).toEqual([{ row: 1, col: 0, value: 'second' }]);
    expect(table().getValue(0, 0)).toBe('first');
  });

  it('is not written twice when Save is pressed again meanwhile', async () => {
    let again: Promise<boolean> | undefined;
    const { table, isSaved, written } = await saved(({ save }) => (again = save()));
    expect([isSaved, await again, table().isDirty, written.length]).toEqual([true, true, false, 1]);
  });

  it('keeps its changes as unsaved when there is no memory for that, and can be saved again', async () => {
    const { state, tab, save, writing, finishWrite, written } = await open('a.csv', utf8('1,2\n'));
    state.editCell(tab, 0, 0, 'first');
    const noMemory = new RangeError('Array buffer allocation failed');
    vi.spyOn(getCsvEngine(), 'parseIndex').mockImplementationOnce(() => {
      throw noMemory;
    });
    const reported = vi.spyOn(console, 'error').mockReturnValue(undefined);
    const saving = save();
    await writing();
    finishWrite();
    expect([await saving, reported.mock.calls]).toEqual([false, [[noMemory]]]);
    expect([tab.doc.isDirty, tab.doc.getValue(0, 0)]).toEqual([true, 'first']);
    // Undone, the table is as it was opened, which the file is not any more.
    state.undo(tab);
    expect([tab.doc.isDirty, tab.doc.getValue(0, 0)]).toEqual([true, '1']);

    const again = save();
    await writing();
    finishWrite();
    expect([await again, tab.doc.isDirty]).toEqual([true, false]);
    expect(written.map(textOf)).toEqual(['first,2\n', '1,2\n']);
  });
});

it('compares a text file changed while it is written with what was written', async () => {
  const { state, tab, save, writing, finishWrite, written } = await open('n.txt', utf8('1\n'));
  type(state, tab, 'first');
  const saving = save();
  await writing();
  type(state, tab, 'second');
  finishWrite();
  await saving;
  expect(textOf(tab.textFile!.savedBytes)).toBe(textOf(written[0]));
});

describe('a new CSV file changed while it is saved for the first time', () => {
  /** A new CSV of two rows, with `x` in the first, whose first save is writing. */
  async function newTable() {
    const file = slowFile('n.csv', new Uint8Array(0));
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => file.handle),
    );
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const tab = commands.newCsvDocument();
    state.insertRows(tab, 1, 1);
    state.editCell(tab, 0, 0, 'x');
    const save = (): Promise<boolean> => commands.save(tab, KEEP_SAVE_OPTIONS);
    const saving = save();
    await file.writing();
    return { ...file, state, tab, save, saving };
  }

  it('is an ordinary file with the later edits left to save', async () => {
    const { state, tab, saving, finishWrite, written } = await newTable();
    state.editCell(tab, 1, 0, 'y');
    finishWrite();
    expect(await saving).toBe(false);
    const table = tab.doc as LosslessDocument;
    expect([tab.neverSaved, textOf(table.bytes)]).toEqual([false, textOf(written[0])]);
    expect(table.listEdits()).toEqual([{ row: 1, col: 0, value: 'y' }]);
  });

  it('has all of it left to save when it was given a row', async () => {
    const { state, tab, save, saving, writing, finishWrite, written } = await newTable();
    state.insertRows(tab, 0, 1);
    finishWrite();
    expect([await saving, tab.doc.isDirty, tab.doc.getValue(1, 0)]).toEqual([false, true, 'x']);

    const again = save();
    await writing();
    finishWrite();
    expect([await again, tab.doc.isDirty]).toEqual([true, false]);
    expect(written.map(textOf)).toEqual(['x\n\n', '\nx\n\n']);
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
