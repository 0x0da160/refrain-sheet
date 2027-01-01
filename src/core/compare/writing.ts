// SPDX-License-Identifier: MIT
/**
 * How two CSV files are written, where that differs: the encoding, the line
 * endings, the quotes around a value. The comparison of the values does not
 * see any of it, but the program that reads the file next may: one takes `""`
 * for an empty text and nothing for no value, another wants its BOM.
 *
 * Nothing may stay unsaid here. Two files that hold the same and are written
 * the same in all that is looked at, but are not the same bytes, are told
 * apart by the first byte that differs ({@link WritingKind} `bytes`).
 */
import type { DelimiterId } from '../csv/byte-csv-parser';
import { decodeBytes, type EncodingId } from '../csv/encoding';
import type { LosslessDocument } from '../csv/lossless-document';
import { needsQuoting } from '../csv/serializer';
import { BLANKS_OUTSIDE, IN_QUOTES } from '../csv/table-index';
import type { ComparedColumn } from './columns';
import { inTurns, type Pace } from './sequence';
import type { Step, TableComparison } from './tables';

/** What of the whole file differs, then what of single cells or rows. */
export const WRITING_KINDS = [
  'encoding',
  'bom',
  'delimiter',
  'lineEndings',
  'finalNewline',
  /** Quotes around a value on one side only; `emptyQuotes`: around an empty one, `""`. */
  'quotes',
  'emptyQuotes',
  /** Spaces or tabs between a quote and the delimiter. */
  'outerBlanks',
  /** Rows that end before their last empty cells. */
  'missingCells',
  /** Cells that cannot be read in either file, and hold other bytes. */
  'unreadable',
  /** Anything else: where the first byte that differs is. */
  'bytes',
] as const;
export type WritingKind = (typeof WRITING_KINDS)[number];

/** One cell, or one row, that is written in another way. */
export interface WritingPlace {
  /** The step of its row, or -1 for the headings and the notes above them. */
  at: number;
  /** The rows of the two files, from 0. */
  left: number;
  right: number;
  /** Null for a whole row, and for a cell above the table. */
  column: ComparedColumn | null;
}

/** As many places are kept of each kind; a difference in more cells than this is one of the whole file. */
const MAX_WRITING_PLACES = 1000;

export interface WritingDifference {
  kind: WritingKind;
  /**
   * What each file has. Of the whole file, its name: an encoding, a
   * delimiter, `crlf` or `mixed`, `yes` or `no`. Of cells and rows, how many
   * are written so; of `bytes`, how many bytes there are.
   */
  left: string | number;
  right: string | number;
  /** How many of the cells or rows that both files have differ in it; 0 for the whole file. */
  count: number;
  /** Where they are, up to {@link MAX_WRITING_PLACES}. */
  places: WritingPlace[];
  /** For `bytes`, the first that differs, counted from 0. */
  at?: number;
}

const yesNo = (is: boolean): string => (is ? 'yes' : 'no');

/** The line ending of a file, `mixed` where it has several, `none` in one of a single line. */
export type FileLineEnding = 'crlf' | 'lf' | 'cr' | 'mixed' | 'none';

/** How a file is written as a whole. */
export interface FileForm {
  encoding: EncodingId;
  bom: boolean;
  lineEndings: FileLineEnding;
  hasFinalNewline: boolean;
  /** What separates its cells, or null where it has none. */
  delimiter: DelimiterId | null;
}

export function lineEndingOf({ lineEndings }: Pick<LosslessDocument, 'lineEndings'>): FileLineEnding {
  const kinds = (['crlf', 'lf', 'cr'] as const).filter((kind) => lineEndings[kind] > 0);
  return kinds.length > 1 ? 'mixed' : (kinds[0] ?? 'none');
}

export const formOfFile = (doc: LosslessDocument): FileForm => ({
  encoding: doc.encoding,
  bom: doc.hasBom,
  lineEndings: lineEndingOf(doc),
  hasFinalNewline: doc.hasFinalNewline,
  delimiter: doc.jsonl ? null : doc.delimiter,
});

