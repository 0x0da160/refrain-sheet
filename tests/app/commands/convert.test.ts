// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Sheet > Convert to Another Format: what is in front as another format, in a new tab that is in no file. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type CommandId } from '../../../src/app/commands';
import { getLocale, setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { tableFormatOf } from '../../../src/app/table-format';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { EditorDocument } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk } from '../../support/disk';
import { asCsv, doc, saved, utf8 } from '../../support/helpers';
import { pauseBetweenPresses } from '../../support/presses';
import { stubUi } from '../../support/stub-ui';

const locale = getLocale();
beforeAll(() => initCsvEngine());
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(name: string, document_: EditorDocument) {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const tab = state.addTab(name, document_, null);
  return { state, ui, commands, tab };
}

const textBook = (kind: 'json' | 'yaml' | 'markdown' | 'text', text: string) =>
  RsfDocument.fromSourceText('data', kind, text, 'data');
const csv = (text: string) => doc(text, { encoding: 'utf-8', delimiter: ',' });

/** All a document holds, as text. */
function textOf(document_: EditorDocument): string {
  return document_.kind === 'rsf'
    ? (document_ as RsfDocument).activeSheet.getValue(0, 0)
    : new TextDecoder().decode(saved(asCsv(document_)));
}

const SHOP = 'id,name\n007,Kofu\n12,"a, b"\n';

describe('converting what is in front', () => {
  it.each([
    ['convert.toJson', '[\n  {\n    "id": "007",\n    "name": "Kofu"\n  }'],
    ['convert.toYaml', 'name: Kofu'],
    ['convert.toMarkdown', '| 007 | Kofu |'],
    ['convert.toTsv', '007\tKofu'],
  ] as const)('opens a CSV file as another format with %s, and leaves the file alone', async (id, part) => {
    const { state, commands, tab } = setup('shop.csv', csv(SHOP));
    await commands.run(id);
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTab).not.toBe(tab);
    expect(textOf(state.activeTab!.doc)).toContain(part);
    expect(state.activeTab!.handle).toBeNull();
    expect(textOf(tab.doc)).toBe(SHOP);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('turns JSON records into a spreadsheet and a CSV file', async () => {
    const { state, commands, tab } = setup(
      'shop.json',
      textBook('json', '[{"id":"007","n":1.50},{"id":"x"}]'),
    );
    await commands.run('convert.toSheet');
    const book = state.activeTab!.doc as RsfDocument;
    expect(book.activeSheet.kind).toBe('grid');
    expect(book.getDisplayValue(1, 0)).toBe('007');
    state.activateTab(tab.id);
    await commands.run('convert.toCsv');
    expect(textOf(state.activeTab!.doc)).toMatch(/^id,n\r?\n007,1\.50\r?\nx,/);
  });

  it('keeps the codes of a CSV file in a spreadsheet, and its numbers as numbers', async () => {
    const { state, commands } = setup(
      'codes.csv',
      csv('id,long,n\n007,1234567890123456789,120\n1e3,x,=1+1\n'),
    );
    await commands.run('convert.toSheet');
    const book = state.activeTab!.doc as RsfDocument;
    expect([0, 1, 2].map((c) => book.getDisplayValue(1, c))).toEqual(['007', '1234567890123456789', '120']);
    expect([0, 1, 2].map((c) => book.getDisplayValue(2, c))).toEqual(['1e3', 'x', '2']);
    expect(book.getValue(1, 2)).toBe('120');
  });

  it('saves the records of a CSV file as a new JSON Lines file', async () => {
    const { state, commands } = setup('shop.csv', csv(SHOP));
    await commands.run('convert.toJsonl');
    expect(tableFormatOf(state.activeTab!)).toBe('jsonl');
    const disk = new Disk('shop.jsonl');
    const picker = vi.fn(async () => disk.handle);
    vi.stubGlobal('showSaveFilePicker', picker);
    await commands.run('file.save');
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'shop.jsonl' }));
    expect(disk.text).toBe('{"id":"007","name":"Kofu"}\n{"id":12,"name":"a, b"}\n');
  });

  it('takes the first table of a Markdown text, and says when there is none', async () => {
    const { state, ui, commands, tab } = setup('a.md', textBook('markdown', '# A\n\n| x |\n| - |\n| 1 |\n'));
    await commands.run('convert.toCsv');
    expect(textOf(state.activeTab!.doc).trim().split(/\r?\n/)).toEqual(['x', '1']);
    (tab.doc as RsfDocument).setCell(0, 0, 'No table here');
    state.activateTab(tab.id);
    pauseBetweenPresses();
    await commands.run('convert.toCsv');
    expect(ui.showMessage).toHaveBeenCalledOnce();
    expect(state.tabs).toHaveLength(2);
  });

  it('is off for what it is already, and for a text without a format', () => {
    const on = (commands: Commands, id: CommandId) => commands.isEnabled(id);
    const table = setup('shop.csv', csv(SHOP)).commands;
    expect([on(table, 'convert.toCsv'), on(table, 'convert.toTsv')]).toEqual([false, true]);
    expect(on(setup('memo.txt', textBook('text', 'a')).commands, 'convert.toCsv')).toBe(false);
  });
});

describe('a file opened as JSON', () => {
  it('can be turned into a table at once', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const bytes = utf8('[{"a":1},{"a":2}]');
    await commands.openFiles([{ name: 'a.json', bytes, handle: null, size: bytes.length }]);
    expect(commands.isEnabled('convert.toSheet')).toBe(true);
    await commands.run('convert.toSheet');
    expect((state.activeTab!.doc as RsfDocument).getDisplayValue(2, 0)).toBe('2');
  });
});
