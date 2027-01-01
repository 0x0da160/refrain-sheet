// SPDX-License-Identifier: MIT
// Adding rows to a CSV file where it stands
// (knowledge/domains/csv-preservation-guarantee.md): the new rows are
// written as the ones beside them, and no other byte changes.
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { EncodingId } from '../../../src/core/csv/encoding';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { makeRowsReady, type RowInsertion } from '../../../src/core/csv/row-insertion';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, doc, docInPieces, enc, saved, utf8 } from '../../support/helpers';

beforeAll(initCsvEngine);

/** `before` with the rows added, or null where they cannot be. */
function add(before: LosslessDocument, insertion: RowInsertion): LosslessDocument | null {
  const ready = runAtOnce(makeRowsReady(before, insertion));
  ready?.doc.restoreRecords(ready.records);
  return ready?.doc ?? null;
}

/** What a save writes after rows were added. */
function bytesAfter(before: LosslessDocument, insertion: RowInsertion): Uint8Array {
  const after = add(before, insertion);
  expect(after).not.toBeNull();
  return saved(after!);
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const written = (source: string, at: number, count = 1, values?: RowInsertion['values']): string =>
  text(bytesAfter(doc(source), { at, count, values }));

describe('the bytes of a row that is added', () => {
  it.each([
    ['in the middle', 'a,b\n1,2\n3,4\n', 2, 'a,b\n1,2\n,\n3,4\n'],
    ['at the top', 'a,b\n1,2\n', 0, ',\na,b\n1,2\n'],
    ['at the end', 'a,b\n1,2\n', 2, 'a,b\n1,2\n,\n'],
    ['below a last row without a line ending', 'a,b\r\n1,2', 2, 'a,b\r\n1,2\r\n,'],
    ['above a last row without a line ending', 'a,b\r\n1,2', 1, 'a,b\r\n,\r\n1,2'],
    ['to one line without a line ending', 'a,b', 1, 'a,b\n,'],
    ['with semicolons', 'a;b;c\n1;2;3\n', 2, 'a;b;c\n1;2;3\n;;\n'],
    ['with tabs', 'a\tb\n1\t2\n', 1, 'a\tb\n\t\n1\t2\n'],
    ['of one column, an empty line', 'a\n1\n', 1, 'a\n\n1\n'],
    ['of one column, as the last one of a file without a line ending at its end', 'a\n1', 2, 'a\n1\n""'],
  ])('%s', (_where, source, at, expected) => {
    expect(written(source, at)).toBe(expected);
  });

  it('stand between quotes where the row above does', () => {
    const source = '"id","name",n\n"1","Ann",5\n"2",Bob,6\n';
    expect(written(source, 2)).toBe('"id","name",n\n"1","Ann",5\n"","",\n"2",Bob,6\n');
    expect(written(source, 3)).toBe('"id","name",n\n"1","Ann",5\n"2",Bob,6\n"",,\n');
    // The heading row is no example where there are others.
    expect(written('"id","n"\n1,2\n', 1)).toBe('"id","n"\n,\n1,2\n');
    expect(written('"id","n"\n', 1)).toBe('"id","n"\n"",""\n');
  });

  it('have the line ending of the row above, also in a file that mixes them', () => {
    expect(written('a,b\r\n1,2\n3,4\r\n', 2)).toBe('a,b\r\n1,2\n,\n3,4\r\n');
    expect(written('a,b\r\n1,2\n3,4\r\n', 3)).toBe('a,b\r\n1,2\n3,4\r\n,\r\n');
    expect(written('a,b\r1,2\r', 1)).toBe('a,b\r,\r1,2\r');
    expect(written('a,b\r\n1,2', 2, 2)).toBe('a,b\r\n1,2\r\n,\r\n,');
  });

  it('hold the values they are given, between quotes where they need them', () => {
    const rows = [['x', 'say "hi"'], ['1,5'], ['', 'two\nlines', 'past the last column']];
    expect(written('a,b\n"1",2\n', 2, 3, (n) => rows[n])).toBe(
      'a,b\n"1",2\n"x","say ""hi"""\n"1,5",\n"","two\nlines"\n',
    );
  });

  it('have as many fields as the heading row, not as a row that is too short or too long', () => {
    expect(written('a,b,c\n1,2,3\n"4"\n5,6,7,8\n', 3)).toBe('a,b,c\n1,2,3\n"4"\n,,\n5,6,7,8\n');
  });

  it('are one field among the notes above a table', () => {
    const source = '# Sales report\n# May\na,b\n1,2\n3,4\n';
    const before = doc(source);
    expect(before.leadingNoteRows).toBe(2);
    expect(text(bytesAfter(before, { at: 1, count: 1 }))).toBe('# Sales report\n\n# May\na,b\n1,2\n3,4\n');
    const after = add(before, { at: 3, count: 1 })!;
    expect(text(saved(after))).toBe('# Sales report\n# May\na,b\n,\n1,2\n3,4\n');
    expect([after.leadingNoteRows, after.rowCount, after.columnCount]).toEqual([2, 6, 2]);
  });

  it.each<[string, EncodingId, string]>([
    ['UTF-8 with a BOM', 'utf-8', '\ufeff名前,値\r\n山田,1\r\n'],
    ['Shift_JIS', 'shift_jis', '名前,表\r\n山田,1\r\n'],
    ['EUC-JP', 'euc-jp', '名前,値\n山田,1\n'],
    ['UTF-16LE with a BOM', 'utf-16le', '\ufeff名前\t値\r\n山田\t1\r\n'],
    ['UTF-16BE with a BOM', 'utf-16be', '\ufeff名前\t値\r\n山田\t1\r\n'],
  ])('are in the encoding of the file: %s', (_name, encoding, source) => {
    const before = doc(enc(source, encoding), { encoding });
    const delimiter = source.includes('\t') ? '\t' : ',';
    const ending = source.includes('\r\n') ? '\r\n' : '\n';
    const values = (): string[] => ['追加', '2'];
    const expected = enc(`${source}追加${delimiter}2${ending}`, encoding);
    expect(bytesAfter(before, { at: 2, count: 1, values })).toEqual(expected);
  });

  it('leave a value the encoding cannot hold to the save, which asks about it', () => {
    const before = doc(enc('名前,値\r\n山田,1\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    const after = add(before, { at: 1, count: 1, values: () => ['𩸽', '2'] })!;
    expect([after.getValue(1, 0), after.getValue(1, 1)]).toEqual(['𩸽', '2']);
    expect([after.isEdited(1, 0), after.isEdited(1, 1), after.editCount]).toEqual([true, false, 1]);
  });
});

describe('where rows cannot be added', () => {
  it('after a quote that nothing closes, as they would be part of that field', () => {
    const before = doc('a,b\n1,"2\n');
    expect(add(before, { at: 2, count: 1 })).toBeNull();
    expect(written('a,b\n1,"2\n', 1)).toBe('a,b\n,""\n1,"2\n');
  });

  it('in JSON Lines, whose columns are the keys of each line', () => {
    const read = LosslessDocument.fromRecords(utf8('{"a":1}\n'), 'jsonl');
    expect(read.ok && add(read.doc, { at: 1, count: 1 })).toBeNull();
  });

  it('in a table without a row, past its end, and when there are none to add', () => {
    expect(add(doc(''), { at: 0, count: 1 })).toBeNull();
    expect(add(doc('a\n'), { at: 2, count: 1 })).toBeNull();
    expect(add(doc('a\n'), { at: 1, count: 0 })).toBeNull();
  });
});

describe('a table with rows added', () => {
  const SOURCE = '"id","name"\r\n"1","Ann"\r\n"2","Bob"\r\n"3","Cy"';

  it('leaves the document they are added to as it was', () => {
    const before = doc(SOURCE);
    add(before, { at: 2, count: 1 });
    expect([before.rowCount, before.isDirty, text(saved(before))]).toEqual([4, false, SOURCE]);
  });

  it('counts them as rows its file does not have, and is the file again when they are deleted', () => {
    const after = add(doc(SOURCE), { at: 4, count: 2 })!;
    expect([after.rowCount, after.addedRowCount, after.isDirty]).toEqual([6, 2, true]);
    expect(after.listAddedRows()).toEqual([4, 5]);
    after.deleteRecords(after.addedRecords());
    expect([after.rowCount, after.addedRowCount, after.isDirty]).toEqual([4, 0, false]);
    expect(text(saved(after))).toBe(SOURCE);
  });

  it('keeps the edits and the deleted rows on both sides, with their own bytes', () => {
    const before = doc('a,b\n1, 2\n3,4\n5,6\n7,8\n');
    before.setValue(1, 0, 'x');
    before.setValue(4, 1, 'y');
    before.deleteRecords(Uint32Array.of(2));
    const after = add(before, { at: 2, count: 1 })!;
    expect(text(saved(after))).toBe('a,b\nx, 2\n,\n5,6\n7,y\n');
    expect([after.editCount, after.deletedRowCount, after.addedRowCount]).toEqual([2, 1, 1]);
    after.restoreRecords(after.deletedRecords());
    expect(text(saved(after))).toBe('a,b\nx, 2\n3,4\n,\n5,6\n7,y\n');
  });

  it('goes on with columns that were added before', () => {
    const before = doc('a,b\n1,2\n');
    const wider = add(before, { at: 2, count: 1 })!;
    wider.setValue(2, 0, 'new');
    expect(text(saved(wider))).toBe('a,b\n1,2\nnew,\n');
  });

  it('is the same whether the table was read at once or in pieces', () => {
    const rows = Array.from({ length: 400 }, (_, r) => `${r},"name ${r}",x`).join('\n');
    for (const at of [0, 1, 199, 400]) {
      const insertion = { at, count: 3 };
      const inPieces = add(docInPieces(rows, 64), insertion)!;
      const atOnce = add(doc(rows), insertion)!;
      expect(text(saved(inPieces))).toBe(text(saved(atOnce)));
      expect(inPieces.getValue(at + 3, 1)).toBe(doc(rows).getValue(at, 1) ?? '');
    }
  });
});

describe('any table', () => {
  const cell = fc.constantFrom(
    '',
    'a',
    '1',
    ' x ',
    '"q"',
    '"a,b"',
    '"two\nlines"',
    '""',
    '"say ""hi"""',
    '東京',
  );
  const table = fc.record({
    width: fc.integer({ min: 1, max: 4 }),
    rows: fc.array(fc.array(cell, { minLength: 4, maxLength: 4 }), { minLength: 1, maxLength: 7 }),
    endings: fc.array(fc.constantFrom('\n', '\r\n'), { minLength: 7, maxLength: 7 }),
    isOpenEnded: fc.boolean(),
    hasBom: fc.boolean(),
  });
  const given = fc.array(fc.constantFrom('', 'x', 'a,b', 'say "hi"', 'two\r\nlines', ' '), {
    minLength: 4,
    maxLength: 4,
  });

  it('keeps every byte beside the added rows, holds what they were given, and can be taken back', async () => {
    await fc.assert(
      fc.property(
        table,
        fc.nat(),
        fc.integer({ min: 1, max: 3 }),
        given,
        ({ width, rows, endings, isOpenEnded, hasBom }, where, count, row) => {
          const lines = rows.map((cells, r) => {
            const isLast = r === rows.length - 1;
            // An empty last line without an ending would be no row.
            const body = cells.slice(0, width).join(',') || (isLast ? 'z' : '');
            return body + (isLast && isOpenEnded ? '' : endings[r]);
          });
          const source = concat(
            hasBom ? Uint8Array.of(0xef, 0xbb, 0xbf) : new Uint8Array(),
            utf8(lines.join('')),
          );
          const before = doc(source, { delimiter: ',', encoding: 'utf-8' });
          fc.pre(before.rowCount === rows.length);
          const at = where % (rows.length + 1);
          const after = add(before, { at, count, values: () => row });
          expect(after).not.toBeNull();
          const bytes = saved(after!);

          // Every line of the file is there as it was, in its place.
          const read = doc(bytes, { delimiter: ',', encoding: 'utf-8' });
          expect(read.rowCount).toBe(rows.length + count);
          const start = utf8(lines.slice(0, at).join('')).length + (hasBom ? 3 : 0);
          expect(bytes.subarray(0, start)).toEqual(source.subarray(0, start));
          const rest = source.subarray(start);
          expect(rest.length === 0 || bytes.subarray(bytes.length - rest.length)).toEqual(
            rest.length === 0 || rest,
          );

          const fields = after!.fieldCount(at);
          for (let n = 0; n < count; n++) {
            expect(Array.from({ length: fields }, (_, col) => read.getValue(at + n, col))).toEqual(
              row.slice(0, fields),
            );
          }
          after!.deleteRecords(after!.addedRecords());
          expect([saved(after!), after!.isDirty]).toEqual([source, false]);
        },
      ),
      { numRuns: 300 },
    );
  });
});
