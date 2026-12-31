// SPDX-License-Identifier: MIT
/**
 * A large file is read piece by piece (`pieces.ts`). Wherever the pieces end,
 * the index must be the one of the whole file: what the grid shows, what an
 * edit replaces and what a save writes all go by it.
 */
import * as fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseCsvIndexJs, type DelimiterId, type ParsedIndex } from '../../../src/core/csv/byte-csv-parser';
import { initCsvEngine, setCsvEngineForTesting } from '../../../src/core/csv/engine';
import { readIndex } from '../../../src/core/csv/pieces';
import { runAtOnce } from '../../../src/core/paced-work';
import { concat, doc, saved, utf8 } from '../../support/helpers';

const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);
const MEGABYTE = 1024 * 1024;

/** What stands in a CSV file, whole and broken, so that a piece can end in the middle of each. */
const BITS = [
  ...['a', 'bc', '東', '0012', ' ', '  ', ''],
  ...['"', '""', '"x"', '"a,b"', '"l\nm"', '"r\r\ns"', '"c\rd"', 'x"y', '"z" q'],
  ...[',', ',', ';', '\t', '\n', '\n', '\r\n', '\r\n', '\r'],
];
const text = fc.array(fc.constantFrom(...BITS), { maxLength: 60 }).map((bits) => bits.join(''));
const delimiter = fc.constantFrom<DelimiterId>(',', ';', '\t');

/** `index` with plain lists, which compare by what is in them. */
function plain(index: ParsedIndex) {
  const { records, fields, diagnostics } = index;
  return {
    ...index,
    records: Array.from(records),
    fields: Array.from(fields),
    diagnostics: Array.from(diagnostics),
  };
}

function inPieces(bytes: Uint8Array, by: DelimiterId, treatUtf8Bom: boolean, pieceBytes: number) {
  return plain(runAtOnce(readIndex(bytes, by, treatUtf8Bom, pieceBytes)));
}

beforeAll(async () => {
  expect(await initCsvEngine()).toBe('wasm');
});

afterEach(() => {
  setCsvEngineForTesting('wasm');
});

describe.each(['js', 'wasm'] as const)('reading in pieces with the %s engine', (engine) => {
  it('gives the index of the whole file, wherever the pieces end', async () => {
    setCsvEngineForTesting(engine);
    await fc.assert(
      // A piece holds a byte-order mark whole: it is never smaller than one.
      fc.property(text, delimiter, fc.boolean(), fc.integer({ min: 3, max: 40 }), (csv, by, bom, piece) => {
        const bytes = bom ? concat(BOM, utf8(csv)) : utf8(csv);
        expect(inPieces(bytes, by, true, piece)).toEqual(plain(parseCsvIndexJs(bytes, by, true)));
      }),
      { numRuns: 1500 },
    );
  });

  it('reads any bytes as the whole file reads', async () => {
    setCsvEngineForTesting(engine);
    await fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 300 }),
        delimiter,
        fc.boolean(),
        fc.integer({ min: 3, max: 99 }),
        (bytes, by, treatUtf8Bom, piece) => {
          expect(inPieces(bytes, by, treatUtf8Bom, piece)).toEqual(
            plain(parseCsvIndexJs(bytes, by, treatUtf8Bom)),
          );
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
    expect(inPieces(bytes, ',', true, piece)).toEqual(plain(parseCsvIndexJs(bytes, ',', true)));
  });

  it('compares the number of fields with the first row of the file, not of the piece', () => {
    const bytes = utf8('title\n1,a\n2,b\n3,c\n4\n5,e\n');
    const index = runAtOnce(readIndex(bytes, ',', true, 6));
    const rows = Array.from({ length: index.diagnostics.length / 5 }, (_, i) => index.diagnostics[i * 5]);
    expect(rows).toEqual([2, 3, 4, 6]);
  });
});

describe('the memory for the index', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is what is needed when there is none for what the first piece lets expect', () => {
    const bytes = utf8(',,,,,,,,\n'.repeat(5) + `${'x'.repeat(4000)}\n`);
    const whole = plain(parseCsvIndexJs(bytes, ',', true));
    const refused = vi.fn();
    const withLittleMemory: ProxyHandler<typeof Uint32Array> = {
      construct(List, args) {
        if (args[0] > 5000) {
          refused();
          throw new RangeError('Array buffer allocation failed');
        }
        return Reflect.construct(List, args) as Uint32Array;
      },
    };
    vi.stubGlobal('Uint32Array', new Proxy(Uint32Array, withLittleMemory));
    expect(inPieces(bytes, ',', true, 20)).toEqual(whole);
    expect(refused).toHaveBeenCalled();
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

  it('is read in pieces, and opens and saves as before', () => {
    const csv = large(9);
    const bytes = utf8(csv);
    const work = readIndex(bytes, ',', true);
    const steps: number[] = [];
    let step = work.next();
    for (; !step.done; step = work.next()) {
      steps.push(step.value);
    }
    expect(steps.length).toBeGreaterThan(2);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[steps.length - 1]).toBe(1);

    const whole = parseCsvIndexJs(bytes, ',', true);
    for (const list of ['records', 'fields', 'diagnostics'] as const) {
      expect(step.value[list].length).toBe(whole[list].length);
      expect(step.value[list].every((value, i) => value === whole[list][i])).toBe(true);
    }

    const opened = doc(bytes);
    const last = opened.rowCount - 1;
    expect(opened.getValue(last, 0)).toBe(String(last));
    opened.setValue(last, 2, 'edited');
    const written = new TextDecoder().decode(saved(opened));
    expect(written).toBe(csv.replace(/\d\r\n$/, 'edited\r\n'));
  });
});
