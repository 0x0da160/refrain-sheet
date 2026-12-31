// SPDX-License-Identifier: MIT
/**
 * What saving a CSV file would change, worked out before the save
 * (`src/core/csv/save-preview.ts`): the edited cells before and after, and
 * whether the encoding, the BOM, the line endings and the unedited cells'
 * bytes stay — checked against what `serializeDocument` actually writes.
 */
import { describe, expect, it } from 'vitest';
import { changeColumns } from '../../../src/core/csv/column-change';
import { listCellChanges, saveEffect } from '../../../src/core/csv/save-preview';
import { KEEP_SAVE_OPTIONS, serializeDocument, type SaveOptions } from '../../../src/core/csv/serializer';
import { runAtOnce } from '../../../src/core/paced-work';
import { deleteRows, doc, utf8 } from '../../support/helpers';

const options = (patch: Partial<SaveOptions>): SaveOptions => ({ ...KEEP_SAVE_OPTIONS, ...patch });

describe('listCellChanges', () => {
  it('lists each edited cell in reading order, with its value in the file and now', () => {
    const d = doc('id,code\r\n1,0123\r\n2,0456\r\n');
    d.setValue(2, 1, '456');
    d.setValue(1, 1, '123');
    d.setValue(1, 0, '');
    expect(listCellChanges(d, 10)).toEqual({
      total: 3,
      changes: [
        { row: 1, col: 0, before: '1', after: '' },
        { row: 1, col: 1, before: '0123', after: '123' },
        { row: 2, col: 1, before: '0456', after: '456' },
      ],
    });
  });

  it('lists only the first ones past the limit, and still counts them all', () => {
    const d = doc('a\nb\nc\nd\n');
    for (let row = 0; row < 4; row++) d.setValue(row, 0, `x${row}`);
    const list = listCellChanges(d, 2);
    expect(list.total).toBe(4);
    expect(list.changes.map((c) => c.row)).toEqual([0, 1]);
  });

  it('forgets a cell set back to its original value', () => {
    const d = doc('a,b\n');
    d.setValue(0, 0, 'z');
    d.setValue(0, 0, 'a');
    expect(listCellChanges(d, 10)).toEqual({ total: 0, changes: [] });
  });
});

describe('saveEffect', () => {
  it('keeps the encoding, the BOM, the line endings and the other cells on a plain save', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('a,b\r\n1,2\r\n')]);
    const d = doc(bytes);
    d.setValue(1, 1, '3');
    expect(saveEffect(d, KEEP_SAVE_OPTIONS)).toEqual({
      editedCells: 1,
      deletedRows: 0,
      restoredRows: 0,
      addedColumns: 0,
      deletedColumns: [],
      encoding: { from: 'utf-8', to: 'utf-8' },
      bom: { from: true, to: true },
      lineEndingsTo: null,
      uneditedBytesKept: true,
    });
    // What the save writes: the edited cell, and every other byte as it was.
    const saved = serializeDocument(d, KEEP_SAVE_OPTIONS);
    expect(saved.ok && Array.from(saved.bytes)).toEqual([0xef, 0xbb, 0xbf, ...utf8('a,b\r\n1,3\r\n')]);
  });

  it('counts the deleted rows, whose edits are left out with them', () => {
    const d = doc('a,b\n1,2\n3,4\n');
    d.setValue(1, 0, 'x');
    d.setValue(2, 0, 'y');
    deleteRows(d, [1]);
    const effect = saveEffect(d, KEEP_SAVE_OPTIONS);
    expect(effect.deletedRows).toBe(1);
    expect(effect.editedCells).toBe(1);
    expect(listCellChanges(d, 10)).toEqual({
      total: 1,
      changes: [{ row: 1, col: 0, before: '3', after: 'y' }],
    });
  });

  it('counts the added columns, and names the deleted ones as the file has them', () => {
    let d = doc('a,b,c\n1,2,3\n');
    for (const change of [
      { kind: 'delete', at: 0, count: 1 },
      { kind: 'add', at: 1, count: 2 },
      { kind: 'delete', at: 2, count: 2 }, // one of the added ones, and c
    ] as const) {
      d = runAtOnce(changeColumns(d, change))!;
    }
    expect(saveEffect(d, KEEP_SAVE_OPTIONS)).toMatchObject({
      editedCells: 0,
      addedColumns: 1,
      deletedColumns: [
        { col: 0, heading: 'a' },
        { col: 2, heading: 'c' },
      ],
      uneditedBytesKept: true,
    });
  });

  it('says a new encoding rewrites the other cells too', () => {
    const d = doc('a,b\n');
    const effect = saveEffect(d, options({ encoding: 'shift_jis' }));
    expect(effect.encoding).toEqual({ from: 'utf-8', to: 'shift_jis' });
    expect(effect.uneditedBytesKept).toBe(false);
    // Choosing the encoding the file already has is not a change.
    expect(saveEffect(d, options({ encoding: 'utf-8' })).uneditedBytesKept).toBe(true);
  });

  it('follows the BOM choice, which only a UTF-8 file can have', () => {
    const d = doc('a\n');
    expect(saveEffect(d, options({ bom: 'add' })).bom).toEqual({ from: false, to: true });
    expect(saveEffect(d, options({ encoding: 'euc-jp', bom: 'add' })).bom).toEqual({
      from: false,
      to: false,
    });
    const withBom = doc(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('a\n')]));
    expect(saveEffect(withBom, options({ bom: 'remove' })).bom).toEqual({ from: true, to: false });
  });

  it('names the line ending only when some row would change', () => {
    const lf = doc('a\nb\n');
    expect(saveEffect(lf, options({ lineEnding: 'lf' })).lineEndingsTo).toBeNull();
    expect(saveEffect(lf, options({ lineEnding: 'crlf' })).lineEndingsTo).toBe('crlf');
    const mixed = doc('a\r\nb\n');
    expect(saveEffect(mixed, options({ lineEnding: 'crlf' })).lineEndingsTo).toBe('crlf');
    expect(saveEffect(mixed, options({ lineEnding: 'cr' })).lineEndingsTo).toBe('cr');
    // A single row with no row ending has nothing to change.
    expect(saveEffect(doc('a,b'), options({ lineEnding: 'crlf' })).lineEndingsTo).toBeNull();
  });
});
