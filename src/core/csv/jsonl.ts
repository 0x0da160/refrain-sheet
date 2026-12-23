// SPDX-License-Identifier: MIT
/**
 * JSON Lines files (`.jsonl`, `.ndjson`: one JSON object on each line) as a
 * table, and back.
 *
 * The rest of the app edits a table as CSV (`LosslessDocument`), so a JSONL
 * file is read into *table bytes*: a CSV made here, whose first row holds the
 * keys (in the order the file first uses them) and whose other rows hold one
 * line each. The file itself is kept as it is. A save goes back to the lines
 * of the edited rows only and replaces the edited values where they stand, so
 * every other byte of the file is kept: key order, spacing, number notation,
 * escapes, blank lines and line endings.
 *
 * What a cell shows: a string's text; a number, `true`, `false`, an object or
 * an array exactly as the file writes it; nothing for `null`, and nothing for
 * a key the line does not have. When a line has a key twice, the last one
 * counts, as in `JSON.parse`.
 *
 * What an edit writes keeps the value's type while the new text still fits
 * it (see {@link JsonlTable.typeChanges}). `null` and missing values take the
 * type the rest of the column has, and are text when that says nothing.
 */
import { MAX_IMPORTED_CELLS } from '../interchange/import-limits';
import { decodeBytes, decodesCleanly, encodeText, hasUtf8Bom, UTF8_BOM } from './encoding';

/** The types of value, as bits, so a column can hold a set of them. `null` has none. */
const STRING = 1;
const NUMBER = 2;
const BOOLEAN = 4;
/** An object or an array. */
const NESTED = 8;
const NULL = 0;
const INVALID = -1;

/** Objects and arrays inside one another deeper than this are not read. */
const MAX_DEPTH = 500;

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const COMMA = 0x2c;
const MINUS = 0x2d;
const DOT = 0x2e;
const ZERO = 0x30;
const NINE = 0x39;
const COLON = 0x3a;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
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

function hexValue(byte: number): number {
  if (isDigit(byte)) return byte - ZERO;
  const lower = byte | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1;
}

/** The code unit of `\uXXXX`, whose four digits start at `at`, or -1. */
function unicodeEscape(bytes: Uint8Array, at: number, end: number): number {
  if (at + 4 > end) return -1;
  let unit = 0;
  for (let i = at; i < at + 4; i++) {
    const digit = hexValue(bytes[i]);
    if (digit < 0) return -1;
    unit = unit * 16 + digit;
  }
  return unit;
}

/**
 * Reads one line's object. It accepts exactly what `JSON.parse` does (RFC
 * 8259), apart from {@link MAX_DEPTH}, and records where each member stands,
 * which `JSON.parse` cannot say. The member arrays are reused line after line.
 */
