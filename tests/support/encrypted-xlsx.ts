// SPDX-License-Identifier: MIT
/**
 * Password-protected `.xlsx` files as other applications write them, made
 * with Node's own hashes and ciphers instead of the app's, so that a mistake
 * made twice in the app does not pass.
 */
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import {
  writeCompoundFile,
  type CompoundEntry,
} from '../../src/core/interchange/xlsx/encrypted/compound-file';

export const stream = (name: string, data: Uint8Array): CompoundEntry => ({
  name,
  data,
  children: [],
  about: new Uint8Array(36),
});

export const storage = (name: string, children: CompoundEntry[]): CompoundEntry => ({
  name,
  data: null,
  children,
  about: new Uint8Array(36),
});

const le32 = (value: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
};
const sized = (plain: Uint8Array): Buffer => Buffer.concat([le32(plain.length), le32(0)]);
/** Bytes that are not the same twice, and the same with every run. */
const noise = (length: number, seed: number): Buffer =>
  Buffer.from(Uint8Array.from({ length }, (_, i) => (i * 167 + seed * 89 + 13) & 0xff));
const fit = (bytes: Buffer, length: number): Buffer =>
  Buffer.concat([bytes, Buffer.alloc(length, 0x36)]).subarray(0, length);
const blocks = (bytes: Uint8Array): Buffer =>
  Buffer.concat([bytes, Buffer.alloc((16 - (bytes.length % 16)) % 16)]);

function aes(mode: 'cbc' | 'ecb', key: Buffer, iv: Buffer | null, data: Uint8Array): Buffer {
  const cipher = createCipheriv(`aes-${key.length * 8}-${mode}`, key, iv);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(blocks(data)), cipher.final()]);
}

export interface AgileOptions {
  hash?: 'SHA1' | 'SHA256' | 'SHA384' | 'SHA512';
  keyBits?: number;
  rounds?: number;
  /** Leaves out the signature. */
  unsigned?: boolean;
  /** Changes the text that says how the file is encrypted. */
  change?: (xml: string) => string;
  /** What else the file holds beside the two streams. */
  beside?: CompoundEntry[];
}

/** `plain` as Excel 2010 and later write it with a password. */
export function agileFile(
  plain: Uint8Array,
  password: string,
  {
    hash = 'SHA512',
    keyBits = 256,
    rounds = 1000,
    unsigned,
    change = (xml) => xml,
    beside = [],
  }: AgileOptions = {},
): Uint8Array {
  const h = (...parts: Uint8Array[]): Buffer => {
    const made = createHash(hash.toLowerCase());
    parts.forEach((part) => made.update(part));
    return made.digest();
  };
  const size = h().length;
  const [dataSalt, salt] = [noise(16, 1), noise(16, 2)];
  const [verifier, key, signingKey] = [noise(16, 3), noise(keyBits / 8, 4), noise(size, 5)];
  let spun = h(salt, Buffer.from(password, 'utf16le'));
  for (let round = 0; round < rounds; round++) {
    spun = h(le32(round), spun);
  }
  const byPassword = (purpose: string, data: Uint8Array): string =>
    aes('cbc', fit(h(spun, Buffer.from(purpose, 'hex')), keyBits / 8), salt, data).toString('base64');
  const iv = (about: Uint8Array): Buffer => fit(h(dataSalt, about), 16);

  const segments: Buffer[] = [sized(plain)];
  for (let at = 0; at < plain.length; at += 4096) {
    segments.push(aes('cbc', key, iv(le32(at / 4096)), plain.subarray(at, at + 4096)));
  }
  const sealed = Buffer.concat(segments);
  const signature = createHmac(hash.toLowerCase(), signingKey).update(sealed).digest();
  const signed = (purpose: string, data: Uint8Array): string =>
    aes('cbc', key, iv(Buffer.from(purpose, 'hex')), data).toString('base64');

  const how = `saltSize="16" blockSize="16" keyBits="${keyBits}" hashSize="${size}" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="${hash}"`;
  const xml = change(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
      '<encryption xmlns="http://schemas.microsoft.com/office/2006/encryption" xmlns:p="http://schemas.microsoft.com/office/2006/keyEncryptor/password">' +
      `<keyData ${how} saltValue="${dataSalt.toString('base64')}"/>` +
      (unsigned
        ? ''
        : `<dataIntegrity encryptedHmacKey="${signed('5fb2ad010cb9e1f6', signingKey)}" encryptedHmacValue="${signed('a0677f02b22c8433', signature)}"/>`) +
      '<keyEncryptors><keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password">' +
      `<p:encryptedKey spinCount="${rounds}" ${how} saltValue="${salt.toString('base64')}"` +
      ` encryptedVerifierHashInput="${byPassword('fea7d2763b4b9e79', verifier)}"` +
      ` encryptedVerifierHashValue="${byPassword('d7aa0f6d3061344e', h(verifier))}"` +
      ` encryptedKeyValue="${byPassword('146e0be7abacd0d6', key)}"/>` +
      '</keyEncryptor></keyEncryptors></encryption>',
  );
  const info = Buffer.concat([Buffer.from('0400040040000000', 'hex'), Buffer.from(xml)]);
  return writeCompoundFile(
    storage('Root Entry', [stream('EncryptionInfo', info), stream('EncryptedPackage', sealed), ...beside]),
  );
}

/** `plain` as Excel 2007 writes it with a password. */
export function standardFile(plain: Uint8Array, password: string, keyBits = 128): Uint8Array {
  const sha1 = (...parts: Uint8Array[]): Buffer => {
    const made = createHash('sha1');
    parts.forEach((part) => made.update(part));
    return made.digest();
  };
  const [salt, verifier] = [noise(16, 6), noise(16, 7)];
  let spun = sha1(salt, Buffer.from(password, 'utf16le'));
  for (let round = 0; round < 50_000; round++) {
    spun = sha1(le32(round), spun);
  }
  const last = sha1(spun, le32(0));
  const half = (filler: number): Buffer =>
    sha1(Buffer.alloc(64, filler).map((byte, i) => byte ^ (last[i] ?? 0)));
  const key = Buffer.concat([half(0x36), half(0x5c)]).subarray(0, keyBits / 8);

  const provider = Buffer.from('Microsoft Enhanced RSA and AES Cryptographic Provider\0', 'utf16le');
  const algorithm = { 128: 0x660e, 192: 0x660f, 256: 0x6610 }[keyBits] ?? 0;
  const header = [0x24, 0, algorithm, 0x8004, keyBits, 0x18, 0, 0].map(le32);
  const info = Buffer.concat([
    Buffer.from('0300020024000000', 'hex'),
    le32(32 + provider.length),
    ...header,
    provider,
    le32(16),
    salt,
    aes('ecb', key, null, verifier),
    le32(20),
    aes('ecb', key, null, sha1(verifier)),
  ]);
  const sealed = Buffer.concat([sized(plain), aes('ecb', key, null, plain)]);
  return writeCompoundFile(
    storage('Root Entry', [stream('EncryptionInfo', info), stream('EncryptedPackage', sealed)]),
  );
}
