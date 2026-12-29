// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * JSON files edited as a table in the app: from the text to the table and
 * back, saved into the same file, and exported. What a save does to the bytes
 * is `tests/core/csv/json-array.test.ts`.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { tableFormatOf } from '../../../src/app/table-format';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const SHOP = '[\n  { "id": 1, "at": { "city": "Kofu" } },\n  { "id": 2 }\n]\n';

/** `json` opened from a file on disk and unprotected; a save changes what the file holds. */
async function openJson(json = SHOP, ui: UiPort = stubUi()) {
  const state = new AppState();
  state.announce = vi.fn();
  const commands = new Commands(state, ui, document);
  const disk = { text: json };
  const handle = {
    kind: 'file',
    name: 'shop.json',
    isSameEntry: async () => false,
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getFile: async () => new File([disk.text], 'shop.json'),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        disk.text = new TextDecoder().decode(data);
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  await commands.openFiles([{ name: 'shop.json', bytes: utf8(json), handle, size: json.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { ui, state, commands, tab, disk };
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  setLocale('en');
});

describe('editing a JSON file as a table', () => {
  it('opens a .json file as text, and turns it into a table that saves into the same file', async () => {
    const { commands, state, tab, disk, ui } = await openJson();
    expect(tab.textFile?.kind).toBe('json');
    await commands.run('source.editAsTable');
    expect(state.tabs).toHaveLength(1);
    expect(tab.textFile).toBeNull();
    expect(tableFormatOf(tab)).toBe('json');
    expect(tab.doc.getValue(1, 1)).toBe('{ "city": "Kofu" }');
    expect(ui.confirm).not.toHaveBeenCalled();

    state.editCell(tab, 2, 0, '20');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(disk.text).toBe(SHOP.replace('"id": 2', '"id": 20'));
    expect(tab.doc.isDirty).toBe(false);
    expect(tableFormatOf(tab)).toBe('json');
  });

  it('saves changed text first, and leaves it as it is when that is declined', async () => {
    const confirm = vi.fn(async () => false);
    const { commands, state, tab, disk } = await openJson(SHOP, stubUi({ confirm }));
    const changed = SHOP.replace('Kofu', 'Ueda');
    state.editCell(tab, 0, 0, changed);
    await commands.run('source.editAsTable');
    expect(tab.textFile?.kind).toBe('json');
    expect(tab.doc.getValue(0, 0)).toBe(changed);
    expect(disk.text).toBe(SHOP);

    confirm.mockResolvedValue(true);
    await commands.run('source.editAsTable');
    expect(disk.text).toBe(changed);
    expect(tab.doc.getValue(1, 1)).toBe('{ "city": "Ueda" }');
  });

  it('keeps the text and says why when the JSON is no list of objects', async () => {
    const { commands, tab, ui } = await openJson('{\n  "items": []\n}');
    const before = tab.doc;
    await commands.run('source.editAsTable');
    expect(tab.doc).toBe(before);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.jsonArrayInvalid.title'),
      expect.stringContaining(t('jsonlProblem.notArray')),
      'jsonTable',
    );
  });

  it('is there for a JSON file only', async () => {
    const { commands, state } = await openJson();
    expect(commands.isEnabled('source.editAsTable')).toBe(true);
    commands.newTextDocument('yaml');
    expect(commands.isEnabled('source.editAsTable')).toBe(false);
    expect(commands.disabledReason('source.editAsTable')).toBe(t('menu.source.onlyJsonFileTooltip'));
    state.addJsonSheet(commands.newDocument(), 'Data');
    expect(commands.isEnabled('source.editAsTable')).toBe(false);
  });

  it('goes back to the text, and to a table, through Reopen as…', async () => {
    const chooseFileType = vi.fn(async () => 'jsonTable' as 'jsonTable' | 'json');
    const { commands, tab } = await openJson(SHOP, stubUi({ chooseFileType }));
    await commands.run('file.reopenAs');
    expect(tableFormatOf(tab)).toBe('json');
    chooseFileType.mockResolvedValue('json');
    await commands.run('file.reopenAs');
    expect(tab.textFile?.kind).toBe('json');
    expect(tab.doc.getValue(0, 0)).toBe(SHOP);
  });
});

describe('a JSON table beside the other tables', () => {
  it('keeps its keys: row 1 is neither edited nor deleted', async () => {
    const { commands, state, tab } = await openJson();
    await commands.run('source.editAsTable');
    state.editCell(tab, 0, 0, 'number');
    expect(tab.doc.getValue(0, 0)).toBe('id');
    state.setSelection(tab, { row: 0, col: 0 }, { row: 2, col: 0 });
    await commands.run('sheet.deleteRows');
    expect(tab.doc.rowCount).toBe(3);
  });

  it('has no encoding or delimiter to choose, and is not exported as what it is', async () => {
    const { commands } = await openJson();
    await commands.run('source.editAsTable');
    for (const id of ['file.reopen', 'file.saveOptions', 'sheet.exportJson'] as const) {
      expect(commands.isEnabled(id)).toBe(false);
    }
    expect(commands.isEnabled('sheet.exportJsonl')).toBe(true);
  });

  it('exports its objects to JSON Lines with their values as they are', async () => {
    const { commands, tab, state } = await openJson(
      '[\n  {\n    "n": 1.50,\n    "s": "2"\n  }\n]',
      stubUi({ confirmExportJsonl: vi.fn(async () => true) }),
    );
    await commands.run('source.editAsTable');
    state.editCell(tab, 1, 1, '3');
    const written: string[] = [];
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => ({
        name: 'shop.jsonl',
        createWritable: async () => ({
          write: async (data: Uint8Array) => void written.push(new TextDecoder().decode(data)),
          close: async () => undefined,
        }),
      })),
    );
    await commands.run('sheet.exportJsonl');
    vi.unstubAllGlobals();
    expect(written).toEqual(['{ "n": 1.50, "s": "3" }\n']);
  });
});