class LineScanner {
  /** Members on the line last read. */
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
    this.count = 0;
    this.pos = start;
    this.skipSpace(end);
    if (this.pos >= end || this.bytes[this.pos] !== OPEN_BRACE) return false;
    this.pos += 1;
    if (!this.members(end)) return false;
    this.skipSpace(end);
    return this.pos === end;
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
    const { bytes } = this;
    while (this.pos < end) {
      const byte = bytes[this.pos];
      if (byte !== SPACE && byte !== TAB && byte !== CR && byte !== LF) return;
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
class ByteWriter {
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

  take(): Uint8Array {
    return this.out.slice(0, this.length);
  }
}

/** The columns of a file: its keys, where one is found quickly for the next line. */
class Columns {
  readonly keys: string[];
  /** The types of value each column holds, as bits. */
  readonly types: number[];
  private readonly byKey: Map<string, number>;
  /** Where a column's key first stands in the file, as written there; -1 while it has not come up. */
  private readonly rawStart: number[];
  private readonly rawEnd: number[];
  /** The column of the member at each place on the lines read so far: lines tend to repeat one order. */
  private readonly atPlace: number[] = [];

  constructor(
    private readonly bytes: Uint8Array,
    known: readonly string[],
  ) {
    this.keys = [...known];
    this.types = known.map(() => 0);
    this.byKey = new Map(known.map((key, i) => [key, i]));
    this.rawStart = known.map(() => -1);
    this.rawEnd = known.map(() => -1);
  }

  /** The column of the member at `place` on the line last read by `line`, new when its key is. */
  of(line: LineScanner, place: number): number {
    const start = line.keyStart[place];
    const end = line.keyEnd[place];
    const guess = this.atPlace[place];
    if (guess !== undefined && this.sameKey(guess, start, end)) {
      return guess;
    }
    const key = JSON.parse(decodeBytes(this.bytes.subarray(start, end), 'utf-8')) as string;
    let column = this.byKey.get(key);
    if (column === undefined) {
      column = this.keys.length;
      this.keys.push(key);
      this.types.push(0);
      this.byKey.set(key, column);
      this.rawStart.push(-1);
      this.rawEnd.push(-1);
    }
    if (this.rawStart[column] < 0) {
      this.rawStart[column] = start;
      this.rawEnd[column] = end;
    }
    this.atPlace[place] = column;
    return column;
  }

  private sameKey(column: number, start: number, end: number): boolean {
    const from = this.rawStart[column];
    if (from < 0 || this.rawEnd[column] - from !== end - start) return false;
    for (let i = 0; i < end - start; i++) {
      if (this.bytes[from + i] !== this.bytes[start + i]) return false;
    }
    return true;
  }
}

/** Where the lines that hold an object stand: per line its start, its end, and the end of its line ending. */
const LINE_STRIDE = 3;

/** An edited cell, by the record (row of the table as opened) it is in. */
export interface JsonlEdit {
  record: number;
  col: number;
  value: string;
}

/** Why a file does not open as a table. `line` counts from 1. */
export type JsonlProblem = { kind: 'encoding' | 'empty' | 'tooLarge' } | { kind: 'line'; line: number };

/** Read a JSONL file. `known` names columns to have first, in that order, whether or not the file still uses them. */
export function readJsonl(
  bytes: Uint8Array,
  known: readonly string[] = [],
): { ok: true; table: JsonlTable } | { ok: false; problem: JsonlProblem } {
  if (!decodesCleanly(bytes, 'utf-8')) {
    return { ok: false, problem: { kind: 'encoding' } };
  }
  const scanner = new LineScanner(bytes);
  const columns = new Columns(bytes, known);
  const lineEndings = { crlf: 0, lf: 0, cr: 0 };
  let lines = new Uint32Array(1024 * LINE_STRIDE);
  let count = 0;
  let start = hasUtf8Bom(bytes) ? UTF8_BOM.length : 0;
  for (let number = 1; start < bytes.length; number++) {
    const lf = bytes.indexOf(LF, start);
    const termEnd = lf < 0 ? bytes.length : lf + 1;
    const crlf = lf > start && bytes[lf - 1] === CR;
    const end = lf < 0 ? bytes.length : crlf ? lf - 1 : lf;
    if (!isBlank(bytes, start, end)) {
      if (!scanner.read(start, end)) {
        return { ok: false, problem: { kind: 'line', line: number } };
      }
      for (let i = 0; i < scanner.count; i++) {
        columns.types[columns.of(scanner, i)] |= scanner.valueType[i];
      }
      if ((count + 2) * columns.keys.length > MAX_IMPORTED_CELLS) {
        return { ok: false, problem: { kind: 'tooLarge' } };
      }
      if (lf >= 0) lineEndings[crlf ? 'crlf' : 'lf'] += 1;
      if ((count + 1) * LINE_STRIDE > lines.length) {
        const grown = new Uint32Array(lines.length * 2);
        grown.set(lines);
        lines = grown;
      }
      lines.set([start, end, termEnd], count * LINE_STRIDE);
      count += 1;
    }
    start = termEnd;
  }
  // A file whose lines are all `{}` has no column to show either.
  if (columns.keys.length === 0) {
    return { ok: false, problem: { kind: 'empty' } };
  }
  return {
    ok: true,
    table: new JsonlTable(bytes, lines.slice(0, count * LINE_STRIDE), columns, lineEndings),
  };
}

function isBlank(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (bytes[i] !== SPACE && bytes[i] !== TAB && bytes[i] !== CR) return false;
  }
  return true;
}

/** A JSONL file read as a table; {@link readJsonl} makes it. */
export class JsonlTable {
  readonly keys: readonly string[];
  /** The table as CSV: a row of keys, then a row for each line that holds an object. */
  readonly tableBytes: Uint8Array;
  readonly hasFinalNewline: boolean;
  private readonly scanner: LineScanner;
  private escapesNonAsciiCache: boolean | null = null;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly lines: Uint32Array,
    private readonly columns: Columns,
    /** How many of the table's lines end in each way. */
    readonly lineEndings: { crlf: number; lf: number; cr: number },
  ) {
    this.keys = columns.keys;
    this.scanner = new LineScanner(bytes);
    this.hasFinalNewline = bytes.length > 0 && bytes[bytes.length - 1] === LF;
    this.tableBytes = this.buildTable();
  }

