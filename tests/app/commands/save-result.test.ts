// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What a tab is after a save (src/app/commands/save-result.ts), for every kind
 * of file: saved only when its own file holds what it shows.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import type { AfterFailedSave } from '../../../src/app/ports/ui-port';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { isCsv } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { pauseBetweenPresses } from '../../support/presses';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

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

/** A file on a disk that refuses to be written while `refuses` is set. */
function disk(name: string, initial: Uint8Array) {
  const file = { bytes: initial, refuses: true, writes: 0 };
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    getFile: async () => new File([file.bytes.slice()], name, { lastModified: file.writes }),
    createWritable: async () => {
      if (file.refuses) {
        throw new DOMException('The write was refused.', 'NotAllowedError');
      }
      return {
        write: async (data: Uint8Array) => {
          file.bytes = data.slice();
          file.writes += 1;
        },
        close: async () => undefined,
      };
    },
  } as unknown as FileSystemFileHandle;
  return { file, handle };
}

async function open(name: string, bytes: Uint8Array, overrides: Partial<UiPort> = {}) {
  const { file, handle } = disk(name, bytes);
  const state = new AppState();
  const ui = stubUi(overrides);
  const commands = new Commands(state, ui, document);
  await commands.openFiles([
    { name, bytes, handle, size: bytes.length, stamp: { lastModified: 0, size: bytes.length } },
  ]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { file, state, ui, commands, tab };
}

/** Types `value` into the first column's last cell; its first can be a heading. */
const type = (state: AppState, tab: Tab, value: string): boolean =>
  state.editCell(tab, tab.doc.rowCount - 1, 0, value);

const typed = (tab: Tab): string => tab.doc.getValue(tab.doc.rowCount - 1, 0);

/** The files the browser was given to download. */
let downloads: string[];

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  downloads = [];
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Answers a save that fails with `answer`. */
const answering = (answer: AfterFailedSave): Partial<UiPort> => ({
  chooseAfterFailedSave: vi.fn(async () => answer),
});

const ANSWERS = ['download', 'keep'] as const;

describe.each(FILES)('when %s cannot be overwritten', (name, make) => {
  it.each(ANSWERS)('keeps the changes unsaved after "%s", and the next save writes them', async (answer) => {
    const original = await make();
    const { file, state, commands, tab } = await open(name, original, answering(answer));
    const { fileSize } = tab;
    type(state, tab, 'changed');
    await commands.run('file.save');

    const downloaded = answer === 'download' ? [name] : [];
    expect(downloads).toEqual(downloaded);
    expect(file.bytes).toEqual(original);
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.fileSize).toBe(fileSize);
    expect(tab.savedEdits ?? null).toBeNull();

    file.refuses = false;
    await pauseBetweenPresses();
    await commands.run('file.save');
    expect(downloads).toEqual(downloaded);
    expect(file.writes).toBe(1);
    expect(tab.doc.isDirty).toBe(false);
    expect(typed(tab)).toBe('changed');

    // The file on disk opens with the change in it.
    const again = await open(name, file.bytes);
    expect(typed(again.tab)).toBe('changed');
  });

  it('can still undo to what the file holds', async () => {
    const { state, commands, tab } = await open(name, await make(), answering('download'));
    const before = typed(tab);
    type(state, tab, 'changed');
    await commands.run('file.save');
    expect(tab.doc.isDirty).toBe(true);
    state.undo(tab);
    expect(typed(tab)).toBe(before);
    if (isCsv(tab.doc)) {
      expect(tab.doc.isDirty).toBe(false);
    }
  });

  it('asks once for a double press, and again for what is typed after it', async () => {
    const { state, ui, commands, tab } = await open(name, await make());
    type(state, tab, 'changed');
    await commands.run('file.save');
    await commands.run('file.save');
    expect(ui.chooseAfterFailedSave).toHaveBeenCalledTimes(1);
    type(state, tab, 'more');
    await commands.run('file.save');
    expect(ui.chooseAfterFailedSave).toHaveBeenCalledTimes(2);
  });

  it.each(ANSWERS)('does not close the tab for Save and Close after "%s"', async (answer) => {
    const { state, commands, tab } = await open(name, await make(), {
      ...answering(answer),
      confirmUnsaved: vi.fn(async () => 'save' as const),
    });
    type(state, tab, 'changed');
    await commands.closeTab(tab);
    expect(state.tabs).toEqual([tab]);
    expect(tab.doc.isDirty).toBe(true);
  });
});

