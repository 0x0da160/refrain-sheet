// SPDX-License-Identifier: MIT
/**
 * Joining CSV files into one table (knowledge/domains/csv-preservation-guarantee.md):
 * the first file as it is, and below it the rows of the others byte for byte,
 * without their BOM and their headings. Only files that are written alike and
 * have the same columns go together; what is different is told and nothing is
 * changed to make it fit.
 */
import type { PacedWork } from '../paced-work';
import type { DelimiterId, Diagnostic } from './byte-csv-parser';
import { tableWidth } from './column-change';
import { encodingWithUnsafeRowEnds, isUtf16, type EncodingId } from './encoding';
import { bomOf, fileOfRows, firstLineEnding, formOf, type MadeFile, type RowRun } from './file-of-rows';
import type { LosslessDocument } from './lossless-document';

/** A file to join, as it was read, and what has to be known of its bytes. */
export interface JoinSource {
  name: string;
  doc: LosslessDocument;
  /** Whether its bytes say the same in every encoding but UTF-16. */
  isAscii: boolean;
  /** An encoding it seems to be in whose rows cannot be told apart by their bytes. */
  unsafeEncoding: string | null;
  /** The first malformed quote in it. */
  quotes: Diagnostic | null;
}

/** Why a file cannot be joined to the first one; `expected` is what the first one has. */
export type JoinProblem =
  | { kind: 'unsafeEncoding'; encoding: string }
  | { kind: 'quotes'; row: number }
  | { kind: 'encoding'; encoding: EncodingId; expected: EncodingId }
  | { kind: 'delimiter'; delimiter: DelimiterId; expected: DelimiterId }
  | { kind: 'notes'; rows: number }
  | { kind: 'columns'; columns: number; expected: number }
  | { kind: 'heading'; column: number; heading: string; expected: string };

export interface JoinFileOutline {
  name: string;
  /** How many rows it brings, without notes and headings. */
  rows: number;
  /** What keeps it from being joined, the first thing found; null when it fits. */
  problem: JoinProblem | null;
}

export interface JoinOutline {
  files: JoinFileOutline[];
  /** How many rows the joined table has, without its headings. */
  rows: number;
  /** Whether the files end their lines in different ways, which the joined file then does too. */
  mixesLineEndings: boolean;
}

/** Bytes looked at between two pauses. */
const PAUSE_BYTES = 1 << 20;

const LINE_ENDINGS = ['crlf', 'lf', 'cr'] as const;

function* isAsciiOnly(bytes: Uint8Array): PacedWork<boolean> {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) {
      return false;
    }
    if (i % PAUSE_BYTES === PAUSE_BYTES - 1) {
      yield i / bytes.length;
    }
  }
  return true;
}

/** What joining the file `name`, read into `doc`, needs to know of it. */
export function* joinSource(name: string, doc: LosslessDocument): PacedWork<JoinSource> {
  return {
    name,
    doc,
    isAscii: !isUtf16(doc.encoding) && (yield* isAsciiOnly(doc.tableBytes)),
    unsafeEncoding: encodingWithUnsafeRowEnds(doc.bytes, doc.encoding),
    quotes: doc.index.fieldProblems()[0] ?? null,
  };
}

/** The encoding of the joined file: the one of the first file whose bytes say which. */
const encodingOf = (sources: readonly JoinSource[]): EncodingId =>
  (sources.find(({ isAscii }) => !isAscii) ?? sources[0]).doc.encoding;

/** The row of the table that has the headings, and what is in it. */
const headingsIn = (doc: LosslessDocument): string[] =>
  Array.from({ length: tableWidth(doc) }, (_, col) => doc.getValue(doc.leadingNoteRows, col));

function problemOf(
  { doc, isAscii, unsafeEncoding, quotes }: JoinSource,
  first: LosslessDocument,
  encoding: EncodingId,
  headerRow: boolean,
): JoinProblem | null {
  if (unsafeEncoding !== null) {
    return { kind: 'unsafeEncoding', encoding: unsafeEncoding };
  }
  if (quotes) {
    return { kind: 'quotes', row: quotes.row };
  }
  if (doc.encoding !== encoding && (!isAscii || isUtf16(encoding))) {
    return { kind: 'encoding', encoding: doc.encoding, expected: encoding };
  }
  if (doc === first) {
    return null;
  }
  if (doc.delimiter !== first.delimiter) {
    return { kind: 'delimiter', delimiter: doc.delimiter, expected: first.delimiter };
  }
  if (doc.leadingNoteRows > 0) {
    return { kind: 'notes', rows: doc.leadingNoteRows };
  }
  const [own, expected] = [headingsIn(doc), headingsIn(first)];
  if (own.length !== expected.length) {
    return { kind: 'columns', columns: own.length, expected: expected.length };
  }
  const column = headerRow ? own.findIndex((heading, col) => heading !== expected[col]) : -1;
  return column < 0 ? null : { kind: 'heading', column, heading: own[column], expected: expected[column] };
}

/** What joining `sources` in this order would do. `headerRow` says whether the first row of each holds its headings. */
export function outlineJoin(sources: readonly JoinSource[], headerRow: boolean): JoinOutline {
  const first = sources[0].doc;
  const encoding = encodingOf(sources);
  const files = sources.map((source) => ({
    name: source.name,
    rows: Math.max(0, source.doc.rowCount - source.doc.leadingNoteRows - (headerRow ? 1 : 0)),
    problem: problemOf(source, first, encoding, headerRow),
  }));
  const ways = LINE_ENDINGS.filter((way) => sources.some(({ doc }) => doc.lineEndings[way] > 0));
  return {
    files,
    rows: files.reduce((sum, { rows }) => sum + rows, 0),
    mixesLineEndings: ways.length > 1,
  };
}

/**
 * The file that `sources` give in this order, or null when it would not be
 * read as their rows (`fileOfRows`). `outlineJoin` finds no problem in them.
 */
export function* joinFiles(sources: readonly JoinSource[], headerRow: boolean): PacedWork<MadeFile | null> {
  const [{ doc: first }, ...others] = sources;
  const runs: RowRun[] = [
    { doc: first, from: 0, to: first.rowCount },
    ...others.map(({ doc }) => ({ doc, from: headerRow ? 1 : 0, to: doc.rowCount })),
  ];
  const form = formOf(first);
  const lineEnding = sources.map(({ doc }) => firstLineEnding(doc)).find((ending) => ending !== null);
  return yield* fileOfRows(
    {
      ...form,
      encoding: encodingOf(sources),
      bom: bomOf(first),
      lineEnding: lineEnding ?? form.lineEnding,
    },
    runs,
  );
}
