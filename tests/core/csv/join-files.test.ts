// SPDX-License-Identifier: MIT
// Joining CSV files byte for byte
// (knowledge/domains/csv-preservation-guarantee.md).
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import type { EncodingId } from '../../../src/core/csv/encoding';
import { joinFiles, joinSource, outlineJoin, type JoinSource } from '../../../src/core/csv/join-files';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { filePart, planFileSplit } from '../../../src/core/csv/split-file';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, enc, utf8 } from '../../support/helpers';

const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
const text = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

interface Opened {
  encoding?: EncodingId;
  delimiter?: DelimiterId;
}

function source(
  content: string | Uint8Array,
  { encoding = 'utf-8', delimiter = ',' }: Opened = {},
  name = 'a.csv',
): JoinSource {
  const bytes = typeof content === 'string' ? utf8(content) : content;
  return runAtOnce(joinSource(name, LosslessDocument.fromBytes(bytes, { encoding, delimiter })));
}

function joined(sources: JoinSource[], headerRow = true): Uint8Array {
  const made = runAtOnce(joinFiles(sources, headerRow));
  if (!made) throw new Error('not joined');
  return made.bytes;
}

/** What keeps each of `sources` from being joined. */
const problems = (sources: JoinSource[], headerRow = true): unknown[] =>
  outlineJoin(sources, headerRow).files.map(({ problem }) => problem);

