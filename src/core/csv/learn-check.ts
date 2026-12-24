// SPDX-License-Identifier: MIT
/**
 * Make a check sheet from this file (knowledge/formats/csv-check-sheets.md,
 * decision 6): the rules the open CSV file meets now, read from it without
 * changing it, as a draft the user reads and trims before keeping it.
 * Deterministic, never guessed by AI: the same file always gives the same
 * draft.
 *
 * For the whole file it proposes the encoding, the byte order mark (UTF-8
 * only), the line ending when every record uses one, the delimiter, row 1's
 * headings, and the number of fields when every row has the same. For each
 * column it proposes the format every value has (a date pattern, digits
 * with a leading zero, or a number), the longest value in characters, in
 * width and in bytes, the character kinds of Check Characters that no value
 * holds, and the allowed values when at most {@link LEARN_MAX_ALLOWED}
 * different values repeat. Empty values (nothing but whitespace) are left
 * out, as the check leaves them out. Every proposal passes the file it was
 * read from, counted the way the check counts (`import-check.ts`).
 *
 * Row 1 is read on its own, so one reading gives the draft both with row 1
 * as headings and with row 1 as data.
 */
import {
  CSV_CHECK_MAX_COLUMNS,
  CSV_CHECK_VALUE_MAX,
  type CheckColumnRule,
  type CheckFormat,
  type CsvCheckSheet,
} from '../csv-check';
import { stepColumnKey, type StepColumn } from '../csv-steps';
import type { DelimiterId } from './byte-csv-parser';
import { CHAR_ISSUE_KINDS, CharKindFinder, type CharIssueKind } from './char-check';
import type { EncodingId } from './encoding';
import { ByteCounter, charCount, formatTest, halfWidthCount, type ImportCheckSource } from './import-check';

/** The most different values a column may have for its values to be proposed as the allowed ones. */
const LEARN_MAX_ALLOWED = 20;
/** The longest heading a check sheet names. */
const MAX_HEADING = 1024;

/** A file rule the file meets now. */
export type FileProposal =
  | { kind: 'encoding'; encoding: EncodingId }
  | { kind: 'bom'; bom: boolean }
  | { kind: 'lineEndings'; lineEndings: 'crlf' | 'lf' | 'cr' }
  | { kind: 'delimiter'; delimiter: DelimiterId }
  | { kind: 'headings'; names: string[] }
  | { kind: 'columnCount'; columnCount: number };

/** A column rule every value of the column meets now. */
export type ColumnProposal =
  | { kind: 'format'; format: CheckFormat }
  | { kind: 'maxChars'; max: number }
  | { kind: 'maxWidth'; max: number }
  | { kind: 'maxBytes'; max: number }
  | { kind: 'refuse'; kinds: CharIssueKind[] }
  | { kind: 'allowed'; values: string[] };

/** The proposals for one column of the file. */
export interface ColumnDraft {
  /** The column's position in the file. */
  col: number;
  /** How the check sheet names it: by its heading when row 1 has a usable one, otherwise by position. */
  column: StepColumn;
  proposals: ColumnProposal[];
}

/** A draft check sheet: what the file meets now, one proposal at a time. */
export interface CheckDraft {
  headerRow: boolean;
  file: FileProposal[];
  columns: ColumnDraft[];
  /** True when the file has more columns than a check sheet holds; only the first ones are proposed. */
  columnsCut: boolean;
}

/**
 * Whether a proposal starts out chosen. A limit read from this month's file
 * (its longest value, its values so far) is rarely the import target's own
 * limit, so those start out cleared; the rest describe how the file is
 * made and start out chosen.
 */
export function proposalStartsChosen(proposal: FileProposal | ColumnProposal): boolean {
  return !['maxChars', 'maxWidth', 'maxBytes', 'allowed'].includes(proposal.kind);
}

