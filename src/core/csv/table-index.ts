// SPDX-License-Identifier: MIT
/**
 * Where the records and fields of a table are in its bytes.
 *
 * The engine tells that for one stretch of whole records at a time
 * (`pieces.ts`), counted from the start of the stretch. What it told stays as
 * it is; where each stretch starts in the table is kept beside it. So when a
 * save changes a few cells, the index of the new bytes takes over what was
 * told of all the stretches the save left alone, though they start elsewhere
 * now, and the index before stays right too.
 */
import {
  DIAG_STRIDE,
  FIELD_STRIDE,
  FLAG_QUOTED,
  RECORD_STRIDE,
  readDiagnostics,
  type DelimiterId,
  type Diagnostic,
  type FieldNode,
  type ParsedIndex,
} from './byte-csv-parser';
import { decodesCleanly, type EncodingId } from './encoding';
import { fieldNode, fieldValue } from './field-node';

/** What is known of one stretch of whole records, wherever it stands. It is never changed. */
export interface Piece {
  /** How many bytes it takes. */
  readonly length: number;
  /** As the engine gives them (`ParsedIndex`), counted from the start of the stretch. */
  readonly records: Uint32Array;
  readonly fields: Uint32Array;
  readonly lineEndings: ParsedIndex['lineEndings'];
  readonly bomLength: number;
  /**
   * What is wrong in its fields, as the engine gives it. That a record has another number of
   * fields than the table is no matter of the stretch, which does not know the table.
   */
  readonly problems: Uint32Array;
  /** The fewest and the most fields of a record in it. */
  readonly fewestFields: number;
  readonly mostFields: number;
  /** Whether all of it can be decoded. */
  readonly isClean: boolean;
}

/** A piece where it stands in one table. */
interface Placed {
  readonly piece: Piece;
  /** The byte it starts at. */
  readonly start: number;
  /** The numbers its first record and its first field have in the table, and the one of the record after it. */
  readonly firstRecord: number;
  readonly firstField: number;
  readonly nextRecord: number;
  /** Its bytes, which its positions count in. */
  readonly bytes: Uint8Array;
}

/** What {@link TableIndex.formOf} adds up: a field between quotes, and one with blanks between them and the delimiter. */
export const IN_QUOTES = 1;
export const BLANKS_OUTSIDE = 2;

/** Where a record is in the table bytes, with its line ending. */
export interface RecordSpan {
  start: number;
  end: number;
  termStart: number;
  termEnd: number;
  fieldCount: number;
}

export class TableIndex {
  readonly recordCount: number;
  /** The most fields of a record. */
  readonly columnCount: number;
  readonly lineEndings: ParsedIndex['lineEndings'];
  /** Whether nothing in the table is undecodable. */
  readonly isClean: boolean;
  private readonly placed: readonly Placed[];
  /** The piece that was looked in last. What is looked for next is mostly in it too. */
  private last: Placed;
  private problemCountCache: number | null = null;

  /**
   * `pieces` were read from `bytes` with `delimiter`, and cover them from the first to the last. There is at
   * least one, which has no record when the table has none.
   */
  constructor(
    readonly bytes: Uint8Array,
    readonly delimiter: DelimiterId,
    readonly encoding: EncodingId,
    readonly pieces: readonly Piece[],
  ) {
    const placed: Placed[] = [];
    const lineEndings = { crlf: 0, lf: 0, cr: 0 };
    let [start, firstRecord, firstField, mostFields] = [0, 0, 0, 0];
    for (const piece of pieces) {
      const nextRecord = firstRecord + piece.records.length / RECORD_STRIDE;
      const stretch = bytes.subarray(start, start + piece.length);
      placed.push({ piece, start, firstRecord, firstField, nextRecord, bytes: stretch });
      start += piece.length;
      firstRecord = nextRecord;
      firstField += piece.fields.length / FIELD_STRIDE;
      mostFields = Math.max(mostFields, piece.mostFields);
      lineEndings.crlf += piece.lineEndings.crlf;
      lineEndings.lf += piece.lineEndings.lf;
      lineEndings.cr += piece.lineEndings.cr;
    }
    this.placed = placed;
    this.last = placed[0];
    this.recordCount = firstRecord;
    this.columnCount = mostFields;
    this.lineEndings = lineEndings;
    this.isClean = pieces.every((piece) => piece.isClean);
  }

  get bomLength(): number {
    return this.pieces[0].bomLength;
  }

  get hasFinalNewline(): boolean {
    const { records } = this.pieces[this.pieces.length - 1];
    const last = records.length - RECORD_STRIDE;
    return last >= 0 && records[last + 2] < records[last + 3];
  }

