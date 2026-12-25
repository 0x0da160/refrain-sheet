// SPDX-License-Identifier: MIT
// Property-based tests for deleting rows from a plain CSV
// (knowledge/domains/csv-preservation-guarantee.md). The saved bytes are
// checked against `bytesWithoutRecords`, an oracle built from record spans
// alone, for arbitrary bytes and CSV-flavoured text under every supported
// encoding and delimiter.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import type { EncodingId } from '../../../src/core/csv/encoding';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { serializeDocument, type SaveOptions } from '../../../src/core/csv/serializer';
import { bytesWithoutRecords, readRows, utf8 } from '../../support/helpers';

const ENCODINGS: EncodingId[] = ['utf-8', 'shift_jis', 'euc-jp'];
const DELIMITERS: DelimiterId[] = [',', ';', '\t'];
const RUNS = 300;

const csvChar = fc.constantFrom('a', '0', '"', ',', ';', '\t', ' ', '\r', '\n', '\r\n', 'あ', '﻿');
const csvText = fc.array(csvChar, { maxLength: 150 }).map((chars) => utf8(chars.join('')));

/** Arbitrary bytes, weighted towards the bytes that shape a CSV (line endings, quotes, delimiters, BOM). */
const csvishBytes = fc
  .array(fc.oneof(fc.constantFrom(0x0a, 0x0d, 0x22, 0x2c, 0x3b, 0x09, 0x20, 0xef, 0xbb, 0xbf), fc.nat(255)), {
    maxLength: 300,
  })
  .map((values) => Uint8Array.from(values));

/** Short rows, blank ones included, each ended by CR, LF or CRLF, the last one maybe by none. */
const mixedLineEndings = fc
  .tuple(
    fc.array(fc.tuple(fc.constantFrom('', '', 'a', 'b,c', '"q"', ' '), fc.constantFrom('\r', '\n', '\r\n')), {
      minLength: 2,
      maxLength: 12,
    }),
    fc.boolean(),
  )
  .map(([rows, finalNewline]) => {
    const parts = rows.map(([content, ending]) => content + ending);
    if (!finalNewline) parts.push('z');
    return utf8(parts.join(''));
  });

/** A CSV input: CSV-flavoured UTF-8 text, mixed line endings, or arbitrary bytes under any encoding. */
const input = fc.oneof(
  fc.record({
    bytes: mixedLineEndings,
    encoding: fc.constant<EncodingId>('utf-8'),
    delimiter: fc.constant<DelimiterId>(','),
  }),
  fc.record({
    bytes: csvText,
    encoding: fc.constant<EncodingId>('utf-8'),
    delimiter: fc.constantFrom(...DELIMITERS),
  }),
  fc.record({
    bytes: csvishBytes,
    encoding: fc.constantFrom(...ENCODINGS),
    delimiter: fc.constantFrom(...DELIMITERS),
  }),
);

/** Up to six row picks, taken modulo the row count. */
const picks = fc.array(fc.nat(1000), { minLength: 1, maxLength: 6 });

/** The distinct rows `raw` picks out of `rowCount`, never all of them. */
function pick(raw: number[], rowCount: number): number[] {
  return [...new Set(raw.map((r) => r % rowCount))].slice(0, rowCount - 1);
}

function open(bytes: Uint8Array, encoding: EncodingId, delimiter: DelimiterId): LosslessDocument {
  return new LosslessDocument(bytes, { encoding, hasBom: false, delimiter });
}

function save(d: LosslessDocument, options?: SaveOptions): Uint8Array {
  const result = serializeDocument(d, options);
  if (!result.ok) throw new Error('unexpected unrepresentable characters');
  return result.bytes;
}

/**
 * Whether `saved` (a save of `source`, which has no deleted rows, with
 * `options`) reads back with the BOM asked for and the same number of rows
 * and fields in each — what the save's safety net checks when rows are
 * deleted.
 */
function readsBackTheSame(source: LosslessDocument, saved: Uint8Array, options?: SaveOptions): boolean {
  const encoding = !options || options.encoding === 'keep' ? source.encoding : options.encoding;
  const bom = options?.bom ?? 'keep';
  const wantBom = bom === 'remove' ? 0 : bom === 'add' ? 3 : source.bomLength > 0 ? 3 : 0;
  const reread = open(saved, encoding, source.delimiter);
  if (encoding === 'utf-8' && reread.bomLength !== wantBom) return false;
  if (reread.rowCount !== source.rowCount) return false;
  for (let r = 0; r < source.rowCount; r++) {
    if (reread.fieldCount(r) !== source.fieldCount(r)) return false;
  }
  return true;
}

