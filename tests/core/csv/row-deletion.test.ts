// SPDX-License-Identifier: MIT
// Deleting whole rows from a plain CSV: every byte outside the deleted rows
// stays as it was (knowledge/domains/csv-preservation-guarantee.md). Example-based; the
// properties are in row-deletion-fuzz.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { UTF8_BOM } from '../../../src/core/csv/encoding';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { serializeDocument } from '../../../src/core/csv/serializer';
import {
  bytesWithoutRecords,
  concat,
  deleteRows,
  doc,
  enc,
  readRows,
  saved,
  utf8,
} from '../../support/helpers';

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('deleting rows keeps every other byte', () => {
  it('removes a middle row with its line ending', () => {
    const d = doc('a,b\n1,2\n3,4\n');
    deleteRows(d, [1]);
    expect(d.rowCount).toBe(2);
    expect(d.getValue(1, 0)).toBe('3');
    expect(text(saved(d))).toBe('a,b\n3,4\n');
  });

  it('keeps each remaining row’s own line ending in a mixed file', () => {
    const d = doc('a,b\r\n1,2\n3,4\r5,6');
    deleteRows(d, [1]);
    expect(text(saved(d))).toBe('a,b\r\n3,4\r5,6');
  });

  it('keeps the BOM when the first row is deleted', () => {
    const d = doc(concat(UTF8_BOM, utf8('a,b\n1,2\n')));
    deleteRows(d, [0]);
    expect(Array.from(saved(d))).toEqual(Array.from(concat(UTF8_BOM, utf8('1,2\n'))));
  });

  it('keeps Shift_JIS and EUC-JP bytes as they are', () => {
    for (const encoding of ['shift_jis', 'euc-jp'] as const) {
      const d = doc(enc('名前,年齢\r\n山田,30\r\n田中,25\r\n', encoding), { encoding });
      deleteRows(d, [1]);
      expect(Array.from(saved(d))).toEqual(Array.from(enc('名前,年齢\r\n田中,25\r\n', encoding)));
    }
  });

  it('merges neighbouring deleted rows and keeps the rows between separate runs', () => {
    const d = doc('r0\nr1\nr2\nr3\nr4\nr5\n');
    deleteRows(d, [4, 1, 2]);
    expect(text(saved(d))).toBe('r0\nr3\nr5\n');
    expect(d.deletedByteRanges()).toEqual([
      { start: 3, end: 9 },
      { start: 12, end: 15 },
    ]);
  });

  it('keeps quoting, whitespace and escaped quotes of the remaining rows', () => {
    const d = doc(' a , "b ""x""" ,c\nkill,me,now\n"  y  ", z ,""\n');
    deleteRows(d, [1]);
    expect(text(saved(d))).toBe(' a , "b ""x""" ,c\n"  y  ", z ,""\n');
  });

  it('keeps undecodable bytes in the remaining rows, and drops them with a deleted row', () => {
    const bytes = concat(
      utf8('a,'),
      new Uint8Array([0xff, 0xfe]),
      utf8('\nb,'),
      new Uint8Array([0xc3]),
      utf8('\n'),
    );
    const d = doc(bytes, { encoding: 'utf-8' });
    deleteRows(d, [1]);
    expect(Array.from(saved(d))).toEqual(
      Array.from(concat(utf8('a,'), new Uint8Array([0xff, 0xfe]), utf8('\n'))),
    );
    expect(d.listEditedUndecodable()).toEqual([]);
  });

  it('keeps malformed rows byte-for-byte', () => {
    const d = doc('a,b\nx"y,"q"junk\ndrop\n"open,end');
    deleteRows(d, [2]);
    expect(text(saved(d))).toBe('a,b\nx"y,"q"junk\n"open,end');
  });

  it('deletes everything from an unclosed quote to the end of the file when that row goes', () => {
    const d = doc('h\na,"unclosed\nmore\n');
    expect(d.rowCount).toBe(2);
    deleteRows(d, [1]);
    // The file ended inside the quote, with no final newline, so it still has none.
    expect(text(saved(d))).toBe('h');
  });
});

