// SPDX-License-Identifier: MIT
/**
 * The index of a large file, made from pieces of the file.
 *
 * To hand the engine a whole file has two costs that grow with it: nothing
 * else runs until it is read, and the memory of the WASM core, which it never
 * gives back, becomes several times the file. So a file over
 * {@link PIECE_BYTES} is read piece by piece, and the parts are put together
 * into the index the engine gives for the whole file.
 *
 * A piece can end anywhere: in a quoted value, in a character, between a CR
 * and its LF. Only its last record can read differently for that, so that one
 * is left out, and the next piece starts where it starts.
 */
import {
  DIAG_INCONSISTENT_FIELD_COUNT,
  DIAG_STRIDE,
  FIELD_STRIDE,
  RECORD_STRIDE,
  type DelimiterId,
  type ParsedIndex,
} from './byte-csv-parser';
import { getCsvEngine } from './engine';
import type { PacedWork } from '../paced-work';

/** How much of a file is read at once. */
const PIECE_BYTES = 2 * 1024 * 1024;

/** Positions in a field of the index; what follows them are its flags. */
const FIELD_POSITIONS = 6;
/** Positions in a record of the index; its first field and its number of fields follow. */
const RECORD_POSITIONS = 4;

const CR = 0x0d;

/** Room for `expected` numbers, or for the `needed` ones when there is no memory for more. */
function emptyList(needed: number, expected: number): Uint32Array<ArrayBuffer> {
  try {
    return new Uint32Array(Math.max(needed, Math.ceil(expected)));
  } catch {
    return new Uint32Array(needed);
  }
}

/** A list of numbers that grows. */
class Numbers {
  private values = new Uint32Array(0);
  length = 0;

  /** Room for `count` more numbers, to be written from {@link length} on. When it has to grow, it takes `expected` in all. */
  room(count: number, expected: number): Uint32Array {
    const needed = this.length + count;
    if (needed > this.values.length) {
      const next = emptyList(needed, Math.max(expected, this.values.length * 1.25));
      next.set(this.values.subarray(0, this.length));
      this.values = next;
    }
    return this.values;
  }

  all(): Uint32Array {
    return this.values.subarray(0, this.length);
  }
}

/** The index of a whole file, while its pieces are read. */
class IndexInParts {
  private readonly records = new Numbers();
  private readonly fields = new Numbers();
  private readonly diagnostics = new Numbers();
  private readonly lineEndings = { crlf: 0, lf: 0, cr: 0 };
  private bomLength = 0;

  constructor(private readonly bytes: Uint8Array) {}

  /** Take the first `count` records of `piece`, which was read from `at` on and is needed up to `next`. */
  add(piece: ParsedIndex, count: number, at: number, next: number): void {
    const recordsBefore = this.records.length / RECORD_STRIDE;
    const fieldsBefore = this.fields.length / FIELD_STRIDE;
    const isAll = count * RECORD_STRIDE === piece.records.length;
    const fieldCount = isAll
      ? piece.fields.length / FIELD_STRIDE
      : piece.records[count * RECORD_STRIDE + RECORD_POSITIONS];
    // As many as there would be if the rest of the file were like this, and a little more.
    const inAll = (list: Numbers, added: number): number =>
      ((list.length + added) / next) * this.bytes.length * 1.05;

    const recordNumbers = count * RECORD_STRIDE;
    const records = this.records.room(recordNumbers, inAll(this.records, recordNumbers));
    for (let from = 0, to = this.records.length; from < recordNumbers; from += RECORD_STRIDE) {
      for (let i = 0; i < RECORD_POSITIONS; i++) {
        records[to++] = piece.records[from + i] + at;
      }
      records[to++] = piece.records[from + RECORD_POSITIONS] + fieldsBefore;
      records[to++] = piece.records[from + RECORD_POSITIONS + 1];
    }
    this.records.length += recordNumbers;

    const fieldNumbers = fieldCount * FIELD_STRIDE;
    const fields = this.fields.room(fieldNumbers, inAll(this.fields, fieldNumbers));
    for (let from = 0, to = this.fields.length; from < fieldNumbers; from += FIELD_STRIDE) {
      for (let i = 0; i < FIELD_POSITIONS; i++) {
        fields[to++] = piece.fields[from + i] + at;
      }
      fields[to++] = piece.fields[from + FIELD_POSITIONS];
    }
    this.fields.length += fieldNumbers;

    this.addDiagnostics(piece.diagnostics, count, recordsBefore);
    this.addLineEndings(piece, count, at);
    if (at === 0) {
      this.bomLength = piece.bomLength;
    }
  }

