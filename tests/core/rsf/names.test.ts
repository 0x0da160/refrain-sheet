// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { decodeRsfWorkbook, packRsfJsonText, rsfJsonText } from '../../../src/core/rsf/codec';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { WorkbookName } from '../../../src/core/workbook/names';

const SHEET = { id: 's1', name: 'Sheet1', rows: 2, cols: 2 };
const read = (names: unknown) =>
  decodeRsfWorkbook(
    packRsfJsonText(
      JSON.stringify({ format: 'refrain-sheet', version: 4, delimiter: ',', sheets: [SHEET], names }),
    ),
  );

describe('defined names in the file', () => {
  it('come back as they were, with what the formulas make of them', () => {
    const doc = RsfDocument.fromValues('Book.rsf', ',', [['2', '=Rate*A1']], 2);
    const names: WorkbookName[] = [
      { name: 'Rate', formula: '=0.5', sheetId: null, comment: 'Half' },
      { name: 'Own', formula: '=Sheet1!$A$1', sheetId: doc.activeSheetId, hidden: true },
    ];
    doc.setNames(names);
    const loaded = RsfDocument.fromBytes(doc.toBytes(), 'Book.rsf');
    expect(loaded.ok && loaded.doc.names.list).toEqual(names);
    expect(loaded.ok && loaded.doc.getDisplayValue(0, 1)).toBe('1');
  });

  it('make the file one that a reader without them refuses, and only then', () => {
    const versionOf = (names: WorkbookName[]): unknown =>
      JSON.parse(
        rsfJsonText({
          delimiter: ',',
          sheets: [{ id: 's1', name: 'Sheet1', rowCount: 1, columnCount: 1, cells: [] }],
          names,
        }),
      ).version;
    expect(versionOf([])).toBe(2);
    expect(versionOf([{ name: 'Rate', formula: '=0.5', sheetId: null }])).toBe(4);
  });

  it('come back with an earlier version of the workbook', () => {
    const doc = RsfDocument.fromValues('Book.rsf', ',', [['=Rate']], 1);
    doc.setNames([{ name: 'Rate', formula: '=1', sheetId: null }]);
    doc.toBytes();
    doc.setNames([]);
    doc.toBytes();
    expect(doc.getDisplayValue(0, 0)).toBe('#NAME?');
    expect(doc.restoreFromSnapshot(doc.history[0])).toBe(true);
    expect(doc.getDisplayValue(0, 0)).toBe('1');
  });

  it('fail the file when they are not what they should be', () => {
    const one = { name: 'Rate', formula: '=0.5' };
    expect(read([one]).ok).toBe(true);
    expect(read([one, { ...one, sheet: 's1' }]).ok).toBe(true);
    for (const wrong of [
      {},
      [one, { ...one, name: 'RATE' }],
      [{ ...one, name: 'A1' }],
      [{ ...one, name: 'two words' }],
      [{ ...one, formula: '0.5' }],
      [{ ...one, formula: undefined }],
      [{ ...one, sheet: 's9' }],
      [{ ...one, comment: 5 }],
      [{ ...one, hidden: 'yes' }],
    ]) {
      expect(read(wrong), JSON.stringify(wrong)).toEqual({ ok: false, error: 'bad-shape' });
    }
  });
});
