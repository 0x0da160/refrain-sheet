// SPDX-License-Identifier: MIT
/**
 * "Standard" encryption ([MS-OFFCRYPTO] 2.3.4.5 to 2.3.4.9), what Excel 2007
 * writes. The password itself makes the key, through 50,000 rounds of SHA-1,
 * and nothing tells whether the workbook was changed. It is only read: a save
 * writes the newer kind (`agile.ts`).
 */
import { AES_BLOCK, BlockCipher, passwordBytes, sameBytes, u32, type CipherDeps } from './cipher';
import { sizeOf } from './agile';
import { hashedAgain, hashOf, SHA1 } from './hash';

const ROUNDS = 50_000;
const SALT_SIZE = 16;
/** The length of the workbook stands before it. */
const SIZE_FIELD = 8;
/** AES with keys of 128, 192 and 256 bits. */
const AES_IDS = new Set([0x660e, 0x660f, 0x6610]);

export interface StandardInfo {
  /** The length of the key in bytes. */
  keySize: number;
  salt: Uint8Array;
  verifier: Uint8Array;
  verifierHash: Uint8Array;
}

/** What the stream `info` says behind its version, or null when it asks for something this app does not do. */
export function readStandardInfo(info: Uint8Array): StandardInfo | null {
  const view = new DataView(info.buffer, info.byteOffset, info.byteLength);
  if (info.length < 12) {
    return null;
  }
  const verifierAt = 12 + view.getUint32(8, true);
  if (verifierAt < 44 || info.length < verifierAt + 72) {
    return null;
  }
  const algorithm = view.getUint32(20, true);
  const keySize = view.getUint32(28, true) / 8;
  if (!AES_IDS.has(algorithm) || ![16, 24, 32].includes(keySize)) {
    return null;
  }
  if (view.getUint32(verifierAt, true) !== SALT_SIZE) {
    return null;
  }
  const at = (from: number, length: number): Uint8Array =>
    info.slice(verifierAt + from, verifierAt + from + length);
  return { keySize, salt: at(4, 16), verifier: at(20, 16), verifierHash: at(40, 32) };
}

/** `hash` turned into as many bytes as a key of any length takes. */
function stretched(hash: Uint8Array): Uint8Array {
  const half = (filler: number): Uint8Array =>
    hashOf(
      SHA1,
      new Uint8Array(64).fill(filler).map((byte, i) => byte ^ (hash[i] ?? 0)),
    );
  const out = new Uint8Array(SHA1.size * 2);
  out.set(half(0x36));
  out.set(half(0x5c), SHA1.size);
  return out;
}

/** What opens the workbook, or why `password` does not give it. */
export async function standardCipher(
  deps: CipherDeps,
  { keySize, salt, verifier, verifierHash }: StandardInfo,
  password: string,
): Promise<BlockCipher | 'wrong-password' | 'unsupported'> {
  const spun = await hashedAgain(SHA1, hashOf(SHA1, salt, passwordBytes(password)), ROUNDS);
  const key = stretched(hashOf(SHA1, spun, u32(0))).subarray(0, keySize);
  const cipher = await BlockCipher.open(deps, key);
  if (!cipher) {
    return 'unsupported';
  }
  const own = hashOf(SHA1, await cipher.decryptUnchained(verifier));
  const expected = (await cipher.decryptUnchained(verifierHash)).subarray(0, SHA1.size);
  return sameBytes(own, expected) ? cipher : 'wrong-password';
}

/** The workbook in the stream `sealed`. */
export async function openStandard(cipher: BlockCipher, sealed: Uint8Array): Promise<Uint8Array | 'damaged'> {
  const size = sizeOf(sealed);
  const blocks = sealed.subarray(SIZE_FIELD, sealed.length - ((sealed.length - SIZE_FIELD) % AES_BLOCK));
  if (size === null || size > blocks.length) {
    return 'damaged';
  }
  return (await cipher.decryptUnchained(blocks)).subarray(0, size);
}
