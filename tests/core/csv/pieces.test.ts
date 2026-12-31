// SPDX-License-Identifier: MIT
/**
 * A large file is read piece by piece (`pieces.ts`). Wherever the pieces end,
 * the index must be the one of the whole file: what the grid shows, what an
 * edit replaces and what a save writes all go by it.
 */
import * as fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DIAG_STRIDE,
  FIELD_STRIDE,
  RECORD_STRIDE,
  parseCsvIndexJs,
  readDiagnostics,
  type DelimiterId,
} from '../../../src/core/csv/byte-csv-parser';
import { decodesCleanly, encodeText, type EncodingId } from '../../../src/core/csv/encoding';
import { getCsvEngine, initCsvEngine, setCsvEngineForTesting } from '../../../src/core/csv/engine';
import { fieldNode } from '../../../src/core/csv/field-node';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { readAgain, readIndex, type ReplacedParts } from '../../../src/core/csv/pieces';
import { serializeDocument, type SaveOptions } from '../../../src/core/csv/serializer';
import type { TableIndex } from '../../../src/core/csv/table-index';
import { UTF16_BOMS } from '../../../src/core/csv/utf16';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, deleteRows, doc, docInPieces, saved, savedAndRead, utf8 } from '../../support/helpers';

const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);
const MEGABYTE = 1024 * 1024;

/** What stands in a CSV file, whole and broken, so that a piece can end in the middle of each. */
const BITS = [
  ...['a', 'bc', '東', '0012', ' ', '  ', ''],
  ...['"', '""', '"x"', '"a,b"', '"l\nm"', '"r\r\ns"', '"c\rd"', 'x"y', '"z" q'],
  ...[',', ',', ';', '\t', '\n', '\n', '\r\n', '\r\n', '\r'],
];
const bits = (maxLength: number): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...BITS), { maxLength }).map((list) => list.join(''));
const delimiter = fc.constantFrom<DelimiterId>(',', ';', '\t');

/** All that `index` tells. */
function told(index: TableIndex) {
  const records = Array.from({ length: index.recordCount }, (_, record) => index.spanOf(record));
  const problems = index.fieldProblems();
  index.eachOfOtherLength(0, (record, actual) => {
    const expected = index.fieldCount(0);
    problems.push({ row: record + 1, column: 1, type: 'inconsistent-field-count', expected, actual });
  });
  const { lineEndings, hasFinalNewline, bomLength, isClean, columnCount, problemCount } = index;
  return {
    ...{ records, problems, lineEndings, hasFinalNewline, bomLength, isClean, columnCount, problemCount },
    firstFields: records.map((_, record) => index.fieldAt(record, 0)),
    fields: records.flatMap(({ fieldCount }, record) =>
      Array.from({ length: fieldCount }, (_, col) => index.nodeOf(record, col)),
    ),
  };
}

/** What that must be for the table in `bytes`: what the engine tells of all of it at once. */
function whole(bytes: Uint8Array, by: DelimiterId, encoding: EncodingId = 'utf-8'): ReturnType<typeof told> {
  const read = parseCsvIndexJs(bytes, by, encoding === 'utf-8');
  const isClean = decodesCleanly(bytes, encoding);
  const { lineEndings, hasFinalNewline, bomLength } = read;
  const rows = Array.from({ length: read.records.length / RECORD_STRIDE }, (_, i) =>
    Array.from(read.records.subarray(i * RECORD_STRIDE, (i + 1) * RECORD_STRIDE)),
  );
  return {
    records: rows.map(([start, end, termStart, termEnd, , fieldCount]) => {
      return { start, end, termStart, termEnd, fieldCount };
    }),
    firstFields: rows.map((row) => row[4]),
    fields: Array.from({ length: read.fields.length / FIELD_STRIDE }, (_, i) =>
      fieldNode(bytes, 0, read.fields, i, encoding, !isClean),
    ),
    problems: readDiagnostics(read.diagnostics, 0),
    problemCount: read.diagnostics.length / DIAG_STRIDE,
    columnCount: Math.max(0, ...rows.map((row) => row[5])),
    ...{ lineEndings, hasFinalNewline, bomLength, isClean },
  };
}

function inPieces(bytes: Uint8Array, by: DelimiterId, pieceBytes: number, encoding: EncodingId = 'utf-8') {
  return runAtOnce(readIndex(bytes, { delimiter: by, encoding, pieceBytes }));
}

