// SPDX-License-Identifier: MIT
/**
 * Check sheets for CSV files (docs/proposals/csv-check-sheets.md): the rules
 * a CSV file must meet before another system imports it, such as an
 * accounting service's import spec, kept under a name so every month's file
 * can be checked against the same rules without changing it.
 *
 * This module is the format only: the rules as data, the check sheet file
 * read and written as JSON, and the lookup from a rule's column to a file's
 * column. Running the checks comes later; until then nothing reads a check
 * sheet, and the format may still change.
 *
 * A check sheet file may come from someone else, so it is read as untrusted
 * data with the rules of the steps file (`src/core/csv-steps.ts`): anything
 * unknown, malformed or over a limit refuses the whole file, never a part of
 * it, and a regular expression must pass the same checks a search applies
 * (`compileQuery`).
 */
import type { DelimiterId } from './csv/byte-csv-parser';
import { CHAR_ISSUE_KINDS, type CharIssueKind } from './csv/char-check';
import type { EncodingId } from './csv/encoding';
import {
  cleanStepsName,
  lookUpStepColumns,
  readStepColumn,
  stepColumnKey,
  type ColumnLookup,
  type StepColumn,
} from './csv-steps';
import { compileQuery } from './search';

/** Date patterns a column may require: the digits of a year, month and day, and the separators between them. */
type CheckDatePattern = 'yyyy/mm/dd' | 'yyyy/m/d' | 'yyyy-mm-dd' | 'yyyymmdd';

/**
 * The form every value of a column must have.
 *
 * - `digits`: only the digits 0 to 9, with exactly `length` digits or at most
 *   `maxLength` (at most one of the two; with neither, any number of digits).
 * - `number`: a decimal number written with the digits 0 to 9, with at most
 *   `decimals` digits after a full stop (0: whole numbers only), and a minus
 *   sign in front only when `negative` is true. No plus sign, spaces,
 *   thousands separators or exponent.
 * - `date`: a real calendar date written as `pattern`.
 */
export type CheckFormat =
  | { kind: 'digits'; length?: number; maxLength?: number }
  | { kind: 'number'; decimals: number; negative: boolean }
  | { kind: 'date'; pattern: CheckDatePattern };

/** How row 1's headings must match the names a check sheet gives. */
type HeadingMatch = 'exact' | 'anyOrder' | 'subset';

/** What the whole file must be. Each rule is checked only when it is set. */
interface CheckFileRules {
  /** The encoding the file is saved in; bytes and the characters it cannot hold are counted in it. */
  encoding?: EncodingId;
  /** True when the file must start with a UTF-8 byte order mark, false when it must not. */
  bom?: boolean;
  /** The only line ending the file may use. */
  lineEndings?: 'crlf' | 'lf' | 'cr';
  delimiter?: DelimiterId;
  /**
   * Row 1's headings (only with a header row), compared ignoring only the
   * whitespace before and after them:
   *
   * - `exact`: exactly `names`, in that order.
   * - `anyOrder`: exactly `names`, in any order.
   * - `subset`: each heading is one of `names`, in any order, and any of
   *   them may be left out, as when an import target lets the file hold only
   *   the columns being updated. A misspelt or garbled heading fails.
   */
  headings?: { names: string[]; match: HeadingMatch };
  /** How many columns every row must have. */
  columnCount?: number;
  /** How many data rows (not counting row 1 when it holds headings) the file may have. */
  rows?: { min?: number; max?: number };
}

/**
 * The rules for one column's data rows; row 1 is never checked when it
 * holds headings. Each rule is checked only when it is set, and every rule
 * after `required` passes an empty value.
 */
export interface CheckColumnRule {
  column: StepColumn;
  /** No value may be empty or only whitespace. */
  required: boolean;
  /** No two values that are not empty may be the same. */
  unique: boolean;
  /** The most characters a value may have, counted as Unicode code points. */
  maxChars?: number;
  /**
   * The most half-width columns a value may take, as import specs that say
   * "half-width 64 digits" count them: a character from U+0000 to U+007F, or a
   * half-width katakana (U+FF61 to U+FF9F), takes one; every other character
   * takes two. Unlike `maxBytes`, it does not depend on the file's encoding.
   */
  maxWidth?: number;
  /**
   * The most bytes a value may take in the check sheet's encoding, counted
   * on the value as a save encodes it, without the quotes a CSV field may
   * carry. Needs the file rules' `encoding`.
   */
  maxBytes?: number;
  /**
   * The kinds of character (Check Characters, `src/core/csv/char-check.ts`)
   * no value may hold. `unrepresentable` needs the file rules' `encoding`.
   */
  refuse?: CharIssueKind[];
  format?: CheckFormat;
  /** The only values allowed, compared exactly. */
  allowed?: string[];
  /** A regular expression the whole value must match, case sensitive. */
  regex?: string;
}

