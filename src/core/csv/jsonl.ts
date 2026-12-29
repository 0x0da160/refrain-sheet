// SPDX-License-Identifier: MIT
/**
 * JSON Lines files (`.jsonl`, `.ndjson`: one JSON object on each line), and
 * JSON files that hold one array of objects, as a table, and back.
 *
 * The rest of the app edits a table as CSV (`LosslessDocument`), so such a
 * file is read into *table bytes*: a CSV made here, whose first row holds the
 * keys (in the order the file first uses them) and whose other rows hold one
 * *record* each: a line, or an object of the array. The file itself is kept
 * as it is. A save goes back to the records of the edited rows only and
 * replaces the edited values where they stand, so every other byte of the
 * file is kept: key order, spacing, indentation, number notation, escapes,
 * blank lines and line endings.
 *
 * What a cell shows: a string's text; a number, `true`, `false`, an object or
 * an array exactly as the file writes it, except that one written over
 * several lines shows on one; nothing for `null`, and nothing for a key the
 * record does not have. When a record has a key twice, the last one counts,
 * as in `JSON.parse`.
 *
 * What an edit writes keeps the value's type while the new text still fits
 * it (see {@link JsonlTable.typeChanges}). `null` and missing values take the
 * type the rest of the column has, and are text when that says nothing.
 */
import { MAX_IMPORTED_CELLS } from '../interchange/import-limits';
import {
  BACKSLASH,
  BOOLEAN,
  ByteWriter,
  COMMA,
  CR,
  isSpace,
  LF,
  NESTED,
  NULL,
  NUMBER,
  OPEN_BRACE,
  OPEN_BRACKET,
  RecordScanner,
  STRING,
  unicodeEscape,
} from './json-bytes';
import { decodeBytes, decodesCleanly, encodeText, hasUtf8Bom, UTF8_BOM } from './encoding';

/** The columns of a file: its keys, where one is found quickly for the next record. */
class Columns {
  readonly keys: string[];
  /** The types of value each column holds, as bits. */
  readonly types: number[];
  private readonly byKey: Map<string, number>;
  /** Where a column's key first stands in the file, as written there; -1 while it has not come up. */
  private readonly rawStart: number[];
  private readonly rawEnd: number[];
  /** The column of the member at each place in the records read so far: records tend to repeat one order. */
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

