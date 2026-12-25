// SPDX-License-Identifier: MIT
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectDelimiterJs, parseCsvIndexJs, type DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import {
  countLiteralJs,
  decodeEmbeddedWasm,
  getCsvEngine,
  initCsvEngine,
  planReplacementsJs,
  setCsvEngineForTesting,
  statsAggregateJs,
} from '../../../src/core/csv/engine';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { serializeDocument } from '../../../src/core/csv/serializer';
import { WASM_BASE64, WASM_BYTE_LENGTH } from '../../../src/generated/wasm-payload';
import { utf8 } from '../../support/helpers';

/**
 * The embedded-WASM engine: local instantiation from the Base64 payload
 * (never fetched from anywhere) and byte-exact parity with the JS fallback
 * across parsing, validation, sniffing, indexing, and serialization
 * planning.
 */

const originalFetch = globalThis.fetch;

beforeAll(async () => {
  // Prove no fetch happens during instantiation: any network/file fetch throws.
  globalThis.fetch = (() => {
    throw new Error('fetch must never be called: the WASM binary is embedded');
  }) as unknown as typeof fetch;
  const engine = await initCsvEngine();
  expect(engine).toBe('wasm');
  setCsvEngineForTesting('wasm');
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  setCsvEngineForTesting('js');
});

describe('embedded WASM payload', () => {
  it('decodes locally to the exact binary with the WebAssembly magic number', () => {
    const bytes = decodeEmbeddedWasm(WASM_BASE64);
    expect(bytes.length).toBe(WASM_BYTE_LENGTH);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x00, 0x61, 0x73, 0x6d]);
  });

  it('instantiates without any external .wasm asset (fetch is poisoned)', () => {
    expect(getCsvEngine().name).toBe('wasm');
  });
});

function expectSameIndex(bytes: Uint8Array, delimiter: DelimiterId, treatBom: boolean): void {
  const wasm = getCsvEngine().parseIndex(bytes, delimiter, treatBom);
  const js = parseCsvIndexJs(bytes, delimiter, treatBom);
  expect(Array.from(wasm.records)).toEqual(Array.from(js.records));
  expect(Array.from(wasm.fields)).toEqual(Array.from(js.fields));
  expect(Array.from(wasm.diagnostics)).toEqual(Array.from(js.diagnostics));
  expect(wasm.lineEndings).toEqual(js.lineEndings);
  expect(wasm.hasFinalNewline).toBe(js.hasFinalNewline);
  expect(wasm.bomLength).toBe(js.bomLength);
}

