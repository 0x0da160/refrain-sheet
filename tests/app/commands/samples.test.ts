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
import type { RsfDocument } from '../../../src/core/rsf/document';
import { reindentJson } from '../../../src/core/source/json-format';
import { validateJson, validateYaml } from '../../../src/core/source/validation';
import en from '../../../src/locales/en.json';
import ja from '../../../src/locales/ja.json';
import { asCsv } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';
import { pauseBetweenPresses } from '../../support/presses';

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
    pauseBetweenPresses();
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

describe('the sales', () => {
  it.each(LOCALES)('matches the log and recalculates the daily comparison in %s', async (lang) => {
    setLocale(lang);
    const { state, tab } = await open('sales');
    const doc = workbook(tab);
    const cells = shown(doc);
    const log = csvRows(asCsv((await open('diary')).tab.doc));
    expect(log).toHaveLength(15);
    for (const [i, day] of log.slice(8).entries()) {
      const row = cells[12 + i];
      expect(row[0]).toBe(day[0]);
      expect(row[1]).toMatch(/^\d{2}:\d{2}$/);
      expect(row[2]).toBe(day[3]);
      expect(Number(row[3].replace(/[¥$,]/g, ''))).toBe(Number(day[4]));
    }
    expect(cells[12].slice(0, 5)).toEqual([
      '2026-12-20',
      '11:30',
      '48',
      lang === 'ja' ? '¥38,400' : '$384.00',
      lang === 'ja' ? '¥800' : '$8.00',
    ]);
    expect(cells[12][6]).toBe('96.0%');
    state.editCell(tab, 19, 3, lang === 'ja' ? '45000' : '450');
    expect(shown(doc)[12][6]).toBe('85.3%');
    expect(shown(doc)[18][6]).toBe('90.7%');
    state.editCell(tab, 19, 3, '0');
    state.editCell(tab, 12, 2, '0');
    const dash = lang === 'ja' ? '－' : '–';
    expect(shown(doc)[12][4]).toBe(dash);
    expect(shown(doc)[12][6]).toBe(dash);
  });

  it('are a spreadsheet whose formulas add up, with its amounts and shares shown as such', async () => {
    setLocale('en');
    const { state, tab } = await open('sales');
    const doc = workbook(tab);
    expect(doc.activeSheet.name).toBe('December');
    const cells = shown(doc);
    expect(cells[1].slice(0, 7)).toEqual([
      'House blend',
      '4.50',
      '0.60',
      '1,010',
      '4,545.00',
      '3,939.00',
      '87%',
    ]);
    expect(cells[6].slice(4, 7), 'water is free, so it has no margin').toEqual(['0.00', '-12.40', '–']);
    expect(cells[7].slice(0, 7)).toEqual(['Total', '', '', '3,220', '9,992.50', '7,934.60', '79%']);
    expect(cells[9]).toEqual([
      'Reached',
      '',
      '',
      '',
      '99.9%',
      '',
      '',
      'Only 7.50 short: 2 more house blends',
    ]);
    expect(doc.activeSheet.getStyle(0, 0)?.bold).toBe(true);
    // As big as File > New's sheet, so there is room to add to it.
    expect(doc.rowCount).toBeGreaterThanOrEqual(100);

    state.editCell(tab, 1, 3, '1012');
    expect(shown(doc)[9].slice(4)).toEqual(['100.0%', '', '', 'Made it. The water is on the house']);
  });

  it('are written in the display language, in its currency', async () => {
    setLocale('ja');
    const doc = workbook((await open('sales')).tab);
    expect(doc.activeSheet.name).toBe('12月の売上');
    const cells = shown(doc);
    expect(cells[7][4]).toBe('994,250');
    expect(cells[9][7]).toBe('あと5,750円。ブレンド12杯で届く');
  });
});