/** A check sheet: rules for the file and for its columns, kept under a name. */
export interface CsvCheckSheet {
  name: string;
  /** Row 1 holds the headings: it is never checked against column rules, and columns may be named by it. */
  headerRow: boolean;
  file: CheckFileRules;
  /**
   * The columns that together identify a row, such as an ID, or a product
   * number and a variant number: no two rows may have the same values in
   * them. A row whose key columns are all empty is not compared, as an
   * import target may add such a row as a new one. Later steps compare an
   * original and an edited file by this key.
   */
  key?: StepColumn[];
  columns: CheckColumnRule[];
}

/** What a check sheet file's `type` says, so any other JSON file is turned away. */
export const CSV_CHECK_FILE_TYPE = 'refrain-sheet.csv-check';
/** The file format's newest version. A file from a newer version is refused, not read in part. */
const CSV_CHECK_FILE_VERSION = 1;
/** The longest check sheet file read, in characters (the UI also checks the file's size in bytes). */
export const CSV_CHECK_FILE_MAX_BYTES = 64 * 1024;
/** The most columns a check sheet has rules for, and the most headings it names. */
export const CSV_CHECK_MAX_COLUMNS = 256;
/** The most allowed values one column has. */
export const CSV_CHECK_MAX_VALUES = 1000;
/** The longest allowed value, in characters. */
export const CSV_CHECK_VALUE_MAX = 1024;
/** The largest length, character or byte count, column count or row count a rule may name. */
export const CSV_CHECK_MAX_COUNT = 1_000_000_000;
/** The most columns a key may have. */
export const CSV_CHECK_MAX_KEY_COLUMNS = 16;
/** The most digits after the full stop a number may be allowed. */
export const CSV_CHECK_MAX_DECIMALS = 20;

const ENCODINGS: readonly EncodingId[] = ['utf-8', 'shift_jis', 'euc-jp'];
const LINE_ENDINGS = ['crlf', 'lf', 'cr'] as const;
const DELIMITERS: readonly DelimiterId[] = [',', ';', '\t'];
const HEADING_MATCHES: readonly HeadingMatch[] = ['exact', 'anyOrder', 'subset'];
const DATE_PATTERNS: readonly CheckDatePattern[] = ['yyyy/mm/dd', 'yyyy/m/d', 'yyyy-mm-dd', 'yyyymmdd'];