describe('WASM/JS engine parity', () => {
  const corpus = [
    '',
    'a',
    'a,b,c\n1,2,3\n',
    'a;b;c\r\n1;2;3',
    '\tx\t"q"\t\n',
    '"quoted,comma","esc""quote"\n',
    ' leading , trailing ,"  spaced  " \n',
    'a,"unclosed\nrest,of,file',
    '"v"junk,b\n',
    'bare"quote,x\n',
    'a,b\n1\n2,3,4\n',
    'a,b,\n',
    'a,b,',
    '\r\n\r\n\n\r',
    '﻿a,b\n1,2\n',
    '"",""\n',
    ',,,\n,,,\n',
  ];

  it('produces identical indexes on the corpus (all delimiters)', () => {
    for (const text of corpus) {
      for (const delimiter of [',', ';', '\t'] as DelimiterId[]) {
        expectSameIndex(utf8(text), delimiter, true);
        expectSameIndex(utf8(text), delimiter, false);
      }
    }
  });

  it('produces identical indexes on fuzzed arbitrary bytes', async () => {
    await fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 300 }),
        fc.constantFrom<DelimiterId>(',', ';', '\t'),
        (bytes, delimiter) => {
          expectSameIndex(bytes, delimiter, true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('sniffs the same delimiter', () => {
    const samples = ['a,b\n', 'a;b;c\n1;2;3\n', 'a\tb\n', '"a;b",c\n', 'plain', ''];
    for (const s of samples) {
      expect(getCsvEngine().sniffDelimiter(utf8(s))).toBe(detectDelimiterJs(utf8(s)));
    }
  });

  it('plans and applies replacements identically', async () => {
    await fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 0, maxLength: 120 }),
        fc.array(
          fc.record({
            start: fc.nat(120),
            len: fc.nat(10),
            payload: fc.uint8Array({ maxLength: 8 }),
          }),
          { maxLength: 5 },
        ),
        (bytes, rawEdits) => {
          // Build non-overlapping, in-bounds ranges.
          const edits = rawEdits
            .map((e) => ({
              start: Math.min(e.start, bytes.length),
              end: Math.min(e.start + e.len, bytes.length),
              payload: e.payload,
            }))
            .sort((a, b) => a.start - b.start);
          let prev = 0;
          const clean: typeof edits = [];
          for (const e of edits) {
            if (e.start >= prev) {
              clean.push(e);
              prev = e.end;
            }
          }
          const ranges = new Uint32Array(clean.length * 2);
          const lens = new Uint32Array(clean.length);
          let total = 0;
          clean.forEach((e, i) => {
            ranges[i * 2] = e.start;
            ranges[i * 2 + 1] = e.end;
            lens[i] = e.payload.length;
            total += e.payload.length;
          });
          const payload = new Uint8Array(total);
          let off = 0;
          for (const e of clean) {
            payload.set(e.payload, off);
            off += e.payload.length;
          }
          const engine = getCsvEngine();
          const viaWasm = engine.applyReplacements(bytes, ranges, payload, lens);
          const planWasm = engine.planReplacements(bytes.length, ranges, lens);
          const planJs = planReplacementsJs(bytes.length, ranges, lens);
          expect(Array.from(planWasm)).toEqual(Array.from(planJs));
          // Reference result computed naively.
          const expected: number[] = [];
          let src = 0;
          for (const e of clean) {
            expected.push(...bytes.subarray(src, e.start), ...e.payload);
            src = e.end;
          }
          expected.push(...bytes.subarray(src));
          expect(Array.from(viaWasm)).toEqual(expected);
        },
      ),
      { numRuns: 200 },
    );
  });

  /** True when `fn` throws (the WASM planner throws a string, the JS one an Error). */
  function throws(fn: () => unknown): boolean {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  }

  it('rejects overlapping ranges in both engines, and plans the rest identically', async () => {
    await fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 0, maxLength: 60 }),
        fc.array(fc.record({ start: fc.nat(60), len: fc.nat(8), payload: fc.uint8Array({ maxLength: 4 }) }), {
          maxLength: 5,
        }),
        (bytes, rawEdits) => {
          const edits = rawEdits.map((e) => ({
            start: Math.min(e.start, bytes.length),
            end: Math.min(e.start + e.len, bytes.length),
            payload: e.payload,
          }));
          const ranges = Uint32Array.from(edits.flatMap((e) => [e.start, e.end]));
          const lens = Uint32Array.from(edits.map((e) => e.payload.length));
          const payload = Uint8Array.from(edits.flatMap((e) => Array.from(e.payload)));
          // Reference: in (start, end) order, each range starts at or after the previous end.
          const ordered = edits
            .map((e, i) => ({ ...e, i }))
            .sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
          let prev = 0;
          let overlaps = false;
          for (const e of ordered) {
            overlaps ||= e.start < prev;
            prev = e.end;
          }
          const engine = getCsvEngine();
          expect(throws(() => engine.planReplacements(bytes.length, ranges, lens))).toBe(overlaps);
          expect(throws(() => engine.applyReplacements(bytes, ranges, payload, lens))).toBe(overlaps);
          expect(throws(() => planReplacementsJs(bytes.length, ranges, lens))).toBe(overlaps);
          if (overlaps) {
            return;
          }
          expect(Array.from(engine.planReplacements(bytes.length, ranges, lens))).toEqual(
            Array.from(planReplacementsJs(bytes.length, ranges, lens)),
          );
          const expected: number[] = [];
          let src = 0;
          for (const e of ordered) {
            expected.push(...bytes.subarray(src, e.start), ...e.payload);
            src = e.end;
          }
          expected.push(...bytes.subarray(src));
          expect(Array.from(engine.applyReplacements(bytes, ranges, payload, lens))).toEqual(expected);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('never copies bytes back from inside a replaced range', () => {
    // A deletion 10..20 with an edit 12..15 inside it used to bring bytes
    // 15..20 back into the output; now both engines refuse the plan.
    const bytes = utf8('0123456789ABCDEFGHIJKLMNOP');
    const ranges = Uint32Array.from([10, 20, 12, 15]);
    const lens = Uint32Array.from([0, 2]);
    expect(throws(() => getCsvEngine().applyReplacements(bytes, ranges, utf8('xx'), lens))).toBe(true);
    expect(throws(() => planReplacementsJs(bytes.length, ranges, lens))).toBe(true);
  });

  it('applies an insertion before a range that starts at the same offset', () => {
    // Deleting 0..5 and inserting at 0, given deletion first, used to undo
    // the deletion. Both engines now insert first, then delete.
    const bytes = utf8('01234567');
    const ranges = Uint32Array.from([0, 5, 0, 0]);
    const lens = Uint32Array.from([0, 3]);
    const out = getCsvEngine().applyReplacements(bytes, ranges, utf8('BOM'), lens);
    expect(new TextDecoder().decode(out)).toBe('BOM567');
    expect(Array.from(planReplacementsJs(bytes.length, ranges, lens))).toEqual(
      Array.from(getCsvEngine().planReplacements(bytes.length, ranges, lens)),
    );
  });

  it('saves a CSV with deleted rows to the same bytes in both engines', async () => {
    const csvChar = fc.constantFrom('a', '"', ',', ' ', '\r', '\n', '\r\n', 'あ', '﻿');
    await fc.assert(
      fc.property(
        fc.array(csvChar, { maxLength: 120 }).map((chars) => utf8(chars.join(''))),
        fc.array(fc.nat(1000), { minLength: 1, maxLength: 5 }),
        fc.constantFrom<'keep' | 'lf'>('keep', 'lf'),
        (bytes, picks, lineEnding) => {
          const saveWith = (engine: 'wasm' | 'js'): number[] | string => {
            setCsvEngineForTesting(engine);
            try {
              const d = new LosslessDocument(bytes, { encoding: 'utf-8', hasBom: false, delimiter: ',' });
              if (d.rowCount < 2) return 'too few rows';
              const rows = [...new Set(picks.map((p) => p % d.rowCount))].slice(0, d.rowCount - 1);
              const check = d.checkRowDeletion(rows);
              if (!check.ok) return check.reason;
              d.deleteRecords(check.records);
              const result = serializeDocument(d, { encoding: 'keep', bom: 'keep', lineEnding });
              return result.ok ? Array.from(result.bytes) : 'unrepresentable';
            } finally {
              setCsvEngineForTesting('wasm');
            }
          };
          expect(saveWith('wasm')).toEqual(saveWith('js'));
        },
      ),
      { numRuns: 200 },
    );
  });

  it('rejects mismatched or out-of-bounds input in the JS planner, as the WASM planner does', () => {
    const engine = getCsvEngine();
    const cases: Array<[number, number[], number[]]> = [
      [4, [0, 1, 2, 3], [1]], // two ranges, one payload length
      [4, [0, 1, 2], [1, 1]], // odd number of range values
      [10, [5, 2], [0]], // start after end
      [10, [0, 20], [0]], // end past the input
    ];
    for (const [len, r, l] of cases) {
      const ranges = Uint32Array.from(r);
      const lens = Uint32Array.from(l);
      expect(throws(() => engine.planReplacements(len, ranges, lens))).toBe(true);
      expect(throws(() => planReplacementsJs(len, ranges, lens))).toBe(true);
    }
  });
});

