// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  entryNamed,
  readCompoundFile,
  writeCompoundFile,
} from '../../../../../src/core/interchange/xlsx/encrypted/compound-file';
import {
  holdsEncryptedXlsx,
  readEncryptedXlsx,
  type OpenedXlsx,
} from '../../../../../src/core/interchange/xlsx/encrypted/file';
import {
  agileFile,
  standardFile,
  storage,
  stream,
  type AgileOptions,
} from '../../../../support/encrypted-xlsx';

const PASSWORD = 'Test pass 1';
const content = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 17 + (i >> 12)) & 0xff);
const BOOK = content(10_000);

async function open(bytes: Uint8Array, password = PASSWORD): Promise<OpenedXlsx> {
  const file = readEncryptedXlsx(bytes);
  if (!file?.ok) {
    throw new Error(`not to be opened: ${file?.error}`);
  }
  return file.open(password);
}

const errorOf = (bytes: Uint8Array): string | undefined => {
  const file = readEncryptedXlsx(bytes);
  return file && !file.ok ? file.error : undefined;
};

/** What the file holds, or why it does not open. */
async function read(bytes: Uint8Array, password?: string): Promise<Uint8Array | string> {
  const opened = await open(bytes, password);
  return opened.ok ? opened.bytes : opened.error;
}

const infoOf = (bytes: Uint8Array): string =>
  Buffer.from(entryNamed(readCompoundFile(bytes)!, 'EncryptionInfo')!.data!).toString('latin1');

