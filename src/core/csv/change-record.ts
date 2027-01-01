// SPDX-License-Identifier: MIT
/**
 * A change record (変更票, knowledge/formats/csv-change-record.md): what one
 * save of a CSV file changed, or how two files differ, with the SHA-256 hash
 * of the file before and after, so someone who checks the files can tell that
 * the ones in hand are the ones the record describes. This module holds the
 * record itself and its JSON; `change-record-html.ts` writes it as the HTML
 * file a person opens, and `../compare/record.ts` makes one of two files.
 *
 * The JSON (`type`, `version` 2) is a file format, read back strictly
 * ({@link readChangeRecord}), so a key is never renamed or given another
 * meaning without a new version. Rows and columns are numbered from 0, as in
 * a steps file: a cell by its place in each of the two files, an added row by
 * its row in the file after, and a deleted one by its row in the file before.
 *
 * A record may come from someone else, so reading one treats it as
 * untrusted data: anything unknown, malformed or over a limit refuses it.
 */
import { STYLE_REASONS, type StyleReason } from '../compare/loose';
import { lineEndingOf, WRITING_KINDS, type WritingKind } from '../compare/writing';
import { tableFileBaseName } from '../interchange/open-kind';
import { ENCODING_IDS, type EncodingId } from './encoding';
import type { LosslessDocument } from './lossless-document';

/** What a record's `type` says, so any other JSON is turned away. */
const CHANGE_RECORD_TYPE = 'refrain-sheet.change-record';
/** The format's version. A record of another version is refused, not read in part. */
const CHANGE_RECORD_VERSION = 2;
/** The most cells and rows, together, one record lists (decision 9). */
export const CHANGE_RECORD_MAX_CHANGES = 100_000;
/** The largest record written or read, in bytes (decision 9). */
export const CHANGE_RECORD_MAX_BYTES = 20 * 1024 * 1024;
/** The longest note a record holds, in characters. */
export const CHANGE_RECORD_NOTE_MAX = 2000;
/** The most steps a record lists: as many as a tab keeps (`src/app/csv-step-log.ts`). */
const CHANGE_RECORD_MAX_STEPS = 200;

const LINE_ENDINGS = ['crlf', 'lf', 'cr', 'mixed', 'none'] as const;

/** How a file's rows end: one kind throughout, a mix, or no row end at all (a single row without one). */
export type ChangeRecordLineEndings = (typeof LINE_ENDINGS)[number];

/** One of the two files. What is not known of it is null, as for a workbook that is open in the app. */
export interface ChangeRecordFile {
  name: string;
  /** The worksheet, of a workbook. */
  sheet?: string;
  /** The SHA-256 hash of the file's bytes, 64 lowercase hexadecimal digits. */
  sha256: string | null;
  /** The file's size in bytes. */
  bytes: number | null;
  encoding: EncodingId | null;
  /** Whether the file starts with a UTF-8 byte order mark. */
  bom: boolean | null;
  lineEndings: ChangeRecordLineEndings | null;
  /** The rows the file holds. */
  rows: number;
}

/** A changed cell. Without values, where it is only. */
export interface ChangeRecordCell {
  /** Its place in the file after, and the one in the file before. */
  row: number;
  col: number;
  beforeRow: number;
  beforeCol: number;
  /** The heading of its column. */
  heading?: string;
  /** What its row is known by: the values in the columns two files were matched by. */
  key?: string[];
  before?: string;
  after?: string;
  /** Where only the writing of the value differs: in what. */
  style?: StyleReason;
}

/** An added or a deleted row. Without values, where it is only. */
export interface ChangeRecordRow {
  row: number;
  values?: string[];
}

/** An added or a deleted column, in the file that has it. */
export interface ChangeRecordColumn {
  col: number;
  heading: string;
}

interface ChangeRecordRenamedColumn {
  col: number;
  beforeCol: number;
  before: string;
  after: string;
}

/** A column whose values stand in other rows than before. */
interface ChangeRecordMovedValues extends ChangeRecordColumn {
  rows: number;
  /** How far down each value came from, or null for no one distance. */
  offset: number | null;
}

/** Something about how the files are written (`../compare/writing.ts`). */
interface ChangeRecordWriting {
  kind: WritingKind;
  before: string | number;
  after: string | number;
  /** In how many cells or rows; 0 for the whole file. */
  count: number;
}

/** How the rows of two compared files were matched. */
interface ChangeRecordMatching {
  by: 'columns' | 'content' | 'order';
  /** The columns they were matched by, in the file after. */
  columns: ChangeRecordColumn[];
  /** Rows whose values there stand in another row too. */
  repeated: number;
}

