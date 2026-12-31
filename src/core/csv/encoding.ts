// SPDX-License-Identifier: MIT
import Encoding from 'encoding-japanese';
import { runAtOnce, type PacedWork } from '../paced-work';
import { UTF16_BOMS, utf16WithoutBom, type Utf16Encoding } from './utf16';

/** Text encodings supported by Refrain Sheet, in the order choices list them. */
export const ENCODING_IDS = ['utf-8', 'shift_jis', 'euc-jp', 'utf-16le', 'utf-16be'] as const;
export type EncodingId = (typeof ENCODING_IDS)[number];

/**
 * The encodings offered to write a file in. UTF-16BE is read, and kept when
 * its file is saved, but nothing asks for a new file in it.
 */
export const WRITTEN_ENCODING_IDS = ENCODING_IDS.filter((id) => id !== 'utf-16be');

export const UTF8_BOM = new Uint8Array([0xef, 0xbb, 0xbf]);

/** True for UTF-16 in either byte order. */
export function isUtf16(encoding: EncodingId): encoding is Utf16Encoding {
  return encoding === 'utf-16le' || encoding === 'utf-16be';
}

/** The byte-order mark a file in `encoding` can start with, or null where there is none. */
function bomBytes(encoding: EncodingId): Uint8Array | null {
  return encoding === 'utf-8' ? UTF8_BOM : isUtf16(encoding) ? UTF16_BOMS[encoding] : null;
}

/** True when `bytes` start with the byte-order mark of `encoding`. */
export function startsWithBom(bytes: Uint8Array, encoding: EncodingId): boolean {
  const bom = bomBytes(encoding);
  return bom !== null && bytes.length >= bom.length && bom.every((byte, i) => bytes[i] === byte);
}

export interface EncodingDetection {
  encoding: EncodingId;
  hasBom: boolean;
  /** True when all of the file was already read as `encoding`, and nothing in it cannot be. */
  isClean?: true;
  /** Detection confidence was low; CP932 is presented as a candidate. */
  uncertain: boolean;
  /** The input looks like an encoding outside the supported range (UTF-32, ISO-2022-JP). */
  unsupportedCandidate: string | null;
}

export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return startsWithBom(bytes, 'utf-8');
}

/** How much of a file is decoded or looked through at once. */
const SCAN_CHUNK_BYTES = 1 << 20;

/**
 * Whether all of a file decodes without an error. It is decoded in parts:
 * the text of a whole large file takes as much memory again as the file.
 */
export function* checkClean(bytes: Uint8Array, encoding: EncodingId): PacedWork<boolean> {
  const decoder = new TextDecoder(DECODER_LABEL[encoding], { fatal: true });
  try {
    for (let at = 0; at < bytes.length; at += SCAN_CHUNK_BYTES) {
      decoder.decode(bytes.subarray(at, at + SCAN_CHUNK_BYTES), { stream: true });
      yield at / bytes.length;
    }
    decoder.decode();
    return true;
  } catch {
    return false;
  }
}

/** Broken characters after which a file that does not look like UTF-8 is not read any further. */
const ENOUGH_BROKEN = 1000;
/** What six Japanese characters add up to: with fewer, chance can make another encoding look like UTF-8. */
const ENOUGH_WHOLE = 12;

/**
 * True when `bytes`, which are not valid UTF-8, are UTF-8 all the same: a few
 * characters are broken, cut in half by a tool that counts bytes, among many
 * whole ones. Text in another encoding has some byte pairs that are UTF-8 by
 * chance, but at least about as many that are not, and next to no character of
 * three bytes, so one of those counts twice. A file with only a few such
 * characters is left to the Japanese encodings when it has no error in one.
 */
function* isUtf8WithBrokenCharacters(bytes: Uint8Array): PacedWork<boolean> {
  const decoder = new TextDecoder('utf-8');
  let whole = 0;
  let broken = 0;
  const count = (text: string): void => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 0xfffd) {
        broken += 1;
      } else if (code >= 0x80) {
        whole += code >= 0x800 ? 2 : 1;
      }
    }
  };
  for (let at = 0; at < bytes.length; at += SCAN_CHUNK_BYTES) {
    count(decoder.decode(bytes.subarray(at, at + SCAN_CHUNK_BYTES), { stream: true }));
    if (broken >= ENOUGH_BROKEN && broken * 4 > whole) {
      return false;
    }
    yield at / bytes.length;
  }
  count(decoder.decode());
  if (broken * 4 > whole) {
    return false;
  }
  return (
    whole >= ENOUGH_WHOLE ||
    !((yield* checkClean(bytes, 'shift_jis')) || (yield* checkClean(bytes, 'euc-jp')))
  );
}

