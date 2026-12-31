// SPDX-License-Identifier: MIT
// Splitting a CSV file into several byte for byte
// (knowledge/domains/csv-preservation-guarantee.md).
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import type { EncodingId } from '../../../src/core/csv/encoding';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import {
  filePart,
  MAX_FILE_PARTS,
  planFileSplit,
  type FilePart,
  type FileSplit,
} from '../../../src/core/csv/split-file';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, enc, utf8 } from '../../support/helpers';

const NAMES = { empty: '(blank)', unreadable: '(unreadable)' };
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
const text = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

function open(
  source: string | Uint8Array,
  encoding: EncodingId = 'utf-8',
  delimiter: DelimiterId = ',',
): LosslessDocument {
  const bytes = typeof source === 'string' ? utf8(source) : source;
  return LosslessDocument.fromBytes(bytes, { encoding, delimiter });
}

function plan(doc: LosslessDocument, split: FileSplit): FilePart[] {
  const parts = runAtOnce(planFileSplit(doc, split, NAMES));
  if (!parts) throw new Error('too many files');
  return parts;
}

/** The bytes of every file that `split` gives. */
function filesOf(doc: LosslessDocument, split: FileSplit): Uint8Array[] {
  return plan(doc, split).map((part) => {
    const made = runAtOnce(filePart(doc, split, part));
    if (!made) throw new Error(`no file for ${part.label}`);
    return made.bytes;
  });
}

const byColumn = (column: number, headerRow = true): FileSplit => ({ by: 'column', column, headerRow });
const byRows = (rows: number, headerRow = true): FileSplit => ({ by: 'rows', rows, headerRow });

describe('splitting a CSV file by a number of rows', () => {
  it('starts every file with the headings and keeps the bytes of the rows', () => {
    const doc = open('id,name\r\n1, "a" \r\n"2",b\n3,"x\r\ny"\r\n4,d\r\n5,e');
    expect(filesOf(doc, byRows(2)).map(text)).toEqual([
      'id,name\r\n1, "a" \r\n"2",b\n',
      'id,name\r\n3,"x\r\ny"\r\n4,d\r\n',
      'id,name\r\n5,e',
    ]);
    expect(plan(doc, byRows(2)).map(({ label, rows }) => [label, rows])).toEqual([
      ['01', 2],
      ['02', 2],
      ['03', 1],
    ]);
  });

  it('counts the first row in when it holds no headings', () => {
    const doc = open('1,a\n2,b\n3,c\n');
    expect(filesOf(doc, byRows(2, false)).map(text)).toEqual(['1,a\n2,b\n', '3,c\n']);
  });

  it('gives every file the BOM and the notes above the table', () => {
    const doc = open(concat(BOM, utf8('# Made on Monday\n\nid,name\n1,a\n2,b\n')));
    expect(doc.leadingNoteRows).toBe(2);
    expect(filesOf(doc, byRows(1)).map(text)).toEqual([
      '\ufeff# Made on Monday\n\nid,name\n1,a\n',
      '\ufeff# Made on Monday\n\nid,name\n2,b\n',
    ]);
  });

  it('numbers the files with as many digits as the last one needs', () => {
    const doc = open(`id\n${'1\n'.repeat(100)}`);
    const labels = plan(doc, byRows(1)).map(({ label }) => label);
    expect([labels[0], labels[98], labels[99]]).toEqual(['001', '099', '100']);
  });

  it('gives no plan for more files than one split may make', () => {
    const doc = open(`id\n${'1\n'.repeat(MAX_FILE_PARTS + 1)}`);
    expect(runAtOnce(planFileSplit(doc, byRows(1), NAMES))).toBeNull();
    expect(plan(doc, byRows(2))).toHaveLength(Math.ceil((MAX_FILE_PARTS + 1) / 2));
  });

  it('gives no file for a table of headings alone', () => {
    expect(plan(open('id,name\n'), byRows(10))).toEqual([]);
    expect(plan(open(''), byRows(10))).toEqual([]);
  });
});

describe('splitting a CSV file by the values of a column', () => {
  it('puts the rows with the same value into one file, in their order', () => {
    const doc = open('id,shop\n1,East\n2,West\n3,East\n4, East\n5,"East"\n');
    const files = filesOf(doc, byColumn(1));
    expect(plan(doc, byColumn(1)).map(({ label, rows }) => [label, rows])).toEqual([
      ['East', 3],
      ['West', 1],
      ['East (2)', 1],
    ]);
    expect(files.map(text)).toEqual([
      'id,shop\n1,East\n3,East\n5,"East"\n',
      'id,shop\n2,West\n',
      'id,shop\n4, East\n',
    ]);
  });

  it('ends a row that had no line ending when another one comes after it', () => {
    const doc = open('id,shop\r\n1,b\r\n2,a\r\n3,b\r\n4,a');
    expect(filesOf(doc, byColumn(1)).map(text)).toEqual([
      'id,shop\r\n1,b\r\n3,b\r\n',
      'id,shop\r\n2,a\r\n4,a',
    ]);
    const headingsAlone = open('id\n');
    expect(filesOf(headingsAlone, byColumn(0, false)).map(text)).toEqual(['id\n']);
  });

  it('gives rows without a value, and with one that cannot be read, files of their own', () => {
    const doc = open(concat(utf8('id,shop\n1,\n2\n3,'), new Uint8Array([0xff]), utf8('\n4,\n')));
    expect(plan(doc, byColumn(1)).map(({ label, rows }) => [label, rows])).toEqual([
      ['(blank)', 3],
      ['(unreadable)', 1],
    ]);
    const [, unreadable] = filesOf(doc, byColumn(1));
    expect([...unreadable.slice(-4)]).toEqual([0x33, 0x2c, 0xff, 0x0a]);
  });

  it('names files so that every system can write them, and tells the names apart', () => {
    const values = ['a/b', 'a:b', 'A_B', '  spaced  out ', '東京', '..', '\u0001', 'あ'.repeat(60)];
    const doc = open(`shop\n${values.map((value) => `"${value}"\n`).join('')}`);
    expect(plan(doc, byColumn(0)).map(({ label }) => label)).toEqual([
      'a_b',
      'a_b (2)',
      'A_B (3)',
      'spaced out',
      '東京',
      '..',
      '_',
      'あ'.repeat(50),
    ]);
  });

  it('never cuts a character in two when a name is long', () => {
    const doc = open(`shop\n${'😀'.repeat(51)}\n`);
    expect(plan(doc, byColumn(0))[0].label).toBe('😀'.repeat(50));
  });

  it('gives no plan for a column with more values than one split may make files', () => {
    const rows = Array.from({ length: MAX_FILE_PARTS + 1 }, (_, n) => `${n}\n`);
    expect(runAtOnce(planFileSplit(open(`id\n${rows.join('')}`), byColumn(0), NAMES))).toBeNull();
    expect(plan(open(`id\n${rows.slice(1).join('')}`), byColumn(0))).toHaveLength(MAX_FILE_PARTS);
  });
});

