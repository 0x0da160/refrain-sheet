// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Closing a file (src/app/commands/close-file.ts), in a browser that can only
 * download what is saved: nobody can tell whether that download was kept, so
 * the file can be opened again, or its closing is asked about.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { isWorkbook } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, takeDownloads, withSaveDialog } from '../../support/disk';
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

let downloads: string[];

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  downloads = takeDownloads();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The app, and how to open a file in it that has no place to be saved to. */
function app(overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi(overrides);
  const commands = new Commands(state, ui, document);
  const open = async (name: string, bytes = utf8('1,2\n')): Promise<Tab> => {
    await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    return tab;
  };
  const save = (tab: Tab): Promise<boolean> => commands.save(tab, KEEP_SAVE_OPTIONS);
  return { state, ui, commands, open, save };
}

/** Types `value` into the first column's last cell; its first can be a heading. */
const type = (state: AppState, tab: Tab, value: string): boolean =>
  state.editCell(tab, tab.doc.rowCount - 1, 0, value);

const typed = (tab: Tab): string => tab.doc.getValue(tab.doc.rowCount - 1, 0);

/** The button of the notice shown last. */
const offered = (ui: UiPort) => vi.mocked(ui.offer).mock.lastCall![1];

describe.each(FILES)('%s, which was only downloaded', (name, make) => {
  it('has nothing left to save, but does not count as saved', async () => {
    const { state, open, save } = app();
    const tab = await open(name, await make());
    type(state, tab, 'changed');
    expect(tab.isUnconfirmed).toBeFalsy();
    expect(await save(tab)).toBe(true);
    expect(downloads).toEqual([name]);
    expect(tab.doc.isDirty).toBe(false);
    expect(tab.isUnconfirmed).toBe(true);

    type(state, tab, 'more');
    expect(tab.doc.isDirty).toBe(true);
    state.undo(tab);
    expect(typed(tab)).toBe('changed');
    expect(tab.isUnconfirmed).toBe(true);
  });

  it('closes without a question, and opens again where it was, with its undo history', async () => {
    const { state, ui, commands, open, save } = app();
    const first = await open('first.csv');
    const tab = await open(name, await make());
    const last = await open('last.csv');
    const before = typed(tab);
    type(state, tab, 'changed');
    await save(tab);
    await commands.closeTab(tab);
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(ui.confirmUnsaved).not.toHaveBeenCalled();
    expect(state.tabs).toEqual([first, last]);
    expect(ui.offer).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ui.offer).mock.calls[0][0]).toContain(name);

    const { label, run, applies } = offered(ui);
    expect(label).toBe('Reopen');
    expect(applies()).toBe(true);
    run();
    expect(state.tabs).toEqual([first, tab, last]);
    expect(state.activeTab).toBe(tab);
    expect(typed(tab)).toBe('changed');
    expect(tab.isUnconfirmed).toBe(true);
    expect(applies()).toBe(false);
    if (!isWorkbook(tab.doc)) {
      state.undo(tab);
      expect(typed(tab)).toBe(before);
    }
  });

  it('opens again after Save and Close, which could only download it', async () => {
    const { state, ui, commands, open } = app({ confirmUnsaved: vi.fn(async () => 'save' as const) });
    const tab = await open(name, await make());
    type(state, tab, 'changed');
    await commands.closeTab(tab);
    expect(downloads).toEqual([name]);
    expect(state.tabs).toEqual([]);
    offered(ui).run();
    expect(state.tabs).toEqual([tab]);
    expect(typed(tab)).toBe('changed');
  });
});

