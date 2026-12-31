// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What a tab is after a save (src/app/commands/save-result.ts), for every kind
 * of file: saved only when its own file holds what it shows.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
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

describe.each(FILES)('when %s cannot be overwritten and is downloaded instead', (name, make) => {
  it('keeps the changes unsaved, and the next save writes them', async () => {
    const original = await make();
    const { file, state, ui, commands, tab } = await open(name, original);
    const { fileSize } = tab;
    type(state, tab, 'changed');
    await commands.run('file.save');

    expect(downloads).toEqual([name]);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.savedDownloadInstead', { name }), 'warn');
    expect(file.bytes).toEqual(original);
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.fileSize).toBe(fileSize);
    expect(tab.savedEdits ?? null).toBeNull();

    file.refuses = false;
    await pauseBetweenPresses();
    await commands.run('file.save');
    expect(downloads).toHaveLength(1);
    expect(file.writes).toBe(1);
    expect(tab.doc.isDirty).toBe(false);
    expect(typed(tab)).toBe('changed');

    // The file on disk opens with the change in it.
    const again = await open(name, file.bytes);
    expect(typed(again.tab)).toBe('changed');
  });

  it('can still undo to what the file holds', async () => {
    const { state, commands, tab } = await open(name, await make());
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

  it('downloads it once for a double press, and again for what is typed after it', async () => {
    const { state, commands, tab } = await open(name, await make());
    type(state, tab, 'changed');
    await commands.run('file.save');
    await commands.run('file.save');
    expect(downloads).toHaveLength(1);
    type(state, tab, 'more');
    await commands.run('file.save');
    expect(downloads).toHaveLength(2);
  });

  it('does not close the tab for Save and Close', async () => {
    const { state, commands, tab } = await open(name, await make(), {
      confirmUnsaved: vi.fn(async () => 'save' as const),
    });
    type(state, tab, 'changed');
    await commands.closeTab(tab);
    expect(downloads).toEqual([name]);
    expect(state.tabs).toEqual([tab]);
    expect(tab.doc.isDirty).toBe(true);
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
      const commands = new Commands(state, stubUi(), document);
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
