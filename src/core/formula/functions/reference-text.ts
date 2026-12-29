// SPDX-License-Identifier: MIT
/** References written in a text, as `INDIRECT` reads them. */
import { MAX_REF_COLUMN, MAX_REF_ROW, parseRefEx, parseWholeColumn, parseWholeRow } from '../refs';
import type { FormulaCell, RefArea } from './contract';

/** A row or a column from one to another; the last is open where it is a whole one. */
type Span = readonly [from: number, to: number];

/** The last row or column there is, which the evaluator knows. */
const OPEN = Infinity;

/** `Sheet1!` or `'Sheet 1'!` before the cells. */
const QUALIFIED = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.*)$/su;

/**
 * The cells that `text` names, in the `A1` notation or in that of rows and
 * columns by number (`R2C3`, `R[-1]C`, counted from the formula's `cell`), or
 * null when it names none.
 */
export function referenceIn(text: string, a1: boolean, cell: FormulaCell | undefined): RefArea | null {
  const { sheet, rest } = parted(text);
  const ends = rest.split(':');
  if (ends.length > 2) {
    return null;
  }
  const read = a1 ? (end: string) => fromA1(end, ends.length > 1) : (end: string) => fromNumbers(end, cell);
  const from = read(ends[0]);
  const to = ends.length > 1 ? read(ends[1]) : from;
  if (!from || !to) {
    return null;
  }
  const [rows, cols] = [joined(from.rows, to.rows), joined(from.cols, to.cols)];
  return { top: rows[0], bottom: rows[1], left: cols[0], right: cols[1], sheet };
}

/** The worksheet written before the cells or the name in `text`, and these. */
export function parted(text: string): { sheet: string | undefined; rest: string } {
  const qualified = QUALIFIED.exec(text.trim());
  return qualified
    ? { sheet: qualified[1]?.replace(/''/g, "'") ?? qualified[2], rest: qualified[3] }
    : { sheet: undefined, rest: text.trim() };
}

const joined = (a: Span, b: Span): Span => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];

interface End {
  readonly rows: Span;
  readonly cols: Span;
}

function fromA1(text: string, inRange: boolean): End | null {
  const ref = parseRefEx(text);
  if (ref) {
    return { rows: [ref.row, ref.row], cols: [ref.col, ref.col] };
  }
  const col = inRange ? parseWholeColumn(text) : null;
  if (col !== null) {
    return { rows: [0, OPEN], cols: [col, col] };
  }
  const row = inRange ? parseWholeRow(text) : null;
  return row === null ? null : { rows: [row, row], cols: [0, OPEN] };
}

const BY_NUMBER = /^(R(\d+|\[-?\d+\])?)?(C(\d+|\[-?\d+\])?)?$/i;

function fromNumbers(text: string, cell: FormulaCell | undefined): End | null {
  const [whole, row, rowNumber, col, colNumber] = BY_NUMBER.exec(text) ?? [];
  if (!whole) {
    return null;
  }
  const place = (number: string | undefined, own: number | undefined, most: number): number | null => {
    const from = number === undefined || number.startsWith('[') ? own : 0;
    const steps =
      number === undefined ? 0 : number.startsWith('[') ? Number(number.slice(1, -1)) : Number(number) - 1;
    const at = from === undefined ? -1 : from + steps;
    return at < 0 || at > most ? null : at;
  };
  const rowAt = place(rowNumber, cell?.row, MAX_REF_ROW);
  const colAt = place(colNumber, cell?.col, MAX_REF_COLUMN);
  if ((row && rowAt === null) || (col && colAt === null)) {
    return null;
  }
  return {
    rows: row ? [rowAt!, rowAt!] : [0, OPEN],
    cols: col ? [colAt!, colAt!] : [0, OPEN],
  };
}