const FILE_KEYS = ['encoding', 'bom', 'lineEndings', 'delimiter', 'headings', 'columnCount', 'rows'] as const;
const COLUMN_KEYS = [
  'column',
  'required',
  'unique',
  'maxChars',
  'maxWidth',
  'maxBytes',
  'refuse',
  'format',
  'allowed',
  'regex',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `record` has no key outside `allowed`. */
function onlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function oneOf<T extends string>(choices: readonly T[], value: unknown): value is T {
  return (choices as readonly unknown[]).includes(value);
}

/** True when `record` has `key` of its own, whatever its value. */
function has(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** A copy of `record` without the keys whose value is undefined. */
function definedOnly<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;
}

/** True for a whole number from `min` to {@link CSV_CHECK_MAX_COUNT}. */
function isCount(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= CSV_CHECK_MAX_COUNT;
}

/** What {@link optional} gives for a key that is present but not valid. */
const invalid = Symbol('invalid');

/** An optional value: undefined when absent, `invalid` when present and not readable by `read`. */
function optional<T>(
  record: Record<string, unknown>,
  key: string,
  read: (value: unknown) => T | null,
): T | undefined | typeof invalid {
  if (!has(record, key)) {
    return undefined;
  }
  const value = read(record[key]);
  return value === null ? invalid : value;
}

function readHeadings(value: unknown): CheckFileRules['headings'] | null {
  if (!isRecord(value) || !onlyKeys(value, ['names', 'match']) || !oneOf(HEADING_MATCHES, value.match)) {
    return null;
  }
  const { names } = value;
  if (!Array.isArray(names) || names.length === 0 || names.length > CSV_CHECK_MAX_COLUMNS) {
    return null;
  }
  const seen = new Set<string>();
  for (const name of names) {
    const column = readStepColumn({ heading: name }, true);
    if (!column || seen.has(stepColumnKey(column))) {
      return null;
    }
    seen.add(stepColumnKey(column));
  }
  return { names: [...(names as string[])], match: value.match };
}

function readRows(value: unknown): CheckFileRules['rows'] | null {
  if (!isRecord(value) || !onlyKeys(value, ['min', 'max'])) {
    return null;
  }
  const rows: NonNullable<CheckFileRules['rows']> = {};
  if (has(value, 'min')) {
    if (!isCount(value.min, 0)) return null;
    rows.min = value.min;
  }
  if (has(value, 'max')) {
    if (!isCount(value.max, 0)) return null;
    rows.max = value.max;
  }
  if (rows.min === undefined && rows.max === undefined) {
    return null;
  }
  return rows.min !== undefined && rows.max !== undefined && rows.min > rows.max ? null : rows;
}

/** The file rules of `value`, or null. Headings need a header row. */
function readFileRules(value: unknown, headerRow: boolean): CheckFileRules | null {
  if (!isRecord(value) || !onlyKeys(value, FILE_KEYS)) {
    return null;
  }
  const encoding = optional(value, 'encoding', (v) => (oneOf(ENCODINGS, v) ? v : null));
  const bom = optional(value, 'bom', (v) => (typeof v === 'boolean' ? v : null));
  const lineEndings = optional(value, 'lineEndings', (v) => (oneOf(LINE_ENDINGS, v) ? v : null));
  const delimiter = optional(value, 'delimiter', (v) => (oneOf(DELIMITERS, v) ? v : null));
  const headings = optional(value, 'headings', (v) => (headerRow ? readHeadings(v) : null));
  const columnCount = optional(value, 'columnCount', (v) => (isCount(v, 1) ? v : null));
  const rows = optional(value, 'rows', readRows);
  if (
    encoding === invalid ||
    bom === invalid ||
    lineEndings === invalid ||
    delimiter === invalid ||
    headings === invalid ||
    columnCount === invalid ||
    rows === invalid
  ) {
    return null;
  }
  if (bom === true && encoding !== undefined && encoding !== 'utf-8') {
    return null; // only UTF-8 has a byte order mark
  }
  if (
    headings &&
    columnCount !== undefined &&
    (headings.match === 'subset'
      ? columnCount > headings.names.length
      : columnCount !== headings.names.length)
  ) {
    return null; // the headings and the column count could never both pass
  }
  return definedOnly({ encoding, bom, lineEndings, delimiter, headings, columnCount, rows });
}

function readFormat(value: unknown): CheckFormat | null {
  if (!isRecord(value)) {
    return null;
  }
  switch (value.kind) {
    case 'digits': {
      if (
        !onlyKeys(value, ['kind', 'length', 'maxLength']) ||
        (has(value, 'length') && has(value, 'maxLength'))
      ) {
        return null;
      }
      if (has(value, 'length')) {
        return isCount(value.length, 1) ? { kind: 'digits', length: value.length } : null;
      }
      if (has(value, 'maxLength')) {
        return isCount(value.maxLength, 1) ? { kind: 'digits', maxLength: value.maxLength } : null;
      }
      return { kind: 'digits' };
    }
    case 'number': {
      const { decimals, negative } = value;
      if (
        !onlyKeys(value, ['kind', 'decimals', 'negative']) ||
        typeof decimals !== 'number' ||
        !Number.isInteger(decimals) ||
        decimals < 0 ||
        decimals > CSV_CHECK_MAX_DECIMALS ||
        typeof negative !== 'boolean'
      ) {
        return null;
      }
      return { kind: 'number', decimals, negative };
    }
    case 'date': {
      const { pattern } = value;
      return onlyKeys(value, ['kind', 'pattern']) && oneOf(DATE_PATTERNS, pattern)
        ? { kind: 'date', pattern }
        : null;
    }
    default:
      return null;
  }
}

/** A list of distinct items, from one to `max`, each read by `read`; or null. */
function readList<T>(value: unknown, max: number, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) {
    return null;
  }
  const items: T[] = [];
  const seen = new Set<T>();
  for (const item of value) {
    const got = read(item);
    if (got === null || seen.has(got)) {
      return null;
    }
    seen.add(got);
    items.push(got);
  }
  return items;
}

function readRegex(value: unknown): string | null {
  return typeof value === 'string' && compileQuery({ text: value, matchCase: true, regex: true }).ok
    ? value
    : null;
}

