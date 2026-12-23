// SPDX-License-Identifier: MIT
import Encoding from 'encoding-japanese';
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
  /** Detection confidence was low; CP932 is presented as a candidate. */
  uncertain: boolean;
  /** The input looks like an encoding outside the supported range (UTF-32, ISO-2022-JP). */
  unsupportedCandidate: string | null;
}

export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return startsWithBom(bytes, 'utf-8');
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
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
 * then UTF-16 without one, by where its NUL bytes are; UTF-8 validity is
 * checked strictly; Japanese legacy encodings are detected heuristically via
 * encoding-japanese.
 * Detection never alters the input bytes.
 */
export function detectEncoding(bytes: Uint8Array): EncodingDetection {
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
  if (isValidUtf8(bytes)) {
    return { encoding: 'utf-8', hasBom: false, uncertain: false, unsupportedCandidate: null };
  }
  const detected = Encoding.detect(bytes);
  switch (detected) {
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
export function replaceUnrepresentableChars(text: string, encoding: EncodingId): NcrReplacement {
  const bad = new Set(findUnrepresentableChars(text, encoding));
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