describe('the files of a split', () => {
  it.each<[EncodingId, string]>([
    ['shift_jis', '店,数\r\n東京,1\r\n大阪,2\r\n東京,3\r\n'],
    ['euc-jp', '店,数\n東京,1\n大阪,2\n東京,3\n'],
    ['utf-16le', '店,数\r\n東京,1\r\n大阪,2\r\n東京,3\r\n'],
    ['utf-16be', '店,数\r\n東京,1\r\n大阪,2\r\n東京,3\r\n'],
  ])('are in the encoding of the whole one: %s', (encoding, csv) => {
    const doc = open(enc(csv, encoding), encoding);
    const nl = csv.includes('\r\n') ? '\r\n' : '\n';
    expect(filesOf(doc, byColumn(0)).map((bytes) => [...bytes])).toEqual([
      [...enc(`店,数${nl}東京,1${nl}東京,3${nl}`, encoding)],
      [...enc(`店,数${nl}大阪,2${nl}`, encoding)],
    ]);
  });

  it('are never made when a row would end elsewhere in them', () => {
    // A row that ends in a lone CR and one that is only an LF would become one row with a CR LF.
    const doc = open('a\r\rb\n\n');
    const split = byColumn(0, false);
    expect(plan(doc, split).map(({ label, rows }) => [label, rows])).toEqual([
      ['a', 1],
      ['(blank)', 2],
      ['b', 1],
    ]);
    const made = plan(doc, split).map((part) => runAtOnce(filePart(doc, split, part)));
    expect(made.map((file) => file && text(file.bytes))).toEqual(['a\r', null, 'b\n']);
  });

  it('hold every row once, whatever is in the file', async () => {
    const field = fc.oneof(
      fc.constantFrom('', 'a', 'b', ' a', '"a"', '"a,b"', '"x\ny"', '"q""q"', 'q"', '東'),
      fc.string({ unit: fc.constantFrom('a', ' ', '"', '名'), maxLength: 3 }),
    );
    const row = fc.tuple(
      fc.array(field, { minLength: 1, maxLength: 3 }),
      fc.constantFrom('\n', '\r\n', '\r'),
    );
    await fc.assert(
      fc.property(
        fc.array(row, { minLength: 1, maxLength: 12 }),
        fc.boolean(),
        fc.boolean(),
        fc.oneof(
          fc.record({ by: fc.constant('rows' as const), rows: fc.integer({ min: 1, max: 5 }) }),
          fc.record({ by: fc.constant('column' as const), column: fc.integer({ min: 0, max: 2 }) }),
        ),
        (rows, headerRow, endsOpen, how) => {
          const joined = rows.map(([fields, ending]) => fields.join(',') + ending).join('');
          const doc = open(endsOpen ? joined.replace(/[\r\n]+$/, '') : joined);
          const split = { ...how, headerRow };
          const head = doc.leadingNoteRows + (headerRow ? 1 : 0);
          const parts = plan(doc, split);
          const taken = parts.flatMap(({ runs, rows: count }) => {
            const of: number[] = [];
            for (let n = 0; n < runs.length; n += 2) {
              for (let r = runs[n]; r < runs[n + 1]; r++) of.push(r);
            }
            expect(of).toHaveLength(count);
            return of;
          });
          const all = Array.from({ length: Math.max(0, doc.rowCount - head) }, (_, n) => n + head);
          expect([...taken].sort((a, b) => a - b)).toEqual(all);
          for (const part of parts) {
            const made = runAtOnce(filePart(doc, split, part));
            if (!made) continue; // refused, never written wrong
            const read = open(made.bytes);
            expect(read.rowCount).toBe(head + part.rows);
            const source = [...Array(head).keys()];
            for (let n = 0; n < part.runs.length; n += 2) {
              for (let r = part.runs[n]; r < part.runs[n + 1]; r++) source.push(r);
            }
            source.forEach((from, to) => {
              const [was, is] = [doc.index.spanOf(from), read.index.spanOf(to)];
              expect(is.fieldCount).toBe(was.fieldCount);
              expect(text(read.tableBytes.subarray(is.start, is.termStart))).toBe(
                text(doc.tableBytes.subarray(was.start, was.termStart)),
              );
            });
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