  /** The piece that has `record`, which must be one of the table. */
  private pieceWith(record: number): Placed {
    if (record < this.last.firstRecord || record >= this.last.nextRecord) {
      let lo = 0;
      let hi = this.placed.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (record < this.placed[mid].nextRecord) hi = mid;
        else lo = mid + 1;
      }
      this.last = this.placed[lo];
    }
    return this.last;
  }

  /** Where `record`, one of the table, is. */
  spanOf(record: number): RecordSpan {
    const { piece, start, firstRecord } = this.pieceWith(record);
    const { records } = piece;
    const at = (record - firstRecord) * RECORD_STRIDE;
    return {
      start: start + records[at],
      end: start + records[at + 1],
      termStart: start + records[at + 2],
      termEnd: start + records[at + 3],
      fieldCount: records[at + 5],
    };
  }

  /** How many fields `record`, one of the table, has. */
  fieldCount(record: number): number {
    const { piece, firstRecord } = this.pieceWith(record);
    return piece.records[(record - firstRecord) * RECORD_STRIDE + 5];
  }

  /** The number of a field, counted through all of the table, or -1 where there is none. */
  fieldAt(record: number, col: number): number {
    if (record < 0 || record >= this.recordCount || col < 0) {
      return -1;
    }
    const { piece, firstRecord, firstField } = this.pieceWith(record);
    const at = (record - firstRecord) * RECORD_STRIDE;
    return col < piece.records[at + 5] ? firstField + piece.records[at + 4] + col : -1;
  }

  /** Whether all of `record`, one of the table, can be decoded. */
  isCleanAt(record: number): boolean {
    const { piece, firstRecord, bytes } = this.pieceWith(record);
    const at = (record - firstRecord) * RECORD_STRIDE;
    return (
      piece.isClean || decodesCleanly(bytes.subarray(piece.records[at], piece.records[at + 1]), this.encoding)
    );
  }

  /** The text of a field that is there. */
  valueOf(record: number, col: number): string {
    const { piece, firstRecord, bytes } = this.pieceWith(record);
    const field = piece.records[(record - firstRecord) * RECORD_STRIDE + 4] + col;
    return fieldValue(bytes, piece.fields, field, this.encoding);
  }

  /** All there is to know of a field that is there. */
  nodeOf(record: number, col: number): FieldNode {
    const { piece, firstRecord, start, bytes } = this.pieceWith(record);
    const field = piece.records[(record - firstRecord) * RECORD_STRIDE + 4] + col;
    return fieldNode(bytes, start, piece.fields, field, this.encoding, !piece.isClean);
  }

  /** The bytes of a field that is there. */
  bytesOf(record: number, col: number): Uint8Array {
    const { piece, firstRecord, bytes } = this.pieceWith(record);
    const at = (piece.records[(record - firstRecord) * RECORD_STRIDE + 4] + col) * FIELD_STRIDE;
    return bytes.subarray(piece.fields[at], piece.fields[at + 1]);
  }

  /** Where a field that is there starts and ends. */
  rangeOf(record: number, col: number): { start: number; end: number } {
    const { piece, firstRecord, start } = this.pieceWith(record);
    const at = (piece.records[(record - firstRecord) * RECORD_STRIDE + 4] + col) * FIELD_STRIDE;
    return { start: start + piece.fields[at], end: start + piece.fields[at + 1] };
  }

  /** How a field that is there is written: {@link IN_QUOTES}, {@link BLANKS_OUTSIDE}, both added up, or 0. */
  formOf(record: number, col: number): number {
    const { piece, firstRecord } = this.pieceWith(record);
    const at = (piece.records[(record - firstRecord) * RECORD_STRIDE + 4] + col) * FIELD_STRIDE;
    const { fields } = piece;
    if ((fields[at + 6] & FLAG_QUOTED) === 0) {
      return 0;
    }
    return fields[at] < fields[at + 4] || fields[at + 5] < fields[at + 1]
      ? IN_QUOTES + BLANKS_OUTSIDE
      : IN_QUOTES;
  }

  /** Whether every value of `record`, one of the table, is between quotes. */
  isAllQuoted(record: number): boolean {
    const { piece, firstRecord } = this.pieceWith(record);
    const at = (record - firstRecord) * RECORD_STRIDE;
    const [first, count] = [piece.records[at + 4], piece.records[at + 5]];
    for (let field = first; field < first + count; field++) {
      if ((piece.fields[field * FIELD_STRIDE + 6] & FLAG_QUOTED) === 0) {
        return false;
      }
    }
    return true;
  }

  /** What is wrong in the fields, from the first one on. */
  fieldProblems(): Diagnostic[] {
    return this.placed.flatMap(({ piece, firstRecord }) => readDiagnostics(piece.problems, firstRecord));
  }

  /** How many problems the engine finds in the whole table, whose records it compares with the first one. */
  get problemCount(): number {
    if (this.problemCountCache === null) {
      let count = 0;
      for (const { problems } of this.pieces) {
        count += problems.length / DIAG_STRIDE;
      }
      this.eachOfOtherLength(0, () => {
        count += 1;
      });
      this.problemCountCache = count;
    }
    return this.problemCountCache;
  }

  /** Calls `visit` for every record after `first` that has another number of fields than it. */
  eachOfOtherLength(first: number, visit: (record: number, fieldCount: number) => void): void {
    if (first >= this.recordCount) {
      return;
    }
    const expected = this.fieldCount(first);
    for (const { piece, firstRecord, nextRecord } of this.placed) {
      if (nextRecord <= first || (piece.fewestFields === expected && piece.mostFields === expected)) {
        continue;
      }
      for (let record = Math.max(first, firstRecord); record < nextRecord; record++) {
        const fieldCount = piece.records[(record - firstRecord) * RECORD_STRIDE + 5];
        if (fieldCount !== expected) {
          visit(record, fieldCount);
        }
      }
    }
  }
}