const DATE_FORMATS: readonly CheckFormat[] = (
  ['yyyy/mm/dd', 'yyyy/m/d', 'yyyy-mm-dd', 'yyyymmdd'] as const
).map((pattern) => ({ kind: 'date', pattern }));
const DATE_TESTS = DATE_FORMATS.map(formatTest);
/** The column rules a draft proposes. */
const LEARNED_RULES = ['format', 'maxChars', 'maxWidth', 'maxBytes', 'refuse', 'allowed'] as const;
const NUMBER_SHAPE = /^(-?)[0-9]+(?:\.([0-9]+))?$/;
const MAX_DECIMALS = 20;

/** What one column's values have in common, as they are read. */
class ColumnStats {
  values = 0;
  maxChars = 0;
  maxWidth = 0;
  maxBytes = 0;
  /** The kinds some value holds. */
  kinds = new Set<CharIssueKind>();
  /** Up to one more than the most different values allowed, in the order first seen. */
  distinct = new Set<string>();
  tooManyValues = false;
  /** Which of {@link DATE_FORMATS} every value has. */
  dates = DATE_FORMATS.map(() => true);
  allDigits = true;
  leadingZero = false;
  minLength = Infinity;
  maxLength = 0;
  allNumbers = true;
  negative = false;
  decimals = 0;

  add(value: string, kinds: readonly CharIssueKind[], bytes: number): void {
    this.values += 1;
    this.maxChars = Math.max(this.maxChars, charCount(value));
    this.maxWidth = Math.max(this.maxWidth, halfWidthCount(value));
    this.maxBytes = Math.max(this.maxBytes, bytes);
    for (const kind of kinds) {
      this.kinds.add(kind);
    }
    if (!this.tooManyValues && !this.distinct.has(value)) {
      if (this.distinct.size >= LEARN_MAX_ALLOWED || value.length > CSV_CHECK_VALUE_MAX) {
        this.tooManyValues = true;
        this.distinct.clear();
      } else {
        this.distinct.add(value);
      }
    }
    for (let i = 0; i < this.dates.length; i++) {
      this.dates[i] &&= DATE_TESTS[i](value);
    }
    if (this.allDigits && /^[0-9]+$/.test(value)) {
      this.leadingZero ||= value.length > 1 && value.startsWith('0');
      this.minLength = Math.min(this.minLength, value.length);
      this.maxLength = Math.max(this.maxLength, value.length);
    } else {
      this.allDigits = false;
    }
    const number = this.allNumbers ? NUMBER_SHAPE.exec(value) : null;
    if (number) {
      this.negative ||= number[1] === '-';
      this.decimals = Math.max(this.decimals, number[2]?.length ?? 0);
    } else {
      this.allNumbers = false;
    }
  }

  /** These statistics with `other`'s added, as if its values had been read here too. */
  with(other: ColumnStats): ColumnStats {
    const both = new ColumnStats();
    both.values = this.values + other.values;
    both.maxChars = Math.max(this.maxChars, other.maxChars);
    both.maxWidth = Math.max(this.maxWidth, other.maxWidth);
    both.maxBytes = Math.max(this.maxBytes, other.maxBytes);
    both.kinds = new Set([...this.kinds, ...other.kinds]);
    const distinct = new Set([...other.distinct, ...this.distinct]);
    both.tooManyValues = this.tooManyValues || other.tooManyValues || distinct.size > LEARN_MAX_ALLOWED;
    both.distinct = both.tooManyValues ? new Set() : distinct;
    both.dates = this.dates.map((ok, i) => ok && other.dates[i]);
    both.allDigits = this.allDigits && other.allDigits;
    both.leadingZero = this.leadingZero || other.leadingZero;
    both.minLength = Math.min(this.minLength, other.minLength);
    both.maxLength = Math.max(this.maxLength, other.maxLength);
    both.allNumbers = this.allNumbers && other.allNumbers;
    both.negative = this.negative || other.negative;
    both.decimals = Math.max(this.decimals, other.decimals);
    return both;
  }

