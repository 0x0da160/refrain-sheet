// SPDX-License-Identifier: MIT
/**
 * Data > Validation > Check Import…: a CSV file checked against a check
 * sheet (`src/core/csv-check.ts`), the rules another system sets for the
 * files it imports. Read-only: it never changes the document.
 *
 * File rules are checked once: the encoding, byte order mark, line endings
 * and delimiter as the file is saved without options, row 1's headings, the
 * number of data rows, and the number of fields in every row. Column rules
 * and the key are checked on every data row (row 1 is never a data row
 * when it holds headings), a row at a time, so a long check can yield to
 * the browser between slices (`forEachIndexSliced`).
 *
 * Each rule keeps its first {@link MAX_IMPORT_CHECK_CELLS} failing cells,
 * row by row, and counts all of them. A column that a rule names but the
 * file does not have is a finding of its own, and that column's rules are
 * not checked.
 */
import type { CheckColumnRule, CheckFormat, CsvCheckSheet } from '../csv-check';
import { stepColumnKey, type StepColumn } from '../csv-steps';
import { PatternTooSlow, SafePattern } from '../pattern';
import { MAX_PATTERN_LENGTH } from '../search';
import type { DelimiterId } from './byte-csv-parser';
import { CharKindFinder, type CharIssueGroup } from './char-check';
import { encodeText, isUtf16, type EncodingId } from './encoding';

/** The most cells listed for one rule, and the most rows listed for a field count; the counts cover all. */
export const MAX_IMPORT_CHECK_CELLS = 1000;
/** How long the cells of one column may take to test against its regular expression, in all. */
const REGEX_TIME_BUDGET_MS = 10_000;

/** What a check reads: a CSV document (`LosslessDocument`) or a stand-in. */
export interface ImportCheckSource {
  readonly encoding: EncodingId;
  readonly hasBom: boolean;
  readonly delimiter: DelimiterId;
  /** How many records end with each line ending (the last one may end with none). */
  readonly lineEndings: { readonly crlf: number; readonly lf: number; readonly cr: number };
  readonly rowCount: number;
  fieldCount(row: number): number;
  getValue(row: number, col: number): string;
  isEdited(row: number, col: number): boolean;
}

/** A file rule the file does not meet, or a column the check sheet names that the file does not have. */
export type ImportCheckFileFinding =
  | { kind: 'encoding'; expected: EncodingId; actual: EncodingId }
  | { kind: 'bom'; expected: boolean }
  | { kind: 'lineEndings'; expected: 'crlf' | 'lf' | 'cr'; others: number }
  | { kind: 'delimiter'; expected: DelimiterId; actual: DelimiterId }
  | {
      kind: 'headings';
      /** Names the check sheet gives that row 1 does not have. */
      missing: string[];
      /** Headings in row 1 that are not among the names. */
      unknown: string[];
      /** Headings that row 1 has more than once. */
      repeated: string[];
      /** Row 1 has exactly the names, in another order (`exact` only). */
      outOfOrder: boolean;
    }
  | { kind: 'columnCount'; expected: number; count: number; rows: number[] }
  | { kind: 'rows'; count: number; min?: number; max?: number }
  | { kind: 'column'; column: StepColumn };

/** Which rule a cell fails. */
export type ImportCheckRuleKind =
  | 'key'
  | 'required'
  | 'unique'
  | 'maxChars'
  | 'maxWidth'
  | 'maxBytes'
  | 'refuse'
  | 'format'
  | 'allowed'
  | 'regex';

/** Why one cell fails its rule. */
type ImportCheckDetail =
  | { kind: 'key' | 'unique'; firstRow: number }
  | { kind: 'maxChars' | 'maxWidth' | 'maxBytes'; count: number; max: number }
  | { kind: 'refuse'; groups: CharIssueGroup[] }
  | { kind: 'required' | 'format' | 'allowed' | 'regex' };

/** A cell that fails a rule. */
export interface ImportCheckCell {
  row: number;
  col: number;
  detail: ImportCheckDetail;
}

/** One rule that some cells fail: the key (`columnRule` null) or one rule of a column rule. */
export interface ImportCheckFailure {
  kind: ImportCheckRuleKind;
  /** The column rule's position in the check sheet, or null for the key. */
  columnRule: number | null;
  /** The file's column (the key's first column). */
  col: number;
  count: number;
  /** The first {@link MAX_IMPORT_CHECK_CELLS} failing cells, row by row. */
  cells: ImportCheckCell[];
}

