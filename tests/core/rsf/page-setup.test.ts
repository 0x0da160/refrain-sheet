// SPDX-License-Identifier: MIT
/**
 * A worksheet's `pageSetup` key in `.rsf` (`src/core/rsf/page-setup.ts`,
 * knowledge/formats/rsf/json-document.md#page-setup).
 */
import { describe, expect, it } from 'vitest';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { PageSetup } from '../../../src/core/workbook/page-setup';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const sheet: RsfWorksheetData = { id: 's1', name: 'Sheet1', rowCount: 20, columnCount: 4, cells: [] };
const book = (pageSetup?: PageSetup): RsfWorkbookData => ({
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [{ ...sheet, pageSetup }],
});

const written = (setup?: PageSetup): Record<string, unknown> =>
  rsfTree(encodeRsfWorkbook(book(setup))).sheets[0] as Record<string, unknown>;

/** The settings read from a worksheet with this key, or why it is not read. */
function read(pageSetup: unknown): PageSetup | string | null | undefined {
  const tree = rsfTree(encodeRsfWorkbook(book()));
  Object.assign(tree.sheets[0], { pageSetup });
  const decoded = decodeRsfWorkbook(rsfFromTree(tree));
  return decoded.ok ? decoded.data.sheets[0].pageSetup : decoded.error;
}

const every: PageSetup = {
  paper: 'B5',
  landscape: true,
  fit: { across: 1 },
  margins: { top: 10, header: 0 },
  gridlines: true,
  headings: true,
  centerAcross: true,
  centerDown: true,
  acrossFirst: true,
  titleRows: { from: 0, to: 1 },
  titleCols: { from: 0, to: 0 },
  rowBreaks: [5, 12],
  colBreaks: [2],
  rowsPerPage: 30,
  header: '&L&"Arial,Bold"売上&R&D',
  footer: '&P / &N',
  first: { header: '', footer: 'cover' },
  even: { header: 'even', footer: '' },
  textsKeepSize: true,
  textsKeepPlace: true,
  firstPage: 3,
  rowHeight: 20,
};

describe('page settings in an .rsf file', () => {
  it('come back as they were', () => {
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(book(every)));
    expect(decoded.ok && decoded.data.sheets[0].pageSetup).toEqual(every);
    expect(read({ scale: 65 })).toEqual({ scale: 65 });
  });

  it('are the ones of the worksheet that is opened, copied and saved', () => {
    const doc = RsfDocument.fromWorkbookData(book(every), 'b.rsf');
    expect(doc.activeSheet.pageSetup).toEqual(every);
    const again = RsfDocument.fromBytes(doc.toBytes(), 'b.rsf');
    expect(again.ok && again.doc.activeSheet.pageSetup).toEqual(every);
  });

  it('are written with names of rows and columns, and only where a sheet has its own', () => {
    expect(written(every).pageSetup).toMatchObject({
      titleRows: '1:2',
      titleColumns: 'A:A',
      rowBreaks: [6, 13],
      columnBreaks: ['C'],
    });
    expect(Object.keys(written())).not.toContain('pageSetup');
    // A sheet that has the usual settings on purpose is not one that has none.
    expect(written({ scale: 100 }).pageSetup).toEqual({});
    expect(read({})).toEqual({});
  });

  it('have their numbers brought into range, and lose what is outside the worksheet', () => {
    expect(read({ scale: 1, firstPage: 1e9, titleRows: '30:31', rowBreaks: [4, 21, 900] })).toEqual({
      scale: 10,
      firstPage: 32_767,
      rowBreaks: [3],
    });
    expect(read({ unknownSetting: 1, landscape: true })).toEqual({ landscape: true });
  });

  it.each([
    ['not an object', [1]],
    ['an unknown paper', { paper: 'A44' }],
    ['a flag that is not true', { landscape: false }],
    ['a number as text', { scale: '80' }],
    ['margins that are none', { margins: 5 }],
    ['rows the wrong way round', { titleRows: '3:1' }],
    ['rows for columns', { titleColumns: '1:2' }],
    ['a break at no row', { rowBreaks: [0] }],
    ['a break between rows', { rowBreaks: [1.5] }],
    ['breaks that are no list', { columnBreaks: 'C' }],
    ['a text that is none', { header: 3 }],
    ['texts of the first page that are none', { first: 'cover' }],
  ])('are refused with %s', (_, value) => {
    expect(read(value)).toBe('bad-shape');
  });

  it('are refused with a text longer than any has', () => {
    expect(read({ footer: 'x'.repeat(256) })).toBe('too-large');
  });
});
