// SPDX-License-Identifier: MIT
/**
 * A computed array of one long column, as typed arrays. Going through
 * `(A2:A9999="x")*B2:B9999` makes three arrays of ten thousand values, and an
 * object for each of them takes far longer to make than its number to work out.
 */
import {
  booleanValue,
  type ColumnData,
  EMPTY_VALUE,
  ERROR_CODES,
  type ErrorCode,
  errorValue,
  type FormulaValue,
  KIND_BOOLEAN,
  KIND_EMPTY,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  type ValueGrid,
} from './value';

/** A single column at least this long is read and made as typed arrays. */
export const MIN_COLUMN_ROWS = 64;

/** The grid's typed column, or null when it has none. */
export function columnOf(grid: ValueGrid): ColumnData | null {
  return grid.cols === 1 && grid.column ? grid.column() : null;
}

/** What row `row` of a column holds, as a value. */
export function valueIn({ kinds, nums, ids, strings, offset }: ColumnData, row: number): FormulaValue {
  const at = offset + row;
  switch (kinds[at]) {
    case KIND_NUMBER:
      return { type: 'number', value: nums[at] };
    case KIND_STRING:
      return { type: 'string', value: strings[ids[at]] };
    case KIND_BOOLEAN:
      return booleanValue(nums[at] === 1);
    case KIND_ERROR:
      return errorValue(ERROR_CODES[ids[at]]);
    default:
      return EMPTY_VALUE;
  }
}

/** An array made by a {@link ColumnBuilder}, which nothing changes any more. */
export class ColumnGrid implements ValueGrid {
  readonly rows: number;
  readonly cols = 1;
  private built: FormulaValue[][] | null = null;

  constructor(private readonly data: ColumnData) {
    this.rows = data.length;
  }

  get cells(): FormulaValue[][] {
    return (this.built ??= Array.from({ length: this.rows }, (_row, row) => [valueIn(this.data, row)]));
  }

  one(row: number): FormulaValue {
    return valueIn(this.data, row);
  }

  column(): ColumnData {
    return this.data;
  }
}

const NO_IDS = new Int32Array(0);

/** Makes an array of `length` values, each set once and in any order. */
export class ColumnBuilder {
  readonly kinds: Uint8Array;
  readonly nums: Float64Array;
  private ids = NO_IDS;
  private readonly strings: string[] = [];

  constructor(readonly length: number) {
    this.kinds = new Uint8Array(length);
    this.nums = new Float64Array(length);
  }

  set(row: number, value: FormulaValue): void {
    switch (value.type) {
      case 'number':
        this.kinds[row] = KIND_NUMBER;
        this.nums[row] = value.value;
        break;
      case 'boolean':
        this.kinds[row] = KIND_BOOLEAN;
        this.nums[row] = value.value ? 1 : 0;
        break;
      case 'string':
        this.setText(row, value.value);
        break;
      case 'error':
        this.setError(row, value.code);
        break;
      case 'empty':
        this.kinds[row] = KIND_EMPTY;
        break;
    }
  }

  setText(row: number, text: string): void {
    const { strings } = this;
    if (strings.length === 0 || strings[strings.length - 1] !== text) {
      strings.push(text);
    }
    this.setId(row, KIND_STRING, strings.length - 1);
  }

  setError(row: number, code: ErrorCode): void {
    this.setId(row, KIND_ERROR, ERROR_CODES.indexOf(code));
  }

  /** Take what a row of a column holds; a blank is 0, as in every array that is worked out. */
  copy(row: number, from: ColumnData, fromRow: number): void {
    const at = from.offset + fromRow;
    const kind = from.kinds[at];
    if (kind === KIND_STRING) {
      this.setText(row, from.strings[from.ids[at]]);
    } else if (kind === KIND_ERROR) {
      this.setId(row, kind, from.ids[at]);
    } else {
      this.kinds[row] = kind === KIND_EMPTY ? KIND_NUMBER : kind;
      this.nums[row] = kind === KIND_EMPTY ? 0 : from.nums[at];
    }
  }

  done(): ColumnGrid {
    const { length, kinds, nums, ids, strings } = this;
    return new ColumnGrid({ length, offset: 0, kinds, nums, ids, strings });
  }

  private setId(row: number, kind: number, id: number): void {
    if (this.ids === NO_IDS) {
      this.ids = new Int32Array(this.length);
    }
    this.kinds[row] = kind;
    this.ids[row] = id;
  }
}

/** What an operator or a function takes: an array, or a single value. */
export type Operand = ValueGrid | FormulaValue;

const isGrid = (value: Operand): value is ValueGrid => (value as ValueGrid).rows !== undefined;

/** One side of an operator: a column, or a single value as a column of one row that every row reads. */
export interface Side {
  readonly column: ColumnData;
  /** How far the next row is: 0 for a single value. */
  readonly step: 0 | 1;
}

/** An operand as a side; null for a grid that is not one long column. */
export function sideOf(value: Operand): Side | null {
  if (!isGrid(value)) {
    const one = new ColumnBuilder(1);
    one.set(0, value);
    return { column: one.done().column(), step: 0 };
  }
  const column = value.rows >= MIN_COLUMN_ROWS ? columnOf(value) : null;
  return column && { column, step: 1 };
}
