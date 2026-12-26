// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Help ▸ Open a Sample: a document of each file format opens in a new tab, in
 * the display language, with nothing to save until it changes.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Commands, type CommandId } from '../../../src/app/commands';
import { SAMPLE_FORMATS, type SampleKind } from '../../../src/app/commands/samples';
import { csvRows } from '../../../src/app/commands/tab-as-sheet';
import { getLocale, LOCALES, setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { tableFormatOf } from '../../../src/app/table-format';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { isWorkbook } from '../../../src/core/editor-document';
import { parseJsonWorkbook } from '../../../src/core/interchange/json-import';
import { importXlsx } from '../../../src/core/interchange/xlsx/import';
import type { RsfDocument } from '../../../src/core/rsf/document';
import { reindentJson } from '../../../src/core/source/json-format';
import { validateJson, validateYaml } from '../../../src/core/source/validation';
import en from '../../../src/locales/en.json';
import ja from '../../../src/locales/ja.json';
import { asCsv } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const KINDS = Object.keys(SAMPLE_FORMATS) as SampleKind[];

const locale = getLocale();
beforeAll(() => initCsvEngine());
afterEach(() => {
  vi.unstubAllGlobals();
  setLocale(locale);
});

function setup() {
  const state = new AppState();
  state.announce = vi.fn();
  const ui = stubUi();
  return { state, ui, commands: new Commands(state, ui, document) };
}

const commandOf = (kind: SampleKind): CommandId =>
  `help.sample${kind[0].toUpperCase()}${kind.slice(1)}` as CommandId;

async function open(kind: SampleKind) {
  const app = setup();
  await app.commands.run(commandOf(kind));
  return { ...app, tab: app.state.activeTab! };
}

function workbook(tab: Tab): RsfDocument {
  if (!isWorkbook(tab.doc)) throw new Error('not a workbook');
  return tab.doc;
}

/** What the cells of the active sheet show, from A1 to the last one used. */
function shown(doc: RsfDocument): string[][] {
  const { rows, cols } = doc.activeSheet.usedExtent();
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (__, col) => doc.getSheetDisplayValue(doc.activeSheetId, row, col)),
  );
}

/** The browser's Save dialog, which picks a file named as suggested; what is written to it. */
function withSaveDialog() {
  const written: Uint8Array[] = [];
  const dialog = vi.fn(async ({ suggestedName }: { suggestedName: string }) => ({
    kind: 'file',
    name: suggestedName,
    createWritable: async () => ({
      write: async (data: Uint8Array) => void written.push(new Uint8Array(data)),
      close: async () => undefined,
    }),
  }));
  vi.stubGlobal('showSaveFilePicker', dialog);
  return { dialog, written };
}

const EXTENSIONS = {
  rsf: '.rsf',
  xlsx: '.xlsx',
  csv: '.csv',
  tsv: '.tsv',
  jsonl: '.jsonl',
  markdown: '.md',
  json: '.json',
  yaml: '.yaml',
  text: '.txt',
};

describe('every sample', () => {
  it('is there once for each file format', () => {
    expect(Object.values(SAMPLE_FORMATS).sort()).toEqual(Object.keys(EXTENSIONS).sort());
  });

  describe.each(LOCALES)('in %s', (lang) => {
    it.each(KINDS)('%s opens ready to change, with nothing yet to save', async (kind) => {
      setLocale(lang);
      const { state, ui, tab } = await open(kind);
      expect(state.tabs).toEqual([tab]);
      expect(tab.name).toBe(`${t(`sample.${kind}.name`)}${EXTENSIONS[SAMPLE_FORMATS[kind]]}`);
      expect(tab).toMatchObject({ handle: null, readOnly: false });
      expect(tab.doc.isDirty).toBe(false);
      for (const told of [ui.notify, ui.showMessage, ui.showLossReport, ui.confirmValidation]) {
        expect(told).not.toHaveBeenCalled();
      }
    });
  });

  it.each(KINDS)('%s gets a name of its own when it is opened again', async (kind) => {
    const { state, commands, tab } = await open(kind);
    await commands.run(commandOf(kind));
    expect(state.tabs).toHaveLength(2);
    const extension = EXTENSIONS[SAMPLE_FORMATS[kind]];
    expect(state.activeTab!.name).toBe(tab.name.replace(extension, `-2${extension}`));
  });

  it.each(KINDS)('%s asks where to go on its first save, and then has a file', async (kind) => {
    const { commands, tab } = await open(kind);
    const { dialog, written } = withSaveDialog();
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(dialog.mock.calls[0][0].suggestedName).toBe(tab.name);
    expect(tab.handle).not.toBeNull();
    expect(written).toHaveLength(2);
  });
});

