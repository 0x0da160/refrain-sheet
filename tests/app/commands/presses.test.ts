// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A command asked for twice by one press, as by a double click or a key held
 * down (`CommandSpec.once`): what makes something new does so once, and what
 * is meant to be repeated is.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type CommandId, type UiPort } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { RsfDocument } from '../../../src/core/rsf/document';
import { pauseBetweenPresses } from '../../support/presses';
import { stubUi } from '../../support/stub-ui';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

async function open(name: string, bytes: Uint8Array, overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi(overrides);
  const commands = new Commands(state, ui, document);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, ui, commands, tab };
}

const openBook = () =>
  open(
    'b.rsf',
    RsfDocument.fromSheetValues('b.rsf', [{ name: 'S', rows: [['1']], columnCount: 1 }]).toBytes(),
  );

/** Runs `id` twice without waiting, as a double click does. */
const twice = (commands: Commands, id: CommandId) => Promise.all([commands.run(id), commands.run(id)]);

/** The names of the files downloaded while the test runs. */
function downloads(): string[] {
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  URL.createObjectURL = () => 'blob:download';
  return names;
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a command asked for twice by one press', () => {
  it.each(['file.new', 'file.newCsv', 'file.newMarkdown', 'help.sampleSales'] as const)(
    '%s makes one document, and another one for the next press',
    async (id) => {
      const state = new AppState();
      const commands = new Commands(state, stubUi(), document);
      await twice(commands, id);
      expect(state.tabs).toHaveLength(1);
      pauseBetweenPresses();
      await twice(commands, id);
      expect(state.tabs).toHaveLength(2);
    },
  );

  it('stays one press however long the key is held', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    for (let i = 0; i < 20; i++) {
      await commands.run('file.new');
      now += 200;
    }
    expect(state.tabs).toHaveLength(1);
  });

  it('opens the browser’s file dialog once', async () => {
    const picker = vi.fn(async () => []);
    vi.stubGlobal('showOpenFilePicker', picker);
    await twice(new Commands(new AppState(), stubUi(), document), 'file.open');
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it('hides the rows of the selected value, not those of the next one too', async () => {
    const { commands, state, tab } = await open('a.csv', utf8('name\nx\ny\nz\n'));
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await twice(commands, 'sheet.filterExcludeCell');
    expect(commands.hiddenRows(tab)).toEqual(new Set([1]));
  });

  it('inserts one shape', async () => {
    const { commands, tab } = await openBook();
    await twice(commands, 'insert.rectangle');
    expect(commands.objectsOf(tab)).toHaveLength(1);
  });

  it('downloads a saved file once', async () => {
    const files = downloads();
    const { state, commands, tab } = await open('a.csv', utf8('a\n'));
    await twice(commands, 'file.save');
    expect(files).toEqual(['a.csv']);
    // What was typed since is saved, however soon the next press comes.
    state.editCell(tab, 0, 0, 'b');
    await commands.run('file.save');
    expect(files).toEqual(['a.csv', 'a.csv']);
    await commands.run('file.save');
    expect(files).toHaveLength(2);
  });

  it('repeats what is meant to be repeated', async () => {
    const { state, commands, tab } = await openBook();
    const rows = tab.doc.rowCount;
    await twice(commands, 'sheet.insertRowAbove');
    expect(tab.doc.rowCount).toBe(rows + 2);
    await twice(commands, 'edit.undo');
    expect(tab.doc.rowCount).toBe(rows);
    const { zoom } = state.activeTab!;
    await twice(commands, 'view.zoom.in');
    expect(state.activeTab!.zoom).toBeGreaterThan(zoom);
  });
});
