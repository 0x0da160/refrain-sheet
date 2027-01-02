// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Files of one sheet taken into a spreadsheet as sheets, each kept as the file it was, and saved on their own. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk } from '../../support/disk';
import { enc, utf8 } from '../../support/helpers';
import { pickFilesToOpen } from '../../support/open-picker';
import { pauseBetweenPresses } from '../../support/presses';
import { stubUi } from '../../support/stub-ui';

beforeAll(() => initCsvEngine());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SJIS = enc('番号\t名前\r\n007\t山田\r\n', 'shift_jis');
const YAML = utf8('a: 1\n# kept\n');

async function withSheets(files: Record<string, string | Uint8Array>) {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const book = RsfDocument.empty('book.rsf', 3, 3, 'Sheet1');
  const tab = state.addTab('book.rsf', book, null);
  pickFilesToOpen(files);
  await commands.run('worksheet.addFromFile');
  return { state, ui, commands, tab, book };
}

/** Saves the sheet in front as a file, and gives the file's name and bytes. */
async function onItsOwn(commands: Commands): Promise<[string, number[]]> {
  const disk = new Disk('out');
  const picker = vi.fn(async (_options: { suggestedName: string }) => disk.handle);
  vi.stubGlobal('showSaveFilePicker', picker);
  await commands.run('sheet.exportSheet');
  return [picker.mock.calls[0][0].suggestedName, [...disk.bytes]];
}

describe('sheets from files', () => {
  it('adds several files at once, and refuses a workbook', async () => {
    const { ui, book } = await withSheets({ 'list.tsv': SJIS, 'conf.yml': YAML, 'b.xlsx': 'PK\u0003\u0004' });
    expect(book.sheets.map(({ name, kind }) => [name, kind])).toEqual([
      ['Sheet1', 'grid'],
      ['list', 'grid'],
      ['conf', 'yaml'],
    ]);
    expect(book.sheets[1].file).toMatchObject({ format: 'tsv', encoding: 'shift_jis', lineEnding: 'crlf' });
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('b.xlsx'), 'warn');
  });

  it('writes each as the file it was, also after the spreadsheet is saved and opened', async () => {
    const { state, commands, book } = await withSheets({ 'list.tsv': SJIS, 'conf.yml': YAML });
    const disk = new Disk('book.rsf');
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => disk.handle),
    );
    await commands.run('file.save');
    await commands.openFiles([
      { name: 'book2.rsf', bytes: disk.bytes, handle: null, size: disk.bytes.length },
    ]);
    const again = state.activeTab!.doc as RsfDocument;
    expect(again).not.toBe(book);
    expect(again.sheets[1].file).toEqual(book.sheets[1].file);
    state.setActiveSheet(state.activeTab!, again.sheets[1].id);
    expect(await onItsOwn(commands)).toEqual(['list.tsv', [...SJIS]]);
    pauseBetweenPresses();
    state.setActiveSheet(state.activeTab!, again.sheets[2].id);
    expect(await onItsOwn(commands)).toEqual(['conf.yml', [...YAML]]);
  });
});
