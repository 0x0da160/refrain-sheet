// SPDX-License-Identifier: MIT
/**
 * SHA-1 and SHA-2 (FIPS 180-4) that answer at once. A password becomes a key
 * through 50,000 to 100,000 hashes, each over the one before it. WebCrypto
 * answers each through a promise, which takes many times as long as the hash.
 */
import { sliceTimer } from '../../../scheduler';

/** A hash as the file names it, and how it is made. */
export interface HashAlgorithm {
  /** The name WebCrypto knows it by. */
  readonly name: 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512';
  /** The length of a hash in bytes. */
  readonly size: number;
  /** The length of a block in 32-bit words. */
  readonly block: 16 | 32;
  readonly initial: Int32Array;
  /** Takes `block` into `state`. */
  readonly compress: (state: Int32Array, block: Int32Array) => void;
}

/** The first `count` primes. */
function primes(count: number): bigint[] {
  const found: number[] = [];
  for (let n = 2; found.length < count; n++) {
    if (found.every((prime) => n % prime !== 0)) {
      found.push(n);
    }
  }
  return found.map(BigInt);
}

/** The first 64 bits behind the point of the square or cube root of each prime, in halves. */
function rootBits(of: readonly bigint[], degree: 2n | 3n): Int32Array {
  const out = new Int32Array(of.length * 2);
  of.forEach((prime, i) => {
    const target = prime << (64n * degree);
    let [low, high] = [0n, 1n << 70n];
    while (high - low > 1n) {
      const middle = (low + high) >> 1n;
      if (middle ** degree <= target) low = middle;
      else high = middle;
    }
    out[i * 2] = Number(BigInt.asIntN(32, low >> 32n));
    out[i * 2 + 1] = Number(BigInt.asIntN(32, low));
  });
  return out;
}

const firstHalves = (pairs: Int32Array): Int32Array => pairs.filter((_, i) => i % 2 === 0);

const K512 = rootBits(primes(80), 3n);
const K256 = firstHalves(K512).slice(0, 64);
const ROOTS = rootBits(primes(16), 2n);

const SHORT = new Int32Array(80);
const LONG = new Int32Array(160);

