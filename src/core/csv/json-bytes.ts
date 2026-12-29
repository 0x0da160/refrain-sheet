// SPDX-License-Identifier: MIT
/**
 * JSON at the level of bytes, for the tables made of it (`jsonl.ts`): a
 * scanner that tells where the members of an object stand, and a writer that
 * turns JSON values into quoted CSV fields.
 */
import { encodeText } from './encoding';

/** The types of value, as bits, so a column can hold a set of them. `null` has none. */
export const STRING = 1;
export const NUMBER = 2;
export const BOOLEAN = 4;
/** An object or an array. */
export const NESTED = 8;
export const NULL = 0;
const INVALID = -1;

/** Objects and arrays inside one another deeper than this are not read. */
const MAX_DEPTH = 500;

const TAB = 0x09;
export const LF = 0x0a;
export const CR = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
export const COMMA = 0x2c;
const MINUS = 0x2d;
const DOT = 0x2e;
const ZERO = 0x30;
const NINE = 0x39;
const COLON = 0x3a;
export const OPEN_BRACKET = 0x5b;
export const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
export const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

const TRUE = encodeText('true', 'utf-8');
const FALSE = encodeText('false', 'utf-8');
const NULL_WORD = encodeText('null', 'utf-8');

/** The bytes the one-letter escapes stand for (`\u` is apart). */
const ESCAPES = new Map([
  [QUOTE, QUOTE],
  [BACKSLASH, BACKSLASH],
  [0x2f, 0x2f],
  [0x62, 0x08],
  [0x66, 0x0c],
  [0x6e, LF],
  [0x72, CR],
  [0x74, TAB],
]);

const isDigit = (byte: number): boolean => byte >= ZERO && byte <= NINE;
export const isSpace = (byte: number): boolean =>
  byte === SPACE || byte === TAB || byte === CR || byte === LF;

function hexValue(byte: number): number {
  if (isDigit(byte)) return byte - ZERO;
  const lower = byte | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1;
}

/** The code unit of `\uXXXX`, whose four digits start at `at`, or -1. */
export function unicodeEscape(bytes: Uint8Array, at: number, end: number): number {
  if (at + 4 > end) return -1;
  let unit = 0;
  for (let i = at; i < at + 4; i++) {
    const digit = hexValue(bytes[i]);
    if (digit < 0) return -1;
    unit = unit * 16 + digit;
  }
  return unit;
}

/** What keeps a file from being one array of objects, and the byte where that shows. */
interface ArrayProblem {
  kind: 'notArray' | 'notObject' | 'syntax';
  at: number;
}

/**
 * Reads the object of one record. It accepts exactly what `JSON.parse` does
 * (RFC 8259), apart from {@link MAX_DEPTH}, and records where each member
 * stands, which `JSON.parse` cannot say. The member arrays are reused record
 * after record.
 */
export class RecordScanner {
  /** Members of the record last read. */
  count = 0;
  /** Each key and value: the first byte and the one after the last, quotes included. */
  readonly keyStart: number[] = [];
  readonly keyEnd: number[] = [];
  readonly valueStart: number[] = [];
  readonly valueEnd: number[] = [];
  readonly valueType: number[] = [];
  private pos = 0;

  constructor(private readonly bytes: Uint8Array) {}

  /** Read `bytes[start..end)` as one object and nothing else; false when it is not. */
  read(start: number, end: number): boolean {
    this.pos = start;
    this.skipSpace(end);
    if (!this.object(end)) return false;
    this.skipSpace(end);
    return this.pos === end;
  }

  /**
   * Read everything from `start` as one array of objects and nothing else.
   * `each` gets where every object stands while its members can be read from
   * this scanner, and stops the reading by returning false. The problem says
   * what is not so, and where.
   */
  array(start: number, each: (start: number, end: number) => boolean): ArrayProblem | null {
    const end = this.bytes.length;
    this.pos = start;
    this.skipSpace(end);
    if (this.bytes[this.pos] !== OPEN_BRACKET) return { kind: 'notArray', at: this.pos };
    this.pos += 1;
    this.skipSpace(end);
    let next = this.bytes[this.pos];
    if (next === CLOSE_BRACKET) {
      this.pos += 1;
    }
    while (next !== CLOSE_BRACKET) {
      this.skipSpace(end);
      const from = this.pos;
      if (this.bytes[from] !== OPEN_BRACE) {
        const type = this.value(end, 1);
        return { kind: type === INVALID ? 'syntax' : 'notObject', at: from };
      }
      if (!this.object(end)) return { kind: 'syntax', at: Math.min(this.pos, end) };
      if (!each(from, this.pos)) return null;
      this.skipSpace(end);
      next = this.bytes[this.pos];
      if (next !== COMMA && next !== CLOSE_BRACKET) return { kind: 'syntax', at: this.pos };
      this.pos += 1;
    }
    this.skipSpace(end);
    return this.pos === end ? null : { kind: 'syntax', at: this.pos };
  }

