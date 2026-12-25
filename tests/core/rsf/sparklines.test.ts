// SPDX-License-Identifier: MIT
/** A worksheet's `sparklines` key in `.rsf` (knowledge/formats/rsf/json-document.md#sparklines). */
import { describe, expect, it } from 'vitest';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import type { SheetSparklines, Sparklines } from '../../../src/core/workbook/sparkline/rule';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const sheet: RsfWorksheetData = { id: 's1', name: 'Sheet1', rowCount: 9, columnCount: 9, cells: [] };
const book = (sparklines: SheetSparklines): RsfWorkbookData => ({
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [{ ...sheet, sparklines }],
});
const at = (row: number, col: number) => ({ top: row, left: col, bottom: row, right: col });
const PLAIN: Sparklines = { ...at(0, 5), source: '=A1:E1', kind: 'line', color: '#0000ff' };
const FULL: Sparklines = {
  ...{ top: 1, left: 5, bottom: 8, right: 5, areas: [at(1, 5), { top: 3, left: 5, bottom: 8, right: 5 }] },
  source: '=Data!A2:E2',
  dates: '=$A$1:$E$1',
  kind: 'bars',
  color: '#0000ff',
  marks: { high: '#ff0000', negative: '#00ff00' },
  width: 2.25,
  axis: '#000000',
  blanks: 'span',
  min: 'same',
  max: -1.5,
  withHidden: true,
  reverse: true,
};

/** The list read from a worksheet with these entries, or why it is not read. */
function read(entries: unknown, kind?: string): unknown {
  const tree = rsfTree(encodeRsfWorkbook(book([])));
  Object.assign(tree.sheets[0], { sparklines: entries, ...(kind ? { kind } : {}) });
  const decoded = decodeRsfWorkbook(rsfFromTree(tree));
  return decoded.ok ? decoded.data.sheets[0].sparklines : decoded.error;
}
const PLAIN_JSON = { range: 'F1:F1', source: '=A1:E1', kind: 'line', color: '#0000ff' };

describe('sparklines in an .rsf file', () => {
  it('are written with only what they say, and read back the same', () => {
    const bytes = encodeRsfWorkbook(book([PLAIN, FULL]));
    expect((rsfTree(bytes).sheets[0] as Record<string, unknown>).sparklines).toEqual([
      PLAIN_JSON,
      {
        range: 'F2:F9',
        areas: ['F2:F2', 'F4:F9'],
        source: '=Data!A2:E2',
        dates: '=$A$1:$E$1',
        kind: 'bars',
        color: '#0000ff',
        marks: { high: '#ff0000', negative: '#00ff00' },
        width: 2.25,
        axis: '#000000',
        blanks: 'span',
        min: 'same',
        max: -1.5,
        withHidden: true,
        reverse: true,
      },
    ]);
    const back = decodeRsfWorkbook(bytes);
    expect(back.ok && back.data.sheets[0].sparklines).toEqual([PLAIN, FULL]);
    expect(rsfTree(encodeRsfWorkbook(book([]))).sheets[0]).not.toHaveProperty('sparklines');
  });

  it('are left out one by one where they have a word of a later release', () => {
    const later = [{ kind: 'area' }, { marks: { median: '#000000' } }, { blanks: 'mean' }, { min: 'usual' }];
    expect(read([PLAIN_JSON, ...later.map((own) => ({ ...PLAIN_JSON, ...own }))])).toEqual([PLAIN]);
  });

  it.each([
    ['no list', PLAIN_JSON],
    ['a color in words', [{ ...PLAIN_JSON, color: 'blue' }]],
    ['a mark without a color', [{ ...PLAIN_JSON, marks: { high: true } }]],
    ['values that are no formula', [{ ...PLAIN_JSON, source: 'A1:E1' }]],
    ['no values', [{ range: 'F1:F1', kind: 'line', color: '#0000ff' }]],
    ['cells the worksheet has not', [{ ...PLAIN_JSON, range: 'F1:F10' }]],
    ['a line without a width', [{ ...PLAIN_JSON, width: 0 }]],
    ['a limit that is no number', [{ ...PLAIN_JSON, max: null }]],
  ])('fail the file with %s', (_, entries) => {
    expect(read(entries)).toBe('bad-shape');
  });

  it('fail the file on a sheet of text', () => {
    expect(read([PLAIN_JSON], 'markdown')).toBe('bad-shape');
  });
});