describe('the tables', () => {
  it('the regulars are a CSV file with what CSV files are damaged by', async () => {
    setLocale('en');
    const { commands, tab } = await open('regulars');
    expect(tableFormatOf(tab)).toBe('csv');
    const rows = csvRows(asCsv(tab.doc));
    expect(rows.map((row) => row.length)).toEqual(Array(13).fill(6));
    expect(rows[1][0], 'leading zeros').toBe('00001');
    expect(rows[3][5], 'commas').toContain(', ');
    expect(rows[5][5], 'a line break').toContain('\n');
    expect(tab.wrapCells, 'shown whole').toBe(true);
    expect(rows[1][5], 'quotes').toBe('Only ever says "the usual"');

    // Untouched, it is saved as the very text of the sample.
    const { written } = withSaveDialog();
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(new TextDecoder().decode(written[0])).toBe(en['sample.regulars.text']);
  });

  it('the stock list is a TSV file, whose commas need no quotes', async () => {
    setLocale('ja');
    const { tab } = await open('stock');
    expect(tableFormatOf(tab)).toBe('tsv');
    const rows = csvRows(asCsv(tab.doc));
    expect(rows.map((row) => row.length)).toEqual(Array(13).fill(8));
    expect(rows[1].slice(0, 7)).toEqual([
      '0103',
      'コーヒー豆（ブレンド、1kg）',
      'A-1',
      '18',
      '10',
      '2,400',
      '2026-12-20',
    ]);
  });

  it('the daily log is a JSONL file, whose values keep their types', async () => {
    setLocale('en');
    const { state, commands, tab } = await open('diary');
    expect(tableFormatOf(tab)).toBe('jsonl');
    expect(csvRows(asCsv(tab.doc)).slice(0, 5)).toEqual([
      ['date', 'weather', 'high', 'guests', 'sales', 'closed', 'note'],
      ['2026-12-13', 'Sunny', '11.9', '47', '402.5', 'false', ''],
      ['2026-12-14', 'Cloudy', '10.8', '38', '274', 'false', "Owner's motivation out of stock"],
      ['2026-12-15', 'Sunny', '12.4', '52', '436.5', 'false', 'Party of eight in white shirts. Eight soups'],
      ['2026-12-16', 'Rain', '8.2', '29', '213', 'false', 'Three umbrellas left behind. Added to stock'],
    ]);
    const { written } = withSaveDialog();
    state.editCell(tab, 1, 2, '12.1');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(new TextDecoder().decode(written[0])).toBe(en['sample.diary.text'].replace('11.9', '12.1'));
  });

  it('take a new row before their first save, as a new CSV does', async () => {
    for (const kind of ['regulars', 'stock', 'diary'] as const) {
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
    expect(text.split('\n')[0]).toBe('# Café Refrain, monthly meeting');
    expect(text).toContain('- [x] ');
    expect(text).toContain('- [ ] ');
    expect(text).toContain('Ctrl+Enter');
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it.each(LOCALES)('the bookshelf and the recipe in %s are well-formed', async (lang) => {
    setLocale(lang);
    const books = (await open('books')).tab.textFile!;
    expect(books.kind).toBe('json');
    expect(validateJson(books.savedText)).toBeNull();
    expect(reindentJson(books.savedText).trim(), 'as Format JSON writes it').toBe(books.savedText.trim());
    // A list of flat objects, so once saved it can be imported as a table as well.
    expect(parseJsonWorkbook(books.savedBytes)).toMatchObject({ ok: true, columnCount: 7 });

    const recipe = (await open('recipe')).tab.textFile!;
    expect(recipe.kind).toBe('yaml');
    expect(validateYaml(recipe.savedText)).toBeNull();
  });

  it('the notice is plain text', async () => {
    const { tab } = await open('notice');
    expect(tab.textFile).toMatchObject({ kind: 'text', encoding: 'utf-8' });
    expect(workbook(tab).activeSheet.kind).toBe('text');
  });
});

describe('the sample texts', () => {
  /** Which cells hold something, and every formula but its words: those and amounts differ between languages, this does not. */
  const shape = (text: string, cells: string): string[][] =>
    text
      .split('\n')
      .map((line) =>
        line.split(cells).map((c) => (c.startsWith('=') ? c.replace(/"[^"]*"/g, '""') : c && '·')),
      );

  it.each(['sample.sales.rows', 'sample.stock.text'] as const)(
    '%s has the same shape and formulas in English and Japanese',
    (key) => {
      expect(shape(ja[key], '\t')).toEqual(shape(en[key], '\t'));
    },
  );

  it('the regulars have the same rows in English and Japanese, which gives their readings as well', async () => {
    const size = async (lang: 'en' | 'ja'): Promise<number[]> => {
      setLocale(lang);
      return csvRows(asCsv((await open('regulars')).tab.doc)).map((row) => row.length);
    };
    expect(await size('ja')).toEqual((await size('en')).map((columns) => columns + 1));
  });

  // The samples are papers of one café: what one of them says of another has to be there.
  it.each(LOCALES)('agree with each other in %s', async (lang) => {
    setLocale(lang);
    const text = Object.fromEntries(
      KINDS.map((kind) => [kind, t(`sample.${kind}.${kind === 'sales' ? 'rows' : 'text'}`)]),
    );
    const rowsOf = async (kind: SampleKind): Promise<string[][]> =>
      csvRows(asCsv((await open(kind)).tab.doc));
    const regulars = await rowsOf('regulars');
    const stock = await rowsOf('stock');
    const diary = await rowsOf('diary');

    const umbrellas = stock.find(([code]) => code === '0305')!;
    expect(text.notes).toContain(umbrellas[3]);
    expect(text.notice).toContain(umbrellas[3]);
    expect(diary.find(([date]) => date === umbrellas[6])![6]).toMatch(/umbrella|傘/);

    // The one day off is on the notice, and its weekday is right.
    const [closed, ...more] = diary.filter((row) => row[5] === 'true');
    expect(more).toEqual([]);
    const day = new Date(`${closed[0]}T00:00:00Z`);
    const written = {
      en: { month: 'long', weekday: 'long' },
      ja: { month: 'long', weekday: 'short' },
    } as const;
    const named = new Intl.DateTimeFormat(lang, {
      ...written[lang],
      year: 'numeric',
      day: 'numeric',
      timeZone: 'UTC',
    });
    expect(text.notice).toContain(named.format(day).replace('(', '（').replace(')', '）'));

    // Whoever borrowed a book is a regular, and what each always has is on the menu (or is "the usual").
    const books = JSON.parse(text.books) as Array<Record<string, unknown>>;
    const borrowers = books.map((book) => book[lang === 'en' ? 'borrower' : '借りた人']).filter(Boolean);
    expect(regulars.map((row) => row[1])).toEqual(expect.arrayContaining(borrowers));
    for (const row of regulars.slice(2)) {
      expect(text.sales).toContain(row[row.length - 2]);
    }
  });
});