  /** The column of the member at `place` in the record last read by `scanner`, new when its key is. */
  of(scanner: RecordScanner, place: number): number {
    const start = scanner.keyStart[place];
    const end = scanner.keyEnd[place];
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

/** Where the records stand: per record its start, its end, and the end of its line ending (its own end in an array). */
const RECORD_STRIDE = 3;

/** Collects where the records of a file stand while it is read, and the columns they make. */
class RecordList {
  readonly columns: Columns;
  private spans = new Uint32Array(1024 * RECORD_STRIDE);
  private count = 0;

  constructor(
    private readonly scanner: RecordScanner,
    bytes: Uint8Array,
    known: readonly string[],
  ) {
    this.columns = new Columns(bytes, known);
  }

  /** Add the record the scanner has just read; false when the table has too many cells for it. */
  add(start: number, end: number, termEnd: number): boolean {
    const { columns, scanner, count } = this;
    for (let i = 0; i < scanner.count; i++) {
      columns.types[columns.of(scanner, i)] |= scanner.valueType[i];
    }
    if ((count + 2) * columns.keys.length > MAX_IMPORTED_CELLS) {
      return false;
    }
    if ((count + 1) * RECORD_STRIDE > this.spans.length) {
      const grown = new Uint32Array(this.spans.length * 2);
      grown.set(this.spans);
      this.spans = grown;
    }
    this.spans.set([start, end, termEnd], count * RECORD_STRIDE);
    this.count += 1;
    return true;
  }

  take(): Uint32Array {
    return this.spans.slice(0, this.count * RECORD_STRIDE);
  }
}

/** An edited cell, by the record (row of the table as opened) it is in. */
export interface JsonlEdit {
  record: number;
  col: number;
  value: string;
  /** The JSON to write for it instead of `value`, as it stands; empty to leave the key out of the record. */
  bytes?: Uint8Array;
}

/** Why a file does not open as a table. `line` counts from 1. */
export type JsonlProblem =
  | { kind: 'encoding' | 'empty' | 'tooLarge' | 'notArray' }
  | { kind: 'line' | 'notObject' | 'syntax'; line: number };

export type JsonlRead = { ok: true; table: JsonlTable } | { ok: false; problem: JsonlProblem };

/**
 * Read a file of JSON records: lines of their own, or the objects of one
 * array. `known` names columns to have first, in that order, whether or not
 * the file still uses them.
 */
export function readRecords(
  bytes: Uint8Array,
  format: JsonlTable['format'],
  known: readonly string[] = [],
): JsonlRead {
  if (!decodesCleanly(bytes, 'utf-8')) {
    return { ok: false, problem: { kind: 'encoding' } };
  }
  return format === 'json' ? readJsonArray(bytes, known) : readJsonl(bytes, known);
}

function readJsonl(bytes: Uint8Array, known: readonly string[]): JsonlRead {
  const scanner = new RecordScanner(bytes);
  const records = new RecordList(scanner, bytes, known);
  const lineEndings = { crlf: 0, lf: 0, cr: 0 };
  let start = contentStart(bytes);
  for (let number = 1; start < bytes.length; number++) {
    const lf = bytes.indexOf(LF, start);
    const termEnd = lf < 0 ? bytes.length : lf + 1;
    const crlf = lf > start && bytes[lf - 1] === CR;
    const end = lf < 0 ? bytes.length : crlf ? lf - 1 : lf;
    if (!isBlank(bytes, start, end)) {
      if (!scanner.read(start, end)) {
        return { ok: false, problem: { kind: 'line', line: number } };
      }
      if (!records.add(start, end, termEnd)) {
        return { ok: false, problem: { kind: 'tooLarge' } };
      }
      if (lf >= 0) lineEndings[crlf ? 'crlf' : 'lf'] += 1;
    }
    start = termEnd;
  }
  return tableOf(bytes, 'jsonl', records, lineEndings);
}

function readJsonArray(bytes: Uint8Array, known: readonly string[]): JsonlRead {
  const scanner = new RecordScanner(bytes);
  const records = new RecordList(scanner, bytes, known);
  let tooLarge = false;
  const problem = scanner.array(contentStart(bytes), (start, end) => {
    tooLarge = !records.add(start, end, end);
    return !tooLarge;
  });
  if (tooLarge) {
    return { ok: false, problem: { kind: 'tooLarge' } };
  }
  if (problem !== null) {
    const { kind, at } = problem;
    return { ok: false, problem: kind === 'notArray' ? { kind } : { kind, line: lineAt(bytes, at) } };
  }
  return tableOf(bytes, 'json', records, countLineEndings(bytes));
}

function tableOf(
  bytes: Uint8Array,
  format: JsonlTable['format'],
  records: RecordList,
  lineEndings: JsonlTable['lineEndings'],
): JsonlRead {
  // A file whose records are all `{}` has no column to show either.
  return records.columns.keys.length === 0
    ? { ok: false, problem: { kind: 'empty' } }
    : { ok: true, table: new JsonlTable(bytes, format, records.take(), records.columns, lineEndings) };
}

const contentStart = (bytes: Uint8Array): number => (hasUtf8Bom(bytes) ? UTF8_BOM.length : 0);

/** The line, counted from 1, that the byte at `at` is on. */
function lineAt(bytes: Uint8Array, at: number): number {
  let line = 1;
  for (let lf = bytes.indexOf(LF); lf >= 0 && lf < at; lf = bytes.indexOf(LF, lf + 1)) line += 1;
  return line;
}

function countLineEndings(bytes: Uint8Array): JsonlTable['lineEndings'] {
  const found = { crlf: 0, lf: 0, cr: 0 };
  for (let lf = bytes.indexOf(LF); lf >= 0; lf = bytes.indexOf(LF, lf + 1)) {
    found[lf > 0 && bytes[lf - 1] === CR ? 'crlf' : 'lf'] += 1;
  }
  return found;
}

function isBlank(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (!isSpace(bytes[i])) return false;
  }
  return true;
}

/** A JSONL file, or a JSON array, read as a table; {@link readRecords} makes it. */
export class JsonlTable {
  readonly keys: readonly string[];
  /** The table as CSV: a row of keys, then a row for each record. */
  readonly tableBytes: Uint8Array;
  readonly hasFinalNewline: boolean;
  private readonly scanner: RecordScanner;
  private escapesNonAsciiCache: boolean | null = null;

  constructor(
    private readonly bytes: Uint8Array,
    /** Whether the records are lines of their own or the objects of one array. */
    readonly format: 'jsonl' | 'json',
    private readonly records: Uint32Array,
    private readonly columns: Columns,
    /** How many of the records' lines, or of all lines of a JSON array's file, end in each way. */
    readonly lineEndings: { crlf: number; lf: number; cr: number },
  ) {
    this.keys = columns.keys;
    this.scanner = new RecordScanner(bytes);
    this.hasFinalNewline = bytes.length > 0 && bytes[bytes.length - 1] === LF;
    this.tableBytes = this.buildTable();
  }

