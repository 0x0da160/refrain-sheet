// SPDX-License-Identifier: MIT
/**
 * What each column of a table holds, for Data > Column List… (design system
 * D-114): the types of its values, how many cells are blank, how many values
 * differ, which ones come up most, and from where to where its numbers or its
 * dates go. Every row below the heading counts, also one that a filter or the
 * user hides. Read-only.
 */
import { findHeadingRow, headingRowOf } from './csv/heading-row';
import { parseDateText } from './date-text';
import { isCsv, type EditorDocument } from './editor-document';
import { literalToValue } from './formula/value';
import type { PacedWork } from './paced-work';
import type { RsfDocument } from './rsf/document';
import { type CellType, cellTypeAt } from './workbook/cell/types';

/** How many different values are kept at once, shared by the columns, and how many of a column at least. */
const MAX_VALUES = 500_000;
const MIN_COLUMN_VALUES = 30;
/** How many of the values that come up most are named. */
const TOP_VALUES = 3;
/** Cells looked at between two pauses. */
const PAUSE_CELLS = 4096;
/** How much of a worksheet is looked at for its heading. */
const HEADING_ROWS = 200;
const HEADING_COLUMNS = 500;

/** Digits that a number would not keep: a zero in front, or more of them than it can hold. */
const ONLY_AS_TEXT = /^\s*[-+]?0\d|\d{16}/;

interface Counted {
  count: number;
}

export interface ColumnProfile {
  col: number;
  /** What the heading row calls it; empty without one. */
  name: string;
  /** The types of its values, the most first. None for a column with nothing in it. */
  types: ReadonlyArray<Counted & { type: CellType }>;
  blank: number;
  /** How many of its values differ, and whether there are more than could be kept. */
  distinct: number;
  isMore: boolean;
  /** The values that come up more than once, the most first. None when not all of them could be kept. */
  top: ReadonlyArray<Counted & { text: string }>;
  /** The smallest and the largest value, as they are written, when most are numbers, dates or times. */
  range: { from: string; to: string } | null;
}

export interface TableProfile {
  /** The rows below the heading. */
  rows: number;
  columns: ColumnProfile[];
}

/** A value that is there: how it is written, its type, and its place among others of a type that has an order. */
interface Value {
  text: string;
  type: CellType;
  order: number | null;
}

interface Reach {
  from: Value;
  to: Value;
}

/** Where `value` stands before or after `other`: two times of one day by how they are written. */
const isBefore = (value: Value, other: Value): boolean =>
  value.order! < other.order! || (value.order === other.order && value.text < other.text);

/** The values of one column, counted. */
class ColumnTally {
  blank = 0;
  private readonly types = new Map<CellType, number>();
  private readonly values = new Map<string, number>();
  private readonly reach = new Map<CellType, Reach>();
  private isMore = false;

  constructor(private readonly room: number) {}

  add(value: Value): void {
    const { text, type } = value;
    this.types.set(type, (this.types.get(type) ?? 0) + 1);
    const count = this.values.get(text) ?? 0;
    if (count > 0 || this.values.size < this.room) {
      this.values.set(text, count + 1);
    } else {
      this.isMore = true;
    }
    if (value.order === null) {
      return;
    }
    const reach = this.reach.get(type);
    if (!reach) {
      this.reach.set(type, { from: value, to: value });
    } else if (isBefore(value, reach.from)) {
      reach.from = value;
    } else if (isBefore(reach.to, value)) {
      reach.to = value;
    }
  }

  result(): Omit<ColumnProfile, 'col' | 'name'> {
    const types = [...this.types].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
    const reach = types.length > 0 ? this.reach.get(types[0].type) : undefined;
    return {
      types,
      blank: this.blank,
      distinct: this.values.size,
      isMore: this.isMore,
      top: this.isMore ? [] : this.most(),
      range: reach ? { from: reach.from.text, to: reach.to.text } : null,
    };
  }

  private most(): ColumnProfile['top'] {
    const top: Array<{ text: string; count: number }> = [];
    for (const [text, count] of this.values) {
      if (count > 1 && (top.length < TOP_VALUES || count > top[top.length - 1].count)) {
        top.push({ text, count });
        top.sort((a, b) => b.count - a.count);
        top.length = Math.min(top.length, TOP_VALUES);
      }
    }
    return top;
  }
}

/** A value of a file that has only texts: what the rest of the app reads in it, but a code such as `00123` stays a text. */
function readText(text: string): Value | null {
  const value = literalToValue(text);
  if (value.type === 'empty') {
    return null;
  }
  if (value.type === 'number') {
    return ONLY_AS_TEXT.test(text)
      ? { text, type: 'text', order: null }
      : { text, type: 'number', order: value.value };
  }
  const date = parseDateText(text);
  return date
    ? { text, type: 'date', order: Date.UTC(date.year, date.month - 1, date.day) }
    : { text, type: 'text', order: null };
}

/** What a cell of the active worksheet shows, and its type by its value and its format. */
function readCell(doc: RsfDocument, row: number, col: number): Value | null {
  const type = cellTypeAt(doc, row, col);
  if (type === null) {
    return null;
  }
  const value = doc.evaluateCell(row, col);
  return { text: doc.getDisplayValue(row, col), type, order: value.type === 'number' ? value.value : null };
}

/** Where the table is, and how its cells are read. */
function tableOf(doc: EditorDocument) {
  if (isCsv(doc)) {
    const read = (row: number, col: number): Value | null => readText(doc.getValue(row, col));
    return { rows: doc.rowCount, cols: doc.columnCount, heading: headingRowOf(doc), read };
  }
  const { rows, cols } = doc.activeSheet.usedExtent();
  const first = Array.from({ length: Math.min(rows, HEADING_ROWS) }, (_, row) =>
    Array.from({ length: Math.min(cols, HEADING_COLUMNS) }, (__, col) => doc.getDisplayValue(row, col)),
  );
  const read = (row: number, col: number): Value | null => readCell(doc, row, col);
  return { rows, cols, heading: findHeadingRow(first), read };
}

/** What the heading row of `doc`, or of its active worksheet, calls each column; empty for one without a name. */
export function columnNames(doc: EditorDocument): string[] {
  const { cols, heading } = tableOf(doc);
  return Array.from({ length: cols }, (_, col) =>
    heading ? doc.getDisplayValue(heading.row, col).trim() : '',
  );
}

/** Look through every column of `doc`, or of its active worksheet. */
export function* profileColumns(doc: EditorDocument): PacedWork<TableProfile> {
  const names = columnNames(doc);
  const { rows, cols, heading, read } = tableOf(doc);
  const top = heading ? heading.row + 1 : 0;
  const room = Math.max(MIN_COLUMN_VALUES, Math.floor(MAX_VALUES / Math.max(1, cols)));
  const tallies = Array.from({ length: cols }, () => new ColumnTally(room));
  let seen = 0;
  for (let row = top; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (++seen % PAUSE_CELLS === 0) {
        yield (row - top) / (rows - top);
      }
      const value = read(row, col);
      if (value) {
        tallies[col].add(value);
      } else {
        tallies[col].blank += 1;
      }
    }
  }
  return {
    rows: Math.max(0, rows - top),
    columns: tallies.map((tally, col) => ({ col, name: names[col], ...tally.result() })),
  };
}
