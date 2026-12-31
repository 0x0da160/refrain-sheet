// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Saving a tab as a new `.rsf` file (src/app/commands/save-as-rsf.ts) because
 * its own file cannot hold what it shows now, here a file on this device. For
 * one on Google Drive, see `drive-save.test.ts` and `xlsx-drive.test.ts`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, refusal, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const FILES: ReadonlyArray<readonly [string, () => Uint8Array | Promise<Uint8Array>]> = [
  ['book.xlsx', () => xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }] })],
  ['book.md', () => utf8('# a\n')],
];

/** Open the file `name`, whose tab then has something the file cannot hold. */
async function open(name: string, bytes: Uint8Array) {
  const own = new Disk(name, bytes);
  const state = new AppState();
  const ui = stubUi({ chooseXlsxSave: async () => 'rsf' });
  const commands = new Commands(state, ui, document);
  await commands.openFiles([{ name, bytes, handle: own.handle, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  if (tab.xlsx) {
    state.folders.createEmptyFolder(tab, 'F');
  } else {
    state.addSheet(tab, 'Second');
  }
  return { state, ui, tab, own, save: () => commands.save(tab, KEEP_SAVE_OPTIONS) };
}

/** What the tab is saved to, and how. */
const placeOf = ({ name, handle, xlsx, textFile, diskStamp }: Tab) => ({
  name,
  handle,
  xlsx: xlsx ?? null,
  textFile,
  diskStamp,
});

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

describe.each(FILES)('%s, whose tab becomes a new .rsf file when it is saved', (name, make) => {
  it('is left as it is, and the tab goes on as the new file', async () => {
    const bytes = await make();
    const { ui, tab, own, save } = await open(name, bytes);
    const file = new Disk('book.rsf');
    const dialog = withSaveDialog(file);
    expect(await save()).toBe(true);
    expect(dialog.mock.calls[0][0].suggestedName).toBe('book.rsf');
    expect([own.writes, own.bytes]).toEqual([0, bytes]);
    expect(placeOf(tab)).toMatchObject({
      name: 'book.rsf',
      handle: file.handle,
      xlsx: null,
      textFile: null,
    });
    expect(tab.doc.isDirty).toBe(false);
    const warned = vi.mocked(ui.notify).mock.calls.filter(([, kind]) => kind === 'warn');
    expect(warned).toEqual(
      name === 'book.md' ? [[t('notify.textFileAsRsf', { name: 'book.md' }), 'warn']] : [],
    );
  });

  it("stays the tab's own file when the Save dialog is cancelled", async () => {
    const { tab, own, save } = await open(name, await make());
    const before = placeOf(tab);
    const dialog = withSaveDialog(refusal('AbortError'), new Disk('book.rsf'));
    expect(await save()).toBe(false);
    expect(placeOf(tab)).toEqual(before);
    expect([own.writes, tab.doc.isDirty]).toEqual([0, true]);
    // The next save asks for a file again.
    expect(await save()).toBe(true);
    expect(dialog).toHaveBeenCalledTimes(2);
    expect(tab.name).toBe('book.rsf');
  });

  it('is not gone back to when something was typed while the new file was written', async () => {
    const { state, tab, own, save } = await open(name, await make());
    const file = new Disk('book.rsf');
    withSaveDialog(file);
    const { createWritable } = file.handle;
    const waiting: Array<() => void> = [];
    file.handle.createWritable = async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return createWritable();
    };
    const saving = save();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    state.editCell(tab, 0, 0, 'typed meanwhile');
    waiting[0]();
    expect(await saving).toBe(false); // the file has all but what was typed
    expect(placeOf(tab)).toMatchObject({ name: 'book.rsf', handle: file.handle, xlsx: null, textFile: null });
    expect(tab.doc.isDirty).toBe(true);

    file.handle.createWritable = createWritable;
    expect(await save()).toBe(true);
    expect([own.writes, file.writes, tab.doc.isDirty]).toEqual([0, 2, false]);
    const saved = RsfDocument.fromBytes(file.bytes, 'book.rsf');
    expect(saved.ok && saved.doc.getValue(0, 0)).toBe('typed meanwhile');
  });
});
