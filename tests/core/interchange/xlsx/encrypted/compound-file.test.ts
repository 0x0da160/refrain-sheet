// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  entryNamed,
  readCompoundFile,
  writeCompoundFile,
  type CompoundEntry,
} from '../../../../../src/core/interchange/xlsx/encrypted/compound-file';
import { storage, stream } from '../../../../support/encrypted-xlsx';

const noise = (length: number, seed = 1): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 8) * 7 + seed) & 0xff);

/** The tree with its entries in one order, and bytes that compare fast. */
const plain = ({ name, data, children }: CompoundEntry): unknown => ({
  name,
  data: data && Buffer.from(data).toString('latin1'),
  children: children
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map(plain),
});

describe('compound files', () => {
  it('reads one of another application', () => {
    const root = readCompoundFile(readFileSync('tests/fixtures/xlsx/libreoffice-password.xlsx'))!;
    expect(root.children.map(({ name }) => name).sort()).toEqual(['EncryptedPackage', 'EncryptionInfo']);
    const info = Buffer.from(entryNamed(root, 'encryptioninfo')!.data!).toString('utf16le');
    expect(info).toContain('Microsoft Enhanced RSA and AES Cryptographic Provider');
  });

  it.each([1, 2, 3, 4, 7, 8, 30])('keeps a tree of storages with %i streams of every size', (count) => {
    const sizes = [0, 1, 63, 64, 65, 511, 512, 513, 4095, 4096, 4097, 70_000];
    const streams = (seed: number): CompoundEntry[] =>
      Array.from({ length: count }, (_, i) =>
        stream(`Stream ${'x'.repeat(i % 5)}${i}`, noise(sizes[(i + seed) % sizes.length], i)),
      );
    const root = storage('Root Entry', [
      ...streams(0),
      storage('A', streams(5)),
      storage('\u0006B', [storage('C', streams(9)), storage('Empty', [])]),
    ]);
    root.about[3] = 77;
    const again = readCompoundFile(writeCompoundFile(root))!;
    expect(plain(again)).toEqual(plain(root));
    expect(again.about).toEqual(root.about);
  });

  it('keeps a stream whose sectors take more than the header can name', () => {
    const data = noise(16_000_000);
    const again = readCompoundFile(writeCompoundFile(storage('Root Entry', [stream('Big', data)])))!;
    expect(Buffer.compare(entryNamed(again, 'big')!.data!, data)).toBe(0);
  });

  it('writes the names in the order they are looked up in', () => {
    const names = ['b', 'A', 'cc', 'DD', 'aaa', 'Z', 'e', 'f', 'g'];
    const bytes = writeCompoundFile(
      storage(
        'Root Entry',
        names.map((name) => stream(name, noise(3))),
      ),
    );
    const view = new DataView(bytes.buffer);
    const directory = (view.getUint32(48, true) + 1) * 512;
    const entry = (id: number, at: number): number => view.getUint32(directory + id * 128 + at, true);
    const nameOf = (id: number): string => String.fromCharCode(view.getUint16(directory + id * 128, true));
    const walked: string[] = [];
    const heights = new Set<number>();
    const walk = (id: number, black: number, redAbove: boolean): void => {
      if (id === 0xffffffff) {
        heights.add(black);
        return;
      }
      const red = view.getUint8(directory + id * 128 + 67) === 0;
      expect(red && redAbove).toBe(false);
      walk(entry(id, 68), black + (red ? 0 : 1), red);
      walked.push(nameOf(id));
      walk(entry(id, 72), black + (red ? 0 : 1), red);
    };
    walk(entry(0, 76), 0, false);
    expect(walked).toEqual(['A', 'b', 'e', 'f', 'g', 'Z', 'c', 'D', 'a']);
    expect(heights.size).toBe(1); // as many black entries on every way down: a valid red-black tree
  });

  it('refuses a damaged file without hanging, and never throws', () => {
    const good = writeCompoundFile(
      storage('Root Entry', [
        stream('Small', noise(300)),
        stream('Large', noise(9000)),
        storage('S', [stream('T', noise(20))]),
      ]),
    );
    let refused = 0;
    let random = 12345;
    const next = (below: number): number => {
      random = (random * 1103515245 + 12345) & 0x7fffffff;
      return random % below;
    };
    for (let i = 0; i < 4000; i++) {
      const bad = good.slice(0, i % 4 === 0 ? next(good.length) : good.length);
      for (let changes = 0; changes < 3 && bad.length > 0; changes++) {
        // Mostly where the tables and the directory are, and with values that mean something there.
        const at = next(Math.min(bad.length, i % 2 === 0 ? 2560 : bad.length));
        bad[at] = [0, 1, 2, 5, 0xfe, 0xff, next(256)][next(7)];
      }
      const root = readCompoundFile(bad);
      refused += root ? 0 : 1;
    }
    expect(refused).toBeGreaterThan(500);
    expect(readCompoundFile(new Uint8Array())).toBeNull();
    expect(readCompoundFile(noise(600))).toBeNull();
  });

  it('refuses many streams that share the same sectors', () => {
    const streams = Array.from({ length: 200 }, (_, i) => stream(`S${i}`, noise(5000, i)));
    const bytes = writeCompoundFile(storage('Root Entry', streams));
    const view = new DataView(bytes.buffer);
    const directory = (view.getUint32(48, true) + 1) * 512;
    const first = view.getUint32(directory + 128 + 116, true);
    for (let id = 1; id <= 200; id++) {
      view.setUint32(directory + id * 128 + 116, first, true);
      view.setUint32(directory + id * 128 + 120, 900_000, true);
    }
    expect(readCompoundFile(bytes)).toBeNull();
  });
});