/** A finished check. */
export interface ImportCheckResult {
  file: ImportCheckFileFinding[];
  /** The rules that some cells fail, the key first and then in the check sheet's order. */
  failures: ImportCheckFailure[];
  /** Column rules whose regular expression took too long and was not tested on every cell. */
  stoppedRegex: number[];
}

/** The order a column rule's rules are tested and listed in. */
const COLUMN_RULE_KINDS: readonly Exclude<ImportCheckRuleKind, 'key'>[] = [
  'required',
  'unique',
  'maxChars',
  'maxWidth',
  'maxBytes',
  'refuse',
  'format',
  'allowed',
  'regex',
];

/** Empty for every rule: nothing but whitespace. */
function isEmpty(value: string): boolean {
  return value.trim() === '';
}

/** The number of characters (code points) in `value`. */
export function charCount(value: string): number {
  let count = value.length;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        count -= 1;
        i += 1;
      }
    }
  }
  return count;
}

/**
 * The half-width columns `value` takes, as import specs count them: one for
 * a character from U+0000 to U+007F or a half-width katakana (U+FF61 to
 * U+FF9F), two for every other character.
 */
export function halfWidthCount(value: string): number {
  let count = 0;
  for (const ch of value) {
    const cp = ch.codePointAt(0)!;
    count += cp <= 0x7f || (cp >= 0xff61 && cp <= 0xff9f) ? 1 : 2;
  }
  return count;
}

/**
 * The bytes `value` takes in `encoding`, as a save encodes it. Shift_JIS
 * and EUC-JP encode each character on its own, so each character's length
 * is worked out once and remembered.
 */
export class ByteCounter {
  private readonly lengths = new Map<number, number>();
  private readonly utf16: boolean;

  constructor(private readonly encoding: EncodingId) {
    this.utf16 = isUtf16(encoding);
  }

  count(value: string): number {
    let count = 0;
    for (const ch of value) {
      const cp = ch.codePointAt(0)!;
      if (this.utf16) {
        count += ch.length * 2;
      } else if (cp < 0x80) {
        count += 1;
      } else if (this.encoding === 'utf-8') {
        count += cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      } else {
        let length = this.lengths.get(cp);
        if (length === undefined) {
          length = encodeText(ch, this.encoding).length;
          this.lengths.set(cp, length);
        }
        count += length;
      }
    }
    return count;
  }
}

const DATE_SHAPES: Record<Extract<CheckFormat, { kind: 'date' }>['pattern'], RegExp> = {
  'yyyy/mm/dd': /^(\d{4})\/(\d{2})\/(\d{2})$/,
  'yyyy/m/d': /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
  'yyyy-mm-dd': /^(\d{4})-(\d{2})-(\d{2})$/,
  yyyymmdd: /^(\d{4})(\d{2})(\d{2})$/,
};

function isRealDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}

/** A test for one format: the value (not empty) has it. */
export function formatTest(format: CheckFormat): (value: string) => boolean {
  switch (format.kind) {
    case 'digits': {
      const { length, maxLength } = format;
      return (value) =>
        /^[0-9]+$/.test(value) &&
        (length === undefined || value.length === length) &&
        (maxLength === undefined || value.length <= maxLength);
    }
    case 'number': {
      const sign = format.negative ? '-?' : '';
      const fraction = format.decimals > 0 ? `(?:\\.[0-9]{1,${format.decimals}})?` : '';
      const shape = new RegExp(`^${sign}[0-9]+${fraction}$`);
      return (value) => shape.test(value);
    }
    case 'date': {
      const shape = DATE_SHAPES[format.pattern];
      return (value) => {
        const match = shape.exec(value);
        return match !== null && isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
      };
    }
  }
}

/**
 * A rule's regular expression, made to match the whole value, or null when
 * it cannot be made (the check sheet reader already refuses those).
 */
function wholeValueRegex(source: string): SafePattern | null {
  if (source.length === 0 || source.length > MAX_PATTERN_LENGTH) {
    return null;
  }
  try {
    return new SafePattern(`^(?:${source})$`);
  } catch {
    return null;
  }
}

/** The failing cells of one rule, as they are found. */
class Bucket {
  count = 0;
  readonly cells: ImportCheckCell[] = [];

  constructor(
    readonly kind: ImportCheckRuleKind,
    readonly columnRule: number | null,
    readonly col: number,
  ) {}

