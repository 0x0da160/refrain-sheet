// SPDX-License-Identifier: MIT
/**
 * The structural warnings of a `LosslessDocument`: malformed quoting, and
 * rows whose number of fields differs from the table's first row. They are
 * made from the index of the table when first asked for, and describe the file as
 * opened or last saved; warnings in rows that do not show are left out.
 */
import type { Diagnostic } from './byte-csv-parser';
import type { RowOverlay } from './row-overlay';
import type { TableIndex } from './table-index';

export class TableProblems {
  private allCache: Diagnostic[] | null = null;
  private byField: Map<string, Diagnostic[]> | null = null;
  private shownCache: Diagnostic[] | null = null;

  /**
   * `first` is the record of the table's first row: not record 0 when notes
   * stand above the table (`countLeadingNoteRows`) or when the rows above are
   * not in the file.
   */
  constructor(
    private readonly index: TableIndex,
    private readonly rows: RowOverlay,
    private readonly first: number,
  ) {}

  /** The warnings in the rows that show, with their row numbers. */
  get shown(): Diagnostic[] {
    const all = this.all();
    if (!this.rows.hidesAny) {
      return all;
    }
    this.shownCache ??= all.flatMap((d) => {
      const row = this.rows.rowOf(d.row - 1);
      return row < 0 ? [] : [{ ...d, row: row + 1, ...this.referenceNow(d) }];
    });
    return this.shownCache;
  }

  /** How many there are, without making them while every row shows and is measured against the first one. */
  get count(): number {
    return !this.rows.hidesAny && this.first === 0 ? this.index.problemCount : this.shown.length;
  }

  /** The warnings of one field. */
  of(record: number, col: number): Diagnostic[] {
    if (!this.byField) {
      this.byField = new Map();
      for (const d of this.all()) {
        const key = `${d.row - 1},${d.column - 1}`;
        const list = this.byField.get(key);
        if (list) {
          list.push(d);
        } else {
          this.byField.set(key, [d]);
        }
      }
    }
    return this.byField.get(`${record},${col}`) ?? [];
  }

  /** To be called when other rows show than before. */
  rowsChanged(): void {
    this.shownCache = null;
  }

  /** Where the row that `d` counts against shows, when rows above it are not in the file. */
  private referenceNow({ reference }: Diagnostic): { reference?: number } {
    const row = this.rows.absentCount === 0 || !reference ? -1 : this.rows.rowOf(reference - 1);
    return row < 0 ? {} : { reference: row + 1 };
  }

  /** All of them, in the order of the engine: the field counts come after every other warning. */
  private all(): Diagnostic[] {
    this.allCache ??= [...this.index.fieldProblems(), ...this.fieldCounts()];
    return this.allCache;
  }

  /**
   * Field-count mismatches against the table's first row. The rows above it
   * are measured against nothing, and it is named where it is not the row that
   * a warning without a name is about.
   */
  private fieldCounts(): Diagnostic[] {
    const { index, first } = this;
    const out: Diagnostic[] = [];
    index.eachOfOtherLength(first, (record, actual) => {
      out.push({
        row: record + 1,
        column: 1,
        type: 'inconsistent-field-count',
        expected: index.fieldCount(first),
        actual,
        ...(first > 0 && { reference: first + 1 }),
      });
    });
    return out;
  }
}
