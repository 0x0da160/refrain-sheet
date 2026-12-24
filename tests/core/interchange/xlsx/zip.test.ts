// SPDX-License-Identifier: MIT
/** The ZIP writer: large parts are compressed in pieces, and read back whole. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  crc32Next,
  getRsfCodec,
  initCsvEngine,
  setCsvEngineForTesting,
} from '../../../../src/core/csv/engine';
import { buildZip, ZipArchive } from '../../../../src/core/interchange/xlsx/zip';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Several pieces of text that compresses well, but not to nothing. */
const LARGE = new TextEncoder().encode(
  Array.from({ length: 60_000 }, (_, i) => `<c r="A${i}"><v>${i * 7}</v></c>`).join(''),
);

const readBack = (zip: Uint8Array, name: string): Uint8Array => {
  const part = ZipArchive.open(zip)!.read(name);
  if (!part.ok) {
    throw new Error(part.error);
  }
  return part.bytes;
};

describe('buildZip', () => {
  it('compresses a large part in pieces', async () => {
    const zip = await buildZip([
      { name: 'large.xml', data: LARGE },
      { name: 'small.xml', data: LARGE.slice(0, 500) },
    ]);
    expect(zip.length).toBeLessThan(LARGE.length / 3);
    expect(readBack(zip, 'large.xml')).toEqual(LARGE);
    expect(readBack(zip, 'small.xml')).toEqual(LARGE.slice(0, 500));
  });

  it('does without the streams a browser may not have', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const zip = await buildZip([{ name: 'large.xml', data: LARGE }]);
    expect(zip.length).toBeLessThan(LARGE.length / 3);
    expect(readBack(zip, 'large.xml')).toEqual(LARGE);
  });

  it('checks a part read in pieces like one read whole', () => {
    const at = 12_345;
    const inPieces = crc32Next(crc32Next(0, LARGE.subarray(0, at)), LARGE.subarray(at));
    expect(inPieces).toBe(getRsfCodec().crc32(LARGE));
  });
});