  add(row: number, col: number, detail: ImportCheckDetail): void {
    this.count += 1;
    if (this.cells.length < MAX_IMPORT_CHECK_CELLS) {
      this.cells.push({ row, col, detail });
    }
  }
}

/**
 * The tests of one column rule that look at one value on its own: every
 * rule but No duplicates, which needs the whole column. Fix uses them too
 * (`import-fix.ts`), to tell whether a cleaned value passes.
 */
export class ColumnValueTests {
  private readonly formatOk: ((value: string) => boolean) | null;
  private readonly allowed: ReadonlySet<string> | null;
  private readonly regex: SafePattern | null;
  private regexTime = 0;
  /** The pattern took too long, for one value or in all, and is no longer tested. */
  regexStopped = false;

  constructor(
    readonly rule: CheckColumnRule,
    private readonly context: CheckContext,
  ) {
    this.formatOk = rule.format ? formatTest(rule.format) : null;
    this.allowed = rule.allowed ? new Set(rule.allowed) : null;
    this.regex = rule.regex === undefined ? null : wholeValueRegex(rule.regex);
  }

  /**
   * Each rule `value` fails, with why, in {@link COLUMN_RULE_KINDS} order.
   * An empty (all-space) value fails only Required.
   */
  failures(value: string, keepsBytes: boolean): ImportCheckDetail[] {
    const { rule, context } = this;
    if (isEmpty(value)) {
      return rule.required ? [{ kind: 'required' }] : [];
    }
    const failures: ImportCheckDetail[] = [];
    if (rule.maxChars !== undefined) {
      const count = charCount(value);
      if (count > rule.maxChars) {
        failures.push({ kind: 'maxChars', count, max: rule.maxChars });
      }
    }
    if (rule.maxWidth !== undefined) {
      const count = halfWidthCount(value);
      if (count > rule.maxWidth) {
        failures.push({ kind: 'maxWidth', count, max: rule.maxWidth });
      }
    }
    if (rule.maxBytes !== undefined && context.bytes) {
      const count = context.bytes.count(value);
      if (count > rule.maxBytes) {
        failures.push({ kind: 'maxBytes', count, max: rule.maxBytes });
      }
    }
    if (rule.refuse && context.kinds) {
      const groups = context.kinds.find(value, rule.refuse, keepsBytes);
      if (groups.length > 0) {
        failures.push({ kind: 'refuse', groups });
      }
    }
    if (this.formatOk && !this.formatOk(value)) {
      failures.push({ kind: 'format' });
    }
    if (this.allowed && !this.allowed.has(value)) {
      failures.push({ kind: 'allowed' });
    }
    if (this.regex && !this.regexStopped && !this.matches(this.regex, value)) {
      failures.push({ kind: 'regex' });
    }
    return failures;
  }

  /** Whether `value` matches the pattern, or true for a value that takes too long to tell. */
  private matches(regex: SafePattern, value: string): boolean {
    const started = Date.now();
    try {
      return regex.test(value);
    } catch (err) {
      if (err instanceof PatternTooSlow) {
        this.regexStopped = true;
        return true;
      }
      throw err;
    } finally {
      this.regexTime += Date.now() - started;
      this.regexStopped ||= this.regexTime > REGEX_TIME_BUDGET_MS;
    }
  }
}

/** A column rule with its column in the file, its value tests, and the values seen for No duplicates. */
class ColumnCheck {
  readonly buckets = new Map<ImportCheckRuleKind, Bucket>();
  private readonly seen: Map<string, number> | null;
  readonly tests: ColumnValueTests;

  constructor(
    readonly index: number,
    rule: CheckColumnRule,
    readonly col: number,
    context: CheckContext,
  ) {
    for (const kind of COLUMN_RULE_KINDS) {
      this.buckets.set(kind, new Bucket(kind, index, col));
    }
    this.seen = rule.unique ? new Map() : null;
    this.tests = new ColumnValueTests(rule, context);
  }

  check(row: number, value: string, keepsBytes: boolean): void {
    if (this.seen && !isEmpty(value)) {
      const first = this.seen.get(value);
      if (first === undefined) {
        this.seen.set(value, row);
      } else {
        this.fail(row, { kind: 'unique', firstRow: first });
      }
    }
    for (const detail of this.tests.failures(value, keepsBytes)) {
      this.fail(row, detail);
    }
  }

