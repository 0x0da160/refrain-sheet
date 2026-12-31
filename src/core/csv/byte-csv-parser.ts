// SPDX-License-Identifier: MIT
import { hasUtf8Bom } from './encoding';

export type DelimiterId = ',' | ';' | '\t';

const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;
const SPACE = 0x20;
const TAB = 0x09;

export type DiagnosticType =
  'unclosed-quote' | 'text-after-quote' | 'bare-quote' | 'inconsistent-field-count' | 'ambiguous';

export interface Diagnostic {
  /** 1-based record number. */
  row: number;
  /** 1-based field number within the record. */
  column: number;
  type: DiagnosticType;
  /** Extra data for inconsistent-field-count. */
  expected?: number;
  actual?: number;
  /**
   * For inconsistent-field-count: the 1-based row whose field count is
   * `expected`. Absent means row 1; a file with notes above its table counts
   * from the table's first row instead (see `countLeadingNoteRows`).
   */
  reference?: number;
}

/**
 * A materialized field. All positions are byte offsets into the original
 * file, so the serializer can copy unmodified regions byte-for-byte.
 * Fields are materialized lazily from the flat parse index (see
 * LosslessDocument); for large files most fields are never materialized.
 */
export interface FieldNode {
  /** Full raw span of the field, including whitespace around quotes. */
  start: number;
  end: number;
  quoted: boolean;
  /** Byte range of the value portion (inside the quotes for quoted fields). */
  contentStart: number;
  contentEnd: number;
  /** start..prefixEnd — preserved bytes before the opening quote. */
  prefixEnd: number;
  /** suffixStart..end — preserved bytes after the closing quote. */
  suffixStart: number;
  /** Original decoded display value. */
  value: string;
  /** The field's value bytes contain sequences the encoding cannot decode. */
  hasUndecodable: boolean;
  /** The field has a structural problem (unclosed quote, bare quote, trailing text). */
  malformed: boolean;
}

interface LineEndingStats {
  crlf: number;
  lf: number;
  cr: number;
}

/**
 * Flat structural index of a parsed CSV byte sequence. The layout matches
 * the Rust/WASM core exactly (see wasm/src/csv.rs):
 *
 * - records, stride RECORD_STRIDE:
 *   [start, end, termStart, termEnd, fieldOffset, fieldCount]
 * - fields, stride FIELD_STRIDE:
 *   [start, end, contentStart, contentEnd, prefixEnd, suffixStart, flags]
 * - diagnostics, stride DIAG_STRIDE:
 *   [row (1-based), column (1-based), type, expected, actual]
 */
export interface ParsedIndex {
  records: Uint32Array;
  fields: Uint32Array;
  diagnostics: Uint32Array;
  lineEndings: LineEndingStats;
  hasFinalNewline: boolean;
  /** Byte length of a leading UTF-8 BOM (0 or 3). */
  bomLength: number;
}

export const RECORD_STRIDE = 6;
export const FIELD_STRIDE = 7;
export const DIAG_STRIDE = 5;

export const FLAG_QUOTED = 1;
export const FLAG_MALFORMED = 2;

/** Numeric diagnostic codes shared with the WASM core. */
const DIAG_TYPES: readonly DiagnosticType[] = [
  'unclosed-quote',
  'text-after-quote',
  'bare-quote',
  'inconsistent-field-count',
  'ambiguous',
];

const DIAG_UNCLOSED_QUOTE = 0;
const DIAG_TEXT_AFTER_QUOTE = 1;
const DIAG_BARE_QUOTE = 2;
export const DIAG_INCONSISTENT_FIELD_COUNT = 3;
const DIAG_AMBIGUOUS = 4;

function isFieldWhitespace(byte: number, delimiter: number): boolean {
  return byte === SPACE || (byte === TAB && delimiter !== TAB);
}