/** How many there are of each. A comparison with more than a record lists names only the first of them. */
interface ChangeRecordCounts {
  /** Cells with another value, and cells where only the writing of the value differs. */
  cells: number;
  restyledCells: number;
  addedRows: number;
  deletedRows: number;
  movedRows: number;
  movedColumns: number;
  /** Rows of notes above the table that differ. */
  notes: number;
}

/** A step run on the file since it was opened: the tool, as a steps file names it. */
interface ChangeRecordStep {
  tool: string;
}

/** The Check Import result for the file after: the check sheet's name, the rules not met and the cells that fail one. */
export interface ChangeRecordCheck {
  sheet: string;
  rules: number;
  cells: number;
}

/** What changed, without what it changed in. */
export interface ChangeRecordChanges {
  counts: ChangeRecordCounts;
  cells: ChangeRecordCell[];
  addedRows: ChangeRecordRow[];
  deletedRows: ChangeRecordRow[];
  columns: {
    added: ChangeRecordColumn[];
    deleted: ChangeRecordColumn[];
    renamed: ChangeRecordRenamedColumn[];
  };
  moved: ChangeRecordMovedValues[];
  writing: ChangeRecordWriting[];
}

/** Everything a change record holds (decision 2 of the memo). */
export interface ChangeRecord extends ChangeRecordChanges {
  /** What it is about: one save of a file, or two files compared. */
  of: 'save' | 'comparison';
  /** When the record was made: local time with its offset, `2026-12-16T17:40:00+09:00`. */
  made: string;
  /** The version of the app that made it. */
  app: string;
  before: ChangeRecordFile;
  after: ChangeRecordFile;
  /** Null for a save, which knows its rows. */
  matching: ChangeRecordMatching | null;
  /** The columns that were not compared, in the file after. */
  leftOut: ChangeRecordColumn[];
  /** False when the values were left out (decision 6): places, headings, counts and hashes only. */
  values: boolean;
  steps: ChangeRecordStep[];
  check: ChangeRecordCheck | null;
  /** What the maker typed: who, why, a ticket number. Empty when nothing. */
  note: string;
}

/** `subtle`, or the page's `crypto.subtle` when none is given. Throws `needs-webcrypto` when there is none (a page that is not a secure context). */
export function subtleCrypto(subtle?: SubtleCrypto | null): SubtleCrypto {
  const api = subtle === undefined ? globalThis.crypto?.subtle : subtle;
  if (!api) {
    throw new Error('needs-webcrypto');
  }
  return api;
}

/** Whether the page can work out hashes, which a page that is no secure context cannot. */
export const canHash = (): boolean => Boolean(globalThis.crypto?.subtle);

/** The SHA-256 hash of `bytes` as 64 lowercase hexadecimal digits. Throws `needs-webcrypto` without `crypto.subtle`. */
export async function sha256Hex(bytes: Uint8Array, subtle?: SubtleCrypto | null): Promise<string> {
  const view: Uint8Array<ArrayBuffer> =
    bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
  const digest = new Uint8Array(await subtleCrypto(subtle).digest('SHA-256', view));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The file `doc` was read from, as its bytes hold it: the file as opened or
 * last saved, whatever has been edited or deleted since. Before a save that
 * is the file before; after it, `doc` is the saved file read back, the file
 * after.
 */
export async function describeCsvFile(
  doc: LosslessDocument,
  name: string,
  subtle?: SubtleCrypto | null,
): Promise<ChangeRecordFile> {
  return { ...csvFileFacts(doc, name), sha256: await sha256Hex(doc.bytes, subtle) };
}

/** What {@link describeCsvFile} says, without the hash, which not every page can work out. */
export const csvFileFacts = (doc: LosslessDocument, name: string): ChangeRecordFile => ({
  name,
  sha256: null,
  bytes: doc.bytes.length,
  encoding: doc.encoding,
  bom: doc.bomLength > 0,
  lineEndings: lineEndingOf(doc),
  rows: doc.fileRowCount,
});

/** True when a record of `doc`'s changes would list more than {@link CHANGE_RECORD_MAX_CHANGES}. */
export function tooManyChangesForRecord(doc: LosslessDocument): boolean {
  return doc.editCount + doc.deletedRowCount + doc.addedRowCount > CHANGE_RECORD_MAX_CHANGES;
}

const rowValues = (doc: LosslessDocument, row: number): string[] =>
  Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getValue(row, col));

/**
 * What a save of `doc` would change, read before it is saved. With
 * `headingRow`, the first row below any notes names the columns. The cells of
 * an added row stand with the row, and those of an added column nowhere: the
 * record names the column.
 */
