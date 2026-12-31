// SPDX-License-Identifier: MIT
// Adding and deleting columns of a CSV file byte for byte
// (knowledge/domains/csv-preservation-guarantee.md). The bytes are checked
// against an oracle that joins the bytes of each record's fields again.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import { changeColumns, tableWidth, type ColumnChange } from '../../../src/core/csv/column-change';
import type { EncodingId } from '../../../src/core/csv/encoding';
import { addedColumnCount } from '../../../src/core/csv/file-columns';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { readSaved } from '../../../src/core/csv/saved-document';
import { serializeDocument } from '../../../src/core/csv/serializer';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, enc, utf8 } from '../../support/helpers';

const RUNS = 400;
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function open(
  bytes: Uint8Array,
  encoding: EncodingId = 'utf-8',
  delimiter: DelimiterId = ',',
): LosslessDocument {
  return LosslessDocument.fromBytes(bytes, { encoding, delimiter });
}

const change = (doc: LosslessDocument, how: ColumnChange): LosslessDocument | null =>
  runAtOnce(changeColumns(doc, how));

function changed(doc: LosslessDocument, how: ColumnChange): LosslessDocument {
  const next = change(doc, how);
  if (!next) throw new Error('not changed');
  return next;
}

/** `csv` with `how` done to it, as a save writes it. */
function after(csv: string, how: ColumnChange): string {
  return text(save(changed(open(utf8(csv)), how)));
}

function save(doc: LosslessDocument): Uint8Array {
  const result = serializeDocument(doc);
  if (!result.ok) throw new Error('unexpected unrepresentable characters');
  return result.bytes;
}

/** Every row's values as they are now, edits included. */
const values = (doc: LosslessDocument): string[][] =>
  Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getValue(row, col)),
  );

/** `rows` with `how` done to every row of `width` fields from `top` on. */
function rowsAfter(rows: string[][], top: number, width: number, how: ColumnChange): string[][] {
  return rows.map((row, r) => {
    if (r < top || row.length !== width) return row;
    const next = [...row];
    if (how.kind === 'delete') next.splice(how.at, how.count);
    else next.splice(how.at, 0, ...Array.from({ length: how.count }, (_, n) => how.fill?.(r, n) ?? ''));
    return next;
  });
}

/** The table bytes `how` should give, from the bytes of the fields alone (no deleted rows, no values). */
function oracle(doc: LosslessDocument, how: ColumnChange): Uint8Array {
  const { index, tableBytes, delimiter } = doc;
  const width = tableWidth(doc);
  const parts: Uint8Array[] = [tableBytes.subarray(0, index.bomLength)];
  for (let record = 0; record < index.recordCount; record++) {
    const { termStart, termEnd, fieldCount } = index.spanOf(record);
    const fields = Array.from({ length: fieldCount }, (_, col) => index.bytesOf(record, col));
    if (record >= doc.leadingNoteRows) {
      expect(fieldCount).toBe(width);
      if (how.kind === 'delete') {
        fields.splice(how.at, how.count);
        const ending = text(tableBytes.subarray(termStart, termEnd));
        const before = record > 0 ? index.spanOf(record - 1) : null;
        const isAfterCr =
          before !== null && text(tableBytes.subarray(before.termStart, before.termEnd)) === '\r';
        if (
          fields.length === 1 &&
          fields[0].length === 0 &&
          (ending === '' || (isAfterCr && ending[0] === '\n'))
        ) {
          fields[0] = utf8('""');
        }
      } else {
        const isQuoted = fields.every((_, col) => index.nodeOf(record, col).quoted);
        fields.splice(how.at, 0, ...Array.from({ length: how.count }, () => utf8(isQuoted ? '""' : '')));
      }
    }
    fields.forEach((field, i) => {
      if (i > 0) parts.push(utf8(delimiter));
      parts.push(field);
    });
    parts.push(tableBytes.subarray(termStart, termEnd));
  }
  return concat(...parts);
}

