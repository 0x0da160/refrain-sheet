// SPDX-License-Identifier: MIT
// Property-based tests for deleting rows from a plain CSV
// (docs/proposals/csv-row-deletion.md, "Test approach"). The saved bytes are
// checked against `bytesWithoutRecords`, an oracle built from record spans
// alone, for arbitrary bytes and CSV-flavoured text under every supported
// encoding and delimiter.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../src/core/csv/byte-csv-parser';
import type { EncodingId } from '../../src/core/csv/encoding';
import { LosslessDocument } from '../../src/core/csv/lossless-document';
import { serializeDocument, type SaveOptions } from '../../src/core/csv/serializer';
import { bytesWithoutRecords, readRows, utf8 } from '../helpers';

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

function startsWithBom(bytes: Uint8Array): boolean {
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

describe('row deletion properties', () => {
  it('saves exactly the remaining records, and refuses exactly the deletions that would read differently', () => {
    fc.assert(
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
        const expected = bytesWithoutRecords(open(bytes, encoding, delimiter), deleted);
        const reread = open(expected, encoding, delimiter);
        const kept = open(bytes, encoding, delimiter);
        kept.deleteRecords(Uint32Array.from([...deleted].sort((a, b) => a - b)));
        const same =
          JSON.stringify(readRows(reread)) === JSON.stringify(readRows(kept)) &&
          reread.bomLength === kept.bomLength &&
          !(kept.bomLength === 0 && startsWithBom(expected));
        expect(check.ok).toBe(same);
        if (!check.ok) return;
        expect(Array.from(check.records)).toEqual([...deleted].sort((a, b) => a - b));
        d.deleteRecords(check.records);
        expect(Array.from(save(d))).toEqual(Array.from(expected));
      }),
      { numRuns: RUNS * 4 },
    );
  });

  it('saves the original buffer again after the deletion is undone', () => {
    fc.assert(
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

  it('gives the same bytes whether rows are deleted in one step or two', () => {
    fc.assert(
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

  it('with edits, equals deleting first and then saving the same edits as today', () => {
    const value = fc.constantFrom('', 'x', 'a b', 'q"q', 'c,d', 'line\nbreak', 'あい', ' pad ');
    fc.assert(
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
          let got: ReturnType<typeof serializeDocument>;
          try {
            got = serializeDocument(d, undefined, true);
          } catch {
            // Refused only when the edits alone already make the saved file
            // read back differently (an emptied row after a bare CR joins the
            // two line endings) — a save without deleted rows does not check.
            expect(want.ok && readsBackTheSame(reference, want.bytes)).toBe(false);
            return;
          }
          expect(got.ok && Array.from(got.bytes)).toEqual(want.ok && Array.from(want.bytes));
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('applies save options to the remaining rows exactly as to a file that never had the deleted ones', () => {
    const options = fc.record<SaveOptions>({
      encoding: fc.constantFrom<SaveOptions['encoding']>('keep', 'utf-8', 'shift_jis', 'euc-jp'),
      bom: fc.constantFrom<SaveOptions['bom']>('keep', 'add', 'remove'),
      lineEnding: fc.constantFrom<SaveOptions['lineEnding']>('keep', 'crlf', 'lf', 'cr'),
    });
    fc.assert(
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
        let got: ReturnType<typeof serializeDocument>;
        try {
          got = serializeDocument(d, opts, true);
        } catch {
          // Refused only when the same save of a file without those rows
          // already reads back differently: a numeric character reference
          // (`&#65533;`) written into an unquoted field holds a `;`, the
          // delimiter of a semicolon-separated file; or removing the BOM
          // uncovers BOM bytes at the start of the first field.
          expect(want.ok && readsBackTheSame(reference, want.bytes, opts)).toBe(false);
          return;
        }
        expect(got.ok).toBe(want.ok);
        if (got.ok && want.ok) {
          expect(Array.from(got.bytes)).toEqual(Array.from(want.bytes));
        }
      }),
      { numRuns: RUNS },
    );
  });
});