describe('a password-protected .xlsx file', () => {
  it('is told from other files without its password', () => {
    expect(readEncryptedXlsx(content(1000))).toBeNull();
    expect(errorOf(writeCompoundFile(storage('Root Entry', [stream('Workbook', content(5000))])))).toBe(
      'not-encrypted',
    );
    const managed = storage('Root Entry', [stream('EncryptedPackage', content(5000))]);
    expect(errorOf(writeCompoundFile(managed))).toBe('unsupported');
    expect(errorOf(agileFile(BOOK, PASSWORD).subarray(0, 3000))).toBe('damaged');
    const file = readEncryptedXlsx(agileFile(BOOK, PASSWORD), null);
    expect(file).toEqual({ ok: false, error: 'needs-webcrypto' });
    expect(holdsEncryptedXlsx(agileFile(BOOK, PASSWORD))).toBe(true);
    expect(holdsEncryptedXlsx(writeCompoundFile(storage('Root Entry', [stream('Workbook', BOOK)])))).toBe(
      false,
    );
  });

  it.each<AgileOptions>([
    {},
    { hash: 'SHA1', keyBits: 128 },
    { hash: 'SHA256', keyBits: 256 },
    { hash: 'SHA384', keyBits: 128 },
    { hash: 'SHA1', keyBits: 256 }, // a key longer than the hash
    { unsigned: true },
    { rounds: 0 },
  ])('opens with its password, and is saved with it again: %o', async (options) => {
    const bytes = agileFile(BOOK, PASSWORD, options);
    expect(await read(bytes, 'Test pass 2')).toBe('wrong-password');
    const opened = await open(bytes);
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.bytes).toEqual(BOOK);

    const changed = content(8192);
    const saved = (await opened.encryption.seal(changed))!;
    expect(await read(saved)).toEqual(changed);
    expect(await read(saved, 'Test pass 2')).toBe('wrong-password');
    // The way it is encrypted stays the file's own; its salt and signature are new.
    const parts = (xml: string): string[] =>
      xml.replace(/(?:saltValue|encryptedHmac\w+)="[^"]*"/, '').split('<');
    expect(parts(infoOf(saved)).filter((part) => !parts(infoOf(bytes)).includes(part)).length).toBeLessThan(
      3,
    );
    const again = (await opened.encryption.seal(changed))!;
    expect(infoOf(again)).not.toBe(infoOf(saved));
    expect(await read(again)).toEqual(changed);
  });

  it.each([0, 1, 15, 16, 4095, 4096, 4097, 300_001])('keeps a workbook of %i bytes', async (length) => {
    const opened = await open(agileFile(content(length), PASSWORD));
    if (!opened.ok) throw new Error(opened.error);
    expect(Buffer.compare(opened.bytes, content(length))).toBe(0);
    const saved = (await opened.encryption.seal(opened.bytes))!;
    expect(Buffer.compare((await read(saved)) as Uint8Array, content(length))).toBe(0);
  });

  it.each([128, 256])('opens the older kind with %i bits, and saves it as the newer one', async (keyBits) => {
    const bytes = standardFile(BOOK, PASSWORD, keyBits);
    expect(await read(bytes, 'test pass 1')).toBe('wrong-password');
    const opened = await open(bytes);
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.bytes).toEqual(BOOK);
    const saved = (await opened.encryption.seal(BOOK))!;
    expect(infoOf(saved)).toContain('hashAlgorithm="SHA512"');
    expect(await read(saved)).toEqual(BOOK);
    expect(await read(saved, 'test pass 1')).toBe('wrong-password');
  });

  it('opens one LibreOffice wrote, with an accent typed either way', async () => {
    const bytes = readFileSync('tests/fixtures/xlsx/libreoffice-password.xlsx');
    for (const password of ['café 予算', 'cafe\u0301 予算']) {
      const opened = await open(bytes, password);
      expect(opened.ok && Buffer.from(opened.bytes.subarray(0, 2)).toString()).toBe('PK');
    }
    expect(await read(bytes, 'cafe 予算')).toBe('wrong-password');
  });

  it('keeps what else the file holds', async () => {
    const beside = [
      stream('Note', content(70)),
      storage('\u0006DataSpaces', [stream('Version', content(76))]),
    ];
    const opened = await open(agileFile(BOOK, PASSWORD, { beside }));
    if (!opened.ok) throw new Error(opened.error);
    const root = readCompoundFile((await opened.encryption.seal(BOOK))!)!;
    expect(root.children.map(({ name }) => name).sort()).toEqual([
      '\u0006DataSpaces',
      'EncryptedPackage',
      'EncryptionInfo',
      'Note',
    ]);
    expect(entryNamed(root, 'Note')!.data).toEqual(content(70));
    expect(entryNamed(entryNamed(root, '\u0006DataSpaces')!, 'Version')!.data).toEqual(content(76));
  });

  it('refuses a workbook that was changed', async () => {
    const bytes = agileFile(BOOK, PASSWORD);
    const sealed = entryNamed(readCompoundFile(bytes)!, 'EncryptedPackage')!.data!;
    sealed[sealed.length - 20] ^= 1; // a view of the file's own bytes
    expect(await read(bytes)).toBe('damaged');
    const older = standardFile(BOOK, PASSWORD);
    entryNamed(readCompoundFile(older)!, 'EncryptedPackage')!.data![2] = 9; // longer than what follows
    expect(await read(older)).toBe('damaged');
  });

  it.each([
    ['another cipher', /cipherAlgorithm="AES"/g, 'cipherAlgorithm="RC2"'],
    ['another chaining', /ChainingModeCBC/g, 'ChainingModeCFB'],
    ['another hash', /hashAlgorithm="SHA512"/g, 'hashAlgorithm="WHIRLPOOL"'],
    ['more rounds than anyone waits for', /spinCount="\d+"/, 'spinCount="2000000000"'],
    ['no password', /spinCount="\d+"/, ''],
    ['a key of no length', /keyBits="256"/g, 'keyBits="0"'],
    ['no text at all', /^[^]*$/, ''],
    ['a salt that is not Base64', /saltValue="/g, 'saltValue="*'],
    ['a key that is not in whole blocks', /encryptedKeyValue="[^"]*"/, 'encryptedKeyValue="AAAA"'],
  ])('says that it cannot open %s', (_, from, to) => {
    expect(errorOf(agileFile(BOOK, PASSWORD, { change: (xml) => xml.replace(from, to) }))).toBe(
      'unsupported',
    );
  });

  it('leaves the other ways to its key as they are', async () => {
    const certificate =
      '<keyEncryptor uri="http://schemas.microsoft.com/office/2006/keyEncryptor/certificate"><c:encryptedKey xmlns:c="x" encryptedKeyValue="AAAA"/></keyEncryptor>';
    const change = (xml: string): string => xml.replace('<keyEncryptors>', `<keyEncryptors>${certificate}`);
    const opened = await open(agileFile(BOOK, PASSWORD, { change }));
    if (!opened.ok) throw new Error(opened.error);
    expect(infoOf((await opened.encryption.seal(BOOK))!)).toContain(certificate);
  });
});