describe('closing a file that was only downloaded', () => {
  it('keeps what was typed after the download too, though the user closed without saving it', async () => {
    const { state, ui, commands, open, save } = app();
    const tab = await open('a.csv');
    type(state, tab, 'changed');
    await save(tab);
    type(state, tab, 'more');
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).toHaveBeenCalledTimes(1);
    expect(ui.confirm).not.toHaveBeenCalled();
    offered(ui).run();
    expect(typed(tab)).toBe('more');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('keeps the last one only', async () => {
    const { state, ui, commands, open, save } = app();
    const [first, second] = [await open('first.csv'), await open('second.csv')];
    await save(first);
    await save(second);
    await commands.closeTab(first);
    const earlier = offered(ui);
    await commands.closeTab(second);
    expect(earlier.applies()).toBe(false);
    expect(offered(ui).applies()).toBe(true);
    expect(state.closedTab.tab).toBe(second);
  });

  it('leaves the kept one alone when a file that was not saved, or was written, is closed', async () => {
    const { state, ui, commands, open, save } = app();
    const kept = await open('kept.csv');
    await save(kept);
    await commands.closeTab(kept);
    const disk = new Disk('written.csv', utf8('1,2\n'));
    const written = await open('written.csv');
    written.handle = disk.handle;
    type(state, written, 'changed');
    await save(written);
    expect(disk.text).toBe('changed,2\n');
    for (const tab of [written, await open('looked-at.csv')]) {
      await commands.closeTab(tab);
    }
    expect(state.tabs).toEqual([]);
    expect(ui.offer).toHaveBeenCalledTimes(1);
    expect(state.closedTab.tab).toBe(kept);
  });

  it('has nothing to open again once the file was saved to a place that is known', async () => {
    const { state, ui, commands, open, save } = app();
    const tab = await open('n.txt', utf8('1\n'));
    await save(tab);
    expect(tab.isUnconfirmed).toBe(true);
    const disk = new Disk('picked.txt');
    withSaveDialog(disk);
    type(state, tab, 'changed');
    expect(await save(tab)).toBe(true);
    expect(disk.text).toBe('changed');
    expect(tab.isUnconfirmed).toBe(false);
    await commands.closeTab(tab);
    expect(state.tabs).toEqual([]);
    expect(ui.offer).not.toHaveBeenCalled();
    expect(state.closedTab.tab).toBeNull();
  });

  it('is asked about as any unsaved file is once it became a spreadsheet, which no download has', async () => {
    const { ui, commands, open, save } = app({ confirmUnsaved: vi.fn(async () => 'cancel' as const) });
    const tab = await open('a.csv');
    await save(tab);
    expect(await commands.ensureRsf(tab, 'formula')).toBeTruthy();
    expect(tab.isUnconfirmed).toBe(false);
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).toHaveBeenCalledWith(['a.rsf']);
    expect(ui.confirm).not.toHaveBeenCalled();
  });

  it('runs from the action search and the menu of a tab for as long as there is one', async () => {
    const { state, commands, open, save } = app();
    expect(commands.isEnabled('file.reopenClosed')).toBe(false);
    expect(commands.disabledReason('file.reopenClosed')).toContain('only downloaded');
    const tab = await open('a.csv');
    await save(tab);
    await commands.closeTab(tab);
    expect(commands.isEnabled('file.reopenClosed')).toBe(true);
    await commands.run('file.reopenClosed');
    expect(state.activeTab).toBe(tab);
    expect(commands.isEnabled('file.reopenClosed')).toBe(false);
  });

  it('keeps nothing when the file was closed another way while it was saved', async () => {
    const { state, ui, commands, open } = app({ confirmUnsaved: vi.fn(async () => 'save' as const) });
    const tab = await open('a.csv');
    type(state, tab, 'changed');
    const closing = commands.closeTab(tab);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => state.closeTab(tab.id));
    await closing;
    expect(state.tabs).toEqual([]);
    expect(ui.offer).not.toHaveBeenCalled();
    expect(state.closedTab.tab).toBeNull();
  });
});

describe('closing a file that was only downloaded and cannot stay in memory', () => {
  const MIB = 1024 * 1024;

  /** Each makes a tab one that is not kept. */
  const REASONS: ReadonlyArray<readonly [string, (tab: Tab) => void]> = [
    ['is large', (tab) => void (tab.fileSize = 32 * MIB + 1)],
    ['has a password', (tab) => void (tab.encryption = {} as Tab['encryption'])],
    ['has a password, in an Excel workbook', (tab) => void (tab.xlsx = { encryption: {} } as Tab['xlsx'])],
  ];

  it.each(REASONS)('asks first when it %s, and closes it for good', async (_why, make) => {
    const { state, ui, commands, open, save } = app({ confirm: vi.fn(async () => false) });
    const tab = await open('a.csv');
    await save(tab);
    make(tab);
    await commands.closeTab(tab);
    expect(ui.confirm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ui.confirm).mock.calls[0][0]).toBe('Close "a.csv"?');
    expect(state.tabs).toEqual([tab]);

    vi.mocked(ui.confirm).mockResolvedValue(true);
    await commands.closeTab(tab);
    expect(state.tabs).toEqual([]);
    expect(ui.offer).not.toHaveBeenCalled();
    expect(state.closedTab.tab).toBeNull();
  });

  it('asks for a workbook of many cells, whose file is small', async () => {
    const { state, ui, commands, open, save } = app({ confirm: vi.fn(async () => false) });
    const tab = await open('b.rsf', book());
    await save(tab);
    const { doc } = tab;
    vi.spyOn((doc as RsfDocument).sheets[0], 'rowCount', 'get').mockReturnValue(250_001);
    await commands.closeTab(tab);
    expect(ui.confirm).toHaveBeenCalledTimes(1);
    expect(state.tabs).toEqual([tab]);
  });

  it('asks no second time when the user closed without saving the last changes', async () => {
    const { state, ui, commands, open, save } = app();
    const tab = await open('a.csv');
    await save(tab);
    tab.fileSize = 32 * MIB + 1;
    type(state, tab, 'changed');
    await commands.closeTab(tab);
    expect(ui.confirmUnsaved).toHaveBeenCalledTimes(1);
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(state.tabs).toEqual([]);
  });

  it('keeps one of the largest size that may stay', async () => {
    const { state, ui, commands, open, save } = app();
    const tab = await open('a.csv');
    await save(tab);
    tab.fileSize = 32 * MIB;
    await commands.closeTab(tab);
    expect(ui.confirm).not.toHaveBeenCalled();
    expect(state.closedTab.tab).toBe(tab);
  });
});