describe('the budget', () => {
  it('is a spreadsheet whose formulas add up', async () => {
    setLocale('en');
    const { tab } = await open('budget');
    const doc = workbook(tab);
    expect(doc.activeSheet.name).toBe('Budget');
    const cells = shown(doc);
    expect(cells[9][3]).toBe('278');
    expect(cells.slice(12, 15)).toEqual([
      ['Food', '100', '36', ''],
      ['Transport', '98', '35', ''],
      ['Home', '80', '29', ''],
    ]);
    // As big as File > New's sheet, so there is room to add to it.
    expect(doc.rowCount).toBeGreaterThanOrEqual(100);
  });

  it('is written in the display language', async () => {
    setLocale('ja');
    const doc = workbook((await open('budget')).tab);
    expect(doc.activeSheet.name).toBe('家計簿');
    expect(shown(doc)[9][3]).toBe('27819');
  });
});

describe('the sales', () => {
  it('are an .xlsx file with formulas and looks, which a save keeps', async () => {
    setLocale('en');
    const { state, commands, tab } = await open('sales');
    const doc = workbook(tab);
    expect(doc.activeSheet.name).toBe('Sales');
    expect(shown(doc)).toEqual([
      ['Product', 'Unit price', 'Quantity', 'Amount', 'Share'],
      ['Coffee', '4', '860', '3,440', '33%'],
      ['Tea', '3', '540', '1,620', '15%'],
      ['Sandwich', '7', '320', '2,240', '21%'],
      ['Salad', '8', '145', '1,160', '11%'],
      ['Cake', '5', '410', '2,050', '20%'],
      ['Total', '', '2,275', '10,510', '100%'],
    ]);
    expect(doc.activeSheet.getStyle(0, 0)?.bold).toBe(true);

    const { written } = withSaveDialog();
    state.editCell(tab, 1, 2, '1000');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(tab.doc.isDirty).toBe(false);
    const saved = await importXlsx(written[0], tab.name, 'en');
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.losses).toEqual([]);
    expect(saved.doc.getValue(1, 3)).toBe('=B2*C2');
    expect(shown(saved.doc)[6]).toEqual(['Total', '', '2,415', '11,070', '100%']);
  });

  it('stay unsaved when the Save dialog is cancelled', async () => {
    const { state, commands, tab } = await open('sales');
    state.editCell(tab, 1, 2, '1000');
    const cancelled = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    vi.stubGlobal('showSaveFilePicker', cancelled);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(tab.handle).toBeNull();
    expect(tab.doc.isDirty).toBe(true);
  });
});