describe('stats and search primitives (WASM/JS parity)', () => {
  it('aggregates finite numbers identically to the JS fallback', async () => {
    await fc.assert(
      fc.property(fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { maxLength: 200 }), (arr) => {
        const values = Float64Array.from(arr);
        const wasm = getCsvEngine().statsAggregate(values);
        const js = statsAggregateJs(values);
        expect(wasm.sum).toBe(js.sum);
        expect(wasm.min).toBe(js.min);
        expect(wasm.max).toBe(js.max);
      }),
      { numRuns: 200 },
    );
  });

  it('counts literal occurrences identically to the JS fallback', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const cases: Array<[string, string]> = [
      ['aaaa', 'aa'],
      ['ababab', 'ab'],
      ['abc', 'xyz'],
      ['', 'a'],
      ['héllo héllo', 'é'],
      ['mississippi', 'issi'],
      ['🙂🙂🙂', '🙂'],
    ];
    for (const [h, n] of cases) {
      const hb = enc(h);
      const nb = enc(n);
      expect(getCsvEngine().countLiteral(hb, nb)).toBe(countLiteralJs(hb, nb));
    }
  });

  it('byte-count matches the JS indexOf loop for ASCII substrings', async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 300 }).filter((s) => /^[\x20-\x7e]*$/.test(s)),
        fc.string({ minLength: 1, maxLength: 4 }).filter((s) => /^[\x20-\x7e]+$/.test(s)),
        (haystack, needle) => {
          const engineCount = getCsvEngine().countLiteral(
            new TextEncoder().encode(haystack),
            new TextEncoder().encode(needle),
          );
          let js = 0;
          let from = 0;
          for (;;) {
            const idx = haystack.indexOf(needle, from);
            if (idx < 0) break;
            js += 1;
            from = idx + needle.length;
          }
          expect(engineCount).toBe(js);
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('documents on the WASM engine', () => {
  it('keeps the byte-identical unedited save guarantee', () => {
    const inputs = ['a,b\r\n1,2\r\n', '﻿x,"y↵""z"\n', 'a,"unclosed\nmalformed', 'ミックス,エンコード\n'];
    for (const text of inputs) {
      const bytes = utf8(text);
      const doc = LosslessDocument.fromBytes(bytes);
      expect(doc.engineName).toBe('wasm');
      const result = serializeDocument(doc);
      expect(result.ok && result.mode === 'identity' && result.bytes === doc.bytes).toBe(true);
    }
  });

  it('patches edited fields through WASM serialization planning', () => {
    const doc = LosslessDocument.fromBytes(utf8('a,b,c\n1,2,3\n'));
    doc.setValue(1, 1, 'edited');
    const result = serializeDocument(doc);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(new TextDecoder().decode(result.bytes)).toBe('a,b,c\n1,edited,3\n');
      expect(result.mode).toBe('patch');
    }
  });
});