/** Replace `""` byte pairs with `"` inside quoted content. Safe at byte level for all supported encodings. */
export function unescapeQuotedBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[n++] = bytes[i];
    if (bytes[i] === QUOTE && i + 1 < bytes.length && bytes[i + 1] === QUOTE) {
      i += 1;
    }
  }
  return out.subarray(0, n);
}

/** What the records say about one delimiter. */
interface DelimiterUse {
  /** All of it, in every record. */
  total: number;
  /** Whether most records have it, and most of those the same number of it. */
  makesColumns: boolean;
  /**
   * The records that agree on the number count, more so when the number is
   * higher and when the first record, often the headings, has it too.
   */
  evenness: number;
}

function delimiterUse(perRecord: readonly number[]): DelimiterUse {
  const counts = perRecord.filter((count) => count > 0);
  const recordsWith = new Map<number, number>();
  for (const count of counts) {
    recordsWith.set(count, (recordsWith.get(count) ?? 0) + 1);
  }
  let alike = 0;
  let number = 0;
  for (const [count, records] of recordsWith) {
    if (records > alike || (records === alike && count > number)) {
      alike = records;
      number = count;
    }
  }
  return {
    total: counts.reduce((sum, count) => sum + count, 0),
    makesColumns: counts.length * 5 >= perRecord.length * 4 && alike * 3 >= counts.length * 2,
    evenness: ((alike * number) / (number + 1)) * (perRecord[0] === number ? 1.5 : 1),
  };
}

/**
 * Guess the delimiter from the first part of the file, outside quoted regions:
 * the one that makes the most even columns, so that the commas of `1,234,567`
 * in a tab-separated file do not win. When that one makes no columns, as in a
 * file whose rows all differ in length, the most frequent one. Defaults to a
 * comma.
 */
export function detectDelimiter(bytes: Uint8Array): DelimiterId {
  const limit = Math.min(bytes.length, 64 * 1024);
  // How many of `,`, `;` and tab the records have, for the records that have any.
  const records: number[][] = [];
  let counts = [0, 0, 0];
  const endRecord = (): void => {
    if (counts.some((count) => count > 0)) {
      records.push(counts);
      counts = [0, 0, 0];
    }
  };
  let inQuotes = false;
  let anyEnded = false;
  for (let i = hasUtf8Bom(bytes) ? 3 : 0; i < limit; i++) {
    const b = bytes[i];
    if (b === QUOTE) {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (b === 0x2c) counts[0] += 1;
      else if (b === 0x3b) counts[1] += 1;
      else if (b === TAB) counts[2] += 1;
      else if (b === CR || b === LF) {
        anyEnded = true;
        endRecord();
      }
    }
  }
  // A record cut off by the limit does not have all of its delimiters.
  if (limit === bytes.length || !anyEnded) {
    endRecord();
  }
  const uses = ([',', ';', '\t'] as const).map((id, d) => ({
    id,
    ...delimiterUse(records.map((record) => record[d])),
  }));
  const mostFrequent = uses.reduce((best, use) => (use.total > best.total ? use : best));
  const mostEven = uses.reduce((best, use) =>
    use.evenness > best.evenness || (use.evenness === best.evenness && use.total > best.total) ? use : best,
  );
  return (mostEven.makesColumns ? mostEven : mostFrequent).id;
}

/** Growable Uint32Array buffer so large files avoid millions of array pushes. */
class U32Buf {
  private buf = new Uint32Array(1024);
  length = 0;

  push6(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.ensure(6);
    const buf = this.buf;
    let n = this.length;
    buf[n++] = a;
    buf[n++] = b;
    buf[n++] = c;
    buf[n++] = d;
    buf[n++] = e;
    buf[n++] = f;
    this.length = n;
  }

  push7(a: number, b: number, c: number, d: number, e: number, f: number, g: number): void {
    this.ensure(7);
    const buf = this.buf;
    let n = this.length;
    buf[n++] = a;
    buf[n++] = b;
    buf[n++] = c;
    buf[n++] = d;
    buf[n++] = e;
    buf[n++] = f;
    buf[n++] = g;
    this.length = n;
  }