describe('the tables', () => {
  it('the contacts are a CSV file with what CSV files are damaged by', async () => {
    setLocale('en');
    const { commands, tab } = await open('contacts');
    expect(tableFormatOf(tab)).toBe('csv');
    const rows = csvRows(asCsv(tab.doc));
    expect(rows.map((row) => row.length)).toEqual([5, 5, 5, 5, 5, 5]);
    expect(rows[1][0], 'leading zeros').toBe('00012');
    expect(rows[2][4], 'a comma').toContain(', ');
    expect(rows[4][4], 'a line break').toContain('\n');
    expect(tab.wrapCells, 'shown whole').toBe(true);
    expect(rows[5][4], 'quotes').toBe('Goes by "JC"');

    // Untouched, it is saved as the very text of the sample.
    const { written } = withSaveDialog();
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(new TextDecoder().decode(written[0])).toBe(en['sample.contacts.text']);
  });

  it('the stock list is a TSV file, whose commas need no quotes', async () => {
    setLocale('ja');
    const { tab } = await open('stock');
    expect(tableFormatOf(tab)).toBe('tsv');
    const rows = csvRows(asCsv(tab.doc));
    expect(rows.map((row) => row.length)).toEqual([6, 6, 6, 6, 6, 6]);
    expect(rows[1]).toEqual(['0103', 'ノート（A5、5冊組）', 'A-1', '120', '1,200', '2026-11-20']);
  });

  it('the weather log is a JSONL file, whose values keep their types', async () => {
    setLocale('en');
    const { state, commands, tab } = await open('weather');
    expect(tableFormatOf(tab)).toBe('jsonl');
    expect(csvRows(asCsv(tab.doc)).slice(0, 5)).toEqual([
      ['date', 'weather', 'high', 'low', 'rain', 'note'],
      ['2026-12-01', 'Sunny', '12.4', '3.1', 'false', ''],
      ['2026-12-02', 'Cloudy', '10.8', '4.0', 'false', ''],
      ['2026-12-03', 'Rain', '8.2', '5.6', 'true', ''],
      ['2026-12-04', 'Sunny', '13.0', '', 'false', 'Forgot to read the low'],
    ]);
    const { written } = withSaveDialog();
    state.editCell(tab, 1, 2, '12.9');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(new TextDecoder().decode(written[0])).toBe(en['sample.weather.text'].replace('12.4', '12.9'));
  });

  it('take a new row before their first save, as a new CSV does', async () => {
    for (const kind of ['contacts', 'stock', 'weather'] as const) {
      const { state, ui, commands, tab } = await open(kind);
      const rows = asCsv(tab.doc).rowCount;
      state.setSelection(tab, { row: 1, col: 0 }, null);
      await commands.run('sheet.insertRowBelow');
      expect(ui.confirmConvert).not.toHaveBeenCalled();
      expect(asCsv(tab.doc).rowCount).toBe(rows + 1);
      expect(tableFormatOf(tab)).toBe(SAMPLE_FORMATS[kind]);
    }
  });
});

describe('the text documents', () => {
  it('the notes have a checklist, and name the keys', async () => {
    setLocale('en');
    const { tab } = await open('notes');
    expect(tab.textFile).toMatchObject({ kind: 'markdown', encoding: 'utf-8', lineEnding: 'lf' });
    expect(workbook(tab).activeSheet.kind).toBe('markdown');
    const text = tab.textFile!.savedText;
    expect(text.split('\n')[0]).toBe('# Notes');
    expect(text).toContain('- [x] ');
    expect(text).toContain('- [ ] ');
    expect(text).toContain('Ctrl+Enter');
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it.each(LOCALES)('the book list and the recipe in %s are well-formed', async (lang) => {
    setLocale(lang);
    const books = (await open('books')).tab.textFile!;
    expect(books.kind).toBe('json');
    expect(validateJson(books.savedText)).toBeNull();
    expect(reindentJson(books.savedText).trim(), 'as Format JSON writes it').toBe(books.savedText.trim());
    // A list of flat objects, so once saved it can be imported as a table as well.
    expect(parseJsonWorkbook(books.savedBytes)).toMatchObject({ ok: true, columnCount: 5 });

    const recipe = (await open('recipe')).tab.textFile!;
    expect(recipe.kind).toBe('yaml');
    expect(validateYaml(recipe.savedText)).toBeNull();
  });

  it('the invitation is plain text', async () => {
    const { tab } = await open('invitation');
    expect(tab.textFile).toMatchObject({ kind: 'text', encoding: 'utf-8' });
    expect(workbook(tab).activeSheet.kind).toBe('text');
  });
});

describe('the sample texts', () => {
  /** Which cells hold something, and every formula: words and amounts differ between languages, this does not. */
  const shape = (text: string, cells: string): string[][] =>
    text
      .split('\n')
      .map((line) => line.split(cells).map((c) => (c.startsWith('=') ? c : c === '' ? '' : '·')));

  it.each(['sample.budget.rows', 'sample.sales.rows', 'sample.stock.text'] as const)(
    '%s has the same shape and formulas in English and Japanese',
    (key) => {
      expect(shape(ja[key], '\t')).toEqual(shape(en[key], '\t'));
    },
  );

  it('the contacts have the same rows and columns in English and Japanese', async () => {
    const size = async (lang: 'en' | 'ja'): Promise<number[]> => {
      setLocale(lang);
      return csvRows(asCsv((await open('contacts')).tab.doc)).map((row) => row.length);
    };
    expect(await size('ja')).toEqual(await size('en'));
  });
});