export function changesOfSave(doc: LosslessDocument, headingRow: boolean): ChangeRecordChanges {
  const top = doc.leadingNoteRows;
  const from = doc.columns?.from ?? [];
  const headingOf = (col: number): string => (headingRow ? doc.getValue(top, col) : '');
  const beforeCol = (row: number, col: number): number => (row < top ? col : (from[col] ?? col));
  const added = doc.listAddedRows();
  const isNew = new Set(added);
  const edits = doc.listEdits().filter(({ row, col }) => !isNew.has(row) && beforeCol(row, col) >= 0);
  const beforeRows = doc.fileRowsOf(edits.map(({ row }) => row));
  const cells = edits.map(({ row, col, value }, i): ChangeRecordCell => ({
    ...{ row, col, beforeRow: beforeRows[i], beforeCol: beforeCol(row, col) },
    ...(headingRow && row > top ? { heading: headingOf(col) } : {}),
    ...{ before: doc.getOriginalValue(row, col), after: value },
  }));
  const deletedRows = doc.listDeletedRows().map(({ row, record }) => ({
    row,
    values: doc.originalRecordValues(record).filter((_, col) => from[col] !== -1),
  }));
  return {
    counts: {
      cells: cells.length,
      restyledCells: 0,
      addedRows: added.length,
      deletedRows: deletedRows.length,
      movedRows: 0,
      movedColumns: 0,
      notes: 0,
    },
    cells,
    addedRows: added.map((row) => ({ row, values: rowValues(doc, row) })),
    deletedRows,
    columns: {
      added: from.flatMap((was, col) => (was < 0 ? [{ col, heading: headingOf(col) }] : [])),
      deleted: (doc.columns?.deleted ?? []).map(({ col, heading }) => ({
        col,
        heading: headingRow ? heading : '',
      })),
      renamed: [],
    },
    moved: [],
    writing: [],
  };
}

/** What the maker chooses for a record: a note, whether the values go in, and whether the first row holds the headings. */
export interface ChangeRecordOptions {
  note: string;
  values: boolean;
  headingRow: boolean;
}

/**
 * `changes` with each value after the save read back from `saved`, the file
 * the save wrote: a character the encoding cannot hold was written as a
 * character reference, and the record shows what the file holds.
 */
export function withSavedValues(changes: ChangeRecordChanges, saved: LosslessDocument): ChangeRecordChanges {
  return {
    ...changes,
    cells: changes.cells.map((cell) => ({ ...cell, after: saved.getValue(cell.row, cell.col) })),
    addedRows: changes.addedRows.map(({ row }) => ({ row, values: rowValues(saved, row) })),
  };
}

/** `record` without the values of the files. Where things changed, the headings, the counts and the hashes stay. */
function withoutValues(record: ChangeRecord): ChangeRecord {
  const rowOnly = ({ row }: ChangeRecordRow): ChangeRecordRow => ({ row });
  return {
    ...record,
    values: false,
    cells: record.cells.map(({ row, col, beforeRow, beforeCol, heading, style }) => ({
      ...{ row, col, beforeRow, beforeCol },
      ...(heading === undefined ? {} : { heading }),
      ...(style === undefined ? {} : { style }),
    })),
    addedRows: record.addedRows.map(rowOnly),
    deletedRows: record.deletedRows.map(rowOnly),
  };
}

