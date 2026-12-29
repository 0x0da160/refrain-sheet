// SPDX-License-Identifier: MIT
/**
 * The data packed into the app (`packed:` modules) unpacks to its source, with
 * the browser's own decompression and with the one of `inflate.ts` that stands in
 * for it where a browser has none.
 */
import * as fc from 'fast-check';
import { constants, deflateRawSync } from 'zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as packedCatalogs from 'packed:catalogs';
import * as packedCore from 'packed:csv-core';
import * as packedSqlite from 'packed:sqlite';
import { inflate } from '../../src/core/inflate';
import { unpack } from '../../src/core/unpack';
import { WASM_BASE64 } from '../../src/generated/wasm-payload';
import { SQLJS_WASM_BASE64 } from '../../src/generated/sqljs-wasm-payload';
import en from '../../src/locales/en.json';
import ja from '../../src/locales/ja.json';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Whether two arrays hold the same bytes, without `toEqual` walking a million of them. */
const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);
const decoded = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

describe.each([
  ['the browser’s own decompression', false],
  ['its stand-in', true],
])('unpack with %s', (_name, missing) => {
  it('gives the binaries and the texts of their sources', async () => {
    if (missing) vi.stubGlobal('DecompressionStream', undefined);
    expect(same(await unpack(packedCore), decoded(WASM_BASE64))).toBe(true);
    expect(same(await unpack(packedSqlite), decoded(SQLJS_WASM_BASE64))).toBe(true);
    const [keys, ...texts] = JSON.parse(new TextDecoder().decode(await unpack(packedCatalogs)));
    expect(keys).toEqual(Object.keys(en));
    expect(texts).toEqual([Object.values(en), keys.map((key: keyof typeof ja) => ja[key])]);
  });

  it('fails on data that is cut short', async () => {
    if (missing) vi.stubGlobal('DecompressionStream', undefined);
    const cut = { size: packedCore.size, data: packedCore.data.slice(0, 1000) };
    await expect(unpack(cut)).rejects.toThrow();
  });
});

describe('inflate', () => {
  // Bytes that repeat (matches near and far, runs that overlap themselves) and bytes that do not.
  const bytes = fc
    .array(
      fc.oneof(
        fc.uint8Array({ maxLength: 400 }),
        fc
          .tuple(fc.uint8Array({ minLength: 1, maxLength: 40 }), fc.integer({ min: 1, max: 900 }))
          .map(([piece, times]) =>
            Uint8Array.from({ length: piece.length * times }, (_, i) => piece[i % piece.length]),
          ),
      ),
      { maxLength: 8 },
    )
    .map((pieces) => Uint8Array.from(pieces.flatMap((piece) => [...piece])));
  const options = fc.record({
    level: fc.integer({ min: 0, max: 9 }),
    memLevel: fc.integer({ min: 1, max: 9 }),
    strategy: fc.constantFrom(0, constants.Z_FIXED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE),
  });

  it('reads every kind of block zlib writes', async () => {
    await fc.assert(
      fc.property(bytes, options, (data, how) => same(inflate(deflateRawSync(data, how), data.length), data)),
      { numRuns: 300 },
    );
  });

  it('refuses data of another size than it was told', () => {
    const packed = deflateRawSync(new Uint8Array(100));
    expect(() => inflate(packed, 99)).toThrow();
    expect(() => inflate(packed, 101)).toThrow();
  });
});