  /** The object that starts here. */
  private object(end: number): boolean {
    this.count = 0;
    if (this.pos >= end || this.bytes[this.pos] !== OPEN_BRACE) return false;
    this.pos += 1;
    return this.members(end);
  }

  /** The type of the value that is all of `bytes`, blanks around it aside, or {@link INVALID}. */
  only(): number {
    const end = this.bytes.length;
    this.pos = 0;
    this.skipSpace(end);
    const type = this.value(end, 1);
    this.skipSpace(end);
    return this.pos === end ? type : INVALID;
  }

  private skipSpace(end: number): void {
    while (this.pos < end && isSpace(this.bytes[this.pos])) {
      this.pos += 1;
    }
  }

  /** The members after `{`, to the closing brace. */
  private members(end: number): boolean {
    this.skipSpace(end);
    if (this.pos < end && this.bytes[this.pos] === CLOSE_BRACE) {
      this.pos += 1;
      return true;
    }
    for (;;) {
      this.skipSpace(end);
      const i = this.count;
      this.keyStart[i] = this.pos;
      if (!this.string(end)) return false;
      this.keyEnd[i] = this.pos;
      if (!this.byte(COLON, end)) return false;
      this.skipSpace(end);
      this.valueStart[i] = this.pos;
      const type = this.value(end, 1);
      if (type === INVALID) return false;
      this.valueEnd[i] = this.pos;
      this.valueType[i] = type;
      this.count = i + 1;
      this.skipSpace(end);
      const next = this.pos < end ? this.bytes[this.pos] : 0;
      this.pos += 1;
      if (next === CLOSE_BRACE) return true;
      if (next !== COMMA) return false;
    }
  }

  /** Pass blanks and then `expected`. */
  private byte(expected: number, end: number): boolean {
    this.skipSpace(end);
    if (this.pos >= end || this.bytes[this.pos] !== expected) return false;
    this.pos += 1;
    return true;
  }

  private value(end: number, depth: number): number {
    if (this.pos >= end || depth > MAX_DEPTH) return INVALID;
    switch (this.bytes[this.pos]) {
      case QUOTE:
        return this.string(end) ? STRING : INVALID;
      case OPEN_BRACE:
        return this.nested(end, depth, CLOSE_BRACE) ? NESTED : INVALID;
      case OPEN_BRACKET:
        return this.nested(end, depth, CLOSE_BRACKET) ? NESTED : INVALID;
      case 0x74:
        return this.word(TRUE, end) ? BOOLEAN : INVALID;
      case 0x66:
        return this.word(FALSE, end) ? BOOLEAN : INVALID;
      case 0x6e:
        return this.word(NULL_WORD, end) ? NULL : INVALID;
      default:
        return this.number(end) ? NUMBER : INVALID;
    }
  }

  /** An object or an array, to its `close`. */
  private nested(end: number, depth: number, close: number): boolean {
    this.pos += 1;
    this.skipSpace(end);
    if (this.pos < end && this.bytes[this.pos] === close) {
      this.pos += 1;
      return true;
    }
    for (;;) {
      this.skipSpace(end);
      if (close === CLOSE_BRACE) {
        if (!this.string(end) || !this.byte(COLON, end)) return false;
        this.skipSpace(end);
      }
      if (this.value(end, depth + 1) === INVALID) return false;
      this.skipSpace(end);
      const next = this.pos < end ? this.bytes[this.pos] : 0;
      this.pos += 1;
      if (next === close) return true;
      if (next !== COMMA) return false;
    }
  }

  private word(word: Uint8Array, end: number): boolean {
    if (this.pos + word.length > end || word.some((byte, i) => this.bytes[this.pos + i] !== byte)) {
      return false;
    }
    this.pos += word.length;
    return true;
  }

  private string(end: number): boolean {
    const { bytes } = this;
    let at = this.pos;
    if (at >= end || bytes[at] !== QUOTE) return false;
    at += 1;
    while (at < end) {
      const byte = bytes[at];
      if (byte === QUOTE) {
        this.pos = at + 1;
        return true;
      }
      if (byte < SPACE) return false;
      if (byte !== BACKSLASH) {
        at += 1;
      } else if (at + 1 < end && ESCAPES.has(bytes[at + 1])) {
        at += 2;
      } else if (at + 1 < end && bytes[at + 1] === 0x75 && unicodeEscape(bytes, at + 2, end) >= 0) {
        at += 6;
      } else {
        return false;
      }
    }
    return false;
  }

  private number(end: number): boolean {
    const { bytes } = this;
    let at = this.pos;
    const digits = (): boolean => {
      const from = at;
      while (at < end && isDigit(bytes[at])) at += 1;
      return at > from;
    };
    if (bytes[at] === MINUS) at += 1;
    if (at < end && bytes[at] === ZERO) {
      at += 1;
    } else if (!digits()) {
      return false;
    }
    if (at < end && bytes[at] === DOT) {
      at += 1;
      if (!digits()) return false;
    }
    if (at < end && (bytes[at] | 0x20) === 0x65) {
      at += 1;
      if (at < end && (bytes[at] === MINUS || bytes[at] === 0x2b)) at += 1;
      if (!digits()) return false;
    }
    this.pos = at;
    return true;
  }
}

