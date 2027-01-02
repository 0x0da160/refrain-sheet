// SPDX-License-Identifier: MIT
/** The files in a `.zip` file and the one in a `.gz` file, as Windows, macOS and other tools pack them. */
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../src/core/csv/engine';
import { isPackedName, packedFiles } from '../../../src/core/interchange/packed-files';
import { gzipOf, lockedZipOf, zipOf, zipWithRawNames } from '../../support/packed-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const text = (bytes: Uint8Array | null): string | null => bytes && new TextDecoder().decode(bytes);

/** Where each file is, and what it holds. */
function contents(
  name: string,
  bytes: Uint8Array,
): Array<[folder: string, name: string, text: string | null]> {
  return packedFiles(name, bytes)!.map((file) => [file.folder, file.name, text(file.unpack())]);
}

/** More than the reader unpacks in one go. */
const LARGE = Array.from({ length: 40_000 }, (_, i) => `${i},${i * 7}\r\n`).join('');

it('goes by the name to tell a packed file', () => {
  expect(['a.zip', 'A.ZIP', 'a.csv.gz'].map(isPackedName)).toEqual([true, true, true]);
  expect(['a.csv', 'zip', 'a.zip.csv', 'a.xlsx'].map(isPackedName)).toEqual([false, false, false, false]);
});

describe('a .zip file', () => {
  it('gives its files with their folders and sizes, unpacked when asked for', async () => {
    const zip = await zipOf({
      'orders.csv': 'id,name\r\n001,a\r\n',
      '2026/01/items.csv': LARGE,
      'empty.csv': '',
    });
    expect(contents('x.zip', zip)).toEqual([
      ['', 'orders.csv', 'id,name\r\n001,a\r\n'],
      ['2026/01', 'items.csv', LARGE],
      ['', 'empty.csv', ''],
    ]);
    expect(packedFiles('x.zip', zip)!.map(({ size }) => size)).toEqual([16, LARGE.length, 0]);
  });

  it('leaves out folders and what the system put beside the files', async () => {
    const zip = await zipOf({
      'data/': '',
      'data/a.csv': '1',
      '__MACOSX/data/._a.csv': 'x',
      'data/._a.csv': 'x',
      'data/.DS_Store': 'x',
      'data/Thumbs.db': 'x',
    });
    expect(contents('x.zip', zip)).toEqual([['data', 'a.csv', '1']]);
  });

  it('reads names in Shift_JIS, where half of a letter can be a backslash', async () => {
    const zip = await zipWithRawNames([
      // ソート\表.csv
      {
        name: Uint8Array.of(0x83, 0x5c, 0x81, 0x5b, 0x83, 0x67, 0x5c, 0x95, 0x5c, 0x2e, 0x63, 0x73, 0x76),
        text: 'a',
      },
      { name: new TextEncoder().encode('受注/表.csv'), text: 'b' },
      { name: new TextEncoder().encode('plain.csv'), text: 'c' },
    ]);
    expect(contents('x.zip', zip)).toEqual([
      ['ソート', '表.csv', 'a'],
      ['受注', '表.csv', 'b'],
      ['', 'plain.csv', 'c'],
    ]);
  });

  it('tells a file with a password apart', async () => {
    const [file] = packedFiles('x.zip', await lockedZipOf({ 'a.csv': '1,2' }))!;
    expect([file.isLocked, file.unpack()]).toEqual([true, null]);
  });

  it('does not give a file whose content does not match', async () => {
    const zip = await zipOf({ 'a.csv': 'stored', 'b.csv': '1' });
    zip[30 + 'a.csv'.length] ^= 0xff;
    expect(contents('x.zip', zip).map(([, , content]) => content)).toEqual([null, '1']);
  });

  it('is damaged without its directory', async () => {
    const zip = await zipOf({ 'a.csv': '1' });
    expect(packedFiles('x.zip', zip.subarray(0, zip.length - 30))).toBeNull();
    expect(packedFiles('x.zip', new TextEncoder().encode('a,b\r\n1,2\r\n'))).toBeNull();
  });
});

describe('a .gz file', () => {
  it('gives its one file under its own name without the ending', () => {
    expect(contents('orders.csv.gz', gzipOf(LARGE, 'kept.csv'))).toEqual([['', 'orders.csv', LARGE]]);
  });

  it('uses the name kept inside when its own says no kind', () => {
    expect(contents('orders.gz', gzipOf('1,2', 'tmp/orders-2026.csv'))[0][1]).toBe('orders-2026.csv');
    expect(contents('orders.gz', gzipOf('1,2'))[0][1]).toBe('orders');
  });

  it('passes over the other fields its header may have', () => {
    const plain = gzipOf('1,2\r\n');
    const fields = [3, 0, 9, 9, 9, ...new TextEncoder().encode('n.csv\0note\0'), 7, 7];
    const bytes = Uint8Array.from([...plain.subarray(0, 10), ...fields, ...plain.subarray(10)]);
    bytes[3] = 0x1e;
    expect(contents('n.gz', bytes)).toEqual([['', 'n.csv', '1,2\r\n']]);
  });

  it('is damaged when it was cut short or is something else', () => {
    const bytes = gzipOf(LARGE);
    expect(packedFiles('a.csv.gz', new TextEncoder().encode('a,b\r\n1,2\r\n'))).toBeNull();
    expect(packedFiles('a.csv.gz', bytes.subarray(0, 12))).toBeNull();
    // Cut in its data: what stands for its size is then any number.
    expect(packedFiles('a.csv.gz', bytes.subarray(0, 4_000))![0].size).not.toBe(LARGE.length);
    const changed = bytes.slice();
    changed[bytes.length - 8] ^= 0xff;
    expect(packedFiles('a.csv.gz', changed)![0].unpack()).toBeNull();
  });
});

it('never throws on bytes that were cut or changed', async () => {
  const sources = [
    { name: 'x.zip', bytes: await zipOf({ 'a/b.csv': '1,2\r\n'.repeat(40), 'c.csv': '' }) },
    { name: 'x.csv.gz', bytes: gzipOf('1,2\r\n'.repeat(40), 'kept.csv') },
  ];
  await fc.assert(
    fc.property(
      fc.constantFrom(...sources),
      fc.array(fc.tuple(fc.nat(400), fc.nat(255)), { maxLength: 4 }),
      fc.nat(400),
      ({ name, bytes }, changes, cut) => {
        const broken = bytes.slice(0, Math.max(0, bytes.length - (cut < 200 ? 0 : cut - 200)));
        for (const [at, value] of changes) {
          if (at < broken.length) broken[at] = value;
        }
        for (const file of packedFiles(name, broken) ?? []) {
          if (file.size <= 10_000) file.unpack();
        }
      },
    ),
  );
});
