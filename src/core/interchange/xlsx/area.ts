// SPDX-License-Identifier: MIT
/** Cell ranges as an `.xlsx` file writes them (`A1:C5`, `$B$2`, `A:C`, `2:4`, `A1:A5 C1`). */
import { cellLabel, MAX_REF_COLUMN, parseRefEx, parseWholeColumnEx, parseWholeRowEx } from '../../formula';

/** A rectangle of cells (0-based, inclusive). */
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The last row a worksheet of the format can have (0-based). */
export const LAST_ROW = 1_048_575;

/** One range, or null when `text` is not one. */
export function readArea(text: string | undefined): Area | null {
  const ends = (text ?? '').trim().toUpperCase().split(':');
  if (ends.length > 2) {
    return null;
  }
  const [from, to] = [ends[0], ends[ends.length - 1]];
  const a = parseRefEx(from);
  const b = parseRefEx(to);
  if (a && b) {
    return span(a.row, b.row, a.col, b.col);
  }
  if (ends.length < 2) {
    return null;
  }
  const colA = parseWholeColumnEx(from);
  const colB = parseWholeColumnEx(to);
  if (colA && colB) {
    return span(0, LAST_ROW, colA.index, colB.index);
  }
  const rowA = parseWholeRowEx(from);
  const rowB = parseWholeRowEx(to);
  return rowA && rowB ? span(rowA.index, rowB.index, 0, MAX_REF_COLUMN) : null;
}

function span(rowA: number, rowB: number, colA: number, colB: number): Area {
  return {
    top: Math.min(rowA, rowB),
    left: Math.min(colA, colB),
    bottom: Math.max(rowA, rowB),
    right: Math.max(colA, colB),
  };
}

/** The ranges of a space-separated list (`sqref`). */
export function readAreas(text: string | undefined): Area[] {
  return (text ?? '').split(/\s+/).flatMap((part) => readArea(part) ?? []);
}

/** `area` cut to a worksheet of `rows` × `cols`, or null when nothing of it is left. */
export function clipArea(area: Area, rows: number, cols: number): Area | null {
  const bottom = Math.min(area.bottom, rows - 1);
  const right = Math.min(area.right, cols - 1);
  return area.top <= bottom && area.left <= right ? { top: area.top, left: area.left, bottom, right } : null;
}

/** `A1:C3`, or `A1` for a single cell. */
export function areaLabel({ top, left, bottom, right }: Area): string {
  const from = cellLabel(top, left);
  return top === bottom && left === right ? from : `${from}:${cellLabel(bottom, right)}`;
}

export function contains({ top, left, bottom, right }: Area, row: number, col: number): boolean {
  return row >= top && row <= bottom && col >= left && col <= right;
}

export function overlaps(a: Area, b: Area): boolean {
  return a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
}