const DELIMITERS: DelimiterId[] = [',', ';', '\t'];
const ENCODINGS: EncodingId[] = ['utf-8', 'shift_jis', 'euc-jp', 'utf-16le', 'utf-16be'];
const ENDINGS = ['\r\n', '\n', '\r'];

/** A sound table: every row has as many fields, quoted or not, with any line ending after each. */
const table = fc
  .record({
    width: fc.integer({ min: 1, max: 5 }),
    delimiter: fc.constantFrom(...DELIMITERS),
    encoding: fc.constantFrom(...ENCODINGS),
    notes: fc.array(fc.constantFrom('# made by a tool', '#', ''), { maxLength: 3 }),
    bom: fc.boolean(),
    finalNewline: fc.boolean(),
    seed: fc.array(
      fc.record({
        fields: fc.array(
          fc.record({
            value: fc.array(fc.constantFrom('a', '0', ' ', '表', 'ア', '"', ',', ';', '\t', '\n', '\r\n'), {
              maxLength: 4,
            }),
            quoted: fc.boolean(),
          }),
          { minLength: 5, maxLength: 5 },
        ),
        allQuoted: fc.boolean(),
        ending: fc.constantFrom(...ENDINGS),
      }),
      { minLength: 1, maxLength: 7 },
    ),
  })
  .map(({ width, delimiter, encoding, notes, bom, finalNewline, seed }) => {
    const rows = seed.map(({ fields, allQuoted, ending }) => ({
      ending,
      line: fields
        .slice(0, width)
        .map(({ value, quoted }) => {
          const joined = value.join('');
          return quoted || allQuoted || /[",;\t\r\n]/.test(joined)
            ? `"${joined.replaceAll('"', '""')}"`
            : joined;
        })
        .join(delimiter),
    }));
    const head = width > 1 ? notes.map((note) => `${note}\r\n`).join('') : '';
    const body = rows
      .map(({ line, ending }, i) => line + (i < rows.length - 1 || finalNewline ? ending : ''))
      .join('');
    const isUtf16 = encoding === 'utf-16le' || encoding === 'utf-16be';
    const withBom = isUtf16 || (bom && encoding === 'utf-8') ? '\ufeff' : '';
    return { bytes: enc(withBom + head + body, encoding), encoding, delimiter };
  });

/** Where to change, taken modulo what the table has. */
const place = fc.record({
  kind: fc.constantFrom('add', 'delete'),
  at: fc.nat(100),
  count: fc.integer({ min: 1, max: 3 }),
});

/** `at` and `count` as a change that fits a table of `width` columns, or null when it has too few. */
function fit(
  { kind, at, count }: { kind: string; at: number; count: number },
  width: number,
): ColumnChange | null {
  if (kind === 'add') return { kind: 'add', at: at % (width + 1), count };
  if (width < 2) return null;
  const fewer = Math.min(count, width - 1);
  return { kind: 'delete', at: at % (width - fewer + 1), count: fewer };
}

describe('changeColumns', () => {
  it('adds an empty column anywhere and touches nothing else', () => {
    const csv = 'id,name,note\r\n0012, "A ""x""" ,1.50\r\n0013,B,\r\n';
    expect(after(csv, { kind: 'add', at: 0, count: 1 })).toBe(
      ',id,name,note\r\n,0012, "A ""x""" ,1.50\r\n,0013,B,\r\n',
    );
    expect(after(csv, { kind: 'add', at: 2, count: 2 })).toBe(
      'id,name,,,note\r\n0012, "A ""x""" ,,,1.50\r\n0013,B,,,\r\n',
    );
    expect(after(csv, { kind: 'add', at: 3, count: 1 })).toBe(
      'id,name,note,\r\n0012, "A ""x""" ,1.50,\r\n0013,B,,\r\n',
    );
  });

  it('quotes the empty value where every other value of the row is quoted', () => {
    expect(after('"a","b"\n"1",2\n', { kind: 'add', at: 1, count: 1 })).toBe('"a","","b"\n"1",,2\n');
  });

  it('deletes columns with the delimiter that goes with them', () => {
    const csv = 'a,b,c,d\n1,"2,2",3,4\n';
    expect(after(csv, { kind: 'delete', at: 0, count: 1 })).toBe('b,c,d\n"2,2",3,4\n');
    expect(after(csv, { kind: 'delete', at: 1, count: 2 })).toBe('a,d\n1,4\n');
    expect(after(csv, { kind: 'delete', at: 2, count: 2 })).toBe('a,b\n1,"2,2"\n');
  });

  it('keeps a row whose only value left is empty', () => {
    expect(after('a,b\n1,', { kind: 'delete', at: 0, count: 1 })).toBe('b\n""');
    // The CR before and the LF after an empty row would read as one line ending.
    expect(after('a,b\r,2\nc,3\n', { kind: 'delete', at: 1, count: 1 })).toBe('a\r""\nc\n');
    expect(after('a,b\n,2\nc,3\n', { kind: 'delete', at: 1, count: 1 })).toBe('a\n\nc\n');
  });

  it('leaves notes above the table as they are', () => {
    const csv = '# report\r\n#\r\nid,name\r\n1,x\r\n';
    expect(after(csv, { kind: 'add', at: 1, count: 1 })).toBe('# report\r\n#\r\nid,,name\r\n1,,x\r\n');
    const next = changed(open(utf8(csv)), { kind: 'add', at: 1, count: 1 });
    expect(next.leadingNoteRows).toBe(2);
    expect(next.diagnosticCount).toBe(0);
  });

  it('refuses a table with a malformed or ragged row, no column left, and a place outside the table', () => {
    expect(change(open(utf8('a,b\n1,2,3\n')), { kind: 'add', at: 0, count: 1 })).toBeNull();
    expect(change(open(utf8('a,b\n1,x"y"\n')), { kind: 'add', at: 0, count: 1 })).toBeNull();
    const doc = open(utf8('a,b\n1,2\n'));
    expect(change(doc, { kind: 'delete', at: 0, count: 2 })).toBeNull();
    expect(change(doc, { kind: 'delete', at: 1, count: 2 })).toBeNull();
    expect(change(doc, { kind: 'delete', at: 2, count: 1 })).toBeNull();
    expect(change(doc, { kind: 'add', at: 3, count: 1 })).toBeNull();
    expect(change(doc, { kind: 'add', at: 0, count: 0 })).toBeNull();
    expect(change(open(utf8('')), { kind: 'add', at: 0, count: 1 })).toBeNull();
  });

  it('refuses to make the first value read as a byte order mark', () => {
    expect(change(open(utf8('a,\ufeffb\n1,2\n')), { kind: 'delete', at: 0, count: 1 })).toBeNull();
  });

  it('writes the values of an added column straight into the rows', () => {
    const doc = open(utf8('id,name\r\n"1","x"\r\n2,y\r\n'));
    const added = [['memo'], ['a,b'], ['say "hi"']];
    const next = changed(doc, { kind: 'add', at: 2, count: 1, fill: (row, n) => added[row][n] });
    expect(text(save(next))).toBe('id,name,memo\r\n"1","x","a,b"\r\n2,y,"say ""hi"""\r\n');
    expect(next.editCount).toBe(0);
    expect(next.hasEdits).toBe(true);
  });

  it('keeps as an edit a value the encoding cannot hold, for the save to ask about', () => {
    const doc = open(enc('id,名\r\n1,表\r\n', 'shift_jis'), 'shift_jis');
    const next = changed(doc, { kind: 'add', at: 2, count: 1, fill: (row) => ['é', '一'][row] });
    expect(next.listEdits()).toEqual([{ row: 0, col: 2, value: 'é' }]);
    expect(values(next)).toEqual([
      ['id', '名', 'é'],
      ['1', '表', '一'],
    ]);
    expect(serializeDocument(next)).toMatchObject({ ok: false });
  });

  it('keeps bytes that cannot be read', () => {
    const bytes = concat(utf8('a,b\n'), Uint8Array.from([0xff, 0x2c, 0x31, 0x0a]));
    const next = changed(open(bytes), { kind: 'add', at: 1, count: 1 });
    expect(save(next)).toEqual(concat(utf8('a,,b\n'), Uint8Array.from([0xff, 0x2c, 0x2c, 0x31, 0x0a])));
  });

  it('knows how the columns differ from the ones of the file, until they are the same again', () => {
    const doc = open(utf8('a,b,c\n1,2,3\n'));
    const added = changed(doc, { kind: 'add', at: 1, count: 2 });
    expect(added.columns).toEqual({ from: [0, -1, -1, 1, 2], deleted: [] });
    expect(addedColumnCount(added.columns)).toBe(2);
    expect(added.bytes).toBe(doc.bytes);
    const less = changed(added, { kind: 'delete', at: 2, count: 2 });
    expect(less.columns).toEqual({ from: [0, -1, 2], deleted: [{ col: 1, heading: 'b' }] });
    expect(less.isDirty).toBe(true);
    const back = changed(added, { kind: 'delete', at: 1, count: 2 });
    expect(back.columns).toBeNull();
    expect(back.isDirty).toBe(false);
    expect(save(back)).toEqual(doc.bytes);
  });

  it('moves the edits along, and drops the ones in a deleted column', () => {
    const doc = open(utf8('a,b,c\n1,2,3\n4,5,6\n'));
    doc.setValue(1, 0, 'x');
    doc.setValue(1, 1, 'y');
    doc.setValue(2, 2, 'z');
    const added = changed(doc, { kind: 'add', at: 1, count: 1 });
    expect(text(save(added))).toBe('a,,b,c\nx,,y,3\n4,,5,z\n');
    const less = changed(doc, { kind: 'delete', at: 1, count: 1 });
    expect(text(save(less))).toBe('a,c\nx,3\n4,z\n');
    expect(less.editCount).toBe(2);
    expect(text(save(doc))).toBe('a,b,c\nx,y,3\n4,5,z\n');
  });

  it('changes deleted rows too, so that they fit when Undo brings them back', () => {
    const doc = open(utf8('a,b\n1,2\n3,4\n5,6\n'));
    doc.deleteRecords(Uint32Array.of(1));
    const next = changed(doc, { kind: 'add', at: 1, count: 1, fill: (row) => `r${row}` });
    expect(text(save(next))).toBe('a,r0,b\n3,r1,4\n5,r2,6\n');
    next.restoreRecords(Uint32Array.of(1));
    expect(values(next)[1]).toEqual(['1', '', '2']);
    expect(next.diagnosticCount).toBe(0);
  });

  it('keeps the empty row that a deleted row stood between two halves of a line ending', () => {
    const doc = open(utf8('a,b\r1,2\r\n,3\nz,4\n'));
    doc.deleteRecords(Uint32Array.of(1));
    const next = changed(doc, { kind: 'delete', at: 1, count: 1 });
    expect(text(save(next))).toBe('a\r""\nz\n');
  });

  it('goes on after a save as the file with these columns', () => {
    const doc = open(utf8('a,b\n1,2\n3,4\n'));
    doc.deleteRecords(Uint32Array.of(1));
    const next = changed(doc, { kind: 'add', at: 2, count: 1 });
    next.setValue(1, 2, 'new');
    const written = serializeDocument(next);
    if (!written.ok) throw new Error('not written');
    const { doc: saved, goesOn } = runAtOnce(readSaved(next, written))(null);
    expect(goesOn).toBe(true);
    expect(saved.columns).toBeNull();
    expect(saved.hasEdits).toBe(false);
    expect(text(saved.bytes)).toBe('a,b,\n3,4,new\n');
    // Undo still reaches the edit made after the column was added, and the deleted row.
    saved.restoreOriginal(1, 2, next.savesBefore);
    saved.restoreRecords(Uint32Array.of(1));
    expect(text(save(saved))).toBe('a,b,\n1,2,\n3,4,\n');
  });

  it('starts again from the file when it is read another way', () => {
    const doc = open(utf8('a,b\n1,2\n'));
    const next = changed(doc, { kind: 'add', at: 0, count: 1 });
    expect(next.reinterpret({ delimiter: ';' }).bytes).toEqual(doc.bytes);
    expect(next.reinterpret({ delimiter: ';' }).columns).toBeNull();
  });

  it('gives the same as joining the fields again, for any sound table', async () => {
    await fc.assert(
      fc.property(table, place, ({ bytes, encoding, delimiter }, at) => {
        const doc = open(bytes, encoding, delimiter);
        const how = fit(at, tableWidth(doc));
        if (doc.rowCount === 0 || doc.diagnosticCount > 0 || how === null) return;
        const next = changed(doc, how);
        expect(next.tableBytes).toEqual(oracle(doc, how));
        expect(values(next)).toEqual(rowsAfter(values(doc), doc.leadingNoteRows, tableWidth(doc), how));
        expect(open(save(next), encoding, delimiter).tableBytes).toEqual(next.tableBytes);
        if (how.kind === 'add') {
          const back = changed(next, { ...how, kind: 'delete' });
          expect(save(back)).toEqual(bytes);
          expect(back.tableBytes).toEqual(doc.tableBytes);
          expect(back.columns).toBeNull();
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('keeps what is edited and which rows are deleted, for any sound table', async () => {
    const edits = fc.array(
      fc.record({ row: fc.nat(100), col: fc.nat(100), value: fc.constantFrom('', 'x', 'a,"b"', '表') }),
      { maxLength: 6 },
    );
    const written = fc.array(fc.constantFrom('', 'v', 'x\ny', '"', ' 語 '), { minLength: 1, maxLength: 4 });
    await fc.assert(
      fc.property(
        table,
        place,
        edits,
        fc.array(fc.nat(100), { maxLength: 3 }),
        written,
        (made, at, cells, gone, pool) => {
          const doc = open(made.bytes, made.encoding, made.delimiter);
          const fits = fit(at, tableWidth(doc));
          if (doc.rowCount === 0 || doc.diagnosticCount > 0 || fits === null) return;
          const rows = [...new Set(gone.map((row) => row % doc.rowCount))].filter(
            (row) => row >= doc.leadingNoteRows,
          );
          const check = rows.length === 0 ? null : doc.checkRowDeletion(rows);
          for (const { row, col, value } of cells) {
            doc.setValue(row % doc.rowCount, col % tableWidth(doc), value);
          }
          if (check?.ok) doc.deleteRecords(check.records);
          if (doc.rowCount <= doc.leadingNoteRows) return;
          const how: ColumnChange =
            fits.kind === 'add' ? { ...fits, fill: (row, n) => pool[(row * 7 + n) % pool.length] } : fits;
          const before = values(doc);
          const next = changed(doc, how);
          const expected = rowsAfter(before, doc.leadingNoteRows, tableWidth(doc), how);
          expect(values(next)).toEqual(expected);
          expect(values(doc)).toEqual(before);
          expect(next.rowCount).toBe(doc.rowCount);
          const saved = open(save(next), made.encoding, made.delimiter);
          expect(values(saved)).toEqual(expected);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('changes arbitrary bytes the same way, or not at all', async () => {
    const byte = fc.oneof(fc.constantFrom(0x0a, 0x0d, 0x22, 0x2c, 0x2c, 0x20, 0xef, 0xbb, 0xbf), fc.nat(255));
    const bytes = fc.array(byte, { maxLength: 80 }).map((all) => Uint8Array.from(all));
    const encoding = fc.constantFrom<EncodingId>('utf-8', 'shift_jis', 'euc-jp');
    await fc.assert(
      fc.property(bytes, encoding, place, (data, encoded, at) => {
        const doc = open(data, encoded);
        if (doc.rowCount === 0) return;
        const how = fit(at, tableWidth(doc));
        const next = how && change(doc, how);
        if (!next || !how) return;
        expect(doc.diagnosticCount).toBe(0);
        expect(next.tableBytes).toEqual(oracle(doc, how));
        expect(values(next)).toEqual(rowsAfter(values(doc), doc.leadingNoteRows, tableWidth(doc), how));
      }),
      { numRuns: RUNS * 3 },
    );
  });
});
