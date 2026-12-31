// SPDX-License-Identifier: MIT
/**
 * Reading a table piece by piece.
 *
 * To hand the engine a whole file has two costs that grow with it: nothing
 * else runs until it is read, and the memory of the WASM core, which it never
 * gives back, becomes several times the file. So a table is read in pieces of
 * about {@link PIECE_BYTES}, of which its index is made (`table-index.ts`).
 *
 * A piece can end anywhere: in a quoted value, in a character, between a CR
 * and its LF. Only its last record can read differently for that, so that one
 * is left out, and the next piece starts where it starts.
 *
 * A save mostly changes a few cells. Of what it wrote, only the pieces that
 * have one of them are read again ({@link readAgain}).
 */
import {
  DIAG_INCONSISTENT_FIELD_COUNT,
  DIAG_STRIDE,
  FIELD_STRIDE,
  RECORD_STRIDE,
  type DelimiterId,
  type ParsedIndex,
} from './byte-csv-parser';
import { decodesCleanly, type EncodingId } from './encoding';
import { getCsvEngine } from './engine';
import { TableIndex, type Piece } from './table-index';
import type { PacedWork } from '../paced-work';

/** How much of a table is read at once. */
const PIECE_BYTES = 2 * 1024 * 1024;

/**
 * How much larger than that the last piece may be. Without it, every save that
 * makes a full piece a little longer would leave one more piece of a few bytes.
 */
const LAST_PIECE = 1.5;

const CR = 0x0d;
const LF = 0x0a;

/** The first `length` numbers of `list`: in memory of their own when it holds many more, which would be kept with them. */
function firstOf(list: Uint32Array, length: number): Uint32Array {
  return length < list.length * 0.9 ? list.slice(0, length) : list.subarray(0, length);
}

/** What the engine found wrong in the first `count` records, but for how many fields they have. */
function problemsIn({ diagnostics }: ParsedIndex, count: number): Uint32Array {
  const kept: number[] = [];
  for (let i = 0; i < diagnostics.length; i += DIAG_STRIDE) {
    if (diagnostics[i] <= count && diagnostics[i + 2] !== DIAG_INCONSISTENT_FIELD_COUNT) {
      kept.push(...diagnostics.subarray(i, i + DIAG_STRIDE));
    }
  }
  return Uint32Array.from(kept);
}

/** How the first `count` records end, of the ones the engine `read` in `bytes`. It counted the one after them too. */
function lineEndingsIn(read: ParsedIndex, count: number, bytes: Uint8Array): ParsedIndex['lineEndings'] {
  const found = { ...read.lineEndings };
  if (count * RECORD_STRIDE < read.records.length) {
    const [termStart, termEnd] = read.records.subarray(count * RECORD_STRIDE + 2);
    if (termEnd - termStart === 2) {
      found.crlf -= 1;
    } else if (termEnd > termStart) {
      found[bytes[termStart] === CR ? 'cr' : 'lf'] -= 1;
    }
  }
  return found;
}

/** The piece of the first `count` records, of the ones the engine `read` in `bytes`. */
function pieceOf(
  read: ParsedIndex,
  count: number,
  bytes: Uint8Array,
  encoding: EncodingId,
  isClean?: true,
): Piece {
  const numbers = count * RECORD_STRIDE;
  const isAll = numbers === read.records.length;
  const length = isAll ? bytes.length : read.records[numbers];
  const records = firstOf(read.records, numbers);
  let fewestFields = Infinity;
  let mostFields = 0;
  for (let i = RECORD_STRIDE - 1; i < numbers; i += RECORD_STRIDE) {
    fewestFields = Math.min(fewestFields, records[i]);
    mostFields = Math.max(mostFields, records[i]);
  }
  return {
    length,
    records,
    fields: isAll ? read.fields : firstOf(read.fields, read.records[numbers + 4] * FIELD_STRIDE),
    lineEndings: lineEndingsIn(read, count, bytes),
    bomLength: read.bomLength,
    problems: problemsIn(read, count),
    fewestFields,
    mostFields,
    isClean: isClean ?? decodesCleanly(bytes.subarray(0, length), encoding),
  };
}

/** How a table is read. */
interface Reading {
  delimiter: DelimiterId;
  encoding: EncodingId;
  /** How much is read at once. */
  pieceBytes?: number;
  /** Given when it is known already that all of it can be decoded. */
  isClean?: true;
}