describe('a file without a final newline', () => {
  it('still ends without one when its last row is deleted', () => {
    const d = doc('a,b\r\nc,d\r\ne,f');
    deleteRows(d, [2]);
    expect(d.dropsLastLineEnding).toBe(true);
    expect(text(saved(d))).toBe('a,b\r\nc,d');
  });

  it('keeps the line ending when the new last row is empty, so the row stays', () => {
    const d = doc('x\n\ny');
    deleteRows(d, [2]);
    expect(d.dropsLastLineEnding).toBe(false);
    expect(text(saved(d))).toBe('x\n\n');
    expect(readRows(LosslessDocument.fromBytes(saved(d)))).toEqual(readRows(d));
  });

  it('keeps a trailing empty field when the line ending goes', () => {
    const d = doc('a,b,\ne,f');
    deleteRows(d, [1]);
    expect(text(saved(d))).toBe('a,b,');
    expect(LosslessDocument.fromBytes(saved(d)).fieldCount(0)).toBe(3);
  });

  it('is unaffected when a file with a final newline loses its last row', () => {
    const d = doc('a\nb\n');
    deleteRows(d, [1]);
    expect(d.dropsLastLineEnding).toBe(false);
    expect(text(saved(d))).toBe('a\n');
  });
});

describe('deletions that would change how the remaining rows read are refused', () => {
  it('refuses joining a bare CR to a blank LF row (it would read as one CRLF)', () => {
    const d = doc('a\rb\n\nc\n');
    expect(d.checkRowDeletion([1])).toEqual({ ok: false, reason: 'line-ending-fusion' });
    // Deleting the blank row too is fine.
    deleteRows(d, [1, 2]);
    expect(text(saved(d))).toBe('a\rc\n');
  });

  it('counts rows deleted earlier when checking', () => {
    const d = doc('a\rb\nc\n\n');
    deleteRows(d, [1]);
    expect(d.checkRowDeletion([1])).toEqual({ ok: false, reason: 'line-ending-fusion' });
  });

  it('refuses making BOM bytes the start of a file that has no BOM', () => {
    const bytes = concat(utf8('x,y\n'), UTF8_BOM, utf8('id,v\n1,2\n'));
    for (const encoding of ['utf-8', 'shift_jis'] as const) {
      const d = doc(bytes, { encoding });
      expect(d.checkRowDeletion([0])).toEqual({ ok: false, reason: 'new-bom' });
      expect(d.checkRowDeletion([1])).toMatchObject({ ok: true });
    }
  });

  it('refuses no rows, rows out of range, and every row', () => {
    const d = doc('a\nb\n');
    expect(d.checkRowDeletion([])).toEqual({ ok: false, reason: 'empty' });
    expect(d.checkRowDeletion([2])).toEqual({ ok: false, reason: 'out-of-range' });
    expect(d.checkRowDeletion([-1])).toEqual({ ok: false, reason: 'out-of-range' });
    expect(d.checkRowDeletion([0.5])).toEqual({ ok: false, reason: 'out-of-range' });
    expect(d.checkRowDeletion([0, 1])).toEqual({ ok: false, reason: 'all-rows' });
    deleteRows(d, [0]);
    expect(d.checkRowDeletion([0])).toEqual({ ok: false, reason: 'all-rows' });
  });

  it('names each record once, in order, whatever the order and repeats asked for', () => {
    const d = doc('a\nb\nc\nd\n');
    deleteRows(d, [0]);
    const check = d.checkRowDeletion([2, 0, 2]);
    expect(check).toEqual({ ok: true, records: Uint32Array.from([1, 3]) });
  });

  it('writes a blank row behind a bare CR as `""` when the check was skipped, so the row stays', () => {
    const d = doc('a\rb\n\nc\n');
    d.deleteRecords(Uint32Array.from([1]));
    for (const encoding of ['keep', 'shift_jis'] as const) {
      const bytes = saved(d, { encoding, bom: 'keep', lineEnding: 'keep' });
      expect(text(bytes)).toBe('a\r""\nc\n');
      expect(readRows(doc(bytes)).map(([[value]]) => value)).toEqual(['a', '', 'c']);
    }
  });

  it('refuses to return bytes that read differently, whatever made them so', () => {
    const d = doc('a\nb\nc\n');
    deleteRows(d, [1]);
    // Nothing is known that gets this far, so the rows that remain are given a field more than is written.
    vi.spyOn(d, 'fieldCount').mockReturnValue(2);
    expect(() => serializeDocument(d)).toThrow(/would not read back/);
    expect(() => serializeDocument(d, { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' })).toThrow(
      /would not read back/,
    );
  });
});

describe('undo and edits', () => {
  it('saves the original buffer again once the deleted rows are restored', () => {
    const d = doc('a\nb\nc');
    deleteRows(d, [1, 2]);
    d.restoreRecords(Uint32Array.from([1, 2]));
    const result = serializeDocument(d);
    expect(result).toMatchObject({ ok: true, mode: 'identity' });
    expect(result.ok && result.bytes).toBe(d.bytes);
    expect(d.isDirty).toBe(false);
  });

  it('keeps an edit in a deleted row out of the save and brings it back with the row', () => {
    const d = doc('a,b\n1,2\n3,4\n');
    d.setValue(1, 0, 'X');
    deleteRows(d, [1]);
    expect(d.editCount).toBe(0);
    expect(d.isDirty).toBe(true);
    expect(d.listEdits()).toEqual([]);
    expect(text(saved(d))).toBe('a,b\n3,4\n');
    d.restoreRecords(Uint32Array.from([1]));
    expect(d.isEdited(1, 0)).toBe(true);
    expect(d.getValue(1, 0)).toBe('X');
    expect(text(saved(d))).toBe('a,b\nX,2\n3,4\n');
  });

  it('edits a remaining row by its new position', () => {
    const d = doc('a,b\n1,2\n3,4\n');
    deleteRows(d, [0]);
    d.setValue(1, 1, 'x y');
    expect(d.listEdits()).toEqual([{ row: 1, col: 1, value: 'x y' }]);
    expect(d.getOriginalValue(1, 1)).toBe('4');
    expect(text(saved(d))).toBe('1,2\n3,x y\n');
  });

  it('throws when history would delete a deleted record or restore a kept one', () => {
    const d = doc('a\nb\nc\n');
    deleteRows(d, [1]);
    expect(() => d.deleteRecords(Uint32Array.from([1]))).toThrow();
    expect(() => d.restoreRecords(Uint32Array.from([0]))).toThrow();
    expect(() => d.deleteRecords(Uint32Array.from([9]))).toThrow();
  });
});

describe('save options apply to the remaining rows only', () => {
  it('converts the remaining line endings and leaves the dropped one out', () => {
    const d = doc('a\r\nb\r\nc');
    deleteRows(d, [2]);
    expect(text(saved(d, { encoding: 'keep', bom: 'keep', lineEnding: 'lf' }))).toBe('a\nb');
  });

  it('adds a BOM in front of the new first row', () => {
    const d = doc('a\nb\n');
    deleteRows(d, [0]);
    expect(Array.from(saved(d, { encoding: 'keep', bom: 'add', lineEnding: 'keep' }))).toEqual(
      Array.from(concat(UTF8_BOM, utf8('b\n'))),
    );
  });

  it('removes the BOM in front of the new first row', () => {
    const d = doc(concat(UTF8_BOM, utf8('a\nb\n')));
    deleteRows(d, [0]);
    expect(text(saved(d, { encoding: 'keep', bom: 'remove', lineEnding: 'keep' }))).toBe('b\n');
  });

  it('re-encodes only the remaining rows', () => {
    const d = doc('a,あ\nb,い\nc,う');
    deleteRows(d, [2]);
    expect(Array.from(saved(d, { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' }))).toEqual(
      Array.from(enc('a,あ\nb,い', 'shift_jis')),
    );
  });
});

describe('what the remaining rows report', () => {
  it('numbers diagnostics by the remaining rows and leaves out those of deleted rows', () => {
    const d = doc('a,b\nc\nd,"e"x\n');
    expect(d.diagnostics.map((x) => [x.row, x.type])).toEqual([
      [3, 'text-after-quote'],
      [2, 'inconsistent-field-count'],
    ]);
    deleteRows(d, [1]);
    expect(d.diagnostics.map((x) => [x.row, x.type])).toEqual([[2, 'text-after-quote']]);
    expect(d.diagnosticCount).toBe(1);
    expect(d.getFieldDiagnostics(1, 1).map((x) => x.type)).toEqual(['text-after-quote']);
    expect(d.getFieldDiagnostics(0, 0)).toEqual([]);
  });

  it('narrows the column count when the widest row goes, and widens it back on restore', () => {
    const d = doc('a\nb,c,d\ne\n');
    expect(d.columnCount).toBe(3);
    deleteRows(d, [1]);
    expect(d.columnCount).toBe(1);
    expect(d.fieldCount(1)).toBe(1);
    expect(d.recordCount).toBe(3);
    expect(d.deletedRowCount).toBe(1);
    d.restoreRecords(Uint32Array.from([1]));
    expect(d.columnCount).toBe(3);
  });

  it('answers out-of-range rows as before', () => {
    const d = doc('a\nb\n');
    deleteRows(d, [0]);
    expect(d.fieldCount(1)).toBe(0);
    expect(d.recordSpan(1)).toBeNull();
    expect(d.getField(1, 0)).toBeNull();
    expect(d.getValue(-1, 0)).toBe('');
  });

  it('changes the revision on every deletion and restore', () => {
    const d = doc('a\nb\n');
    const before = d.revisionCounter;
    deleteRows(d, [0]);
    expect(d.revisionCounter).toBeGreaterThan(before);
    const deleted = d.revisionCounter;
    d.restoreRecords(Uint32Array.from([0]));
    expect(d.revisionCounter).toBeGreaterThan(deleted);
  });
});

// One case per kind of file the identity guarantee covers (tests/core/csv/identity.test.ts),
// each with the first, a middle, the last, and several separate rows deleted.
const IDENTITY_CASES: Array<[string, Uint8Array, Parameters<typeof doc>[1]]> = [
  ['UTF-8', utf8('name,age\nalice,30\nbob,41\ncarol,52\n'), undefined],
  ['UTF-8 with BOM', concat(UTF8_BOM, utf8('a,b\n1,2\n3,4\n5,6\n')), undefined],
  [
    'Shift_JIS',
    enc('名前,年齢\r\n山田,30\r\n田中,25\r\n鈴木,40\r\n', 'shift_jis'),
    { encoding: 'shift_jis' },
  ],
  ['EUC-JP', enc('名前,年齢\n田中,25\n山田,30\n鈴木,40\n', 'euc-jp'), { encoding: 'euc-jp' }],
  ['CRLF', utf8('a,b\r\n1,2\r\n3,4\r\n5,6\r\n'), undefined],
  ['CR', utf8('a,b\r1,2\r3,4\r5,6\r'), undefined],
  ['mixed line endings', utf8('a,b\r\n1,2\n3,4\r5,6'), undefined],
  ['no final newline', utf8('a,b\n1,2\n3,4\n5,6'), undefined],
  ['whitespace and quotes', utf8('a , b ,c\n 1,2 , 3 \n" x ", y ,z\n"p""q",,\n'), undefined],
  ['empty fields', utf8(',,\n,,\na,,\n,,b\n'), undefined],
  ['header only plus blank lines', utf8('a,b\n\n\n\n'), undefined],
  ['bare and trailing quotes', utf8('a,b\nx"y,z\n"q"junk,w\nlast,row\n'), undefined],
  ['inconsistent field counts', utf8('a,b,c\n1\n2,3,4,5\n6,7\n'), undefined],
  ['unclosed quote at the end', utf8('a,b\n1,2\n3,4\n5,"open\nstill open'), undefined],
  [
    'undecodable bytes',
    concat(
      utf8('a,b\n'),
      new Uint8Array([0xff]),
      utf8(',x\ny,'),
      new Uint8Array([0x80, 0x81]),
      utf8('\nz,z\n'),
    ),
    { encoding: 'utf-8' },
  ],
  ['tab delimiter', utf8('a\tb\n1\t2\n3\t4\n5\t6\n'), { delimiter: '\t' }],
];

describe.each(IDENTITY_CASES)('%s', (_name, bytes, interpretation) => {
  const positions = (n: number): number[][] => [[0], [Math.floor(n / 2)], [n - 1], [0, n - 1], [1, n - 1]];

  it('saves exactly the remaining records, which read as the remaining rows', () => {
    const rowCount = doc(bytes, interpretation).rowCount;
    expect(rowCount).toBeGreaterThan(2);
    for (const rows of positions(rowCount)) {
      const source = doc(bytes, interpretation);
      const d = doc(bytes, interpretation);
      deleteRows(d, rows);
      const out = saved(d);
      expect(Array.from(out)).toEqual(Array.from(bytesWithoutRecords(source, new Set(rows))));
      const reread = new LosslessDocument(out, {
        encoding: d.encoding,
        hasBom: d.hasBom,
        delimiter: d.delimiter,
      });
      expect(readRows(reread)).toEqual(readRows(d));
    }
  });
});
