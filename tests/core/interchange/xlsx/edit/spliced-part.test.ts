// SPDX-License-Identifier: MIT
/** A large part saved with a few places replaced: the same bytes, with most of the compressed ones kept. */
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getRsfCodec,
  inflateBlocks,
  initCsvEngine,
  setCsvEngineForTesting,
} from '../../../../../src/core/csv/engine';
import { SplicedPart } from '../../../../../src/core/interchange/xlsx/patch/spliced-part';
import type { Splice } from '../../../../../src/core/interchange/xlsx/raw-xml';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const cells = (count: number, text: (i: number) => string): string =>
  Array.from({ length: count }, (_, i) => `<c r="A${i}"><v>${(i * i) % 9973}</v>${text(i)}</c>`).join('');
const PLAIN = cells(60_000, () => '');
const JAPANESE = cells(40_000, (i) => (i % 3 === 0 ? `<t>東京${i}𠮷</t>` : ''));

const entryOf = (text: string, level: number) => {
  const bytes = new TextEncoder().encode(text);
  const payload = new Uint8Array(deflateRawSync(bytes, { level }));
  const read = inflateBlocks(payload, bytes.length)!;
  expect(Buffer.compare(read.bytes, bytes)).toBe(0);
  return { payload, blocks: read.blocks };
};

const joined = (pieces: readonly Uint8Array[]): Buffer => Buffer.concat(pieces);

/** Pack `src` with `splices`, and check what comes out; the size it takes. */
async function packedSize(
  src: string,
  splices: Splice[],
  entry: ReturnType<typeof entryOf>,
): Promise<number> {
  const part = new SplicedPart(src, splices, entry);
  const packed = (await part.packed())!;
  const stream = joined(packed.pieces);
  const back = new Uint8Array(inflateRawSync(stream));
  const inOrder = [...splices].sort((a, b) => a.from - b.from);
  let want = '';
  let at = 0;
  for (const { from, to, text } of inOrder) {
    want += src.slice(at, from) + text;
    at = to;
  }
  expect(new TextDecoder().decode(back) === want + src.slice(at)).toBe(true);
  expect(Buffer.compare(part.bytes(), back)).toBe(0);
  expect(packed.size).toBe(back.length);
  expect(packed.crc).toBe(getRsfCodec().crc32(back));
  return stream.length;
}

/** Random numbers that are the same every time. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

describe('SplicedPart', () => {
  it.each([
    ['ASCII', PLAIN, 6],
    ['ASCII, compressed little', PLAIN, 1],
    ['characters of several bytes', JAPANESE, 6],
    ['not compressed', PLAIN, 0],
  ])('gives the part with its places replaced: %s', async (_name, src, level) => {
    const entry = entryOf(src, level);
    const middle = src.indexOf('<c ', src.length / 2);
    const one = [{ from: middle, to: src.indexOf('</c>', middle), text: '<c r="B1" t="str"><v>値</v>' }];
    const size = await packedSize(src, one, entry);
    if (level > 0) {
      expect(Math.abs(size - entry.payload.length)).toBeLessThan(entry.payload.length / 50);
    }
    await packedSize(src, [{ from: 0, to: 0, text: '<!-- -->' }], entry);
    await packedSize(src, [{ from: src.length, to: src.length, text: 'end' }], entry);
    await packedSize(src, [{ from: 1000, to: src.length - 1000, text: '' }], entry);
    await packedSize(src, [{ from: 0, to: src.length, text: 'all' }], entry);
    const next = random(level + 7);
    for (let round = 0; round < 12; round++) {
      const splices: Splice[] = [];
      for (let at = next(200_000); at < src.length; at += 1 + next(600_000)) {
        const from = src.indexOf('<c ', at);
        const to = next(3) === 0 ? from : src.indexOf('</c>', from) + 4;
        if (from >= 0) splices.push({ from, to, text: ['', '<c/>', '京'.repeat(next(9000))][next(3)] });
        at = Math.max(at, to);
      }
      await packedSize(src, splices.reverse(), entry);
    }
  });

  it('is not packed that way when the entry holds another text', async () => {
    const entry = entryOf(PLAIN, 6);
    const splices = [{ from: 0, to: 1, text: '' }];
    expect(await new SplicedPart(`${PLAIN}é`, splices, entry).packed()).toBeNull();
    expect(await new SplicedPart(PLAIN.slice(1), splices, entry).packed()).toBeNull();
    expect(await new SplicedPart(PLAIN, splices, null).packed()).toBeNull();
  });

  it('is put together without the WASM engine', async () => {
    const entry = entryOf(PLAIN, 6);
    const part = new SplicedPart(PLAIN, [{ from: 0, to: 3, text: '<d ' }], entry);
    setCsvEngineForTesting('js');
    expect(await part.packed()).toBeNull();
    setCsvEngineForTesting('wasm');
    expect(new TextDecoder().decode(part.bytes()) === `<d ${PLAIN.slice(3)}`).toBe(true);
  });
});