describe('joining CSV files', () => {
  it('keeps the headings once and the bytes of every row', () => {
    const files = [source('id,name\n1, "a" \n"2",b\n'), source('id,name\n3,"x\ny"\n'), source('id,name\n')];
    expect(problems(files)).toEqual([null, null, null]);
    expect(outlineJoin(files, true)).toMatchObject({
      files: [{ rows: 2 }, { rows: 1 }, { rows: 0 }],
      rows: 3,
      mixesLineEndings: false,
    });
    expect(text(joined(files))).toBe('id,name\n1, "a" \n"2",b\n3,"x\ny"\n');
  });

  it('keeps the first row of every file when it holds no headings', () => {
    const files = [source('1,a\n'), source('2,b\n')];
    expect(outlineJoin(files, false).rows).toBe(2);
    expect(text(joined(files, false))).toBe('1,a\n2,b\n');
  });

  it('ends the last row of a file that had no line ending as the files end theirs', () => {
    expect(text(joined([source('id\r\n1'), source('id\r\n2'), source('id\r\n3')]))).toBe('id\r\n1\r\n2\r\n3');
    // The first file has none at all, so the way of the next one is taken.
    expect(text(joined([source('id'), source('id\n2\n')]))).toBe('id\n2\n');
    expect(text(joined([source('id'), source('id')], false))).toBe('id\r\nid');
  });

  it('says when the files end their lines in different ways, and leaves them so', () => {
    const files = [source('id\n1\n'), source('id\r\n2\r\n')];
    expect(outlineJoin(files, true).mixesLineEndings).toBe(true);
    expect(text(joined(files))).toBe('id\n1\n2\r\n');
  });

  it('has the BOM of the first file, and never one in the middle', () => {
    const marked = source(concat(BOM, utf8('id\n2\n')));
    expect(text(joined([source('id\n1\n'), marked]))).toBe('id\n1\n2\n');
    expect(text(joined([marked, source('id\n1\n')]))).toBe('\ufeffid\n2\n1\n');
    expect(text(joined([source('1\n'), source(concat(BOM, utf8('2\n')))], false))).toBe('1\n2\n');
  });

  it('is in the encoding of the first file whose bytes say which', () => {
    const plain = source('id,name\n1,a\n');
    const japanese = source(enc('id,name\n2,東京\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(problems([plain, japanese])).toEqual([null, null]);
    const made = runAtOnce(joinFiles([plain, japanese], true));
    expect(made?.table.encoding).toBe('shift_jis');
    expect([...made!.bytes]).toEqual([...enc('id,name\n1,a\n2,東京\n', 'shift_jis')]);
  });

  it('joins UTF-16 files, which have no way of writing that others share', () => {
    const utf16 = (csv: string): JoinSource =>
      source(enc(`\ufeff${csv}`, 'utf-16le'), { encoding: 'utf-16le' });
    const files = [utf16('id,name\r\n1,東\r\n'), utf16('id,name\r\n2,京\r\n')];
    expect(problems(files)).toEqual([null, null]);
    expect([...joined(files)]).toEqual([...enc('\ufeffid,name\r\n1,東\r\n2,京\r\n', 'utf-16le')]);
    expect(problems([files[0], source('id,name\n1,a\n')])).toEqual([
      null,
      { kind: 'encoding', encoding: 'utf-8', expected: 'utf-16le' },
    ]);
  });
});

describe('what keeps CSV files from being joined', () => {
  const first = source('id,name\n1,東\n');

  it('is another encoding or delimiter', () => {
    const japanese = source(enc('id,name\n2,京\n', 'shift_jis'), { encoding: 'shift_jis' });
    const semicolons = source('id;name\n2;b\n', { delimiter: ';' });
    expect(problems([first, japanese, semicolons])).toEqual([
      null,
      { kind: 'encoding', encoding: 'shift_jis', expected: 'utf-8' },
      { kind: 'delimiter', delimiter: ';', expected: ',' },
    ]);
  });

  it('is a BOM, which says the encoding even where every character is in both', () => {
    const marked = source(concat(BOM, utf8('id,name\n1,a\n')));
    const japanese = source(enc('id,name\n2,京\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(problems([marked, japanese])).toEqual([
      null,
      { kind: 'encoding', encoding: 'shift_jis', expected: 'utf-8' },
    ]);
    expect(problems([japanese, marked])).toEqual([
      null,
      { kind: 'encoding', encoding: 'utf-8', expected: 'shift_jis' },
    ]);
  });

  it('is another number of columns, or another heading', () => {
    const wider = source('id,name,note\n2,b,\n');
    const renamed = source('id,Name\n2,b\n');
    const swapped = source('name,id\nb,2\n');
    expect(problems([first, wider, renamed, swapped])).toEqual([
      null,
      { kind: 'columns', columns: 3, expected: 2 },
      { kind: 'heading', column: 1, heading: 'Name', expected: 'name' },
      { kind: 'heading', column: 0, heading: 'name', expected: 'id' },
    ]);
    // Without headings the first row is a row like any other.
    expect(problems([first, wider, renamed], false)).toEqual([
      null,
      { kind: 'columns', columns: 3, expected: 2 },
      null,
    ]);
  });

  it('is a broken quotation mark, in the first file too', () => {
    const broken = source('id,name\n2,b\n3,"c"d\n');
    expect(problems([broken, first])).toEqual([{ kind: 'quotes', row: 3 }, null]);
    expect(problems([first, broken])).toEqual([null, { kind: 'quotes', row: 3 }]);
  });

  it('is notes above the table, in every file but the first', () => {
    const noted = source('# Made on Monday\n\nid,name\n2,b\n3,c\n');
    expect(problems([noted, first])).toEqual([null, null]);
    expect(problems([first, noted])).toEqual([null, { kind: 'notes', rows: 2 }]);
    expect(outlineJoin([noted, first], true).files.map(({ rows }) => rows)).toEqual([2, 1]);
    expect(text(joined([noted, first]))).toBe('# Made on Monday\n\nid,name\n2,b\n3,c\n1,東\n');
  });

  it('is an encoding whose rows cannot be told apart by their bytes', () => {
    const utf16 = enc('id,name\n2,b\n', 'utf-16le');
    expect(problems([first, source(utf16)])[1]).toEqual({ kind: 'unsafeEncoding', encoding: 'UTF-16' });
  });

  it('is rows that would run together', () => {
    const files = [source('id\r1\r'), source('id\n\n2\n')];
    expect(problems(files)).toEqual([null, null]);
    expect(runAtOnce(joinFiles(files, true))).toBeNull();
  });
});

describe('splitting a file and joining the parts', () => {
  it('gives the file back byte for byte', async () => {
    const field = fc.constantFrom('', 'a', ' b ', '"c"', '"d,e"', '"f\ng"', '"h""i"', '名');
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(field, field), { minLength: 1, maxLength: 15 }),
        fc.constantFrom('\n', '\r\n'),
        fc.integer({ min: 1, max: 6 }),
        fc.boolean(),
        fc.boolean(),
        (rows, ending, size, hasBom, isClosed) => {
          const lines = ['id,name', ...rows.map((fields) => fields.join(','))];
          const csv = lines.join(ending) + (isClosed ? ending : '');
          const bytes = hasBom ? concat(BOM, utf8(csv)) : utf8(csv);
          const { doc } = source(bytes);
          const split = { by: 'rows', rows: size, headerRow: true } as const;
          const parts = runAtOnce(planFileSplit(doc, split, { empty: '', unreadable: '' }))!;
          const files = parts.map((part) => source(runAtOnce(filePart(doc, split, part))!.bytes));
          expect(problems(files).every((problem) => problem === null)).toBe(true);
          expect([...joined(files)]).toEqual([...bytes]);
        },
      ),
      { numRuns: 300 },
    );
  });
});
