// SPDX-License-Identifier: MIT
/**
 * "Agile" encryption ([MS-OFFCRYPTO] 2.3.4.10 to 2.3.4.15), what Excel 2010
 * and later write. A random key encrypts the workbook, in segments of 4,096
 * bytes, and the password encrypts that key. An XML text beside the workbook
 * says how. A save keeps the key and what the password makes of it, so it
 * needs no password; it draws the salt anew and signs the result.
 */
import { withAttr } from '../raw-xml';
import { child, descend, numAttr, parseXml, XML_DECLARATION, type XmlNode } from '../xml';
import {
  AES_BLOCK,
  BlockCipher,
  fitted,
  hmacOf,
  passwordBytes,
  sameBytes,
  u32,
  wholeBlocks,
  type CipherDeps,
} from './cipher';
import { HASHES, hashedAgain, hashOf, SHA512, type HashAlgorithm } from './hash';

const SEGMENT = 4096;
/** The length of the workbook stands before it. */
const SIZE_FIELD = 8;
/** Ten times what Excel writes. A file that asks for more only makes the user wait. */
const MAX_ROUNDS = 1_000_000;
const MAX_SALT = 1024;

// What tells the keys made of one hash apart.
const FOR_VERIFIER = Uint8Array.of(0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79);
const FOR_VERIFIER_HASH = Uint8Array.of(0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e);
const FOR_KEY = Uint8Array.of(0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6);
const FOR_HMAC_KEY = Uint8Array.of(0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6);
const FOR_HMAC_VALUE = Uint8Array.of(0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33);

const ENCRYPTION_NS = 'http://schemas.microsoft.com/office/2006/encryption';
const PASSWORD_NS = 'http://schemas.microsoft.com/office/2006/keyEncryptor/password';

/** How something is encrypted. */
interface Scheme {
  hash: HashAlgorithm;
  /** The length of the key in bytes. */
  keySize: number;
  salt: Uint8Array;
}

export interface AgileInfo {
  /** The text as the file has it, to be saved with a new salt and signature. */
  xml: string;
  /** How the workbook is encrypted. */
  data: Scheme;
  /** The key and the value that sign the workbook, encrypted; null in a file without a signature. */
  signature: { key: Uint8Array; value: Uint8Array } | null;
  /** How the password encrypts the workbook's key. */
  password: Scheme & {
    rounds: number;
    verifier: Uint8Array;
    verifierHash: Uint8Array;
    key: Uint8Array;
  };
}

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** The bytes of `text`, or null when there is none or it is not Base64. */
function fromBase64(text: string | undefined): Uint8Array | null {
  try {
    return text ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) : null;
  } catch {
    return null;
  }
}

/** The bytes of `text` when they are whole blocks. */
function blocksIn(text: string | undefined): Uint8Array | null {
  const bytes = fromBase64(text);
  return bytes && bytes.length % AES_BLOCK === 0 ? bytes : null;
}

function schemeIn(node: XmlNode | undefined): Scheme | null {
  const {
    cipherAlgorithm,
    cipherChaining,
    hashAlgorithm = '',
    keyBits,
    blockSize,
    saltValue,
  } = node?.attrs ?? {};
  const salt = fromBase64(saltValue);
  const hash = HASHES[hashAlgorithm.replace('-', '').toUpperCase()];
  const keySize = (numAttr(keyBits) ?? 0) / 8;
  return cipherAlgorithm === 'AES' &&
    cipherChaining === 'ChainingModeCBC' &&
    numAttr(blockSize) === AES_BLOCK &&
    [16, 24, 32].includes(keySize) &&
    hash &&
    salt &&
    salt.length <= MAX_SALT
    ? { hash, keySize, salt }
    : null;
}