/** The pieces of `bytes` from `from`, where a record starts, to `to`. The work can pause between them. */
function* readPieces(
  bytes: Uint8Array,
  from: number,
  to: number,
  { delimiter, encoding, pieceBytes = PIECE_BYTES, isClean }: Reading,
): PacedWork<Piece[]> {
  const engine = getCsvEngine();
  const pieces: Piece[] = [];
  let at = from;
  let size = pieceBytes;
  do {
    const isLast = at + size * LAST_PIECE >= to;
    const stretch = bytes.subarray(at, isLast ? to : at + size);
    const read = engine.parseIndex(stretch, delimiter, at === 0 && encoding === 'utf-8');
    const count = read.records.length / RECORD_STRIDE - (isLast ? 0 : 1);
    if (count > 0 || isLast) {
      const piece = pieceOf(read, count, stretch, encoding, isClean);
      pieces.push(piece);
      at += piece.length;
      size = pieceBytes;
    } else {
      // One record is longer than the piece.
      size *= 2;
    }
    if (at < bytes.length) {
      yield at / bytes.length;
    }
  } while (at < to);
  return pieces;
}

/** The index of the table in `bytes`. The work can pause between pieces. */
export function* readIndex(bytes: Uint8Array, how: Reading): PacedWork<TableIndex> {
  const pieces = yield* readPieces(bytes, 0, bytes.length, how);
  return new TableIndex(bytes, how.delimiter, how.encoding, pieces);
}

/** The parts of a table that a save replaced, in the order they stand in it. */
export interface ReplacedParts {
  /** Where each started and ended: two numbers for each. */
  readonly ranges: Uint32Array;
  /** How long what stands there now is. */
  readonly lengths: Uint32Array;
}

/**
 * The index of `bytes`, which are the ones of `before` with only `parts`
 * replaced. The pieces without any of them are taken over, and the others are
 * read again. The work can pause between pieces.
 */
export function* readAgain(
  before: TableIndex,
  parts: ReplacedParts,
  bytes: Uint8Array,
  pieceBytes?: number,
): PacedWork<TableIndex> {
  const { delimiter, encoding } = before;
  const how = { delimiter, encoding, pieceBytes };
  const pieces = yield* piecesAgain(before.pieces, parts, bytes, how);
  return pieces === null ? yield* readIndex(bytes, how) : new TableIndex(bytes, delimiter, encoding, pieces);
}

/**
 * The pieces of `bytes`, of which `before` were the ones until `parts` were
 * replaced. Null when all of it has to be read: what was replaced does not end
 * with its record, or is one line ending with what follows it.
 */
function* piecesAgain(
  before: readonly Piece[],
  { ranges, lengths }: ReplacedParts,
  bytes: Uint8Array,
  how: Reading,
): PacedWork<Piece[] | null> {
  const pieces: Piece[] = [];
  /** How far `pieces` reach. */
  let covered = 0;
  /** Where a piece started, and how much further on it stands now. */
  let start = 0;
  let shift = 0;
  /** The next part, and how far the ones before it reach. */
  let part = 0;
  let replacedTo = 0;
  for (const [i, piece] of before.entries()) {
    const end = start + piece.length;
    const now = start + shift;
    // Only the first piece was read as one that may have a byte-order mark.
    let isSame = replacedTo <= start && (i === 0) === (now === 0);
    for (; part < lengths.length && (ranges[part * 2] < end || i === before.length - 1); part++) {
      isSame = false;
      replacedTo = ranges[part * 2 + 1];
      shift += lengths[part] - (replacedTo - ranges[part * 2]);
    }
    if (isSame) {
      if (now > covered) {
        pieces.push(...(yield* readPieces(bytes, covered, now, how)));
        if (!endsRecord(pieces[pieces.length - 1])) {
          return null;
        }
      }
      pieces.push(piece);
      covered = now + piece.length;
    }
    start = end;
  }
  if (covered < bytes.length || pieces.length === 0) {
    pieces.push(...(yield* readPieces(bytes, covered, bytes.length, how)));
  }
  return meetInLineEnding(pieces, bytes) ? null : pieces;
}

/** Whether a line ending ends the last record of `piece`. */
function endsRecord({ records }: Piece): boolean {
  const last = records.length - RECORD_STRIDE;
  return last >= 0 && records[last + 2] < records[last + 3];
}

/** Whether one of `pieces` ends in a CR and the next one starts with an LF: together, they are one line ending. */
function meetInLineEnding(pieces: readonly Piece[], bytes: Uint8Array): boolean {
  let end = 0;
  return pieces.some(({ length }) => {
    end += length;
    return bytes[end - 1] === CR && bytes[end] === LF;
  });
}