/** What of the whole files differs. */
export function compareForms(left: FileForm, right: FileForm): WritingDifference[] {
  const found: WritingDifference[] = [];
  const say = (kind: WritingKind, a: string, b: string): void => {
    if (a !== b) found.push({ kind, left: a, right: b, count: 0, places: [] });
  };
  say('encoding', left.encoding, right.encoding);
  say('bom', yesNo(left.bom), yesNo(right.bom));
  if (left.delimiter !== null && right.delimiter !== null) {
    say('delimiter', left.delimiter, right.delimiter);
  }
  // A file of one line has no line ending to compare.
  if (left.lineEndings !== 'none' && right.lineEndings !== 'none') {
    say('lineEndings', left.lineEndings, right.lineEndings);
  }
  say('finalNewline', yesNo(left.hasFinalNewline), yesNo(right.hasFinalNewline));
  return found;
}

/** How a save writes one cell: {@link LosslessDocument.formInFile}, with the quotes an edited value needs. */
function formOf(doc: LosslessDocument, row: number, col: number): number {
  const form = doc.formInFile(row, col);
  if (form < 0 || !doc.isEdited(row, col)) {
    return form;
  }
  const own = doc.ownBytes(row, col);
  if (own) {
    return own[0] === 0x22 ? IN_QUOTES : 0;
  }
  return needsQuoting(doc.getValue(row, col), doc.delimiter) ? form | IN_QUOTES : form;
}

/**
 * A cell as its file has it, so that a person sees how it is written: with its
 * quotes and the spaces outside them, or as bytes where it cannot be read.
 */
export function writtenCell(doc: LosslessDocument, row: number, col: number): string {
  if (doc.formInFile(row, col) < 0) return '';
  if (doc.isEdited(row, col)) {
    const value = doc.getValue(row, col);
    return formOf(doc, row, col) & IN_QUOTES ? `"${value.replaceAll('"', '""')}"` : value;
  }
  const bytes = doc.cellBytes(row, col);
  const text = decodeBytes(bytes, doc.index.encoding);
  const inHex = (byte: number): string => byte.toString(16).toUpperCase().padStart(2, '0');
  return text.includes('\ufffd') ? Array.from(bytes, inHex).join(' ') : text;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Counts the cells and the rows that are written in another way, over the rows both files have. */
class CellWriting {
  private readonly found = new Map<WritingKind, WritingDifference>();
  private readonly columns: readonly ComparedColumn[];
  /** With several line endings in both files, each row is asked for its own. */
  private readonly readsLineEnds: boolean;
  /** Whether a cell may hold bytes that are no text. */
  private readonly readsBytes: boolean;

  constructor(
    private readonly table: TableComparison,
    private readonly left: LosslessDocument,
    private readonly right: LosslessDocument,
  ) {
    this.columns = table.columns.filter((column) => column.left >= 0 && column.right >= 0);
    this.readsLineEnds = lineEndingOf(left) === 'mixed' && lineEndingOf(right) === 'mixed';
    this.readsBytes = !left.index.isClean && !right.index.isClean;
  }

  get differences(): WritingDifference[] {
    return [...this.found.values()];
  }

  /** The notes above the tables and the headings, which no step stands for. */
  readTop(): void {
    const { table, left, right } = this;
    const named = table.hasHeader ? 1 : 0;
    const notes = Math.min(table.left.offset, table.right.offset) - named;
    for (let row = 0; row < notes; row++) {
      const place: WritingPlace = { at: -1, left: row, right: row, column: null };
      for (let col = 0; col < Math.max(left.fieldCount(row), right.fieldCount(row)); col++) {
        this.readCell(place, col, col);
      }
      this.readLineEnd(place);
    }
    if (table.hasHeader) this.readRow({ left: -1, right: -1 }, -1);
  }

  readRow(step: Pick<Step, 'left' | 'right'>, at: number): void {
    const { table, columns } = this;
    const [left, right] = [table.left.offset + step.left, table.right.offset + step.right];
    for (const column of columns) {
      this.readCell({ at, left, right, column }, column.left, column.right);
    }
    const place: WritingPlace = { at, left, right, column: null };
    this.readLength(place);
    this.readLineEnd(place);
  }

  private readCell(place: WritingPlace, col: number, otherCol: number): void {
    const { left, right } = this;
    const a = formOf(left, place.left, col);
    const b = formOf(right, place.right, otherCol);
    if (a < 0 || b < 0) {
      return;
    }
    if ((a & IN_QUOTES) !== (b & IN_QUOTES)) {
      const isEmpty = left.getValue(place.left, col) === '' && right.getValue(place.right, otherCol) === '';
      this.add(isEmpty ? 'emptyQuotes' : 'quotes', place, a & IN_QUOTES, b & IN_QUOTES);
    }
    if ((a & BLANKS_OUTSIDE) !== (b & BLANKS_OUTSIDE)) {
      this.add('outerBlanks', place, a & BLANKS_OUTSIDE, b & BLANKS_OUTSIDE);
    }
    if (this.readsBytes && a === b && this.holdsOtherBytes(place, col, otherCol)) {
      this.add('unreadable', place, 1, 1);
    }
  }

  /** Whether a cell that cannot be read looks the same in both files and is not. */
  private holdsOtherBytes(place: WritingPlace, col: number, otherCol: number): boolean {
    const { left, right } = this;
    const value = left.getValue(place.left, col);
    return (
      value.includes('\ufffd') &&
      value === right.getValue(place.right, otherCol) &&
      !left.isEdited(place.left, col) &&
      !right.isEdited(place.right, otherCol) &&
      !sameBytes(left.cellBytes(place.left, col), right.cellBytes(place.right, otherCol))
    );
  }

  /** A row that ends early reads as if it had its last cells, empty. */
  private readLength(place: WritingPlace): void {
    const [length, otherLength] = [this.left.fieldCount(place.left), this.right.fieldCount(place.right)];
    let [a, b] = [0, 0];
    for (const column of this.columns) {
      if (column.left >= length) a++;
      if (column.right >= otherLength) b++;
    }
    if (a !== b) this.add('missingCells', place, a, b);
  }

  private readLineEnd(place: WritingPlace): void {
    if (!this.readsLineEnds) return;
    const [a, b] = [lineEndAt(this.left, place.left), lineEndAt(this.right, place.right)];
    if (a !== '' && b !== '' && a !== b) this.add('lineEndings', place, 1, 1);
  }

  private add(kind: WritingKind, place: WritingPlace, onLeft: number, onRight: number): void {
    let one = this.found.get(kind);
    if (!one) {
      one = { kind, left: 0, right: 0, count: 0, places: [] };
      this.found.set(kind, one);
    }
    one.count++;
    if (onLeft > 0) one.left = Number(one.left) + 1;
    if (onRight > 0) one.right = Number(one.right) + 1;
    if (one.places.length < MAX_WRITING_PLACES) one.places.push(place);
  }
}

/** The bytes that end a row, as text; empty for a last row that nothing ends. */
function lineEndAt(doc: LosslessDocument, row: number): string {
  const span = doc.recordSpan(row);
  return span ? doc.tableBytes.subarray(span.termStart, span.termEnd).join(' ') : '';
}

/** The first byte in which two files differ, or null for the same bytes. */
function firstDifferentByte(a: Uint8Array, b: Uint8Array): number | null {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i++) {
    if (a[i] !== b[i]) return i;
  }
  return a.length === b.length ? null : shared;
}

