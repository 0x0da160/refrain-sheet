// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Help ▸ Open a Sample: a small document opens in a new tab, in the display
 * language, with nothing to save until it changes.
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
import type { RsfDocument } from '../../../src/core/rsf/document';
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

const EXTENSIONS = { rsf: '.rsf', csv: '.csv', markdown: '.md' };

describe('every sample', () => {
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

describe('the regulars', () => {
  it('are a CSV file with what CSV files are damaged by', async () => {
    setLocale('en');
    const { commands, tab } = await open('regulars');
    expect(tableFormatOf(tab)).toBe('csv');
    const rows = csvRows(asCsv(tab.doc));
    expect(rows.map((row) => row.length)).toEqual([6, 6, 6, 6, 6, 6, 6]);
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

  it('take a new row before their first save, as a new CSV does', async () => {
    const { state, ui, commands, tab } = await open('regulars');
    const rows = asCsv(tab.doc).rowCount;
    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.run('sheet.insertRowBelow');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(asCsv(tab.doc).rowCount).toBe(rows + 1);
    expect(tableFormatOf(tab)).toBe('csv');
  });
});

describe('the notes', () => {
  it('have a checklist, and name the keys', async () => {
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
});

describe('the sample texts', () => {
  /** Which cells hold something, and every formula but its words: those and amounts differ between languages, this does not. */
  const shape = (text: string, cells: string): string[][] =>
    text
      .split('\n')
      .map((line) =>
        line.split(cells).map((c) => (c.startsWith('=') ? c.replace(/"[^"]*"/g, '""') : c && '·')),
      );

  it('the sales have the same shape and formulas in English and Japanese', () => {
    expect(shape(ja['sample.sales.rows'], '\t')).toEqual(shape(en['sample.sales.rows'], '\t'));
  });

  it('the regulars have the same rows in English and Japanese, which gives their readings as well', async () => {
    const size = async (lang: 'en' | 'ja'): Promise<number[]> => {
      setLocale(lang);
      return csvRows(asCsv((await open('regulars')).tab.doc)).map((row) => row.length);
    };
    expect(await size('ja')).toEqual((await size('en')).map((columns) => columns + 1));
  });

  // The samples are papers of one café: what each regular always has is on the menu (or is "the usual").
  it.each(LOCALES)('agree with each other in %s', async (lang) => {
    setLocale(lang);
    const regulars = csvRows(asCsv((await open('regulars')).tab.doc));
    for (const row of regulars.slice(2)) {
      expect(t('sample.sales.rows')).toContain(row[row.length - 2]);
    }
  });
});