/** The rules for one column of `value`, or null. A rule must check something besides finding its column. */
function readColumnRule(
  value: unknown,
  headerRow: boolean,
  encoding: EncodingId | undefined,
): CheckColumnRule | null {
  if (!isRecord(value) || !onlyKeys(value, COLUMN_KEYS)) {
    return null;
  }
  const column = readStepColumn(value.column, headerRow);
  const required = optional(value, 'required', (v) => (typeof v === 'boolean' ? v : null));
  const unique = optional(value, 'unique', (v) => (typeof v === 'boolean' ? v : null));
  const maxChars = optional(value, 'maxChars', (v) => (isCount(v, 1) ? v : null));
  const maxWidth = optional(value, 'maxWidth', (v) => (isCount(v, 1) ? v : null));
  const maxBytes = optional(value, 'maxBytes', (v) => (isCount(v, 1) && encoding !== undefined ? v : null));
  const refuse = optional(value, 'refuse', (v) =>
    readList(v, CHAR_ISSUE_KINDS.length, (kind) =>
      oneOf(CHAR_ISSUE_KINDS, kind) && (kind !== 'unrepresentable' || encoding !== undefined) ? kind : null,
    ),
  );
  const format = optional(value, 'format', readFormat);
  const allowed = optional(value, 'allowed', (v) =>
    readList(v, CSV_CHECK_MAX_VALUES, (item) =>
      typeof item === 'string' && item.length <= CSV_CHECK_VALUE_MAX ? item : null,
    ),
  );
  const regex = optional(value, 'regex', readRegex);
  if (
    !column ||
    required === invalid ||
    unique === invalid ||
    maxChars === invalid ||
    maxWidth === invalid ||
    maxBytes === invalid ||
    refuse === invalid ||
    format === invalid ||
    allowed === invalid ||
    regex === invalid
  ) {
    return null;
  }
  const rule = definedOnly({ maxChars, maxWidth, maxBytes, refuse, format, allowed, regex });
  if (!required && !unique && Object.keys(rule).length === 0) {
    return null;
  }
  return { column, required: required ?? false, unique: unique ?? false, ...rule };
}

/** The columns of a key, or null: one to the most, each named once, by a heading only with a header row. */
function readKey(value: unknown, headerRow: boolean): StepColumn[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > CSV_CHECK_MAX_KEY_COLUMNS) {
    return null;
  }
  const columns: StepColumn[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const column = readStepColumn(item, headerRow);
    if (!column || seen.has(stepColumnKey(column))) {
      return null;
    }
    seen.add(stepColumnKey(column));
    columns.push(column);
  }
  return columns;
}

/** Why a check sheet could not be read: which column rule (from 0), or null when the problem is outside them. */
export interface CsvCheckProblem {
  column: number | null;
}

/**
 * A check sheet read from untrusted data (a check sheet file's contents, or
 * a check sheet kept on this device), or the first problem found. Every key
 * must be known and every value valid: nothing is dropped, so the rules that
 * run are exactly the rules that were shown. `required` and `unique` are
 * false when left out. A sheet must have at least one rule (a key counts as
 * one), each column has rules once at most, and byte counts and the
 * characters an encoding cannot hold need the file's encoding.
 */
export function readCsvCheckSheet(value: unknown): { sheet: CsvCheckSheet } | { problem: CsvCheckProblem } {
  const outside = { problem: { column: null } };
  if (!isRecord(value) || typeof value.headerRow !== 'boolean' || !Array.isArray(value.columns)) {
    return outside;
  }
  const name = cleanStepsName(value.name);
  const { headerRow } = value;
  const file = readFileRules(value.file, headerRow);
  const key = optional(value, 'key', (v) => readKey(v, headerRow));
  if (name === '' || !file || key === invalid || value.columns.length > CSV_CHECK_MAX_COLUMNS) {
    return outside;
  }
  const columns: CheckColumnRule[] = [];
  const seen = new Set<string>();
  for (const [index, item] of value.columns.entries()) {
    const rule = readColumnRule(item, headerRow, file.encoding);
    if (!rule || seen.has(stepColumnKey(rule.column))) {
      return { problem: { column: index } };
    }
    seen.add(stepColumnKey(rule.column));
    columns.push(rule);
  }
  if (columns.length === 0 && Object.keys(file).length === 0 && !key) {
    return outside;
  }
  return { sheet: key ? { name, headerRow, file, key, columns } : { name, headerRow, file, columns } };
}

// ---------------------------------------------------------------------------
// The check sheet file (export and import).

