// SPDX-License-Identifier: MIT
/**
 * The two ways of using AES that password-protected files have, made of the
 * one WebCrypto offers: CBC with padding. These files have no padding, and
 * the older kind of them has no chaining either.
 */
import type { HashAlgorithm } from './hash';

/** The length of what AES takes at once, in bytes. */
export const AES_BLOCK = 16;

/** WebCrypto takes views of an ArrayBuffer of their own. */
const own = (view: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(view);

/** What the ciphers need of the browser, so that tests can stand in for the random part. */
export interface CipherDeps {
  readonly subtle: SubtleCrypto;
  random(length: number): Uint8Array;
}

/** `bytes` with every byte of `mask` turned into them from `at` on. */
function mask(bytes: Uint8Array, at: number, by: Uint8Array): void {
  for (let i = 0; i < AES_BLOCK; i++) {
    bytes[at + i] ^= by[i];
  }
}

/** One key, for data of whole blocks. */
export class BlockCipher {
  private constructor(
    private readonly subtle: SubtleCrypto,
    private readonly key: CryptoKey,
  ) {}

  /** Null when the browser cannot use a key of this length (some leave out 192 bits). */
  static async open({ subtle }: CipherDeps, key: Uint8Array): Promise<BlockCipher | null> {
    try {
      const uses: KeyUsage[] = ['encrypt', 'decrypt'];
      return new BlockCipher(
        subtle,
        await subtle.importKey('raw', own(key), { name: 'AES-CBC' }, false, uses),
      );
    } catch {
      return null;
    }
  }

  /** `data`, each block chained to the one before it, without what WebCrypto adds at the end. */
  async encrypt(iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    const made = await this.subtle.encrypt({ name: 'AES-CBC', iv: own(iv) }, this.key, own(data));
    return new Uint8Array(made, 0, data.length);
  }

  /** The reverse of {@link encrypt}. */
  async decrypt(iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    if (data.length === 0) {
      return new Uint8Array();
    }
    // WebCrypto wants padding behind the data. The padding of nothing, chained to the last block, is one.
    const last = data.subarray(data.length - AES_BLOCK);
    const end = await this.subtle.encrypt({ name: 'AES-CBC', iv: own(last) }, this.key, new Uint8Array());
    const padded = new Uint8Array(data.length + AES_BLOCK);
    padded.set(data);
    padded.set(new Uint8Array(end), data.length);
    return new Uint8Array(await this.subtle.decrypt({ name: 'AES-CBC', iv: own(iv) }, this.key, padded));
  }

  /** `data` encrypted block by block, without chaining: each block was chained, which is taken back. */
  async decryptUnchained(data: Uint8Array): Promise<Uint8Array> {
    const out = await this.decrypt(new Uint8Array(AES_BLOCK), data);
    for (let at = AES_BLOCK; at < out.length; at += AES_BLOCK) {
      mask(out, at, data.subarray(at - AES_BLOCK, at));
    }
    return out;
  }

  /** `data` encrypted in segments of `length` bytes, the first block of each chained to `ivOf` its number. */
  async decryptSegments(
    data: Uint8Array,
    length: number,
    ivOf: (segment: number) => Uint8Array,
  ): Promise<Uint8Array> {
    // Decrypted as one chain, in one call, only the first block of a segment comes out chained to the wrong one.
    const out = await this.decrypt(ivOf(0), data);
    for (let at = length; at < out.length; at += length) {
      mask(out, at, data.subarray(at - AES_BLOCK, at));
      mask(out, at, ivOf(at / length));
    }
    return out;
  }

  /** The reverse of {@link decryptSegments}, written into `out` from `at` on. */
  async encryptSegments(
    data: Uint8Array,
    length: number,
    ivOf: (segment: number) => Uint8Array,
    out: Uint8Array,
    at: number,
  ): Promise<void> {
    const AT_ONCE = 64;
    const segments = Math.ceil(data.length / length);
    for (let first = 0; first < segments; first += AT_ONCE) {
      const count = Math.min(AT_ONCE, segments - first);
      const made = await Promise.all(
        Array.from({ length: count }, (_, i) => {
          const from = (first + i) * length;
          return this.encrypt(ivOf(first + i), wholeBlocks(data.subarray(from, from + length)));
        }),
      );
      made.forEach((segment, i) => out.set(segment, at + (first + i) * length));
    }
  }
}

/** `data` with zeros behind it up to the end of a block. */
export function wholeBlocks(data: Uint8Array): Uint8Array {
  if (data.length % AES_BLOCK === 0) {
    return data;
  }
  const out = new Uint8Array(Math.ceil(data.length / AES_BLOCK) * AES_BLOCK);
  out.set(data);
  return out;
}

/** `bytes` cut or filled up with `filler` to `length`. */
export function fitted(bytes: Uint8Array, length: number, filler = 0x36): Uint8Array {
  const out = new Uint8Array(length).fill(filler);
  out.set(bytes.subarray(0, length));
  return out;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    different |= a[i] ^ b[i];
  }
  return different === 0;
}

/** The keyed hash of `data`. */
export async function hmacOf(
  { subtle }: CipherDeps,
  { name }: HashAlgorithm,
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const imported = await subtle.importKey('raw', own(key), { name: 'HMAC', hash: name }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', imported, own(data)));
}

/** A password as the format hashes it: two bytes for each of its UTF-16 units. */
export function passwordBytes(password: string): Uint8Array {
  const out = new Uint8Array(password.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < password.length; i++) {
    view.setUint16(i * 2, password.charCodeAt(i), true);
  }
  return out;
}

/** `value` in four bytes. */
export function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}
