// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { HASHES, hashedAgain, hashOf } from '../../../../../src/core/interchange/xlsx/encrypted/hash';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('the hashes of password-protected files', () => {
  // The examples of FIPS 180-4.
  it.each([
    ['SHA1', 'a9993e364706816aba3e25717850c26c9cd0d89d'],
    ['SHA256', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'SHA384',
      'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7',
    ],
    [
      'SHA512',
      'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
    ],
  ])('%s of "abc"', (name, expected) => {
    expect(hex(hashOf(HASHES[name], utf8('abc')))).toBe(expected);
  });

  const platform = (name: string, ...parts: Uint8Array[]): Uint8Array => {
    const hash = createHash(HASHES[name].name.replace('-', ''));
    parts.forEach((part) => hash.update(part));
    return hash.digest();
  };

  it.each(Object.keys(HASHES))('%s agrees with the platform at every length', (name) => {
    const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 73 + 11) & 0xff);
    for (let length = 0; length <= bytes.length; length++) {
      const parts = [bytes.subarray(0, length >> 1), bytes.subarray(length >> 1, length)];
      expect(hex(hashOf(HASHES[name], ...parts))).toBe(hex(platform(name, ...parts)));
    }
  });

  it.each(Object.keys(HASHES))('%s hashes a hash again behind the number of the round', async (name) => {
    const first = platform(name, utf8('first'));
    let expected = first;
    const number = new DataView(new ArrayBuffer(4));
    for (let round = 0; round < 70_000; round++) {
      number.setUint32(0, round, true);
      expected = platform(name, new Uint8Array(number.buffer), expected);
    }
    expect(hex(await hashedAgain(HASHES[name], first, 70_000))).toBe(hex(expected));
    expect(hex(await hashedAgain(HASHES[name], first, 0))).toBe(hex(first));
  });
});