beforeAll(async () => {
  expect(await initCsvEngine()).toBe('wasm');
});

afterEach(() => {
  setCsvEngineForTesting('wasm');
});

describe.each(['js', 'wasm'] as const)('reading in pieces with the %s engine', (engine) => {
  it('tells of the whole file, wherever the pieces end', async () => {
    setCsvEngineForTesting(engine);
    await fc.assert(
      // A piece holds a byte-order mark whole: it is never smaller than one.
      fc.property(
        bits(60),
        delimiter,
        fc.boolean(),
        fc.integer({ min: 3, max: 40 }),
        (csv, by, bom, piece) => {
          const bytes = bom ? concat(BOM, utf8(csv)) : utf8(csv);
          expect(told(inPieces(bytes, by, piece))).toEqual(whole(bytes, by));
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('reads any bytes as the whole file reads', async () => {
    setCsvEngineForTesting(engine);
    await fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 300 }),
        delimiter,
        fc.constantFrom<EncodingId>('utf-8', 'shift_jis', 'euc-jp'),
        fc.integer({ min: 3, max: 99 }),
        (bytes, by, encoding, piece) => {
          expect(told(inPieces(bytes, by, piece, encoding))).toEqual(whole(bytes, by, encoding));
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('where a piece ends', () => {
  it.each([
    ['between a CR and its LF', 'a,b\r\nc,d\r\n', 4],
    ['in a quoted value with line breaks', 'a,"1\n2\n3\n4"\nb,c\n', 5],
    ['in a value longer than several pieces', `a,b\n${'x'.repeat(50)},"${'y\n'.repeat(30)}"\nc,d\n`, 6],
    ['in a quote that nothing closes', `a,b\n"c,d\n${'e,f\n'.repeat(10)}`, 7],
    ['in a character of three bytes', '東京,大阪\n札幌,福岡\n', 4],
    ['right after a line', 'a,b\nc,d\ne,f\n', 4],
    ['before a byte-order mark that is not at the start', 'abc\n\uFEFFd,e\n', 4],
  ])('%s, it changes nothing', (_, csv, piece) => {
    const bytes = utf8(csv);
    expect(told(inPieces(bytes, ',', piece))).toEqual(whole(bytes, ','));
  });

  it('compares the number of fields with the first row of the file, not of the piece', () => {
    const index = inPieces(utf8('title\n1,a\n2,b\n3,c\n4\n5,e\n'), ',', 6);
    expect(index.pieces.length).toBeGreaterThan(2);
    const rows: number[] = [];
    index.eachOfOtherLength(0, (record) => rows.push(record));
    expect(rows).toEqual([1, 2, 3, 5]);
  });

  it('leaves no piece of a few bytes at the end', () => {
    const csv = utf8('ab,c\n'.repeat(8));
    const lengths = (bytes: Uint8Array): number[] =>
      inPieces(bytes, ',', 11).pieces.map((piece) => piece.length);
    expect(lengths(csv)).toEqual([10, 10, 10, 10]);
    expect(lengths(concat(csv, utf8('d\n')))).toEqual([10, 10, 10, 12]);
  });
});

/** Whether two files are the same. `toEqual` takes seconds for the bytes of a large one. */
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** `bytes` with others in place of some: `cuts` says where each place starts and ends, and what is there then. */
function changed(bytes: Uint8Array, cuts: ReadonlyArray<readonly [number, number, string]>) {
  const at = cuts.flatMap(([a, b]) => [a % (bytes.length + 1), b % (bytes.length + 1)]);
  const ranges = Uint32Array.from(at.sort((a, b) => a - b));
  const now = cuts.map(([, , text]) => utf8(text));
  const lengths = Uint32Array.from(now, (part) => part.length);
  const parts: ReplacedParts = { ranges, lengths };
  return { parts, bytes: getCsvEngine().applyReplacements(bytes, ranges, concat(...now), lengths) };
}

const cuts = fc.array(fc.tuple(fc.nat(), fc.nat(), bits(5)), { maxLength: 4 });

describe('reading again what was changed', () => {
  it('tells of the table as it is now, whatever was changed, and of the one before as it was', async () => {
    await fc.assert(
      fc.property(
        bits(80),
        delimiter,
        fc.boolean(),
        fc.integer({ min: 3, max: 30 }),
        fc.array(cuts, { minLength: 1, maxLength: 3 }),
        (csv, by, bom, piece, steps) => {
          const first = bom ? concat(BOM, utf8(csv)) : utf8(csv);
          let index = inPieces(first, by, piece);
          for (const step of steps) {
            const [before, { parts, bytes }] = [index, changed(index.bytes, step)];
            index = runAtOnce(readAgain(before, parts, bytes, piece));
            expect(told(index)).toEqual(whole(bytes, by));
            expect(told(before)).toEqual(whole(before.bytes, by));
          }
        },
      ),
      { numRuns: 1500 },
    );
  });

  it.each([
    ['a quote that nothing closes any more', 'a,b\nc,"d"\ne,f\ng,"h"\n', [8, 9, '']],
    ['a last row that lost its line ending', 'a,b\nc,d\ne,f\n', [11, 12, '']],
    ['a line ending that goes on in the next piece', 'a,b\r\nc,d\r\ne,f\r\n', [4, 5, '']],
    ['a CR in front of an LF', 'a\n\nb\n\nc\n\n', [1, 2, '\r']],
    ['the rows before what is the first one now', '\uFEFFa,b\nc,d\ne,f\n', [0, 7, '']],
    ['the rows before a byte-order mark', 'a,b\n\uFEFFc,d\ne,f\n', [0, 4, '']],
    ['a byte-order mark put in front', 'a,b\nc,d\ne,f\n', [0, 0, '\uFEFF']],
    ['all there was', 'a,b\nc,d\ne,f\n', [0, 12, '']],
    ['nothing in a file without a byte', '', [0, 0, 'a,b']],
  ] as const)('goes by %s', (_, csv, cut) => {
    for (let piece = 3; piece < 14; piece++) {
      const before = inPieces(utf8(csv), ',', piece);
      const { parts, bytes } = changed(before.bytes, [cut]);
      expect(told(runAtOnce(readAgain(before, parts, bytes, piece)))).toEqual(whole(bytes, ','));
    }
  });
});

const edits = fc.array(
  fc.tuple(fc.nat(999), fc.nat(9), fc.constantFrom('', 'x', 'q"q', 'c;d', 'l\nm', 'あい', '😀', ' pad ')),
  { maxLength: 5 },
);
const options = fc.record<SaveOptions>({
  encoding: fc.constantFrom<SaveOptions['encoding']>('keep', 'keep', 'utf-8', 'shift_jis', 'utf-16le'),
  bom: fc.constantFrom<SaveOptions['bom']>('keep', 'add', 'remove'),
  lineEnding: fc.constantFrom<SaveOptions['lineEnding']>('keep', 'keep', 'crlf', 'lf', 'cr'),
});

function edit(table: LosslessDocument, list: ReadonlyArray<readonly [number, number, string]>): void {
  for (const [r, c, value] of list) {
    const row = r % Math.max(table.rowCount, 1);
    table.setValue(row, c % Math.max(table.fieldCount(row), 1), value);
  }
}

describe('what a save wrote', () => {
  it('is known as when the file is opened again, whatever was edited and deleted', async () => {
    const file = fc
      .tuple(bits(80), fc.constantFrom('utf-8', 'bom', 'utf-16le', 'utf-16be'))
      .map(([csv, form]) =>
        form === 'utf-8'
          ? utf8(csv)
          : form === 'bom'
            ? concat(BOM, utf8(csv))
            : concat(UTF16_BOMS[form as 'utf-16le'], encodeText(csv, form as 'utf-16le')),
      );
    let readBack = 0;
    await fc.assert(
      fc.property(
        file,
        fc.integer({ min: 3, max: 30 }),
        edits,
        fc.array(fc.nat(999), { maxLength: 3 }),
        options,
        (bytes, piece, list, rows, how) => {
          const table = docInPieces(bytes, piece);
          edit(table, list);
          const check = table.checkRowDeletion(rows.map((row) => row % Math.max(table.rowCount, 1)));
          if (check.ok) table.deleteRecords(check.records);
          const written = serializeDocument(table, how, true);
          if (!written.ok) throw new Error('not saved');
          if (!written.readBack) return;
          readBack += 1;
          const { encoding, delimiter: by } = table;
          const opened = doc(written.bytes, { encoding, delimiter: by });
          const index = runAtOnce(written.readBack());
          expect(index.bytes).toEqual(opened.tableBytes);
          expect(told(index)).toEqual(told(opened.index));
        },
      ),
      { numRuns: 1000 },
    );
    expect(readBack).toBeGreaterThan(300);
  });
});

describe('a file of several megabytes', () => {
  /** A file of a little more than `megabytes`, whose rows are numbered. */
  function large(megabytes: number): string {
    const rows: string[] = [];
    for (let size = 0, i = 0; size < megabytes * MEGABYTE; i++) {
      rows.push(`${i},"値 ${i}, ${'x'.repeat(i % 90)}\n次の行",${i % 7}\r\n`);
      size += rows[i].length;
    }
    return rows.join('');
  }

  /** How many bytes the engine reads while `work` is done. */
  function bytesRead(work: () => unknown): number {
    const read = vi.spyOn(getCsvEngine(), 'parseIndex');
    try {
      work();
      return read.mock.calls.reduce((sum, [bytes]) => sum + bytes.length, 0);
    } finally {
      read.mockRestore();
    }
  }

  it('is read in pieces, and opens and saves as before', () => {
    const csv = large(9);
    const bytes = utf8(csv);
    const work = readIndex(bytes, { delimiter: ',', encoding: 'utf-8' });
    const steps: number[] = [];
    let step = work.next();
    for (; !step.done; step = work.next()) {
      steps.push(step.value);
    }
    expect(steps.length).toBeGreaterThan(2);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    // It is over with the last piece, and never said to be while there is one left.
    expect(steps[steps.length - 1]).toBeLessThan(1);

    const { records, fields } = parseCsvIndexJs(bytes, ',', true);
    const index = step.value;
    expect(index.recordCount).toBe(records.length / RECORD_STRIDE);
    let wrong = 0;
    for (let record = 0; record < index.recordCount; record++) {
      const [, , , termEnd, firstField, fieldCount] = records.subarray(record * RECORD_STRIDE);
      const { contentStart, contentEnd } = index.nodeOf(record, fieldCount - 1);
      const last = fields.subarray((firstField + fieldCount - 1) * FIELD_STRIDE);
      const isSame = index.spanOf(record).termEnd === termEnd && index.fieldAt(record, 0) === firstField;
      wrong += isSame && contentStart === last[2] && contentEnd === last[3] ? 0 : 1;
    }
    expect(wrong).toBe(0);

    const opened = doc(bytes);
    const last = opened.rowCount - 1;
    expect(opened.getValue(last, 0)).toBe(String(last));
    opened.setValue(last, 2, 'edited');
    const written = new TextDecoder().decode(saved(opened));
    expect(written).toBe(csv.replace(/\d\r\n$/, 'edited\r\n'));
  });

  it('is not read again after a save where the save changed nothing', () => {
    const table = doc(large(9));
    const middle = Math.floor(table.rowCount / 2);
    table.setValue(middle, 2, 'edited');
    let next!: LosslessDocument;
    const again = bytesRead(() => {
      next = savedAndRead(table).after(null).doc;
    });
    expect(again).toBeGreaterThan(0);
    expect(again).toBeLessThan(4 * MEGABYTE);
    expect(sameBytes(next.bytes, saved(table))).toBe(true);
    expect(next.index.pieces.filter((piece) => !table.index.pieces.includes(piece))).toHaveLength(1);
    const values = (from: LosslessDocument): string[] =>
      [0, middle - 1, middle, middle + 1, from.rowCount - 1].map((row) => from.getValue(row, 2));
    expect(values(next)).toEqual(values(table));
    expect(next.isDirty).toBe(false);
    // Nothing was edited since: there is nothing to read.
    expect(bytesRead(() => savedAndRead(next))).toBe(0);
  });

  it('is read once for a save that leaves rows out, though it is checked before it is written', () => {
    const table = doc(large(6));
    deleteRows(table, [1]);
    expect(bytesRead(() => serializeDocument(table))).toBeLessThan(4 * MEGABYTE);
    const written = serializeDocument(table);
    if (!written.ok || !written.readBack) throw new Error('not saved');
    const { readBack } = written;
    expect(bytesRead(() => runAtOnce(readBack()))).toBe(0);
  });
});