  /** The format every value has: a date, digits that keep a leading zero, or a number. */
  private format(): CheckFormat | null {
    const date = this.dates.indexOf(true);
    if (date >= 0) {
      return DATE_FORMATS[date];
    }
    if (this.allDigits && this.leadingZero) {
      return this.minLength === this.maxLength
        ? { kind: 'digits', length: this.maxLength }
        : { kind: 'digits', maxLength: this.maxLength };
    }
    if (this.allNumbers && this.decimals <= MAX_DECIMALS) {
      return { kind: 'number', decimals: this.decimals, negative: this.negative };
    }
    return null;
  }

  proposals(): ColumnProposal[] {
    if (this.values === 0) {
      return [];
    }
    const proposals: ColumnProposal[] = [];
    const format = this.format();
    if (format) {
      proposals.push({ kind: 'format', format });
    }
    proposals.push(
      { kind: 'maxChars', max: this.maxChars },
      { kind: 'maxWidth', max: this.maxWidth },
      { kind: 'maxBytes', max: this.maxBytes },
    );
    const kinds = CHAR_ISSUE_KINDS.filter((kind) => !this.kinds.has(kind));
    if (kinds.length > 0) {
      proposals.push({ kind: 'refuse', kinds });
    }
    // Values that never repeat are names or codes, not a list to choose from.
    if (!this.tooManyValues && this.distinct.size < this.values) {
      proposals.push({ kind: 'allowed', values: [...this.distinct] });
    }
    return proposals;
  }
}

/** Empty for every rule: nothing but whitespace. */
function isEmpty(value: string): boolean {
  return value.trim() === '';
}

/**
 * A reading of the file in progress, a row at a time, so a long reading can
 * yield to the browser between slices. Read-only: the document must not
 * change while it runs.
 */
export class CheckLearner {
  private readonly firstRow: ColumnStats[];
  private readonly rest: ColumnStats[];
  private readonly finder: CharKindFinder;
  private readonly bytes: ByteCounter;
  private readonly columns: number;
  private fieldCounts = new Set<number>();

  constructor(private readonly source: ImportCheckSource & { readonly columnCount: number }) {
    this.columns = Math.min(source.columnCount, CSV_CHECK_MAX_COLUMNS);
    this.firstRow = Array.from({ length: this.columns }, () => new ColumnStats());
    this.rest = Array.from({ length: this.columns }, () => new ColumnStats());
    this.finder = new CharKindFinder(source.encoding);
    this.bytes = new ByteCounter(source.encoding);
  }

  scanRow(row: number): void {
    const { source } = this;
    const fields = source.fieldCount(row);
    this.fieldCounts.add(fields);
    const stats = row === 0 ? this.firstRow : this.rest;
    for (let col = 0; col < Math.min(fields, this.columns); col++) {
      const value = source.getValue(row, col);
      if (isEmpty(value)) {
        continue;
      }
      // Saved in its own encoding, an unedited cell keeps its bytes, as the check counts it.
      const kinds = this.finder
        .find(value, CHAR_ISSUE_KINDS, !source.isEdited(row, col))
        .map((group) => group.kind);
      stats[col].add(value, kinds, this.bytes.count(value));
    }
  }

  /** The draft, with row 1 as headings or as data. */
  draft(headerRow: boolean): CheckDraft {
    const { source } = this;
    const file: FileProposal[] = [{ kind: 'encoding', encoding: source.encoding }];
    if (source.encoding === 'utf-8') {
      file.push({ kind: 'bom', bom: source.hasBom });
    }
    const used = (['crlf', 'lf', 'cr'] as const).filter((kind) => source.lineEndings[kind] > 0);
    if (used.length === 1) {
      file.push({ kind: 'lineEndings', lineEndings: used[0] });
    }
    file.push({ kind: 'delimiter', delimiter: source.delimiter });
    const headings = headerRow ? this.headings() : null;
    if (headings?.usable) {
      file.push({ kind: 'headings', names: headings.names });
    }
    if (this.fieldCounts.size === 1 && source.columnCount <= CSV_CHECK_MAX_COLUMNS) {
      const [columnCount] = this.fieldCounts;
      if (columnCount >= 1 && (!headings?.usable || headings.names.length === columnCount)) {
        file.push({ kind: 'columnCount', columnCount });
      }
    }
    const columns = this.rest.map((stats, col): ColumnDraft => {
      const heading = headings?.byCol[col];
      return {
        col,
        column: heading === undefined ? { index: col } : { heading },
        proposals: (headerRow ? stats : stats.with(this.firstRow[col])).proposals(),
      };
    });
    return { headerRow, file, columns, columnsCut: source.columnCount > this.columns };
  }