  private addDiagnostics(found: Uint32Array, count: number, recordsBefore: number): void {
    for (let i = 0; i < found.length; i += DIAG_STRIDE) {
      const row = found[i];
      const type = found[i + 2];
      // The number of fields is compared with the first record of the file, not of the piece (`finish`).
      if (row <= count && type !== DIAG_INCONSISTENT_FIELD_COUNT) {
        this.addDiagnostic(row + recordsBefore, found[i + 1], type, found[i + 3], found[i + 4]);
      }
    }
  }

  private addDiagnostic(row: number, column: number, type: number, expected: number, actual: number): void {
    const diagnostics = this.diagnostics.room(DIAG_STRIDE, this.diagnostics.length * 2);
    let to = this.diagnostics.length;
    diagnostics[to++] = row;
    diagnostics[to++] = column;
    diagnostics[to++] = type;
    diagnostics[to++] = expected;
    diagnostics[to++] = actual;
    this.diagnostics.length = to;
  }

  private addLineEndings(piece: ParsedIndex, count: number, at: number): void {
    const { crlf, lf, cr } = piece.lineEndings;
    this.lineEndings.crlf += crlf;
    this.lineEndings.lf += lf;
    this.lineEndings.cr += cr;
    if (count * RECORD_STRIDE < piece.records.length) {
      // The engine counted the ending of the record that is left out too.
      const [termStart, termEnd] = piece.records.subarray(count * RECORD_STRIDE + 2);
      if (termEnd - termStart === 2) {
        this.lineEndings.crlf -= 1;
      } else if (termEnd > termStart) {
        this.lineEndings[this.bytes[at + termStart] === CR ? 'cr' : 'lf'] -= 1;
      }
    }
  }

  finish(): ParsedIndex {
    const records = this.records.all();
    const expected = records[RECORD_STRIDE - 1];
    for (let i = RECORD_STRIDE; i < records.length; i += RECORD_STRIDE) {
      const actual = records[i + RECORD_STRIDE - 1];
      if (actual !== expected) {
        this.addDiagnostic(i / RECORD_STRIDE + 1, 1, DIAG_INCONSISTENT_FIELD_COUNT, expected, actual);
      }
    }
    const last = records.length - RECORD_STRIDE;
    return {
      records,
      fields: this.fields.all(),
      diagnostics: this.diagnostics.all(),
      lineEndings: this.lineEndings,
      hasFinalNewline: last >= 0 && records[last + 2] < records[last + 3],
      bomLength: this.bomLength,
    };
  }
}

/** The index the engine gives for `bytes`, whose work can pause between pieces of `pieceBytes`. */
export function* readIndex(
  bytes: Uint8Array,
  delimiter: DelimiterId,
  treatUtf8Bom: boolean,
  pieceBytes = PIECE_BYTES,
): PacedWork<ParsedIndex> {
  const engine = getCsvEngine();
  if (bytes.length <= pieceBytes) {
    return engine.parseIndex(bytes, delimiter, treatUtf8Bom);
  }
  const index = new IndexInParts(bytes);
  let at = 0;
  let size = pieceBytes;
  while (at < bytes.length) {
    const end = Math.min(at + size, bytes.length);
    const isLast = end === bytes.length;
    const piece = engine.parseIndex(bytes.subarray(at, end), delimiter, at === 0 && treatUtf8Bom);
    const count = piece.records.length / RECORD_STRIDE - (isLast ? 0 : 1);
    if (count > 0 || isLast) {
      const next = isLast ? end : at + piece.records[count * RECORD_STRIDE];
      index.add(piece, count, at, next);
      at = next;
      size = pieceBytes;
    } else {
      // One record is longer than the piece.
      size *= 2;
    }
    yield at / bytes.length;
  }
  return index.finish();
}