/** Bytes written one after another into a buffer that grows. */
export class ByteWriter {
  private out: Uint8Array;
  private length = 0;

  constructor(capacity: number) {
    this.out = new Uint8Array(capacity);
  }

  /** Make room for `extra` more bytes. */
  private reserve(extra: number): void {
    if (this.length + extra > this.out.length) {
      const grown = new Uint8Array(Math.max(this.length + extra, Math.ceil(this.out.length * 1.5)));
      grown.set(this.out.subarray(0, this.length));
      this.out = grown;
    }
  }

  byte(byte: number): void {
    this.reserve(1);
    this.out[this.length++] = byte;
  }

  raw(bytes: Uint8Array, start: number, end: number): void {
    this.reserve(end - start);
    // A short run is quicker to copy byte by byte than through a view.
    if (end - start < 64) {
      for (let i = start; i < end; i++) this.out[this.length++] = bytes[i];
    } else {
      this.out.set(bytes.subarray(start, end), this.length);
      this.length += end - start;
    }
  }

  /** `bytes[start..end)` as one quoted CSV field. */
  quoted(bytes: Uint8Array, start: number, end: number): void {
    this.reserve(2 * (end - start) + 2);
    const { out } = this;
    let n = this.length;
    out[n++] = QUOTE;
    for (let i = start; i < end; i++) {
      const byte = bytes[i];
      out[n++] = byte;
      if (byte === QUOTE) out[n++] = QUOTE;
    }
    out[n++] = QUOTE;
    this.length = n;
  }

  /**
   * The JSON object or array at `bytes[start..end)` on one line: a space
   * stands for each line break and the blanks around it. No string has a line
   * break in it, so none of this is inside one.
   */
  oneLine(bytes: Uint8Array, start: number, end: number): void {
    this.reserve(end - start);
    const { out } = this;
    let n = this.length;
    for (let i = start; i < end; i++) {
      const byte = bytes[i];
      if (byte !== LF && byte !== CR) {
        out[n++] = byte;
        continue;
      }
      while (out[n - 1] === SPACE || out[n - 1] === TAB) n -= 1;
      out[n++] = SPACE;
      while (isSpace(bytes[i + 1])) i += 1;
    }
    this.length = n;
  }

  /** The text of the JSON string at `bytes[start..end)`, quotes included there, as one quoted CSV field. */
  jsonString(bytes: Uint8Array, start: number, end: number): void {
    // No escape makes more bytes than it takes: `\"` gives a doubled quote.
    this.reserve(end - start);
    const { out } = this;
    let n = this.length;
    out[n++] = QUOTE;
    let i = start + 1;
    while (i < end - 1) {
      const byte = bytes[i];
      if (byte !== BACKSLASH) {
        out[n++] = byte;
        i += 1;
        continue;
      }
      const simple = ESCAPES.get(bytes[i + 1]);
      if (simple !== undefined) {
        out[n++] = simple;
        if (simple === QUOTE) out[n++] = QUOTE;
        i += 2;
        continue;
      }
      let code = unicodeEscape(bytes, i + 2, end);
      i += 6;
      if (code >= 0xd800 && code < 0xe000) {
        const low =
          code < 0xdc00 && bytes[i] === BACKSLASH && bytes[i + 1] === 0x75
            ? unicodeEscape(bytes, i + 2, end)
            : -1;
        if (low >= 0xdc00 && low < 0xe000) {
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          i += 6;
        } else {
          code = 0xfffd; // half of a surrogate pair stands for no character
        }
      }
      if (code === QUOTE) {
        out[n++] = QUOTE;
        out[n++] = QUOTE;
      } else if (code < 0x80) {
        out[n++] = code;
      } else if (code < 0x800) {
        out[n++] = 0xc0 | (code >> 6);
        out[n++] = 0x80 | (code & 0x3f);
      } else if (code < 0x10000) {
        out[n++] = 0xe0 | (code >> 12);
        out[n++] = 0x80 | ((code >> 6) & 0x3f);
        out[n++] = 0x80 | (code & 0x3f);
      } else {
        out[n++] = 0xf0 | (code >> 18);
        out[n++] = 0x80 | ((code >> 12) & 0x3f);
        out[n++] = 0x80 | ((code >> 6) & 0x3f);
        out[n++] = 0x80 | (code & 0x3f);
      }
    }
    out[n++] = QUOTE;
    this.length = n;
  }

  /** Everything written, and start again. */
  take(): Uint8Array {
    const written = this.out.slice(0, this.length);
    this.length = 0;
    return written;
  }
}