  private buildTable(): Uint8Array {
    const { bytes, lines, scanner, columns } = this;
    const out = new ByteWriter(bytes.length + 1024);
    this.keys.forEach((key, i) => {
      if (i > 0) out.byte(COMMA);
      const text = encodeText(key, 'utf-8');
      out.quoted(text, 0, text.length);
    });
    out.byte(LF);
    // The member that holds each column's value on the line at hand, or -1.
    const memberOf = new Int32Array(this.keys.length);
    for (let at = 0; at < lines.length; at += LINE_STRIDE) {
      scanner.read(lines[at], lines[at + 1]);
      memberOf.fill(-1);
      for (let i = 0; i < scanner.count; i++) {
        memberOf[columns.of(scanner, i)] = i;
      }
      for (let col = 0; col < memberOf.length; col++) {
        if (col > 0) out.byte(COMMA);
        const member = memberOf[col];
        if (member < 0) continue;
        const start = scanner.valueStart[member];
        const end = scanner.valueEnd[member];
        const type = scanner.valueType[member];
        if (type === STRING) {
          out.jsonString(bytes, start, end);
        } else if (type === NESTED) {
          out.quoted(bytes, start, end);
        } else if (type !== NULL) {
          out.raw(bytes, start, end);
        }
      }
      out.byte(LF);
    }
    return out.take();
  }

  /**
   * The edits that change the type of a value: a number, `true` or `false`,
   * or an object or array, whose new text is none of its kind, so it is
   * written as text. An emptied cell is not one of them: it becomes `null`
   * (`""` where it was text).
   */
  typeChanges(edits: readonly JsonlEdit[]): JsonlEdit[] {
    const out: JsonlEdit[] = [];
    for (const [record, changes] of byRecord(edits)) {
      const members = this.readRecord(record);
      for (const edit of changes) {
        const type = this.typeOf(members.get(edit.col));
        if (type !== STRING && type !== NULL && edit.value !== '' && encodeAs(edit.value, type) === null) {
          out.push(edit);
        }
      }
    }
    return out;
  }

  /**
   * The file with `edits` written into their lines and the `deleted` records'
   * lines left out; every other byte is the file's own. Null when an edited
   * line would not read back, which is a bug: nothing may be written then.
   */
  save(edits: readonly JsonlEdit[], deleted: Uint32Array): Uint8Array | null {
    const { bytes, lines } = this;
    const out = new ByteWriter(bytes.length + 1024);
    const changed = byRecord(edits);
    for (const record of deleted) changed.set(record, []);
    let from = 0;
    for (const record of [...changed.keys()].sort((a, b) => a - b)) {
      const at = (record - 1) * LINE_STRIDE;
      const changes = changed.get(record)!;
      out.raw(bytes, from, lines[at]);
      if (changes.length === 0) {
        from = lines[at + 2];
        continue;
      }
      const line = this.rewriteLine(record, changes);
      if (!new LineScanner(line).read(0, line.length)) {
        return null;
      }
      out.raw(line, 0, line.length);
      from = lines[at + 1];
    }
    out.raw(bytes, from, bytes.length);
    const saved = out.take();
    // A file that ended without a line ending still does when its last line is gone.
    const lastGone = deleted.length > 0 && deleted[deleted.length - 1] === lines.length / LINE_STRIDE;
    if (lastGone && !this.hasFinalNewline && saved[saved.length - 1] === LF) {
      return saved.slice(0, saved[saved.length - 2] === CR ? -2 : -1);
    }
    return saved;
  }

  /** Read a record's line; the member that holds each column's value. */
  private readRecord(record: number): Map<number, number> {
    const at = (record - 1) * LINE_STRIDE;
    this.scanner.read(this.lines[at], this.lines[at + 1]);
    const members = new Map<number, number>();
    for (let i = 0; i < this.scanner.count; i++) {
      members.set(this.columns.of(this.scanner, i), i);
    }
    return members;
  }

  private typeOf(member: number | undefined): number {
    return member === undefined ? NULL : this.scanner.valueType[member];
  }

