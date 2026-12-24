// SPDX-License-Identifier: MIT
/**
 * Help ▸ Open a Sample: the budget spreadsheet and the Markdown notes open in
 * a new tab, in the display language, with nothing to save until they change.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { NewDocuments } from '../../../src/app/commands/new-documents';
import { getLocale, setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { isWorkbook } from '../../../src/core/editor-document';
import en from '../../../src/locales/en.json';
import ja from '../../../src/locales/ja.json';

const locale = getLocale();
afterEach(() => setLocale(locale));

function open(kind: 'budget' | 'notes') {
  const state = new AppState();
  const creating = new NewDocuments(state);
  return { state, creating, tab: creating.openSample(kind) };
}

/** A sample's rows as a locale writes them: one line per row, a tab between cells. */
const rowsOf = (text: string): string[][] => text.split('\n').map((line) => line.split('\t'));

describe('the sample budget', () => {
  it('opens as a spreadsheet whose formulas add up, with nothing yet to save', () => {
    setLocale('en');
    const { state, tab } = open('budget');
    expect(state.activeTab).toBe(tab);
    expect(tab.name).toBe('Sample budget.rsf');
    expect(tab.handle).toBeNull();
    expect(tab.doc.isDirty).toBe(false);
    const doc = tab.doc;
    if (!isWorkbook(doc)) throw new Error('not a workbook');
    const sheet = doc.activeSheet;
    expect(sheet.name).toBe('Budget');
    const shown = (row: number, col: number): string => doc.getSheetDisplayValue(sheet.id, row, col);
    expect(shown(9, 3)).toBe('278');
    expect([shown(12, 1), shown(13, 1), shown(14, 1)]).toEqual(['100', '98', '80']);
    expect([shown(12, 2), shown(13, 2), shown(14, 2)]).toEqual(['36', '35', '29']);
    // As big as File > New's sheet, so there is room to add to it.
    expect(doc.rowCount).toBeGreaterThanOrEqual(100);
  });

  it('is written in the display language, and a second copy gets its own name', () => {
    setLocale('ja');
    const { creating, tab } = open('budget');
    expect(tab.name).toBe('家計簿の見本.rsf');
    if (!isWorkbook(tab.doc)) throw new Error('not a workbook');
    expect(tab.doc.activeSheet.name).toBe('家計簿');
    expect(tab.doc.getSheetDisplayValue(tab.doc.activeSheet.id, 9, 3)).toBe('27819');
    expect(creating.openSample('budget').name).toBe('家計簿の見本-2.rsf');
  });

  it('has the same shape and formulas in English and Japanese', () => {
    // Words and amounts differ; which cells hold something, and every formula, do not.
    const shape = (text: string): string[][] =>
      rowsOf(text).map((row) => row.map((cell) => (cell.startsWith('=') ? cell : cell === '' ? '' : '·')));
    expect(shape(ja['sample.budget.rows'])).toEqual(shape(en['sample.budget.rows']));
  });
});

describe('the sample notes', () => {
  it('opens as a Markdown document with a checklist, the keys named and nothing yet to save', () => {
    setLocale('en');
    const { tab } = open('notes');
    expect(tab.name).toBe('Sample notes.md');
    expect(tab.handle).toBeNull();
    expect(tab.doc.isDirty).toBe(false);
    expect(tab.textFile).toMatchObject({ kind: 'markdown', encoding: 'utf-8', lineEnding: 'lf' });
    if (!isWorkbook(tab.doc)) throw new Error('not a workbook');
    expect(tab.doc.activeSheet.kind).toBe('markdown');
    const text = tab.textFile!.savedText;
    expect(text.split('\n')[0]).toBe('# Notes');
    expect(text).toContain('- [x] ');
    expect(text).toContain('- [ ] ');
    expect(text).toContain('Ctrl+Enter');
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it('is written in the display language', () => {
    setLocale('ja');
    const { tab } = open('notes');
    expect(tab.name).toBe('メモの見本.md');
    expect(tab.textFile!.savedText).toContain('## やること');
  });
});
