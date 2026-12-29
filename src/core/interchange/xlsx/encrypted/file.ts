// SPDX-License-Identifier: MIT
/**
 * A `.xlsx` file protected with a password to open: the workbook, a whole
 * `.xlsx` file, stands encrypted in a compound file. Opening takes two steps,
 * as with an encrypted `.rsf` file. {@link readEncryptedXlsx} looks at the
 * file without a password, so that one is asked for only when it can help,
 * and `open` then tries the password. A save goes through the
 * {@link XlsxEncryption} it gives, so the file stays protected with the same
 * password. Only keys are kept, in memory, never the password.
 */
import { agileKey, newAgile, openAgile, readAgileInfo, sealAgile, type AgileInfo } from './agile';
import type { CipherDeps } from './cipher';
import {
  entryNamed,
  isCompoundFile,
  readCompoundFile,
  writeCompoundFile,
  type CompoundEntry,
} from './compound-file';
import { openStandard, readStandardInfo, standardCipher } from './standard';

const INFO = 'EncryptionInfo';
const WORKBOOK = 'EncryptedPackage';
/** What stands before the text of the newer kind: version 4.4 and what follows from it. */
const AGILE_HEAD = Uint8Array.of(4, 0, 4, 0, 0x40, 0, 0, 0);

export type XlsxEncryptionError =
  /** A compound file without an encrypted workbook, such as an `.xls` file. */
  | 'not-encrypted'
  /** A kind, a cipher or a size this app or this browser does not do. */
  | 'unsupported'
  | 'needs-webcrypto'
  | 'damaged';

export type OpenedXlsx =
  | { ok: true; bytes: Uint8Array; encryption: XlsxEncryption }
  | { ok: false; error: XlsxEncryptionError | 'wrong-password' };

export type EncryptedXlsx =
  { ok: true; open(password: string): Promise<OpenedXlsx> } | { ok: false; error: XlsxEncryptionError };

/** The browser's WebCrypto, or null on a page that has none (one that is not a secure context). */
function webCipherDeps(): CipherDeps | null {
  const { crypto } = globalThis;
  return crypto?.subtle
    ? {
        subtle: crypto.subtle,
        random: (length) => crypto.getRandomValues(new Uint8Array(length)),
      }
    : null;
}

/** What a file is saved with again after it was opened. */
export class XlsxEncryption {
  constructor(
    private readonly deps: CipherDeps,
    /** The compound file without the two streams a save writes. */
    private readonly around: CompoundEntry,
    private info: AgileInfo,
    private readonly key: Uint8Array,
  ) {}

  /** `workbook`, a whole `.xlsx` file, as the protected file; null when it cannot be encrypted. */
  async seal(workbook: Uint8Array): Promise<Uint8Array | null> {
    const made = await sealAgile(this.deps, this.info, this.key, workbook);
    if (!made) {
      return null;
    }
    this.info = made.info;
    const text = new TextEncoder().encode(made.info.xml);
    const info = new Uint8Array(AGILE_HEAD.length + text.length);
    info.set(AGILE_HEAD);
    info.set(text, AGILE_HEAD.length);
    const streams = [
      [INFO, info],
      [WORKBOOK, made.sealed],
    ] as const;
    return writeCompoundFile({
      ...this.around,
      children: [
        ...this.around.children,
        ...streams.map(([name, data]) => ({ name, data, children: [], about: new Uint8Array() })),
      ],
    });
  }
}

/** The file `bytes` is as far as it can be told without its password, or null when it is no compound file. */
export function readEncryptedXlsx(
  bytes: Uint8Array,
  deps: CipherDeps | null = webCipherDeps(),
): EncryptedXlsx | null {
  if (!isCompoundFile(bytes)) {
    return null;
  }
  const fail = (error: XlsxEncryptionError): EncryptedXlsx => ({ ok: false, error });
  const root = readCompoundFile(bytes);
  if (!root) {
    return fail('damaged');
  }
  const workbook = entryNamed(root, WORKBOOK)?.data;
  if (!workbook) {
    return fail('not-encrypted');
  }
  const head = entryNamed(root, INFO)?.data;
  if (!head || head.length < AGILE_HEAD.length) {
    return fail('unsupported'); // the key is with a server, not in the file
  }
  if (!deps) {
    return fail('needs-webcrypto');
  }
  const around: CompoundEntry = {
    ...root,
    children: root.children.filter(({ data }) => data !== workbook && data !== head),
  };
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const [major, minor] = [view.getUint16(0, true), view.getUint16(2, true)];
  const attempt =
    major === 4 && minor === 4
      ? newer(deps, around, new TextDecoder().decode(head.subarray(AGILE_HEAD.length)), workbook)
      : [2, 3, 4].includes(major) && minor === 2
        ? older(deps, around, head, workbook)
        : null;
  if (!attempt) {
    return fail('unsupported');
  }
  return {
    ok: true,
    open: async (password) => {
      const opened = await attempt(password);
      // Some keyboards write an accent as a letter of its own, which makes another password of the same look.
      const composed = password.normalize('NFC');
      return opened.ok || opened.error !== 'wrong-password' || composed === password
        ? opened
        : attempt(composed);
    },
  };
}

type Attempt = (password: string) => Promise<OpenedXlsx>;

/** How a file of the newer kind is opened, or null when `xml` asks for something this app does not do. */
function newer(deps: CipherDeps, around: CompoundEntry, xml: string, workbook: Uint8Array): Attempt | null {
  const info = readAgileInfo(xml);
  return (
    info &&
    (async (password) => {
      const key = await agileKey(deps, info, password);
      if (typeof key === 'string') {
        return { ok: false, error: key };
      }
      const bytes = await openAgile(deps, info, key, workbook);
      return typeof bytes === 'string'
        ? { ok: false, error: bytes }
        : { ok: true, bytes, encryption: new XlsxEncryption(deps, around, info, key) };
    })
  );
}

/** How a file of the older kind is opened. It is saved as one of the newer kind, with the same password. */
function older(
  deps: CipherDeps,
  around: CompoundEntry,
  head: Uint8Array,
  workbook: Uint8Array,
): Attempt | null {
  const info = readStandardInfo(head);
  return (
    info &&
    (async (password) => {
      const cipher = await standardCipher(deps, info, password);
      if (typeof cipher === 'string') {
        return { ok: false, error: cipher };
      }
      const bytes = await openStandard(cipher, workbook);
      if (typeof bytes === 'string') {
        return { ok: false, error: bytes };
      }
      const made = await newAgile(deps, password);
      return made
        ? { ok: true, bytes, encryption: new XlsxEncryption(deps, around, made.info, made.key) }
        : { ok: false, error: 'unsupported' };
    })
  );
}

/** Whether `bytes` are a file with an encrypted workbook or document in it. */
export function holdsEncryptedXlsx(bytes: Uint8Array): boolean {
  const root = readCompoundFile(bytes);
  return root !== null && entryNamed(root, WORKBOOK) !== undefined;
}