/**
 * What `Encoding.detect` says of a file that is not UTF-8. That looks through
 * all of the file at once, several times, so a large file is looked at in
 * parts here: whole lines, whose ends are never half of a character. It is in
 * a Japanese encoding when each of its parts is. Only bytes that no such text
 * has ({@link hasControlByte}) can make it something else for where they are.
 */
function* detectWithoutUtf8(bytes: Uint8Array): PacedWork<string | false> {
  if (bytes.length <= SCAN_CHUNK_BYTES) {
    return Encoding.detect(bytes);
  }
  // In the order in which `Encoding.detect` looks for them.
  let left: Array<'EUCJP' | 'SJIS'> = ['EUCJP', 'SJIS'];
  for (let at = 0; at < bytes.length;) {
    let end = Math.min(at + SCAN_CHUNK_BYTES, bytes.length);
    while (end < bytes.length && bytes[end - 1] !== 0x0a && bytes[end - 1] !== 0x0d) {
      end += 1;
    }
    const part = bytes.subarray(at, end);
    if (hasControlByte(part)) {
      return Encoding.detect(bytes);
    }
    left = left.filter((encoding) => Encoding.detect(part, encoding) === encoding);
    at = end;
    yield at / bytes.length;
  }
  return left[0] ?? 'UNICODE';
}

/** Whether a byte is there that makes `Encoding.detect` take a file for a binary one, UTF-16, UTF-32 or ISO-2022-JP. */
function hasControlByte(bytes: Uint8Array): boolean {
  // A loop: `some` takes four times as long, for each byte of a large file.
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte <= 0x07 || byte === 0x1b || byte === 0xff) {
      return true;
    }
  }
  return false;
}

/** True for the UTF-32 byte-order marks; the little-endian one starts with UTF-16's. */
function isUtf32WithBom(bytes: Uint8Array): boolean {
  return [
    [0xff, 0xfe, 0, 0],
    [0, 0, 0xfe, 0xff],
  ].some((bom) => bytes.length >= 4 && bom.every((byte, i) => bytes[i] === byte));
}

/**
 * Detect the likely encoding of a file. A byte-order mark decides first;
 * then UTF-16 without one, by where its NUL bytes are; then UTF-8, also when
 * a few of its characters are broken; Japanese legacy encodings are detected
 * heuristically via encoding-japanese.
 * Detection never alters the input bytes. The work can pause, for a file that
 * may be large; {@link detectEncoding} does it at once.
 */
export function* findEncoding(bytes: Uint8Array): PacedWork<EncodingDetection> {
  if (hasUtf8Bom(bytes)) {
    return { encoding: 'utf-8', hasBom: true, uncertain: false, unsupportedCandidate: null };
  }
  if (isUtf32WithBom(bytes)) {
    return { encoding: 'shift_jis', hasBom: false, uncertain: true, unsupportedCandidate: 'UTF-32' };
  }
  for (const encoding of ['utf-16le', 'utf-16be'] as const) {
    if (startsWithBom(bytes, encoding)) {
      return { encoding, hasBom: true, uncertain: false, unsupportedCandidate: null };
    }
  }
  const utf16 = utf16WithoutBom(bytes);
  if (utf16 !== null) {
    return { encoding: utf16, hasBom: false, uncertain: false, unsupportedCandidate: null };
  }
  if (yield* checkClean(bytes, 'utf-8')) {
    return { encoding: 'utf-8', hasBom: false, isClean: true, uncertain: false, unsupportedCandidate: null };
  }
  if (yield* isUtf8WithBrokenCharacters(bytes)) {
    return { encoding: 'utf-8', hasBom: false, uncertain: false, unsupportedCandidate: null };
  }
  switch (yield* detectWithoutUtf8(bytes)) {
    case 'SJIS':
      return { encoding: 'shift_jis', hasBom: false, uncertain: false, unsupportedCandidate: null };
    case 'EUCJP':
      return { encoding: 'euc-jp', hasBom: false, uncertain: false, unsupportedCandidate: null };
    case 'JIS':
      return { encoding: 'shift_jis', hasBom: false, uncertain: true, unsupportedCandidate: 'ISO-2022-JP' };
    case 'UTF16':
    case 'UTF32':
    case 'UNICODE':
      return { encoding: 'shift_jis', hasBom: false, uncertain: true, unsupportedCandidate: 'UTF-16/UTF-32' };
    default:
      // Undecodable or ambiguous content: present CP932 as the candidate.
      return { encoding: 'shift_jis', hasBom: false, uncertain: true, unsupportedCandidate: null };
  }
}