/** Every row's values as they are now, edits included. */
function values(d: LosslessDocument): string[][] {
  return Array.from({ length: d.rowCount }, (_, r) =>
    Array.from({ length: d.fieldCount(r) }, (_, c) => d.getValue(r, c)),
  );
}

function startsWithBom(bytes: Uint8Array): boolean {
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

describe('row deletion properties', () => {
  it('saves exactly the remaining records, and refuses exactly the deletions that would read differently', async () => {
    await fc.assert(
      fc.property(input, picks, ({ bytes, encoding, delimiter }, rawRows) => {
        const d = open(bytes, encoding, delimiter);
        if (d.rowCount < 2) return;
        const rows = pick(rawRows, d.rowCount);
        const check = d.checkRowDeletion(rows);
        const deleted = new Set(rows);
        if (!check.ok) {
          expect(check.reason === 'all-rows').toBe(deleted.size === d.rowCount);
          if (check.reason === 'all-rows') return;
        }
        // What the oracle's bytes read as: the same rows (and no new BOM) or not.
        // A BOM is new only when the first row went: a file that is not read
        // as UTF-8 may start with the bytes of one and keep them.
        const expected = bytesWithoutRecords(open(bytes, encoding, delimiter), deleted);
        const reread = open(expected, encoding, delimiter);
        const kept = open(bytes, encoding, delimiter);
        kept.deleteRecords(Uint32Array.from([...deleted].sort((a, b) => a - b)));
        const same =
          JSON.stringify(readRows(reread)) === JSON.stringify(readRows(kept)) &&
          reread.bomLength === kept.bomLength &&
          !(kept.bomLength === 0 && deleted.has(0) && startsWithBom(expected));
        expect(check.ok).toBe(same);
        if (!check.ok) return;
        expect(Array.from(check.records)).toEqual([...deleted].sort((a, b) => a - b));
        d.deleteRecords(check.records);
        expect(Array.from(save(d))).toEqual(Array.from(expected));
      }),
      { numRuns: RUNS * 4 },
    );
  });

  it('saves the original buffer again after the deletion is undone', async () => {
    await fc.assert(
      fc.property(input, picks, ({ bytes, encoding, delimiter }, rawRows) => {
        const d = open(bytes, encoding, delimiter);
        if (d.rowCount < 2) return;
        const check = d.checkRowDeletion(pick(rawRows, d.rowCount));
        if (!check.ok) return;
        d.deleteRecords(check.records);
        d.restoreRecords(check.records);
        const result = serializeDocument(d);
        expect(result.ok && result.mode).toBe('identity');
        expect(result.ok && result.bytes).toBe(bytes);
      }),
      { numRuns: RUNS },
    );
  });

  it('gives the same bytes whether rows are deleted in one step or two', async () => {
    await fc.assert(
      fc.property(input, picks, picks, ({ bytes, encoding, delimiter }, firstRaw, secondRaw) => {
        const twoSteps = open(bytes, encoding, delimiter);
        if (twoSteps.rowCount < 3) return;
        const first = twoSteps.checkRowDeletion(pick(firstRaw, twoSteps.rowCount));
        if (!first.ok) return;
        twoSteps.deleteRecords(first.records);
        const second = twoSteps.checkRowDeletion(pick(secondRaw, twoSteps.rowCount));
        if (!second.ok) return;
        twoSteps.deleteRecords(second.records);
        const oneStep = open(bytes, encoding, delimiter);
        const all = [...first.records, ...second.records];
        const check = oneStep.checkRowDeletion(all);
        expect(check.ok).toBe(true);
        if (!check.ok) return;
        oneStep.deleteRecords(check.records);
        expect(Array.from(save(twoSteps))).toEqual(Array.from(save(oneStep)));
      }),
      { numRuns: RUNS },
    );
  });

  it('with edits, equals deleting first and then saving the same edits as today', async () => {
    const value = fc.constantFrom('', 'x', 'a b', 'q"q', 'c,d', 'line\nbreak', 'あい', ' pad ');
    await fc.assert(
      fc.property(
        input,
        picks,
        fc.array(fc.tuple(fc.nat(1000), fc.nat(10), value), { maxLength: 6 }),
        ({ bytes, encoding, delimiter }, rawRows, rawEdits) => {
          const d = open(bytes, encoding, delimiter);
          if (d.rowCount < 2) return;
          for (const [r, c, v] of rawEdits) {
            const row = r % d.rowCount;
            if (d.fieldCount(row) > 0) d.setValue(row, c % d.fieldCount(row), v);
          }
          const check = d.checkRowDeletion(pick(rawRows, d.rowCount));
          if (!check.ok) return;
          d.deleteRecords(check.records);
          // Reference: the bytes without the deleted records, opened fresh, with
          // the edits of the remaining rows applied at their new positions.
          const reference = open(
            bytesWithoutRecords(open(bytes, encoding, delimiter), new Set(check.records)),
            encoding,
            delimiter,
          );
          for (const { row, col, value: v } of d.listEdits()) {
            reference.setValue(row, col, v);
          }
          const want = serializeDocument(reference, undefined, true);
          // Never refused: every save reads back as its rows (#880).
          const got = serializeDocument(d, undefined, true);
          expect(got.ok && Array.from(got.bytes)).toEqual(want.ok && Array.from(want.bytes));
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('applies save options to the remaining rows exactly as to a file that never had the deleted ones', async () => {
    const options = fc.record<SaveOptions>({
      encoding: fc.constantFrom<SaveOptions['encoding']>('keep', 'utf-8', 'shift_jis', 'euc-jp'),
      bom: fc.constantFrom<SaveOptions['bom']>('keep', 'add', 'remove'),
      lineEnding: fc.constantFrom<SaveOptions['lineEnding']>('keep', 'crlf', 'lf', 'cr'),
    });
    await fc.assert(
      fc.property(input, picks, options, ({ bytes, encoding, delimiter }, rawRows, opts) => {
        const d = open(bytes, encoding, delimiter);
        if (d.rowCount < 2) return;
        const check = d.checkRowDeletion(pick(rawRows, d.rowCount));
        if (!check.ok) return;
        d.deleteRecords(check.records);
        const reference = open(
          bytesWithoutRecords(open(bytes, encoding, delimiter), new Set(check.records)),
          encoding,
          delimiter,
        );
        const want = serializeDocument(reference, opts, true);
        // Never refused: every save reads back as its rows (#880).
        const got = serializeDocument(d, opts, true);
        expect(got.ok).toBe(want.ok);
        if (got.ok && want.ok) {
          expect(Array.from(got.bytes)).toEqual(Array.from(want.bytes));
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe('saving without deleted rows (#880)', () => {
  const value = fc.constantFrom('', '', 'x', 'q"q', 'c;d', 'line\nbreak', 'あい', '😀', ' pad ');
  const options = fc.record<SaveOptions>({
    encoding: fc.constantFrom<SaveOptions['encoding']>('keep', 'utf-8', 'shift_jis', 'euc-jp'),
    bom: fc.constantFrom<SaveOptions['bom']>('keep', 'add', 'remove'),
    lineEnding: fc.constantFrom<SaveOptions['lineEnding']>('keep', 'crlf', 'lf', 'cr'),
  });

  it('reads back as the same rows, with the BOM asked for, whatever the edits and save options', async () => {
    await fc.assert(
      fc.property(
        input,
        fc.array(fc.tuple(fc.nat(1000), fc.nat(10), value), { maxLength: 6 }),
        options,
        ({ bytes, encoding, delimiter }, rawEdits, opts) => {
          const d = open(bytes, encoding, delimiter);
          for (const [r, c, v] of rawEdits) {
            const row = r % Math.max(d.rowCount, 1);
            if (d.fieldCount(row) > 0) d.setValue(row, c % d.fieldCount(row), v);
          }
          const result = serializeDocument(d, opts, true);
          expect(result.ok).toBe(true);
          if (result.ok) expect(readsBackTheSame(d, result.bytes, opts)).toBe(true);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('keeps every value when saved as it is', async () => {
    await fc.assert(
      fc.property(
        input,
        fc.array(fc.tuple(fc.nat(1000), fc.nat(10), value), { maxLength: 6 }),
        ({ bytes, encoding, delimiter }, rawEdits) => {
          const d = open(bytes, encoding, delimiter);
          for (const [r, c, v] of rawEdits) {
            const row = r % Math.max(d.rowCount, 1);
            if (d.fieldCount(row) > 0) d.setValue(row, c % d.fieldCount(row), v);
          }
          const result = serializeDocument(d, undefined, true);
          if (!result.ok || result.ncrReplacements.length > 0) return;
          expect(values(open(result.bytes, encoding, delimiter))).toEqual(values(d));
        },
      ),
      { numRuns: RUNS },
    );
  });
});