  private fail(row: number, detail: ImportCheckDetail): void {
    this.buckets.get(detail.kind)!.add(row, this.col, detail);
  }
}

/** What every column's tests share: the counters and finders for the check sheet's encoding. */
export interface CheckContext {
  bytes: ByteCounter | null;
  kinds: CharKindFinder | null;
}

/** The counters and finders `sheet`'s column rules need, for a file in `fileEncoding`. */
export function checkContext(sheet: CsvCheckSheet, fileEncoding: EncodingId): CheckContext {
  const encoding = sheet.file.encoding;
  return {
    bytes: encoding ? new ByteCounter(encoding) : null,
    kinds: sheet.columns.some((rule) => rule.refuse) ? new CharKindFinder(encoding ?? fileEncoding) : null,
  };
}

/**
 * Whether an unedited cell keeps its original bytes in the file the check
 * sheet asks for: it does when that is the file's own encoding (or none is
 * asked), as in Check Characters.
 */
export function keepsOriginalBytes(sheet: CsvCheckSheet, fileEncoding: EncodingId): boolean {
  return sheet.file.encoding === undefined || sheet.file.encoding === fileEncoding;
}

/** The file rules a source fails that need no row by row scan. */
function fileFindings(source: ImportCheckSource, sheet: CsvCheckSheet): ImportCheckFileFinding[] {
  const rules = sheet.file;
  const findings: ImportCheckFileFinding[] = [];
  if (rules.encoding !== undefined && rules.encoding !== source.encoding) {
    findings.push({ kind: 'encoding', expected: rules.encoding, actual: source.encoding });
  }
  if (rules.bom !== undefined && rules.bom !== (source.encoding === 'utf-8' && source.hasBom)) {
    findings.push({ kind: 'bom', expected: rules.bom });
  }
  if (rules.lineEndings !== undefined) {
    const { crlf, lf, cr } = source.lineEndings;
    const others = crlf + lf + cr - source.lineEndings[rules.lineEndings];
    if (others > 0) {
      findings.push({ kind: 'lineEndings', expected: rules.lineEndings, others });
    }
  }
  if (rules.delimiter !== undefined && rules.delimiter !== source.delimiter) {
    findings.push({ kind: 'delimiter', expected: rules.delimiter, actual: source.delimiter });
  }
  if (rules.headings && sheet.headerRow) {
    const finding = headingsFinding(source, rules.headings.names, rules.headings.match);
    if (finding) {
      findings.push(finding);
    }
  }
  if (rules.rows) {
    const count = Math.max(0, source.rowCount - (sheet.headerRow ? 1 : 0));
    const { min, max } = rules.rows;
    if ((min !== undefined && count < min) || (max !== undefined && count > max)) {
      findings.push({
        kind: 'rows',
        count,
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
      });
    }
  }
  return findings;
}

/** Row 1's headings against the names, or null when they match. */
function headingsFinding(
  source: ImportCheckSource,
  names: readonly string[],
  match: NonNullable<CsvCheckSheet['file']['headings']>['match'],
): ImportCheckFileFinding | null {
  const fields = source.rowCount > 0 ? source.fieldCount(0) : 0;
  const actual = Array.from({ length: fields }, (_, col) => source.getValue(0, col).trim());
  const wanted = names.map((name) => name.trim());
  const wantedSet = new Set(wanted);
  const actualSet = new Set(actual);
  const repeated = [...new Set(actual.filter((heading, i) => actual.indexOf(heading) !== i))];
  const unknown = [...new Set(actual.filter((heading) => !wantedSet.has(heading)))];
  const missing = match === 'subset' ? [] : wanted.filter((name) => !actualSet.has(name));
  const outOfOrder =
    match === 'exact' &&
    missing.length === 0 &&
    unknown.length === 0 &&
    repeated.length === 0 &&
    actual.some((heading, i) => heading !== wanted[i]);
  if (missing.length === 0 && unknown.length === 0 && repeated.length === 0 && !outOfOrder) {
    return null;
  }
  return { kind: 'headings', missing, unknown, repeated, outOfOrder };
}

/**
 * A check in progress, a row at a time. `columnAt` gives each column the
 * check sheet names (by {@link stepColumnKey}) its column in the file, from
 * the lookup and the user's own choices; a column with none is reported as
 * missing. Read-only: the document must not change while it runs, or the
 * result describes no one state.
 */