  private buildTable(): Uint8Array {
    const { bytes, records, scanner, columns } = this;
    const out = new ByteWriter(bytes.length + 1024);
    const nested = new ByteWriter(256);
    this.keys.forEach((key, i) => {
      if (i > 0) out.byte(COMMA);
      const text = encodeText(key, 'utf-8');
      out.quoted(text, 0, text.length);
    });
    out.byte(LF);
    // The member that holds each column's value in the record at hand, or -1.
    const memberOf = new Int32Array(this.keys.length);
    for (let at = 0; at < records.length; at += RECORD_STRIDE) {
      scanner.read(records[at], records[at + 1]);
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
        } else if (type === NESTED && this.format === 'json') {
          nested.oneLine(bytes, start, end);
          const text = nested.take();
          out.quoted(text, 0, text.length);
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
      for (const edit of changes.filter(({ bytes }) => bytes === undefined)) {
        const type = this.typeOf(members.get(edit.col));
        if (type !== STRING && type !== NULL && edit.value !== '' && encodeAs(edit.value, type) === null) {
          out.push(edit);
        }
      }
    }
    return out;
  }

  /** The file's records as JSON Lines, each on one line. */
  asLines(): Uint8Array {
    const { bytes, records } = this;
    const out = new ByteWriter(bytes.length + 1024);
    for (let at = 0; at < records.length; at += RECORD_STRIDE) {
      out.oneLine(bytes, records[at], records[at + 1]);
      out.byte(LF);
    }
    return out.take();
  }

  /**
   * The file with `edits` written into their records and the `deleted`
   * records left out; every other byte is the file's own. Null when an edited
   * record, or an array without its deleted ones, would not read back, which
   * is a bug: nothing may be written then.
   */
  save(edits: readonly JsonlEdit[], deleted: Uint32Array): Uint8Array | null {
    const { bytes, records } = this;
    const out = new ByteWriter(bytes.length + 1024);
    const changed = byRecord(edits);
    for (const record of deleted) changed.set(record, []);
    const lastKept = this.lastKept(deleted);
    let from = 0;
    for (const record of [...changed.keys()].sort((a, b) => a - b)) {
      const changes = changed.get(record)!;
      if (changes.length === 0) {
        const [start, end] = this.cut(record, lastKept);
        out.raw(bytes, from, Math.max(from, start));
        from = end;
        continue;
      }
      const at = (record - 1) * RECORD_STRIDE;
      out.raw(bytes, from, records[at]);
      const text = this.rewriteRecord(record, changes);
      if (!new RecordScanner(text).read(0, text.length)) {
        return null;
      }
      out.raw(text, 0, text.length);
      from = records[at + 1];
    }
    out.raw(bytes, from, bytes.length);
    const saved = out.take();
    const total = records.length / RECORD_STRIDE;
    if (this.format === 'json') {
      return deleted.length === 0 || countObjects(saved) === total - deleted.length ? saved : null;
    }
    // A file that ended without a line ending still does when its last line is gone.
    const lastGone = lastKept < total;
    if (lastGone && !this.hasFinalNewline && saved[saved.length - 1] === LF) {
      return saved.slice(0, saved[saved.length - 2] === CR ? -2 : -1);
    }
    return saved;
  }

  /** The last record that stays when `deleted` (ascending) go, or 0 when none does. */
  private lastKept(deleted: Uint32Array): number {
    let last = this.records.length / RECORD_STRIDE;
    for (let i = deleted.length - 1; i >= 0 && deleted[i] === last; i--) last -= 1;
    return last;
  }

  /**
   * The bytes that go with a deleted record: its line, or in an array the
   * object with the comma and the spacing up to the next one. After the last
   * object that stays, everything up to the last object's end goes, so no
   * comma is left before the closing bracket.
   */
  private cut(record: number, lastKept: number): [start: number, end: number] {
    const { bytes, records } = this;
    const at = (record - 1) * RECORD_STRIDE;
    if (this.format === 'jsonl') {
      return [records[at], records[at + 2]];
    }
    if (record < lastKept) {
      return [records[at], records[at + RECORD_STRIDE]];
    }
    const start =
      lastKept > 0 ? records[(lastKept - 1) * RECORD_STRIDE + 1] : bytes.indexOf(OPEN_BRACKET) + 1;
    return [start, records[records.length - 1]];
  }