/** What `xml` says, or null when it asks for something this app does not do. */
export function readAgileInfo(xml: string): AgileInfo | null {
  const root = parseXml(xml) ?? undefined;
  const data = schemeIn(child(root, 'keyData'));
  // A file may name more ways to its key, such as a certificate. The password's has these values.
  const own = child(root, 'keyEncryptors')
    ?.children.map((encryptor) => descend(encryptor, 'encryptedKey'))
    .find((node) => node?.attrs.spinCount !== undefined);
  const password = schemeIn(own);
  const rounds = numAttr(own?.attrs.spinCount);
  const verifier = blocksIn(own?.attrs.encryptedVerifierHashInput);
  const verifierHash = blocksIn(own?.attrs.encryptedVerifierHashValue);
  const key = blocksIn(own?.attrs.encryptedKeyValue);
  if (!data || !password || rounds === null || !(rounds >= 0 && rounds <= MAX_ROUNDS)) {
    return null;
  }
  if (!verifier || !verifierHash || !key || key.length < data.keySize) {
    return null;
  }
  const signed = child(root, 'dataIntegrity')?.attrs;
  const signature = signed && {
    key: blocksIn(signed.encryptedHmacKey) ?? new Uint8Array(),
    value: blocksIn(signed.encryptedHmacValue) ?? new Uint8Array(),
  };
  return {
    xml,
    data,
    signature: signature ?? null,
    password: { ...password, rounds, verifier, verifierHash, key },
  };
}

/** The three keys `password` makes: for the two halves of the test of it, and for the workbook's key. */
async function passwordCiphers(
  deps: CipherDeps,
  { hash, keySize, salt, rounds }: Scheme & { rounds: number },
  password: string,
): Promise<BlockCipher[] | null> {
  const spun = await hashedAgain(hash, hashOf(hash, salt, passwordBytes(password)), rounds);
  const ciphers = await Promise.all(
    [FOR_VERIFIER, FOR_VERIFIER_HASH, FOR_KEY].map((purpose) =>
      BlockCipher.open(deps, fitted(hashOf(hash, spun, purpose), keySize)),
    ),
  );
  return ciphers.every((cipher) => cipher !== null) ? ciphers : null;
}

/** The key of the workbook, or why `password` does not give it. */
export async function agileKey(
  deps: CipherDeps,
  { password: scheme, data }: AgileInfo,
  password: string,
): Promise<Uint8Array | 'wrong-password' | 'unsupported'> {
  const ciphers = await passwordCiphers(deps, scheme, password);
  if (!ciphers) {
    return 'unsupported';
  }
  const { hash, salt } = scheme;
  const iv = fitted(salt, AES_BLOCK);
  const [forVerifier, forHash, forKey] = ciphers;
  const verifier = (await forVerifier.decrypt(iv, scheme.verifier)).subarray(0, salt.length);
  const expected = (await forHash.decrypt(iv, scheme.verifierHash)).subarray(0, hash.size);
  return sameBytes(hashOf(hash, verifier), expected)
    ? (await forKey.decrypt(iv, scheme.key)).slice(0, data.keySize)
    : 'wrong-password';
}

/** What the block numbered or named `about` is chained to. */
const ivFor = ({ hash, salt }: Scheme, about: Uint8Array): Uint8Array =>
  fitted(hashOf(hash, salt, about), AES_BLOCK);

/** The workbook in the stream `sealed`, or why it cannot be had with `key`. */
export async function openAgile(
  deps: CipherDeps,
  { data, signature }: AgileInfo,
  key: Uint8Array,
  sealed: Uint8Array,
): Promise<Uint8Array | 'unsupported' | 'damaged'> {
  const cipher = await BlockCipher.open(deps, key);
  if (!cipher) {
    return 'unsupported';
  }
  if (signature) {
    const { hash } = data;
    const signingKey = await cipher.decrypt(ivFor(data, FOR_HMAC_KEY), signature.key);
    const value = await cipher.decrypt(ivFor(data, FOR_HMAC_VALUE), signature.value);
    const own = await hmacOf(deps, hash, signingKey.subarray(0, hash.size), sealed);
    if (!sameBytes(own, value.subarray(0, hash.size))) {
      return 'damaged';
    }
  }
  const size = sizeOf(sealed);
  const blocks = sealed.subarray(SIZE_FIELD, sealed.length - ((sealed.length - SIZE_FIELD) % AES_BLOCK));
  if (size === null || size > blocks.length) {
    return 'damaged';
  }
  const plain = await cipher.decryptSegments(blocks, SEGMENT, (segment) => ivFor(data, u32(segment)));
  return plain.subarray(0, size);
}