  /** A record's line with `changes` (at least one) in place. */
  private rewriteLine(record: number, changes: readonly JsonlEdit[]): Uint8Array {
    const { bytes, lines, scanner } = this;
    const members = this.readRecord(record);
    const at = (record - 1) * LINE_STRIDE;
    const replaced: Array<{ start: number; end: number; text: string }> = [];
    const added: string[] = [];
    const { count, keyStart, keyEnd, valueStart, valueEnd } = scanner;
    // A new member is spaced as the line's first ones are.
    const slice = (start: number, end: number): string => decodeBytes(bytes.subarray(start, end), 'utf-8');
    const colon = count > 0 ? slice(keyEnd[0], valueStart[0]) : ':';
    const comma = count > 1 ? slice(valueEnd[0], keyStart[1]) : colon.endsWith(' ') ? ', ' : ',';
    for (const { col, value } of changes) {
      const member = members.get(col);
      const text = this.encodeValue(value, this.typeOf(member), this.columns.types[col]);
      if (member !== undefined) {
        replaced.push({ start: valueStart[member], end: valueEnd[member], text });
      } else {
        added.push(`${this.encodeString(this.keys[col])}${colon}${text}`);
      }
    }
    if (added.length > 0) {
      const after = count > 0 ? valueEnd[count - 1] : bytes.indexOf(OPEN_BRACE, lines[at]) + 1;
      replaced.push({ start: after, end: after, text: (count > 0 ? comma : '') + added.join(comma) });
    }
    replaced.sort((a, b) => a.start - b.start || a.end - b.end);
    const out = new ByteWriter(lines[at + 1] - lines[at] + 64);
    let from = lines[at];
    for (const { start, end, text } of replaced) {
      out.raw(bytes, from, start);
      const encoded = encodeText(text, 'utf-8');
      out.raw(encoded, 0, encoded.length);
      from = end;
    }
    out.raw(bytes, from, lines[at + 1]);
    return out.take();
  }

  /** The JSON for a cell's new text, given the value's type before (`NULL` also when it is missing) and its column's. */
  private encodeValue(text: string, type: number, columnTypes: number): string {
    if (type === STRING) {
      return this.encodeString(text);
    }
    if (text === '') {
      return 'null';
    }
    // `null` says nothing about the type; a column that holds text somewhere may hold any text.
    const fits = type !== NULL ? type : columnTypes & STRING ? 0 : columnTypes;
    for (const candidate of [NUMBER, BOOLEAN, NESTED]) {
      const encoded = fits & candidate ? encodeAs(text, candidate) : null;
      if (encoded !== null) {
        return candidate === NESTED && this.escapesNonAscii() ? escapeNonAscii(encoded) : encoded;
      }
    }
    return this.encodeString(text);
  }

  private encodeString(text: string): string {
    const json = JSON.stringify(text);
    return this.escapesNonAscii() ? escapeNonAscii(json) : json;
  }

  /** True when the file holds other characters than ASCII, and only as `\u` escapes: new text is written that way too. */
  private escapesNonAscii(): boolean {
    this.escapesNonAsciiCache ??= !this.bytes.some((byte) => byte >= 0x80) && this.hasNonAsciiEscape();
    return this.escapesNonAsciiCache;
  }

  private hasNonAsciiEscape(): boolean {
    const { bytes } = this;
    for (let i = bytes.indexOf(BACKSLASH); i >= 0; i = bytes.indexOf(BACKSLASH, i + 2)) {
      if (bytes[i + 1] === 0x75 && unicodeEscape(bytes, i + 2, bytes.length) >= 0x80) return true;
    }
    return false;
  }
}

function byRecord(edits: readonly JsonlEdit[]): Map<number, JsonlEdit[]> {
  const out = new Map<number, JsonlEdit[]>();
  for (const edit of edits) {
    const list = out.get(edit.record);
    if (list) {
      list.push(edit);
    } else {
      out.set(edit.record, [edit]);
    }
  }
  return out;
}

function escapeNonAscii(json: string): string {
  return json.replace(/[\u0080-\uffff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** `text` as JSON of the given type (not a string or `null`), or null when it is none. */
function encodeAs(text: string, type: number): string | null {
  const trimmed = text.trim();
  if (type === BOOLEAN) {
    const word = trimmed.toLowerCase();
    return word === 'true' || word === 'false' ? word : null;
  }
  const bytes = encodeText(trimmed, 'utf-8');
  if (new LineScanner(bytes).only() !== type) {
    return null;
  }
  // Line breaks between the parts of an object typed over several lines; none can be inside a string.
  return trimmed.replace(/\s*[\r\n]\s*/g, ' ');
}

/** `text` when it is one JSON object or array, on one line; null otherwise. */
export function nestedJson(text: string): string | null {
  return /^\s*[[{]/.test(text) ? encodeAs(text, NESTED) : null;
}