  /** Row 1's headings, by column where one names it alone; usable as a rule when every one does. */
  private headings(): { names: string[]; byCol: (string | undefined)[]; usable: boolean } {
    const { source } = this;
    const fields = source.rowCount > 0 ? source.fieldCount(0) : 0;
    const names = Array.from({ length: Math.min(fields, this.columns) }, (_, col) => source.getValue(0, col));
    const keys = names.map((name) => stepColumnKey({ heading: name }));
    const byCol = names.map((name, col) =>
      name.trim() !== '' &&
      name.length <= MAX_HEADING &&
      keys.indexOf(keys[col]) === keys.lastIndexOf(keys[col])
        ? name
        : undefined,
    );
    const usable = names.length > 0 && fields <= this.columns && byCol.every((name) => name !== undefined);
    return { names, byCol, usable };
  }
}

/** Read the whole file at once: {@link CheckLearner} without yielding. */
export function learnCheckSheet(source: ImportCheckSource & { readonly columnCount: number }): CheckLearner {
  const learner = new CheckLearner(source);
  for (let row = 0; row < source.rowCount; row++) {
    learner.scanRow(row);
  }
  return learner;
}

/**
 * The check sheet called `name` made of the chosen proposals. A column with
 * none chosen is left out. `chosen` is asked about every proposal. Bytes and
 * characters the encoding cannot represent are counted in the check sheet's
 * encoding, so without the encoding they are left out too.
 */
export function checkSheetFromDraft(
  draft: CheckDraft,
  name: string,
  chosen: (proposal: FileProposal | ColumnProposal, column: ColumnDraft | null) => boolean,
): CsvCheckSheet {
  const file: CsvCheckSheet['file'] = {};
  for (const proposal of draft.file) {
    if (!chosen(proposal, null)) {
      continue;
    }
    switch (proposal.kind) {
      case 'encoding':
        file.encoding = proposal.encoding;
        break;
      case 'bom':
        file.bom = proposal.bom;
        break;
      case 'lineEndings':
        file.lineEndings = proposal.lineEndings;
        break;
      case 'delimiter':
        file.delimiter = proposal.delimiter;
        break;
      case 'headings':
        file.headings = { names: [...proposal.names], match: 'exact' };
        break;
      case 'columnCount':
        file.columnCount = proposal.columnCount;
        break;
    }
  }
  const columns: CheckColumnRule[] = [];
  for (const column of draft.columns) {
    const rule: CheckColumnRule = { column: column.column, required: false, unique: false };
    for (const proposal of column.proposals) {
      if (!chosen(proposal, column)) {
        continue;
      }
      switch (proposal.kind) {
        case 'format':
          rule.format = proposal.format;
          break;
        case 'maxChars':
        case 'maxWidth':
          rule[proposal.kind] = proposal.max;
          break;
        case 'maxBytes':
          if (file.encoding) {
            rule.maxBytes = proposal.max;
          }
          break;
        case 'refuse': {
          const kinds = proposal.kinds.filter((kind) => file.encoding || kind !== 'unrepresentable');
          if (kinds.length > 0) {
            rule.refuse = kinds;
          }
          break;
        }
        case 'allowed':
          rule.allowed = [...proposal.values];
          break;
      }
    }
    if (LEARNED_RULES.some((key) => rule[key] !== undefined)) {
      columns.push(rule);
    }
  }
  return { name, headerRow: draft.headerRow, file, columns };
}