export class ImportCheckScan {
  private readonly findings: ImportCheckFileFinding[];
  private readonly columns: ColumnCheck[] = [];
  private readonly keyCols: number[] | null;
  private readonly keySeen = new Map<string, number>();
  private readonly keyBucket: Bucket | null;
  private readonly fieldBucket: { expected: number; count: number; rows: number[] } | null;
  private readonly firstDataRow: number;
  private readonly keepsBytes: boolean;

  constructor(
    private readonly source: ImportCheckSource,
    readonly sheet: CsvCheckSheet,
    columnAt: ReadonlyMap<string, number>,
  ) {
    this.findings = fileFindings(source, sheet);
    const context = checkContext(sheet, source.encoding);
    this.keepsBytes = keepsOriginalBytes(sheet, source.encoding);
    const missing = new Set<string>();
    const colOf = (column: StepColumn): number | undefined => {
      const col = columnAt.get(stepColumnKey(column));
      if (col === undefined && !missing.has(stepColumnKey(column))) {
        missing.add(stepColumnKey(column));
        this.findings.push({ kind: 'column', column });
      }
      return col;
    };
    const keyCols = sheet.key?.map(colOf) ?? null;
    this.keyCols = keyCols && keyCols.every((col) => col !== undefined) ? (keyCols as number[]) : null;
    this.keyBucket = this.keyCols ? new Bucket('key', null, this.keyCols[0]) : null;
    sheet.columns.forEach((rule, index) => {
      const col = colOf(rule.column);
      if (col !== undefined) {
        this.columns.push(new ColumnCheck(index, rule, col, context));
      }
    });
    const expected = sheet.file.columnCount;
    this.fieldBucket = expected === undefined ? null : { expected, count: 0, rows: [] };
    this.firstDataRow = sheet.headerRow ? 1 : 0;
  }

  scanRow(row: number): void {
    const source = this.source;
    const fields = source.fieldCount(row);
    if (this.fieldBucket && fields !== this.fieldBucket.expected) {
      this.fieldBucket.count += 1;
      if (this.fieldBucket.rows.length < MAX_IMPORT_CHECK_CELLS) {
        this.fieldBucket.rows.push(row);
      }
    }
    if (row < this.firstDataRow) {
      return;
    }
    const value = (col: number): string => (col < fields ? source.getValue(row, col) : '');
    if (this.keyCols && this.keyBucket) {
      const values = this.keyCols.map(value);
      if (!values.every(isEmpty)) {
        const key = values.map((v) => `${v.length}:${v}`).join('');
        const first = this.keySeen.get(key);
        if (first === undefined) {
          this.keySeen.set(key, row);
        } else {
          this.keyBucket.add(row, this.keyCols[0], { kind: 'key', firstRow: first });
        }
      }
    }
    for (const column of this.columns) {
      const keepsBytes = this.keepsBytes && !(column.col < fields && source.isEdited(row, column.col));
      column.check(row, value(column.col), keepsBytes);
    }
  }

  result(): ImportCheckResult {
    const file = [...this.findings];
    if (this.fieldBucket && this.fieldBucket.count > 0) {
      const { expected, count, rows } = this.fieldBucket;
      file.push({ kind: 'columnCount', expected, count, rows: [...rows] });
    }
    const failures: ImportCheckFailure[] = [];
    const bucketFailure = (bucket: Bucket): ImportCheckFailure => ({
      kind: bucket.kind,
      columnRule: bucket.columnRule,
      col: bucket.col,
      count: bucket.count,
      cells: [...bucket.cells],
    });
    if (this.keyBucket && this.keyBucket.count > 0) {
      failures.push(bucketFailure(this.keyBucket));
    }
    for (const column of this.columns) {
      for (const kind of COLUMN_RULE_KINDS) {
        const bucket = column.buckets.get(kind)!;
        if (bucket.count > 0) {
          failures.push(bucketFailure(bucket));
        }
      }
    }
    const stoppedRegex = this.columns
      .filter((column) => column.tests.regexStopped)
      .map((column) => column.index);
    return { file, failures, stoppedRegex };
  }
}

/** Check every row of `source` at once (a small file, or a test). */
export function checkImport(
  source: ImportCheckSource,
  sheet: CsvCheckSheet,
  columnAt: ReadonlyMap<string, number>,
): ImportCheckResult {
  const scan = new ImportCheckScan(source, sheet, columnAt);
  for (let row = 0; row < source.rowCount; row++) {
    scan.scanRow(row);
  }
  return scan.result();
}
