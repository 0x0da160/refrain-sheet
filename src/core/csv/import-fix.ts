// SPDX-License-Identifier: MIT
/**
 * Check Import's Fix Cells: the cells that fail one rule of a check sheet,
 * fixed with Clean Up Values tools (`src/core/clean-up.ts`) and nothing
 * else. Each rule a tool can help has a fixed list of tools, run in order
 * on each failing cell: trim spaces, make letters, digits and symbols
 * half-width, pad digits with zeros, or make katakana full-width. A cell is
 * fixed only when the result passes the rule and fails no other rule of its
 * column that the cell passed before; every other cell stays as it is.
 * Fixing never guesses a value: a cell no tool fixes is left for the user.
 *
 * Read-only: it plans the changes, and the command layer applies them as
 * one undoable edit. No duplicates and the key are not tested on the result
 * (they need the whole column); the check shows a new repeat afterwards.
 */
import { makeCleaner, type CleanUpOptions } from '../clean-up';
import type { CheckColumnRule, CsvCheckSheet } from '../csv-check';
import {
  checkContext,
  ColumnValueTests,
  keepsOriginalBytes,
  type ImportCheckRuleKind,
  type ImportCheckSource,
} from './import-check';

/** The most fixes a plan keeps as examples for the dialog. */
const SAMPLE_SIZE = 6;

const TRIM: CleanUpOptions = { tool: 'trim' };
const HALF_WIDTH: CleanUpOptions = { tool: 'width', alphanumeric: 'half', katakana: 'keep' };
const FULL_WIDTH_KANA: CleanUpOptions = { tool: 'width', alphanumeric: 'keep', katakana: 'full' };

/**
 * The tools Fix Cells runs, in order, on the cells that fail `kind` of
 * `rule`; null when no Clean Up Values tool can help (an empty required
 * value, a repeat, or a rule only the user can meet).
 */
export function fixTools(rule: CheckColumnRule, kind: ImportCheckRuleKind): CleanUpOptions[] | null {
  switch (kind) {
    case 'maxChars':
      return [TRIM];
    case 'maxWidth':
    case 'maxBytes':
    case 'allowed':
    case 'regex':
      return [TRIM, HALF_WIDTH];
    case 'format': {
      const length = rule.format?.kind === 'digits' ? rule.format.length : undefined;
      return length === undefined
        ? [TRIM, HALF_WIDTH]
        : [TRIM, HALF_WIDTH, { tool: 'zeroPad', digits: length }];
    }
    case 'refuse': {
      const refuse = rule.refuse ?? [];
      const tools = [
        ...(refuse.includes('invisible') ? [TRIM] : []),
        ...(refuse.includes('halfwidthKana') ? [FULL_WIDTH_KANA] : []),
      ];
      return tools.length > 0 ? tools : null;
    }
    case 'required':
    case 'unique':
    case 'key':
      return null;
  }
}

/** One cell Fix Cells changes. */
export interface ImportFixChange {
  row: number;
  col: number;
  before: string;
  after: string;
}

/** What Fix Cells would do to one rule's failing cells. */
export interface ImportFixPlan {
  /** The tools that change at least one fixed cell, in the order they run. */
  tools: CleanUpOptions[];
  /** The cells the tools fix, row by row. */
  changes: ImportFixChange[];
  /** The first fixes, as examples. */
  sample: ImportFixChange[];
  /** The cells that fail the rule, fixed or not. */
  failing: number;
  /**
   * Running {@link tools} on every data cell of the column changes exactly
   * the fixed cells, so the fix can be saved as steps for another file.
   */
  wholeColumn: boolean;
}

/**
 * A Fix Cells plan in progress, a row at a time, so a large file can yield
 * to the browser between slices. Rows before the first data row (the
 * headings) are skipped.
 */
export class ImportFixScan {
  private readonly tests: ColumnValueTests;
  private readonly tools: CleanUpOptions[];
  private readonly cleaners: Array<(value: string) => string>;
  private readonly keepsBytes: boolean;
  private readonly firstDataRow: number;
  private readonly changes: ImportFixChange[] = [];
  /** For each set of tools (a bit per tool), how many data cells it changes. */
  private readonly changedBy: number[];
  /** The tools (a bit each) that changed some fixed cell. */
  private used = 0;
  private failing = 0;

  constructor(
    private readonly source: ImportCheckSource,
    sheet: CsvCheckSheet,
    columnRule: number,
    private readonly kind: ImportCheckRuleKind,
    private readonly col: number,
  ) {
    const rule = sheet.columns[columnRule];
    this.tests = new ColumnValueTests(rule, checkContext(sheet, source.encoding));
    this.tools = fixTools(rule, kind) ?? [];
    this.cleaners = this.tools.map((options) => {
      const cleaner = makeCleaner(options);
      return cleaner.ok ? cleaner.clean : (value: string) => value;
    });
    this.keepsBytes = keepsOriginalBytes(sheet, source.encoding);
    this.firstDataRow = sheet.headerRow ? 1 : 0;
    this.changedBy = new Array<number>(1 << this.cleaners.length).fill(0);
  }

  scanRow(row: number): void {
    if (row < this.firstDataRow || this.cleaners.length === 0) {
      return;
    }
    const { source, col } = this;
    if (col >= source.fieldCount(row)) {
      return; // a missing field is empty, and no tool fills one
    }
    const value = source.getValue(row, col);
    this.countChanges(value);
    const keepsBytes = this.keepsBytes && !source.isEdited(row, col);
    const before = new Set(this.tests.failures(value, keepsBytes).map((failure) => failure.kind));
    if (!before.has(this.kind)) {
      return;
    }
    this.failing += 1;
    let after = value;
    let used = 0;
    this.cleaners.forEach((clean, i) => {
      const next = clean(after);
      if (next !== after) {
        used |= 1 << i;
        after = next;
      }
    });
    if (after === value) {
      return;
    }
    // The cleaned value is an edit, so it never keeps original bytes.
    const fixed = this.tests
      .failures(after, false)
      .every((failure) => failure.kind !== this.kind && before.has(failure.kind));
    if (fixed) {
      this.used |= used;
      this.changes.push({ row, col, before: value, after });
    }
  }

  plan(): ImportFixPlan {
    return {
      tools: this.tools.filter((_, i) => this.used & (1 << i)),
      changes: [...this.changes],
      sample: this.changes.slice(0, SAMPLE_SIZE),
      failing: this.failing,
      wholeColumn: this.changes.length > 0 && this.changedBy[this.used] === this.changes.length,
    };
  }

  /** Count, for every set of tools, whether running it on `value` changes it. */
  private countChanges(value: string): void {
    for (let set = 1; set < this.changedBy.length; set++) {
      let after = value;
      this.cleaners.forEach((clean, i) => {
        if (set & (1 << i)) {
          after = clean(after);
        }
      });
      if (after !== value) {
        this.changedBy[set] += 1;
      }
    }
  }
}

/** Plan Fix Cells on every row of `source` at once (a small file, or a test). */
export function planImportFix(
  source: ImportCheckSource,
  sheet: CsvCheckSheet,
  columnRule: number,
  kind: ImportCheckRuleKind,
  col: number,
): ImportFixPlan {
  const scan = new ImportFixScan(source, sheet, columnRule, kind, col);
  for (let row = 0; row < source.rowCount; row++) {
    scan.scanRow(row);
  }
  return scan.plan();
}