/** Whether `table` names any difference of its own, so that other bytes are to be expected. */
const namesDifference = ({ counts, columns, changedNotes }: TableComparison): boolean =>
  changedNotes > 0 ||
  Object.entries(counts).some(([kind, count]) => kind !== 'same' && count > 0) ||
  columns.some((column) => column.skipped || column.left < 0 || column.right < 0 || column.moved);

/** What differs in how the files of `table`, both CSV or the like, are written. */
export async function compareWriting(
  table: TableComparison,
  left: LosslessDocument,
  right: LosslessDocument,
  pace: Pace = () => null,
): Promise<WritingDifference[]> {
  const found = compareForms(formOfFile(left), formOfFile(right));
  if (!left.jsonl && !right.jsonl) {
    const cells = new CellWriting(table, left, right);
    cells.readTop();
    await inTurns(table.steps.length, pace, (n) => {
      const step = table.steps[n];
      if (step.left >= 0 && step.right >= 0) cells.readRow(step, n);
    });
    found.push(...cells.differences);
  }
  if (found.length === 0 && !namesDifference(table) && !left.isDirty && !right.isDirty) {
    const at = firstDifferentByte(left.bytes, right.bytes);
    if (at !== null) {
      const [a, b] = [left.bytes.length, right.bytes.length];
      found.push({ kind: 'bytes', left: a, right: b, count: 0, places: [], at });
    }
  }
  return found;
}
