// SPDX-License-Identifier: MIT
// Notes above a CSV table (lines starting with `#`, as Google Analytics 4
// writes them): the field-count check measures the table against its own
// first row, and the notes stay rows of the file with every byte kept.
import { afterAll, describe, expect, it } from 'vitest';
import {
  getCsvEngine,
  initCsvEngine,
  setCsvEngineForTesting,
  type CsvEngineName,
} from '../../../src/core/csv/engine';
import { UTF8_BOM } from '../../../src/core/csv/encoding';
import { countLeadingNoteRows } from '../../../src/core/csv/leading-notes';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { validateDocument } from '../../../src/core/csv/validation';
import { concat, deleteRows, doc, enc, saved, utf8 } from '../../support/helpers';

const wasm = (await initCsvEngine()) === 'wasm';
const engines: CsvEngineName[] = wasm ? ['js', 'wasm'] : ['js'];
afterAll(() => setCsvEngineForTesting(wasm ? 'wasm' : 'js'));

/** Made-up data in the shape of a GA4 report download: CRLF, no final newline. */
const GA4_JA = [
  '# ----------------------------------------',
  '# イベント: イベント名',
  '# アカウント: example.com',
  '# プロパティ: example.com',
  '# ----------------------------------------',
  '# ',
  '# すべてのユーザー',
  '# 開始日: 20260101',
  '# 終了日: 20261210',
  'イベント名,イベント数,総ユーザー数,アクティブ ユーザーあたりのイベント数,合計収益',
  'page_view,4,4,1,0',
  'scroll,1,1,1,0',
].join('\r\n');

const GA4_EN = [
  '# ----------------------------------------',
  '# Pages and screens: Page path and screen class',
  '# Account: example.com',
  '# Property: example.com',
  '# ----------------------------------------',
  '# ',
  '# All Users',
  '# Start date: 20260101',
  '# End date: 20261210',
  'Page path and screen class,Views,Active users',
  '/,3,3',
  '/en/,1,1',
].join('\r\n');

/** The note rows found in a document's bytes, parsed as the document parsed them. */
function notes(d: LosslessDocument): number {
  return countLeadingNoteRows(
    d.bytes,
    getCsvEngine().parseIndex(d.bytes, d.delimiter, d.encoding === 'utf-8'),
  );
}

describe.each(engines)('notes above the table (%s engine)', (engine) => {
  const open = (input: Uint8Array | string, interpretation?: Parameters<typeof doc>[1]): LosslessDocument => {
    setCsvEngineForTesting(engine);
    return doc(input, interpretation);
  };

  it('opens a GA4-style file with no structural problems', () => {
    for (const text of [GA4_JA, GA4_EN]) {
      const d = open(text);
      expect(notes(d)).toBe(9);
      expect(validateDocument(d).diagnostics).toEqual([]);
      expect(d.diagnosticCount).toBe(0);
      expect(d.getFieldDiagnostics(9, 0)).toEqual([]);
    }
  });

  it('keeps the notes as rows, with every byte, on an unedited save', () => {
    const bytes = utf8(GA4_JA);
    const d = open(bytes);
    expect(d.rowCount).toBe(12);
    expect(d.getValue(0, 0)).toBe('# ----------------------------------------');
    expect(d.getValue(7, 0)).toBe('# 開始日: 20260101');
    expect(d.getValue(9, 0)).toBe('イベント名');
    expect(Array.from(saved(d))).toEqual(Array.from(bytes));
  });

  it('counts a broken table row against the table’s first row', () => {
    const d = open(`${GA4_EN}\r\n/about/,2`);
    expect(validateDocument(d).diagnostics).toEqual([
      { row: 13, column: 1, type: 'inconsistent-field-count', expected: 3, actual: 2, reference: 10 },
    ]);
    expect(d.getFieldDiagnostics(12, 0)).toEqual([expect.objectContaining({ reference: 10 })]);
  });

  it('keeps other problems in the notes and the table', () => {
    const d = open('# report "x\na,b\n1,"2\n');
    const types = validateDocument(d).diagnostics.map((x) => x.type);
    expect(types).toContain('bare-quote');
    expect(types).toContain('unclosed-quote');
    expect(types).not.toContain('inconsistent-field-count');
  });

  it('reads blank lines among the notes as notes', () => {
    const d = open('# Report\n\n# Start date: 20260101\nname,count\na,1\n');
    expect(notes(d)).toBe(3);
    expect(d.diagnostics).toEqual([]);
  });

  it('works after a BOM and in Shift_JIS', () => {
    const bom = open(concat(UTF8_BOM, utf8('# メモ\n名前,数\na,1\n')));
    expect(notes(bom)).toBe(1);
    expect(bom.diagnostics).toEqual([]);
    const sjis = open(enc('# メモ\r\n名前,数\r\nあ,1\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(notes(sjis)).toBe(1);
    expect(sjis.diagnostics).toEqual([]);
  });

  it('never takes a heading row that starts with a # column for a note', () => {
    const d = open('#,名前,価格\n1,a,100\n2,b\n');
    expect(notes(d)).toBe(0);
    expect(d.diagnostics).toEqual([
      expect.objectContaining({ row: 3, type: 'inconsistent-field-count', expected: 3, actual: 2 }),
    ]);
    expect(d.diagnostics[0].reference).toBeUndefined();
  });

  it('needs every note to have fewer fields than the table’s first row', () => {
    const d = open('# a,b,c\nx,y\n1,2\n');
    expect(notes(d)).toBe(0);
    expect(d.diagnostics).toEqual([
      expect.objectContaining({ row: 2, type: 'inconsistent-field-count', expected: 3, actual: 2 }),
      expect.objectContaining({ row: 3, type: 'inconsistent-field-count', expected: 3, actual: 2 }),
    ]);
  });

  it('finds no notes without a # line, without a table after them, or past the scan limit', () => {
    expect(notes(open('\na,b\n1,2\n'))).toBe(0);
    expect(notes(open('# a\n# b\n'))).toBe(0);
    expect(notes(open('a,b\n# c,d\n'))).toBe(0);
    const long = open(`${'# note\n'.repeat(64)}a,b\n1,2\n`);
    expect(notes(long)).toBe(0);
    expect(long.diagnosticCount).toBe(2);
    expect(notes(open(`${'# note\n'.repeat(63)}a,b\n1,2\n`))).toBe(63);
  });

  it('shows no problems once the notes are deleted, and saves the table’s bytes', () => {
    const d = open(GA4_JA);
    deleteRows(d, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(d.diagnostics).toEqual([]);
    const table = GA4_JA.slice(GA4_JA.indexOf('\r\nイベント名,') + 2);
    expect(new TextDecoder().decode(saved(d))).toBe(table);
    expect(open(saved(d)).diagnostics).toEqual([]);
  });
});

describe('the notes that remain', () => {
  it('counts the note rows left after some are deleted, and none once all are', () => {
    const d = doc(GA4_JA);
    expect(d.leadingNoteRows).toBe(9);
    deleteRows(d, [2, 3, 4]);
    expect(d.leadingNoteRows).toBe(6);
    deleteRows(d, [0, 1, 2, 3, 4, 5]);
    expect(d.leadingNoteRows).toBe(0);
    expect(doc('a,b\n1,2\n').leadingNoteRows).toBe(0);
  });
});