/** The length of the workbook that the stream `sealed` starts with, or null when it is not one. */
export function sizeOf(sealed: Uint8Array): number | null {
  if (sealed.length < SIZE_FIELD) {
    return null;
  }
  const view = new DataView(sealed.buffer, sealed.byteOffset, SIZE_FIELD);
  return view.getUint32(4, true) === 0 ? view.getUint32(0, true) : null;
}

/** `plain` as a stream that `key` opens, and the text that goes with it. */
export async function sealAgile(
  deps: CipherDeps,
  info: AgileInfo,
  key: Uint8Array,
  plain: Uint8Array,
): Promise<{ sealed: Uint8Array; info: AgileInfo } | null> {
  const cipher = await BlockCipher.open(deps, key);
  if (!cipher) {
    return null;
  }
  const { hash } = info.data;
  const data: Scheme = { ...info.data, salt: deps.random(info.data.salt.length) };
  const sealed = new Uint8Array(SIZE_FIELD + Math.ceil(plain.length / AES_BLOCK) * AES_BLOCK);
  new DataView(sealed.buffer).setUint32(0, plain.length, true);
  await cipher.encryptSegments(plain, SEGMENT, (n) => ivFor(data, u32(n)), sealed, SIZE_FIELD);

  const signingKey = deps.random(hash.size);
  const own = await hmacOf(deps, hash, signingKey, sealed);
  const signature = {
    key: await cipher.encrypt(ivFor(data, FOR_HMAC_KEY), wholeBlocks(signingKey)),
    value: await cipher.encrypt(ivFor(data, FOR_HMAC_VALUE), wholeBlocks(own)),
  };
  const xml = info.xml
    .replace(/<(?:[\w.-]+:)?keyData\b[^>]*>/, (tag) => withAttr(tag, 'saltValue', toBase64(data.salt)))
    .replace(/<(?:[\w.-]+:)?dataIntegrity\b[^>]*>/, (tag) =>
      withAttr(
        withAttr(tag, 'encryptedHmacKey', toBase64(signature.key)),
        'encryptedHmacValue',
        toBase64(signature.value),
      ),
    );
  return { sealed, info: { ...info, xml, data, signature: info.signature && signature } };
}

/** A new key that `password` opens, with what Excel uses today: AES with 256 bits, and 100,000 rounds of SHA-512. */
export async function newAgile(
  deps: CipherDeps,
  password: string,
): Promise<{ info: AgileInfo; key: Uint8Array } | null> {
  const [hash, keySize, rounds, saltSize] = [SHA512, 32, 100_000, 16];
  const scheme = { hash, keySize, salt: deps.random(saltSize), rounds };
  const ciphers = await passwordCiphers(deps, scheme, password);
  if (!ciphers) {
    return null;
  }
  const [forVerifier, forHash, forKey] = ciphers;
  const verifier = deps.random(saltSize);
  const key = deps.random(keySize);
  const iv = scheme.salt;
  const how =
    `saltSize="${saltSize}" blockSize="${AES_BLOCK}" keyBits="${keySize * 8}" hashSize="${hash.size}"` +
    ' cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512"';
  const empty = toBase64(new Uint8Array(saltSize)); // replaced with every save
  const xml =
    `${XML_DECLARATION.replace('\n', '\r\n')}<encryption xmlns="${ENCRYPTION_NS}" xmlns:p="${PASSWORD_NS}">` +
    `<keyData ${how} saltValue="${empty}"/><dataIntegrity encryptedHmacKey="${empty}" encryptedHmacValue="${empty}"/>` +
    `<keyEncryptors><keyEncryptor uri="${PASSWORD_NS}"><p:encryptedKey spinCount="${rounds}" ${how}` +
    ` saltValue="${toBase64(scheme.salt)}"` +
    ` encryptedVerifierHashInput="${toBase64(await forVerifier.encrypt(iv, verifier))}"` +
    ` encryptedVerifierHashValue="${toBase64(await forHash.encrypt(iv, hashOf(hash, verifier)))}"` +
    ` encryptedKeyValue="${toBase64(await forKey.encrypt(iv, key))}"/></keyEncryptor></keyEncryptors></encryption>`;
  const info = readAgileInfo(xml);
  return info && { info, key };
}