function compress1(state: Int32Array, block: Int32Array): void {
  const w = SHORT;
  w.set(block);
  for (let i = 16; i < 80; i++) {
    const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
    w[i] = (x << 1) | (x >>> 31);
  }
  let [a, b, c, d, e] = state;
  for (let i = 0; i < 80; i++) {
    const f =
      i < 20
        ? ((b & c) | (~b & d)) + 0x5a827999
        : i < 40
          ? (b ^ c ^ d) + 0x6ed9eba1
          : i < 60
            ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc
            : (b ^ c ^ d) + 0xca62c1d6;
    const next = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0;
    e = d;
    d = c;
    c = (b << 30) | (b >>> 2);
    b = a;
    a = next;
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
  state[4] += e;
}

const turned = (x: number, by: number): number => (x >>> by) | (x << (32 - by));

function compress256(state: Int32Array, block: Int32Array): void {
  const w = SHORT;
  w.set(block);
  for (let i = 16; i < 64; i++) {
    const [x, y] = [w[i - 15], w[i - 2]];
    const s0 = turned(x, 7) ^ turned(x, 18) ^ (x >>> 3);
    const s1 = turned(y, 17) ^ turned(y, 19) ^ (y >>> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; i++) {
    const s1 = turned(e, 6) ^ turned(e, 11) ^ turned(e, 25);
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
    const s0 = turned(a, 2) ^ turned(a, 13) ^ turned(a, 22);
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  [a, b, c, d, e, f, g, h].forEach((word, i) => (state[i] += word));
}

/** SHA-512 in halves of 32 bits: `h` names the upper half of a word, `l` the lower one. */
function compress512(state: Int32Array, block: Int32Array): void {
  const w = LONG;
  w.set(block);
  for (let i = 32; i < 160; i += 2) {
    const xh = w[i - 30];
    const xl = w[i - 29];
    const yh = w[i - 4];
    const yl = w[i - 3];
    const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
    const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
    const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6);
    const s1l = ((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26));
    const low = (w[i - 31] >>> 0) + (s0l >>> 0) + (w[i - 13] >>> 0) + (s1l >>> 0);
    w[i] = w[i - 32] + s0h + w[i - 14] + s1h + Math.floor(low / 0x100000000);
    w[i + 1] = low;
  }
  let ah = state[0];
  let al = state[1];
  let bh = state[2];
  let bl = state[3];
  let ch = state[4];
  let cl = state[5];
  let dh = state[6];
  let dl = state[7];
  let eh = state[8];
  let el = state[9];
  let fh = state[10];
  let fl = state[11];
  let gh = state[12];
  let gl = state[13];
  let hh = state[14];
  let hl = state[15];
  for (let i = 0; i < 160; i += 2) {
    const s1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
    const s1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
    const chl = (el & fl) ^ (~el & gl);
    const low1 = (hl >>> 0) + (s1l >>> 0) + (chl >>> 0) + (K512[i + 1] >>> 0) + (w[i + 1] >>> 0);
    const t1h = (hh + s1h + ((eh & fh) ^ (~eh & gh)) + K512[i] + w[i] + Math.floor(low1 / 0x100000000)) | 0;
    const t1l = low1 | 0;
    const s0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
    const s0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
    const low2 = (s0l >>> 0) + (((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0) + (t1l >>> 0);
    const nexth = (s0h + ((ah & bh) ^ (ah & ch) ^ (bh & ch)) + t1h + Math.floor(low2 / 0x100000000)) | 0;
    hh = gh;
    hl = gl;
    gh = fh;
    gl = fl;
    fh = eh;
    fl = el;
    const low3 = (dl >>> 0) + (t1l >>> 0);
    eh = (dh + t1h + Math.floor(low3 / 0x100000000)) | 0;
    el = low3 | 0;
    dh = ch;
    dl = cl;
    ch = bh;
    cl = bl;
    bh = ah;
    bl = al;
    ah = nexth;
    al = low2 | 0;
  }
  addPair(state, 0, ah, al);
  addPair(state, 2, bh, bl);
  addPair(state, 4, ch, cl);
  addPair(state, 6, dh, dl);
  addPair(state, 8, eh, el);
  addPair(state, 10, fh, fl);
  addPair(state, 12, gh, gl);
  addPair(state, 14, hh, hl);
}

function addPair(state: Int32Array, at: number, high: number, low: number): void {
  const sum = (state[at + 1] >>> 0) + (low >>> 0);
  state[at] += high + Math.floor(sum / 0x100000000);
  state[at + 1] = sum;
}

export const SHA1: HashAlgorithm = {
  name: 'SHA-1',
  size: 20,
  block: 16,
  initial: Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0),
  compress: compress1,
};
export const SHA512: HashAlgorithm = {
  name: 'SHA-512',
  size: 64,
  block: 32,
  initial: ROOTS.slice(0, 16),
  compress: compress512,
};

/** The hashes by the names files give them, without a hyphen. */
export const HASHES: Readonly<Record<string, HashAlgorithm>> = {
  SHA1,
  SHA256: {
    name: 'SHA-256',
    size: 32,
    block: 16,
    initial: firstHalves(ROOTS.slice(0, 16)),
    compress: compress256,
  },
  SHA384: { ...SHA512, name: 'SHA-384', size: 48, initial: ROOTS.slice(16) },
  SHA512,
};

/** The first `size` bytes of `state`. */
function bytesOf(state: Int32Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  for (let i = 0; i * 4 < size; i++) {
    view.setInt32(i * 4, state[i]);
  }
  return out;
}

/** The hash of `parts`, one after another. */
export function hashOf(
  { size, block, initial, compress }: HashAlgorithm,
  ...parts: Uint8Array[]
): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  // The end mark and the length in bits, which takes as much room as two words of the state.
  const padded = new Uint8Array(Math.ceil((length + 1 + block / 2) / (block * 4)) * block * 4);
  let at = 0;
  for (const part of parts) {
    padded.set(part, at);
    at += part.length;
  }
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, length << 3);
  const state = initial.slice();
  const words = new Int32Array(block);
  for (let from = 0; from < padded.length; from += block * 4) {
    for (let i = 0; i < block; i++) {
      words[i] = view.getInt32(from + i * 4);
    }
    compress(state, words);
  }
  return bytesOf(state, size);
}

/** How many rounds run between two looks at the clock. */
const ROUNDS_AT_ONCE = 1000;

/**
 * `first`, a hash, hashed again `rounds` times, each time behind the number of
 * the round. The browser gets to run in between.
 */
export async function hashedAgain(
  { size, block, initial, compress }: HashAlgorithm,
  first: Uint8Array,
  rounds: number,
): Promise<Uint8Array> {
  const count = size / 4;
  const words = new Int32Array(block); // the round, the hash, the end mark and the length: always one block
  words[count + 1] = 0x80000000;
  words[block - 1] = (size + 4) * 8;
  const state = initial.slice();
  const view = new DataView(first.buffer, first.byteOffset, size);
  for (let i = 0; i < count; i++) {
    state[i] = view.getInt32(i * 4);
  }
  const pause = sliceTimer();
  for (let round = 0; round < rounds; round++) {
    words[0] = ((round & 0xff) << 24) | ((round & 0xff00) << 8) | ((round >>> 8) & 0xff00) | (round >>> 24);
    for (let i = 0; i < count; i++) {
      words[i + 1] = state[i];
    }
    state.set(initial);
    compress(state, words);
    if (round % ROUNDS_AT_ONCE === 0) {
      await pause();
    }
  }
  return bytesOf(state, size);
}