  /** The JSON of a cell's value as the file writes it; empty when the record does not have the key. */
  valueBytes(record: number, col: number): Uint8Array {
    const member = this.readRecord(record).get(col);
    const { valueStart, valueEnd } = this.scanner;
    return member === undefined
      ? new Uint8Array(0)
      : this.bytes.subarray(valueStart[member], valueEnd[member]);
  }

  /** Read a record; the member that holds each column's value. */
  private readRecord(record: number): Map<number, number> {
    const at = (record - 1) * RECORD_STRIDE;
    this.scanner.read(this.records[at], this.records[at + 1]);
    const members = new Map<number, number>();
    for (let i = 0; i < this.scanner.count; i++) {
      members.set(this.columns.of(this.scanner, i), i);
    }
    return members;
  }

  private typeOf(member: number | undefined): number {
    return member === undefined ? NULL : this.scanner.valueType[member];
  }

  /** A record's text with `changes` (at least one) in place. */
  private rewriteRecord(record: number, changes: readonly JsonlEdit[]): Uint8Array {
    const { bytes, records, scanner } = this;
    const members = this.readRecord(record);
    const at = (record - 1) * RECORD_STRIDE;
    const open = bytes.indexOf(OPEN_BRACE, records[at]) + 1;
    const replaced: Array<{ start: number; end: number; text: string }> = [];
    const added: string[] = [];
    const gone = new Set<number>();
    const { count, keyStart, keyEnd, valueStart, valueEnd } = scanner;
    // A new member is spaced as the record's first ones are.
    const slice = (start: number, end: number): string => decodeBytes(bytes.subarray(start, end), 'utf-8');
    const colon = count > 0 ? slice(keyEnd[0], valueStart[0]) : ':';
    const indent = count > 0 ? slice(open, keyStart[0]) : '';
    const comma =
      count > 1
        ? slice(valueEnd[0], keyStart[1])
        : `,${indent.includes('\n') ? indent : colon.endsWith(' ') ? ' ' : ''}`;
    for (const { col, value, bytes: json } of changes) {
      const member = members.get(col);
      if (json?.length === 0) {
        if (member !== undefined) gone.add(member);
        continue;
      }
      const text = json
        ? decodeBytes(json, 'utf-8')
        : this.encodeValue(value, this.typeOf(member), this.columns.types[col]);
      if (member !== undefined) {
        replaced.push({ start: valueStart[member], end: valueEnd[member], text });
      } else {
        added.push(`${this.encodeString(this.keys[col])}${colon}${text}`);
      }
    }
    // A member goes with the comma before it, or with the one after it while none stays before it.
    let stays = 0;
    for (let i = 0; i < count; i++) {
      if (!gone.has(i)) {
        stays += 1;
      } else if (stays > 0) {
        replaced.push({ start: valueEnd[i - 1], end: valueEnd[i], text: '' });
      } else {
        replaced.push({ start: keyStart[i], end: i + 1 < count ? keyStart[i + 1] : valueEnd[i], text: '' });
      }
    }
    if (added.length > 0) {
      const after = count > 0 ? valueEnd[count - 1] : open;
      replaced.push({ start: after, end: after, text: (stays > 0 ? comma : '') + added.join(comma) });
    }
    replaced.sort((a, b) => a.start - b.start || a.end - b.end);
    const out = new ByteWriter(records[at + 1] - records[at] + 64);
    let from = records[at];
    for (const { start, end, text } of replaced) {
      out.raw(bytes, from, start);
      const encoded = encodeText(text, 'utf-8');
      out.raw(encoded, 0, encoded.length);
      from = end;
    }
    out.raw(bytes, from, records[at + 1]);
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

/** How many objects the array that is all of `bytes` holds, or -1 when it is none. */
function countObjects(bytes: Uint8Array): number {
  let count = 0;
  const problem = new RecordScanner(bytes).array(contentStart(bytes), () => {
    count += 1;
    return true;
  });
  return problem === null ? count : -1;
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
  if (new RecordScanner(bytes).only() !== type) {
    return null;
  }
  // Line breaks between the parts of an object typed over several lines; none can be inside a string.
  return trimmed.replace(/\s*[\r\n]\s*/g, ' ');
}

/** `text` when it is one JSON object or array, on one line; null otherwise. */
export function nestedJson(text: string): string | null {
  return /^\s*[[{]/.test(text) ? encodeAs(text, NESTED) : null;
}
