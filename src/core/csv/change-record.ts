// SPDX-License-Identifier: MIT
/**
 * A change record (変更票, knowledge/formats/csv-change-record.md): what one save
 * of a CSV file changed, with the SHA-256 hash of the file before and after
 * the save, so someone who checks the file can tell that the files in hand
 * are the ones the record describes. This module holds the record itself and
 * its JSON; `change-record-html.ts` writes it as the HTML file a person opens.
 *
 * The JSON (`type`, `version` 1) is a file format: a later version of the
 * app reads it back strictly ({@link readChangeRecord}), so a key is never
 * renamed or given another meaning without a new version. Rows and columns
 * are numbered from 0, as in a steps file: an edited cell by its row in the
 * file after the save (as the sheet shows it), a deleted row by its row in
 * the file before the save, which is the only file that holds it.
 *
 * A record may come from someone else, so reading one treats it as
 * untrusted data: anything unknown, malformed or over a limit refuses it.
 */
import { tableFileBaseName } from '../interchange/open-kind';
import { ENCODING_IDS, type EncodingId } from './encoding';
import type { LosslessDocument } from './lossless-document';

/** What a record's `type` says, so any other JSON is turned away. */
const CHANGE_RECORD_TYPE = 'refrain-sheet.change-record';
/** The format's version. A record from a newer version is refused, not read in part. */
const CHANGE_RECORD_VERSION = 1;
/** The most edited cells and deleted rows, together, one record lists (decision 9). */
export const CHANGE_RECORD_MAX_CHANGES = 100_000;
/** The largest record written or read, in bytes (decision 9). */
export const CHANGE_RECORD_MAX_BYTES = 20 * 1024 * 1024;
/** The longest note a record holds, in characters. */
export const CHANGE_RECORD_NOTE_MAX = 2000;
/** The most steps a record lists: as many as a tab keeps (`src/app/csv-step-log.ts`). */
const CHANGE_RECORD_MAX_STEPS = 200;

const LINE_ENDINGS: readonly ChangeRecordLineEndings[] = ['crlf', 'lf', 'cr', 'mixed', 'none'];

/** How a file's rows end: one kind throughout, a mix, or no row end at all (a single row without one). */
export type ChangeRecordLineEndings = 'crlf' | 'lf' | 'cr' | 'mixed' | 'none';

/** One file, the one before or the one after the save, as its bytes hold it. */
export interface ChangeRecordFile {
  /** The SHA-256 hash of the file's bytes, 64 lowercase hexadecimal digits. */
  sha256: string;
  /** The file's size in bytes. */
  bytes: number;
  encoding: EncodingId;
  /** Whether the file starts with a UTF-8 byte order mark. */
  bom: boolean;
  lineEndings: ChangeRecordLineEndings;
  /** The rows the file holds. */
  rows: number;
}

/** An edited cell. Without values, its position only. */
interface ChangeRecordCell {
  /** The row in the file after the save, from 0. */
  row: number;
  col: number;
  /** The column's heading in row 1, when row 1 holds the headings. */
  heading?: string;
  before?: string;
  after?: string;
}

/** A deleted row. Without values, its position only. */
export interface ChangeRecordDeletedRow {
  /** The row in the file before the save, from 0. */
  row: number;
  values?: string[];
}

/** A step run on the file since it was opened: the tool, as a steps file names it. */
interface ChangeRecordStep {
  tool: string;
}

/** The Check Import result for the file as saved: the check sheet's name, the rules not met and the cells that fail one. */
export interface ChangeRecordCheck {
  sheet: string;
  rules: number;
  cells: number;
}