  push5(a: number, b: number, c: number, d: number, e: number): void {
    this.ensure(5);
    const buf = this.buf;
    let n = this.length;
    buf[n++] = a;
    buf[n++] = b;
    buf[n++] = c;
    buf[n++] = d;
    buf[n++] = e;
    this.length = n;
  }

  at(i: number): number {
    return this.buf[i];
  }

  toArray(): Uint32Array {
    return this.buf.slice(0, this.length);
  }

  private ensure(extra: number): void {
    if (this.length + extra <= this.buf.length) return;
    const next = new Uint32Array(Math.max(this.buf.length * 2, this.length + extra));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
}

/**
 * Parse CSV structure at the byte level into a flat index (JS fallback
 * implementation; semantics identical to the Rust/WASM core). The structural
 * bytes `"`, the delimiter, CR, and LF never occur inside multibyte
 * characters in UTF-8, CP932, or EUC-JP, so structure is tracked before any
 * text is decoded. Parsing never modifies the input and never repairs
 * malformed content.
 */
export function parseCsvIndexJs(
  bytes: Uint8Array,
  delimiter: DelimiterId,
  treatUtf8Bom: boolean,
): ParsedIndex {
  const delimByte = delimiter.charCodeAt(0);
  const bomLength = treatUtf8Bom && hasUtf8Bom(bytes) ? 3 : 0;
  const len = bytes.length;
  const records = new U32Buf();
  const fields = new U32Buf();
  const diagnostics = new U32Buf();
  const lineEndings: LineEndingStats = { crlf: 0, lf: 0, cr: 0 };

  let pos = bomLength;
  let recordCount = 0;
  while (pos < len) {
    const recordStart = pos;
    const fieldOffset = fields.length / FIELD_STRIDE;
    let fieldCount = 0;
    let termStart: number;
    let termEnd: number;
    let lastFieldEnd: number;
    for (;;) {
      // ----- scan one field (same algorithm as wasm/src/csv.rs) -----
      const fieldStart = pos;
      let i = pos;
      while (i < len && isFieldWhitespace(bytes[i], delimByte)) i++;
      if (i < len && bytes[i] === QUOTE) {
        const prefixEnd = i;
        const contentStart = i + 1;
        let j = contentStart;
        let closed = false;
        while (j < len) {
          if (bytes[j] === QUOTE) {
            if (j + 1 < len && bytes[j + 1] === QUOTE) {
              j += 2;
              continue;
            }
            closed = true;
            break;
          }
          j += 1;
        }
        if (!closed) {
          // Unclosed quote: the rest of the file belongs to this field.
          fields.push7(fieldStart, len, contentStart, len, prefixEnd, len, FLAG_QUOTED | FLAG_MALFORMED);
          fieldCount += 1;
          diagnostics.push5(recordCount + 1, fieldCount, DIAG_UNCLOSED_QUOTE, 0, 0);
          let sawTerminator = false;
          for (let k = contentStart; k < len; k++) {
            if (bytes[k] === CR || bytes[k] === LF) {
              sawTerminator = true;
              break;
            }
          }
          if (sawTerminator) {
            diagnostics.push5(recordCount + 1, fieldCount, DIAG_AMBIGUOUS, 0, 0);
          }
          lastFieldEnd = len;
          pos = len;
        } else {
          const contentEnd = j;
          const suffixStart = j + 1;
          let end = suffixStart;
          let junk = false;
          while (end < len && bytes[end] !== delimByte && bytes[end] !== CR && bytes[end] !== LF) {
            if (!isFieldWhitespace(bytes[end], delimByte)) junk = true;
            end += 1;
          }
          fields.push7(
            fieldStart,
            end,
            contentStart,
            contentEnd,
            prefixEnd,
            suffixStart,
            FLAG_QUOTED | (junk ? FLAG_MALFORMED : 0),
          );
          fieldCount += 1;
          if (junk) {
            diagnostics.push5(recordCount + 1, fieldCount, DIAG_TEXT_AFTER_QUOTE, 0, 0);
          }
          lastFieldEnd = end;
          pos = end;
        }
      } else {
        // Unquoted field: everything up to the delimiter or record
        // terminator, including surrounding whitespace, is the raw value.
        let end = i;
        let bareQuote = false;
        while (end < len && bytes[end] !== delimByte && bytes[end] !== CR && bytes[end] !== LF) {
          if (bytes[end] === QUOTE) bareQuote = true;
          end += 1;
        }
        fields.push7(fieldStart, end, fieldStart, end, fieldStart, end, bareQuote ? FLAG_MALFORMED : 0);
        fieldCount += 1;
        if (bareQuote) {
          diagnostics.push5(recordCount + 1, fieldCount, DIAG_BARE_QUOTE, 0, 0);
        }
        lastFieldEnd = end;
        pos = end;
      }

      if (pos >= len) {
        termStart = len;
        termEnd = len;
        break;
      }
      const b = bytes[pos];
      if (b === delimByte) {
        pos += 1;
        if (pos >= len) {
          // Trailing delimiter at EOF implies a final empty field.
          fields.push7(len, len, len, len, len, len, 0);
          fieldCount += 1;
          lastFieldEnd = len;
          termStart = len;
          termEnd = len;
          break;
        }
        continue;
      }
      termStart = pos;
      if (b === CR && pos + 1 < len && bytes[pos + 1] === LF) {
        termEnd = pos + 2;
        lineEndings.crlf += 1;
      } else {
        termEnd = pos + 1;
        if (b === CR) lineEndings.cr += 1;
        else lineEndings.lf += 1;
      }
      pos = termEnd;
      break;
    }
    records.push6(recordStart, lastFieldEnd, termStart, termEnd, fieldOffset, fieldCount);
    recordCount += 1;
  }

  if (recordCount > 1) {
    const expected = records.at(5);
    for (let r = 1; r < recordCount; r++) {
      const actual = records.at(r * RECORD_STRIDE + 5);
      if (actual !== expected) {
        diagnostics.push5(r + 1, 1, DIAG_INCONSISTENT_FIELD_COUNT, expected, actual);
      }
    }
  }

  const hasFinalNewline =
    recordCount > 0 &&
    records.at((recordCount - 1) * RECORD_STRIDE + 2) < records.at((recordCount - 1) * RECORD_STRIDE + 3);

  return {
    records: records.toArray(),
    fields: fields.toArray(),
    diagnostics: diagnostics.toArray(),
    lineEndings,
    hasFinalNewline,
    bomLength,
  };
}

/** The diagnostics in a flat list of them, whose rows count from the one after `rowsBefore`. */
export function readDiagnostics(list: Uint32Array, rowsBefore: number): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (let i = 0; i < list.length; i += DIAG_STRIDE) {
    const type = DIAG_TYPES[list[i + 2]];
    const diag: Diagnostic = { row: list[i] + rowsBefore, column: list[i + 1], type };
    if (type === 'inconsistent-field-count') {
      diag.expected = list[i + 3];
      diag.actual = list[i + 4];
    }
    out.push(diag);
  }
  return out;
}

/** Longest field {@link asciiString} builds by hand; longer ones go to `TextDecoder`, which wins there. */
const ASCII_FAST_MAX = 32;

/**
 * The string for `bytes[start..end)` when that range is short and pure ASCII
 * (collapsing each doubled quote to one when `unescape` is set, exactly like
 * `unescapeQuotedBytes`), or null to fall back to the full decoder.
 */
export function asciiString(bytes: Uint8Array, start: number, end: number, unescape: boolean): string | null {
  if (end - start > ASCII_FAST_MAX) {
    return null;
  }
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b > 0x7f) {
      return null;
    }
    out += String.fromCharCode(b);
    if (unescape && b === 0x22 && i + 1 < end && bytes[i + 1] === 0x22) {
      i += 1;
    }
  }
  return out;
}