/** The keys of `record` that are set, in the order of `keys`. */
function setKeys(record: object, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const value = (record as Record<string, unknown>)[key];
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function fileRulesForFile(file: CheckFileRules): Record<string, unknown> {
  return setKeys(
    {
      ...file,
      headings: file.headings && { names: [...file.headings.names], match: file.headings.match },
      rows: file.rows && setKeys(file.rows, ['min', 'max']),
    },
    FILE_KEYS,
  );
}

function formatForFile(format: CheckFormat): Record<string, unknown> {
  switch (format.kind) {
    case 'digits':
      return setKeys(format, ['kind', 'length', 'maxLength']);
    case 'number':
      return { kind: 'number', decimals: format.decimals, negative: format.negative };
    case 'date':
      return { kind: 'date', pattern: format.pattern };
  }
}

/** A column as a file names it: its heading or its position, nothing else. */
function columnForFile(column: StepColumn): Record<string, unknown> {
  return 'heading' in column ? { heading: column.heading } : { index: column.index };
}

/** A column rule as a check sheet file holds it: its known keys only, `required` and `unique` only when true. */
function columnRuleForFile(rule: CheckColumnRule): Record<string, unknown> {
  return setKeys(
    {
      column: columnForFile(rule.column),
      required: rule.required || undefined,
      unique: rule.unique || undefined,
      maxChars: rule.maxChars,
      maxWidth: rule.maxWidth,
      maxBytes: rule.maxBytes,
      refuse: rule.refuse && [...rule.refuse],
      format: rule.format && formatForFile(rule.format),
      allowed: rule.allowed && [...rule.allowed],
      regex: rule.regex,
    },
    COLUMN_KEYS,
  );
}

/**
 * A check sheet's rules as a file holds them: its file rules, key and
 * column rules. A routine (`src/core/csv-steps-file.ts`) holds these as its
 * `check`, with the routine's own name and header row.
 */
export function checkRulesForFile(sheet: CsvCheckSheet): Record<string, unknown> {
  return {
    file: fileRulesForFile(sheet.file),
    key: sheet.key?.map(columnForFile),
    columns: sheet.columns.map(columnRuleForFile),
  };
}

/** The keys of {@link checkRulesForFile}. */
export const CHECK_RULES_KEYS: readonly string[] = ['file', 'key', 'columns'];

/** A check sheet as the text of a check sheet file: pretty-printed JSON, with a final newline. */
export function serializeCsvCheckSheet(sheet: CsvCheckSheet): string {
  const file = {
    type: CSV_CHECK_FILE_TYPE,
    version: CSV_CHECK_FILE_VERSION,
    name: cleanStepsName(sheet.name),
    headerRow: sheet.headerRow,
    ...checkRulesForFile(sheet),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Why a check sheet file could not be read. */
export type CsvCheckFileProblem =
  | { kind: 'too-large' }
  | { kind: 'not-json' }
  | { kind: 'not-check' }
  | { kind: 'newer-version' }
  | { kind: 'invalid'; column: number | null };

/**
 * Read a check sheet file's text: the check sheet, or why it is not a check
 * sheet file this version can read. A file must be a JSON object whose
 * `type` is {@link CSV_CHECK_FILE_TYPE} and whose `version` is one this
 * reader knows; then all of it must pass {@link readCsvCheckSheet}.
 */
export function parseCsvCheckFile(text: string): { sheet: CsvCheckSheet } | { problem: CsvCheckFileProblem } {
  if (text.length > CSV_CHECK_FILE_MAX_BYTES) {
    return { problem: { kind: 'too-large' } };
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { problem: { kind: 'not-json' } };
  }
  if (!isRecord(data) || data.type !== CSV_CHECK_FILE_TYPE || typeof data.version !== 'number') {
    return { problem: { kind: 'not-check' } };
  }
  const version = data.version;
  if (!Number.isInteger(version) || version < 1 || version > CSV_CHECK_FILE_VERSION) {
    return {
      problem:
        Number.isInteger(version) && version > CSV_CHECK_FILE_VERSION
          ? { kind: 'newer-version' }
          : { kind: 'not-check' },
    };
  }
  if (!onlyKeys(data, ['type', 'version', 'name', 'headerRow', 'file', 'key', 'columns'])) {
    return { problem: { kind: 'invalid', column: null } };
  }
  const read = readCsvCheckSheet(data);
  return 'problem' in read ? { problem: { kind: 'invalid', column: read.problem.column } } : read;
}

// ---------------------------------------------------------------------------
// Columns: from a rule to a file.

/**
 * Each column `sheet` names, its key's first and then the ones it has rules
 * for, once each, looked up in a file whose row 1 is `headings` (one value
 * per column; its length is the file's column count), as steps find theirs
 * (`lookUpStepColumns`): a heading when exactly one column has it, ignoring
 * only the whitespace before and after, a position when the file has that
 * column, and never a guess.
 */
export function lookUpCheckColumns(sheet: CsvCheckSheet, headings: readonly string[]): ColumnLookup[] {
  return lookUpStepColumns([...(sheet.key ?? []), ...sheet.columns.map((rule) => rule.column)], headings);
}