/** Everything a change record holds (decision 2 of the memo). */
export interface ChangeRecord {
  /** The CSV file's name. */
  file: string;
  /** When the record was made: local time with its offset, `2026-12-16T17:40:00+09:00`. */
  made: string;
  /** The version of the app that made it. */
  app: string;
  before: ChangeRecordFile;
  after: ChangeRecordFile;
  /** False when the values were left out (decision 6): positions, counts and hashes only. */
  values: boolean;
  cells: ChangeRecordCell[];
  deletedRows: ChangeRecordDeletedRow[];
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

/** The SHA-256 hash of `bytes` as 64 lowercase hexadecimal digits. Throws `needs-webcrypto` without `crypto.subtle`. */
export async function sha256Hex(bytes: Uint8Array, subtle?: SubtleCrypto | null): Promise<string> {
  const view: Uint8Array<ArrayBuffer> =
    bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
  const digest = new Uint8Array(await subtleCrypto(subtle).digest('SHA-256', view));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** How the rows of `doc`'s bytes end. */
function lineEndingsOf(doc: LosslessDocument): ChangeRecordLineEndings {
  const { crlf, lf, cr } = doc.lineEndings;
  const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
  if (kinds === 0) {
    return 'none';
  }
  return kinds > 1 ? 'mixed' : crlf > 0 ? 'crlf' : lf > 0 ? 'lf' : 'cr';
}

/**
 * The file `doc` was read from, as its bytes hold it: the file as opened or
 * last saved, whatever has been edited or deleted since. Before a save that
 * is the file before; after it, `doc` is the saved file read back, the file
 * after.
 */
export async function describeCsvFile(
  doc: LosslessDocument,
  subtle?: SubtleCrypto | null,
): Promise<ChangeRecordFile> {
  return {
    sha256: await sha256Hex(doc.bytes, subtle),
    bytes: doc.bytes.length,
    encoding: doc.encoding,
    bom: doc.bomLength > 0,
    lineEndings: lineEndingsOf(doc),
    rows: doc.fileRowCount,
  };
}

/** True when a record of `doc`'s changes would list more than {@link CHANGE_RECORD_MAX_CHANGES}. */
export function tooManyChangesForRecord(doc: LosslessDocument): boolean {
  return doc.editCount + doc.deletedRowCount > CHANGE_RECORD_MAX_CHANGES;
}

/**
 * The edited cells and deleted rows of `doc`, read before it is saved.
 * Without `values`, their positions only; with `headingRow`, each cell below
 * row 1 carries its column's heading.
 */
export function changeRecordChanges(
  doc: LosslessDocument,
  options: { values: boolean; headingRow: boolean },
): Pick<ChangeRecord, 'cells' | 'deletedRows'> {
  const cells = doc.listEdits().map(({ row, col, value }): ChangeRecordCell => {
    if (!options.values) {
      return { row, col };
    }
    const before = doc.getOriginalValue(row, col);
    return options.headingRow && row > 0
      ? { row, col, heading: doc.getValue(0, col), before, after: value }
      : { row, col, before, after: value };
  });
  const deletedRows = doc
    .listDeletedRows()
    .map(({ row, record }): ChangeRecordDeletedRow =>
      options.values ? { row, values: doc.originalRecordValues(record) } : { row },
    );
  return { cells, deletedRows };
}

/** What the maker chooses for a record: a note, whether the values go in, and whether row 1 holds the headings. */
export interface ChangeRecordOptions {
  note: string;
  values: boolean;
  headingRow: boolean;
}

/**
 * `cells` with each value after the save read back from `saved`, the file
 * the save wrote: a character the encoding cannot hold was written as a
 * character reference, and the record shows what the file holds.
 */
export function withSavedValues(
  cells: readonly ChangeRecordCell[],
  saved: LosslessDocument,
): ChangeRecordCell[] {
  return cells.map((cell) =>
    cell.after === undefined ? cell : { ...cell, after: saved.getValue(cell.row, cell.col) },
  );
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

/** A file as the JSON holds it: its keys in a fixed order. */
function fileForJson(file: ChangeRecordFile): ChangeRecordFile {
  return {
    sha256: file.sha256,
    bytes: file.bytes,
    encoding: file.encoding,
    bom: file.bom,
    lineEndings: file.lineEndings,
    rows: file.rows,
  };
}

/** The record as its JSON object: the known keys only, in a fixed order. */
export function changeRecordJson(record: ChangeRecord): Record<string, unknown> {
  return {
    type: CHANGE_RECORD_TYPE,
    version: CHANGE_RECORD_VERSION,
    file: record.file,
    made: record.made,
    app: record.app,
    before: fileForJson(record.before),
    after: fileForJson(record.after),
    values: record.values,
    cells: record.cells.map((cell) => {
      if (!record.values) {
        return { row: cell.row, col: cell.col };
      }
      const heading = cell.heading === undefined ? {} : { heading: cell.heading };
      return { row: cell.row, col: cell.col, ...heading, before: cell.before ?? '', after: cell.after ?? '' };
    }),
    deletedRows: record.deletedRows.map((deleted) =>
      record.values ? { row: deleted.row, values: [...(deleted.values ?? [])] } : { row: deleted.row },
    ),
    steps: record.steps.map((step) => ({ tool: step.tool })),
    check: record.check && {
      sheet: record.check.sheet,
      rules: record.check.rules,
      cells: record.check.cells,
    },
    note: record.note,
  };
}

/** Why a record could not be read. */
export type ChangeRecordProblem = 'too-large' | 'not-json' | 'not-record' | 'newer-version' | 'malformed';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value);
  return (
    required.every((key) => key in value) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

/** A thrown reason, caught by {@link readChangeRecord}: the record is malformed. */
class Malformed extends Error {}

function need(ok: boolean): asserts ok {
  if (!ok) {
    throw new Malformed();
  }
}

function readFile(value: unknown): ChangeRecordFile {
  need(isObject(value) && hasKeys(value, ['sha256', 'bytes', 'encoding', 'bom', 'lineEndings', 'rows']));
  const { sha256, bytes, encoding, bom, lineEndings, rows } = value;
  need(typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256));
  need(isCount(bytes) && isCount(rows) && typeof bom === 'boolean');
  need(
    ENCODING_IDS.includes(encoding as EncodingId) &&
      LINE_ENDINGS.includes(lineEndings as ChangeRecordLineEndings),
  );
  return {
    sha256,
    bytes,
    encoding: encoding as EncodingId,
    bom,
    lineEndings: lineEndings as ChangeRecordLineEndings,
    rows,
  };
}

function readCell(value: unknown, values: boolean): ChangeRecordCell {
  need(isObject(value) && isCount(value.row) && isCount(value.col));
  const { row, col } = value as { row: number; col: number };
  if (!values) {
    need(hasKeys(value, ['row', 'col']));
    return { row, col };
  }
  need(hasKeys(value, ['row', 'col', 'before', 'after'], ['heading']));
  const { heading, before, after } = value;
  need(typeof before === 'string' && typeof after === 'string');
  need(heading === undefined || typeof heading === 'string');
  return heading === undefined ? { row, col, before, after } : { row, col, heading, before, after };
}

function readDeletedRow(value: unknown, values: boolean): ChangeRecordDeletedRow {
  need(isObject(value) && isCount(value.row));
  const row = value.row as number;
  if (!values) {
    need(hasKeys(value, ['row']));
    return { row };
  }
  need(hasKeys(value, ['row', 'values']));
  const cells = value.values;
  need(Array.isArray(cells) && cells.every((cell) => typeof cell === 'string'));
  return { row, values: [...(cells as string[])] };
}

function readCheck(value: unknown): ChangeRecordCheck | null {
  if (value === null) {
    return null;
  }
  need(isObject(value) && hasKeys(value, ['sheet', 'rules', 'cells']));
  const { sheet, rules, cells } = value;
  need(isText(sheet, 1024) && isCount(rules) && isCount(cells));
  return { sheet, rules, cells };
}

const RECORD_KEYS = [
  'type',
  'version',
  'file',
  'made',
  'app',
  'before',
  'after',
  'values',
  'cells',
  'deletedRows',
  'steps',
  'check',
  'note',
];

/** The record in a parsed JSON object; throws {@link Malformed}. */
function readRecordObject(value: Record<string, unknown>): ChangeRecord {
  need(hasKeys(value, RECORD_KEYS));
  const { file, made, app, values, cells, deletedRows, steps, note } = value;
  need(isText(file, 1024) && file !== '' && isText(app, 64) && isText(note, CHANGE_RECORD_NOTE_MAX));
  need(typeof made === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(made));
  need(
    typeof values === 'boolean' && Array.isArray(cells) && Array.isArray(deletedRows) && Array.isArray(steps),
  );
  need(
    cells.length + deletedRows.length <= CHANGE_RECORD_MAX_CHANGES && steps.length <= CHANGE_RECORD_MAX_STEPS,
  );
  return {
    file,
    made,
    app,
    before: readFile(value.before),
    after: readFile(value.after),
    values,
    cells: cells.map((cell) => readCell(cell, values)),
    deletedRows: deletedRows.map((row) => readDeletedRow(row, values)),
    steps: steps.map((step): ChangeRecordStep => {
      need(isObject(step) && hasKeys(step, ['tool']) && typeof step.tool === 'string');
      need(/^[A-Za-z]{1,64}$/.test(step.tool as string));
      return { tool: step.tool as string };
    }),
    check: readCheck(value.check),
    note,
  };
}

/**
 * Read a record's JSON text strictly: an unknown key, a value of the wrong
 * kind or a count over a limit refuses the whole record, and a newer
 * version is named as such rather than read in part.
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
  if (typeof value.version === 'number' && value.version > CHANGE_RECORD_VERSION) {
    return { problem: 'newer-version' };
  }
  if (value.version !== CHANGE_RECORD_VERSION) {
    return { problem: 'not-record' };
  }
  try {
    return { record: readRecordObject(value) };
  } catch (err) {
    if (err instanceof Malformed) {
      return { problem: 'malformed' };
    }
    throw err;
  }
}