/** `ms` as local time with its offset (`offsetMinutes` east of UTC): `2026-12-16T17:40:00+09:00`. */
export function localTimestamp(ms: number, offsetMinutes: number): string {
  const local = new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${local}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The name a record of `fileName` is offered under: `members.csv` → `members.change.html`. */
export function changeRecordFileName(fileName: string): string {
  return `${tableFileBaseName(fileName)}.change.html`;
}

/** The record as its JSON object, without values when it says that it has none. */
export function changeRecordJson(record: ChangeRecord): Record<string, unknown> {
  const { of, ...rest } = record.values ? record : withoutValues(record);
  return { type: CHANGE_RECORD_TYPE, version: CHANGE_RECORD_VERSION, of, ...rest };
}

/** Why a record could not be read. */
export type ChangeRecordProblem = 'too-large' | 'not-json' | 'not-record' | 'other-version' | 'malformed';

/** Whether a parsed value is what the format has in its place. */
type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isCount: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const isWhole: Check = (value) => Number.isSafeInteger(value);
const isFlag: Check = (value) => typeof value === 'boolean';
const isText: Check = (value) => typeof value === 'string';
const shorterThan =
  (max: number): Check =>
  (value) =>
    typeof value === 'string' && value.length <= max;
const matching =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === 'string' && pattern.test(value);
const oneOf =
  (values: readonly unknown[]): Check =>
  (value) =>
    values.includes(value);
const orNull =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

/** An object with all of the `required` keys and none but them and the `optional` ones. */
const shaped =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (value) =>
    isObject(value) &&
    Object.entries(required).every(([key, check]) => key in value && check(value[key])) &&
    Object.keys(value).every((key) => key in required || (optional[key]?.(value[key]) ?? false));

const isName = shorterThan(1024);

const isFile = shaped(
  {
    name: (value) => isName(value) && value !== '',
    sha256: orNull(matching(/^[0-9a-f]{64}$/)),
    bytes: orNull(isCount),
    encoding: orNull(oneOf(ENCODING_IDS)),
    bom: orNull(isFlag),
    lineEndings: orNull(oneOf(LINE_ENDINGS)),
    rows: isCount,
  },
  { sheet: isName },
);

const PLACE = { row: isCount, col: isCount, beforeRow: isCount, beforeCol: isCount };
const ABOUT_CELL = { heading: isText, style: oneOf(STYLE_REASONS) };
const column = { col: isCount, heading: isText };

/** The lists that hold values, with them and without. */
const withValues = {
  cells: listOf(shaped({ ...PLACE, before: isText, after: isText }, { ...ABOUT_CELL, key: listOf(isText) })),
  addedRows: listOf(shaped({ row: isCount, values: listOf(isText) })),
  deletedRows: listOf(shaped({ row: isCount, values: listOf(isText) })),
};
const withNoValues = {
  cells: listOf(shaped(PLACE, ABOUT_CELL)),
  addedRows: listOf(shaped({ row: isCount })),
  deletedRows: listOf(shaped({ row: isCount })),
};

const RECORD: Record<string, Check> = {
  type: isText,
  version: isCount,
  of: oneOf(['save', 'comparison']),
  made: matching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/),
  app: shorterThan(64),
  before: isFile,
  after: isFile,
  matching: orNull(
    shaped({
      by: oneOf(['columns', 'content', 'order']),
      columns: listOf(shaped(column)),
      repeated: isCount,
    }),
  ),
  leftOut: listOf(shaped(column)),
  values: isFlag,
  counts: shaped({
    cells: isCount,
    restyledCells: isCount,
    addedRows: isCount,
    deletedRows: isCount,
    movedRows: isCount,
    movedColumns: isCount,
    notes: isCount,
  }),
  columns: shaped({
    added: listOf(shaped(column)),
    deleted: listOf(shaped(column)),
    renamed: listOf(shaped({ col: isCount, beforeCol: isCount, before: isText, after: isText })),
  }),
  moved: listOf(shaped({ ...column, rows: isCount, offset: orNull(isWhole) })),
  writing: listOf(
    shaped({
      kind: oneOf(WRITING_KINDS),
      before: (value) => isText(value) || isCount(value),
      after: (value) => isText(value) || isCount(value),
      count: isCount,
    }),
  ),
  steps: (value) =>
    listOf(shaped({ tool: matching(/^[A-Za-z]{1,64}$/) }))(value) &&
    (value as unknown[]).length <= CHANGE_RECORD_MAX_STEPS,
  check: orNull(shaped({ sheet: isName, rules: isCount, cells: isCount })),
  note: shorterThan(CHANGE_RECORD_NOTE_MAX),
};

function isRecord(value: Record<string, unknown>): boolean {
  if (!shaped({ ...RECORD, ...(value.values === true ? withValues : withNoValues) })(value)) {
    return false;
  }
  const { cells, addedRows, deletedRows } = value as unknown as ChangeRecord;
  return cells.length + addedRows.length + deletedRows.length <= CHANGE_RECORD_MAX_CHANGES;
}

/**
 * Read a record's JSON text strictly: an unknown key, a value of the wrong
 * kind or a count over a limit refuses the whole record, and another version
 * is named as such rather than read in part.
 */
export function readChangeRecord(text: string): { record: ChangeRecord } | { problem: ChangeRecordProblem } {
  if (text.length > CHANGE_RECORD_MAX_BYTES) {
    return { problem: 'too-large' };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { problem: 'not-json' };
  }
  if (!isObject(value) || value.type !== CHANGE_RECORD_TYPE) {
    return { problem: 'not-record' };
  }
  if (value.version !== CHANGE_RECORD_VERSION) {
    return { problem: 'other-version' };
  }
  if (!isRecord(value)) {
    return { problem: 'malformed' };
  }
  delete value.type;
  delete value.version;
  return { record: value as unknown as ChangeRecord };
}