describe('a download that nobody can tell the end of', () => {
  /** A CSV file with no place to be saved to, and one cell changed. */
  async function edited(overrides: Partial<UiPort> = {}) {
    const all = await open('a.csv', utf8('id,name\n1,Ann\n'), overrides);
    all.tab.handle = null;
    all.state.editCell(all.tab, 1, 1, 'Bo');
    return all;
  }

  it('does not say that only the changed cells were rewritten, as the save of a file does', async () => {
    const { commands, tab } = await edited();
    await commands.run('file.save');
    expect(downloads).toEqual(['a.csv']);
    expect(tab.doc.isDirty).toBe(false);
    expect(tab.isUnconfirmed).toBe(true);
    expect(tab.savedEdits ?? null).toBeNull();

    const written = await open('a.csv', utf8('id,name\n1,Ann\n'));
    written.file.refuses = false;
    written.state.editCell(written.tab, 1, 1, 'Bo');
    await written.commands.run('file.save');
    expect(written.tab.savedEdits).toMatchObject({ count: 1 });
    expect(written.tab.isUnconfirmed).toBe(false);
  });

  it('leaves the changes unsaved when the file they belong to is on Google Drive', async () => {
    const { commands, ui, tab } = await edited({
      chooseSaveOptions: vi.fn(async () => ({ ...KEEP_SAVE_OPTIONS, lineEnding: 'crlf' as const })),
    });
    tab.drive = { fileId: 'id', name: 'a.csv' };
    await commands.run('file.saveOptions');
    expect(downloads).toEqual(['a.csv']);
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.isUnconfirmed).toBeFalsy();
    expect(vi.mocked(ui.notify).mock.lastCall![0]).toContain('The changes in this tab are still unsaved.');
  });

  it('is what a tab edited while it was made goes on with, and only that edit is unsaved', async () => {
    const { commands, state, tab } = await edited({
      notifyNcr: vi.fn(async () => void state.editCell(tab, 1, 0, '2')),
      confirmUnrepresentable: vi.fn(async () => true),
      chooseSaveOptions: vi.fn(async () => ({ ...KEEP_SAVE_OPTIONS, encoding: 'shift_jis' as const })),
    });
    state.editCell(tab, 1, 1, '😀');
    await commands.run('file.saveOptions');
    expect(downloads).toEqual(['a.csv']);
    expect(isCsv(tab.doc) && tab.doc.listEdits()).toEqual([{ row: 1, col: 0, value: '2' }]);
    // Without it the tab holds what was downloaded, and nobody can tell whether that was saved.
    state.undo(tab);
    expect([tab.doc.isDirty, tab.isUnconfirmed]).toEqual([false, true]);
  });
});

describe('a CSV file that cannot be overwritten', () => {
  it('still lists its edited cells beside what the file holds', async () => {
    const { state, commands, tab } = await open('a.csv', utf8('id,name\n1,Ann\n'));
    state.editCell(tab, 1, 1, 'Bo');
    await commands.run('file.save');
    expect(isCsv(tab.doc) && tab.doc.listEdits().map(({ row, col }) => [row, col])).toEqual([[1, 1]]);
    expect(isCsv(tab.doc) && new TextDecoder().decode(tab.doc.bytes)).toBe('id,name\n1,Ann\n');
    expect(commands.isEnabled('file.reviewChanges')).toBe(true);
  });

  it('stays a new file, with no bytes to keep, when the one just picked for it cannot be written', async () => {
    const { handle } = disk('picked.csv', new Uint8Array(0));
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => handle),
    );
    try {
      const state = new AppState();
      const commands = new Commands(state, stubUi(answering('download')), document);
      await commands.run('file.newCsv');
      const tab = state.activeTab!;
      state.editCell(tab, 0, 0, 'x');
      await commands.run('file.save');
      expect(downloads).toEqual(['untitled.csv']);
      expect(tab.neverSaved).toBe(true);
      expect(tab.handle).toBeNull();
      expect(tab.doc.isDirty).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