/** {@link findEncoding} at once. */
export function detectEncoding(bytes: Uint8Array): EncodingDetection {
  return runAtOnce(findEncoding(bytes));
}

const DECODER_LABEL: Record<EncodingId, string> = {
  'utf-8': 'utf-8',
  shift_jis: 'shift_jis',
  'euc-jp': 'euc-jp',
  'utf-16le': 'utf-16le',
  'utf-16be': 'utf-16be',
};

/**
 * `TextDecoder` instances are stateless across calls (no `{ stream: true }` is
 * ever used here), so they are safe to reuse. `decodeBytes`/`decodesCleanly`
 * run once per field on document load and save — constructing a fresh
 * decoder per call measurably dominated those paths (see knowledge/operations/performance-principles.md).
 */
const decoderCache = new Map<string, TextDecoder>();

function getDecoder(encoding: EncodingId, fatal: boolean): TextDecoder {
  const key = fatal ? `${encoding}!` : encoding;
  let decoder = decoderCache.get(key);
  if (!decoder) {
    decoder = new TextDecoder(DECODER_LABEL[encoding], { fatal });
    decoderCache.set(key, decoder);
  }
  return decoder;
}

/** Decode bytes for display. Undecodable bytes become U+FFFD replacement characters. */
export function decodeBytes(bytes: Uint8Array, encoding: EncodingId): string {
  return getDecoder(encoding, false).decode(bytes);
}

/** True when the byte sequence decodes without any invalid sequences. */
export function decodesCleanly(bytes: Uint8Array, encoding: EncodingId): boolean {
  try {
    getDecoder(encoding, true).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Encode text into the target encoding.
 * Characters that cannot be represented are reported instead of being replaced;
 * see findUnrepresentableChars / replaceUnrepresentableChars for the explicit
 * numeric-character-reference fallback.
 */
export function encodeText(text: string, encoding: EncodingId): Uint8Array {
  if (encoding === 'utf-8') {
    return new TextEncoder().encode(text);
  }
  if (isUtf16(encoding)) {
    const out = new DataView(new ArrayBuffer(text.length * 2));
    for (let i = 0; i < text.length; i++) {
      out.setUint16(i * 2, text.charCodeAt(i), encoding === 'utf-16le');
    }
    return new Uint8Array(out.buffer);
  }
  const to = encoding === 'shift_jis' ? 'SJIS' : 'EUCJP';
  const codes = Encoding.convert(Encoding.stringToCode(text), { to, from: 'UNICODE' });
  return new Uint8Array(codes);
}

/** List the distinct characters of `text` that cannot be represented in `encoding`. */
export function findUnrepresentableChars(text: string, encoding: EncodingId): string[] {
  if (encoding === 'utf-8' || isUtf16(encoding)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const ch of text) {
    if (seen.has(ch)) {
      continue;
    }
    seen.add(ch);
    const roundTrip = decodeBytes(encodeText(ch, encoding), encoding);
    if (roundTrip !== ch) {
      result.push(ch);
    }
  }
  return result;
}

/**
 * The encoding of a file whose line-break byte may be half of a character in
 * the encoding it is open in, so that a row's end cannot be trusted as a
 * place to cut: one the app does not support, or UTF-16 opened as something
 * else. Null when rows can be cut at their ends.
 */
export function encodingWithUnsafeRowEnds(bytes: Uint8Array, openedAs: EncodingId): string | null {
  const { encoding, unsupportedCandidate } = detectEncoding(bytes);
  if (unsupportedCandidate !== null) {
    return unsupportedCandidate;
  }
  return isUtf16(encoding) && !isUtf16(openedAs) ? 'UTF-16' : null;
}

export interface NcrReplacement {
  text: string;
  count: number;
}

/**
 * Replace every character that `encoding` cannot represent with a numeric
 * character reference such as `&#128512;`. Only used when the user explicitly
 * chooses to continue after an unrepresentable-character warning.
 */
export function replaceUnrepresentableChars(
  text: string,
  encoding: EncodingId,
  bad: ReadonlySet<string> = new Set(findUnrepresentableChars(text, encoding)),
): NcrReplacement {
  if (bad.size === 0) {
    return { text, count: 0 };
  }
  let out = '';
  let count = 0;
  for (const ch of text) {
    if (bad.has(ch)) {
      out += `&#${ch.codePointAt(0)};`;
      count += 1;
    } else {
      out += ch;
    }
  }
  return { text: out, count };
}
